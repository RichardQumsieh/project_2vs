import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, I18nManager, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { bidiText, directionStyle } from "./bidi";
import { GlassOrbs } from "./chat-glass";
import { launchAccountConnection } from "./connect-account";
import {
  connectAndResume,
  connectionButtonLabel,
  connectionCopy,
  type ConnectionPromptData,
  type ConnectionProviderId,
} from "./connection-card-model";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";
import { accentLabelColor } from "./theme-controls";

let connectionInFlight = false;

export function ConnectionCard({
  card,
  cookie,
  disabled,
  superseded,
  onConnectStart,
  onResume,
}: {
  card: ConnectionPromptData;
  cookie: string;
  disabled: boolean;
  superseded: boolean;
  onConnectStart: () => void;
  onResume: (provider: ConnectionProviderId) => Promise<void>;
}) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const lang = card.lang;
  const copy = connectionCopy(lang);
  const rtl = lang === "ar";
  const row = rtl === I18nManager.isRTL ? ("row" as const) : ("row-reverse" as const);
  const [phase, setPhase] = useState<"idle" | "connecting" | "resuming">("idle");
  const [active, setActive] = useState<ConnectionProviderId | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<ConnectionProviderId | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const opacity = useSharedValue(reduce ? 1 : 0);
  const latest = useRef({ onConnectStart, onResume });
  latest.current = { onConnectStart, onResume };

  useEffect(() => {
    mounted.current = true;
    opacity.value = withTiming(1, { duration: reduce ? 0 : 240, easing: Easing.out(Easing.cubic) });
    return () => { mounted.current = false; };
  }, [opacity, reduce]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const textStyle = (text: string) => directionStyle(text, I18nManager.isRTL);

  async function connect(provider: ConnectionProviderId, retryOnly = false) {
    if (locked.current || connectionInFlight || disabled) return;
    locked.current = true;
    connectionInFlight = true;
    setActive(provider);
    setError("");
    setPhase(retryOnly ? "resuming" : "connecting");
    if (!retryOnly) latest.current.onConnectStart();
    try {
      const result = await connectAndResume({
        provider,
        lang,
        alreadyConnected: retryOnly,
        authorize: async () => {
          const { result: auth, outcome } = await launchAccountConnection(cookie, provider);
          return auth.type === "success" ? { type: "success", outcome } : { type: "closed" };
        },
        resume: async () => {
          if (!mounted.current) throw Object.assign(new Error("closed"), { code: "changed_chat" });
          setPhase("resuming");
          await latest.current.onResume(provider);
        },
      });
      if (!mounted.current) return;
      if (!result.ok) {
        setError(result.message);
        setRetry(result.retryResume ? provider : null);
      } else {
        setRetry(null);
      }
    } finally {
      locked.current = false;
      connectionInFlight = false;
      if (mounted.current) {
        setPhase("idle");
        setActive(null);
      }
    }
  }

  const state = card.state === "continued" ? "continued" : superseded || card.state === "superseded" ? "superseded" : "active";
  if (state !== "active") {
    const label = state === "continued" ? copy.continued : copy.superseded;
    return (
      <View style={[st.done, { flexDirection: row }]}>
        <Ionicons name={state === "continued" ? "checkmark-circle-outline" : "time-outline"} size={15} color={colors.muted} />
        <Text style={[st.note, { flexShrink: 1, color: colors.muted }, textStyle(label)]}>{bidiText(label)}</Text>
      </View>
    );
  }
  if (card.providers.length === 0) return null;

  const title = card.reason === "reconnect" ? copy.reconnectTitle : card.capability === "mail" ? copy.mailTitle : copy.calendarTitle;
  const blocked = disabled || phase !== "idle";
  return (
    <Animated.View style={[st.card, animated, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <GlassOrbs variant={0} />
      <View style={[st.header, { flexDirection: row }]}>
        <View style={[st.iconWrap, { backgroundColor: colors.lilac }]}>
          <Ionicons name={card.capability === "mail" ? "mail-outline" : "calendar-outline"} size={16} color={colors.purple} />
        </View>
        <Text accessibilityRole="header" style={[st.title, { color: colors.ink }, textStyle(title)]}>{bidiText(title)}</Text>
      </View>
      <View style={st.buttons}>
        {retry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.retry}
            accessibilityState={{ disabled: blocked }}
            disabled={blocked}
            onPress={() => { void connect(retry, true); }}
            style={({ pressed }) => [st.button, { flexDirection: row, backgroundColor: colors.purple, borderColor: colors.purple, opacity: blocked ? 0.55 : pressed ? 0.75 : 1 }]}
          >
            <Text style={[st.buttonText, { color: accentLabelColor(colors.purple) }]}>{copy.retry}</Text>
          </Pressable>
        ) : card.providers.map((option, index) => {
          const label = connectionButtonLabel(option, lang);
          const primary = index === 0;
          const ink = primary ? accentLabelColor(colors.purple) : colors.ink;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ disabled: blocked, busy: active === option.id }}
              disabled={blocked}
              onPress={() => { void connect(option.id); }}
              style={({ pressed }) => [st.button, {
                flexDirection: row,
                backgroundColor: primary ? colors.purple : colors.paper,
                borderColor: primary ? colors.purple : colors.line,
                opacity: blocked && active !== option.id ? 0.55 : pressed ? 0.75 : 1,
              }]}
            >
              {active === option.id
                ? <ActivityIndicator size="small" color={ink} />
                : <Ionicons name={option.id === "google" ? "logo-google" : "logo-microsoft"} size={17} color={primary ? ink : colors.purple} />}
              <Text style={[st.buttonText, { color: ink }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {phase !== "idle" ? (
        <Text accessibilityLiveRegion="polite" style={[st.note, { color: colors.muted }, textStyle(phase === "connecting" ? copy.connecting : copy.continuing)]}>
          {phase === "connecting" ? copy.connecting : copy.continuing}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[st.note, { color: colors.red }, textStyle(error)]}>{bidiText(error)}</Text>
      ) : null}
      {card.unavailable.map((id) => (
        <Text key={id} style={[st.note, { color: colors.muted }, textStyle(copy.unavailable(id))]}>{bidiText(copy.unavailable(id))}</Text>
      ))}
      <Text style={[st.note, { color: colors.muted }, textStyle(copy.noCharge)]}>{copy.noCharge}</Text>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 10, marginTop: 8, marginBottom: 4, alignSelf: "stretch", overflow: "hidden" },
  header: { alignItems: "center", gap: 8 },
  iconWrap: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, fontSize: 15, fontWeight: "700" },
  buttons: { gap: 8 },
  button: { minHeight: 46, alignItems: "center", justifyContent: "center", gap: 9, borderRadius: 14, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 14 },
  buttonText: { flexShrink: 1, fontSize: 14.5, fontWeight: "600", textAlign: "center" },
  note: { fontSize: 12.5, lineHeight: 18 },
  done: { alignItems: "center", gap: 6, marginTop: 6, marginBottom: 4, paddingHorizontal: 4 },
});
