# ECO-DC setup guide (Windows)

## 1. Requirements

| Software | Version | Why |
| --- | --- | --- |
| Windows | 10 or 11, 64-bit | |
| Python | 3.11, 3.12 (recommended) or 3.13, x64 | Engine, models, serial link, backend |
| Node.js | 22 LTS (20.19 or newer works) | Builds the web interface once |
| Arduino IDE | with the ESP32 board package, OneWire, DallasTemperature, ArduinoJson 6.x | Only to upload the firmware |

During Python installation tick **"Add python.exe to PATH"** and keep the **py launcher**.

## 2. Install

Double-click `setup_windows.bat`. It will:

1. check that Python is installed,
2. check that Node.js is installed and recent enough,
3. create a fresh virtual environment in `.venv` (an old one is removed first),
4. install the Python dependencies from `requirements.txt`,
5. install the frontend dependencies (`npm ci` using the lockfile),
6. build the frontend into `frontend/dist`,
7. run the automated checks.

Setup needs an internet connection once. Afterwards ECO-DC works offline.

## 3. Run

Double-click `run_ecodc.bat`. It starts the backend and opens **http://127.0.0.1:8000**.
Keep the black window open; closing it (or pressing Ctrl+C) disarms the hardware and
releases the COM port.

The same from a terminal:

```
.venv\Scripts\python.exe -m backend
.venv\Scripts\python.exe -m backend --port 8010 --no-browser
```

## 4. Check

`run_tests.bat` runs the Python tests (V10 engine, firmware agreement, safety policy and the
new backend API) and, when the frontend dependencies are installed, the frontend tests and
type check.

## 5. Development mode

`run_ecodc_dev.bat` starts the backend on port 8000 and the Vite dev server on
**http://127.0.0.1:5173** with live reload. The dev server forwards `/api` and `/ws`
to the backend. Manual equivalent:

```
.venv\Scripts\python.exe -m backend --no-browser
cd frontend
npm run dev
```

## 6. Production build by hand

```
cd frontend
npm ci
npm run build          (writes frontend\dist)
cd ..
.venv\Scripts\python.exe -m backend
```

The backend serves `frontend/dist` and every page route (`/cooling`, `/logs`, ...) from the
single address http://127.0.0.1:8000. API documentation is at `/api/docs`.

## 7. First run with hardware

1. Upload `firmware/esp32/ECO_DC_ESP32.ino` to the ESP32 Dev Module.
2. Close Arduino Serial Monitor and Serial Plotter.
3. Start ECO-DC, open **Cooling control**, select the COM port, press **Connect**.
4. Wait for **ESP32 online**.
5. On **Workload**, upload and prepare a CSV, then press **Start**.
6. Back on **Cooling control**, read the checklist, tick it and press **Arm hardware**.
7. **Disarm** is in the top bar on every page while the ESP32 is connected.

Read `DEVICE_PORT_MAP.md` for wiring. Do not energize the heater until the fuse, the
independent thermal cutoff, the emergency disconnect and all pinouts have been checked.

## 8. Troubleshooting

| Problem | What to do |
| --- | --- |
| "Python was not found" | Install Python 3.12 x64, tick "Add to PATH", rerun setup |
| "Node.js was not found" | Install Node.js 22 LTS, open a new window, rerun setup |
| Setup fails at pip or npm | Check the internet connection or proxy, then rerun setup |
| Browser shows "frontend has not been built" | Rerun `setup_windows.bat` |
| Port 8000 already in use | `run_ecodc.bat --port 8010` |
| "Backend not reachable" banner | The backend window was closed; start `run_ecodc.bat` again |
| No COM port listed | Use a data-capable USB cable; install the board's USB driver (CP210x or CH340) |
| "Access is denied" on connect | Close Arduino Serial Monitor/Plotter and the Streamlit dashboard |
| Stuck on "Waiting for firmware" | Upload the protocol V7 sketch; confirm 115200 baud |
| Arm button disabled | The Cooling control page lists every reason under the buttons |

## 9. Fallback: the original Streamlit dashboard

`run_dashboard.bat` still starts the V10 Streamlit app (`app.py`). Use it only when ECO-DC
V11 is closed, because both need the same COM port.

## 10. Optional settings

See `.env.example`. By default the backend listens on 127.0.0.1 only and refuses requests
that come from any website other than the local ECO-DC interface.
