import type { AnalyticsSummary, ReplayRow, TelemetrySample } from "./types";

export const DASH = "—";

/** Format a reading. Missing values render as a dash, never as zero. */
export function fmt(value: number | null | undefined, digits = 1, unit = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  const text = value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return unit ? `${text}${unit === "%" || unit === "°C" ? "" : " "}${unit}` : text;
}

export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return DASH;
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return DASH;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? DASH : d.toLocaleTimeString([], { hour12: false });
}

/** Keep at most `max` evenly spaced points so charts stay fast. */
export function thin<T>(rows: T[], max = 600): T[] {
  if (rows.length <= max) return rows;
  const step = rows.length / max;
  const out: T[] = [];
  for (let i = 0; i < max; i++) {
    const item = rows[Math.floor(i * step)];
    if (item !== undefined) out.push(item);
  }
  const last = rows[rows.length - 1];
  if (last !== undefined && out[out.length - 1] !== last) out.push(last);
  return out;
}

export type RangeKey = "1m" | "5m" | "15m" | "all";
export const RANGES: { key: RangeKey; label: string; seconds: number | null }[] = [
  { key: "1m", label: "1 min", seconds: 60 },
  { key: "5m", label: "5 min", seconds: 300 },
  { key: "15m", label: "15 min", seconds: 900 },
  { key: "all", label: "Entire replay", seconds: null },
];

export function lastWindow<T>(rows: T[], range: RangeKey, time: (row: T) => number): T[] {
  const seconds = RANGES.find((r) => r.key === range)?.seconds ?? null;
  const last = rows[rows.length - 1];
  if (seconds === null || last === undefined) return rows;
  const from = time(last) - seconds;
  return rows.filter((row) => time(row) > from);
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: object[], columns?: string[]): string {
  const first = rows[0];
  const keys = columns ?? (first ? Object.keys(first) : []);
  const lines = [keys.join(",")];
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    lines.push(keys.map((key) => csvCell(record[key])).join(","));
  }
  return lines.join("\n") + "\n";
}

export function downloadText(filename: string, text: string, mime = "text/csv"): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface AnalyticsParams {
  price_per_kwh: number | null;
  carbon_kg_per_kwh: number | null;
  fan_rated_w: number | null;
  baseline_fan_pct: number;
  from_s: number | null;
}

/**
 * Mirror of backend/analytics.py, used only for the recorded sample session
 * (the live app asks the Python backend). Keep the two in step.
 */
export function summarizeEnergy(
  replay: ReplayRow[],
  telemetry: TelemetrySample[],
  p: AnalyticsParams,
): AnalyticsSummary {
  const rows = p.from_s === null ? replay : replay.filter((r) => r.elapsed_s >= (p.from_s ?? 0));
  const powers = rows.map((r) => r.gpu_power_w).filter((v) => Number.isFinite(v));
  const gpuWh = powers.reduce((a, b) => a + b, 0) / 3600;
  let heaterWh = 0;
  let dutySeconds = 0;
  let hwSeconds = 0;
  let prev: TelemetrySample | undefined;
  for (const sample of telemetry) {
    if (prev) {
      const dt = sample.t - prev.t;
      if (dt > 0 && dt <= 5) {
        hwSeconds += dt;
        if (prev.heater_power_est_w !== null) heaterWh += (prev.heater_power_est_w * dt) / 3600;
        if (prev.fan_pwm_applied_pct !== null) dutySeconds += (prev.fan_pwm_applied_pct / 100) * dt;
      }
    }
    prev = sample;
  }
  const hasHw = hwSeconds > 0;
  const has = powers.length > 0;
  const rated = p.fan_rated_w && p.fan_rated_w > 0 ? p.fan_rated_w : null;
  const scenario: AnalyticsSummary["scenario"] = {
    available: false,
    reason: null,
    basis:
      "Illustrative only: assumes fan electrical power scales linearly with PWM duty from the rated watts you entered. Not a measurement and not a verified saving.",
  };
  if (rated === null) scenario.reason = "Enter the fan's rated power to see an illustrative comparison.";
  else if (!hasHw)
    scenario.reason =
      "No ESP32 fan telemetry in this period, so there is no applied fan duty to compare.";
  else {
    scenario.available = true;
    scenario.predictive_fan_wh = (rated * dutySeconds) / 3600;
    scenario.baseline_fan_wh = (rated * (p.baseline_fan_pct / 100) * hwSeconds) / 3600;
    scenario.difference_wh = scenario.baseline_fan_wh - scenario.predictive_fan_wh;
    scenario.baseline_fan_pct = p.baseline_fan_pct;
  }
  return {
    gpu: {
      seconds: powers.length,
      energy_wh: has ? gpuWh : null,
      avg_power_w: has ? powers.reduce((a, b) => a + b, 0) / powers.length : null,
      peak_power_w: has ? Math.max(...powers) : null,
      basis:
        "Sum of GPU-reported power in the replayed CSV rows (1 s each). GPU only, not facility power.",
    },
    hardware: {
      seconds: hwSeconds,
      heater_energy_wh: hasHw ? heaterWh : null,
      fan_avg_duty_pct: hasHw ? (dutySeconds / hwSeconds) * 100 : null,
      basis:
        "Firmware heater estimate (12 V, 15 ohm, applied PWM duty) integrated over received telemetry. Test-rig heater only.",
    },
    cost: {
      gpu_cost: has && p.price_per_kwh !== null ? (gpuWh / 1000) * p.price_per_kwh : null,
      gpu_co2_kg: has && p.carbon_kg_per_kwh !== null ? (gpuWh / 1000) * p.carbon_kg_per_kwh : null,
      basis:
        "GPU energy estimate multiplied by your electricity price and carbon factor (assumptions).",
    },
    scenario,
    measured_savings_available: false,
    measured_savings_note:
      "Measured kWh savings need a power meter and a recorded baseline run. Neither exists in this prototype, so no saving is claimed.",
  };
}
