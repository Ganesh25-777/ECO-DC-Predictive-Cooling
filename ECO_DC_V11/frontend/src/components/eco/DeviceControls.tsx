import { useEffect, useState } from "react";
import { Plug, PlugZap, RefreshCw, ShieldAlert, ShieldCheck, ShieldOff, Unplug } from "lucide-react";
import { api } from "@/lib/eco/api";
import { fmt } from "@/lib/eco/format";
import { useLive } from "@/lib/eco/live";
import type { DevicePhase, DeviceStatus } from "@/lib/eco/types";
import { Btn, Field, inputClass, Notice, Panel, Row, StatusPill, type Tone } from "./ui";

export const PHASE: Record<DevicePhase, { label: string; tone: Tone; text: string }> = {
  offline: { label: "ESP32 disconnected", tone: "neutral", text: "No serial port is open. CSV replay and prediction still work; no hardware commands are sent." },
  waiting_hello: { label: "Waiting for firmware", tone: "warning", text: "Port opened. Waiting for the ESP32 to send its protocol v7 hello." },
  synchronizing: { label: "Synchronizing", tone: "warning", text: "Hello received. Waiting for telemetry to synchronize the command sequence. No commands are sent yet." },
  online: { label: "ESP32 online", tone: "success", text: "Handshake complete and telemetry is live." },
  stale: { label: "Telemetry stale", tone: "warning", text: "Connected, but no fresh telemetry packet. Arming is disabled." },
  error: { label: "Link error", tone: "critical", text: "The serial link reported an error." },
};

export function phaseOf(device: DeviceStatus | undefined, mode: string) {
  if (mode === "offline" || mode === "connecting") return { label: "Backend not reachable", tone: "neutral" as Tone, text: "Start ECO-DC on this PC to connect hardware." };
  return PHASE[device?.phase ?? "offline"];
}

export function ConnectionCard() {
  const { status, mode, canControl, run, busy } = useLive();
  const device = status?.device;
  const [ports, setPorts] = useState<string[]>([]);
  const [port, setPort] = useState("");
  const [scanError, setScanError] = useState(false);

  const scan = async () => {
    try {
      const res = await api<{ ports: string[] }>("/api/device/ports", { timeoutMs: 4000 });
      setPorts(res.ports);
      setScanError(false);
      setPort((current) => (res.ports.includes(current) ? current : (res.ports[0] ?? "")));
    } catch {
      setScanError(true);
    }
  };

  useEffect(() => {
    if (!canControl || device?.connected) return;
    void scan();
    const id = setInterval(() => void scan(), 3000);
    return () => clearInterval(id);
  }, [canControl, device?.connected]);

  const phase = phaseOf(device, mode);
  return (
    <Panel
      title="ESP32 connection"
      hint="The Python backend owns the one serial connection. The browser never opens the COM port."
      action={<StatusPill tone={phase.tone} pulse={device?.phase === "online"}>{phase.label}</StatusPill>}
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <Field label="Detected serial ports" hint={canControl ? "The list refreshes every 3 seconds. Close Arduino Serial Monitor before connecting." : "Port detection needs the local backend."}>
            <select className={inputClass} value={device?.connected ? (device.port ?? "") : port} onChange={(e) => setPort(e.target.value)} disabled={!canControl || !!device?.connected || !ports.length}>
              {device?.connected ? <option value={device.port ?? ""}>{device.port}</option> : null}
              {!device?.connected && !ports.length ? <option value="">{canControl ? "No serial port detected" : "Unavailable"}</option> : null}
              {!device?.connected ? ports.map((p) => <option key={p} value={p}>{p}</option>) : null}
            </select>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" disabled={!canControl || !!device?.connected || !port || busy !== null} onClick={() => void run("connect", "/api/device/connect", { method: "POST", json: { port } })}>
              <PlugZap /> Connect
            </Btn>
            <Btn disabled={!canControl || !device?.connected || busy !== null} onClick={() => void run("disconnect", "/api/device/disconnect", { method: "POST" }, "Disconnected. A disarm was sent first.")}>
              <Unplug /> Disconnect
            </Btn>
            <Btn size="icon" disabled={!canControl || !!device?.connected} onClick={() => void scan()} aria-label="Refresh serial ports">
              <RefreshCw />
            </Btn>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{device?.error ?? phase.text}</p>
          {scanError ? <Notice tone="warning">The port list could not be read from the backend.</Notice> : null}
        </div>
        <div className="well px-4 py-2">
          <Row label="Port">{device?.port ?? "—"}</Row>
          <Row label="Baud rate">{(device?.baud ?? 115200).toLocaleString("en-US")}</Row>
          <Row label="Protocol">v{device?.protocol ?? 7}</Row>
          <Row label="Connection health">{phase.label}</Row>
          <Row label="Last packet received">{device?.last_rx_age_s === null || device?.last_rx_age_s === undefined ? "—" : `${fmt(device.last_rx_age_s, 1)} s ago`}</Row>
          <Row label="Sequence synchronized">{device?.connected ? (device.sequence_synced ? "Yes" : "Not yet") : "—"}</Row>
        </div>
      </div>
    </Panel>
  );
}

