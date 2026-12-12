# ECO-DC — ML-Based Predictive Cooling and Embedded Control for Data Centers

**ECO-DC** is a research and prototype project that explores how early GPU workload telemetry can be used to predict a job's eventual peak temperature and guide adaptive cooling decisions. The repository brings together the research/training workflow and the integrated local monitoring and embedded-control application.

> **Core idea:** Predict upcoming GPU thermal demand, select an appropriate cooling level, and use embedded control with sensor feedback and safety interlocks to demonstrate adaptive cooling.

---

## Repository at a glance

This repository contains two related project folders:

| Folder | Purpose |
|---|---|
| `ECO_DC_V11/` | Integrated local application: React dashboard, FastAPI backend, existing Python ML/replay/serial engine, trained XGBoost models, ESP32 firmware and tests. |
| `datacenter_project/` | Offline research workflow: prepared early-window datasets, model training and comparison, controller experiments, grouped-test outputs and cooling-energy proxy analysis. |

The two folders serve different stages of the work. `datacenter_project` is used for offline research and reproducibility; `ECO_DC_V11` is the local application intended for workload replay, model prediction, monitoring and ESP32 communication.

## Project objectives

- Predict the eventual peak GPU temperature from the early telemetry of an individual GPU job.
- Compare multiple regression algorithms across different early-observation windows.
- Balance prediction quality with inference time and model size.
- Use predicted thermal demand to inform cooling-tier selection.
- Demonstrate embedded fan control, temperature feedback and hardware protection.
- Evaluate relative cooling demand using a clearly labelled normalized proxy where direct cooling-power measurements are unavailable.

## System overview

```text
              MIT SuperCloud GPU telemetry
                          |
                          v
              Data preparation / job grouping
                          |
                          v
             Seven early-window GPU features
                          |
                          v
       Four model families x nine observation windows
                          |
                          v
             Selected XGBoost prediction models
                          |
                          v
         Predicted eventual peak GPU temperature
                          |
                          v
           Thermal decision and safety logic
                          |
                          v
              PWM cooling-control command
                          |
                          v
        Python application <---- USB Serial ----> ESP32
                                                   |
                         +-------------------------+----------------------+
                         |                         |                      |
                         v                         v                      v
                    PWM fan control          Heater load control    DS18B20 sensor
                         |                         |                      |
                         v                         v                      v
                    Fan tach / RPM          Thermal-load emulator   Heatsink feedback
                         +-------------------------+----------------------+
                                                   |
                                                   v
                                      Status, acknowledgement and
                                          safety feedback
```

The machine-learning model runs on the PC. The ESP32 handles local PWM actuation, sensor monitoring and firmware safety behavior. The DS18B20 measures the physical heater/heatsink test rig; it is **not** the GPU temperature sensor. GPU temperature and predicted GPU peak temperature come from the workload telemetry and model pipeline.

---

# 1. Research workflow — `datacenter_project/`

## Dataset

The research uses the `nvidia_smi.csv` telemetry from the **MIT SuperCloud** high-performance computing environment.

| Dataset property | Description |
|---|---|
| GPU platform | NVIDIA Tesla V100 |
| Raw telemetry | Approximately 477.6 million records across about 26 days |
| Collection period | 5 February–3 March 2021 |
| Unique job IDs after processing | 2,508 |
| Processed Job–GPU records | 2,739 |
| Prediction target | Maximum GPU temperature over the complete job |

The original raw telemetry is approximately 44 GB and is **not included** in this repository. The offline training scripts use the prepared per-window datasets stored under the corresponding observation-window folders. The run-order notes in `datacenter_project`, where present, document the expected local data paths.

## Input features

Each trained peak-temperature model uses the following seven GPU features:

1. GPU power draw
2. GPU core utilization
3. GPU memory utilization
4. GPU memory used
5. GPU memory free
6. GPU temperature
7. GPU memory temperature

**Prediction target:** the eventual maximum GPU temperature recorded over the complete GPU job.

All seven model inputs must be mapped to actual GPU telemetry. Do not replace GPU memory temperature with CPU temperature, system RAM temperature or the ESP32 DS18B20 reading. If a required GPU feature is unavailable in the source telemetry, the current seven-feature models cannot make a valid prediction from that source.

## Observation windows

Nine independent early-observation windows were evaluated:

`10, 30, 60, 120, 180, 240, 300, 360, 600 seconds`

Each window uses telemetry from the beginning of a job to predict that job's eventual peak temperature. Shorter windows provide an earlier prediction but contain less information; longer windows generally improve prediction quality but delay prediction availability.

