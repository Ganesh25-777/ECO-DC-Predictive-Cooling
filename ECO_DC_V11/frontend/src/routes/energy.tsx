import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { COLORS, RangeTabs, TimeChart } from "@/components/eco/charts";
import { Empty, Field, inputClass, Metric, Notice, PageHeader, Panel, Row, SourceTag } from "@/components/eco/ui";
import { api } from "@/lib/eco/api";
import { fmt, fmtDuration, lastWindow, RANGES, summarizeEnergy } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import { useRange, useSettings } from "@/lib/eco/settings";
import type { AnalyticsSummary } from "@/lib/eco/types";

export const Route = createFileRoute("/energy")({
  head: () => pageHead("Energy", "Energy and environmental analytics with every figure labelled as measured, estimated, assumed or illustrative."),
  component: Energy,
});

function numberOrNull(text: string): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function Energy() {
  const { status, replay, telemetry, mode } = useLive();
  const { prefs, setPrefs } = useSettings();
  const [range, setRange] = useRange();
  const [remote, setRemote] = useState<AnalyticsSummary | null>(null);
  const limits = status?.limits ?? null;
  const rows = lastWindow(replay, range, (r) => r.elapsed_s);
  const telemRows = lastWindow(telemetry, range, (t) => t.t);
  const last = replay[replay.length - 1]?.elapsed_s ?? 0;
  const seconds = RANGES.find((r) => r.key === range)?.seconds ?? null;
  const fromS = seconds === null ? null : Math.max(0, last - seconds + 1);
  const tick = Math.floor(replay.length / 5);

  const local = useMemo(
    () => summarizeEnergy(replay, telemRows, { price_per_kwh: prefs.pricePerKwh, carbon_kg_per_kwh: prefs.carbonKgPerKwh, fan_rated_w: prefs.fanRatedW, baseline_fan_pct: prefs.baselineFanPct, from_s: fromS }),
    [replay, telemRows, prefs.pricePerKwh, prefs.carbonKgPerKwh, prefs.fanRatedW, prefs.baselineFanPct, fromS],
  );

  // Live mode: the Python backend is the source of truth for the calculation.
  useEffect(() => {
    if (mode !== "live") {
      setRemote(null);
      return;
    }
    const q = new URLSearchParams();
    if (prefs.pricePerKwh !== null) q.set("price_per_kwh", String(prefs.pricePerKwh));
    if (prefs.carbonKgPerKwh !== null) q.set("carbon_kg_per_kwh", String(prefs.carbonKgPerKwh));
    if (prefs.fanRatedW !== null) q.set("fan_rated_w", String(prefs.fanRatedW));
    q.set("baseline_fan_pct", String(prefs.baselineFanPct));
    if (fromS !== null) q.set("from_s", String(fromS));
    let cancelled = false;
    api<AnalyticsSummary>(`/api/analytics/summary?${q.toString()}`)
      .then((s) => {
        if (!cancelled) setRemote(s);
      })
      .catch(() => {
        if (!cancelled) setRemote(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, tick, prefs.pricePerKwh, prefs.carbonKgPerKwh, prefs.fanRatedW, prefs.baselineFanPct, fromS]);

  const s = mode === "live" && remote ? remote : local;
  const tierPwm = useMemo(() => {
    const map = new Map((limits?.tiers ?? []).map((t) => [t.tier, t.fan_pwm_pct]));
    return rows.map((r) => ({ elapsed_s: r.elapsed_s, tier_fan_pwm_pct: r.expected_tier ? (map.get(r.expected_tier) ?? null) : null }));
  }, [rows, limits]);
  const cur = prefs.currency;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Energy and environment" lead="What can honestly be said about energy from this prototype. Every number carries a label saying where it comes from." actions={<RangeTabs value={range} onChange={setRange} />} />

      <Notice tone="warning" title="What this page can and cannot tell you">
        ECO-DC has no power meter. GPU power comes from the GPU's own readings in your CSV. Heater watts are estimated from the {limits?.heater_supply_v ?? 12} V, {limits?.heater_resistance_ohm ?? 15} Ω test load and PWM duty. Fan PWM is a control signal, not electrical power. None of this is total data-center power, and no energy saving is claimed.
      </Notice>

      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><SourceTag source="measured" /> read from a sensor or the CSV</span>
        <span className="flex items-center gap-1.5"><SourceTag source="estimate" /> computed from measured values</span>
        <span className="flex items-center gap-1.5"><SourceTag source="assumption" /> a number you entered</span>
        <span className="flex items-center gap-1.5"><SourceTag source="illustrative" /> a what-if, not a result</span>
      </div>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Metric label="GPU energy in period" value={fmt(s.gpu.energy_wh, 2)} unit="Wh" source="estimate" sub={`${fmtDuration(s.gpu.seconds)} of replay`} />
        <Metric label="Average GPU power" value={fmt(s.gpu.avg_power_w, 1)} unit="W" source="measured" sub="From the CSV" />
        <Metric label="Peak GPU power" value={fmt(s.gpu.peak_power_w, 1)} unit="W" source="measured" sub="From the CSV" />
        <Metric label="Heater energy, test rig" value={fmt(s.hardware.heater_energy_wh, 3)} unit="Wh" source="estimate" sub={s.hardware.heater_energy_wh === null ? "Needs ESP32 telemetry" : `${fmtDuration(s.hardware.seconds)} of telemetry`} />
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Your assumptions" hint="Stored in this browser only. Leave a field empty to skip that estimate." action={<SourceTag source="assumption" />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Currency symbol">
              <input className={inputClass} value={prefs.currency} maxLength={4} onChange={(e) => setPrefs({ currency: e.target.value })} />
            </Field>
            <Field label="Electricity price per kWh">
              <input className={inputClass} type="number" min={0} step={0.01} placeholder="Not set" value={prefs.pricePerKwh ?? ""} onChange={(e) => setPrefs({ pricePerKwh: numberOrNull(e.target.value) })} />
            </Field>
            <Field label="Carbon factor (kg CO₂ per kWh)">
              <input className={inputClass} type="number" min={0} step={0.01} placeholder="Not set" value={prefs.carbonKgPerKwh ?? ""} onChange={(e) => setPrefs({ carbonKgPerKwh: numberOrNull(e.target.value) })} />
            </Field>
            <Field label="Fan rated power at 100% (W)" hint="From the fan's label or datasheet.">
              <input className={inputClass} type="number" min={0} step={0.1} placeholder="Not set" value={prefs.fanRatedW ?? ""} onChange={(e) => setPrefs({ fanRatedW: numberOrNull(e.target.value) })} />
            </Field>
            <Field label="Comparison baseline: constant fan PWM (%)" hint="The always-on fan setting to compare against.">
              <input className={inputClass} type="number" min={0} max={100} step={1} value={prefs.baselineFanPct} onChange={(e) => setPrefs({ baselineFanPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
            </Field>
          </div>
        </Panel>

        <div className="grid gap-6 md:grid-cols-2">
          <Panel title="Cost estimate" action={<SourceTag source="estimate" />} hint="GPU energy in the period × your price.">
            {s.cost.gpu_cost !== null ? (
              <p className="text-3xl font-semibold tracking-tight">{cur}{s.cost.gpu_cost < 0.01 ? s.cost.gpu_cost.toFixed(5) : s.cost.gpu_cost.toFixed(3)}</p>
            ) : (
              <Empty title="Not calculated">{s.gpu.energy_wh === null ? "No replay data in this period." : "Enter an electricity price to estimate cost."}</Empty>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{s.cost.basis} This is not an electricity bill.</p>
          </Panel>
          <Panel title="Carbon estimate" action={<SourceTag source="estimate" />} hint="GPU energy in the period × your carbon factor.">
            {s.cost.gpu_co2_kg !== null ? (
              <p className="text-3xl font-semibold tracking-tight">{(s.cost.gpu_co2_kg * 1000).toFixed(2)} <span className="text-base font-medium text-muted-foreground">g CO₂</span></p>
            ) : (
              <Empty title="Not calculated">{s.gpu.energy_wh === null ? "No replay data in this period." : "Enter a carbon emission factor to estimate impact."}</Empty>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">GPU workload only. Not a measured emission and not a reduction.</p>
          </Panel>
          <Panel className="md:col-span-2" title="Energy comparison" action={<SourceTag source="illustrative" />} hint={`Fan energy with predictive tiers vs a constant ${prefs.baselineFanPct}% fan, over the telemetry in this period.`}>
            {s.scenario.available ? (
              <div className="well px-4 py-2">
                <Row label="Predictive tiers (applied duty × rated watts)">{fmt(s.scenario.predictive_fan_wh, 4, "Wh")}</Row>
                <Row label={`Constant ${s.scenario.baseline_fan_pct ?? prefs.baselineFanPct}% baseline`}>{fmt(s.scenario.baseline_fan_wh, 4, "Wh")}</Row>
                <Row label="Difference in this scenario">{fmt(s.scenario.difference_wh, 4, "Wh")}</Row>
              </div>
            ) : (
              <Empty title="No comparison shown">{s.scenario.reason}</Empty>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{s.scenario.basis} {s.measured_savings_note}</p>
          </Panel>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <TimeChart title="Power trend" question="How much power does the GPU report drawing over the job?" data={rows} xKey="elapsed_s" unit="W" source="measured" exportName="eco-dc-gpu-power"
          series={[{ key: "gpu_power_w", name: "GPU power draw", color: COLORS.cyan }]} emptyText="Start a replay to see GPU power." />
        <TimeChart title="Workload trend" question="How busy were the GPU core and memory controller?" data={rows} xKey="elapsed_s" unit="%" source="measured" exportName="eco-dc-workload" yDomain={[0, 100]}
          series={[{ key: "util_gpu_pct", name: "GPU utilization", color: COLORS.violet }, { key: "util_mem_pct", name: "GPU memory utilization", color: COLORS.mint }]} emptyText="Start a replay to see utilization." />
        <TimeChart title="Heater estimated power" question="How much heat was the test rig asked to produce, and how much did the firmware apply?" data={rows} xKey="elapsed_s" unit="W" source="estimate" exportName="eco-dc-heater-request"
          series={[{ key: "heater_target_w", name: "Requested from workload (estimate)", color: COLORS.amber }]}
          thresholds={[{ y: limits?.heater_max_safe_power_w ?? 5.76, label: `Cap at ${limits?.heater_max_pwm_pct ?? 60}% duty` }]}
          emptyText="Start a replay to see the workload-mapped heater request."
          action={<span className="text-[10px] text-muted-foreground">{telemRows.length ? `Applied (firmware): ${fmt(status?.device.telemetry?.heater_power_est_w, 2, "W")}` : "Applied value needs ESP32"}</span>} />
        {telemRows.length ? (
          <TimeChart title="Cooling output trend" question="What fan duty did the firmware apply over time?" data={telemRows} xKey="t" unit="% PWM" source="measured" exportName="eco-dc-fan-output" yDomain={[0, 100]}
            series={[{ key: "fan_pwm_applied_pct", name: "Fan PWM applied", color: COLORS.violet, step: true }]} />
        ) : (
          <TimeChart title="Cooling output trend" question="What fan duty does the predicted tier call for? (No ESP32 connected, so this is the request, not the applied output.)" data={tierPwm} xKey="elapsed_s" unit="% PWM" source="config" exportName="eco-dc-tier-request" yDomain={[0, 100]}
            series={[{ key: "tier_fan_pwm_pct", name: "Fan PWM the predicted tier asks for", color: COLORS.violet, step: true }]} emptyText="Start a replay to see the requested cooling tier." />
        )}
      </div>
    </div>
  );
}
