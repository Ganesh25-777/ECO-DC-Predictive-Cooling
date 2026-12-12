import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { FlowDiagram, FULL_FLOW } from "@/components/eco/FlowDiagram";
import { Notice, PageHeader, Panel } from "@/components/eco/ui";
import { pageHead } from "@/lib/eco/head";

export const Route = createFileRoute("/help")({
  head: () => pageHead("Help", "ECO-DC help center: how the system works, hardware, CSV upload, replay, arming, safety states, troubleshooting and FAQ."),
  component: Help,
});

interface Guide {
  title: string;
  body: ReactNode;
}

const P = ({ children }: { children: ReactNode }) => <p className="mb-2 last:mb-0">{children}</p>;
const L = ({ items }: { items: ReactNode[] }) => (
  <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
);

const BASICS: Guide[] = [
  {
    title: "What is ECO-DC?",
    body: (
      <>
        <P>ECO-DC is a prototype that tests one idea: if you can predict how hot a GPU will get, you can start cooling before the heat arrives instead of reacting after it.</P>
        <P>It replays a recorded GPU job, predicts the GPU's peak temperature with XGBoost models, and sends that prediction to an ESP32 that drives a real fan on a small heater rig.</P>
      </>
    ),
  },
  {
    title: "How the system works",
    body: (
      <L items={[
        "You upload a CSV of GPU telemetry from one job.",
        "The Python engine turns it into one row per second and replays it in real time.",
        "Every 10 seconds the active XGBoost model predicts the GPU's peak temperature from its most recent rows.",
        "Each second, the PC sends the current GPU power, a scaled heater request and the latest prediction to the ESP32.",
        "The ESP32 picks a cooling tier from the prediction, sets the fan, and reports temperature, fan speed and safety state back.",
      ]} />
    ),
  },
  {
    title: "System architecture",
    body: (
      <>
        <P>Three parts run together: this web interface, a local Python backend, and the ESP32 firmware.</P>
        <L items={[
          "The web interface only talks to the Python backend on this PC (http://127.0.0.1:8000).",
          "The Python backend owns the single USB serial connection, the replay, the models and the event log.",
          "The ESP32 is the final safety authority. It enforces its limits even if the PC stops responding.",
        ]} />
      </>
    ),
  },
  {
    title: "Hardware components",
    body: (
      <L items={[
        "ESP32-WROOM-32 development board, connected by USB at 115200 baud.",
        "DS18B20 temperature sensor on GPIO 4, mounted on the heater's heatsink.",
        "12 V, 15 Ω heater resistor switched by a MOSFET on GPIO 18 (1 kHz PWM, capped at 60%).",
        "4-wire PWM fan: PWM through a transistor on GPIO 19 (25 kHz), tachometer on GPIO 34.",
        "A DC-rated fuse, an independent thermal cutoff and a manual power disconnect in the heater branch.",
      ]} />
    ),
  },
  {
    title: "GPU telemetry explained",
    body: (
      <>
        <P>The models need seven GPU readings, in this order: power draw, core utilization, memory utilization, memory used, memory free, GPU temperature and GPU memory temperature.</P>
        <P>All seven must come from the GPU. If your GPU does not report memory temperature, the models cannot run on that file. Do not substitute CPU temperature, system RAM readings or the rig's DS18B20 sensor.</P>
      </>
    ),
  },
  {
    title: "XGBoost prediction explained",
    body: (
      <>
        <P>There are nine supplied models, one per observation window: 10, 30, 60, 120, 180, 240, 300, 360 and 600 seconds. Each takes the average of the seven features over its window and outputs a predicted peak GPU temperature.</P>
        <P>Only one model is in control at a time. When the replay reaches the next window length, the longer model takes over and the shorter one stops. The model in control refreshes every 10 seconds.</P>
        <P>The models are used exactly as supplied. They were trained on the early part of jobs; using them on later rolling windows is experimental and has not been independently validated.</P>
      </>
    ),
  },
  {
    title: "Cooling tiers explained",
    body: (
      <>
        <L items={[
          "Low: predicted peak below 35 °C, 30% fan PWM.",
          "Medium: 35 °C to below 45 °C, 30% fan PWM.",
          "High: 45 °C to below 71 °C, 47.8% fan PWM.",
          "Critical: 71 °C and above, 100% fan PWM.",
        ]} />
        <P>These are the project's prototype configuration values, not calibrated specifications for your fan. They act on the predicted GPU temperature. The separate 45 °C limit on the physical rig is a different safeguard.</P>
      </>
    ),
  },
  {
    title: "ESP32 integration",
    body: (
      <>
        <P>PC and ESP32 exchange one JSON message per line over USB (protocol version 7). The ESP32 announces itself every 2 seconds and sends telemetry every 100 ms. The PC sends one command per replay second and a keep-alive in between.</P>
        <P>A command being sent does not mean it was applied. The app shows the command's acknowledgement and the applied values from telemetry separately.</P>
      </>
    ),
  },
];