## Algorithms compared

Four model families were evaluated over the nine windows, giving **36 model-window combinations**:

- **XGBoost** — gradient-boosted decision trees
- **Random Forest** — ensemble of decision trees
- **Decision Tree** — single-tree regression baseline
- **Regularized Linear Regression** — Ridge/Lasso model selection

Models were evaluated using:

- **R²:** coefficient of determination
- **MAE:** mean absolute error, in °C
- **RMSE:** root mean squared error, in °C

## Grouped training and test design

The final grouped evaluation separates records by job ID so that records from the same job do not appear in both training and testing.

| Split | Unique jobs | Job–GPU records |
|---|---:|---:|
| Training | 2,131 | 2,327 |
| Held-out test | 377 | 412 |
| Total | 2,508 | 2,739 |

The same job-ID-disjoint split is reused for the model/window comparisons. Hyperparameter selection uses five-fold `GroupKFold` within the training portion. The grouped split validation output should show **zero job-ID overlap** between training and testing.

## Model results

At the 600-second observation window, the grouped held-out results are:

| Model | R² | MAE (°C) | RMSE (°C) |
|---|---:|---:|---:|
| XGBoost | 0.9294 | 2.414 | 4.342 |
| Random Forest | 0.9301 | 2.380 | 4.320 |
| Decision Tree | 0.8660 | 3.150 | 5.979 |
| Regularized Linear Regression | 0.8702 | 4.115 | 5.885 |

XGBoost was selected as a practical accuracy/computational-cost compromise. Random Forest was marginally more accurate at this window, but its median inference time and model size were substantially higher in the project's local benchmark.

### Computational benchmark

Median single-record inference time and median saved-model size across the nine window-specific models:

| Model | Median inference time | Median model size |
|---|---:|---:|
| Decision Tree | 1.145 ms | 10.7 KB |
| Regularized Linear Regression | 1.279 ms | 1.8 KB |
| XGBoost | 2.445 ms | 1,914.6 KB |
| Random Forest | 22.463 ms | 15,775.3 KB |

These are measurements from the project's benchmark environment, not hardware-independent performance guarantees. XGBoost is not the fastest or smallest model; it was chosen because it retains accuracy close to Random Forest with lower inference cost and a smaller artifact.

> **Results provenance:** Use the grouped-test summary CSVs and benchmark outputs in `datacenter_project` when updating figures or papers. Older row-level-split workbooks and earlier README metrics are not the final grouped-test results.

## Research control logic

The research control workflow uses the predicted peak temperature and a current measured temperature to derive thermal severity. The more severe condition is used for conservative cooling-tier selection. The research controller includes tier stabilization and an emergency measured-temperature override.

The configured research thermal regions are:

| Tier | Temperature range |
|---|---|
| Low | Below 35 °C |
| Medium | 35 °C to below 45 °C |
| High | 45 °C to below 71 °C |
| Critical | 71 °C and above |

The final controller script in `datacenter_project` is the authoritative source for the exact debounce/stabilization implementation. Keep its description, tests, PWM lookup table and research write-up consistent. Do not describe a three-sample persistence filter as a majority vote; they are different algorithms.

## Cooling-energy proxy

The MIT SuperCloud GPU telemetry does not contain direct electrical measurements for the cooling fan, pumps, chillers or whole facility. The research workflow therefore uses a normalized PWM-runtime proxy:

```text
E_proxy = (PWM / 100)^3 × runtime_seconds
```

This proxy is based on an assumed relationship between fan speed and power. It is **not** measured joules, Wh, kWh, a facility electricity bill or verified data-center energy savings. The stepped 40/60/80/100% reference uses the actual eventual peak temperature and is an offline/oracle comparison, not a real-time controller.

For this reason, describe proxy results as *modeled relative cooling demand* or *normalized proxy reduction*. Do not present them as measured electricity savings.

---

# 2. Integrated application — `ECO_DC_V11/`

ECO_DC_V11 packages the existing Python prediction and hardware-control engine behind a local multi-page web application.

## Main capabilities

The web application includes these pages:

| Page | Main purpose |
|---|---|
| Overview | System status and key GPU, prediction and hardware readings |
| Live monitoring | GPU telemetry and ESP32 telemetry shown as separate sources |
| Workload | CSV upload, automatic/manual feature mapping, validation and one-second replay |
| AI prediction | Active model stage, predicted peak, model status and prediction history |
| Cooling control | Device connection, cooling tier, PWM feedback, arming and disarming |
| Energy | Clearly labelled measured values, estimates, assumptions and illustrations |
| Visualizations | Engineering charts, time-range controls and CSV export |
| Alerts and logs | Filterable event history and log export |
| Help | Operating instructions, architecture, safety states and troubleshooting |
| Settings | Theme, refresh preferences, versions and system information |

