import { createFileRoute } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { COLORS, RangeTabs, TimeChart } from "@/components/eco/charts";
import { Empty, Metric, Notice, PageHeader, Panel, StatusPill } from "@/components/eco/ui";
import { fmt, fmtBytes, fmtTime, lastWindow } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import { useRange } from "@/lib/eco/settings";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/prediction")({
  head: () => pageHead("AI prediction", "Model intelligence: the active XGBoost stage, predicted GPU peak, staged takeover, inference history and model health."),
  component: Prediction,
});

const FEATURE_LABELS: Record<string, [string, string]> = {
  early_power_draw_W: ["GPU power draw", "W"],
  early_utilization_gpu_pct: ["GPU core utilization", "%"],
  early_utilization_memory_pct: ["GPU memory utilization", "%"],
  early_memory_used_MiB: ["GPU memory used", "MiB"],
  early_memory_free_MiB: ["GPU memory free", "MiB"],
  early_temperature_gpu: ["GPU temperature", "°C"],
  early_temperature_memory: ["GPU memory temperature", "°C"],
};

function Prediction() {
  const { status, replay, predictions } = useLive();
  const [range, setRange] = useRange();
  const pred = status?.prediction ?? null;
  const models = status?.models ?? null;
  const completed = status?.replay.row_index ?? 0;
  const windows = status?.limits.windows_s ?? [10, 30, 60, 120, 180, 240, 300, 360, 600];
  const reachable = status?.workload.prepared?.available_stages ?? null;
  const rows = lastWindow(replay, range, (r) => r.elapsed_s);
  const history = lastWindow(predictions, range, (p) => p.elapsed_s);
  const fresh = pred?.mode === "exclusive_rolling_window" && pred.predicted_peak_gpu_c !== null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="AI prediction" lead="Nine supplied XGBoost models predict the GPU's peak temperature. Exactly one model is in control at any moment." actions={<RangeTabs value={range} onChange={setRange} />} />

      <Notice tone="warning" title="Experimental use of the supplied models">
        {models?.note ?? "The models are supplied and unchanged. They were trained on early observation windows; using them on later rolling windows is experimental and not independently validated."} Treat the numbers as the models' output, not as verified accuracy.
      </Notice>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-5">
        <Metric label="Active XGBoost model" value={pred?.active_window_s ? `${pred.active_window_s} s` : "—"} tone="primary" sub={pred?.model ?? "No stage reached yet"} />
        <Metric label="Predicted GPU peak" value={fmt(pred?.predicted_peak_gpu_c, 2)} unit="°C" tone="primary" source="predicted" />
        <Metric label="Current GPU temperature" value={fmt(pred?.current_gpu_temp_c, 1)} unit="°C" tone="live" sub="From the workload CSV" />
        <Metric label="Prediction made at" value={fmt(pred?.prediction_elapsed_s, 0)} unit="s" sub={pred?.timestamp ? `Clock time ${fmtTime(pred.timestamp)}` : "Replay time"} />
        <Metric label="Prediction freshness" value={fresh && pred?.age_s != null ? `${pred.age_s}` : "—"} unit="s old" tone={pred?.mode === "prediction_stale_failsafe" ? "warning" : "neutral"} sub={pred?.mode === "prediction_stale_failsafe" ? "Stale: withheld from the ESP32" : `Valid up to ${pred?.fresh_limit_s ?? 20} s`} />
        <Metric label="Observation window" value={pred?.active_window_s ? `${pred.active_window_s}` : "—"} unit="s" sub="Latest rows the model sees" />
        <Metric label="Input window" value={fresh && pred?.input_start_s != null ? `${pred.input_start_s}–${pred.input_end_s}` : "—"} unit="s" />
        <Metric label="Input rows" value={fmt(pred?.input_rows, 0)} sub="One-second rows, averaged" />
        <Metric label="Inference time" value={fmt(pred?.inference_ms, 2)} unit="ms" source="measured" />
        <Metric label="Model loading" value={models ? (models.loaded ? "Loaded" : models.loading ? "Loading" : models.error ? "Failed" : "Not loaded") : "—"} tone={models?.error ? "critical" : models?.loaded ? "success" : "neutral"} sub={models ? `${models.windows.filter((w) => w.loaded).length} of 9 models` : undefined} />
      </section>

      <Panel title="Exclusive staged takeover" hint={`Each model takes over when the replay reaches its window length, and refreshes every ${status?.limits.prediction_interval_s ?? 10} seconds. Shorter models stop for good.`}
        action={pred?.next_due_s ? <StatusPill tone="primary">Next prediction at {pred.next_due_s} s</StatusPill> : undefined}>
        <ol className="grid grid-cols-3 gap-3 md:grid-cols-5 xl:grid-cols-9">
          {windows.map((w, i) => {
            const active = pred?.active_window_s === w;
            const next = windows[i + 1];
            const done = !active && completed >= w && pred?.active_window_s != null && pred.active_window_s > w;
            const unreachable = reachable !== null && !reachable.includes(w);
            return (
              <li key={w} className={cn("well flex flex-col gap-2 p-3", active && "ring-1 ring-primary/60", unreachable && "opacity-45")}>
                <span className={cn("grid size-8 place-items-center rounded-full text-xs font-bold", active ? "lit" : "tactile text-muted-foreground")}>
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                <span className={cn("text-[10px] font-semibold uppercase tracking-wider", active ? "text-primary" : "text-muted-foreground")}>{active ? "In control" : done ? "Stopped" : unreachable ? "Not reached" : "Waiting"}</span>
                <p className="text-lg font-semibold tracking-tight">{w} s</p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">{unreachable ? "Job is shorter than this window" : next ? `Owns ${w}–${next - 1} s` : `Owns ${w} s onward`}</p>
              </li>
            );
          })}
        </ol>
      </Panel>

      <TimeChart title="Current temperature vs predicted peak" question="How far ahead of the GPU's real temperature is the predicted peak?" data={rows} xKey="elapsed_s" unit="°C" height={320} brush exportName="eco-dc-current-vs-predicted"
        series={[{ key: "current_gpu_temp_c", name: "Current GPU temperature", color: COLORS.cyan }, { key: "predicted_peak_gpu_c", name: "Predicted GPU peak", color: COLORS.violet, step: true }]}
        thresholds={(status?.limits.tiers ?? []).filter((t) => t.from_c !== null && t.from_c >= 45).map((t) => ({ y: t.from_c as number, label: `${t.tier} tier` }))}
        emptyTitle="No replay data" emptyText="Predictions appear after the first 10 seconds of a replay." />

      <div className="grid gap-6 xl:grid-cols-2">
        <TimeChart title="Prediction history" question="How does each new prediction compare with the temperature at the moment it was made?" data={history} xKey="elapsed_s" unit="°C" source="predicted" exportName="eco-dc-prediction-history"
          series={[{ key: "predicted_peak_gpu_c", name: "Predicted peak", color: COLORS.violet }, { key: "current_gpu_temp_c", name: "GPU temperature at prediction", color: COLORS.cyan, dashed: true }]} emptyText="No predictions yet." />
        <TimeChart title="Model-stage timeline" question="Which model window was in control at each second?" data={rows} xKey="elapsed_s" unit="s window" exportName="eco-dc-model-stages"
          series={[{ key: "prediction_window_s", name: "Active model window", color: COLORS.mint, step: true }]} emptyText="No replay data." />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Feature summary" hint="The seven averages passed to the active model for its latest prediction, in model order.">
          {pred?.feature_summary ? (
            <div className="well overflow-hidden">
              <table className="w-full text-left text-sm">
                <tbody>
                  {(models?.feature_order ?? Object.keys(pred.feature_summary)).map((key, i) => (
                    <tr key={key} className="border-b border-border last:border-b-0">
                      <td className="px-4 py-2 text-xs text-muted-foreground">{i + 1}</td>
                      <td className="px-2 py-2">{FEATURE_LABELS[key]?.[0] ?? key}</td>
                      <td className="px-4 py-2 text-right font-semibold tabular-nums">{fmt(pred.feature_summary?.[key], 2)} <span className="font-normal text-muted-foreground">{FEATURE_LABELS[key]?.[1]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No prediction input yet">The summary appears with the first valid prediction.</Empty>
          )}
        </Panel>

        <Panel title="Model inference history" hint="Most recent first. One row per prediction, from the single model in control.">
          {predictions.length ? (
            <div className="well max-h-72 overflow-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="sticky top-0 bg-well text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">At</th>
                    <th className="px-3 py-2 font-medium">Model</th>
                    <th className="px-3 py-2 font-medium">Input rows</th>
                    <th className="px-3 py-2 text-right font-medium">Predicted peak</th>
                    <th className="px-3 py-2 text-right font-medium">Inference</th>
                  </tr>
                </thead>
                <tbody>
                  {predictions.slice(-60).reverse().map((p) => (
                    <tr key={p.id} className="border-t border-border">
                      <td className="px-3 py-1.5">{p.elapsed_s} s</td>
                      <td className="px-3 py-1.5">{p.model_window_s} s</td>
                      <td className="px-3 py-1.5">{p.window_start_s}–{p.window_end_s} s</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{p.predicted_peak_gpu_c.toFixed(2)} °C</td>
                      <td className="px-3 py-1.5 text-right">{p.inference_ms.toFixed(2)} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No inferences yet" />
          )}
        </Panel>
      </div>

      <Panel title="Model health" hint="The nine supplied model files. They are loaded as-is and never retrained or modified.">
        {models ? (
          <>
            {models.error ? <div className="mb-3"><Notice tone="critical" title="Model loading failed">{models.error}</Notice></div> : null}
            <div className="well overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Window</th>
                    <th className="px-4 py-2 font-medium">File</th>
                    <th className="px-4 py-2 font-medium">Size</th>
                    <th className="px-4 py-2 font-medium">File present</th>
                    <th className="px-4 py-2 font-medium">Loaded</th>
                    <th className="px-4 py-2 font-medium">Reachable in this job</th>
                  </tr>
                </thead>
                <tbody>
                  {models.windows.map((w) => (
                    <tr key={w.window_s} className="border-t border-border">
                      <td className="px-4 py-2 font-semibold">{w.window_s} s</td>
                      <td className="px-4 py-2 text-muted-foreground">{w.file}</td>
                      <td className="px-4 py-2 tabular-nums">{fmtBytes(w.size_bytes)}</td>
                      <td className={cn("px-4 py-2", w.file_present ? "text-success" : "text-destructive")}>{w.file_present ? "Yes" : "Missing"}</td>
                      <td className={cn("px-4 py-2", w.loaded ? "text-success" : "text-muted-foreground")}>{w.loaded ? "Yes" : "No"}</td>
                      <td className="px-4 py-2 text-muted-foreground">{w.reachable_in_job === null ? "—" : w.reachable_in_job ? "Yes" : "No, job too short"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <Empty title="Model status unavailable">The backend is not reachable.</Empty>
        )}
      </Panel>
    </div>
  );
}
