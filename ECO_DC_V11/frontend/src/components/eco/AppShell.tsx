import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Bell,
  BookOpen,
  BrainCircuit,
  Fan,
  FileSpreadsheet,
  LayoutDashboard,
  Leaf,
  LineChart,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldOff,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useLive } from "@/lib/eco/live";
import { useSettings } from "@/lib/eco/settings";
import type { SystemKey } from "@/lib/eco/types";
import { cn } from "@/lib/utils";
import { phaseOf } from "./DeviceControls";
import { Btn, StatusPill, type Tone } from "./ui";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/monitoring", label: "Live monitoring", icon: Activity },
  { to: "/workload", label: "Workload", icon: FileSpreadsheet },
  { to: "/prediction", label: "AI prediction", icon: BrainCircuit },
  { to: "/cooling", label: "Cooling control", icon: Fan },
  { to: "/energy", label: "Energy", icon: Leaf },
  { to: "/visualizations", label: "Visualizations", icon: LineChart },
  { to: "/logs", label: "Alerts and logs", icon: Bell },
  { to: "/help", label: "Help", icon: BookOpen },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

export const SYSTEM_TONE: Record<SystemKey, Tone> = {
  offline: "neutral",
  waiting: "neutral",
  processing: "live",
  predicting: "primary",
  cooling: "success",
  warning: "warning",
  lockout: "critical",
};

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="9" fill="var(--primary)" />
      <g fill="none" stroke="var(--primary-foreground)" strokeWidth="2.2" strokeLinecap="round">
        <path d="M16 6v20M7.3 11l17.4 10M24.7 11L7.3 21" />
        <path d="M13 7.5l3 2.5 3-2.5M13 24.5l3-2.5 3 2.5" />
      </g>
    </svg>
  );
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="hidden text-right leading-tight xl:block" aria-label="Current date and time">
      <p className="text-sm font-semibold tabular-nums text-foreground">{now ? now.toLocaleTimeString([], { hour12: false }) : "--:--:--"}</p>
      <p className="text-[11px] text-muted-foreground">{now ? now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : " "}</p>
    </div>
  );
}

function NavList({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav aria-label="Main" className="flex flex-col gap-1.5">
      {NAV.map((item) => {
        const active = item.to === "/" ? path === "/" : path.startsWith(item.to);
        const Icon = item.icon;
        return (
          <Link
            key={item.to}
            to={item.to}
            {...(onNavigate ? { onClick: onNavigate } : {})}
            aria-current={active ? "page" : undefined}
            title={collapsed ? item.label : undefined}
            className={cn(
              "flex h-11 items-center gap-3 rounded-full px-3.5 text-sm font-semibold transition-colors",
              collapsed && "justify-center px-0",
              active ? "lit" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-[18px] shrink-0" />
            {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { status, mode, events, canControl, run, busy, enterSample, exitSample } = useLive();
  const { prefs, setPrefs } = useSettings();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const phase = phaseOf(status?.device, mode);
  const system = status?.system ?? { key: "offline" as SystemKey, label: mode === "connecting" ? "Connecting" : "System offline", detail: "" };
  const alerts = events.filter((e) => e.severity !== "info" && e.status !== "resolved").length;

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col gap-6 border-r border-sidebar-border bg-sidebar p-4 lg:flex", collapsed ? "w-[76px]" : "w-64")}>
        <Link to="/" className={cn("flex items-center gap-3", collapsed && "justify-center")}>
          <Logo className="size-10 shrink-0" />
          {collapsed ? null : (
            <span className="min-w-0 leading-tight">
              <span className="block text-base font-bold tracking-tight">ECO-DC</span>
              <span className="block truncate text-[11px] text-muted-foreground">Energy Efficient Data Center Cooling</span>
            </span>
          )}
        </Link>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NavList collapsed={collapsed} />
        </div>
        <button type="button" onClick={() => setCollapsed((c) => !c)} className={cn("flex h-10 cursor-pointer items-center gap-3 rounded-full px-3.5 text-xs font-semibold text-muted-foreground hover:text-foreground", collapsed && "justify-center px-0")} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <><PanelLeftClose className="size-[18px]" /> Collapse</>}
        </button>
      </aside>

      {drawer ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" className="absolute inset-0 bg-background/80" aria-label="Close menu" onClick={() => setDrawer(false)} />
          <div className="relative flex h-full w-72 flex-col gap-6 overflow-y-auto border-r border-sidebar-border bg-sidebar p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-3"><Logo className="size-9" /><span className="text-base font-bold">ECO-DC</span></span>
              <Btn size="icon" variant="ghost" aria-label="Close menu" onClick={() => setDrawer(false)}><X /></Btn>
            </div>
            <NavList collapsed={false} onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/85 px-4 py-3 backdrop-blur-md md:px-8">
          <Btn size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setDrawer(true)}><Menu /></Btn>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold tracking-tight lg:hidden">ECO-DC</p>
            <p className="truncate text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">Predictive Cooling Intelligence</p>
          </div>
          <Clock />
          <div className="hidden md:block"><StatusPill tone={phase.tone} pulse={status?.device.phase === "online"}>{phase.label}</StatusPill></div>
          <div className="hidden sm:block"><StatusPill tone={SYSTEM_TONE[system.key]} pulse={system.key === "predicting" || system.key === "processing"}>{system.label}</StatusPill></div>
          {status?.device.connected ? (
            <Btn variant="danger" size="sm" disabled={!canControl || busy !== null} onClick={() => void run("disarm", "/api/device/disarm", { method: "POST" }, "Disarm requested.")}>
              <ShieldOff /> Disarm
            </Btn>
          ) : null}
          <Link to="/logs" className="tactile relative grid size-10 shrink-0 place-items-center rounded-full" aria-label={alerts ? `${alerts} active alerts` : "Alerts and logs"}>
            <Bell className="size-4" />
            {alerts ? <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">{alerts > 99 ? "99+" : alerts}</span> : null}
          </Link>
          <Btn size="icon" aria-label={prefs.theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setPrefs({ theme: prefs.theme === "dark" ? "light" : "dark" })}>
            {prefs.theme === "dark" ? <Sun /> : <Moon />}
          </Btn>
        </header>

        {mode === "sample" ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-2.5 text-xs md:px-8">
            <p className="min-w-0 text-foreground">
              <span className="mr-2 rounded-full bg-warning px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-background">Sample session</span>
              Recorded by the real ECO-DC models on a synthetic test CSV. No backend or ESP32 is connected, so no hardware readings are shown.
            </p>
            <Btn size="sm" onClick={exitSample}>Hide sample</Btn>
          </div>
        ) : null}
        {mode === "offline" ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/60 px-4 py-2.5 text-xs md:px-8">
            <p className="min-w-0 text-foreground">
              <span className="font-semibold">The ECO-DC backend is not reachable.</span>{" "}
              <span className="text-muted-foreground">Start it on this PC with run_ecodc.bat. Nothing is shown until real data arrives. Retrying every 5 seconds.</span>
            </p>
            <Btn size="sm" onClick={enterSample}>View recorded sample session</Btn>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
