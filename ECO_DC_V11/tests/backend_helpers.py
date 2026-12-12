"""Shared helpers for the backend tests: a fake serial port and telemetry builder."""
from __future__ import annotations

import io
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from backend.engine import EcoDcEngine

ROOT = Path(__file__).resolve().parents[1]

NVIDIA_COLUMNS = {
    "power_draw_w": "power.draw [W]",
    "util_gpu_pct": "utilization.gpu [%]",
    "util_mem_pct": "utilization.memory [%]",
    "mem_used_mib": "memory.used [MiB]",
    "mem_free_mib": "memory.free [MiB]",
    "temp_gpu_c": "temperature.gpu",
    "temp_mem_c": "temperature.memory",
}


class FakeSerial:
    def __init__(self):
        self.payloads: list[dict] = []
        self.fail = False

    def write(self, payload: bytes) -> int:
        if self.fail:
            raise OSError("simulated USB failure")
        self.payloads.append(json.loads(payload.decode("utf-8")))
        return len(payload)

    def flush(self) -> None:
        return None

    def close(self) -> None:
        return None


def make_csv(seconds: int = 70, drop: str | None = None) -> bytes:
    t = np.arange(seconds)
    frame = pd.DataFrame({
        "timestamp": t,
        NVIDIA_COLUMNS["power_draw_w"]: 80 + 100 * (t / max(1, seconds - 1)),
        NVIDIA_COLUMNS["util_gpu_pct"]: np.clip(20 + t, 0, 100),
        NVIDIA_COLUMNS["util_mem_pct"]: np.clip(10 + t / 2, 0, 100),
        NVIDIA_COLUMNS["mem_used_mib"]: 2000 + 10 * t,
        NVIDIA_COLUMNS["mem_free_mib"]: 14000 - 10 * t,
        NVIDIA_COLUMNS["temp_gpu_c"]: 45 + t / 5,
        NVIDIA_COLUMNS["temp_mem_c"]: 50 + t / 5,
    })
    if drop:
        frame = frame.drop(columns=[NVIDIA_COLUMNS[drop]])
    buf = io.StringIO()
    frame.to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8")


def make_engine() -> EcoDcEngine:
    """Engine without background threads so tests step the replay deterministically."""
    return EcoDcEngine(start_threads=False, preload_models=False)


def attach_fake_device(engine: EcoDcEngine) -> FakeSerial:
    fake = FakeSerial()
    link = engine.link
    link.ser = fake
    link.port = "COM_TEST"
    link.connected = True
    link.ready = True
    link.sequence_synced = True
    link.connected_at = time.monotonic()
    return fake


def set_telemetry(engine: EcoDcEngine, age_s: float = 0.0, **overrides) -> dict:
    msg = {
        "type": "telemetry", "ack_seq": -1, "last_seq": 0,
        "sensor_ok": True, "sensor_degraded": False, "sensor_temp_c": 27.5,
        "pwm_init_ok": True, "requires_rearm": False, "armed": False,
        "tier": "WAITING", "safety_state": "DISARMED", "reason": "Outputs disarmed",
        "fan_pwm_applied_pct": 0.0, "heater_pwm_applied_pct": 0.0, "heater_pwm_requested_pct": 0.0,
        "heater_power_est_w": 0.0, "fan_rpm": 0, "fan_ok": False, "fan_demand_active": False,
        "last_command_error": "",
    }
    msg.update(overrides)
    msg["_received_monotonic"] = time.monotonic() - age_s
    engine.link.latest_telemetry = msg
    engine.link.last_rx_monotonic = msg["_received_monotonic"]
    return msg


def prepared_engine(seconds: int = 70) -> EcoDcEngine:
    engine = make_engine()
    engine.upload(make_csv(seconds), "job.csv")
    engine.prepare()
    return engine
