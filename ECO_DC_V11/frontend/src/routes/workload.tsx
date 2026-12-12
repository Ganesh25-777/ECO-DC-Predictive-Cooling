import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, FileSpreadsheet, UploadCloud, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ReplayControls } from "@/components/eco/ReplayControls";
import { Btn, Empty, Field, inputClass, Metric, Notice, PageHeader, Panel, Row } from "@/components/eco/ui";
import { api } from "@/lib/eco/api";
import { fmt, fmtBytes, fmtDuration } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import type { ValidationReport, WorkloadStatus } from "@/lib/eco/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/workload")({
  head: () => pageHead("Workload", "Upload a GPU telemetry CSV, map the seven model features, validate it and prepare the one-second replay."),
  component: Workload,
});

function Workload() {
  const { status, mode, canControl, run, busy, sample } = useLive();
  const workload = status?.workload ?? null;
  const uploaded = workload?.uploaded ?? null;
  const prepared = workload?.prepared ?? null;
  const [preview, setPreview] = useState<Record<string, string | null>[]>([]);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [interval, setIntervalS] = useState("1");
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const fileKey = uploaded ? `${uploaded.name}|${uploaded.uploaded_at}` : "";

  useEffect(() => {
    if (mode === "sample" && sample) {
      setPreview(sample.workload.uploaded?.preview ?? []);
      setReport(sample.validation);
      return;
    }
    setReport(null);
    if (mode !== "live" || !fileKey) {
      setPreview([]);
      return;
    }
    let cancelled = false;
    api<WorkloadStatus>("/api/workload?preview_rows=25")
      .then((w) => {
        if (!cancelled) setPreview(w.uploaded?.preview ?? []);
      })
      .catch(() => {
        if (!cancelled) setPreview([]);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sample, fileKey]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    const body = new FormData();
    body.append("file", file);
    const result = await run<WorkloadStatus>("upload", "/api/workload/upload", { method: "POST", body }, `${file.name} uploaded.`);
    if (!result) setProblem("The file was not accepted. See the message for the reason.");
  };

  const setColumn = (key: string, column: string) => {
    setReport(null);
    void run("mapping", "/api/workload/mapping", { method: "PUT", json: { mapping: { [key]: column || null } } });
  };

  const validate = async () => {
    const result = await run<ValidationReport>("validate", "/api/workload/validate", { method: "POST" });
    if (result) setReport(result);
  };

  const prepare = async () => {
    const seconds = Number(interval);
    await run("prepare", "/api/workload/prepare", { method: "POST", json: Number.isFinite(seconds) && seconds > 0 ? { fallback_interval_s: seconds } : {} }, "Replay prepared. All nine models are loaded.");
  };

  const unmapped = workload ? workload.features.filter((f) => !workload.mapping[f.key]) : [];
  const columns = preview[0] ? Object.keys(preview[0]) : (uploaded?.column_names ?? []);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Workload" lead="Load one GPU job as a CSV, check that all seven GPU features are mapped, then prepare and run the one-second replay." />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Upload a GPU telemetry CSV" hint="nvidia-smi or HWiNFO exports. The file stays on this PC.">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (canControl) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (canControl) void upload(e.dataTransfer.files[0]);
            }}
            className={cn("well flex flex-col items-center gap-3 border-2 border-dashed border-transparent px-6 py-10 text-center transition-colors", dragging && "border-primary")}
          >
            <UploadCloud className="size-8 text-primary" aria-hidden />
            <p className="text-sm font-semibold">Drag and drop a CSV here</p>
            <p className="text-xs text-muted-foreground">or choose a file. CSV text only; an Excel workbook is not accepted.</p>
            <input ref={input} type="file" accept=".csv,.xls,text/csv" className="sr-only" aria-label="Choose a CSV file" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
            <Btn variant="primary" disabled={!canControl || busy !== null} onClick={() => input.current?.click()}>
              {busy === "upload" ? "Uploading" : "Choose CSV file"}
            </Btn>
            {!canControl ? <p className="text-xs text-muted-foreground">{mode === "sample" ? "Upload is disabled in the recorded sample." : "Upload needs the local backend."}</p> : null}
          </div>
          {problem ? <div className="mt-3"><Notice tone="critical">{problem}</Notice></div> : null}
        </Panel>

        <Panel title="File information">
          {uploaded ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="well px-4 py-2">
                <Row label="File name"><span className="break-all">{uploaded.name}</span></Row>
                <Row label="File size">{fmtBytes(uploaded.size_bytes)}</Row>
                <Row label="Rows">{uploaded.rows.toLocaleString("en-US")}</Row>
                <Row label="Columns">{uploaded.columns}</Row>
              </div>
              <div className="well px-4 py-2">
                <Row label="Features mapped">{workload ? `${workload.features.length - unmapped.length} of 7` : "—"}</Row>
                <Row label="Replay prepared">{prepared ? (prepared.mapping_current ? "Yes" : "Yes, with an older mapping") : "Not yet"}</Row>
                <Row label="Time source">{prepared?.time_source ?? "—"}</Row>
                <Row label="Source interval">{prepared ? `${fmt(prepared.source_interval_s, 3)} s` : "—"}</Row>
              </div>
            </div>
          ) : (
            <Empty title="No dataset loaded" icon={<FileSpreadsheet />}>Upload a CSV to see its size, rows and columns.</Empty>
          )}
        </Panel>
      </div>

      {uploaded && workload ? (
        <>
          <Panel
            title="Column mapping"
            hint="The seven model inputs, in the order the models expect. Columns are matched automatically from the project's alias list; change any of them by hand."
            action={
              <>
                <Btn disabled={!canControl || busy !== null} onClick={() => void validate()}>Validate features</Btn>
                <Btn variant="primary" disabled={!canControl || busy !== null || unmapped.length > 0} onClick={() => void prepare()}>
                  {busy === "prepare" ? "Preparing" : "Prepare one-second replay"}
                </Btn>
              </>
            }
          >
            {unmapped.length ? (
              <div className="mb-4">
                <Notice tone="critical" title="Prediction is blocked">
                  Missing: {unmapped.map((f) => f.label).join(", ")}. Every feature must come from real GPU telemetry. Do not map CPU temperature, system RAM or the DS18B20 rig sensor in place of a missing GPU reading.
                </Notice>
              </div>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="pb-2 pr-4 font-medium">#</th>
                    <th className="pb-2 pr-4 font-medium">Model feature</th>
                    <th className="pb-2 pr-4 font-medium">CSV column</th>
                    <th className="pb-2 pr-4 font-medium">Mapping</th>
                    <th className="pb-2 pr-4 font-medium">Numeric rows</th>
                    <th className="pb-2 font-medium">Range</th>
                  </tr>
                </thead>
                <tbody>
                  {workload.features.map((feature, i) => {
                    const column = workload.mapping[feature.key] ?? "";
                    const check = report?.features.find((f) => f.key === feature.key);
                    return (
                      <tr key={feature.key} className="border-t border-border align-middle">
                        <td className="py-2.5 pr-4 text-muted-foreground">{i + 1}</td>
                        <td className="py-2.5 pr-4 font-medium">{feature.label} <span className="text-muted-foreground">({feature.unit})</span></td>
                        <td className="py-2.5 pr-4">
                          <select aria-label={`CSV column for ${feature.label}`} className={cn(inputClass, "h-9 min-w-52")} value={column} disabled={!canControl || busy !== null} onChange={(e) => setColumn(feature.key, e.target.value)}>
                            <option value="">Not mapped</option>
                            {uploaded.column_names.map((name) => <option key={name} value={name}>{name}</option>)}
                          </select>
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          {column ? (
                            <span className="inline-flex items-center gap-1.5 text-success"><CheckCircle2 className="size-3.5" /> {workload.auto_mapping[feature.key] === column ? "Automatic" : "Manual"}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-destructive"><XCircle className="size-3.5" /> Missing</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-xs tabular-nums text-muted-foreground">{check ? `${check.numeric_rows.toLocaleString("en-US")}${check.missing_rows ? ` (${check.missing_rows} empty)` : ""}` : "—"}</td>
                        <td className="py-2.5 text-xs tabular-nums text-muted-foreground">{check && check.min !== null && check.max !== null ? `${fmt(check.min, 1)} to ${fmt(check.max, 1)} ${feature.unit}` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <Field label="Fallback sample interval (seconds)" hint="Used only when the CSV has no usable time column.">
                <input className={inputClass} type="number" min={0.01} max={3600} step={0.1} value={interval} disabled={!canControl} onChange={(e) => setIntervalS(e.target.value)} />
              </Field>
              <div className="flex flex-col gap-2">
                {report ? (
                  report.ok ? (
                    <Notice tone="info" title="Validation passed">All seven model features are mapped to numeric GPU columns.</Notice>
                  ) : (
                    <Notice tone="critical" title="Validation failed">{report.problems.join(" ")}</Notice>
                  )
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">Press Validate features to check every mapped column for numeric values and gaps.</p>
                )}
                {report?.warnings.map((w) => <Notice key={w} tone="warning" title="Missing data">{w}</Notice>)}
              </div>
            </div>
          </Panel>

          <Panel title="Dataset preview" hint={`First ${preview.length || 0} rows as read from the file.`}>
            {preview.length ? (
              <div className="well max-h-80 overflow-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="sticky top-0 bg-well text-muted-foreground">
                    <tr>{columns.map((c) => <th key={c} className="whitespace-nowrap px-3 py-2 font-medium">{c}</th>)}</tr>
                  </thead>
                  <tbody>
                    {preview.map((r, i) => (
                      <tr key={i} className="border-t border-border">
                        {columns.map((c) => <td key={c} className="whitespace-nowrap px-3 py-1.5">{r[c] ?? "—"}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="Preview not available" />
            )}
          </Panel>
        </>
      ) : null}

      <Panel title="One-second replay" hint="The Python engine replays one prepared row per second and sends the matching command to the ESP32 when it is connected.">
        {prepared ? (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Metric label="Replay duration" value={fmtDuration(prepared.duration_s)} />
              <Metric label="Prepared one-second rows" value={prepared.rows.toLocaleString("en-US")} />
              <Metric label="Prediction stages available" value={`${prepared.available_stages.length} of 9`} sub={prepared.available_stages.length ? `Up to ${prepared.available_stages[prepared.available_stages.length - 1]} s` : "Job shorter than 10 s"} />
              <Metric label="GPU power range" value={`${fmt(prepared.power_min_w, 0)}–${fmt(prepared.power_max_w, 0)}`} unit="W" />
              <Metric label="Current replay position" value={fmt(status?.replay.row_index, 0)} unit="s" />
            </div>
            {prepared.filled_seconds || prepared.dropped_rows ? (
              <Notice tone="warning" title="Data gaps">
                {prepared.dropped_rows} unusable rows were removed and {prepared.filled_seconds} empty seconds were interpolated from neighbouring readings.
              </Notice>
            ) : null}
            {!prepared.mapping_current ? <Notice tone="warning">The column mapping changed after this replay was prepared. Prepare again to use the new mapping.</Notice> : null}
            <ReplayControls />
          </div>
        ) : (
          <Empty title="No replay prepared">Upload a CSV, map all seven features and press Prepare one-second replay.</Empty>
        )}
      </Panel>
    </div>
  );
}