### Local application architecture

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, TanStack Router and Recharts
- **Backend:** Python and FastAPI
- **Live updates:** WebSocket at `/ws/live`
- **Local transport:** REST APIs and USB serial communication
- **ML engine:** Existing Python modules and the nine supplied XGBoost models
- **Embedded controller:** ESP32 firmware using Protocol V7

The FastAPI backend serves the built frontend and owns a single serial connection to the ESP32. The browser does not access the COM port directly.

### Important application behavior

- CSV upload and feature validation happen before replay preparation.
- The one-second replay feeds the existing prediction pipeline.
- The nine model windows use an exclusive staged schedule: 10, 30, 60, 120, 180, 240, 300, 360 and 600 seconds.
- The active model stage refreshes on the configured prediction interval.
- Model prediction, command transmission, command acknowledgement and applied telemetry are separate states.
- Missing or stale telemetry, invalid sensors, stale predictions and hardware faults must not be shown as valid measurements.
- Hardware values are not fabricated when the ESP32 is disconnected.
- The original Streamlit dashboard is retained as a fallback; do not run it at the same time as V11 when both would try to use the same COM port.

The supplied models were trained on early observation windows. Applying early-window-trained models to later rolling windows during runtime is an experimental adaptation and requires further validation before making generalization claims.

---

# 3. Hardware prototype

The hardware setup demonstrates embedded sensing and actuation using a small thermal-load emulator. It is **not a physical GPU** and does not reproduce the electrical or thermal power of a data-center GPU.

## Main components

- ESP32 DevKit V1 / ESP32-WROOM-32
- Four-wire 12 V cooling fan
- DS18B20 digital temperature sensor
- AO3400A N-channel MOSFET for heater switching
- BC547B transistor for the fan PWM open-collector interface
- 15 Ω, 25 W aluminium-housed resistor as the heater/thermal-load emulator
- 12 V DC power supply, appropriately rated fuse and independent thermal cutoff
- Heatsink and manual power disconnect

## ESP32 pin map

| ESP32 pin | Function |
|---|---|
| GPIO 4 | DS18B20 data |
| GPIO 18 | Heater MOSFET PWM |
| GPIO 19 | Fan PWM transistor drive |
| GPIO 34 | Fan tachometer input |
| USB serial | PC communication at 115200 baud |

### Fan wiring used in this prototype

The color mapping below is specific to the fan used in this prototype; verify the fan label or datasheet before wiring.

| Fan wire | Function |
|---|---|
| Red | +12 V fan supply through an appropriate fuse |
| Black | Ground |
| Blue | PWM control input through the BC547B interface |
| Yellow | Tachometer output to GPIO 34 with an external 10 kΩ pull-up to 3.3 V |

### Heater path

The intended low-side switching path is:

```text
12 V positive
   |
DC-rated fuse
   |
Independent normally-closed thermal cutoff
   |
15 Ω / 25 W resistor
   |
AO3400A Drain

AO3400A Source ------------- Common GND
ESP32 GPIO 18 -- 100 Ω ----- AO3400A Gate
Gate-to-Source pull-down: 10 kΩ
12 V negative -------------- Common GND
```

At 12 V, a nominal 15 Ω resistor is approximately 9.6 W at 100% duty. The firmware commissioning limit is 60% heater PWM, corresponding to an estimated maximum of approximately 5.76 W under the nominal load assumption. These are estimates, not measured power values.

## Firmware and safety

The ESP32 firmware uses **serial Protocol V7** at 115200 baud. It generates PWM for the heater and fan, monitors the DS18B20 and fan tachometer, tracks command acknowledgement and enforces local fail-safe behavior.

Safety provisions include:

- Heater PWM hard limit of 60%.
- Physical test-rig software temperature cutoff configured at 45 °C.
- Heater OFF on sensor faults, stale host commands, missing fan tach feedback or invalid control state.
- Fan full-speed request during applicable active fault conditions.
- Host communication watchdog and explicit arm/disarm behavior.
- Independent DC-rated fuse, normally-closed thermal cutoff and manual power disconnect.

**The software cutoff is not a replacement for the independent physical thermal cutoff.** Verify the actual MOSFET pinout, transistor pinout, fan wiring, fuse rating, adapter capacity, common ground and heatsink mounting before powering the heater.

### 45 °C / 42 °C recovery hysteresis

