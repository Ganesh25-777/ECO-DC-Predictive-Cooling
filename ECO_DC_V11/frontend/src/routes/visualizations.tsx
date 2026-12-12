import { createFileRoute, Link } from "@tanstack/react-router";
import { COLORS, RangeTabs, ScatterCard, TimeChart } from "@/components/eco/charts";
import { Notice, PageHeader } from "@/components/eco/ui";
import { lastWindow } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import { useRange } from "@/lib/eco/settings";

export const Route = createFileRoute("/visualizations")({
  head: () => pageHead("Visualizations", "Interactive engineering charts: prediction vs temperature, actuator feedback, workload relationships and replay progress."),
  component: Visualizations,
});

function Visualizations() {
  const { status, replay, telemetry } = useLive();
  const [range, setRange] = useRange();
  const rows = lastWindow(replay, range, (r) => r.elapsed_s);
  const hw = lastWindow(telemetry, range, (t) => t.t);
  const limits = status?.limits;
  const tierLines = (limits?.tiers ?? []).filter((t) => t.from_c !== null).map((t) => ({ y: t.from_c as number, label: `${t.tier} tier from ${t.from_c} °C` }));
  const noHw = "This chart shows measured hardware values only. Connect the ESP32 to fill it.";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Visualizations" lead="Each chart answers one engineering question. Drag the strip under a chart to zoom, and export any chart's data as CSV." actions={<RangeTabs value={range} onChange={setRange} />} />

      <TimeChart title="Predicted vs actual GPU temperature" question="Does the predicted peak stay ahead of the temperature the GPU actually reaches?" data={rows} xKey="elapsed_s" unit="°C" height={340} brush exportName="eco-dc-predicted-vs-actual"
        series={[{ key: "current_gpu_temp_c", name: "Actual GPU temperature", color: COLORS.cyan }, { key: "predicted_peak_gpu_c", name: "Predicted GPU peak", color: COLORS.violet, step: true }]}
        thresholds={tierLines} emptyTitle="No replay data" emptyText="Start a replay on the Workload page." />

      <TimeChart title="Cooling actuator feedback" question="Do fan speed and applied PWM follow the cooling tier, and when is the heater driven?" data={hw} xKey="t" unit="% PWM" rightUnit="RPM" height={300} brush source="measured" exportName="eco-dc-actuator-feedback" yDomain={[0, 100]}
        series={[{ key: "fan_pwm_applied_pct", name: "Fan PWM applied", color: COLORS.violet, step: true }, { key: "heater_pwm_applied_pct", name: "Heater PWM applied", color: COLORS.amber, step: true }, { key: "fan_rpm", name: "Fan speed", color: COLORS.mint, axis: "right" }]}
        thresholds={[{ y: limits?.heater_max_pwm_pct ?? 60, label: "Heater PWM cap" }]} emptyTitle="No ESP32 telemetry" emptyText={noHw} />

      <div className="grid gap-6 xl:grid-cols-2">
        <TimeChart title="GPU temperature" question="How do GPU core and memory temperatures evolve over the job?" data={rows} xKey="elapsed_s" unit="°C" brush exportName="eco-dc-gpu-temperature"
          series={[{ key: "current_gpu_temp_c", name: "GPU temperature", color: COLORS.cyan }, { key: "gpu_mem_temp_c", name: "GPU memory temperature", color: COLORS.amber }]} emptyText="Start a replay." />
        <TimeChart title="Physical heatsink temperature" question="How close does the test rig get to its 45 °C software cutoff?" data={hw} xKey="t" unit="°C" brush source="measured" exportName="eco-dc-heatsink-temperature"
          series={[{ key: "sensor_temp_c", name: "DS18B20 heatsink temperature", color: COLORS.amber }]}
          thresholds={[{ y: limits?.rig_software_cutoff_c ?? 45, label: "Rig software cutoff", color: "var(--destructive)" }]} emptyTitle="No ESP32 telemetry" emptyText={noHw} />
        <TimeChart title="Fan RPM" question="Is the fan turning, and how fast, whenever cooling is demanded?" data={hw} xKey="t" unit="RPM" source="measured" exportName="eco-dc-fan-rpm"
          series={[{ key: "fan_rpm", name: "Fan speed", color: COLORS.mint }]} emptyTitle="No ESP32 telemetry" emptyText={noHw} />
        <TimeChart title="Fan and heater PWM" question="What duty did the firmware apply to each output?" data={hw} xKey="t" unit="% PWM" source="measured" exportName="eco-dc-pwm" yDomain={[0, 100]}
          series={[{ key: "fan_pwm_applied_pct", name: "Fan PWM applied", color: COLORS.violet, step: true }, { key: "heater_pwm_applied_pct", name: "Heater PWM applied", color: COLORS.amber, step: true }]} emptyTitle="No ESP32 telemetry" emptyText={noHw} />
        <ScatterCard title="GPU utilization vs temperature" question="How strongly does GPU load drive GPU temperature in this job?" data={rows} xKey="util_gpu_pct" yKey="current_gpu_temp_c" xLabel="GPU utilization (%)" yLabel="GPU temperature (°C)" color={COLORS.cyan} exportName="eco-dc-util-vs-temp" />
        <ScatterCard title="GPU power vs utilization" question="How does reported power draw scale with GPU load?" data={rows} xKey="util_gpu_pct" yKey="gpu_power_w" xLabel="GPU utilization (%)" yLabel="GPU power (W)" color={COLORS.violet} exportName="eco-dc-power-vs-util" />
        <TimeChart title="XGBoost model-stage transitions" question="When did each longer model take over from the shorter one?" data={rows} xKey="elapsed_s" unit="s window" exportName="eco-dc-stage-transitions"
          series={[{ key: "prediction_window_s", name: "Model window in control", color: COLORS.mint, step: true }]} emptyText="Start a replay." />
        <TimeChart title="Replay progression" question="How does the workload-mapped heater request track the replay?" data={rows} xKey="elapsed_s" unit="% PWM" exportName="eco-dc-replay-progress" yDomain={[0, 100]}
          series={[{ key: "heater_pwm_pct", name: "Heater PWM requested from workload", color: COLORS.amber }, { key: "util_gpu_pct", name: "GPU utilization", color: COLORS.cyan, dashed: true }]}
          thresholds={[{ y: limits?.heater_max_pwm_pct ?? 60, label: "Heater PWM cap" }]} emptyText="Start a replay." />
      </div>

      <Notice tone="info" title="Energy analytics">
        Energy charts need valid power sources and are kept with their assumptions on the <Link to="/energy" className="font-semibold text-primary underline">Energy page</Link>.
      </Notice>
    </div>
  );
}
