import { createFileRoute } from "@tanstack/react-router";
import { COLORS, TimeChart } from "@/components/eco/charts";
import { ConnectionCard } from "@/components/eco/DeviceControls";
import { FlowDiagram, SHORT_FLOW } from "@/components/eco/FlowDiagram";
import { Metric, Notice, PageHeader, Panel } from "@/components/eco/ui";
import { fmt, lastWindow } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";

export const Route = createFileRoute("/monitoring")({
  head: () => pageHead("Live monitoring", "Real-time GPU workload telemetry and ESP32 hardware telemetry, shown as separate sources."),
  component: Monitoring,
});

function Monitoring() {
  const { status, replay, telemetry } = useLive();
  const row = status?.latest_row ?? null;
  const device = status?.device;
  const telem = device?.telemetry ?? null;
  const running = !!status?.replay.running;
  const online = device?.phase === "online";
  const sensorHealth = telem ? (telem.sensor_degraded ? "Retrying" : telem.sensor_ok ? "OK" : telem.safety_state === "SENSOR_STARTUP" ? "Starting" : "Fault") : "—";
  const ack = device?.ack_state === "acknowledged" ? `seq ${device.last_ack_seq}` : device?.ack_state === "pending" ? "Pending" : "—";
  const flow = SHORT_FLOW.map((step, i) => ({
    ...step,
    active: i === 0 ? !!status?.workload.prepared : i === 1 ? running : i === 2 ? status?.prediction.predicted_peak_gpu_c != null : i === 3 ? online : i === 4 ? !!telem?.fan_demand_active : !!telem?.sensor_ok,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Live monitoring" lead="Two separate sources: GPU readings replayed from your workload CSV, and physical readings measured by the ESP32 on the test rig." />

      <Panel title="GPU telemetry" hint="Replayed from the workload CSV, one row per second. These are the seven model inputs.">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Metric label="GPU power draw" value={fmt(row?.gpu_power_w, 1)} unit="W" tone="live" />
          <Metric label="GPU utilization" value={fmt(row?.util_gpu_pct, 0)} unit="%" tone="live" />
          <Metric label="GPU memory utilization" value={fmt(row?.util_mem_pct, 0)} unit="%" tone="live" />
          <Metric label="GPU memory used" value={fmt(row?.mem_used_mib, 0)} unit="MiB" tone="live" />
          <Metric label="GPU memory free" value={fmt(row?.mem_free_mib, 0)} unit="MiB" tone="live" />
          <Metric label="GPU temperature" value={fmt(row?.current_gpu_temp_c, 1)} unit="°C" tone="live" />
          <Metric label="GPU memory temperature" value={fmt(row?.gpu_mem_temp_c, 1)} unit="°C" tone="live" />
          <Metric label="Replay position" value={fmt(row?.elapsed_s, 0)} unit="s" sub={running ? "Running" : "Not running"} />
        </div>
      </Panel>

      <Panel title="ESP32 telemetry" hint="Measured or reported by the ESP32 on the heater and fan test rig. The DS18B20 is on the rig's heatsink, not on the GPU.">
        {!telem ? (
          <Notice tone="info" title={device?.connected ? "No fresh telemetry" : "ESP32 disconnected"}>
            {device?.connected ? `No telemetry packet in the last ${device.stale_after_s} seconds, so no hardware values are shown.` : "Hardware values stay empty until an ESP32 is connected. Nothing is estimated in their place."}
          </Notice>
        ) : null}
        <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          <Metric label="DS18B20 temperature" value={fmt(telem?.sensor_temp_c, 1)} unit="°C" tone="warning" source="measured" />
          <Metric label="Fan speed" value={fmt(telem?.fan_rpm, 0)} unit="RPM" tone="success" source="measured" />
          <Metric label="Fan PWM applied" value={fmt(telem?.fan_pwm_applied_pct, 1)} unit="%" sub="Reported duty" />
          <Metric label="Heater PWM applied" value={fmt(telem?.heater_pwm_applied_pct, 1)} unit="%" sub="Reported duty" />
          <Metric label="Heater power" value={fmt(telem?.heater_power_est_w, 2)} unit="W" source="estimate" />
          <Metric label="ESP32 safety state" value={telem?.safety_state ?? "—"} sub={telem?.reason} tone={telem?.requires_rearm ? "critical" : "neutral"} className="col-span-2" />
          <Metric label="Sensor health" value={sensorHealth} sub={telem?.sensor_sample_age_ms != null ? `Last good sample ${telem.sensor_sample_age_ms} ms ago` : undefined} />
          <Metric label="Telemetry freshness" value={device?.telemetry_age_s != null ? fmt(device.telemetry_age_s, 1) : "—"} unit="s old" sub={`Stale after ${device?.stale_after_s ?? 5} s`} />
          <Metric label="Command acknowledgement" value={ack} sub={telem?.serial_latency_ms != null ? `${fmt(telem.serial_latency_ms, 1)} ms round trip` : device?.last_command_seq != null ? `Last sent seq ${device.last_command_seq}` : "No command sent"} />
        </div>
      </Panel>

      <ConnectionCard />

      <div className="grid gap-6 xl:grid-cols-2">
        <TimeChart title="GPU temperature" question="How is the GPU temperature moving right now? Last 5 minutes." data={lastWindow(replay, "5m", (r) => r.elapsed_s)} xKey="elapsed_s" unit="°C"
          series={[{ key: "current_gpu_temp_c", name: "GPU temperature", color: COLORS.cyan }, { key: "gpu_mem_temp_c", name: "GPU memory temperature", color: COLORS.amber }]} emptyText="Start a replay to see GPU telemetry." />
        <TimeChart title="Heatsink temperature (DS18B20)" question="Is the physical rig staying below its 45 °C software cutoff? Last 5 minutes." data={lastWindow(telemetry, "5m", (t) => t.t)} xKey="t" unit="°C" source="measured"
          series={[{ key: "sensor_temp_c", name: "Heatsink temperature", color: COLORS.amber }]}
          thresholds={[{ y: status?.limits.rig_software_cutoff_c ?? 45, label: "Rig software cutoff", color: "var(--destructive)" }]}
          emptyTitle="No ESP32 telemetry" emptyText="This chart only shows measured values. Connect the ESP32 to fill it." />
      </div>

      <Panel title="System architecture" hint="Highlighted steps are active right now.">
        <FlowDiagram steps={flow} />
      </Panel>
    </div>
  );
}
