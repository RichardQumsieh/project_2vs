import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import { api } from "./api";
import { publishGeneratedTheme } from "./generated-theme-store";
import { parseGeneratedTheme, type GeneratedTheme, type ThemeWallpaper } from "../../frontend/lib/themes/tokens";
import { bubbleStyleRadius, readableTextOn } from "./chat-colors-model";
import { useChatColors } from "./chat-colors-store";
import { bubbleColors } from "./theme-surface";
import { useChromeTheme } from "./theme";
import { chromeScheme } from "./theme-preference";
import { vibeMotion, vibeSound } from "../../frontend/lib/themes/vibe";
import { setMotionVibe } from "./motion";
import { setUiSoundVibe } from "./sounds";

type ChatTheme = { conversationId: string; wallpaperOnly: boolean; theme: GeneratedTheme };

type ThemeValue = {
  theme: GeneratedTheme | null;
  scheme: "light" | "dark";
  preview: GeneratedTheme | null;
  setPreview: (theme: GeneratedTheme | null) => void;
  refresh: () => Promise<void>;
  wallpaperFor: (conversationId?: string | null) => ThemeWallpaper | null;
};

const ThemeContext = createContext<ThemeValue>({
  theme: null,
  scheme: "light",
  preview: null,
  setPreview: () => undefined,
  refresh: async () => undefined,
  wallpaperFor: () => null,
});

export function MobileThemeProvider({ cookie, children }: { cookie: string | null; children: React.ReactNode }) {
  // One scheme for the whole app. The chat screen used the system scheme while rows,
  // composer and header used the chrome preference (floating = dark), so a light theme
  // background got dark rows painted across it: the black bands behind messages.
  const system: "light" | "dark" = useColorScheme() === "dark" ? "dark" : "light";
  const scheme = chromeScheme(useChromeTheme(), system);
  const [appTheme, setAppTheme] = useState<GeneratedTheme | null>(null);
  const [appWallpaperOnly, setAppWallpaperOnly] = useState(false);
  const [chats, setChats] = useState<ChatTheme[]>([]);
  const [preview, setPreview] = useState<GeneratedTheme | null>(null);
  const refresh = useMemo(() => async () => {
    if (!cookie) {
      setAppTheme(null);
      setChats([]);
      return;
    }
    try {
      const applied = await api.appliedThemes(cookie);
      const tokens = applied.app ? parseGeneratedTheme(applied.app.theme.tokens) : null;
      setAppWallpaperOnly(Boolean(applied.app?.wallpaperOnly));
      setAppTheme(tokens);
      setChats(applied.chats.flatMap((chat) => {
        const theme = parseGeneratedTheme(chat.theme.tokens);
        return theme && chat.conversationId ? [{ conversationId: chat.conversationId, wallpaperOnly: chat.wallpaperOnly, theme }] : [];
      }));
    } catch {
      setAppTheme(null);
      setChats([]);
    }
  }, [cookie]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const theme = preview ?? (appTheme && !appWallpaperOnly ? appTheme : null);
  useEffect(() => {
    publishGeneratedTheme(theme);
  }, [theme]);
  useEffect(() => () => publishGeneratedTheme(null), []);
  // A theme's vibe changes how every press springs and how the toy sounds play.
  useEffect(() => {
    const vibe = theme?.vibe ?? null;
    setMotionVibe(vibe ? vibeMotion(vibe) : null);
    setUiSoundVibe(vibe ? vibeSound(vibe) : { muted: false, rate: 1, volume: 1 });
  }, [theme?.vibe]);
  const wallpaperFor = useMemo(() => (conversationId?: string | null) => {
    if (preview) return preview.wallpaper;
    const chat = conversationId ? chats.find((item) => item.conversationId === conversationId) : undefined;
    return chat?.theme.wallpaper ?? appTheme?.wallpaper ?? null;
  }, [appTheme, chats, preview]);
  const value = useMemo(
    () => ({ theme, scheme, preview, setPreview, refresh, wallpaperFor }),
    [theme, scheme, preview, refresh, wallpaperFor],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useMobileTheme() {
  return useContext(ThemeContext);
}

export function useBubbleStyle(mine: boolean) {
  const { theme, scheme } = useMobileTheme();
  const chatColors = useChatColors();
  if (chatColors) {
    const bg = mine
      ? (scheme === "dark" ? chatColors.outgoingDark : chatColors.outgoingLight)
      : (scheme === "dark" ? chatColors.incomingDark : chatColors.incomingLight);
    return {
      backgroundColor: bg,
      color: readableTextOn(bg),
      borderRadius: bubbleStyleRadius(chatColors.bubbleStyle),
    };
  }
  return bubbleColors(theme, scheme, mine);
}
