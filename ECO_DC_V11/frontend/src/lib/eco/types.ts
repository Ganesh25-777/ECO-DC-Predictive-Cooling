// Shapes returned by the ECO-DC local Python backend (see local-package/backend).

export type SystemKey =
  | "offline"
  | "waiting"
  | "processing"
  | "predicting"
  | "cooling"
  | "warning"
  | "lockout";

export interface Telemetry {
  sensor_ok?: boolean;
  sensor_degraded?: boolean;
  sensor_temp_c?: number | null;
  sensor_sample_age_ms?: number | null;
  fan_rpm?: number | null;
  fan_ok?: boolean;
  fan_demand_active?: boolean;
  fan_pwm_applied_pct?: number | null;
  heater_pwm_requested_pct?: number | null;
  heater_pwm_applied_pct?: number | null;
  heater_power_est_w?: number | null;
  pwm_init_ok?: boolean;
  tier?: string;
  armed?: boolean;
  requires_rearm?: boolean;
  safety_state?: string;
  reason?: string;
  last_command_error?: string;
  ack_seq?: number | null;
  last_seq?: number | null;
  serial_latency_ms?: number | null;
  host_command_age_ms?: number | null;
  prediction_valid?: boolean;
  predicted_peak_gpu_c?: number | null;
  thermal_control_started?: boolean;
}

export type DevicePhase =
  | "offline"
  | "waiting_hello"
  | "synchronizing"
  | "online"
  | "stale"
  | "error";

export interface DeviceStatus {
  phase: DevicePhase;
  connected: boolean;
  ready: boolean;
  sequence_synced: boolean;
  port: string | null;
  baud: number;
  protocol: number;
  error: string | null;
  connection_age_s: number | null;
  last_rx_age_s: number | null;
  telemetry_age_s: number | null;
  telemetry_fresh: boolean;
  stale_after_s: number;
  armed_requested: boolean;
  can_arm: boolean;
  arm_blockers: string[];
  can_clear_fault: boolean;
  last_command: Record<string, unknown> | null;
  last_command_seq: number | null;
  last_ack_seq: number | null;
  ack_state: "none" | "pending" | "acknowledged";
  telemetry: Telemetry | null;
}

export interface TierInfo {
  tier: string;
  from_c: number | null;
  to_c: number | null;
  fan_pwm_pct: number;
}

export interface Limits {
  tiers: TierInfo[];
  heater_max_pwm_pct: number;
  heater_max_power_w: number;
  heater_max_safe_power_w: number;
  heater_supply_v: number;
  heater_resistance_ohm: number;
  rig_software_cutoff_c: number;
  serial_stale_s: number;
  prediction_interval_s: number;
  windows_s: number[];
}

export interface PredictionStatus {
  active_window_s: number | null;
  model: string | null;
  predicted_peak_gpu_c: number | null;
  current_gpu_temp_c: number | null;
  prediction_elapsed_s: number | null;
  input_start_s: number | null;
  input_end_s: number | null;
  input_rows: number | null;
  inference_ms: number | null;
  timestamp: string | null;
  feature_summary: Record<string, number> | null;
  age_s: number | null;
  fresh_limit_s: number;
  mode: string;
  expected: { tier: string; fan_pwm_pct: number } | null;
  next_due_s: number | null;
  count: number;
}

export interface ReplayRow {
  id: number;
  elapsed_s: number;
  gpu_power_w: number;
  util_gpu_pct: number;
  util_mem_pct: number;
  mem_used_mib: number;
  mem_free_mib: number;
  current_gpu_temp_c: number;
  gpu_mem_temp_c: number;
  heater_pwm_pct: number;
  heater_target_w: number;
  predicted_peak_gpu_c: number | null;
  prediction_window_s: number | null;
  prediction_input_start_s: number | null;
  prediction_input_end_s: number | null;
  prediction_mode: string;
  prediction_age_s: number | null;
  prediction_updated: boolean;
  expected_tier: string | null;
  command_sent?: boolean;
  heater_pwm_sent_pct?: number;
}

export interface TelemetrySample {
  id: number;
  t: number;
  replay_s: number | null;
  timestamp: string;
  sensor_temp_c: number | null;
  fan_pwm_applied_pct: number | null;
  heater_pwm_applied_pct: number | null;
  heater_pwm_requested_pct: number | null;
  heater_power_est_w: number | null;
  fan_rpm: number | null;
  tier: string | null;
  safety_state: string | null;
  armed: boolean | null;
}

