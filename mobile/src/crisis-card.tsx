/**
 * Crisis support card shown under a Sophia/Oscar reply when the server detected
 * signs of crisis or self-harm. Calm, always visible (not dismissible), English
 * and Arabic with RTL layout. Uses the existing theme colors only; entrance is a
 * smooth fade with timing (no springs).
 */
import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, FadeIn } from "react-native-reanimated";
import { appLocale } from "./i18n";
import { useReduceMotion } from "./motion";
import { useColors } from "./theme";

export type CrisisHelplineView = {
  id: string;
  region: string;
  name: string;
  contact: string;
  href: string;
  note: string;
};

export type CrisisCardData = {
  detected: true;
  severity: "concern" | "imminent";
  title: string;
  intro: string;
  helplines: CrisisHelplineView[];
  lang?: "en" | "ar";
};

export function crisisOf(value: unknown): CrisisCardData | null {
  if (!value || typeof value !== "object") return null;
  const c = value as Partial<CrisisCardData>;
  if (c.detected !== true || !Array.isArray(c.helplines) || c.helplines.length === 0) return null;
  if (typeof c.title !== "string" || typeof c.intro !== "string") return null;
  return {
    detected: true,
    severity: c.severity === "imminent" ? "imminent" : "concern",
    title: c.title,
    intro: c.intro,
    helplines: c.helplines.filter((h) => h && typeof h.contact === "string" && typeof h.href === "string"),
    lang: c.lang === "ar" || c.lang === "en" ? c.lang : undefined,
  };
}

export function CrisisSupportCard({ card, lang }: { card: CrisisCardData; lang?: "en" | "ar" }) {
  const colors = useColors();
  const reduce = useReduceMotion();
  const rtl = (card.lang ?? lang ?? (appLocale() === "ar" ? "ar" : "en")) === "ar";
  const align = rtl ? ("right" as const) : ("left" as const);
  const dir = rtl ? ("rtl" as const) : ("ltr" as const);
  const rowDir = rtl ? ("row-reverse" as const) : ("row" as const);
  return (
    <Animated.View
      entering={reduce ? undefined : FadeIn.duration(320).easing(Easing.out(Easing.cubic))}
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      style={[st.card, { backgroundColor: colors.paper, borderColor: colors.line }]}
    >
      <View style={[st.header, { flexDirection: rowDir }]}>
        <View style={[st.iconWrap, { backgroundColor: colors.lilac }]}>
          <Ionicons name="heart-outline" size={16} color={colors.purple} />
        </View>
        <Text selectable style={[st.title, { color: colors.ink, textAlign: align, writingDirection: dir }]}>{card.title}</Text>
      </View>
      <Text selectable style={[st.intro, { color: colors.ink, textAlign: align, writingDirection: dir }]}>{card.intro}</Text>
      <View style={st.list}>
        {card.helplines.map((h) => {
          const callable = h.href.startsWith("tel:");
          return (
            <Pressable
              key={h.id}
              accessibilityRole="button"
              accessibilityLabel={rtl ? `${callable ? "اتصل بـ" : "افتح"} ${h.name} ${h.contact}` : `${callable ? "Call" : "Open"} ${h.name} ${h.contact}`}
              onPress={() => { void Linking.openURL(h.href).catch(() => undefined); }}
              style={({ pressed }) => [st.row, { flexDirection: rowDir, backgroundColor: colors.lilac, borderColor: colors.line, opacity: pressed ? 0.75 : 1 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[st.name, { color: colors.ink, textAlign: align, writingDirection: dir }]}>
                  {h.name}
                </Text>
                <Text selectable style={[st.contact, { color: colors.purple, textAlign: align, writingDirection: "ltr" }]}>{h.contact}</Text>
                <Text style={[st.note, { color: colors.muted, textAlign: align, writingDirection: dir }]}>
                  {h.region} · {h.note}
                </Text>
              </View>
              <Ionicons name={callable ? "call-outline" : "open-outline"} size={18} color={colors.purple} />
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 8, marginTop: 8, marginBottom: 4, alignSelf: "stretch" },
  header: { alignItems: "center", gap: 8 },
  iconWrap: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, fontSize: 15, fontWeight: "700" },
  intro: { fontSize: 13.5, lineHeight: 20 },
  list: { gap: 8, marginTop: 2 },
  row: { alignItems: "center", gap: 10, borderRadius: 14, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 12 },
  name: { fontSize: 13.5, fontWeight: "600" },
  contact: { fontSize: 15, fontWeight: "700", marginTop: 1 },
  note: { fontSize: 11.5, marginTop: 2, lineHeight: 16 },
});