const CHECKLIST = [
  "Fan pinout checked against its label (red +12 V, black GND, blue PWM, yellow tach)",
  "MOSFET and transistor wiring checked",
  "DC-rated fuse fitted in the heater branch",
  "Heater resistor firmly mounted to its heatsink",
  "Independent thermal cutoff wired in series with the heater",
  "Emergency power disconnect within reach",
];

export function ArmPanel() {
  const { status, canControl, run, busy } = useLive();
  const device = status?.device;
  const telem = device?.telemetry ?? null;
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!device?.connected) setConfirmed(false);
  }, [device?.connected]);

  const blockers = device?.arm_blockers ?? ["The backend is not reachable."];
  const canArm = canControl && !!device?.can_arm && confirmed && !device.armed_requested;
  return (
    <Panel
      title="Hardware arming"
      hint="Arming lets the ESP32 drive the heater. The backend re-checks every condition; the ESP32 has the final say."
      action={
        <StatusPill tone={telem?.armed ? "warning" : telem?.requires_rearm ? "critical" : "neutral"}>
          {telem ? (telem.armed ? "Firmware: ARMED" : telem.requires_rearm ? "Firmware: SAFETY LOCK" : "Firmware: DISARMED") : "Firmware state unknown"}
        </StatusPill>
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold text-foreground">Hardware protection checklist</p>
          <ul className="mb-3 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            {CHECKLIST.map((item) => (
              <li key={item} className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden /> {item}
              </li>
            ))}
          </ul>
          <label className="flex cursor-pointer items-start gap-3 text-xs font-medium text-foreground">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={confirmed} disabled={!device?.connected || !device.ready} onChange={(e) => setConfirmed(e.target.checked)} />
            I have checked every item above on the actual parts.
          </label>
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" size="lg" disabled={!canArm || busy !== null} onClick={() => void run("arm", "/api/device/arm", { method: "POST", json: { safety_confirmed: confirmed } }, "Arm requested. Watch the firmware state for confirmation.")}>
              <ShieldAlert /> Arm hardware
            </Btn>
            <Btn variant="danger" size="lg" disabled={!canControl || !device?.connected || busy !== null} onClick={() => void run("disarm", "/api/device/disarm", { method: "POST" }, "Disarm requested.")}>
              <ShieldOff /> Disarm
            </Btn>
          </div>
          {device?.can_clear_fault ? (
            <Btn onClick={() => void run("clear", "/api/device/clear-recovered-fault", { method: "POST" }, "Clear requested: explicit disarm sent.")} disabled={busy !== null}>
              <Plug /> Clear recovered fault and disarm
            </Btn>
          ) : null}
          <div className="well px-4 py-2">
            <Row label="PC arm request">{device?.armed_requested ? "Requested" : "Not requested"}</Row>
            <Row label="Firmware reports">{telem ? (telem.armed ? "Armed" : "Disarmed") : "—"}</Row>
            <Row label="Last command">{device?.last_command_seq === null || device?.last_command_seq === undefined ? "—" : `seq ${device.last_command_seq}`}</Row>
            <Row label="Acknowledgement">{device?.ack_state === "acknowledged" ? `Acknowledged (seq ${device.last_ack_seq})` : device?.ack_state === "pending" ? "Sent, not yet acknowledged" : "—"}</Row>
          </div>
          {!device?.can_arm ? (
            <div className="text-xs leading-relaxed text-muted-foreground">
              <p className="mb-1 font-semibold text-foreground">Arming is unavailable because:</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {blockers.map((b) => <li key={b}>{b}</li>)}
              </ul>
            </div>
          ) : null}
          {telem?.requires_rearm && !device?.can_clear_fault ? (
            <Notice tone="critical" title="This lock cannot be cleared from the app">
              Over-temperature and PWM-initialization lockouts need a physical inspection and an ESP32 restart.
            </Notice>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
