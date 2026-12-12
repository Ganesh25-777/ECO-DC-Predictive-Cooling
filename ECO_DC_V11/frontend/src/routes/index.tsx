import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, BrainCircuit, Cpu, Fan, Flame, Gauge, Layers, Thermometer, Usb } from "lucide-react";
import { COLORS, TimeChart } from "@/components/eco/charts";
import { phaseOf } from "@/components/eco/DeviceControls";
import { RackScene } from "@/components/eco/RackScene";
import { ReplayControls } from "@/components/eco/ReplayControls";
import { SYSTEM_TONE } from "@/components/eco/AppShell";
import { ThermalDial } from "@/components/eco/ThermalDial";
import { Empty, Metric, Panel, Row, StatusPill } from "@/components/eco/ui";
import { fmt, fmtTime, lastWindow } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import type { SystemKey } from "@/lib/eco/types";

export const Route = createFileRoute("/")({
  head: () => pageHead("Overview", "ECO-DC command center: GPU temperature, predicted peak, cooling activity and system health at a glance."),
  component: Overview,
});

function Overview() {
  const { status, mode, replay, events } = useLive();
  const row = status?.latest_row ?? null;
  const pred = status?.prediction ?? null;
  const telem = status?.device.telemetry ?? null;
  const phase = phaseOf(status?.device, mode);
  const system = status?.system ?? { key: "offline" as SystemKey, label: mode === "connecting" ? "Connecting to backend" : "System offline", detail: "The ECO-DC backend is not reachable from this page." };
  const heat = row ? Math.max(0, Math.min(1, (row.current_gpu_temp_c - 40) / 45)) : 0;
  const freshness = pred && pred.age_s !== null && pred.predicted_peak_gpu_c !== null ? `${pred.age_s} s old (valid up to ${pred.fresh_limit_s} s)` : pred?.mode === "prediction_stale_failsafe" ? "Stale: withheld" : "No prediction yet";
  const alerts = events.filter((e) => e.severity !== "info").slice(-4).reverse();
  const recent = events.slice(-6).reverse();
  const chartRows = lastWindow(replay, "5m", (r) => r.elapsed_s);

  return (
    <div className="flex flex-col gap-6">
      <section className="surface relative overflow-hidden">
        <div className="grid items-center gap-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="flex flex-col gap-5 p-6 md:p-8">
            <StatusPill tone={SYSTEM_TONE[system.key]} pulse={system.key === "predicting" || system.key === "processing" || system.key === "cooling"}>{system.label}</StatusPill>
            <div>
              <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">
                Cooling that acts <span className="text-primary">before</span> the heat arrives.
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
                {system.detail || "ECO-DC replays GPU telemetry, predicts the peak temperature with XGBoost and lets the ESP32 choose the cooling tier ahead of time."}
              </p>
            </div>
            <ReplayControls compact />
            <div className="flex flex-wrap gap-2 text-xs">
              <Link to="/workload" className="tactile rounded-full px-3 py-1.5 font-semibold">Load a workload</Link>
              <Link to="/cooling" className="tactile rounded-full px-3 py-1.5 font-semibold">Cooling control</Link>
              <Link to="/prediction" className="tactile rounded-full px-3 py-1.5 font-semibold">Model intelligence</Link>
            </div>
          </div>
          <div className="relative h-72 lg:h-[400px]">
            <RackScene active={!!status?.replay.running} heat={heat} demandPct={pred?.expected?.fan_pwm_pct ?? null} />
            <p className="absolute bottom-3 right-4 max-w-xs text-right text-[10px] leading-relaxed text-muted-foreground">
              Illustration. Fan and airflow motion follow the predicted cooling tier; measured fan feedback is in the cards below.
            </p>
          </div>
        </div>
      </section>

      <section aria-label="Key readings" className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Metric label="GPU temperature" value={fmt(row?.current_gpu_temp_c, 1)} unit="°C" icon={<Thermometer />} tone="live" sub="GPU sensor, from the workload CSV" />
        <Metric label="Predicted GPU peak" value={fmt(pred?.predicted_peak_gpu_c, 1)} unit="°C" icon={<BrainCircuit />} tone="primary" sub={pred?.model ?? "No active model"} />
        <Metric label="Heatsink temperature" value={fmt(telem?.sensor_temp_c, 1)} unit="°C" icon={<Flame />} tone="warning" sub="DS18B20 on the test rig, not the GPU" />
        <Metric label="Fan speed" value={fmt(telem?.fan_rpm, 0)} unit="RPM" icon={<Fan />} tone="success" sub="Tachometer, measured by ESP32" />
        <Metric label="Fan PWM applied" value={fmt(telem?.fan_pwm_applied_pct, 1)} unit="%" icon={<Gauge />} sub="Reported by firmware" />
        <Metric label="Heater PWM applied" value={fmt(telem?.heater_pwm_applied_pct, 1)} unit="%" icon={<Activity />} sub={`Firmware cap ${status?.limits.heater_max_pwm_pct ?? 60}%`} />
        <Metric label="Active model window" value={pred?.active_window_s ? `${pred.active_window_s}` : "—"} unit="s" icon={<Layers />} tone="primary" sub={pred?.next_due_s ? `Next prediction at ${pred.next_due_s} s` : "XGBoost stage"} />
        <Metric label="ESP32 link" value={status?.device.phase === "online" ? "Online" : status?.device.connected ? "Connecting" : "Offline"} icon={<Usb />} tone={phase.tone} sub={status?.device.port ?? phase.label} />
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Thermal status" hint="GPU readings and model output only. The rig's DS18B20 sensor is shown separately." bodyClassName="flex flex-col items-center gap-4">
          <ThermalDial currentC={row?.current_gpu_temp_c ?? null} predictedC={pred?.predicted_peak_gpu_c ?? null} limits={status?.limits ?? null} tier={pred?.expected?.tier ?? null} />
          <div className="well w-full px-4 py-2">
            <Row label="Thermal region">{pred?.expected ? `${pred.expected.tier} tier` : "—"}</Row>
            <Row label="Prediction freshness">{freshness}</Row>
            <Row label="Cooling, as reported by ESP32">{telem ? (telem.fan_demand_active ? `Active, ${telem.tier} tier` : "Idle") : "No hardware feedback"}</Row>
          </div>
        </Panel>
        <TimeChart
          title="Predicted peak vs current GPU temperature"
          question="Is the model warning of a peak before the GPU reaches it? Last 5 minutes of the replay."
          data={chartRows}
          xKey="elapsed_s"
          unit="°C"
          height={330}
          series={[
            { key: "current_gpu_temp_c", name: "Current GPU temperature", color: COLORS.cyan },
            { key: "predicted_peak_gpu_c", name: "Predicted GPU peak", color: COLORS.violet, step: true },
          ]}
          thresholds={(status?.limits.tiers ?? []).filter((t) => t.from_c !== null && t.from_c >= 45).map((t) => ({ y: t.from_c as number, label: `${t.tier} tier from ${t.from_c} °C` }))}
          emptyTitle="Waiting for a replay"
          emptyText="Prepare a GPU CSV on the Workload page and press Start."
        />
      </section>

      <section className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Panel title="GPU workload" hint="Current one-second row of the replay.">
          {row ? (
            <div className="well px-4 py-2">
              <Row label="Power draw">{fmt(row.gpu_power_w, 1, "W")}</Row>
              <Row label="Core utilization">{fmt(row.util_gpu_pct, 0, "%")}</Row>
              <Row label="Memory utilization">{fmt(row.util_mem_pct, 0, "%")}</Row>
              <Row label="Memory used">{fmt(row.mem_used_mib, 0, "MiB")}</Row>
              <Row label="Replay position">{fmt(row.elapsed_s, 0, "s")}</Row>
            </div>
          ) : (
            <Empty title="No workload running" icon={<Cpu />}>GPU readings appear once a replay starts.</Empty>
          )}
        </Panel>
        <Panel title="Cooling system activity" hint="What the ESP32 reports it is actually doing.">
          {telem ? (
            <div className="well px-4 py-2">
              <Row label="Selected tier">{telem.tier ?? "—"}</Row>
              <Row label="Fan PWM applied">{fmt(telem.fan_pwm_applied_pct, 1, "%")}</Row>
              <Row label="Fan speed">{fmt(telem.fan_rpm, 0, "RPM")}</Row>
              <Row label="Heater power, estimated">{fmt(telem.heater_power_est_w, 2, "W")}</Row>
              <Row label="Safety state">{telem.safety_state ?? "—"}</Row>
            </div>
          ) : (
            <Empty title="No hardware feedback" icon={<Fan />}>
              {pred?.expected ? `The prediction maps to the ${pred.expected.tier} tier (${pred.expected.fan_pwm_pct}% fan PWM in the prototype configuration). Connect the ESP32 to see what is applied.` : "Connect the ESP32 on the Cooling control page."}
            </Empty>
          )}
        </Panel>
        <Panel title="Latest prediction" hint="From the single active XGBoost model.">
          {pred && pred.predicted_peak_gpu_c !== null ? (
            <div className="well px-4 py-2">
              <Row label="Predicted peak">{fmt(pred.predicted_peak_gpu_c, 2, "°C")}</Row>
              <Row label="Model">{pred.model}</Row>
              <Row label="Made at">{fmt(pred.prediction_elapsed_s, 0, "s")}</Row>
              <Row label="Input rows">{pred.input_start_s}–{pred.input_end_s} s</Row>
              <Row label="Inference time">{fmt(pred.inference_ms, 2, "ms")}</Row>
            </div>
          ) : (
            <Empty title="No valid prediction" icon={<BrainCircuit />}>The first model needs 10 seconds of replayed data.</Empty>
          )}
        </Panel>
        <Panel title="System health">
          <div className="well px-4 py-2">
            <Row label="Backend">{mode === "live" ? "Connected" : mode === "sample" ? "Sample playback" : "Not reachable"}</Row>
            <Row label="XGBoost models">{status ? (status.models.loaded ? `${status.models.windows.filter((w) => w.loaded).length} of 9 loaded` : status.models.loading ? "Loading" : (status.models.error ?? "Not loaded")) : "—"}</Row>
            <Row label="ESP32">{phase.label}</Row>
            <Row label="DS18B20 sensor">{telem ? (telem.sensor_degraded ? "Retrying" : telem.sensor_ok ? "OK" : "Fault") : "—"}</Row>
            <Row label="Last error">{status?.last_error ?? "None"}</Row>
          </div>
        </Panel>
        <Panel title="Recent alerts" action={<Link to="/logs" className="text-xs font-semibold text-primary">All logs</Link>}>
          {alerts.length ? (
            <ul className="flex flex-col gap-2">
              {alerts.map((e) => (
                <li key={e.id} className="well px-3 py-2 text-xs">
                  <span className={e.severity === "critical" ? "font-semibold text-destructive" : "font-semibold text-warning"}>{e.severity}</span>
                  <span className="text-muted-foreground"> · {fmtTime(e.timestamp)}</span>
                  <p className="mt-0.5 leading-relaxed text-foreground/85">{e.description}</p>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No warnings or critical alerts" />
          )}
        </Panel>
        <Panel title="Recent events">
          {recent.length ? (
            <ul className="flex flex-col gap-2">
              {recent.map((e) => (
                <li key={e.id} className="flex gap-3 text-xs leading-relaxed">
                  <span className="shrink-0 tabular-nums text-muted-foreground">{fmtTime(e.timestamp)}</span>
                  <span className="min-w-0 text-foreground/85">{e.description}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No events yet" />
          )}
        </Panel>
      </section>
    </div>
  );
}
