# ECO-DC — Energy Efficient Data Center Cooling

Version 11 · multi-page local application · engine release V10 · ESP32 serial protocol V7

**GPU CSV → one-second replay → XGBoost peak-temperature prediction → PC-to-ESP32 command → fan and heater PWM → sensor, RPM and safety feedback.**

ECO-DC runs entirely on your Windows PC at **http://127.0.0.1:8000**. A local Python
backend (FastAPI) wraps the existing V10 engine, owns the single USB serial connection
to the ESP32 and serves the web interface. No cloud account, paid service or internet
connection is needed once setup has finished.

## Quick start (Windows)

1. Extract the ZIP into a normal writable folder (not Program Files, not a cloud-sync folder).
2. Install **Python 3.12 x64** and **Node.js 22 LTS** if you do not have them.
3. Double-click **`setup_windows.bat`** (once). It creates `.venv`, installs everything,
   builds the web interface and runs the automated checks.
4. Double-click **`run_ecodc.bat`**. Your browser opens http://127.0.0.1:8000.
5. Open **Workload**, upload a GPU CSV (or `sample_data/synthetic_gpu_workload_660s.csv`),
   press **Prepare one-second replay**, then **Start**.
6. For hardware: upload `firmware/esp32/ECO_DC_ESP32.ino` to the ESP32, close Arduino
   Serial Monitor, open **Cooling control**, choose the COM port and **Connect**.

Full instructions, development mode and troubleshooting: **`SETUP_GUIDE.md`**.

## What is in this folder

```
ECO_DC_V11/
├── backend/                 NEW  FastAPI server and service layer
│   ├── main.py                   REST API, /ws/live WebSocket, serves the built interface
│   ├── engine.py                 one serial link, replay worker, prediction and safety state
│   ├── analytics.py              energy figures with provenance labels
│   ├── events.py                 bounded event log
│   └── __main__.py               launcher (python -m backend)
├── frontend/                NEW  React + TypeScript + Vite + Tailwind interface (10 pages)
├── src/                     V10  data_pipeline, predictor, prediction_schedule,
│                                 power_mapping, serial_link, safety_policy   (unchanged)
├── config/settings.py       V10  windows, tiers, PWM limits, aliases          (unchanged)
├── models/                  V10  nine XGBoost model files                     (byte-identical)
├── firmware/esp32/          V10  ECO_DC_ESP32.ino                             (unchanged)
├── ECO_DC_ESP32/, ECO_DC_ESP32.ino   identical copies of the same sketch
├── app.py                   V10  original Streamlit dashboard, kept as a fallback
├── tests/                        V10 tests (unchanged) + new backend tests
├── sample_data/             NEW  synthetic 11-minute test CSV
├── docs/                         existing-system notes, API reference, V10 documents
├── setup_windows.bat  run_ecodc.bat  run_ecodc_dev.bat  run_tests.bat  run_dashboard.bat
├── requirements.txt  .env.example  .gitignore  SHA256SUMS.txt
└── README.md  SETUP_GUIDE.md
```

## The ten pages

| Page | What it is for |
| --- | --- |
| Overview | Command center: system state, key readings, thermal dial, prediction vs temperature |
| Live monitoring | GPU telemetry and ESP32 telemetry as separate sources, connection card |
| Workload | CSV upload, automatic and manual column mapping, validation, replay controls |
| AI prediction | Active model, staged takeover, prediction history, inference log, model health |
| Cooling control | Tiers, fan and heater feedback, connect, arm, disarm, clear recovered fault |
| Energy | Labelled estimates, your price and carbon assumptions, illustrative comparison |
| Visualizations | Ten engineering charts with zoom, time ranges and CSV export |
| Alerts and logs | Filterable event log with CSV export |
| Help | How it works, guides, safety states, troubleshooting, FAQ |
| Settings | Theme, refresh rate, chart preferences, versions, firmware constants |

## What was preserved

- The nine XGBoost models are loaded unchanged (`SHA256SUMS.txt` matches V10 for every model file).
- The seven-feature order, the exclusive staged schedule and the predictor are the V10 modules.
- `SerialDeviceLink` is the only serial implementation; the backend holds exactly one instance.
- ESP32 protocol V7, pins, watchdog, the 45 °C rig cutoff and the 60% heater cap are untouched.
- Arm, disarm and fault clearing follow the V10 rules and `safety_policy.py`, checked on the server.
- All V10 tests are kept. `app.py` still runs with `run_dashboard.bat`.

Do not run the Streamlit dashboard and ECO-DC V11 at the same time: only one program can
hold the COM port.

## Honesty rules built into the interface

- With no ESP32 connected, hardware values show a dash. Nothing is simulated in their place.
- GPU temperature (from your CSV) and DS18B20 temperature (the physical rig) are always separate.
- A command that was sent is shown separately from its acknowledgement and from applied telemetry.
- Energy figures are labelled measured, calculated estimate, your assumption or illustrative.
  There is no power meter in this prototype, so no energy saving is claimed.
- Running the early-window models on later rolling windows is experimental and labelled as such.

## Test results in the build environment

See `docs/TEST_REPORT.md` for the exact run. In short: all Python tests (V10 + new backend)
and all frontend tests pass, the production build succeeds, and the interface was driven in a
real browser against the real backend (upload → validate → prepare → replay → prediction).

## Still requires verification on your hardware

Nothing in this package was tested against a physical ESP32. Before trusting it, check on
the real rig:

1. COM-port detection and the protocol V7 handshake on Windows.
2. Live telemetry, command acknowledgement and serial latency.
3. Arm, disarm and clear-recovered-fault against the real firmware.
4. Fan tier response, tachometer RPM and the heater gate after fan spin-up.
5. Sensor fault, tach fault, host-timeout and over-temperature behaviour.
6. The three `.bat` launchers on your Windows machine (they were written for Windows but
   could not be executed in the Linux build environment).

## Known limitations

- History is kept in memory (bounded) and is cleared when the backend stops.
- One browser tab is recommended; several tabs work but all control the same backend.
- The interface font and all assets are bundled; setup itself needs internet once to download dependencies.
- The models' accuracy has not been validated here; see the note on the AI prediction page.
