# ECO-DC: existing system (V10) and how V11 wraps it

## Phase 1 findings: what V10 does

| File | Responsibility | Changed in V11 |
| --- | --- | --- |
| `config/settings.py` | Model windows (10…600 s), 10 s prediction interval, tier bounds 35/45/71 °C, tier PWM 30/30/47.8/100 %, 115200 baud, 5 s telemetry staleness, 12 V / 15 Ω heater, 60 % heater cap, 45 °C rig cutoff, protocol 7, seven features and their column aliases | No |
| `src/data_pipeline.py` | Reads CSV (utf-8, cp1252, latin1), auto-maps columns from aliases, detects the time base, validates ranges, aggregates or interpolates to one row per second | No |
| `src/predictor.py` | Loads the nine boosters, checks feature names and count, averages the last N rows per feature, predicts peak GPU temperature | No |
| `src/prediction_schedule.py` | Exclusive staged takeover: the longest eligible window owns the stage and refreshes every 10 s | No |
| `src/power_mapping.py` | Scales GPU power (job min…max) to 0…60 % heater PWM and an estimated wattage | No |
| `src/serial_link.py` | `SerialDeviceLink`: opens the port with DTR/RTS low, reader thread, hello and sequence sync, command validation, 0.75 s heartbeat with a 10 s arm lease and 2.5 s heater lease, explicit disarm on close | No |
| `src/safety_policy.py` | Decides when an explicit disarm may clear a recoverable latch | No |
| `firmware/esp32/ECO_DC_ESP32.ino` | Final safety authority: pins 4/18/19/34, 3 s host watchdog, sensor and tach supervision, tier selection, fault latching | No |
| `app.py` | Streamlit page: session state, `run_one_second()`, device panel, CSV panel, charts | No (kept as fallback) |

## How V11 uses it

`backend/engine.py` holds one `EcoDcEngine`. Its `_run_one_second()` is a line-for-line port
of `app.py::run_one_second()` that calls the same functions in the same order:

```
select_active_window → model_to_run_at → latest_window → XGBoostPredictor.predict
→ heater_command_from_gpu_power → SerialDeviceLink.send_command
```

Behaviour carried over exactly:

- A longer model's takeover clears the shorter model's forecast before its first inference.
- A failed inference never falls back to a shorter model or keeps an old forecast.
- A prediction older than 20 s (2 × interval) is withheld (`prediction_stale_failsafe`).
- A hardware fault, bad sensor or `requires_rearm` drops the PC arm request and suspends the heartbeat.
- Stale telemetry or a degraded sensor sends 0 % heater while keeping the watchdog alive.
- Pause, reset, replay end, upload, prepare and disconnect send an explicit disarm.
- USB loss or protocol mismatch never preserves an armed state.

Two background threads replace Streamlit's fragments: a 1 Hz replay worker and a 4 Hz device
monitor. Both take the same lock, so there is one replay worker and one serial owner.
The server runs with a single process (`workers=1`).

Deliberate differences from the Streamlit page:

- `POST /api/device/disarm` never clears a safety latch. Clearing is only possible through
  `POST /api/device/clear-recovered-fault`, which asks `safety_policy.can_clear_recovered_fault`.
- Requests whose `Origin` is not a local address are rejected, so another website cannot send
  hardware commands to the backend.
- Telemetry history is sampled once per second (two hours kept) instead of every packet.

## API reference

All errors use `{"error": {"code": "...", "message": "..."}}` with a matching HTTP status.

| Method and path | Purpose |
| --- | --- |
| GET `/api/health` | Liveness and model-loading state |
| GET `/api/status` | Full snapshot: system, device, replay, prediction, workload, models, limits |
| GET `/api/system/info` | Versions, dependencies, storage limits, firmware constants |
| GET `/api/live` | Status plus only history rows newer than the caller's cursors |
| WS `/ws/live` | Same payload pushed every 0.25–5 s (client sends `{"interval_ms": n}`) |
| GET `/api/device/ports` | Detected serial ports |
| POST `/api/device/connect` `{port}` | Open the port (must be a detected port) |
| POST `/api/device/disconnect` | Disarm, then close |
| POST `/api/device/arm` `{safety_confirmed}` | 409 with reasons unless every arming condition holds |
| POST `/api/device/disarm` | Explicit disarm; never clears a latch |
| POST `/api/device/clear-recovered-fault` | 409 unless the safety policy authorizes it |
| GET `/api/device/telemetry` | Link state, fresh telemetry or null, acknowledgement state |
| POST `/api/workload/upload` (multipart `file`) | Read CSV, auto-map, return preview |
| GET `/api/workload`, GET `/api/workload/mapping` | Current dataset and mapping |
| PUT `/api/workload/mapping` `{mapping}` | Manual mapping (validated against CSV columns) |
| POST `/api/workload/validate` | Per-feature numeric counts, gaps, ranges, problems |
| POST `/api/workload/prepare` `{fallback_interval_s?}` | Build one-second rows, preload models; 422 if a feature is missing |
| POST `/api/replay/start` · `/pause` · `/reset`, GET `/api/replay/status` | Replay control |
| GET `/api/prediction/current` · `/api/prediction/history` | Latest prediction and history |
| GET `/api/models/status` | The nine model files and their load state |
| GET `/api/analytics/summary` | Energy figures (see `backend/analytics.py`) |
| GET `/api/analytics/series` | Replay, telemetry and prediction history |
| GET `/api/logs` · `/api/logs/export` | Event log (filters: severity, category) and CSV export |

Interactive documentation is served at `/api/docs` while the backend runs.