If the separately supplied 45 °C / 42 °C hysteresis firmware patch is included in the repository, its intended behavior is:

- At or above 45 °C: heater OFF and fan forced to 100%.
- Between 45 °C and 42 °C: maintain full-fan cooling.
- At or below 42 °C: release the forced full-fan override and return fan control to the normal predicted-GPU tier.
- The heater remains inhibited until the recovered fault is safely cleared and the operator manually re-arms the hardware.

Before publishing, make sure the patched sketch is the one actually stored in `ECO_DC_V11/firmware/esp32/` and that any duplicate sketch copies are identical. The firmware and PC application must use the matching Protocol V7 message format.

---

# 4. Run ECO_DC_V11 on Windows

## Requirements

| Software | Recommended version | Purpose |
|---|---|---|
| Windows | 10 or 11, 64-bit | Local deployment |
| Python | 3.12 x64 (3.11–3.13 supported by setup script) | Backend, ML engine and serial communication |
| Node.js | 22 LTS | Frontend dependency installation and build |
| Arduino IDE | ESP32 board package | Firmware upload |
| ESP32 libraries | OneWire, DallasTemperature, ArduinoJson 6.x | Firmware dependencies |

## Quick start

1. Clone or download this repository.
2. Open Command Prompt in the repository root.
3. Enter the application folder:

```bat
cd ECO_DC_V11
```

4. Run the setup script once:

```bat
setup_windows.bat
```

The setup script creates a Python virtual environment, installs Python dependencies, installs frontend dependencies, builds the frontend and runs automated checks.

5. Launch the application:

```bat
run_ecodc.bat
```

6. Open:

```text
http://127.0.0.1:8000
```

Keep the backend terminal open while using the application. Closing it stops the local service, disarms the hardware session and releases the COM port.

### Run automated tests

```bat
run_tests.bat
```

### Development mode

```bat
run_ecodc_dev.bat
```

The development frontend runs through Vite at `http://127.0.0.1:5173` and forwards API/WebSocket requests to the local backend.

### Original Streamlit fallback

```bat
run_dashboard.bat
```

Use the fallback only while V11 is closed. Both applications must not try to own the same ESP32 COM port at the same time.

## First-time hardware connection

1. Verify the complete hardware wiring and independent protection.
2. Upload the matching sketch from `ECO_DC_V11/firmware/esp32/` using Arduino IDE and the ESP32 Dev Module board setting.
3. Close Arduino Serial Monitor and Serial Plotter.
4. Start V11 and open **Cooling control**.
5. Select the correct COM port and connect.
6. Upload a valid GPU telemetry CSV under **Workload**.
7. Validate all seven required feature mappings and prepare the one-second replay.
8. Start replay and wait for fresh predictions and valid hardware telemetry.
9. Review the hardware checklist and safety state before manually arming.

The system must remain disarmed while wiring is inspected or while the physical protection hardware is incomplete.

---

# 5. Data requirements and availability

## Required telemetry

The current XGBoost models require all seven GPU input features listed in the research section. Column names may vary between NVIDIA-SMI and HWiNFO exports; the application uses configured aliases and supports manual column mapping.

If GPU memory temperature is not present in a CSV, the current seven-feature model must not be run with an unrelated sensor substituted for that missing feature.

## Included test data

`ECO_DC_V11/sample_data/synthetic_gpu_workload_660s.csv` is a synthetic test file in NVIDIA-SMI-like format. It can be used to test CSV upload, column mapping, replay and model-stage execution.

**The sample file is synthetic. It is not real GPU telemetry and must not be used to claim model accuracy or validate real hardware cooling performance.**

## Large/raw data

The original approximately 44 GB MIT SuperCloud raw telemetry file is not included. The prepared early-window datasets and derived outputs may be included in `datacenter_project`, depending on the files committed to GitHub.

Before pushing, check the repository for large files, private data and files that should be downloaded separately. Do not commit virtual environments or generated dependency folders.

---

# 6. Reproducibility and research workflow

The offline research workflow uses prepared early-window CSV datasets for all nine observation windows.

The documented training workflow:

1. Uses the prepared window datasets.
2. Keeps each `id_job` entirely in training or testing.
3. Uses GroupKFold cross-validation for model tuning.
4. Trains and evaluates the four model families.
5. Produces per-window predictions, summary CSV files and benchmark outputs.
6. Validates that train/test job-ID overlap is zero.
7. Runs controller checks and the normalized cooling-energy proxy analysis.

The training script does not automatically recreate the prepared datasets from the original 44 GB raw telemetry file. If the prepared input CSVs are missing, regenerate them using the documented data-cleaning workflow rather than assuming the training script will create them.