const HOWTO: Guide[] = [
  {
    title: "CSV upload guide",
    body: (
      <L items={[
        <>Open <Link to="/workload" className="font-semibold text-primary">Workload</Link> and drop a CSV exported from nvidia-smi or HWiNFO.</>,
        "Check the seven-row mapping table. Common column names are matched automatically; pick a column by hand where needed.",
        "Press Validate features to see numeric row counts, gaps and value ranges.",
        "Press Prepare one-second replay. This also loads all nine models.",
        "A synthetic test file is included in the sample_data folder so you can try the steps without your own data.",
      ]} />
    ),
  },
  {
    title: "Starting a replay",
    body: (
      <>
        <P>After preparing a CSV, press Start on the Workload or Overview page. The replay advances one row per second. Pause stops it and disarms the hardware. Reset returns to the beginning and clears the charts.</P>
        <P>The first prediction arrives after 10 seconds. A job shorter than 10 seconds cannot produce one.</P>
      </>
    ),
  },
  {
    title: "Connecting hardware",
    body: (
      <L items={[
        "Upload firmware/esp32/ECO_DC_ESP32.ino to the ESP32 with Arduino IDE.",
        "Close Arduino Serial Monitor and Plotter. Only one program can hold the port.",
        <>Open <Link to="/cooling" className="font-semibold text-primary">Cooling control</Link>, choose the COM port and press Connect.</>,
        "Wait for the status to change to ESP32 online. That means the hello was received and telemetry is live.",
      ]} />
    ),
  },
  {
    title: "Arming and disarming",
    body: (
      <>
        <P>Arming lets the ESP32 drive the heater. It is only possible when the link is live, the DS18B20 is healthy and below 45 °C, PWM is initialized, no safety lock is active, a replay is running and you have confirmed the hardware checklist.</P>
        <P>Disarm is always available in the top bar while the ESP32 is connected. Pausing the replay, finishing it, resetting it or disconnecting also disarms.</P>
      </>
    ),
  },
  {
    title: "Understanding safety states",
    body: (
      <L items={[
        <><b>DISARMED</b>: heater off, fan at its idle request.</>,
        <><b>WAITING_FOR_PREDICTION</b>: armed, but no fresh prediction yet. Heater off.</>,
        <><b>FAN_SPINUP</b>: fan started; heater held off until tachometer pulses arrive.</>,
        <><b>NORMAL</b>: tier applied and heater following the workload.</>,
        <><b>SENSOR_RETRY</b>: a bad DS18B20 sample; heater off while it retries.</>,
        <><b>SENSOR_FAULT_FAILSAFE, FAN_TACH_FAILSAFE, HOST_TIMEOUT_FAILSAFE</b>: heater off, fan requested at full speed, re-arm required.</>,
        <><b>RIG_OVER_TEMP_LOCKOUT, PWM_INIT_FAILSAFE</b>: heater locked off. Inspect the rig and restart the ESP32.</>,
      ]} />
    ),
  },
  {
    title: "Troubleshooting",
    body: (
      <L items={[
        "No COM port or access denied: use a data-capable USB cable, close other serial programs, then refresh the port list.",
        "Stuck on waiting for firmware: upload the protocol v7 sketch and confirm 115200 baud.",
        "Sensor fault: check DS18B20 power, ground, data and the 4.7 kΩ pull-up to 3.3 V.",
        "Fan tach fault: check fan power, the yellow tach wire, GPIO 34 and its 10 kΩ pull-up.",
        "Safety lock: fix the cause, then use Clear recovered fault and disarm. It appears only when the safety policy allows it.",
        "Backend not reachable: start ECO-DC with run_ecodc.bat and keep its window open.",
      ]} />
    ),
  },
];

const FAQ: Guide[] = [
  { title: "Does the DS18B20 measure the GPU?", body: <P>No. It measures the heatsink of the separate heater test rig. GPU temperature comes only from your CSV.</P> },
  { title: "Can I use ECO-DC without an ESP32?", body: <P>Yes. Upload, replay, prediction, charts and logs all work. Hardware values stay empty and no commands are sent.</P> },
  { title: "Why can't I set the fan or heater by hand?", body: <P>By design. The heater must stay under the firmware's sensor, tachometer, watchdog and prediction checks, so there is no manual override.</P> },
  { title: "Does ECO-DC show how much energy I saved?", body: <P>No. There is no power meter and no recorded baseline run, so no saving is claimed. The Energy page shows labelled estimates and an illustrative comparison only.</P> },
  { title: "Is any data sent to the internet?", body: <P>No. The backend listens on 127.0.0.1 only, history is kept in memory, and nothing leaves this PC.</P> },
  { title: "Is the old Streamlit dashboard still there?", body: <P>Yes. The original app.py is included unchanged as a fallback; start it with run_dashboard.bat. Do not run both at once, because only one program can hold the COM port.</P> },
];

function Guides({ items }: { items: Guide[] }) {
  return (
    <div className="flex flex-col gap-2">
      {items.map((guide) => (
        <details key={guide.title} className="well group px-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            {guide.title}
            <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="pb-4 text-sm leading-relaxed text-muted-foreground">{guide.body}</div>
        </details>
      ))}
    </div>
  );
}

function Help() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Help center" lead="How ECO-DC works, how to run it safely and what to do when something goes wrong." />

      <Notice tone="critical" title="Before powering the heater">
        Check the fuse, the independent thermal cutoff, the emergency disconnect, the heatsink mounting, the MOSFET and transistor pinouts, the fan pinout and the 12 V supply on the actual parts. The 45 °C firmware cutoff is a secondary safeguard and does not replace the physical cutoff. Never leave an armed rig unattended.
      </Notice>

      <Panel title="From GPU telemetry to cooling" hint="The complete signal path.">
        <FlowDiagram steps={FULL_FLOW} wide />
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          The DS18B20 at the end of this chain measures the separate heater and heatsink test rig. It is not a GPU sensor and is never used as a model input.
        </p>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Understanding ECO-DC"><Guides items={BASICS} /></Panel>
        <div className="flex flex-col gap-6">
          <Panel title="Step-by-step guides"><Guides items={HOWTO} /></Panel>
          <Panel title="Frequently asked questions"><Guides items={FAQ} /></Panel>
        </div>
      </div>
    </div>
  );
}
