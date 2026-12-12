// Plays back the recorded sample session in the browser. Used only when the
// Python backend is unreachable and the viewer chose (or the hosted preview
// defaults to) the labelled sample. It contains NO hardware telemetry: the
// recording was made with the ESP32 disconnected, and that is what it shows.
import type {
  DeviceStatus,
  EventRecord,
  PredictionRecord,
  PredictionStatus,
  ReplayRow,
  SampleSession,
  Status,
} from "./types";

export const SAMPLE_START_INDEX = 315;

const OFFLINE_DEVICE: DeviceStatus = {
  phase: "offline",
  connected: false,
  ready: false,
  sequence_synced: false,
  port: null,
  baud: 115200,
  protocol: 7,
  error: null,
  connection_age_s: null,
  last_rx_age_s: null,
  telemetry_age_s: null,
  telemetry_fresh: false,
  stale_after_s: 5,
  armed_requested: false,
  can_arm: false,
  arm_blockers: ["The ESP32 is not connected."],
  can_clear_fault: false,
  last_command: null,
  last_command_seq: null,
  last_ack_seq: null,
  ack_state: "none",
  telemetry: null,
};

export function sampleEvents(session: SampleSession, index: number, startedAt: number): EventRecord[] {
  const events: EventRecord[] = [];
  let id = 1;
  const at = (s: number) => new Date(startedAt + s * 1000).toISOString();
  const add = (s: number, category: string, severity: EventRecord["severity"], description: string, source: string) =>
    events.push({ id: id++, timestamp: at(s), category, severity, description, source, status: "logged" });
  add(0, "system", "info", "Recorded sample session loaded. No backend or ESP32 is connected.", "sample player");
  add(0, "dataset", "info", `Sample workload ${session.workload.uploaded?.name ?? ""}: ${session.replay.length} one-second rows.`, "data pipeline");
  let window: number | null = null;
  let tier: string | null = null;
  for (const p of session.predictions) {
    if (p.elapsed_s > index) break;
    if (p.model_window_s !== window) {
      add(p.elapsed_s, "prediction", "info", `${p.model_window_s}s model took over at ${p.elapsed_s} s${window ? `; ${window}s model stopped.` : "."}`, "scheduler");
      window = p.model_window_s;
    }
    add(p.elapsed_s, "prediction", "info", `${p.model_window_s}s model predicted a ${p.predicted_peak_gpu_c.toFixed(2)} °C GPU peak at ${p.elapsed_s} s (rows ${p.window_start_s}-${p.window_end_s}).`, "predictor");
    const row = session.replay[p.elapsed_s - 1];
    if (row && row.expected_tier && row.expected_tier !== tier) {
      tier = row.expected_tier;
      add(p.elapsed_s, "cooling", tier === "Critical" ? "warning" : "info", `Predicted peak ${p.predicted_peak_gpu_c.toFixed(1)} °C maps to the ${tier} cooling tier (prototype configuration).`, "cooling policy");
    }
  }
  return events;
}

export function sampleStatus(session: SampleSession, index: number, running: boolean, epoch: number): Status {
  const rows = session.replay;
  const total = rows.length;
  const row: ReplayRow | null = index > 0 ? (rows[index - 1] ?? null) : null;
  let record: PredictionRecord | null = null;
  for (const p of session.predictions) {
    if (p.elapsed_s <= index) record = p;
    else break;
  }
  const usable = row && row.prediction_mode === "exclusive_rolling_window" ? row.predicted_peak_gpu_c : null;
  const tier = session.limits.tiers.find((t) => t.tier === row?.expected_tier);
  let nextDue: number | null = null;
  for (const p of session.predictions) {
    if (p.elapsed_s > index) {
      nextDue = p.elapsed_s;
      break;
    }
  }
  const prediction: PredictionStatus = {
    active_window_s: row?.prediction_window_s ?? null,
    model: row?.prediction_window_s ? `${row.prediction_window_s}s XGBoost` : null,
    predicted_peak_gpu_c: usable,
    current_gpu_temp_c: row?.current_gpu_temp_c ?? null,
    prediction_elapsed_s: usable !== null && record ? record.elapsed_s : null,
    input_start_s: row?.prediction_input_start_s ?? null,
    input_end_s: row?.prediction_input_end_s ?? null,
    input_rows: usable !== null && record ? record.input_rows : null,
    inference_ms: record?.inference_ms ?? null,
    timestamp: null,
    feature_summary: usable !== null && record ? record.feature_summary : null,
    age_s: row?.prediction_age_s ?? null,
    fresh_limit_s: 2 * session.limits.prediction_interval_s,
    mode: row?.prediction_mode ?? "waiting_for_first_model",
    expected: usable !== null && tier ? { tier: tier.tier, fan_pwm_pct: tier.fan_pwm_pct } : null,
    next_due_s: nextDue,
    count: session.predictions.filter((p) => p.elapsed_s <= index).length,
  };
  const done = index >= total;
  let system: Status["system"];
  if (running && usable !== null)
    system = { key: "predicting", label: "Predicting thermal conditions", detail: `${prediction.active_window_s}s model is active.` };
  else if (running)
    system = { key: "processing", label: "Processing telemetry", detail: "Replaying one-second rows; waiting for the first model stage." };
  else if (done)
    system = { key: "waiting", label: "Replay complete", detail: "Reset the replay to run it again." };
  else system = { key: "waiting", label: "Waiting for workload", detail: "Replay is prepared and paused." };
  return {
    app: "eco-dc",
    version: session.version,
    epoch,
    server_time: new Date().toISOString(),
    system,
    device: OFFLINE_DEVICE,
    replay: { running, row_index: index, total_rows: total, done, progress: total ? index / total : 0, prepared: true },
    prediction,
    latest_row: row,
    workload: session.workload,
    models: session.models,
    last_error: null,
    limits: session.limits,
  };
}
