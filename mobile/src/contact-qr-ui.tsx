import { checkGallerySavePermission } from "./gallery-permissions";
import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { captureRef } from "react-native-view-shot";
import Svg, { Path, Rect } from "react-native-svg";
import { encode } from "uqr";
import { api, ApiError, WEB_URL, type Conversation, type SessionUser } from "./api";
import { withExternalActivity } from "./app-lock";
import { contactActionLabel, contactLookupError, contactWebLink, formatContactCode, parseContactLink } from "./contact-qr";
import { PersonBadge } from "./person-badge";
import { useColors, type Palette } from "./theme";
import { t } from "./i18n";

/** A QR drawn with react-native-svg. Always dark on white with a quiet zone, so scanners read it in any theme. */
export function QrCode({ value, size, color = "#1E1A2B" }: { value: string; size: number; color?: string }) {
  const qr = useMemo(() => encode(value, { ecc: "M", border: 0 }), [value]);
  const quiet = 3;
  const total = qr.size + quiet * 2;
  const path = useMemo(() => {
    let d = "";
    qr.data.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        if (!row[x]) { x += 1; continue; }
        let end = x;
        while (end < row.length && row[end]) end += 1;
        d += `M${x + quiet} ${y + quiet}h${end - x}v1h-${end - x}z`;
        x = end;
      }
    });
    return d;
  }, [qr]);
  return <Svg width={size} height={size} viewBox={`0 0 ${total} ${total}`} accessibilityLabel={t("contactQrUi.yourContactQrCode")}>
    <Rect x={0} y={0} width={total} height={total} fill="#FFFFFF" rx={1.5} />
    <Path d={path} fill={color} />
  </Svg>;
}

type SheetProps = {
  visible: boolean;
  profile: SessionUser;
  onClose: () => void;
  onScan: () => void;
};

