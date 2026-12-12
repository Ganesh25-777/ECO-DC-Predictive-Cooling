import { fmt } from "@/lib/eco/format";
import type { Limits } from "@/lib/eco/types";

const MIN_C = 20;
const MAX_C = 100;
const START = -225;
const SWEEP = 270;

function polar(r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [150 + r * Math.cos(rad), 150 + r * Math.sin(rad)];
}

function angle(tempC: number): number {
  const ratio = Math.max(0, Math.min(1, (tempC - MIN_C) / (MAX_C - MIN_C)));
  return START + ratio * SWEEP;
}

function arc(r: number, from: number, to: number): string {
  const [x1, y1] = polar(r, from);
  const [x2, y2] = polar(r, to);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

/**
 * Circular thermal readout. Both values come from the workload replay and the
 * XGBoost model. It never shows the DS18B20 rig sensor.
 */
export function ThermalDial({
  currentC,
  predictedC,
  limits,
  tier,
}: {
  currentC: number | null;
  predictedC: number | null;
  limits: Limits | null;
  tier: string | null;
}) {
  const ticks = Array.from({ length: 41 }, (_, i) => START + (i / 40) * SWEEP);
  const bounds = limits ? limits.tiers.map((t) => t.from_c).filter((v): v is number => v !== null) : [];
  return (
    <svg viewBox="0 0 300 300" className="w-full max-w-[340px]" role="img"
      aria-label={`GPU temperature ${fmt(currentC, 1, "°C")}, predicted peak ${fmt(predictedC, 1, "°C")}`}>
      <defs>
        <radialGradient id="dial-face" cx="38%" cy="30%" r="80%">
          <stop offset="0%" stopColor="var(--surface-hi)" />
          <stop offset="100%" stopColor="var(--well)" />
        </radialGradient>
        <filter id="dial-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      <circle cx="150" cy="150" r="140" fill="var(--well)" />
      <path d={arc(128, START, START + SWEEP)} fill="none" stroke="var(--muted)" strokeWidth="6" strokeLinecap="round" />
      {predictedC !== null ? (
        <>
          <path d={arc(128, START, angle(predictedC))} fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round" opacity="0.55" filter="url(#dial-glow)" />
          <path d={arc(128, START, angle(predictedC))} fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round" />
          <circle cx={polar(128, angle(predictedC))[0]} cy={polar(128, angle(predictedC))[1]} r="8" fill="var(--background)" stroke="var(--primary)" strokeWidth="4" />
        </>
      ) : null}
      {bounds.map((b) => {
        const [x1, y1] = polar(118, angle(b));
        const [x2, y2] = polar(138, angle(b));
        const [tx, ty] = polar(104, angle(b));
        return (
          <g key={b}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--muted-foreground)" strokeWidth="1.5" />
            <text x={tx} y={ty} textAnchor="middle" dominantBaseline="middle" fontSize="9" fill="var(--muted-foreground)">{b}°</text>
          </g>
        );
      })}
      <circle cx="150" cy="150" r="92" fill="url(#dial-face)" stroke="var(--border)" />
      {ticks.map((deg, i) => {
        const [x1, y1] = polar(i % 5 === 0 ? 80 : 84, deg);
        const [x2, y2] = polar(88, deg);
        return <line key={deg} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--muted-foreground)" strokeWidth="1" opacity={i % 5 === 0 ? 0.8 : 0.35} />;
      })}
      {currentC !== null ? (
        <path d={arc(96, START, angle(currentC))} fill="none" stroke="var(--live)" strokeWidth="2.5" strokeLinecap="round" />
      ) : null}
      <text x="150" y="122" textAnchor="middle" fontSize="10" letterSpacing="2" fill="var(--muted-foreground)">GPU NOW</text>
      <text x="150" y="162" textAnchor="middle" fontSize="44" fontWeight="600" fill={currentC === null ? "var(--muted-foreground)" : "var(--foreground)"}>
        {currentC === null ? "—" : currentC.toFixed(1)}
        {currentC === null ? null : <tspan fontSize="18" dy="-16" fill="var(--muted-foreground)">°C</tspan>}
      </text>
      <text x="150" y="190" textAnchor="middle" fontSize="11" fill="var(--primary)" fontWeight="600">
        {predictedC === null ? "No valid prediction" : `Predicted peak ${predictedC.toFixed(1)} °C`}
      </text>
      <text x="150" y="246" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--muted-foreground)">
        {tier ? `${tier} tier` : "Tier: waiting"}
      </text>
    </svg>
  );
}
