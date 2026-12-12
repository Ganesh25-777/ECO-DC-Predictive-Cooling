import { createFileRoute } from "@tanstack/react-router";
import { ArmPanel, ConnectionCard } from "@/components/eco/DeviceControls";
import { COLORS, TimeChart } from "@/components/eco/charts";
import { Metric, Notice, PageHeader, Panel, Row, SourceTag, StatusPill } from "@/components/eco/ui";
import { fmt, lastWindow } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/cooling")({
  head: () => pageHead("Cooling control", "Hardware control center: cooling tiers, fan and heater feedback, safety state, arming and disarming."),
  component: Cooling,
});

const FAULT_HELP: Record<string, string> = {
  SENSOR_FAULT_FAILSAFE: "The DS18B20 stopped giving valid readings. Heater is OFF. Check its VCC, GND, DATA and the 4.7 kΩ pull-up.",
  RIG_OVER_TEMP_LOCKOUT: "The rig reached its 45 °C software cutoff. Heater is locked OFF. Inspect the rig and restart the ESP32.",
  HOST_TIMEOUT_FAILSAFE: "The ESP32 received no valid PC command for 3 seconds while armed. Heater is OFF. Re-arm after checking the link.",
  FAN_TACH_FAILSAFE: "The fan produced no fresh tachometer pulses while demanded. Heater is OFF. Check fan power and the yellow tach wire.",
  PWM_INIT_FAILSAFE: "PWM initialization failed on the ESP32. Heater stays OFF. Check the board selection and restart.",
  REARM_REQUIRED: "A safety lock is active. Fix the cause, clear the recovered fault, then arm again.",
};