/** "My QR code": avatar, name, themed card, share, save as image, copy link, reset, scan. */
export function MyQrSheet({ visible, profile, onClose, onScan }: SheetProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const [code, setCode] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"" | "share" | "save" | "reset">("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const result = await api.myContactInvite();
      setCode(result.code);
      setLink(result.url || contactWebLink(result.code, WEB_URL));
    } catch (e) {
      const status = e instanceof ApiError ? e.status : -1;
      setError(status === 404 ? t("contactQrUi.qrCodesNeedThe") : e instanceof Error ? e.message : t("contactQrUi.couldnTLoadYour"));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (visible) { setNotice(""); void load(); }
  }, [visible, load]);

  const name = profile.displayName || profile.username;

  async function capture(): Promise<string> {
    return (captureRef as (target: unknown, options: Record<string, unknown>) => Promise<string>)(cardRef.current, { format: "png", quality: 1, result: "tmpfile" });
  }

  async function shareImage() {
    if (!link) return;
    setBusy("share"); setNotice("");
    try {
      const uri = await capture();
      if (await Sharing.isAvailableAsync()) {
        await withExternalActivity(() => Sharing.shareAsync(uri, { mimeType: "image/png", dialogTitle: "Share my Sophia QR code" }));
      } else {
        await Share.share({ message: `Add me on Sophia: ${link}` });
      }
    } catch {
      try { await Share.share({ message: `Add me on Sophia: ${link}` }); } catch { setNotice(t("contactQrUi.couldnTShareRight")); }
    } finally { setBusy(""); }
  }

  async function saveImage() {
    setBusy("save"); setNotice("");
    try {
      const uri = await capture();
      const permission = await checkGallerySavePermission(() => withExternalActivity(() => requestPermissionsAsync(true)));
      if (!permission.granted) { setNotice(t("contactQrUi.allowPhotoAccessTo")); return; }
      await Asset.create(uri);
      setNotice(t("contactQrUi.savedToYourPhotos"));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch {
      setNotice(t("contactQrUi.couldnTSaveThe"));
    } finally { setBusy(""); }
  }

  async function copyLink() {
    if (!link) return;
    await Clipboard.setStringAsync(link).catch(() => undefined);
    setNotice(t("contactQrUi.linkCopied"));
  }

  function confirmReset() {
    Alert.alert(t("contactQrUi.resetYourQrCode"), t("contactQrUi.yourCurrentQrCode"), [
      { text: t("app.cancel"), style: "cancel" },
      { text: t("contactQrUi.reset"), style: "destructive", onPress: () => void reset() },
    ]);
  }

  async function reset() {
    setBusy("reset"); setNotice("");
    try {
      const result = await api.resetContactInvite();
      setCode(result.code);
      setLink(result.url || contactWebLink(result.code, WEB_URL));
      setNotice(t("contactQrUi.yourQrCodeWas"));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : t("contactQrUi.couldnTResetYour"));
    } finally { setBusy(""); }
  }

  return <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose} statusBarTranslucent>
    <View style={[styles.scrim, { backgroundColor: colors.scrim || "rgba(20,16,30,0.45)" }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t("app.close")} />
      <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={[styles.handle, { backgroundColor: colors.line }]} />
        <View style={styles.header}>
          <View><Text style={[styles.eyebrow, { color: colors.muted }]}>{t("contactQrUi.addMeOnSophia")}</Text><Text style={[styles.title, { color: colors.ink }]}>{t("app.myQrCode")}</Text></View>
          <IconButton icon="close" label={t("app.close")} colors={colors} onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ alignItems: "center", paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
          {loading && !code ? <View style={styles.center}><ActivityIndicator color={colors.purple} /></View>
            : error ? <View style={styles.center}><Text style={[styles.body, { color: colors.muted, textAlign: "center" }]}>{error}</Text><Pressable onPress={() => void load()} style={[styles.pill, { borderColor: colors.line }]}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("app.tryAgain")}</Text></Pressable></View>
            : code && link ? <>
              <View ref={cardRef} collapsable={false} style={[styles.card, { backgroundColor: colors.purpleDark }]}>
                <View style={[styles.cardGlow, { backgroundColor: colors.purple }]} />
                <View style={[styles.avatarRing, { borderColor: "rgba(255,255,255,0.55)" }]}><PersonBadge person={profile} size={64} /></View>
                <Text style={styles.cardName} numberOfLines={1}>{name}</Text>
                <Text style={styles.cardHandle}>@{profile.username}</Text>
                <View style={styles.qrWrap}><QrCode value={link} size={212} /></View>
                <Text style={styles.cardCode}>{formatContactCode(code)}</Text>
                <Text style={styles.cardFoot}>{t("contactQrUi.scanWithSophiaTo")}</Text>
              </View>
              <View style={styles.actions}>
                <ActionTile icon="scan-outline" label={t("contactQrUi.scan")} colors={colors} primary onPress={onScan} />
                <ActionTile icon="share-social-outline" label={t("contactQrUi.share")} colors={colors} busy={busy === "share"} onPress={() => void shareImage()} />
                <ActionTile icon="download-outline" label={t("contactQrUi.save")} colors={colors} busy={busy === "save"} onPress={() => void saveImage()} />
                <ActionTile icon="link-outline" label={t("contactQrUi.copyLink")} colors={colors} onPress={() => void copyLink()} />
              </View>
              {notice ? <Text style={[styles.notice, { color: colors.muted }]}>{notice}</Text> : null}
              <Pressable accessibilityRole="button" onPress={confirmReset} disabled={busy === "reset"} style={styles.reset}>
                {busy === "reset" ? <ActivityIndicator color={colors.muted} /> : <><Ionicons name="refresh-outline" size={15} color={colors.muted} /><Text style={[styles.resetText, { color: colors.muted }]}>{t("contactQrUi.resetMyCode")}</Text></>}
              </Pressable>
            </> : null}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

function IconButton({ icon, label, colors, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; colors: Palette; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.iconBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}><Ionicons name={icon} size={19} color={colors.ink} /></Pressable>;
}

