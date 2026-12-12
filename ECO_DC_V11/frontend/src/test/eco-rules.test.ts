import { describe, expect, it } from "vitest";
import { fmt, lastWindow, summarizeEnergy, thin, toCsv } from "@/lib/eco/format";
import { sampleStatus } from "@/lib/eco/sample";
import type { ReplayRow, SampleSession, TelemetrySample } from "@/lib/eco/types";

const row = (elapsed: number, power: number): ReplayRow => ({
  id: elapsed, elapsed_s: elapsed, gpu_power_w: power, util_gpu_pct: 50, util_mem_pct: 20, mem_used_mib: 1000, mem_free_mib: 15000,
  current_gpu_temp_c: 60, gpu_mem_temp_c: 66, heater_pwm_pct: 30, heater_target_w: 2.88, predicted_peak_gpu_c: elapsed >= 10 ? 72 : null,
  prediction_window_s: elapsed >= 10 ? 10 : null, prediction_input_start_s: null, prediction_input_end_s: null,
  prediction_mode: elapsed >= 10 ? "exclusive_rolling_window" : "waiting_for_first_model", prediction_age_s: null, prediction_updated: false,
  expected_tier: elapsed >= 10 ? "Critical" : null,
});

const sample = (t: number): TelemetrySample => ({
  id: t + 1, t, replay_s: t, timestamp: "", sensor_temp_c: 30, fan_pwm_applied_pct: 30, heater_pwm_applied_pct: 20,
  heater_pwm_requested_pct: 20, heater_power_est_w: 3.6, fan_rpm: 1500, tier: "Low", safety_state: "NORMAL", armed: true,
});

const base = { price_per_kwh: null, carbon_kg_per_kwh: null, fan_rated_w: null, baseline_fan_pct: 100, from_s: null };

describe("readings are never faked", () => {
  it("shows a dash for a missing value instead of zero", () => {
    expect(fmt(null, 1, "°C")).toBe("—");
    expect(fmt(undefined)).toBe("—");
    expect(fmt(Number.NaN)).toBe("—");
    expect(fmt(0, 1, "°C")).toBe("0.0°C");
  });
});

describe("energy analytics", () => {
  const replay = Array.from({ length: 10 }, (_, i) => row(i + 1, 360));

  it("integrates GPU power from the CSV into watt-hours", () => {
    const s = summarizeEnergy(replay, [], base);
    expect(s.gpu.energy_wh).toBeCloseTo(1.0, 6); // 360 W for 10 s
    expect(s.gpu.peak_power_w).toBe(360);
  });

  it("gives no cost, carbon, heater or comparison figure without their inputs", () => {
    const s = summarizeEnergy(replay, [], base);
    expect(s.cost.gpu_cost).toBeNull();
    expect(s.cost.gpu_co2_kg).toBeNull();
    expect(s.hardware.heater_energy_wh).toBeNull();
    expect(s.scenario.available).toBe(false);
    expect(s.measured_savings_available).toBe(false);
  });

  it("applies the user's price and carbon factor to the GPU estimate", () => {
    const s = summarizeEnergy(replay, [], { ...base, price_per_kwh: 0.2, carbon_kg_per_kwh: 0.4 });
    expect(s.cost.gpu_cost).toBeCloseTo(0.0002, 9);
    expect(s.cost.gpu_co2_kg).toBeCloseTo(0.0004, 9);
  });

  it("builds the illustrative fan comparison only from applied duty and rated watts", () => {
    const telemetry = Array.from({ length: 11 }, (_, i) => sample(i));
    const s = summarizeEnergy(replay, telemetry, { ...base, fan_rated_w: 6 });
    expect(s.hardware.heater_energy_wh).toBeCloseTo(0.01, 6); // 3.6 W for 10 s
    expect(s.scenario.available).toBe(true);
    expect(s.scenario.baseline_fan_wh).toBeCloseTo((6 * 10) / 3600, 9);
    expect(s.scenario.predictive_fan_wh).toBeCloseTo((6 * 0.3 * 10) / 3600, 9);
  });
});

describe("chart helpers", () => {
  it("keeps only the chosen time range", () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ t: i + 1 }));
    expect(lastWindow(rows, "1m", (r) => r.t)).toHaveLength(60);
    expect(lastWindow(rows, "all", (r) => r.t)).toHaveLength(400);
  });

  it("thins long series but keeps the newest point", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => i);
    const out = thin(rows, 600);
    expect(out.length).toBeLessThanOrEqual(601);
    expect(out[out.length - 1]).toBe(4999);
  });

  it("exports CSV with quoting and empty cells for missing values", () => {
    expect(toCsv([{ a: 1, b: null, c: 'x,"y"' }])).toBe('a,b,c\n1,,"x,""y"""\n');
  });
});

describe("sample session", () => {
  const session = {
    version: "test",
    replay: Array.from({ length: 20 }, (_, i) => row(i + 1, 100)),
    predictions: [{ id: 1, elapsed_s: 10, model_window_s: 10, window_start_s: 1, window_end_s: 10, input_rows: 10, predicted_peak_gpu_c: 72, current_gpu_temp_c: 60, inference_ms: 0.2, feature_summary: {} }],
    limits: { tiers: [{ tier: "Critical", from_c: 71, to_c: null, fan_pwm_pct: 100 }], prediction_interval_s: 10 },
    workload: {}, models: {},
  } as unknown as SampleSession;

  it("never reports hardware telemetry", () => {
    const status = sampleStatus(session, 15, true, 1);
    expect(status.device.connected).toBe(false);
    expect(status.device.telemetry).toBeNull();
    expect(status.device.can_arm).toBe(false);
  });

  it("shows no prediction before the first model stage", () => {
    expect(sampleStatus(session, 5, true, 1).prediction.predicted_peak_gpu_c).toBeNull();
    const later = sampleStatus(session, 15, true, 1);
    expect(later.prediction.predicted_peak_gpu_c).toBe(72);
    expect(later.prediction.expected).toEqual({ tier: "Critical", fan_pwm_pct: 100 });
  });
});