function Cooling() {
  const { status, telemetry, mode } = useLive();
  const device = status?.device;
  const telem = device?.telemetry ?? null;
  const pred = status?.prediction ?? null;
  const limits = status?.limits ?? null;
  const fwTier = telem?.tier && telem.tier !== "WAITING" ? telem.tier : null;
  const activeTier = fwTier ?? pred?.expected?.tier ?? null;
  const state = telem?.safety_state ?? null;
  const locked = !!telem?.requires_rearm || (state !== null && state in FAULT_HELP);
  const rowReq = status?.latest_row?.heater_pwm_pct ?? null;
  const automatic = telem ? (telem.armed && telem.fan_demand_active ? "Active" : telem.armed ? "Armed, waiting" : "Disarmed") : "—";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Cooling control" lead="The ESP32 picks the cooling tier from the predicted GPU peak and enforces its own safety limits. This page shows what was requested and what the firmware reports back."
        actions={<StatusPill tone={locked ? "critical" : telem?.armed ? "warning" : "neutral"}>{telem ? (state ?? "Unknown state") : mode === "live" ? "ESP32 not connected" : "No hardware"}</StatusPill>} />

      {locked ? (
        <Notice tone="critical" title={`Safety state: ${state}`}>
          {telem?.reason ? `${telem.reason}. ` : ""}{state ? (FAULT_HELP[state] ?? "") : ""}
        </Notice>
      ) : null}
      {device?.phase === "stale" ? <Notice tone="warning" title="Telemetry is stale">No fresh packet from the ESP32. The heater request is held at 0% and arming is disabled until telemetry returns.</Notice> : null}
      {pred?.mode === "prediction_stale_failsafe" ? <Notice tone="warning" title="Prediction is stale">The active model has no fresh prediction, so no heater drive is requested.</Notice> : null}

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Metric label="Automatic cooling" value={automatic} tone={telem?.fan_demand_active ? "success" : "neutral"} sub="As reported by firmware" />
        <Metric label="Selected cooling tier" value={fwTier ?? "—"} tone="primary" sub={fwTier ? "Chosen by the ESP32" : pred?.expected ? `Prediction maps to ${pred.expected.tier}` : "Waiting for a prediction"} />
        <Metric label="Predicted GPU temperature" value={fmt(pred?.predicted_peak_gpu_c, 1)} unit="°C" tone="primary" source="predicted" />
        <Metric label="Physical rig temperature" value={fmt(telem?.sensor_temp_c, 1)} unit="°C" tone="warning" source="measured" sub={`Cutoff ${limits?.rig_software_cutoff_c ?? 45} °C`} />
        <Metric label="Fan PWM" value={fmt(telem?.fan_pwm_applied_pct, 1)} unit="% applied" sub={pred?.expected ? `Tier asks for ${pred.expected.fan_pwm_pct}%` : "No tier requested"} />
        <Metric label="Fan speed" value={fmt(telem?.fan_rpm, 0)} unit="RPM" tone="success" source="measured" />
        <Metric label="Heater PWM" value={fmt(telem?.heater_pwm_applied_pct, 1)} unit="% applied" sub={`Requested ${fmt(telem?.heater_pwm_requested_pct ?? rowReq, 1, "%")} · cap ${limits?.heater_max_pwm_pct ?? 60}%`} />
        <Metric label="Hardware arm status" value={telem ? (telem.armed ? "Armed" : telem.requires_rearm ? "Safety lock" : "Disarmed") : "—"} tone={telem?.armed ? "warning" : "neutral"} sub={device?.armed_requested ? "PC has requested arm" : "PC arm not requested"} />
      </section>

      <Panel title="Cooling tiers" hint="The tier is chosen from the predicted GPU peak temperature." action={<SourceTag source="config" />}>
        <div className="grid gap-3 md:grid-cols-4">
          {(limits?.tiers ?? []).map((tier) => {
            const active = activeTier === tier.tier;
            return (
              <div key={tier.tier} className={cn("well flex flex-col gap-2 p-4", active && "ring-1 ring-primary/60")}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold">{tier.tier}</p>
                  {active ? <span className="lit rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">{fwTier ? "Applied" : "Predicted"}</span> : null}
                </div>
                <p className="text-2xl font-semibold tracking-tight">{tier.fan_pwm_pct}<span className="text-sm font-medium text-muted-foreground"> % fan PWM</span></p>
                <p className="text-xs text-muted-foreground">
                  {tier.from_c === null ? `Predicted peak below ${tier.to_c} °C` : tier.to_c === null ? `${tier.from_c} °C and above` : `${tier.from_c} °C to below ${tier.to_c} °C`}
                </p>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          These are the existing prototype configuration values. They are not independently calibrated fan specifications. They apply to the predicted GPU temperature and are unrelated to the separate {limits?.rig_software_cutoff_c ?? 45} °C cutoff that protects the physical heater rig.
        </p>
      </Panel>

      <ConnectionCard />
      <ArmPanel />

      <div className="grid gap-6 xl:grid-cols-2">
        <TimeChart title="Cooling actuator feedback" question="Is the fan actually turning at the duty the firmware applied? Last 5 minutes." data={lastWindow(telemetry, "5m", (t) => t.t)} xKey="t" unit="% PWM" rightUnit="RPM" source="measured"
          series={[{ key: "fan_pwm_applied_pct", name: "Fan PWM applied", color: COLORS.violet, step: true }, { key: "heater_pwm_applied_pct", name: "Heater PWM applied", color: COLORS.amber, step: true }, { key: "fan_rpm", name: "Fan speed", color: COLORS.mint, axis: "right" }]}
          emptyTitle="No ESP32 telemetry" emptyText="Fan and heater feedback only comes from connected hardware." yDomain={[0, 100]} />
        <Panel title="Firmware safeguards" hint="Enforced on the ESP32 itself. They cannot be changed from this app.">
          <div className="well px-4 py-2">
            <Row label="DS18B20 temperature sensor">GPIO 4</Row>
            <Row label="Heater MOSFET">GPIO 18</Row>
            <Row label="Fan PWM transistor">GPIO 19</Row>
            <Row label="Fan tachometer">GPIO 34</Row>
            <Row label="Serial link">{(device?.baud ?? 115200).toLocaleString("en-US")} baud, protocol v{device?.protocol ?? 7}</Row>
            <Row label="Rig software cutoff">{limits?.rig_software_cutoff_c ?? 45} °C</Row>
            <Row label="Maximum heater PWM">{limits?.heater_max_pwm_pct ?? 60}%</Row>
            <Row label="Heater load">{limits?.heater_supply_v ?? 12} V across {limits?.heater_resistance_ohm ?? 15} Ω</Row>
            <Row label="PC command watchdog">3 s</Row>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            The heater only runs when the hardware is armed, the DS18B20 is healthy, a fresh prediction exists and the fan tachometer confirms rotation. There is no manual fan or heater slider by design.
          </p>
        </Panel>
      </div>
    </div>
  );
}
