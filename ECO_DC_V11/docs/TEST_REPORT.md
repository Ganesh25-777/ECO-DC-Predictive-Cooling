# ECO-DC V11 test report

Run in the Linux build environment (Python 3.13, Node.js 24) on the exact files in this
package. **No physical ESP32, fan, heater or sensor was connected at any point.**

## Automated tests

| Suite | Result |
| --- | --- |
| V10 tests, unchanged: `test_firmware_config` (24), `test_pipeline` (7), `test_prediction_schedule` (6), `test_predictor` (3), `test_safety_policy` (9), `test_serial_prediction_mode` (18) | 67 passed |
| New `test_backend_engine.py` | 19 passed |
| New `test_backend_api.py` | 12 passed |
| **Python total** (`pytest -q`) | **98 passed, 0 failed** |
| Frontend unit tests (`npm test`) | 10 passed |
| Frontend type check (`npm run typecheck`) | no errors |
| Frontend production build (`npm run build`) | succeeded |

Byte-for-byte checks at packaging time: all nine model files, the firmware sketch,
`app.py`, `config/settings.py` and the six `src/` modules are identical to the V10 ZIP.

## Checklist from the brief

| # | Item | How it was checked | Status |
| --- | --- | --- | --- |
| 1 | Nine XGBoost models load | `test_all_nine_models_load_unchanged` | Passed |
| 2 | Seven-feature CSV mapping | `test_seven_feature_mapping_is_automatic`, browser upload | Passed |
| 3 | Missing features rejected | `test_missing_gpu_memory_temperature_blocks_preparation`, API 422 test | Passed |
| 4 | One-second replay | `test_one_second_replay_advances_one_row_per_step`, browser run | Passed |
| 5 | Exclusive stage scheduling | `test_exclusive_staged_schedule_and_real_predictor`, takeover test | Passed |
| 6 | Predictions use the existing predictor | Engine output compared with `XGBoostPredictor.predict` | Passed |
| 7 | Serial port detection on Windows | Endpoint works; no Windows machine or ESP32 available | **Needs your hardware** |
| 8 | Protocol V7 handshake | Existing V10 link code, unchanged; not exercised against a board | **Needs your hardware** |
| 9 | Live telemetry updates | WebSocket test + browser; hardware telemetry only with a fake serial port | Software passed; **hardware needed** |
| 10 | Command acknowledgement | Sent vs acknowledged kept separate (API test); fake port only | Software passed; **hardware needed** |
| 11 | Arm/disarm follow the safety policy | `test_arm_requires_every_safety_condition`, clear-fault tests | Passed (fake port) |
| 12 | Heater PWM capped at 60% | `test_armed_commands_respect_60_percent_heater_cap_and_prediction_gate` + V10 tests | Passed |
| 13 | Sensor faults stay protected | `test_sensor_fault_blocks_commands` + V10 firmware tests | Passed (fake port) |
| 14 | Watchdog unchanged | Firmware and `serial_link.py` byte-identical; V10 tests | Passed |
| 15 | Fan tach fault handling unchanged | Firmware byte-identical; `test_hardware_fault_drops_arm_and_sends_nothing` | Passed (fake port) |
| 16 | Recoverable fault clearing is safe | `test_clear_recovered_fault_follows_safety_policy` | Passed (fake port) |
| 17 | Stale telemetry handled | `test_stale_telemetry_removes_heater_drive` | Passed (fake port) |
| 18 | Graphs show real backend data | Browser run against the real backend and models | Passed |
| 19 | CSV export | Chart export and log export downloaded and read in the browser run | Passed |
| 20 | All frontend routes work | All ten routes loaded directly from the Python server | Passed |
| 21 | Application builds | `npm run build` | Passed |
| 22 | Starts with the Windows launcher | `python -m backend` verified on Linux; the `.bat` files could not be run | **Needs your Windows PC** |

"Fake port" means the test replaced the USB port with an in-memory object and fed the
engine hand-written telemetry. It proves the PC-side logic, not the physical rig.

## Browser run (headless Chromium against the packaged app on 127.0.0.1)

1. App connects to its own backend; no sample banner on a local install.
2. Upload `synthetic_gpu_workload_660s.csv` → 7 of 7 features mapped → prepare → 9 of 9 stages → start.
3. Deep link `/prediction` served by FastAPI; first real prediction arrives over the WebSocket.
4. Chart CSV export and backend log CSV export download correctly.
5. All ten routes load directly; pause and reset work; phone-width layout and menu work.
6. `POST /api/device/arm` with no ESP32 returns 409.
