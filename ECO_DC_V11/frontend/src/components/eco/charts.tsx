import { Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  Brush,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { downloadText, RANGES, thin, toCsv, type RangeKey } from "@/lib/eco/format";
import { useSettings } from "@/lib/eco/settings";
import { Btn, Empty, Panel, Segmented, SourceTag, type Source } from "./ui";

export interface Series {
  key: string;
  name: string;
  color: string;
  step?: boolean;
  dashed?: boolean;
  axis?: "left" | "right";
}

export interface Threshold {
  y: number;
  label: string;
  color?: string;
}

export const COLORS = {
  violet: "var(--chart-1)",
  cyan: "var(--chart-2)",
  mint: "var(--chart-3)",
  amber: "var(--chart-4)",
  red: "var(--chart-5)",
};

const AXIS = { stroke: "var(--muted-foreground)", fontSize: 11, tickLine: false, axisLine: false } as const;

function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

function TipBox({ active, payload, label, xUnit, unit, rightUnit }: {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string; dataKey?: string | number; yAxisId?: string | number }[];
  label?: number | string;
  xUnit: string;
  unit: string;
  rightUnit?: string | undefined;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="surface rounded-xl px-3 py-2 text-xs">
      <p className="mb-1 font-semibold text-foreground">{label} {xUnit}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center justify-between gap-4 text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="font-semibold text-foreground">
            {typeof p.value === "number" ? p.value.toFixed(2) : (p.value ?? "—")} {p.yAxisId === "right" ? rightUnit : unit}
          </span>
        </p>
      ))}
    </div>
  );
}

export function RangeTabs({ value, onChange }: { value: RangeKey; onChange: (v: RangeKey) => void }) {
  return <Segmented label="Time range" value={value} onChange={onChange} options={RANGES.map((r) => ({ value: r.key, label: r.label }))} />;
}

