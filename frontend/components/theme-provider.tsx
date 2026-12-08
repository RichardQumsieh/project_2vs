"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type ThemePreference = "floating" | "system" | "light" | "dark";

export const DEFAULT_THEME_PREFERENCE: ThemePreference = "floating";

type ThemeContextValue = {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  persistenceError: boolean;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);
const storageKey = "private-app-theme";

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "floating" || value === "system" || value === "light" || value === "dark";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);
  const [persistenceError, setPersistenceError] = useState(false);
  const [themeReady, setThemeReady] = useState(false);

  useEffect(() => {
    let frame: number;
    try {
      const saved = window.localStorage.getItem(storageKey);
      frame = window.requestAnimationFrame(() => {
        if (isThemePreference(saved)) setThemeState(saved);
        setThemeReady(true);
      });
    } catch {
      frame = window.requestAnimationFrame(() => {
        setPersistenceError(true);
        setThemeReady(true);
      });
    }

    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.dataset.theme = theme;
  }, [theme, themeReady]);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reduceData = window.matchMedia("(prefers-reduced-data: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    let battery: { level: number; charging: boolean; addEventListener: (type: string, listener: () => void) => void; removeEventListener: (type: string, listener: () => void) => void } | null = null;
    const apply = () => {
      const lowPower = Boolean(battery && battery.level <= 0.2 && !battery.charging);
      const calm = reduceMotion.matches || reduceData.matches || Boolean(connection?.saveData) || lowPower;
      if (calm) document.documentElement.dataset.motion = "reduce";
      else delete document.documentElement.dataset.motion;
    };
    apply();
    reduceMotion.addEventListener("change", apply);
    reduceData.addEventListener("change", apply);
    const getter = (navigator as Navigator & { getBattery?: () => Promise<NonNullable<typeof battery>> }).getBattery;
    if (getter) {
      void getter.call(navigator).then((next) => {
        battery = next;
        next.addEventListener("levelchange", apply);
        next.addEventListener("chargingchange", apply);
        apply();
      }).catch(() => undefined);
    }
    return () => {
      reduceMotion.removeEventListener("change", apply);
      reduceData.removeEventListener("change", apply);
      battery?.removeEventListener("levelchange", apply);
      battery?.removeEventListener("chargingchange", apply);
    };
  }, []);

  useEffect(() => {
    function syncTheme(event: StorageEvent) {
      if (event.key === storageKey && isThemePreference(event.newValue)) {
        setThemeState(event.newValue);
      }
    }
    window.addEventListener("storage", syncTheme);
    return () => window.removeEventListener("storage", syncTheme);
  }, []);

  const setTheme = useCallback((nextTheme: ThemePreference) => {
    setThemeState(nextTheme);
    try {
      window.localStorage.setItem(storageKey, nextTheme);
      setPersistenceError(false);
    } catch {
      setPersistenceError(true);
    }
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, persistenceError }),
    [theme, setTheme, persistenceError],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemePreference() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useThemePreference must be used within ThemeProvider");
  }
  return context;
}
