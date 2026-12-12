"""ECO-DC service layer.

One EcoDcEngine owns the single SerialDeviceLink, the replay state, the
prediction state, bounded telemetry history and the PC-side safety state.
The replay step is a direct port of the V10 Streamlit ``run_one_second``:
it calls the same scheduler, predictor, power mapping, serial link and
safety policy. Nothing here re-implements prediction or the serial protocol.
"""
from __future__ import annotations

import hashlib
import math
import platform
import re
import sys
import threading
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from config import settings as S
from src.data_pipeline import DataFileError, _numeric, auto_map_columns, prepare_job, read_csv_bytes
from src.power_mapping import heater_command_from_gpu_power
from src.prediction_schedule import latest_window, model_to_run_at, select_active_window
from src.predictor import MODEL_FEATURES, XGBoostPredictor
from src.safety_policy import can_clear_recovered_fault
from src.serial_link import SerialDeviceLink

from . import APP_VERSION, analytics
from .events import EventLog

ROOT = Path(__file__).resolve().parents[1]

FAULT_STATES = {
    "SENSOR_FAULT_FAILSAFE", "RIG_OVER_TEMP_LOCKOUT",
    "HOST_TIMEOUT_FAILSAFE", "FAN_TACH_FAILSAFE",
    "PWM_INIT_FAILSAFE", "REARM_REQUIRED", "FIRMWARE_FAULT",
}
ADVISORY_STATES = {"SENSOR_RETRY", "FAN_SPINUP", "SENSOR_STARTUP", "WAITING_FOR_PREDICTION"}
MAX_UPLOAD_BYTES = 200 * 1024 * 1024
REPLAY_HISTORY_MAX = 20000
PREDICTION_HISTORY_MAX = 5000
TELEMETRY_HISTORY_MAX = 7200       # one sample per second -> two hours
TELEMETRY_SAMPLE_PERIOD_S = 1.0
TELEMETRY_FIELDS = (
    "sensor_temp_c", "fan_pwm_applied_pct", "heater_pwm_applied_pct",
    "heater_pwm_requested_pct", "heater_power_est_w", "fan_rpm", "tier",
    "safety_state", "armed",
)