export function TimeChart<T extends object>({
  title,
  question,
  data,
  xKey,
  xUnit = "s",
  series,
  unit,
  rightUnit,
  thresholds = [],
  band,
  height = 260,
  brush,
  exportName,
  source,
  emptyTitle = "No data yet",
  emptyText,
  yDomain,
  action,
}: {
  title: string;
  /** The engineering question this chart answers. */
  question: string;
  data: T[];
  xKey: string;
  xUnit?: string;
  series: Series[];
  unit: string;
  rightUnit?: string;
  thresholds?: Threshold[];
  band?: { y1: number; y2: number; label: string };
  height?: number;
  brush?: boolean;
  exportName?: string;
  source?: Source;
  emptyTitle?: string;
  emptyText?: string;
  yDomain?: [number | "auto", number | "auto"];
  action?: ReactNode;
}) {
  const mounted = useMounted();
  const { prefs } = useSettings();
  const points = thin(data, 600);
  const hasRight = series.some((s) => s.axis === "right");
  return (
    <Panel
      title={title}
      hint={question}
      action={
        <>
          {source ? <SourceTag source={source} /> : null}
          {action}
          {exportName ? (
            <Btn size="sm" disabled={!data.length} onClick={() => downloadText(`${exportName}.csv`, toCsv(data, [xKey, ...series.map((s) => s.key)]))} aria-label={`Export ${title} data as CSV`}>
              <Download /> CSV
            </Btn>
          ) : null}
        </>
      }
    >
      {!data.length ? (
        <Empty title={emptyTitle}>{emptyText}</Empty>
      ) : !mounted ? (
        <div style={{ height }} />
      ) : (
        <div style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: hasRight ? 0 : 12, bottom: 0, left: -8 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey={xKey} type="number" domain={["dataMin", "dataMax"]} {...AXIS} tickFormatter={(v: number) => `${Math.round(v)}${xUnit}`} minTickGap={40} />
              <YAxis yAxisId="left" {...AXIS} width={52} domain={yDomain ?? ["auto", "auto"]} tickFormatter={(v: number) => `${Math.round(v * 10) / 10}`} label={{ value: unit, position: "insideTopLeft", offset: 12, fontSize: 10, fill: "var(--muted-foreground)" }} />
              {hasRight ? <YAxis yAxisId="right" orientation="right" {...AXIS} width={52} label={{ value: rightUnit ?? "", position: "insideTopRight", offset: 12, fontSize: 10, fill: "var(--muted-foreground)" }} /> : null}
              <Tooltip content={<TipBox xUnit={xUnit} unit={unit} rightUnit={rightUnit} />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} isAnimationActive={false} />
              <Legend iconType="plainline" wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
              {prefs.showThresholds && band ? <ReferenceArea yAxisId="left" y1={band.y1} y2={band.y2} fill="var(--warning)" fillOpacity={0.07} label={{ value: band.label, fontSize: 10, fill: "var(--warning)", position: "insideTopRight" }} /> : null}
              {prefs.showThresholds
                ? thresholds.map((t) => (
                    <ReferenceLine key={t.label} yAxisId="left" y={t.y} stroke={t.color ?? "var(--warning)"} strokeDasharray="4 4" strokeOpacity={0.7} label={{ value: t.label, fontSize: 10, fill: t.color ?? "var(--warning)", position: "insideBottomRight" }} />
                  ))
                : null}
              {series.map((s) => (
                <Line key={s.key} yAxisId={s.axis ?? "left"} type={s.step ? "stepAfter" : prefs.smoothLines ? "monotone" : "linear"} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={1.75} {...(s.dashed ? { strokeDasharray: "5 4" } : {})} dot={false} activeDot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
              ))}
              {brush && points.length > 20 ? <Brush dataKey={xKey} height={18} travellerWidth={8} stroke="var(--primary)" fill="var(--well)" tickFormatter={() => ""} /> : null}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}

export function ScatterCard<T extends object>({
  title,
  question,
  data,
  xKey,
  yKey,
  xLabel,
  yLabel,
  color = COLORS.cyan,
  exportName,
  source,
}: {
  title: string;
  question: string;
  data: T[];
  xKey: string;
  yKey: string;
  xLabel: string;
  yLabel: string;
  color?: string;
  exportName?: string;
  source?: Source;
}) {
  const mounted = useMounted();
  const points = thin(data, 500);
  return (
    <Panel
      title={title}
      hint={question}
      action={
        <>
          {source ? <SourceTag source={source} /> : null}
          {exportName ? (
            <Btn size="sm" disabled={!data.length} onClick={() => downloadText(`${exportName}.csv`, toCsv(data, [xKey, yKey]))} aria-label={`Export ${title} data as CSV`}>
              <Download /> CSV
            </Btn>
          ) : null}
        </>
      }
    >
      {!data.length ? (
        <Empty title="No data yet">Start a replay to plot this relationship.</Empty>
      ) : !mounted ? (
        <div className="h-64" />
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: -4 }}>
              <CartesianGrid stroke="var(--border)" />
              <XAxis dataKey={xKey} type="number" name={xLabel} {...AXIS} domain={["auto", "auto"]} label={{ value: xLabel, position: "insideBottom", offset: -8, fontSize: 10, fill: "var(--muted-foreground)" }} />
              <YAxis dataKey={yKey} type="number" name={yLabel} {...AXIS} width={52} domain={["auto", "auto"]} label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 18, fontSize: 10, fill: "var(--muted-foreground)" }} />
              <ZAxis range={[14, 14]} />
              <Tooltip cursor={{ strokeDasharray: "3 3" }} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 12, fontSize: 12, color: "var(--foreground)" }} itemStyle={{ color: "var(--foreground)" }} formatter={(v: number | string) => (typeof v === "number" ? v.toFixed(1) : v)} />
              <Scatter data={points} fill={color} fillOpacity={0.55} isAnimationActive={false} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}
