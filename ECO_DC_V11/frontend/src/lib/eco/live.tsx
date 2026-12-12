import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api, ApiError, wsUrl } from "./api";
import { SAMPLE_START_INDEX, sampleEvents, sampleStatus } from "./sample";
import { useSettings } from "./settings";
import type {
  EventRecord,
  LivePayload,
  PredictionRecord,
  ReplayRow,
  SampleSession,
  Status,
  TelemetrySample,
  ValidationReport,
  WorkloadStatus,
} from "./types";

export type Mode = "connecting" | "live" | "sample" | "offline";

interface Data {
  status: Status | null;
  replay: ReplayRow[];
  telemetry: TelemetrySample[];
  predictions: PredictionRecord[];
  events: EventRecord[];
}

const EMPTY: Data = { status: null, replay: [], telemetry: [], predictions: [], events: [] };
const SAMPLE_KEY = "ecodc.sample";
const MAX_EVENTS = 2000;
const MAX_ROWS = 20000;

export interface Live extends Data {
  mode: Mode;
  transport: "websocket" | "polling" | null;
  sample: SampleSession | null;
  /** True when a request that changes something can be sent to the backend. */
  canControl: boolean;
  busy: string | null;
  run: <T>(label: string, path: string, init?: { method?: string; json?: unknown; body?: FormData }, okMessage?: string) => Promise<T | null>;
  replayStart: () => void;
  replayPause: () => void;
  replayReset: () => void;
  enterSample: () => void;
  exitSample: () => void;
}

const LiveContext = createContext<Live | null>(null);

function isLocalHost(): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname);
}

