// Isometric data-hall illustration drawn as lightweight SVG (no WebGL, so it
// needs no fallback and costs almost nothing). It is decoration driven by the
// replay and prediction state; it is never a measurement.

import type { CSSProperties } from "react";

const C = Math.cos(Math.PI / 6);
const S = 0.5;
const ORIGIN_X = 300;
const ORIGIN_Y = 120;

function iso(x: number, y: number, z: number): string {
  return `${(ORIGIN_X + (x - y) * C * 1).toFixed(1)},${(ORIGIN_Y + (x + y) * S - z).toFixed(1)}`;
}

function Rack({ x, y, heat, active, index }: { x: number; y: number; heat: number; active: boolean; index: number }) {
  const w = 62;
  const d = 84;
  const h = 150;
  const units = 9;
  const warm = `color-mix(in oklab, var(--destructive) ${Math.round(heat * 55)}%, var(--primary))`;
  return (
    <g>
      {/* side (hot aisle) */}
      <polygon points={`${iso(x + w, y, 0)} ${iso(x + w, y + d, 0)} ${iso(x + w, y + d, h)} ${iso(x + w, y, h)}`} fill="var(--well)" stroke="var(--border)" />
      <polygon points={`${iso(x + w, y, 0)} ${iso(x + w, y + d, 0)} ${iso(x + w, y + d, h)} ${iso(x + w, y, h)}`} fill={warm} opacity={0.08 + heat * 0.22} />
      {/* front (cold aisle) */}
      <polygon points={`${iso(x, y + d, 0)} ${iso(x + w, y + d, 0)} ${iso(x + w, y + d, h)} ${iso(x, y + d, h)}`} fill="var(--surface-hi)" stroke="var(--border)" />
      {Array.from({ length: units }, (_, u) => {
        const z0 = 10 + u * 15;
        const lit = active && (u + index) % 3 !== 0;
        return (
          <g key={u}>
            <polygon points={`${iso(x + 5, y + d, z0)} ${iso(x + w - 5, y + d, z0)} ${iso(x + w - 5, y + d, z0 + 10)} ${iso(x + 5, y + d, z0 + 10)}`} fill="var(--well)" />
            <polygon
              points={`${iso(x + 9, y + d, z0 + 3.5)} ${iso(x + 15, y + d, z0 + 3.5)} ${iso(x + 15, y + d, z0 + 6.5)} ${iso(x + 9, y + d, z0 + 6.5)}`}
              fill={lit ? "var(--live)" : "var(--muted-foreground)"}
              opacity={lit ? 1 : 0.35}
              className={lit ? "eco-pulse" : undefined}
              style={{ animationDelay: `${(u * 0.23 + index * 0.4).toFixed(2)}s` }}
            />
            <polygon points={`${iso(x + 20, y + d, z0 + 4)} ${iso(x + w - 10, y + d, z0 + 4)} ${iso(x + w - 10, y + d, z0 + 6)} ${iso(x + 20, y + d, z0 + 6)}`} fill="var(--muted)" />
          </g>
        );
      })}
      {/* top */}
      <polygon points={`${iso(x, y, h)} ${iso(x + w, y, h)} ${iso(x + w, y + d, h)} ${iso(x, y + d, h)}`} fill="var(--surface)" stroke="var(--border)" />
    </g>
  );
}

function Fan({ x, y, z, spinSeconds }: { x: number; y: number; z: number; spinSeconds: number | null }) {
  const [cx, cy] = iso(x, y, z).split(",").map(Number) as [number, number];
  return (
    <g transform={`translate(${cx} ${cy}) scale(1 0.5)`}>
      <circle r="21" fill="var(--well)" stroke="var(--border)" />
      <g className={spinSeconds ? "eco-spin" : undefined} style={spinSeconds ? ({ "--spin": `${spinSeconds}s` } as CSSProperties) : undefined}>
        {[0, 72, 144, 216, 288].map((a) => (
          <path key={a} d="M 0 -3 C 7 -15, 15 -13, 17 -5 C 11 -6, 6 -2, 0 -3 Z" transform={`rotate(${a})`} fill={spinSeconds ? "var(--primary)" : "var(--muted-foreground)"} opacity={spinSeconds ? 0.9 : 0.5} />
        ))}
      </g>
      <circle r="4" fill="var(--surface-hi)" stroke="var(--border)" />
    </g>
  );
}

export function RackScene({
  active,
  heat,
  demandPct,
}: {
  /** Replay is running. */
  active: boolean;
  /** 0..1 from the replayed GPU temperature. */
  heat: number;
  /** Fan PWM the predicted tier asks for, or null when no valid prediction exists. */
  demandPct: number | null;
}) {
  const racks = [
    { x: 0, y: 0 },
    { x: 78, y: 0 },
    { x: 156, y: 0 },
  ];
  const spin = demandPct === null ? null : Math.max(0.5, 2.6 - (demandPct / 100) * 2.1);
  return (
    <svg viewBox="95 40 500 320" className="h-full w-full" role="img" aria-label="Illustration of server racks with cooling fans and airflow">
      <defs>
        <radialGradient id="floor-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity={demandPct === null ? 0.06 : 0.2} />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="air" x1="0" x2="1">
          <stop offset="0%" stopColor="var(--live)" />
          <stop offset="100%" stopColor="var(--primary)" />
        </linearGradient>
      </defs>
      <ellipse cx="320" cy="270" rx="270" ry="92" fill="url(#floor-glow)" />
      {/* floor tiles */}
      <polygon points={`${iso(-50, -40, 0)} ${iso(290, -40, 0)} ${iso(290, 190, 0)} ${iso(-50, 190, 0)}`} fill="var(--well)" stroke="var(--border)" opacity="0.7" />
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={`a${i}`} x1={iso(-50 + i * 85, -40, 0).split(",")[0]} y1={iso(-50 + i * 85, -40, 0).split(",")[1]} x2={iso(-50 + i * 85, 190, 0).split(",")[0]} y2={iso(-50 + i * 85, 190, 0).split(",")[1]} stroke="var(--border)" />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <line key={`b${i}`} x1={iso(-50, -40 + i * 76, 0).split(",")[0]} y1={iso(-50, -40 + i * 76, 0).split(",")[1]} x2={iso(290, -40 + i * 76, 0).split(",")[0]} y2={iso(290, -40 + i * 76, 0).split(",")[1]} stroke="var(--border)" />
      ))}
      {racks.map((r, i) => (
        <Rack key={i} x={r.x} y={r.y} heat={heat} active={active} index={i} />
      ))}
      {racks.map((r, i) => (
        <Fan key={i} x={r.x + 31} y={r.y + 42} z={150} spinSeconds={spin} />
      ))}
      {/* airflow: cold aisle -> racks -> exhaust */}
      {[0, 1, 2].map((i) => {
        const y = 150 + i * 22;
        const start = iso(-40 + i * 80, y, 26).split(",");
        const mid = iso(30 + i * 80, 100, 60).split(",");
        const end = iso(250, -30 + i * 14, 120 + i * 12).split(",");
        return (
          <path key={i} d={`M ${start[0]} ${start[1]} Q ${mid[0]} ${mid[1]} ${end[0]} ${end[1]}`} fill="none" stroke="url(#air)" strokeWidth="2.5" strokeLinecap="round"
            opacity={demandPct === null ? 0.18 : 0.85} className={demandPct === null ? undefined : "eco-flow"}
            style={{ animationDuration: `${spin ?? 1.6}s` }} />
        );
      })}
    </svg>
  );
}
