import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Field, inputClass, Notice, PageHeader, Panel, Row, Segmented } from "@/components/eco/ui";
import { api } from "@/lib/eco/api";
import { RANGES, type RangeKey } from "@/lib/eco/format";
import { pageHead } from "@/lib/eco/head";
import { useLive } from "@/lib/eco/live";
import { useSettings } from "@/lib/eco/settings";
import type { SystemInfo } from "@/lib/eco/types";

export const Route = createFileRoute("/settings")({
  head: () => pageHead("Settings", "Theme, refresh rate, chart preferences, serial link details, model directory status, versions and project information."),
  component: SettingsPage,
});

function SettingsPage() {
  const { prefs, setPrefs } = useSettings();
  const { status, mode, transport, sample } = useLive();
  const [info, setInfo] = useState<SystemInfo | null>(null);

  useEffect(() => {
    if (mode === "sample" && sample) return setInfo(sample.system_info);
    if (mode !== "live") return setInfo(null);
    let cancelled = false;
    api<SystemInfo>("/api/system/info")
      .then((i) => {
        if (!cancelled) setInfo(i);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sample]);

  const fw = info?.firmware ?? {};
  const models = status?.models;
  const dash = "—";
  const num = (key: string) => (fw[key] === undefined ? dash : String(fw[key]));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings and about" lead="Display preferences live in this browser. Hardware limits are fixed in the firmware and configuration and cannot be changed here." />

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Appearance and charts">
          <div className="flex flex-col gap-5">
            <Field label="Theme">
              <Segmented label="Theme" value={prefs.theme} onChange={(theme) => setPrefs({ theme })} options={[{ value: "dark", label: "Obsidian dark" }, { value: "light", label: "Light" }]} />
            </Field>
            <Field label="Live refresh rate" hint="How often the backend pushes updates to this page.">
              <Segmented label="Refresh rate" value={String(prefs.refreshMs)} onChange={(v) => setPrefs({ refreshMs: Number(v) })} options={[{ value: "250", label: "4 per second" }, { value: "500", label: "2 per second" }, { value: "1000", label: "Every second" }, { value: "2000", label: "Every 2 s" }]} />
            </Field>
            <Field label="Default analysis range" hint="Starting time range on the chart pages.">
              <Segmented<RangeKey> label="Default range" value={prefs.defaultRange} onChange={(defaultRange) => setPrefs({ defaultRange })} options={RANGES.map((r) => ({ value: r.key, label: r.label }))} />
            </Field>
            <label className="flex cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={prefs.smoothLines} onChange={(e) => setPrefs({ smoothLines: e.target.checked })} />
              Smooth chart lines
            </label>
            <label className="flex cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={prefs.showThresholds} onChange={(e) => setPrefs({ showThresholds: e.target.checked })} />
              Show threshold lines on charts
            </label>
          </div>
        </Panel>

        <Panel title="Serial connection" hint="Read-only. These values are part of the firmware protocol.">
          <div className="well px-4 py-2">
            <Row label="Port in use">{status?.device.port ?? "Not connected"}</Row>
            <Row label="Baud rate">{(status?.device.baud ?? info?.baud ?? 115200).toLocaleString("en-US")}</Row>
            <Row label="Firmware protocol">v{info?.firmware_protocol ?? status?.device.protocol ?? 7}</Row>
            <Row label="Telemetry considered stale after">{status?.limits.serial_stale_s ?? 5} s</Row>
            <Row label="Live transport">{mode === "live" ? (transport === "websocket" ? "WebSocket" : "REST polling") : mode === "sample" ? "Recorded sample" : "Not connected"}</Row>
          </div>
          <div className="mt-4">
            <Notice tone="info">Choose the COM port and connect on the Cooling control or Live monitoring page. Heater limits, cutoff temperature and pin assignments are deliberately not editable.</Notice>
          </div>
        </Panel>

        <Panel title="Local data storage">
          <div className="well px-4 py-2">
            <Row label="Storage">{info?.storage.kind ?? dash}</Row>
            <Row label="Replay rows kept">{info ? info.storage.replay_rows_max.toLocaleString("en-US") : dash}</Row>
            <Row label="Telemetry samples kept">{info ? info.storage.telemetry_samples_max.toLocaleString("en-US") : dash}</Row>
            <Row label="Predictions kept">{info ? info.storage.predictions_max.toLocaleString("en-US") : dash}</Row>
            <Row label="Log events kept">{info ? info.storage.events_max.toLocaleString("en-US") : dash}</Row>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{info?.storage.note ?? "History is bounded and held in memory by the local backend."} Display preferences are saved in this browser.</p>
        </Panel>

        <Panel title="Model directory">
          <div className="well px-4 py-2">
            <Row label="Folder">{info?.model_directory ?? dash}</Row>
            <Row label="Model files present">{models ? `${models.windows.filter((w) => w.file_present).length} of 9` : dash}</Row>
            <Row label="Models loaded">{models ? (models.loaded ? "All nine" : models.loading ? "Loading" : (models.error ?? "Not loaded")) : dash}</Row>
            <Row label="Feature order">{models ? `${models.feature_order.length} features, fixed` : dash}</Row>
          </div>
        </Panel>

        <Panel title="Firmware constants" hint={`Read from ${String(fw["source_file"] ?? "the firmware source")}.`}>
          <div className="well px-4 py-2">
            <Row label="DS18B20 pin">GPIO {num("ds18b20_pin")}</Row>
            <Row label="Heater MOSFET pin">GPIO {num("heater_mosfet_pin")}</Row>
            <Row label="Fan PWM pin">GPIO {num("fan_pwm_pin")}</Row>
            <Row label="Fan tachometer pin">GPIO {num("fan_tach_pin")}</Row>
            <Row label="Rig software cutoff">{num("rig_software_cutoff_c")} °C</Row>
            <Row label="Maximum heater PWM">{num("heater_max_pwm_pct")}%</Row>
            <Row label="PC command watchdog">{num("host_watchdog_ms")} ms</Row>
          </div>
        </Panel>

        <Panel title="Software and system health">
          <div className="well px-4 py-2">
            <Row label="ECO-DC app version">{info?.version ?? status?.version ?? dash}</Row>
            <Row label="Engine release">{info?.engine_release?.split("\n")[0] ?? dash}</Row>
            <Row label="Python">{info?.python ?? dash}</Row>
            {Object.entries(info?.dependencies ?? {}).map(([name, version]) => (
              <Row key={name} label={name}>{version ?? "Not installed"}</Row>
            ))}
            <Row label="Platform"><span className="break-all">{info?.platform ?? dash}</span></Row>
            <Row label="Streamlit fallback (app.py)">{info ? (info.streamlit_fallback ? "Available" : "Not found") : dash}</Row>
          </div>
        </Panel>
      </div>

      <Panel title="About ECO-DC">
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          ECO-DC (Energy Efficient Data Center Cooling) is a prototype for predictive cooling. It replays recorded GPU telemetry, predicts the GPU's peak temperature with nine supplied XGBoost models and lets an ESP32 select the cooling tier on a small heater and fan test rig. It runs entirely on this PC and needs no cloud service or internet connection.
        </p>
      </Panel>
    </div>
  );
}
