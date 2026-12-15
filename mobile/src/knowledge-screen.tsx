import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KNOWLEDGE_LIMITS, KNOWLEDGE_TIERS, TIER_COPY, type KnowledgeItem, type KnowledgeTier, type ShareRule } from "../../frontend/lib/agents/deal-room";
import { loadKnowledge, loadShareRules, removeKnowledgeItem, removeShareRule, saveKnowledgeItem, subscribeKnowledge } from "./knowledge-store";
import { nativeLivingKv } from "./living-kv";
import { PressableScale } from "./motion";
import { useColors } from "./theme";
import { t } from "./i18n";

const NEON = "#67E8F9";
const TIER_ICON: Record<KnowledgeTier, keyof typeof Ionicons.glyphMap> = { private: "lock-closed", shareable: "hand-left", public: "globe" };
const TIER_COLOR: Record<KnowledgeTier, string> = { private: "#FB7185", shareable: "#FBBF24", public: "#34D399" };

/** You → Your agent → Knowledge: what your agent knows, and who it may tell. */
export function KnowledgeScreen() {
  const colors = useColors();
  const [items, setItems] = useState<KnowledgeItem[] | null>(null);
  const [rules, setRules] = useState<ShareRule[]>([]);
  const [editing, setEditing] = useState<KnowledgeItem | "new" | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void Promise.all([loadKnowledge(nativeLivingKv), loadShareRules(nativeLivingKv)]).then(([k, r]) => { if (alive) { setItems(k); setRules(r); } }).catch(() => { if (alive) setItems([]); });
    load();
    const stop = subscribeKnowledge(load);
    return () => { alive = false; stop(); };
  }, []);
  return <View style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={[styles.box, { borderColor: colors.line }]}>
        <Text style={[styles.h1, { color: colors.ink }]}>{t("knowledgeScreen.whatYourAgentKnows")}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{t("knowledgeScreen.keptOnlyOnThis")}</Text>
        {KNOWLEDGE_TIERS.map((tier) => <View key={tier} style={styles.row}>
          <Ionicons name={TIER_ICON[tier]} size={15} color={TIER_COLOR[tier]} />
          <Text style={[styles.meta, { color: colors.ink, flex: 1 }]}><Text style={{ fontWeight: "800" }}>{TIER_COPY[tier].label}: </Text>{TIER_COPY[tier].help}</Text>
        </View>)}
      </View>
      <PressableScale accessibilityRole="button" onPress={() => setEditing("new")} style={styles.primary}>
        <Ionicons name="add" size={16} color="#04111A" />
        <Text style={styles.primaryText}>{t("knowledgeScreen.addKnowledge")}</Text>
      </PressableScale>
      {items?.length === 0 ? <Text style={[styles.meta, { color: colors.muted }]}>{t("knowledgeScreen.nothingYetTryMy")}</Text> : null}
      {items?.map((item) => {
        const itemRules = rules.filter((rule) => rule.itemId === item.id || (rule.itemId === "*" && item.tier === "shareable"));
        return <PressableScale key={item.id} accessibilityRole="button" accessibilityLabel={"Edit " + item.title} onPress={() => setEditing(item)} style={[styles.box, { borderColor: colors.line }]}>
          <View style={styles.row}>
            <Ionicons name={TIER_ICON[item.tier]} size={15} color={TIER_COLOR[item.tier]} />
            <Text style={[styles.body, { color: colors.ink, flex: 1 }]} numberOfLines={1}>{item.title}</Text>
            <Text style={[styles.badge, { color: TIER_COLOR[item.tier] }]}>{TIER_COPY[item.tier].label}</Text>
          </View>
          <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={2}>{item.body}</Text>
          {itemRules.map((rule) => <View key={rule.id} style={styles.row}>
            <Text style={[styles.meta, { color: colors.muted, flex: 1 }]}>{t("knowledgeScreen.alwaysSharedWith")}{" "}{rule.scope === "room" ? t("knowledgeScreen.aDealRoom") : t("knowledgeScreen.aChat")} ({rule.target.slice(-6)})</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("knowledgeScreen.removeStandingRule")} onPress={() => void removeShareRule(nativeLivingKv, rule.id)} hitSlop={8}><Text style={[styles.badge, { color: NEON }]}>{t("knowledgeScreen.stop")}</Text></Pressable>
          </View>)}
        </PressableScale>;
      })}
    </ScrollView>
    <KnowledgeEditor item={editing} onClose={() => setEditing(null)} />
  </View>;
}