class EngineError(Exception):
    """An operation was refused. ``status`` is the HTTP status the API returns."""

    def __init__(self, code: str, message: str, status: int = 409):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def clean(value: Any) -> Any:
    """Make a value JSON-safe. Non-finite floats become None, never zero."""
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items() if not str(k).startswith("_")}
    if isinstance(value, (list, tuple, deque)):
        return [clean(v) for v in value]
    if isinstance(value, bool) or value is None or isinstance(value, (str, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return str(value)


def expected_tier(prediction_c: float | None) -> dict[str, Any] | None:
    """Tier the configured thresholds select for a prediction (display only).

    The ESP32 makes the real decision; its choice is reported in telemetry.
    """
    if prediction_c is None:
        return None
    low, medium, high = S.TIER_BOUNDS_C
    if prediction_c < low:
        name = "Low"
    elif prediction_c < medium:
        name = "Medium"
    elif prediction_c < high:
        name = "High"
    else:
        name = "Critical"
    return {"tier": name, "fan_pwm_pct": S.PWM_BY_TIER[name]}


def firmware_constants() -> dict[str, Any]:
    """Read pin and limit constants straight from the shipped firmware source."""
    path = ROOT / "firmware" / "esp32" / "ECO_DC_ESP32.ino"
    wanted = {
        "DS18B20_PIN": "ds18b20_pin", "HEATER_MOSFET_PIN": "heater_mosfet_pin",
        "FAN_TRANSISTOR_PIN": "fan_pwm_pin", "FAN_TACH_PIN": "fan_tach_pin",
        "SERIAL_BAUD": "serial_baud", "HOST_WATCHDOG_MS": "host_watchdog_ms",
        "TELEMETRY_PERIOD_MS": "telemetry_period_ms", "SENSOR_STALE_MS": "sensor_stale_ms",
        "FAN_TACH_TIMEOUT_MS": "fan_tach_timeout_ms", "FAN_STARTUP_TIMEOUT_MS": "fan_startup_timeout_ms",
        "RIG_SOFTWARE_CUTOFF_C": "rig_software_cutoff_c", "HEATER_MAX_PWM_PCT": "heater_max_pwm_pct",
        "HEATER_MAX_POWER_W": "heater_max_power_w",
    }
    out: dict[str, Any] = {"source_file": "firmware/esp32/ECO_DC_ESP32.ino", "found": path.is_file()}
    if not path.is_file():
        return out
    text = path.read_text(encoding="utf-8", errors="replace")
    for name, key in wanted.items():
        match = re.search(rf"\b{name}\s*=\s*([-+]?\d+(?:\.\d+)?)f?\s*;", text)
        if match:
            raw = match.group(1)
            out[key] = float(raw) if "." in raw else int(raw)
    return out


class EcoDcEngine:
    def __init__(self, model_root: Path | str | None = None, link: SerialDeviceLink | None = None,
                 tick_s: float = 1.0, start_threads: bool = True, preload_models: bool = True):
        self.model_root = Path(model_root) if model_root else ROOT / "models"
        self.link = link or SerialDeviceLink()
        self.tick_s = float(tick_s)
        self.events = EventLog()
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

        self.predictor: XGBoostPredictor | None = None
        self.predictor_error: str | None = None
        self.predictor_loading = False
        self._predictor_lock = threading.Lock()

        # Workload
        self.raw_df: pd.DataFrame | None = None
        self.raw_name: str | None = None
        self.raw_size: int | None = None
        self.upload_hash: str | None = None
        self.uploaded_at: str | None = None
        self.auto_mapping: dict[str, str | None] = {}
        self.mapping: dict[str, str | None] = {}
        self.fallback_interval_s = 1.0
        self.job = None
        self.job_mapping_current = False

        # Device
        self.device_armed = False
        self.safety_confirmed = False
        self._telemetry_first_rx: float | None = None
        self._last_sample_rx: float | None = None
        self._last_phase: str | None = None
        self._last_safety_state: str | None = None
        self._last_fw_tier: str | None = None
        self._last_fw_armed: bool | None = None
        self._last_cmd_error: str = ""
        self._last_link_error: str | None = None

        self.epoch = 0
        self._ids = {"replay": 0, "telemetry": 0, "prediction": 0}
        self._reset_replay_state()
        self.events.add("system", "info", f"ECO-DC backend {APP_VERSION} started.", "backend")

        if preload_models:
            self._spawn(self._load_predictor_background, "eco-dc-model-loader")
        if start_threads:
            self._spawn(self._replay_loop, "eco-dc-replay")
            self._spawn(self._monitor_loop, "eco-dc-device-monitor")

    # ------------------------------------------------------------------ infra
    def _spawn(self, target, name: str) -> None:
        thread = threading.Thread(target=target, name=name, daemon=True)
        thread.start()
        self._threads.append(thread)

    def shutdown(self) -> None:
        self._stop.set()
        with self._lock:
            self.running = False
            self.device_armed = False
            try:
                self.link.close()  # sends an explicit disarm first when the link is healthy
            except Exception:
                pass

    def _next_id(self, kind: str) -> int:
        self._ids[kind] += 1
        return self._ids[kind]

    def _reset_replay_state(self) -> None:
        self.running = False
        self.row_index = 0
        self.buffer: list[dict[str, float]] = []
        self.active_model_window: int | None = None
        self.prediction_history: deque[dict[str, Any]] = deque(maxlen=PREDICTION_HISTORY_MAX)
        self.latest_prediction: float | None = None
        self.latest_prediction_window: int | None = None
        self.latest_prediction_model: str | None = None
        self.latest_prediction_elapsed_s: int | None = None
        self.latest_prediction_input_start_s: int | None = None
        self.latest_prediction_input_end_s: int | None = None
        self.latest_prediction_record: dict[str, Any] | None = None
        self.replay_history: deque[dict[str, Any]] = deque(maxlen=REPLAY_HISTORY_MAX)
        self.telemetry_history: deque[dict[str, Any]] = deque(maxlen=TELEMETRY_HISTORY_MAX)
        self._telemetry_first_rx = None
        self._last_sample_rx = None
        self.last_command_seq: int | None = None
        self.latest_row: dict[str, Any] | None = None
        self.last_error: str | None = None
        self._last_mode: str | None = None
        self._last_expected_tier: str | None = None
        self.epoch += 1

    # ----------------------------------------------------------------- models
    def _load_predictor_background(self) -> None:
        try:
            self.ensure_predictor()
        except Exception:
            pass

    def ensure_predictor(self) -> XGBoostPredictor:
        with self._predictor_lock:
            if self.predictor is not None:
                return self.predictor
            self.predictor_loading = True
            try:
                self.predictor = XGBoostPredictor(model_root=self.model_root)
                self.predictor_error = None
                self.events.add("prediction", "info",
                                f"All {len(S.WINDOWS_S)} XGBoost models loaded unchanged from the models folder.",
                                "predictor")
                return self.predictor
            except Exception as exc:
                self.predictor_error = str(exc)
                self.events.add("prediction", "critical", f"Model loading failed: {exc}", "predictor", "active")
                raise
            finally:
                self.predictor_loading = False

    def models_status(self) -> dict[str, Any]:
        supported = [w for w in S.WINDOWS_S if self.job is not None and w <= self.job.duration_s]
        windows = []
        for window in S.WINDOWS_S:
            path = self.model_root / f"{window}s" / "XGBOOST" / f"model_a_{window}s_xgboost.json"
            windows.append({
                "window_s": window,
                "file": f"models/{window}s/XGBOOST/{path.name}",
                "file_present": path.is_file(),
                "size_bytes": path.stat().st_size if path.is_file() else None,
                "loaded": bool(self.predictor and window in self.predictor.models),
                "reachable_in_job": (window in supported) if self.job is not None else None,
            })
        return {
            "loaded": self.predictor is not None,
            "loading": self.predictor_loading,
            "error": self.predictor_error,
            "family": "XGBoost",
            "feature_order": list(MODEL_FEATURES),
            "prediction_interval_s": S.PREDICTION_INTERVAL_S,
            "windows": windows,
            "note": ("Supplied models, loaded unchanged. They were trained on early observation windows; "
                     "using them on later rolling windows is experimental and not independently validated."),
        }

    # --------------------------------------------------------------- workload
    def upload(self, raw: bytes, name: str) -> dict[str, Any]:
        if not raw:
            raise EngineError("empty_file", "The uploaded file is empty.", 422)
        if len(raw) > MAX_UPLOAD_BYTES:
            raise EngineError("file_too_large", "The CSV is larger than 200 MB.", 413)
        try:
            frame = read_csv_bytes(raw)
        except DataFileError as exc:
            self.events.add("dataset", "warning", f"Upload rejected ({name}): {exc}", "data pipeline")
            raise EngineError("invalid_csv", str(exc), 422) from exc
        except Exception as exc:
            self.events.add("dataset", "warning", f"Upload rejected ({name}): {exc}", "data pipeline")
            raise EngineError("invalid_csv", f"This file could not be read as CSV: {exc}", 422) from exc
        with self._lock:
            self._disarm_device()
            self._reset_replay_state()
            self.raw_df = frame
            self.raw_name = name or "upload.csv"
            self.raw_size = len(raw)
            self.upload_hash = hashlib.sha256(raw).hexdigest()
            self.uploaded_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            self.auto_mapping = auto_map_columns(frame.columns)
            self.mapping = dict(self.auto_mapping)
            self.job = None
            self.job_mapping_current = False
            self.safety_confirmed = False
            mapped = sum(1 for v in self.auto_mapping.values() if v)
            self.events.add("dataset", "info",
                            f"Uploaded {self.raw_name}: {len(frame):,} rows, {len(frame.columns)} columns; "
                            f"{mapped}/7 model features mapped automatically.", "data pipeline")
            return self.workload_status()

    def set_mapping(self, mapping: dict[str, str | None]) -> dict[str, Any]:
        with self._lock:
            if self.raw_df is None:
                raise EngineError("no_dataset", "Upload a CSV before mapping columns.", 409)
            columns = [str(c) for c in self.raw_df.columns]
            new = dict(self.mapping)
            for key, value in mapping.items():
                if key not in S.FEATURE_KEYS:
                    raise EngineError("unknown_feature", f"'{key}' is not one of the seven model features.", 422)
                if value in (None, ""):
                    new[key] = None
                elif value not in columns:
                    raise EngineError("unknown_column", f"Column '{value}' is not in the uploaded CSV.", 422)
                else:
                    new[key] = value
            self.mapping = new
            self.job_mapping_current = False
            return self.workload_status()

    def _column_for(self, name: str):
        for col in self.raw_df.columns:  # type: ignore[union-attr]
            if str(col) == name:
                return col
        return None

    def validate(self) -> dict[str, Any]:
        with self._lock:
            if self.raw_df is None:
                raise EngineError("no_dataset", "Upload a CSV before validating it.", 409)
            frame = self.raw_df
            features = []
            problems: list[str] = []
            warnings: list[str] = []
            for key, label, unit in S.FEATURES:
                column = self.mapping.get(key)
                entry: dict[str, Any] = {
                    "key": key, "label": label, "unit": unit, "column": column,
                    "auto_mapped": bool(column) and column == self.auto_mapping.get(key),
                    "ok": False, "numeric_rows": 0, "missing_rows": None, "min": None, "max": None,
                    "message": None,
                }
                real = self._column_for(column) if column else None
                if real is None:
                    entry["message"] = "Not mapped. Prediction cannot run without this GPU feature."
                    problems.append(f"{label} is not mapped.")
                else:
                    values = _numeric(frame[real])
                    valid = int(values.notna().sum())
                    entry["numeric_rows"] = valid
                    entry["missing_rows"] = int(len(frame) - valid)
                    if valid == 0:
                        entry["message"] = "The selected column contains no numeric readings."
                        problems.append(f"{label}: column '{column}' has no numeric readings.")
                    else:
                        entry["ok"] = True
                        entry["min"] = float(values.min())
                        entry["max"] = float(values.max())
                        if entry["missing_rows"]:
                            pct = 100.0 * entry["missing_rows"] / len(frame)
                            entry["message"] = f"{entry['missing_rows']:,} rows ({pct:.1f}%) have no numeric value."
                            warnings.append(f"{label}: {entry['message']} Short gaps are interpolated; they are never replaced with zero.")
                features.append(entry)
            used = [f["column"] for f in features if f["column"]]
            duplicates = sorted({c for c in used if used.count(c) > 1})
            if duplicates:
                warnings.append("The same CSV column is mapped to more than one feature: " + ", ".join(duplicates) + ".")
            ok = not problems
            self.events.add("dataset", "info" if ok else "warning",
                            "Feature validation passed for all seven model inputs." if ok
                            else "Feature validation failed: " + " ".join(problems), "data pipeline")
            return clean({"ok": ok, "features": features, "problems": problems, "warnings": warnings})

    def prepare(self, fallback_interval_s: float | None = None) -> dict[str, Any]:
        with self._lock:
            if self.raw_df is None:
                raise EngineError("no_dataset", "Upload a CSV before preparing the replay.", 409)
            if fallback_interval_s is not None:
                interval = float(fallback_interval_s)
                if not math.isfinite(interval) or not 0.01 <= interval <= 3600:
                    raise EngineError("bad_interval", "Fallback sample interval must be between 0.01 and 3600 seconds.", 422)
                self.fallback_interval_s = interval
            # Map by the real column objects so non-string headers still resolve.
            real_mapping = {k: (self._column_for(v) if v else None) for k, v in self.mapping.items()}
            try:
                prepared = prepare_job(self.raw_df, real_mapping, self.fallback_interval_s)
            except DataFileError as exc:
                self.job = None
                self.events.add("dataset", "warning", f"Preparation refused: {exc}", "data pipeline", "active")
                raise EngineError("invalid_dataset", str(exc), 422) from exc
            try:
                # Preload before replay so the first inference cannot stall the 1 Hz command loop.
                self.ensure_predictor()
            except Exception as exc:
                self.job = None
                raise EngineError("models_unavailable", f"The XGBoost models could not be loaded: {exc}", 500) from exc
            self._disarm_device()
            self._reset_replay_state()
            self.job = prepared
            self.job_mapping_current = True
            self.events.add("dataset", "info",
                            f"Replay prepared: {len(prepared.rows):,} one-second rows, "
                            f"GPU power {prepared.power_min_w:.1f}-{prepared.power_max_w:.1f} W.", "data pipeline")
            return self.workload_status()

    def workload_status(self, preview_rows: int = 0) -> dict[str, Any]:
        uploaded = None
        if self.raw_df is not None:
            uploaded = {
                "name": self.raw_name, "size_bytes": self.raw_size, "rows": int(len(self.raw_df)),
                "columns": int(len(self.raw_df.columns)),
                "column_names": [str(c) for c in self.raw_df.columns],
                "sha256": self.upload_hash, "uploaded_at": self.uploaded_at,
            }
            if preview_rows:
                head = self.raw_df.head(preview_rows)
                uploaded["preview"] = [
                    {str(k): (None if pd.isna(v) else str(v)) for k, v in row.items()}
                    for row in head.to_dict(orient="records")
                ]
        prepared = None
        if self.job is not None:
            job = self.job
            prepared = {
                "rows": len(job.rows), "duration_s": job.duration_s, "original_rows": job.original_rows,
                "source_interval_s": job.source_interval_s, "time_source": job.time_source,
                "dropped_rows": job.dropped_rows, "filled_seconds": job.filled_seconds,
                "mapping": job.mapping, "power_min_w": job.power_min_w, "power_max_w": job.power_max_w,
                "available_stages": [w for w in S.WINDOWS_S if w <= job.duration_s],
                "mapping_current": self.job_mapping_current,
            }
        return clean({
            "uploaded": uploaded,
            "auto_mapping": self.auto_mapping,
            "mapping": self.mapping,
            "fallback_interval_s": self.fallback_interval_s,
            "prepared": prepared,
            "features": [{"key": k, "label": label, "unit": unit, "aliases": S.COLUMN_ALIASES[k]}
                         for k, label, unit in S.FEATURES],
        })

    # ----------------------------------------------------------------- replay
    def start(self) -> dict[str, Any]:
        with self._lock:
            if self.job is None:
                raise EngineError("no_prepared_job", "Prepare a CSV replay before starting.", 409)
            if self.row_index >= len(self.job.rows):
                raise EngineError("replay_complete", "The replay has finished. Reset it to run again.", 409)
            if not self.running:
                self.running = True
                self.events.add("dataset", "info", f"Replay started at {self.row_index} s.", "replay")
            return self.replay_status()

    def pause(self) -> dict[str, Any]:
        with self._lock:
            if self.running:
                self.running = False
                self._disarm_device()
                self.events.add("dataset", "info", f"Replay paused at {self.row_index} s; outputs disarmed.", "replay")
            return self.replay_status()

    def reset(self) -> dict[str, Any]:
        with self._lock:
            self._disarm_device()
            self._reset_replay_state()
            self.events.add("dataset", "info", "Replay reset; outputs disarmed.", "replay")
            return self.replay_status()

    def replay_status(self) -> dict[str, Any]:
        total = len(self.job.rows) if self.job is not None else 0
        return {
            "running": self.running, "row_index": self.row_index, "total_rows": total,
            "done": bool(total and self.row_index >= total),
            "progress": (self.row_index / total) if total else 0.0,
            "prepared": self.job is not None,
        }

    def _replay_loop(self) -> None:
        next_t = time.monotonic() + self.tick_s
        while not self._stop.wait(max(0.0, next_t - time.monotonic())):
            now = time.monotonic()
            next_t += self.tick_s
            if next_t < now:  # fell behind (sleep/suspend): do not burst-replay
                next_t = now + self.tick_s
            with self._lock:
                if self.running and self.job is not None:
                    try:
                        self.step()
                    except Exception as exc:  # never let the worker die silently
                        self.running = False
                        self._stop_device_locally()
                        self.last_error = f"Replay stopped by an internal error: {exc}"
                        self.events.add("system", "critical", self.last_error, "replay", "active")

    def step(self) -> None:
        """Replay one one-second bin; run only the active, longest-eligible model."""
        with self._lock:
            self._run_one_second()

    def _run_one_second(self) -> None:
        job = self.job
        link = self.link
        if job is None:
            return
        idx = self.row_index
        if idx >= len(job.rows):
            self.running = False
            self._disarm_device()
            return

        row = job.rows[idx]
        elapsed = float(row["elapsed_s"])
        self.buffer.append({k: row[k] for k in S.FEATURE_KEYS})
        self.buffer = self.buffer[-max(S.WINDOWS_S):]
        completed_seconds = idx + 1

        supported_windows = [w for w in S.WINDOWS_S if w <= job.duration_s]
        active_window = select_active_window(completed_seconds, supported_windows)
        previous_active_window = self.active_model_window

        # A longer model takes over immediately; clear the shorter model's
        # forecast first so a failed inference cannot leave it in control.
        if active_window != previous_active_window:
            self.active_model_window = active_window
            self.latest_prediction = None
            self.latest_prediction_window = active_window
            self.latest_prediction_model = f"{active_window}s XGBoost" if active_window is not None else None
            self.latest_prediction_elapsed_s = None
            self.latest_prediction_input_start_s = None
            self.latest_prediction_input_end_s = None
            if active_window is not None:
                self.events.add(
                    "prediction", "info",
                    f"{active_window}s model took over at {completed_seconds} s"
                    + (f"; {previous_active_window}s model stopped." if previous_active_window else "."),
                    "scheduler")

        prediction_updated = False
        model_window_to_run = model_to_run_at(completed_seconds, supported_windows,
                                              interval_s=S.PREDICTION_INTERVAL_S)
        if model_window_to_run is not None:
            active_window = model_window_to_run
            window_rows = latest_window(self.buffer, active_window)
            if len(window_rows) != active_window:
                self.latest_prediction = None
                self.last_error = (f"{active_window}s model requires {active_window} recent one-second rows; "
                                   f"only {len(window_rows)} are available.")
                self.events.add("prediction", "critical", self.last_error, "scheduler", "active")
            else:
                try:
                    predictor = self.ensure_predictor()
                    prediction, feature_summary = predictor.predict(window_rows, active_window)
                    input_start = completed_seconds - active_window + 1
                    input_end = completed_seconds
                    record = {
                        "id": self._next_id("prediction"),
                        "elapsed_s": int(completed_seconds),
                        "model_window_s": int(active_window),
                        "window_start_s": int(input_start),
                        "window_end_s": int(input_end),
                        "input_rows": int(len(window_rows)),
                        "predicted_peak_gpu_c": float(prediction),
                        "current_gpu_temp_c": float(row["temp_gpu_c"]),
                        "inference_ms": float(getattr(predictor, "last_inference_ms", 0.0)),
                        "feature_summary": feature_summary,
                        "timestamp": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                    }
                    self.latest_prediction = float(prediction)
                    self.latest_prediction_window = int(active_window)
                    self.latest_prediction_model = f"{active_window}s XGBoost"
                    self.latest_prediction_elapsed_s = int(completed_seconds)
                    self.latest_prediction_input_start_s = int(input_start)
                    self.latest_prediction_input_end_s = int(input_end)
                    self.latest_prediction_record = record
                    self.prediction_history.append(record)
                    self.last_error = None
                    prediction_updated = True
                    self.events.add(
                        "prediction", "info",
                        f"{active_window}s model predicted a {prediction:.2f} °C GPU peak at {completed_seconds} s "
                        f"(rows {input_start}-{input_end}).", "predictor")
                except Exception as exc:
                    # Never fall back to a shorter model or keep a prior forecast.
                    self.latest_prediction = None
                    self.latest_prediction_elapsed_s = None
                    self.latest_prediction_input_start_s = None
                    self.latest_prediction_input_end_s = None
                    self.last_error = f"Active {active_window}s model failed at {completed_seconds}s: {exc}"
                    self.events.add("prediction", "critical", self.last_error, "predictor", "active")

        active_prediction = self.latest_prediction
        active_prediction_window = self.active_model_window
        active_prediction_elapsed = self.latest_prediction_elapsed_s
        active_prediction_age = (completed_seconds - active_prediction_elapsed
                                 if active_prediction_elapsed is not None else None)
        active_prediction_mode = "exclusive_rolling_window"
        if active_prediction is None:
            active_prediction_mode = ("prediction_stale_failsafe" if active_window is not None
                                      else "waiting_for_first_model")
        elif active_prediction_age is not None and active_prediction_age > 2 * S.PREDICTION_INTERVAL_S:
            active_prediction = None
            active_prediction_mode = "prediction_stale_failsafe"

        if active_prediction_mode != self._last_mode:
            if active_prediction_mode == "prediction_stale_failsafe":
                self.events.add("prediction", "warning",
                                f"No fresh prediction from the active model at {completed_seconds} s. "
                                "The heater request is withheld until a fresh prediction arrives.",
                                "scheduler", "active")
            elif self._last_mode == "prediction_stale_failsafe":
                self.events.add("prediction", "info", "Fresh prediction restored.", "scheduler", "resolved")
            self._last_mode = active_prediction_mode

        tier = expected_tier(active_prediction)
        tier_name = tier["tier"] if tier else None
        if tier_name != self._last_expected_tier:
            if tier_name is not None:
                self.events.add(
                    "cooling", "warning" if tier_name == "Critical" else "info",
                    f"Predicted peak {active_prediction:.1f} °C maps to the {tier_name} cooling tier "
                    f"({tier['fan_pwm_pct']:.1f}% fan PWM in the prototype configuration).", "cooling policy")
            self._last_expected_tier = tier_name

        power_cmd = heater_command_from_gpu_power(row["power_draw_w"], job.power_min_w, job.power_max_w)

        prior_telem = link.telemetry(max_age_s=S.SERIAL_STALE_S) if link.connected and link.ready else None
        hardware_blocked = False
        telemetry_degraded = bool(link.connected and link.ready and prior_telem is None)
        sensor_degraded = bool(prior_telem and prior_telem.get("sensor_degraded"))
        if link.connected and link.ready and prior_telem is not None:
            if (prior_telem.get("safety_state") in FAULT_STATES
                    or not bool(prior_telem.get("sensor_ok"))
                    or bool(prior_telem.get("requires_rearm"))):
                # A confirmed hardware fault stays latched until the operator
                # explicitly clears it after physical feedback has recovered.
                self._stop_device_locally()
                hardware_blocked = True

        sent_cmd = None
        if link.connected and link.ready and not hardware_blocked:
            heater_command_pct = (0.0 if (telemetry_degraded or sensor_degraded)
                                  else power_cmd["heater_pwm_pct"])
            sent_cmd = link.send_command(
                elapsed_s=elapsed,
                gpu_power_w=row["power_draw_w"],
                heater_pwm_pct=heater_command_pct,
                predicted_peak_gpu_c=active_prediction,
                prediction_window_s=active_prediction_window,
                armed=bool(self.device_armed),
                prediction_mode=active_prediction_mode,
            )
            if sent_cmd is None:
                self._stop_device_locally()
                hardware_blocked = True
                self.last_error = ("Serial command could not be sent. ESP32 watchdog will place "
                                   "outputs in the safe state.")
                self.events.add("hardware", "critical", self.last_error, "serial link", "active")
            else:
                self.last_command_seq = int(sent_cmd.get("seq", -1))

        self.latest_row = {
            "id": self._next_id("replay"),
            "elapsed_s": float(completed_seconds),
            "gpu_power_w": row["power_draw_w"],
            "util_gpu_pct": row["util_gpu_pct"],
            "util_mem_pct": row["util_mem_pct"],
            "mem_used_mib": row["mem_used_mib"],
            "mem_free_mib": row["mem_free_mib"],
            "current_gpu_temp_c": row["temp_gpu_c"],
            "gpu_mem_temp_c": row["temp_mem_c"],
            "heater_pwm_pct": power_cmd["heater_pwm_pct"],  # workload-mapped request
            "heater_pwm_sent_pct": float(sent_cmd["heater_pwm_pct"]) if sent_cmd else 0.0,
            "heater_target_w": power_cmd["heater_target_w"],
            "predicted_peak_gpu_c": active_prediction,
            "prediction_window_s": active_prediction_window,
            "prediction_model": self.latest_prediction_model,
            "prediction_input_start_s": self.latest_prediction_input_start_s,
            "prediction_input_end_s": self.latest_prediction_input_end_s,
            "prediction_mode": active_prediction_mode,
            "prediction_age_s": active_prediction_age,
            "prediction_updated": prediction_updated,
            "active_model_due": model_window_to_run is not None,
            "expected_tier": tier_name,
            "command_sent": sent_cmd is not None,
            "command_seq": sent_cmd.get("seq") if sent_cmd else None,
            "telemetry_degraded": telemetry_degraded,
            "sensor_degraded": sensor_degraded,
        }
        self.replay_history.append(dict(self.latest_row))
        self.row_index += 1

        telem = link.telemetry(max_age_s=S.SERIAL_STALE_S) if link.connected and link.ready else None
        if telem and (telem.get("safety_state") in FAULT_STATES
                      or not bool(telem.get("sensor_ok"))
                      or bool(telem.get("requires_rearm"))):
            self._stop_device_locally()
            hardware_blocked = True

        if self.row_index >= len(job.rows):
            self.running = False
            if hardware_blocked:
                self._stop_device_locally()
            else:
                self._disarm_device()
            self.events.add("dataset", "info",
                            "CSV replay complete. Model results are retained and outputs were disarmed.", "replay")

    # ----------------------------------------------------------------- device
    def _disarm_device(self) -> bool:
        """Send an explicit disarm. Returns True only when the command was written."""
        was_armed = self.device_armed
        self.device_armed = False
        link = self.link
        if not (link.connected and link.ready):
            return False
        try:
            sent = link.send_disarm()
        except Exception as exc:
            self.last_error = f"Could not send ESP32 disarm command: {exc}"
            self.events.add("hardware", "critical", self.last_error, "serial link", "active")
            return False
        if sent is None:
            self.last_error = ("The ESP32 disarm command was not confirmed as sent. Do not assume the "
                               "hardware is disarmed; check the live telemetry and USB connection.")
            self.events.add("hardware", "critical", self.last_error, "serial link", "active")
            return False
        self.last_command_seq = int(sent.get("seq", -1))
        if was_armed:
            self.events.add("hardware", "info",
                            f"Disarm command sent (seq {self.last_command_seq}); waiting for firmware confirmation.",
                            "operator")
        return True

    def _stop_device_locally(self) -> None:
        """Drop the PC arm request and stop keepalives without clearing a fault latch."""
        if self.device_armed:
            self.events.add("safety", "warning",
                            "PC arm request dropped because the hardware reported a fault or the link failed.",
                            "safety policy", "active")
        self.device_armed = False
        self.link.suspend_heartbeat()

    def ports(self) -> list[str]:
        return SerialDeviceLink.list_ports()

    def connect(self, port: str) -> dict[str, Any]:
        with self._lock:
            if not port or not isinstance(port, str):
                raise EngineError("no_port", "Select a detected ESP32 COM port first.", 422)
            if port not in self.ports():
                raise EngineError("port_not_found", f"{port} is not a detected serial port. Refresh the port list.", 404)
            self.device_armed = False
            self.safety_confirmed = False
            try:
                self.link.connect(port, S.BAUD_RATE)
            except Exception as exc:
                self.events.add("hardware", "critical", str(exc), "serial link", "active")
                raise EngineError("connect_failed", str(exc), 502) from exc
            self.last_command_seq = None
            self.events.add("hardware", "info",
                            f"Opened {port} at {S.BAUD_RATE} baud. Waiting for the protocol v{S.FIRMWARE_PROTOCOL} hello.",
                            "serial link")
            return self.device_status()

    def disconnect(self) -> dict[str, Any]:
        with self._lock:
            was_connected = self.link.connected
            port = self.link.port
            self._disarm_device()
            self.link.close()
            self.device_armed = False
            self.safety_confirmed = False
            if was_connected:
                self.events.add("hardware", "info", f"Disconnected from {port}.", "operator")
            return self.device_status()

    def _fresh_telemetry(self) -> dict[str, Any] | None:
        link = self.link
        return link.telemetry(max_age_s=S.SERIAL_STALE_S) if link.connected and link.ready else None

    def arm_blockers(self, telem: dict[str, Any] | None) -> list[str]:
        link = self.link
        blockers: list[str] = []
        if not link.connected:
            return ["The ESP32 is not connected."]
        if not link.ready:
            return [f"No protocol v{S.FIRMWARE_PROTOCOL} hello has been received from the ESP32."]
        if not link.sequence_synced:
            return ["Waiting for telemetry sequence synchronization."]
        if not telem:
            return [f"Live telemetry is missing or older than {S.SERIAL_STALE_S:.0f} seconds."]
        if not telem.get("sensor_ok"):
            blockers.append("The DS18B20 sensor is not reporting healthy readings.")
        if telem.get("pwm_init_ok") is not True:
            blockers.append("ESP32 PWM initialization has not been confirmed.")
        if telem.get("requires_rearm"):
            blockers.append("A safety lock is active. Clear the recovered fault first.")
        temp = telem.get("sensor_temp_c")
        try:
            temp_ok = temp is not None and float(temp) < S.RIG_SOFTWARE_CUTOFF_C
        except (TypeError, ValueError):
            temp_ok = False
        if not temp_ok:
            blockers.append(f"The rig temperature is not confirmed below the {S.RIG_SOFTWARE_CUTOFF_C:.0f} °C cutoff.")
        if self.job is None:
            blockers.append("No replay has been prepared.")
        elif not self.running:
            blockers.append("The replay is not running.")
        return blockers

    def arm(self, safety_confirmed: bool) -> dict[str, Any]:
        with self._lock:
            telem = self._fresh_telemetry()
            blockers = self.arm_blockers(telem)
            if not safety_confirmed:
                blockers.append("The hardware protection checklist has not been confirmed.")
            if blockers:
                self.events.add("safety", "warning", "Arm refused: " + " ".join(blockers), "safety policy")
                raise EngineError("arm_refused", "Arming refused. " + " ".join(blockers), 409)
            self.safety_confirmed = True
            self.device_armed = True
            self.events.add("hardware", "warning",
                            "Arm requested by the operator. The request is sent with the next replay command; "
                            "the ESP32 decides whether to accept it.", "operator")
            return self.device_status()

    def disarm(self) -> dict[str, Any]:
        with self._lock:
            link = self.link
            telem = self._fresh_telemetry()
            latched = bool(telem and telem.get("requires_rearm"))
            sent = False
            if link.connected and link.ready and link.sequence_synced and not latched:
                sent = self._disarm_device()
            else:
                # Never clear a latch from here; that is the clear-fault path.
                if self.device_armed:
                    self.events.add("hardware", "info", "PC arm request dropped by the operator.", "operator")
                self.device_armed = False
                link.suspend_heartbeat()
            status = self.device_status()
            status["disarm_command_sent"] = sent
            return status

    def clear_recovered_fault(self) -> dict[str, Any]:
        with self._lock:
            link = self.link
            telem = self._fresh_telemetry()
            allowed = can_clear_recovered_fault(
                telem, link_connected=link.connected, link_ready=link.ready,
                sequence_synced=link.sequence_synced, cutoff_c=S.RIG_SOFTWARE_CUTOFF_C)
            if not allowed:
                self.events.add("safety", "warning",
                                "Clear-fault request refused by the safety policy.", "safety policy")
                raise EngineError(
                    "clear_refused",
                    "The safety policy does not allow clearing this fault. It needs a live link, a healthy "
                    f"DS18B20 below {S.RIG_SOFTWARE_CUTOFF_C:.0f} °C, good PWM initialization and a recoverable "
                    "lock. Over-temperature and PWM-init lockouts need inspection and an ESP32 restart.", 409)
            sent = self._disarm_device()
            if not sent:
                raise EngineError("clear_not_sent", self.last_error or "The disarm command could not be sent.", 502)
            self.events.add("safety", "info",
                            "Recoverable fault clear requested: explicit disarm sent. Heater stays OFF; "
                            "this does not certify the fan.", "operator")
            status = self.device_status()
            status["disarm_command_sent"] = True
            return status

    def device_phase(self, telem: dict[str, Any] | None) -> str:
        link = self.link
        if link.connected and link.ready and not link.sequence_synced:
            return "synchronizing"
        if link.connected and link.ready and telem:
            return "online"
        if link.connected and link.ready:
            return "stale"
        if link.connected:
            return "error" if link.error else "waiting_hello"
        return "error" if link.error else "offline"

    def device_status(self) -> dict[str, Any]:
        link = self.link
        telem = self._fresh_telemetry()
        now = time.monotonic()
        last_rx_age = (now - link.last_rx_monotonic) if link.last_rx_monotonic is not None else None
        telem_age = None
        if telem and telem.get("_received_monotonic") is not None:
            telem_age = max(0.0, now - float(telem["_received_monotonic"]))
        blockers = self.arm_blockers(telem)
        can_clear = can_clear_recovered_fault(
            telem, link_connected=link.connected, link_ready=link.ready,
            sequence_synced=link.sequence_synced, cutoff_c=S.RIG_SOFTWARE_CUTOFF_C)
        ack = telem.get("ack_seq") if telem else None
        ack_state = "none"
        if self.last_command_seq is not None:
            try:
                ack_state = ("acknowledged" if link.last_ack_seq_seen >= self.last_command_seq else "pending")
            except TypeError:
                ack_state = "pending"
        return {
            "phase": self.device_phase(telem),
            "connected": link.connected, "ready": link.ready, "sequence_synced": link.sequence_synced,
            "port": link.port, "baud": S.BAUD_RATE, "protocol": S.FIRMWARE_PROTOCOL,
            "error": link.error,
            "connection_age_s": link.connection_age_s,
            "last_rx_age_s": last_rx_age,
            "telemetry_age_s": telem_age,
            "telemetry_fresh": telem is not None,
            "stale_after_s": S.SERIAL_STALE_S,
            "hello": clean(link.latest_hello) if link.latest_hello else None,
            "armed_requested": self.device_armed,
            "safety_confirmed": self.safety_confirmed,
            "can_arm": not blockers,
            "arm_blockers": blockers,
            "can_clear_fault": bool(can_clear),
            "last_command": clean(link.last_command) if link.last_command else None,
            "last_command_seq": self.last_command_seq,
            "last_ack_seq": link.last_ack_seq_seen if link.last_ack_seq_seen >= 0 else None,
            "telemetry_ack_seq": ack,
            "ack_state": ack_state,
            "telemetry": clean(telem) if telem else None,
        }

    def _monitor_loop(self) -> None:
        while not self._stop.wait(0.25):
            try:
                with self._lock:
                    self.poll_device()
            except Exception:
                pass

    def poll_device(self) -> None:
        """Record telemetry samples and log device/safety transitions."""
        link = self.link
        if not link.connected or not link.ready:
            # Never preserve an armed state across USB loss or protocol mismatch.
            if self.device_armed:
                self.events.add("safety", "critical",
                                "Serial link lost while armed. PC arm request dropped; the ESP32 watchdog "
                                "forces its own safe state.", "safety policy", "active")
            self.device_armed = False
            link.suspend_heartbeat()
        if link.error and link.error != self._last_link_error:
            self.events.add("hardware", "critical", link.error, "serial link", "active")
        self._last_link_error = link.error

        telem = self._fresh_telemetry()
        phase = self.device_phase(telem)
        if phase != self._last_phase:
            previous = self._last_phase
            self._last_phase = phase
            if phase == "online":
                self.events.add("hardware", "info",
                                f"ESP32 online on {link.port}: protocol v{S.FIRMWARE_PROTOCOL} handshake complete, telemetry live.",
                                "serial link", "resolved" if previous == "stale" else "logged")
            elif phase == "stale":
                self.events.add("hardware", "warning",
                                f"ESP32 telemetry is missing or older than {S.SERIAL_STALE_S:.0f} s. Arming is disabled.",
                                "serial link", "active")
            elif phase == "synchronizing":
                self.events.add("hardware", "info", "Hello received; synchronizing the command sequence.", "serial link")
            elif phase == "offline" and previous not in (None, "offline"):
                self.events.add("hardware", "warning", "ESP32 link is offline.", "serial link")

        if telem:
            state = str(telem.get("safety_state", "UNKNOWN"))
            if state != self._last_safety_state:
                reason = str(telem.get("reason", ""))
                previous = self._last_safety_state
                if state in FAULT_STATES:
                    category = "safety" if state in ("RIG_OVER_TEMP_LOCKOUT", "REARM_REQUIRED", "HOST_TIMEOUT_FAILSAFE") else "hardware"
                    self.events.add(category, "critical", f"ESP32 safety state {state}: {reason}", "ESP32 firmware", "active")
                elif state in ADVISORY_STATES:
                    self.events.add("hardware", "warning" if state == "SENSOR_RETRY" else "info",
                                    f"ESP32 status {state}: {reason}", "ESP32 firmware")
                elif previous in FAULT_STATES:
                    self.events.add("safety", "info", f"Recovered from {previous}: now {state}. {reason}",
                                    "ESP32 firmware", "resolved")
                else:
                    self.events.add("hardware", "info", f"ESP32 status {state}: {reason}", "ESP32 firmware")
                self._last_safety_state = state
            fw_tier = telem.get("tier")
            if fw_tier != self._last_fw_tier:
                if self._last_fw_tier is not None or fw_tier not in (None, "WAITING"):
                    self.events.add("cooling", "info",
                                    f"ESP32 selected cooling tier {fw_tier} (fan PWM applied "
                                    f"{telem.get('fan_pwm_applied_pct')}%).", "ESP32 firmware")
                self._last_fw_tier = fw_tier
            fw_armed = bool(telem.get("armed"))
            if self._last_fw_armed is not None and fw_armed != self._last_fw_armed:
                self.events.add("hardware", "warning" if fw_armed else "info",
                                "ESP32 confirms hardware ARMED." if fw_armed else "ESP32 confirms hardware DISARMED.",
                                "ESP32 firmware")
            self._last_fw_armed = fw_armed
            cmd_error = str(telem.get("last_command_error") or "")
            if cmd_error and cmd_error != self._last_cmd_error:
                self.events.add("hardware", "warning", f"ESP32 rejected a command: {cmd_error}", "ESP32 firmware")
            self._last_cmd_error = cmd_error
            self._record_telemetry_sample(telem)

    def _record_telemetry_sample(self, telem: dict[str, Any]) -> None:
        try:
            received = float(telem.get("_received_monotonic"))
        except (TypeError, ValueError):
            return
        if self._last_sample_rx is not None and received - self._last_sample_rx < TELEMETRY_SAMPLE_PERIOD_S:
            return
        if self._telemetry_first_rx is None:
            self._telemetry_first_rx = received
        self._last_sample_rx = received
        sample: dict[str, Any] = {
            "id": self._next_id("telemetry"),
            "t": round(received - self._telemetry_first_rx, 2),
            "replay_s": float(self.row_index) if self.job is not None else None,
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        }
        for field in TELEMETRY_FIELDS:
            sample[field] = telem.get(field)
        self.telemetry_history.append(sample)

    # ----------------------------------------------------------------- status
    def prediction_status(self) -> dict[str, Any]:
        completed = self.row_index
        age = (completed - self.latest_prediction_elapsed_s
               if self.latest_prediction_elapsed_s is not None else None)
        row = self.latest_row or {}
        mode = row.get("prediction_mode") or ("waiting" if self.job is None else "waiting_for_first_model")
        usable = self.latest_prediction if mode == "exclusive_rolling_window" else None
        record = self.latest_prediction_record
        next_due = None
        if self.job is not None and completed < len(self.job.rows):
            supported = [w for w in S.WINDOWS_S if w <= self.job.duration_s]
            for sec in range(completed + 1, min(len(self.job.rows), completed + 60) + 1):
                if model_to_run_at(sec, supported, interval_s=S.PREDICTION_INTERVAL_S) is not None:
                    next_due = sec
                    break
        return clean({
            "active_window_s": self.active_model_window,
            "model": self.latest_prediction_model,
            "predicted_peak_gpu_c": usable,
            "raw_latest_prediction_c": self.latest_prediction,
            "current_gpu_temp_c": row.get("current_gpu_temp_c"),
            "prediction_elapsed_s": self.latest_prediction_elapsed_s,
            "input_start_s": self.latest_prediction_input_start_s,
            "input_end_s": self.latest_prediction_input_end_s,
            "input_rows": record.get("input_rows") if (record and self.latest_prediction is not None) else None,
            "inference_ms": record.get("inference_ms") if record else None,
            "timestamp": record.get("timestamp") if record else None,
            "feature_summary": record.get("feature_summary") if (record and self.latest_prediction is not None) else None,
            "age_s": age,
            "fresh_limit_s": 2 * S.PREDICTION_INTERVAL_S,
            "mode": mode,
            "expected": expected_tier(usable),
            "next_due_s": next_due,
            "count": self._ids["prediction"],
        })

    def system_state(self, device: dict[str, Any], prediction: dict[str, Any]) -> dict[str, str]:
        telem = device.get("telemetry")
        if telem and (telem.get("requires_rearm") or telem.get("safety_state") in FAULT_STATES):
            return {"key": "lockout", "label": "Safety lockout",
                    "detail": f"{telem.get('safety_state')}: {telem.get('reason', '')}"}
        if device["phase"] in ("error", "stale"):
            return {"key": "warning", "label": "Warning",
                    "detail": device.get("error") or "ESP32 telemetry is stale."}
        if telem and telem.get("sensor_degraded"):
            return {"key": "warning", "label": "Warning", "detail": "DS18B20 is retrying; heater is held OFF."}
        if prediction["mode"] == "prediction_stale_failsafe":
            return {"key": "warning", "label": "Warning", "detail": "The active model has no fresh prediction."}
        if self.last_error:
            return {"key": "warning", "label": "Warning", "detail": self.last_error}
        if telem and telem.get("fan_demand_active") and telem.get("armed"):
            return {"key": "cooling", "label": "Cooling active",
                    "detail": f"ESP32 tier {telem.get('tier')} at {telem.get('fan_pwm_applied_pct')}% fan PWM."}
        if self.running and prediction["predicted_peak_gpu_c"] is not None:
            return {"key": "predicting", "label": "Predicting thermal conditions",
                    "detail": f"{prediction['active_window_s']}s model is active."}
        if self.running:
            return {"key": "processing", "label": "Processing telemetry",
                    "detail": "Replaying one-second rows; waiting for the first model stage."}
        if self.job is None:
            return {"key": "waiting", "label": "Waiting for workload", "detail": "Upload and prepare a GPU CSV."}
        total = len(self.job.rows)
        if self.row_index >= total:
            return {"key": "waiting", "label": "Replay complete", "detail": "Reset the replay to run it again."}
        return {"key": "waiting", "label": "Waiting for workload", "detail": "Replay is prepared and paused."}

    def status(self) -> dict[str, Any]:
        with self._lock:
            device = self.device_status()
            prediction = self.prediction_status()
            return clean({
                "app": "eco-dc",
                "version": APP_VERSION,
                "epoch": self.epoch,
                "server_time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "system": self.system_state(device, prediction),
                "device": device,
                "replay": self.replay_status(),
                "prediction": prediction,
                "latest_row": self.latest_row,
                "workload": self.workload_status(),
                "models": self.models_status(),
                "last_error": self.last_error,
                "limits": self.limits(),
            })

    def limits(self) -> dict[str, Any]:
        low, medium, high = S.TIER_BOUNDS_C
        return {
            "tiers": [
                {"tier": "Low", "from_c": None, "to_c": low, "fan_pwm_pct": S.PWM_BY_TIER["Low"]},
                {"tier": "Medium", "from_c": low, "to_c": medium, "fan_pwm_pct": S.PWM_BY_TIER["Medium"]},
                {"tier": "High", "from_c": medium, "to_c": high, "fan_pwm_pct": S.PWM_BY_TIER["High"]},
                {"tier": "Critical", "from_c": high, "to_c": None, "fan_pwm_pct": S.PWM_BY_TIER["Critical"]},
            ],
            "heater_max_pwm_pct": S.HEATER_MAX_PWM_PCT,
            "heater_max_power_w": S.HEATER_MAX_POWER_W,
            "heater_max_safe_power_w": S.HEATER_MAX_SAFE_POWER_W,
            "heater_supply_v": S.HEATER_SUPPLY_V,
            "heater_resistance_ohm": S.HEATER_RESISTANCE_OHM,
            "rig_software_cutoff_c": S.RIG_SOFTWARE_CUTOFF_C,
            "serial_stale_s": S.SERIAL_STALE_S,
            "prediction_interval_s": S.PREDICTION_INTERVAL_S,
            "windows_s": list(S.WINDOWS_S),
        }

    def live(self, epoch: int = 0, replay_after: int = 0, telemetry_after: int = 0,
             prediction_after: int = 0, event_after: int = 0) -> dict[str, Any]:
        """Status plus only the history records the caller has not seen yet."""
        with self._lock:
            if epoch != self.epoch:
                replay_after = telemetry_after = prediction_after = 0
            delta = {
                "replay": [r for r in self.replay_history if r["id"] > replay_after],
                "telemetry": [t for t in self.telemetry_history if t["id"] > telemetry_after],
                "predictions": [p for p in self.prediction_history if p["id"] > prediction_after],
                "events": self.events.after(event_after),
            }
            return {"type": "live", "status": self.status(), "delta": clean(delta)}

    def series(self) -> dict[str, Any]:
        with self._lock:
            return clean({
                "epoch": self.epoch,
                "replay": list(self.replay_history),
                "telemetry": list(self.telemetry_history),
                "predictions": list(self.prediction_history),
            })

    def analytics_summary(self, **params: Any) -> dict[str, Any]:
        with self._lock:
            replay = list(self.replay_history)
            telemetry = list(self.telemetry_history)
        return clean(analytics.summarize(replay, telemetry, **params))

    def system_info(self) -> dict[str, Any]:
        def version(module: str) -> str | None:
            try:
                return str(__import__(module).__version__)
            except Exception:
                return None
        release = None
        release_file = ROOT / "RELEASE_VERSION.txt"
        if release_file.is_file():
            release = release_file.read_text(encoding="utf-8", errors="replace").strip()
        try:
            model_dir = str(self.model_root.relative_to(ROOT))
        except ValueError:
            model_dir = str(self.model_root)
        return clean({
            "app": "ECO-DC", "version": APP_VERSION, "engine_release": release,
            "firmware_protocol": S.FIRMWARE_PROTOCOL, "baud": S.BAUD_RATE,
            "python": sys.version.split()[0], "platform": platform.platform(),
            "dependencies": {
                "fastapi": version("fastapi"), "uvicorn": version("uvicorn"),
                "xgboost": version("xgboost"), "pandas": version("pandas"),
                "numpy": version("numpy"), "pyserial": version("serial"),
            },
            "model_directory": model_dir,
            "storage": {
                "kind": "memory only",
                "replay_rows_max": REPLAY_HISTORY_MAX, "telemetry_samples_max": TELEMETRY_HISTORY_MAX,
                "predictions_max": PREDICTION_HISTORY_MAX, "events_max": self.events._events.maxlen,
                "note": "History is kept in memory and cleared when the backend stops. Nothing is written to disk or sent anywhere.",
            },
            "firmware": firmware_constants(),
            "limits": self.limits(),
            "models": self.models_status(),
            "streamlit_fallback": (ROOT / "app.py").is_file(),
        })
