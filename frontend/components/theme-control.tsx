"use client";

import { useState } from "react";
import { useGeneratedTheme } from "@/components/generated-theme-provider";
import { useThemePreference, type ThemePreference } from "@/components/theme-provider";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/locale";

const preferences: ThemePreference[] = ["floating", "system", "light", "dark"];

export function ThemeControl() {
  const { theme, setTheme, persistenceError } = useThemePreference();
  const generated = useGeneratedTheme();
  const { t } = useI18n();
  const [restoring, setRestoring] = useState(false);

  async function restore() {
    setRestoring(true);
    setTheme("floating");
    generated.setPreview(null);
    try {
      await api.clearAppliedTheme({ scope: "app" });
      await generated.refresh();
    } catch {
      // Signed-out pages and a server without theme tables still restore the local default.
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="theme-control">
      <label htmlFor="theme-preference">{t("settings.theme")}</label>
      <select
        id="theme-preference"
        title={t("settings.theme")}
        aria-label={t("settings.theme")}
        value={theme}
        onChange={(event) => {
          const selected = event.currentTarget.value;
          if (preferences.includes(selected as ThemePreference)) {
            setTheme(selected as ThemePreference);
          }
        }}
      >
        <option value="floating">{t("settings.themeFloating")}</option>
        <option value="system">{t("settings.themeSystem")}</option>
        <option value="light">{t("settings.themeLight")}</option>
        <option value="dark">{t("settings.themeDark")}</option>
      </select>
      <button type="button" className="theme-restore" onClick={() => void restore()} disabled={restoring}>
        {t("settings.themeRestore")}
      </button>
      {persistenceError ? (
        <span role="status" className="theme-control-error">
          {t("settings.themeSaveFailed")}
        </span>
      ) : null}
    </div>
  );
}