function KnowledgeEditor({ item, onClose }: { item: KnowledgeItem | "new" | null; onClose: () => void }) {
  const colors = useColors();
  const existing = item && item !== "new" ? item : null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tier, setTier] = useState<KnowledgeTier>("private");
  const [error, setError] = useState("");
  useEffect(() => {
    setTitle(existing?.title ?? ""); setBody(existing?.body ?? ""); setTier(existing?.tier ?? "private"); setError("");
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    try {
      await saveKnowledgeItem(nativeLivingKv, { id: existing?.id, title, body, tier });
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("knowledgeScreen.couldNotSave")); }
  };
  return <Modal visible={Boolean(item)} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} accessibilityLabel={t("app.close")} />
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.sheetWrap}>
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
          <Text style={[styles.h1, { color: colors.ink }]}>{existing ? t("knowledgeScreen.editKnowledge") : t("knowledgeScreen.addKnowledge")}</Text>
          <TextInput value={title} onChangeText={setTitle} maxLength={KNOWLEDGE_LIMITS.title} placeholder={t("knowledgeScreen.title")} placeholderTextColor={colors.faint} style={[styles.input, { color: colors.ink, borderColor: colors.line }]} accessibilityLabel={t("knowledgeScreen.title")} />
          <TextInput value={body} onChangeText={setBody} maxLength={KNOWLEDGE_LIMITS.body} placeholder={t("knowledgeScreen.whatShouldYourAgent")} placeholderTextColor={colors.faint} multiline style={[styles.input, { minHeight: 110, textAlignVertical: "top", color: colors.ink, borderColor: colors.line }]} accessibilityLabel={t("knowledgeScreen.knowledge")} />
          <View style={styles.tiers}>
            {KNOWLEDGE_TIERS.map((t) => <PressableScale key={t} accessibilityRole="radio" accessibilityState={{ selected: tier === t }} onPress={() => setTier(t)} style={[styles.tier, tier === t ? { backgroundColor: TIER_COLOR[t] } : { borderWidth: 1, borderColor: colors.line }]}>
              <Ionicons name={TIER_ICON[t]} size={14} color={tier === t ? "#04111A" : colors.ink} />
              <Text style={[styles.badge, { color: tier === t ? "#04111A" : colors.ink }]}>{TIER_COPY[t].label}</Text>
            </PressableScale>)}
          </View>
          <Text style={[styles.meta, { color: colors.muted }]}>{TIER_COPY[tier].help}</Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PressableScale accessibilityRole="button" onPress={() => void save()} style={styles.primary}><Text style={styles.primaryText}>{t("contactQrUi.save")}</Text></PressableScale>
          {existing ? <Pressable accessibilityRole="button" onPress={() => Alert.alert(t("knowledgeScreen.deleteThisItem"), existing.title, [
            { text: t("app.cancel"), style: "cancel" },
            { text: t("knowledgeScreen.delete"), style: "destructive", onPress: () => void removeKnowledgeItem(nativeLivingKv, existing.id).then(onClose) },
          ])} style={{ alignItems: "center", padding: 10 }}><Text style={styles.error}>{t("knowledgeScreen.delete")}</Text></Pressable> : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 120 },
  box: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  h1: { fontSize: 19, fontWeight: "900" },
  body: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 18 },
  badge: { fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 },
  primary: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", backgroundColor: NEON, paddingVertical: 13, borderRadius: 999 },
  primaryText: { color: "#04111A", fontWeight: "900", fontSize: 15 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  tiers: { flexDirection: "row", gap: 8 },
  tier: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 999 },
  sheetWrap: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopStartRadius: 24, borderTopEndRadius: 24, padding: 18, maxHeight: "90%" },
  error: { color: "#FB7185", fontWeight: "700" },
});