export interface PredictionRecord {
  id: number;
  elapsed_s: number;
  model_window_s: number;
  window_start_s: number;
  window_end_s: number;
  input_rows: number;
  predicted_peak_gpu_c: number;
  current_gpu_temp_c: number;
  inference_ms: number;
  feature_summary: Record<string, number>;
  timestamp?: string;
}

export type Severity = "info" | "warning" | "critical";

export interface EventRecord {
  id: number;
  timestamp: string;
  category: string;
  severity: Severity;
  description: string;
  source: string;
  status: string;
}

export interface FeatureDef {
  key: string;
  label: string;
  unit: string;
  aliases: string[];
}

export interface WorkloadStatus {
  uploaded: {
    name: string;
    size_bytes: number;
    rows: number;
    columns: number;
    column_names: string[];
    uploaded_at: string | null;
    preview?: Record<string, string | null>[];
  } | null;
  auto_mapping: Record<string, string | null>;
  mapping: Record<string, string | null>;
  fallback_interval_s: number;
  prepared: {
    rows: number;
    duration_s: number;
    original_rows: number;
    source_interval_s: number;
    time_source: string;
    dropped_rows: number;
    filled_seconds: number;
    power_min_w: number;
    power_max_w: number;
    available_stages: number[];
    mapping_current: boolean;
  } | null;
  features: FeatureDef[];
}

export interface ValidationReport {
  ok: boolean;
  problems: string[];
  warnings: string[];
  features: {
    key: string;
    label: string;
    unit: string;
    column: string | null;
    auto_mapped: boolean;
    ok: boolean;
    numeric_rows: number;
    missing_rows: number | null;
    min: number | null;
    max: number | null;
    message: string | null;
  }[];
}

export interface ModelsStatus {
  loaded: boolean;
  loading: boolean;
  error: string | null;
  feature_order: string[];
  prediction_interval_s: number;
  note: string;
  windows: {
    window_s: number;
    file: string;
    file_present: boolean;
    size_bytes: number | null;
    loaded: boolean;
    reachable_in_job: boolean | null;
  }[];
}

export interface ReplayStatus {
  running: boolean;
  row_index: number;
  total_rows: number;
  done: boolean;
  progress: number;
  prepared: boolean;
}

export interface Status {
  app: string;
  version: string;
  epoch: number;
  server_time: string;
  system: { key: SystemKey; label: string; detail: string };
  device: DeviceStatus;
  replay: ReplayStatus;
  prediction: PredictionStatus;
  latest_row: ReplayRow | null;
  workload: WorkloadStatus;
  models: ModelsStatus;
  last_error: string | null;
  limits: Limits;
}

export interface LivePayload {
  status: Status;
  delta: {
    replay: ReplayRow[];
    telemetry: TelemetrySample[];
    predictions: PredictionRecord[];
    events: EventRecord[];
  };
}

export interface SystemInfo {
  version: string;
  engine_release: string | null;
  firmware_protocol: number;
  baud: number;
  python: string;
  platform: string;
  dependencies: Record<string, string | null>;
  model_directory: string;
  storage: {
    kind: string;
    replay_rows_max: number;
    telemetry_samples_max: number;
    predictions_max: number;
    events_max: number;
    note: string;
  };
  firmware: Record<string, number | string | boolean>;
  streamlit_fallback: boolean;
}

export interface AnalyticsSummary {
  gpu: {
    seconds: number;
    energy_wh: number | null;
    avg_power_w: number | null;
    peak_power_w: number | null;
    basis: string;
  };
  hardware: {
    seconds: number;
    heater_energy_wh: number | null;
    fan_avg_duty_pct: number | null;
    basis: string;
  };
  cost: { gpu_cost: number | null; gpu_co2_kg: number | null; basis: string };
  scenario: {
    available: boolean;
    reason: string | null;
    basis: string;
    predictive_fan_wh?: number;
    baseline_fan_wh?: number;
    difference_wh?: number;
    baseline_fan_pct?: number;
  };
  measured_savings_available: boolean;
  measured_savings_note: string;
}

export interface SampleSession {
  note: string;
  version: string;
  workload: WorkloadStatus;
  validation: ValidationReport;
  replay: ReplayRow[];
  predictions: PredictionRecord[];
  models: ModelsStatus;
  limits: Limits;
  system_info: SystemInfo;
}