The run-order note and script comments in `datacenter_project` are the source of truth for the exact current filenames and local paths. Avoid running legacy row-level-split notebooks or scripts that overwrite the grouped-test outputs.

---

# 7. Verification status and limitations

## Software checks

The V11 package's test report records:

- 98 Python tests passed.
- 10 frontend unit tests passed.
- Frontend TypeScript type-check passed.
- Frontend production build succeeded.
- Browser-based tests exercised CSV upload, validation, one-second replay, prediction updates, chart/log export and page routing.

See `ECO_DC_V11/docs/TEST_REPORT.md` for the package-specific test report.

## Physical hardware verification

Automated software tests do not prove physical hardware operation. The package test report states that no physical ESP32, fan, heater or sensor was connected during the build-environment test.

The following still require verification on the actual rig:

- Windows COM-port detection and Protocol V7 handshake.
- Actual ESP32 telemetry and command acknowledgement.
- Fan PWM response and tachometer RPM.
- Heater switching and actual current/voltage through the resistor.
- DS18B20 readings and sensor-fault handling.
- Watchdog, fan-tach, host-timeout and over-temperature fail-safe behavior.
- Physical fuse, thermal cutoff, emergency disconnect and heatsink protection.

## Known research limitations

- The model evaluation uses historical NVIDIA Tesla V100 telemetry; generalization to other GPU generations and future workloads has not been established.
- The prediction metrics apply to the grouped held-out test records and observation windows described above.
- The exclusive staged runtime schedule applies early-window-trained models to later rolling data; that runtime adaptation requires additional validation.
- The normalized PWM-runtime proxy is not a direct measurement of fan, HVAC or facility electricity.
- PWM settings are prototype values and have not been calibrated as universal fan-speed or cooling-power curves.
- The heater is a small thermal-load emulator, not a GPU or data-center heat source.
- A reported PWM duty is a commanded setting, not proof of measured current, voltage, RPM or cooling performance.

---

# 8. Repository hygiene

Before pushing to GitHub:

- Keep the nine required XGBoost model artifacts used by `ECO_DC_V11`.
- Keep the ESP32 firmware that matches the PC application's Protocol V7 implementation.
- Keep source code, tests, requirements, setup scripts, documentation and small reproducibility outputs.
- Do not commit `.venv/`, `venv/`, `node_modules/`, `__pycache__/`, `.pytest_cache/`, build caches or temporary logs.
- Do not commit API tokens, passwords, local `.env` secrets or personal telemetry.
- Do not commit the original 44 GB raw telemetry file.
- Check GitHub's per-file size limit before committing trained models, datasets or notebook outputs. Use Git LFS or a documented external data source for files that should not be stored as normal Git blobs.
- Keep `ECO_DC_V11/firmware/esp32/ECO_DC_ESP32.ino` and any duplicate firmware copy synchronized.

A root `.gitignore` should include at least:

```gitignore
# Python
__pycache__/
*.py[cod]
.venv/
venv/
.pytest_cache/
.mypy_cache/
.ruff_cache/
*.log

# Frontend
node_modules/
frontend/node_modules/
frontend/dist/

# Secrets and local configuration
.env
.env.*
!.env.example

# OS/editor
.DS_Store
Thumbs.db
.vscode/
.idea/
```

Do not ignore required model files or source datasets that are intentionally part of the reproducible research package.

---

# 9. References and acknowledgements

## Dataset

S. Samsi et al., “The MIT Supercloud Dataset,” *Proceedings of the IEEE High Performance Extreme Computing Conference (HPEC)*, 2021. DOI: [10.1109/HPEC49654.2021.9622850](https://doi.org/10.1109/HPEC49654.2021.9622850).

## Project acknowledgements

- MIT SuperCloud team for the GPU telemetry dataset.
- Dr. Mala Sinnoor, Assistant Professor, Dr. Ambedkar Institute of Technology, Bengaluru, for project guidance.
- The open-source Python, machine-learning and embedded-development communities.

## Project team

- Ganesh H K
- Smita S M
- B G Srusti
- Karthik Masagatti

---

## Project status

**Status:** Research and prototype / local software integration.

The repository combines job-level GPU peak-temperature research, comparative model evaluation, a local monitoring and replay application, and ESP32-based prototype control. The next major validation step is to measure physical fan speed, heater/load behavior, cooling-device electrical power and temperature response under controlled, comparable conditions.

**ECO-DC — Predict heat early. Adapt cooling. Protect the system.**
