import { type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DASH } from "@/lib/eco/format";

export function PageHeader({ title, lead, actions }: { title: string; lead: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{lead}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  hint,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("surface p-5 md:p-6", className)}>
      {title || action ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? <h2 className="text-base font-semibold text-foreground">{title}</h2> : null}
            {hint ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
          </div>
          {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
        </header>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export type Tone = "neutral" | "primary" | "live" | "success" | "warning" | "critical";

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  primary: "text-primary",
  live: "text-live",
  success: "text-success",
  warning: "text-warning",
  critical: "text-destructive",
};
const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-muted-foreground/60",
  primary: "bg-primary",
  live: "bg-live",
  success: "bg-success",
  warning: "bg-warning",
  critical: "bg-destructive",
};

export function StatusPill({ tone = "neutral", children, pulse }: { tone?: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={cn("well inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold", TONE_TEXT[tone])}>
      <span className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone], pulse && "eco-pulse")} />
      <span className="truncate">{children}</span>
    </span>
  );
}

export type Source = "measured" | "estimate" | "assumption" | "illustrative" | "predicted" | "config";

const SOURCE_LABEL: Record<Source, [string, string]> = {
  measured: ["Measured", "text-live"],
  estimate: ["Calculated estimate", "text-primary"],
  assumption: ["Your assumption", "text-warning"],
  illustrative: ["Illustrative", "text-warning"],
  predicted: ["Model prediction", "text-primary"],
  config: ["Prototype config", "text-muted-foreground"],
};

export function SourceTag({ source, label }: { source: Source; label?: string }) {
  const [text, color] = SOURCE_LABEL[source];
  return (
    <span className={cn("inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider", color)}>
      {label ?? text}
    </span>
  );
}

export function Metric({
  label,
  value,
  unit,
  sub,
  icon,
  tone = "neutral",
  source,
  className,
}: {
  label: string;
  value: string;
  unit?: string;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  source?: Source;
  className?: string;
}) {
  const missing = value === DASH;
  return (
    <div className={cn("surface flex min-w-0 flex-col gap-3 p-4", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
        {icon ? (
          <span className={cn("well grid size-9 shrink-0 place-items-center rounded-full [&_svg]:size-4", TONE_TEXT[tone])}>{icon}</span>
        ) : null}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className={cn("truncate text-2xl font-semibold tracking-tight", missing ? "text-muted-foreground" : "text-foreground")}>{value}</span>
        {unit && !missing ? <span className="text-sm font-medium text-muted-foreground">{unit}</span> : null}
      </div>
      <div className="flex min-h-5 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {source ? <SourceTag source={source} /> : null}
        {sub ? <span className="min-w-0 truncate">{sub}</span> : null}
      </div>
    </div>
  );
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "primary" | "danger" | "ghost";
  size?: "sm" | "md" | "lg" | "icon";
  lit?: boolean;
}

/** Tactile button. `primary` and `lit` carry the violet illumination. */
export function Btn({ variant = "default", size = "md", lit, className, type = "button", ...props }: BtnProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
        variant === "ghost"
          ? "cursor-pointer text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
          : "tactile",
        size === "sm" && "h-8 px-3 text-xs",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-12 px-6 text-sm",
        size === "icon" && "size-10",
        (variant === "primary" || lit) && "lit",
        variant === "danger" && "border-destructive/40 text-destructive",
        className,
      )}
      {...props}
    />
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="well inline-flex flex-wrap gap-1 rounded-full p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
            value === option.value ? "lit" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="well flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ? <span className="text-muted-foreground [&_svg]:size-6">{icon}</span> : null}
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children ? <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{children}</p> : null}
    </div>
  );
}

export function Notice({ tone = "warning", title, children }: { tone?: "warning" | "critical" | "info"; title?: string; children: ReactNode }) {
  const color = tone === "critical" ? "border-destructive/40 text-destructive" : tone === "warning" ? "border-warning/40 text-warning" : "border-border text-live";
  return (
    <div role={tone === "critical" ? "alert" : "note"} className={cn("rounded-xl border bg-well/60 px-4 py-3 text-xs leading-relaxed", color)}>
      {title ? <p className="mb-1 font-semibold">{title}</p> : null}
      <div className="text-foreground/80">{children}</div>
    </div>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 text-sm last:border-b-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right font-medium text-foreground">{children}</span>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
      <span>{label}</span>
      {children}
      {hint ? <span className="font-normal leading-relaxed">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  "well h-10 w-full rounded-xl border border-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-primary/60 disabled:opacity-50";

export function ProgressBar({ value, tone = "primary", label }: { value: number; tone?: "primary" | "live"; label: string }) {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div className="well h-3 w-full overflow-hidden rounded-full p-0.5" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", tone === "primary" ? "bg-primary" : "bg-live")} style={{ width: `${pct}%` }} />
    </div>
  );
}