function samplePreferred(): boolean {
  try {
    const pref = window.localStorage.getItem(SAMPLE_KEY);
    if (pref === "on") return true;
    if (pref === "off") return false;
  } catch {
    /* ignore */
  }
  // The hosted preview has no Python backend; a local install never auto-plays a sample.
  return !isLocalHost();
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const { prefs } = useSettings();
  const [mode, setMode] = useState<Mode>("connecting");
  const [transport, setTransport] = useState<Live["transport"]>(null);
  const [data, setData] = useState<Data>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [sample, setSample] = useState<SampleSession | null>(null);
  const [sampleWanted, setSampleWanted] = useState(false);
  const [samplePlay, setSamplePlay] = useState({ index: SAMPLE_START_INDEX, running: true, epoch: 1, startedAt: 0 });

  const dataRef = useRef<Data>(EMPTY);
  const cursors = useRef({ epoch: 0, replay: 0, telemetry: 0, prediction: 0, event: 0 });
  const wsRef = useRef<WebSocket | null>(null);
  const refreshRef = useRef(prefs.refreshMs);
  refreshRef.current = prefs.refreshMs;

  const apply = useCallback((payload: LivePayload) => {
    const prev = dataRef.current;
    const c = cursors.current;
    const fresh = payload.status.epoch !== c.epoch;
    if (fresh) Object.assign(c, { epoch: payload.status.epoch, replay: 0, telemetry: 0, prediction: 0 });
    const d = payload.delta;
    const merge = <T extends { id: number }>(old: T[], add: T[], cursor: number, max: number): T[] => {
      const news = add.filter((item) => item.id > cursor);
      if (!news.length) return fresh ? [] : old;
      const next = (fresh ? [] : old).concat(news);
      return next.length > max ? next.slice(next.length - max) : next;
    };
    const next: Data = {
      status: payload.status,
      replay: merge(prev.replay, d.replay, c.replay, MAX_ROWS),
      telemetry: merge(prev.telemetry, d.telemetry, c.telemetry, MAX_ROWS),
      predictions: merge(prev.predictions, d.predictions, c.prediction, MAX_ROWS),
      events: (() => {
        const news = d.events.filter((e) => e.id > c.event);
        if (!news.length) return prev.events;
        const all = prev.events.concat(news);
        return all.length > MAX_EVENTS ? all.slice(all.length - MAX_EVENTS) : all;
      })(),
    };
    c.replay = next.replay[next.replay.length - 1]?.id ?? c.replay;
    c.telemetry = next.telemetry[next.telemetry.length - 1]?.id ?? c.telemetry;
    c.prediction = next.predictions[next.predictions.length - 1]?.id ?? c.prediction;
    c.event = next.events[next.events.length - 1]?.id ?? c.event;
    dataRef.current = next;
    setData(next);
  }, []);

  // Connection manager: probe -> websocket -> polling fallback -> offline -> probe again.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const reset = () => {
      cursors.current = { epoch: 0, replay: 0, telemetry: 0, prediction: 0, event: 0 };
      dataRef.current = EMPTY;
    };

    const goOffline = () => {
      if (stopped) return;
      wsRef.current?.close();
      wsRef.current = null;
      setTransport(null);
      setMode((m) => (m === "sample" ? m : "offline"));
      if (samplePreferred()) setSampleWanted(true);
      timer = setTimeout(probe, 5000);
    };

    const poll = async () => {
      if (stopped) return;
      const c = cursors.current;
      try {
        const payload = await api<LivePayload>(
          `/api/live?epoch=${c.epoch}&replay_after=${c.replay}&telemetry_after=${c.telemetry}&prediction_after=${c.prediction}&event_after=${c.event}`,
          { timeoutMs: 4000 },
        );
        failures = 0;
        apply(payload);
        timer = setTimeout(poll, Math.max(250, refreshRef.current));
      } catch {
        failures += 1;
        if (failures >= 3) goOffline();
        else timer = setTimeout(poll, 1000);
      }
    };

    const startLive = () => {
      reset();
      setSampleWanted(false);
      setMode("live");
      let opened = false;
      try {
        const ws = new WebSocket(wsUrl("/ws/live"));
        wsRef.current = ws;
        ws.onopen = () => {
          opened = true;
          setTransport("websocket");
          ws.send(JSON.stringify({ interval_ms: refreshRef.current }));
        };
        ws.onmessage = (event) => {
          try {
            apply(JSON.parse(String(event.data)) as LivePayload);
          } catch {
            /* ignore malformed frame */
          }
        };
        ws.onclose = () => {
          if (stopped || wsRef.current !== ws) return;
          wsRef.current = null;
          // Lost or refused socket: keep going over REST until that fails too.
          setTransport("polling");
          failures = opened ? 0 : 1;
          void poll();
        };
      } catch {
        setTransport("polling");
        void poll();
      }
    };

    const probe = async () => {
      if (stopped) return;
      try {
        const health = await api<{ app?: string }>("/api/health", { timeoutMs: 2500 });
        if (health.app !== "eco-dc") throw new Error("not eco-dc");
        startLive();
      } catch {
        goOffline();
      }
    };

    void probe();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [apply]);

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ interval_ms: prefs.refreshMs }));
  }, [prefs.refreshMs]);

  // ------------------------------------------------------------ sample mode
  useEffect(() => {
    if (!sampleWanted || mode === "live") return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/sample-session.json");
        if (!res.ok) throw new Error("missing");
        const session = (await res.json()) as SampleSession;
        if (cancelled) return;
        setSample(session);
        setSamplePlay({ index: Math.min(SAMPLE_START_INDEX, session.replay.length), running: true, epoch: 1, startedAt: Date.now() - SAMPLE_START_INDEX * 1000 });
        setMode("sample");
      } catch {
        if (!cancelled) setSampleWanted(false);
      }
    };
    if (sample) setMode("sample");
    else void load();
    return () => {
      cancelled = true;
    };
  }, [sampleWanted, mode, sample]);

  useEffect(() => {
    if (mode !== "sample" || !sample || !samplePlay.running) return;
    const id = setInterval(() => {
      setSamplePlay((p) => {
        const index = Math.min(sample.replay.length, p.index + 1);
        return { ...p, index, running: index < sample.replay.length };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [mode, sample, samplePlay.running]);

  const sampleData = useMemo<Data | null>(() => {
    if (mode !== "sample" || !sample) return null;
    const { index, running, epoch, startedAt } = samplePlay;
    return {
      status: sampleStatus(sample, index, running, epoch),
      replay: sample.replay.slice(0, index),
      telemetry: [],
      predictions: sample.predictions.filter((p) => p.elapsed_s <= index),
      events: sampleEvents(sample, index, startedAt),
    };
  }, [mode, sample, samplePlay]);

  // ---------------------------------------------------------------- actions
  const run = useCallback<Live["run"]>(
    async (label, path, init, okMessage) => {
      if (mode !== "live") {
        toast.error(
          mode === "sample"
            ? "This is a recorded sample. Run ECO-DC on your PC to use this control."
            : "The ECO-DC backend is not reachable.",
        );
        return null;
      }
      setBusy(label);
      try {
        const result = await api<unknown>(path, init ?? {});
        if (okMessage) toast.success(okMessage);
        return result as never;
      } catch (error) {
        toast.error(error instanceof ApiError ? error.message : "The request failed.");
        return null;
      } finally {
        setBusy(null);
      }
    },
    [mode],
  );

  const replayStart = useCallback(() => {
    if (mode === "sample") {
      setSamplePlay((p) => (sample && p.index >= sample.replay.length ? p : { ...p, running: true, startedAt: Date.now() - p.index * 1000 }));
      return;
    }
    void run("replay", "/api/replay/start", { method: "POST" });
  }, [mode, run, sample]);
  const replayPause = useCallback(() => {
    if (mode === "sample") return setSamplePlay((p) => ({ ...p, running: false }));
    void run("replay", "/api/replay/pause", { method: "POST" });
  }, [mode, run]);
  const replayReset = useCallback(() => {
    if (mode === "sample") return setSamplePlay((p) => ({ index: 0, running: false, epoch: p.epoch + 1, startedAt: Date.now() }));
    void run("replay", "/api/replay/reset", { method: "POST" });
  }, [mode, run]);

  const enterSample = useCallback(() => {
    try {
      window.localStorage.setItem(SAMPLE_KEY, "on");
    } catch {
      /* ignore */
    }
    setSampleWanted(true);
  }, []);
  const exitSample = useCallback(() => {
    try {
      window.localStorage.setItem(SAMPLE_KEY, "off");
    } catch {
      /* ignore */
    }
    setSampleWanted(false);
    setMode("offline");
  }, []);

  const value = useMemo<Live>(() => {
    const shown = mode === "sample" && sampleData ? sampleData : mode === "live" ? data : EMPTY;
    return {
      ...shown,
      mode,
      transport,
      sample: mode === "sample" ? sample : null,
      canControl: mode === "live",
      busy,
      run,
      replayStart,
      replayPause,
      replayReset,
      enterSample,
      exitSample,
    };
  }, [mode, transport, data, sampleData, sample, busy, run, replayStart, replayPause, replayReset, enterSample, exitSample]);

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): Live {
  const ctx = useContext(LiveContext);
  if (!ctx) throw new Error("useLive must be used inside LiveProvider");
  return ctx;
}

export type { ValidationReport, WorkloadStatus };
