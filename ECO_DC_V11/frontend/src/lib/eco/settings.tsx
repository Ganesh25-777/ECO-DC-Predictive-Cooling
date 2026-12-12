import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { RangeKey } from "./format";

export interface Preferences {
  theme: "dark" | "light";
  refreshMs: number;
  defaultRange: RangeKey;
  smoothLines: boolean;
  showThresholds: boolean;
  pricePerKwh: number | null;
  carbonKgPerKwh: number | null;
  fanRatedW: number | null;
  baselineFanPct: number;
  currency: string;
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "dark",
  refreshMs: 500,
  defaultRange: "all",
  smoothLines: true,
  showThresholds: true,
  pricePerKwh: null,
  carbonKgPerKwh: null,
  fanRatedW: null,
  baselineFanPct: 100,
  currency: "₹",
};

const KEY = "ecodc.preferences";

interface Ctx {
  prefs: Preferences;
  setPrefs: (patch: Partial<Preferences>) => void;
  hydrated: boolean;
}

const SettingsContext = createContext<Ctx>({ prefs: DEFAULT_PREFERENCES, setPrefs: () => {}, hydrated: false });

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [prefs, setState] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [hydrated, setHydrated] = useState(false);

  // Display preferences only; stored in this browser, never sent anywhere.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) setState({ ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<Preferences>) });
    } catch {
      /* keep defaults */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.classList.toggle("dark", prefs.theme === "dark");
    try {
      window.localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* storage unavailable */
    }
  }, [prefs, hydrated]);

  const setPrefs = useCallback((patch: Partial<Preferences>) => setState((p) => ({ ...p, ...patch })), []);
  const value = useMemo(() => ({ prefs, setPrefs, hydrated }), [prefs, setPrefs, hydrated]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): Ctx {
  return useContext(SettingsContext);
}

/** Chart time range, starting from the default chosen in Settings. */
export function useRange(): [RangeKey, (range: RangeKey) => void] {
  const { prefs, hydrated } = useSettings();
  const [range, setRange] = useState<RangeKey>(prefs.defaultRange);
  useEffect(() => {
    if (hydrated) setRange(prefs.defaultRange);
  }, [hydrated, prefs.defaultRange]);
  return [range, setRange];
}
