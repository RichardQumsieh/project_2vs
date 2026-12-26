import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { installedLabel, releaseKey } from "./app-update";
import {
  checkForUpdate, consumeSheetRequest, hideUpdateBanner, dismissUpdate, getUpdateState, openDownload, requestUpdateSheet,
  startUpdateChecks, subscribeUpdateSheet, subscribeUpdates, type UpdateState,
} from "./app-update-service";
import { useColors } from "./theme";
import { useScreenColors } from "./screen-colors";
import { t } from "./i18n";

export function useUpdateState(): UpdateState {
  const [value, setValue] = useState(getUpdateState());
  useEffect(() => subscribeUpdates(setValue), []);
  return value;
}

function notesOf(state: UpdateState) {
  return state.latest?.notes.length ? state.latest.notes : ["Improvements and fixes to make Sophia smoother."];
}

/** Mounted once at the app root: sheet, banner and the blocking "please update" screen. */
export function UpdateNoticeHost() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = useUpdateState();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [autoShown, setAutoShown] = useState<string | null>(null);

  useEffect(() => { startUpdateChecks(); }, []);
  useEffect(() => subscribeUpdateSheet(() => { if (consumeSheetRequest()) setSheetOpen(true); }), []);

  // Show the sheet once per new version when the app is opened.
  useEffect(() => {
    if (state.status === "available" && state.latest && !state.dismissed) {
      const key = releaseKey(state.latest);
      if (autoShown !== key) { setAutoShown(key); setSheetOpen(true); }
    }
  }, [state.status, state.latest, state.dismissed, autoShown]);

  const dark = colors.scheme === "dark";
  const latest = state.latest;

  if (state.status === "required" && latest) {
    return <Modal visible animationType="fade" onRequestClose={() => undefined} statusBarTranslucent>
      <View style={[s.block, { backgroundColor: colors.bg, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}>
        <View style={[s.bigIcon, { backgroundColor: colors.lilac }]}><Ionicons name="rocket-outline" size={40} color={colors.purple} /></View>
        <Text style={[s.blockTitle, { color: colors.ink }]}>{t("appUpdateUi.pleaseUpdateSophia")}</Text>
        <Text style={[s.blockText, { color: colors.muted }]}>{t("appUpdateUi.thisVersionIsNo")}{" "}{latest.version}{" "}{t("appUpdateUi.toKeepChattingSecurely")}</Text>
        <ScrollView style={{ maxHeight: 220, alignSelf: "stretch" }} contentContainerStyle={{ paddingHorizontal: 8 }}>
          {notesOf(state).map((note, i) => <Note key={i} text={note} />)}
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={() => void openDownload(latest)} style={[s.primary, { backgroundColor: colors.purple }]}>
          <Ionicons name="download-outline" size={18} color="#fff" /><Text style={s.primaryText}>{t("appUpdateUi.updateNow")}</Text>
        </Pressable>
        <Text style={[s.small, { color: colors.faint }]}>{installedLabel(state.installed)}</Text>
      </View>
    </Modal>;
  }

  return <>
    {state.status === "available" && latest && state.dismissed && !state.bannerHidden && !sheetOpen ? <View pointerEvents="box-none" style={[s.bannerWrap, { top: insets.top + 58 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Sophia " + latest.version + " is available. See what's new"} onPress={requestUpdateSheet} style={[s.banner, { backgroundColor: dark ? colors.paper : "#FFFEFC", borderColor: colors.line }]}>
        <Ionicons name="sparkles" size={16} color={colors.purple} />
        <Text numberOfLines={1} style={[s.bannerText, { color: colors.ink }]}>{t("appUpdateUi.sophia")}{" "}{latest.version}{" "}{t("appUpdateUi.isAvailable")}</Text>
        <Text style={[s.bannerAction, { color: colors.purple }]}>{t("appUpdateUi.whatSNew")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("appUpdateUi.dismissUpdateReminder")} hitSlop={10} onPress={() => void hideUpdateBanner()} style={{ paddingLeft: 4 }}>
          <Ionicons name="close" size={17} color={colors.muted} />
        </Pressable>
      </Pressable>
    </View> : null}
    <Modal visible={sheetOpen && state.status === "available" && !!latest} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)} statusBarTranslucent>
      <Pressable style={[s.scrim, { backgroundColor: colors.scrim }]} onPress={() => setSheetOpen(false)} accessibilityLabel={t("app.close")} />
      <View style={[s.sheet, { backgroundColor: dark ? colors.paper : "#FFFEFC", paddingBottom: insets.bottom + 18 }]}>
        <View style={[s.handle, { backgroundColor: colors.line }]} />
        <View style={s.sheetHead}>
          <View style={[s.icon, { backgroundColor: colors.lilac }]}><Ionicons name="sparkles" size={22} color={colors.purple} /></View>
          <View style={{ flex: 1 }}>
            <Text style={[s.sheetTitle, { color: colors.ink }]}>{t("appUpdateUi.whatSNewIn")}</Text>
            <Text style={[s.sheetMeta, { color: colors.muted }]}>{latest ? "Version " + latest.version + " · build " + latest.build : ""}</Text>
          </View>
        </View>
        <ScrollView style={{ maxHeight: 280 }}>{notesOf(state).map((note, i) => <Note key={i} text={note} />)}</ScrollView>
        <Pressable accessibilityRole="button" onPress={() => { setSheetOpen(false); void openDownload(latest); }} style={[s.primary, { backgroundColor: colors.purple }]}>
          <Ionicons name="download-outline" size={18} color="#fff" /><Text style={s.primaryText}>{t("appUpdateUi.update")}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => { setSheetOpen(false); void dismissUpdate(); }} style={s.later}>
          <Text style={[s.laterText, { color: colors.muted }]}>{t("appUpdateUi.later")}</Text>
        </Pressable>
      </View>
    </Modal>
  </>;
}

function Note({ text }: { text: string }) {
  const colors = useColors();
  return <View style={s.note}><View style={[s.dot, { backgroundColor: colors.purple }]} /><Text style={[s.noteText, { color: colors.ink }]}>{text}</Text></View>;
}

/** You → Check for updates, with the installed version underneath. */
export function CheckForUpdatesRow() {
  const sc = useScreenColors();
  const state = useUpdateState();
  const [message, setMessage] = useState<string | null>(null);
  async function check() {
    setMessage(null);
    const next = await checkForUpdate("manual");
    if (next.error) setMessage(next.error);
    else if (next.status === "current") setMessage(t("appUpdateUi.youReOnThe"));
    else requestUpdateSheet();
  }
  const available = state.status !== "current" && state.latest;
  const meta = message ?? (available && state.latest ? "Sophia " + state.latest.version + " is ready · tap to see what's new" : installedLabel(state.installed));
  return <Pressable accessibilityRole="button" accessibilityLabel={t("appUpdateUi.checkForUpdates")} style={({ pressed }) => [row.settingRow, { borderBottomColor: sc.separator }, pressed && { backgroundColor: sc.pressed }]} onPress={() => available ? requestUpdateSheet() : void check()}>
    <View style={[row.settingIcon, { backgroundColor: sc.iconTile }]}><Ionicons name={available ? "arrow-up-circle" : "cloud-download-outline"} size={18} color={sc.icon} /></View>
    <View style={{ flex: 1 }}>
      <Text style={[row.settingTitle, { color: sc.ink }]}>{t("appUpdateUi.checkForUpdates")}</Text>
      <Text style={[row.settingMeta, { color: sc.secondary }, available ? { color: sc.accent, fontWeight: "600" } : null]}>{meta}</Text>
    </View>
    {state.checking ? <ActivityIndicator size="small" color={sc.accent} /> : available ? <Pressable accessibilityRole="button" onPress={() => void openDownload(state.latest)} hitSlop={8}><Text style={[s.bannerAction, { color: sc.accent }]}>{t("appUpdateUi.update")}</Text></Pressable> : <Ionicons name="refresh" size={17} color={sc.chevron} />}
  </Pressable>;
}


const row = StyleSheet.create({
  settingRow: { minHeight: 72, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#E6E3EA", flexDirection: "row", alignItems: "center", gap: 12 },
  settingIcon: { width: 39, height: 39, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  settingTitle: { fontSize: 15, fontWeight: "600", color: "#1B1830" },
  settingMeta: { fontSize: 12.5, marginTop: 2, color: "#6F6A85" },
});

const s = StyleSheet.create({
  scrim: { flex: 1 },
  sheet: { borderTopStartRadius: 28, borderTopEndRadius: 28, paddingHorizontal: 22, paddingTop: 10, gap: 12 },
  handle: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, marginBottom: 6 },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  sheetTitle: { fontSize: 19, fontWeight: "700" },
  sheetMeta: { fontSize: 13, marginTop: 2 },
  note: { flexDirection: "row", gap: 10, paddingVertical: 6, alignItems: "flex-start" },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  noteText: { flex: 1, fontSize: 15, lineHeight: 21 },
  primary: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", borderRadius: 16, paddingVertical: 14, alignSelf: "stretch", marginTop: 6 },
  primaryText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  later: { alignItems: "center", paddingVertical: 8 },
  laterText: { fontSize: 15, fontWeight: "600" },
  bannerWrap: { position: "absolute", left: 16, right: 16, zIndex: 50 },
  banner: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10, elevation: 4, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  bannerText: { flex: 1, fontSize: 13.5, fontWeight: "600" },
  bannerAction: { fontSize: 13, fontWeight: "700" },
  block: { flex: 1, alignItems: "center", paddingHorizontal: 28, gap: 14 },
  bigIcon: { width: 84, height: 84, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  blockTitle: { fontSize: 24, fontWeight: "800" },
  blockText: { fontSize: 15, lineHeight: 22, textAlign: "center" },
  small: { fontSize: 12 },
});