function ActionTile({ icon, label, colors, onPress, primary, busy }: { icon: keyof typeof Ionicons.glyphMap; label: string; colors: Palette; onPress: () => void; primary?: boolean; busy?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={busy} style={({ pressed }) => [styles.tile, { backgroundColor: primary ? colors.purple : colors.paper, borderColor: primary ? colors.purple : colors.line }, pressed && { opacity: 0.8 }]}>
    {busy ? <ActivityIndicator color={primary ? "#fff" : colors.purple} /> : <Ionicons name={icon} size={21} color={primary ? "#fff" : colors.purple} />}
    <Text style={[styles.tileText, { color: primary ? "#fff" : colors.ink }]}>{label}</Text>
  </Pressable>;
}

type PreviewState =
  | { kind: "loading"; code: string }
  | { kind: "ready"; code: string; user: { id: string; username: string; displayName: string | null; avatarUrl: string | null }; self: boolean; conversationId: string | null }
  | { kind: "error"; code: string; message: string };

/** Full-screen QR scanner with permission prompt, then the person's preview card and Add. */
export function QrScanner({ visible, cookie, onClose, onOpenConversation, onShowMyCode }: { visible: boolean; cookie: string; onClose: () => void; onOpenConversation: (conversation: Conversation) => void; onShowMyCode?: () => void }) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [hint, setHint] = useState("");
  const lock = useRef(false);
  const asked = useRef(false);

  useEffect(() => {
    if (!visible) { setPreview(null); setHint(""); setAddError(""); lock.current = false; asked.current = false; return; }
    if (permission && !permission.granted && permission.canAskAgain && !asked.current) {
      asked.current = true;
      void withExternalActivity(() => requestPermission());
    }
  }, [visible, permission, requestPermission]);

  const lookup = useCallback(async (code: string) => {
    setPreview({ kind: "loading", code });
    setAddError("");
    try {
      const result = await api.resolveContactInvite(code);
      setPreview({ kind: "ready", code, user: result.user, self: result.self, conversationId: result.conversationId });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : -1;
      setPreview({ kind: "error", code, message: status === 404 && e instanceof ApiError && /not found/i.test(e.message) ? t("contactQrUi.qrCodesNeedThe2") : contactLookupError(status, e instanceof Error ? e.message : undefined) });
    }
  }, []);

  const onScanned = useCallback(({ data }: { data: string }) => {
    if (lock.current || preview) return;
    const code = parseContactLink(data);
    if (!code) { setHint(t("contactQrUi.thatIsnTA")); return; }
    lock.current = true;
    setHint("");
    void lookup(code);
  }, [lookup, preview]);

  function scanAgain() {
    lock.current = false;
    setPreview(null);
    setAddError("");
  }

  async function add() {
    if (!preview || preview.kind !== "ready" || preview.self) return;
    setAdding(true); setAddError("");
    try {
      let conversation: Conversation;
      if (preview.conversationId) {
        const list = await api.conversations(cookie);
        const found = list.conversations.find((row) => row.id === preview.conversationId);
        conversation = found ?? (await api.addByContactInvite(preview.code)).conversation;
      } else {
        conversation = (await api.addByContactInvite(preview.code)).conversation;
      }
      onClose();
      onOpenConversation(conversation);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : -1;
      setAddError(contactLookupError(status, e instanceof Error ? e.message : undefined));
    } finally { setAdding(false); }
  }

  const granted = Boolean(permission?.granted);
  return <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
    <View style={styles.scanRoot}>
      {granted ? <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={preview ? undefined : onScanned} /> : null}
      <View style={[styles.scanTop, { paddingTop: insets.top + 10 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("contactQrUi.closeScanner")} onPress={onClose} style={styles.scanIcon}><Ionicons name="close" size={24} color="#fff" /></Pressable>
        <Text style={styles.scanTitle}>{t("app.scanAQrCode")}</Text>
        {onShowMyCode ? <Pressable accessibilityRole="button" accessibilityLabel={t("app.myQrCode")} onPress={onShowMyCode} style={styles.scanIcon}><Ionicons name="qr-code-outline" size={22} color="#fff" /></Pressable> : <View style={styles.scanIcon} />}
      </View>
      {!granted ? <View style={styles.permission}>
        <Ionicons name="camera-outline" size={44} color="#fff" />
        <Text style={styles.permissionTitle}>{t("contactQrUi.cameraAccessNeeded")}</Text>
        <Text style={styles.permissionText}>{t("contactQrUi.sophiaUsesTheCamera")}</Text>
        {permission && !permission.canAskAgain
          ? <Pressable style={styles.permissionBtn} onPress={() => void Linking.openSettings().catch(() => undefined)}><Text style={styles.permissionBtnText}>{t("contactQrUi.openSettings")}</Text></Pressable>
          : <Pressable style={styles.permissionBtn} onPress={() => { asked.current = true; void withExternalActivity(() => requestPermission()); }}><Text style={styles.permissionBtnText}>{t("contactQrUi.allowCamera")}</Text></Pressable>}
        {onShowMyCode ? <Pressable onPress={onShowMyCode} style={{ marginTop: 14 }}><Text style={styles.linkText}>{t("contactQrUi.showMyQrCode")}</Text></Pressable> : null}
      </View> : !preview ? <View style={styles.frameWrap} pointerEvents="none">
        <View style={styles.frame}>{["tl", "tr", "bl", "br"].map((corner) => <View key={corner} style={[styles.corner, cornerStyle(corner)]} />)}</View>
        <Text style={styles.scanHint}>{hint || t("contactQrUi.pointTheCameraAt")}</Text>
      </View> : null}

      {preview ? <View style={[styles.previewWrap, { paddingBottom: insets.bottom + 18 }]}>
        <View style={styles.previewCard}>
          {preview.kind === "loading" ? <View style={styles.previewRow}><ActivityIndicator color="#6D55A5" /><Text style={styles.previewSub}>{t("contactQrUi.lookingUpThisCode")}</Text></View>
            : preview.kind === "error" ? <>
              <View style={styles.previewRow}><View style={styles.errorIcon}><Ionicons name="alert-circle-outline" size={26} color="#A65058" /></View><Text style={[styles.previewName, { flex: 1 }]}>{preview.message}</Text></View>
              <Pressable style={[styles.primaryBtn, { marginTop: 14 }]} onPress={scanAgain}><Text style={styles.primaryBtnText}>{t("contactQrUi.scanAgain")}</Text></Pressable>
            </> : <>
              <View style={styles.previewRow}>
                <PersonBadge person={preview.user} size={58} />
                <View style={{ flex: 1 }}><Text style={styles.previewName} numberOfLines={1}>{preview.user.displayName || preview.user.username}</Text><Text style={styles.previewSub}>@{preview.user.username}</Text>
                  {preview.self ? <Text style={styles.previewSub}>{t("contactQrUi.thisIsYourOwn")}</Text> : preview.conversationId ? <Text style={styles.previewSub}>{t("contactQrUi.youAlreadyHaveA")}</Text> : <Text style={styles.previewSub}>{t("contactQrUi.startAPrivateEnd")}</Text>}
                </View>
              </View>
              {addError ? <Text style={styles.addError}>{addError}</Text> : null}
              <View style={styles.previewActions}>
                <Pressable style={styles.secondaryBtn} onPress={scanAgain}><Text style={styles.secondaryBtnText}>{preview.self ? t("app.close") : t("contactQrUi.notNow")}</Text></Pressable>
                {!preview.self ? <Pressable style={[styles.primaryBtn, { flex: 1 }]} disabled={adding} onPress={() => void add()}>{adding ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>{contactActionLabel(preview)}</Text>}</Pressable> : null}
              </View>
            </>}
        </View>
      </View> : null}
      {granted && !preview && onShowMyCode ? <View style={[styles.scanBottom, { paddingBottom: insets.bottom + 20 }]}><Pressable style={styles.myCodeBtn} onPress={onShowMyCode}><Ionicons name="qr-code-outline" size={18} color="#fff" /><Text style={styles.myCodeText}>{t("app.myQrCode")}</Text></Pressable></View> : null}
    </View>
  </Modal>;
}

function cornerStyle(corner: string) {
  const base = { position: "absolute" as const, width: 34, height: 34, borderColor: "#FFFFFF" };
  if (corner === "tl") return { ...base, top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopStartRadius: 18 };
  if (corner === "tr") return { ...base, top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopEndRadius: 18 };
  if (corner === "bl") return { ...base, bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomStartRadius: 18 };
  return { ...base, bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomEndRadius: 18 };
}

/** Shown when a contact link is opened from outside the app. */
export function ContactLinkPreview({ code, cookie, onClose, onOpenConversation }: { code: string | null; cookie: string; onClose: () => void; onOpenConversation: (conversation: Conversation) => void }) {
  const colors = useColors();
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  useEffect(() => {
    if (!code) { setPreview(null); return; }
    let live = true;
    setPreview({ kind: "loading", code }); setAddError("");
    api.resolveContactInvite(code).then((result) => { if (live) setPreview({ kind: "ready", code, user: result.user, self: result.self, conversationId: result.conversationId }); })
      .catch((e: unknown) => { if (live) setPreview({ kind: "error", code, message: contactLookupError(e instanceof ApiError ? e.status : -1, e instanceof Error ? e.message : undefined) }); });
    return () => { live = false; };
  }, [code]);

  async function add() {
    if (!preview || preview.kind !== "ready" || preview.self) return;
    setAdding(true); setAddError("");
    try {
      let conversation: Conversation | undefined;
      if (preview.conversationId) conversation = (await api.conversations(cookie)).conversations.find((row) => row.id === preview.conversationId);
      conversation ??= (await api.addByContactInvite(preview.code)).conversation;
      onClose();
      onOpenConversation(conversation);
    } catch (e) {
      setAddError(contactLookupError(e instanceof ApiError ? e.status : -1, e instanceof Error ? e.message : undefined));
    } finally { setAdding(false); }
  }

  return <Modal visible={Boolean(code)} animationType="fade" transparent onRequestClose={onClose} statusBarTranslucent>
    <View style={[styles.dialogScrim, { backgroundColor: "rgba(20,16,30,0.5)" }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t("app.close")} />
      <View style={[styles.dialog, { backgroundColor: colors.paper }]}>
        <Text style={[styles.eyebrow, { color: colors.muted }]}>{t("contactQrUi.contactLink")}</Text>
        {!preview || preview.kind === "loading" ? <View style={[styles.previewRow, { marginTop: 14 }]}><ActivityIndicator color={colors.purple} /><Text style={{ color: colors.muted }}>{t("contactQrUi.lookingUpThisCode")}</Text></View>
          : preview.kind === "error" ? <Text style={[styles.dialogText, { color: colors.ink }]}>{preview.message}</Text>
          : <>
            <View style={[styles.previewRow, { marginTop: 14 }]}>
              <PersonBadge person={preview.user} size={58} />
              <View style={{ flex: 1 }}><Text style={[styles.previewName, { color: colors.ink }]} numberOfLines={1}>{preview.user.displayName || preview.user.username}</Text><Text style={[styles.previewSub, { color: colors.muted }]}>@{preview.user.username}</Text></View>
            </View>
            <Text style={[styles.dialogText, { color: colors.muted }]}>{preview.self ? t("contactQrUi.thisIsYourOwn2") : preview.conversationId ? t("contactQrUi.youAlreadyHaveA") : t("contactQrUi.addThemToStart")}</Text>
          </>}
        {addError ? <Text style={styles.addError}>{addError}</Text> : null}
        <View style={styles.previewActions}>
          <Pressable style={[styles.secondaryBtn, { borderColor: colors.line }]} onPress={onClose}><Text style={[styles.secondaryBtnText, { color: colors.ink }]}>{preview?.kind === "ready" && !preview.self ? t("contactQrUi.notNow") : t("app.close")}</Text></Pressable>
          {preview?.kind === "ready" && !preview.self ? <Pressable style={[styles.primaryBtn, { flex: 1, backgroundColor: colors.purple }]} disabled={adding} onPress={() => void add()}>{adding ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryBtnText}>{contactActionLabel(preview)}</Text>}</Pressable> : null}
        </View>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "94%", borderTopStartRadius: 30, borderTopEndRadius: 30, paddingHorizontal: 20, paddingTop: 10 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1.6 },
  title: { fontFamily: "Georgia", fontSize: 24, marginTop: 3 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  center: { minHeight: 260, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 20 },
  body: { fontSize: 14, lineHeight: 20 },
  pill: { paddingHorizontal: 18, paddingVertical: 9, borderRadius: 18, borderWidth: 1 },
  card: { width: 300, borderRadius: 28, paddingTop: 22, paddingBottom: 18, alignItems: "center", overflow: "hidden" },
  cardGlow: { position: "absolute", width: 260, height: 260, borderRadius: 130, top: -150, right: -90, opacity: 0.55 },
  avatarRing: { padding: 3, borderRadius: 40, borderWidth: 2, backgroundColor: "#fff" },
  cardName: { color: "#fff", fontSize: 19, fontWeight: "800", marginTop: 10, maxWidth: 260 },
  cardHandle: { color: "rgba(255,255,255,0.75)", fontSize: 13, marginTop: 2 },
  qrWrap: { marginTop: 16, padding: 10, borderRadius: 22, backgroundColor: "#fff" },
  cardCode: { color: "#fff", fontSize: 14, fontWeight: "700", letterSpacing: 2, marginTop: 12 },
  cardFoot: { color: "rgba(255,255,255,0.72)", fontSize: 11, marginTop: 4 },
  actions: { flexDirection: "row", gap: 8, marginTop: 18, alignSelf: "stretch" },
  tile: { flex: 1, minHeight: 66, borderRadius: 18, borderWidth: 1, alignItems: "center", justifyContent: "center", gap: 5 },
  tileText: { fontSize: 11, fontWeight: "700" },
  notice: { fontSize: 12, marginTop: 12, textAlign: "center" },
  reset: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 14, padding: 8 },
  resetText: { fontSize: 12, fontWeight: "600" },
  scanRoot: { flex: 1, backgroundColor: "#05060F" },
  scanTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 10 },
  scanIcon: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" },
  scanTitle: { color: "#fff", fontSize: 16, fontWeight: "700" },
  permission: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 36 },
  permissionTitle: { color: "#fff", fontSize: 19, fontWeight: "800", marginTop: 14 },
  permissionText: { color: "rgba(255,255,255,0.72)", fontSize: 13, textAlign: "center", marginTop: 6, lineHeight: 19 },
  permissionBtn: { marginTop: 20, backgroundColor: "#6D55A5", paddingHorizontal: 24, paddingVertical: 12, borderRadius: 22 },
  permissionBtnText: { color: "#fff", fontWeight: "800" },
  linkText: { color: "#C9BCEB", fontWeight: "700" },
  frameWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  frame: { width: 250, height: 250 },
  corner: {},
  scanHint: { color: "#fff", fontSize: 13, marginTop: 26, textAlign: "center", paddingHorizontal: 30 },
  scanBottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  myCodeBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.16)" },
  myCodeText: { color: "#fff", fontWeight: "700" },
  previewWrap: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 14 },
  previewCard: { backgroundColor: "#fff", borderRadius: 26, padding: 18 },
  previewRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  previewName: { color: "#272433", fontSize: 17, fontWeight: "800" },
  previewSub: { color: "#898592", fontSize: 12, marginTop: 2 },
  errorIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: "#F8EAEB", alignItems: "center", justifyContent: "center" },
  addError: { color: "#A65058", fontSize: 12, marginTop: 10 },
  previewActions: { flexDirection: "row", gap: 10, marginTop: 16 },
  primaryBtn: { flex: 1, minHeight: 48, borderRadius: 24, backgroundColor: "#6D55A5", alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  primaryBtnText: { color: "#fff", fontWeight: "800", fontSize: 15 },
  secondaryBtn: { minHeight: 48, borderRadius: 24, borderWidth: 1, borderColor: "#ECE9EF", alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  secondaryBtnText: { color: "#272433", fontWeight: "700" },
  dialogScrim: { flex: 1, alignItems: "center", justifyContent: "center", padding: 22 },
  dialog: { width: "100%", maxWidth: 380, borderRadius: 26, padding: 20 },
  dialogText: { fontSize: 13, lineHeight: 19, marginTop: 12 },
});

