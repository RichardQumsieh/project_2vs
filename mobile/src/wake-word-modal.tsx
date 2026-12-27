/**
 * Opt-in Wake Word settings sheet ("Sophia" & "Oscar").
 *
 * - Android: enables the free, on-device Foreground Service with a persistent notification,
 *   battery-aware auto-pause, and mic + notification permission flow.
 * - iOS: honestly explains iOS's closed-app background mic restriction and offers
 *   one-tap copyable Siri Shortcut deep links + in-app hands-free mode.
 */
import { Ionicons } from "@expo/vector-icons";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { BlurView } from "expo-blur";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { GlassOrbs } from "./chat-glass";
import { appLocale } from "./i18n";
import { withAlpha } from "./color";
import { useColors, type Palette } from "./theme";
import {
  WAKE_SHORTCUT_URLS,
  getWakeWordStatus,
  startBackgroundWakeWord,
  stopBackgroundWakeWord,
  type WakeWordStatus,
} from "./wake-word";

type Props = {
  visible: boolean;
  onClose: () => void;
  onStartHandsFree: () => void;
};

export function WakeWordModal({ visible, onClose, onStartHandsFree }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";

  const [status, setStatus] = useState<WakeWordStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await getWakeWordStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    if (visible) {
      setMessage("");
      setCopied(null);
      void refresh();
    }
  }, [visible, refresh]);

  const toggleAndroidWakeWord = async (nextEnabled: boolean) => {
    setBusy(true);
    setMessage("");
    try {
      if (!nextEnabled) {
        await stopBackgroundWakeWord();
        setMessage("Background wake-word listener stopped.");
        await refresh();
        return;
      }
      const mic = await requestRecordingPermissionsAsync();
      if (!mic.granted) {
        setMessage("Microphone permission is needed so Android can hear 'Sophia' or 'Oscar'.");
        return;
      }
      try {
        await Notifications.requestPermissionsAsync();
      } catch {
        // Notification permission is optional on older Android versions
      }
      const res = await startBackgroundWakeWord();
      if (!res.ok) {
        setMessage(res.error ?? "Could not start the wake-word listener.");
      } else {
        setMessage(ar
          ? "يستمع الآن إلى «صوفيا» أو «أوسكار» على هاتفك. يبقى إشعار دائم ظاهرًا مع زر إيقاف."
          : "Listening on this phone for 'Sophia' or 'Oscar'. A persistent notification stays visible with a Stop button.");
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const copyShortcut = async (label: string, url: string) => {
    await Clipboard.setStringAsync(url);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopied(label);
  };

  const isIos = Platform.OS === "ios";
  const ar = appLocale() === "ar";
  const rtlText = ar ? ({ textAlign: "right", writingDirection: "rtl" } as const) : null;
  const running = status?.running ?? false;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <BlurView pointerEvents="none" intensity={56} tint={tint} style={StyleSheet.absoluteFill} />
          <GlassOrbs variant={0} />
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Ionicons name="mic-circle-outline" size={22} color={colors.purple} />
              <Text style={styles.title}>Wake Words: “Sophia” & “Oscar”</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close wake word settings"
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color={colors.ink} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {!isIos ? (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.cardTitle, rtlText]}>{ar ? "كلمة التنبيه في الخلفية" : "Background wake word"}</Text>
                    <Text style={[styles.cardSub, rtlText]}>
                      {ar
                        ? "قل «صوفيا» أو «أوسكار» لبدء محادثة صوتية. عندما يكون التطبيق مفتوحًا ينتقل مباشرة إلى الاستماع. وعندما يكون مغلقًا قد يعرض أندرويد إشعار «اضغط للتحدث» بدل فتح التطبيق."
                        : "Say “Sophia” or “Oscar” to start a voice conversation. While the app is open it goes straight into listening. When the app is closed, Android may show a “tap to talk” notification instead of opening the app."}
                    </Text>
                  </View>
                  <Switch
                    value={running}
                    disabled={busy || !status?.nativeAvailable}
                    onValueChange={(val) => void toggleAndroidWakeWord(val)}
                    trackColor={{ false: colors.line, true: withAlpha(colors.purple, 0.55) }}
                    thumbColor={running ? colors.purple : colors.paper}
                  />
                </View>

                <View style={styles.metaList}>
                  <Text style={[styles.metaItem, rtlText]}>{ar ? "• على الجهاز فقط: يتم التعرّف على الاسم داخل هاتفك، ولا يُرسل أي صوت إلى السحابة ولا تُستهلك أي أرصدة." : "• On-device only: the name is recognized on your phone. No audio goes to the cloud and no credits are used."}</Text>
                  <Text style={[styles.metaItem, rtlText]}>{ar ? "• يعرض إشعارًا دائمًا طوال مدة الاستماع، مع زر إيقاف بضغطة واحدة." : "• Needs a persistent notification, which stays visible while it listens and has a one-tap Stop button."}</Text>
                  <Text style={[styles.metaItem, rtlText]}>{ar ? "• بعد إعادة تشغيل الهاتف يبقى متوقفًا حتى تفتح التطبيق مرة أخرى." : "• After a reboot it stays off until you open the app again."}</Text>
                  <Text style={[styles.metaItem, rtlText]}>{ar ? "• موفّر للبطارية: يتوقف مؤقتًا تلقائيًا عندما تكون البطارية أقل من 15% أو عند تفعيل وضع توفير الطاقة." : "• Battery-aware: automatically pauses below 15% battery or when Battery Saver is enabled."}</Text>
                  {status && !status.nativeAvailable ? (
                    <Text style={[styles.metaItem, { color: colors.amber }]}>
                      • Native wake-word module is not bundled in this build yet — rebuild the Android APK to activate background listening.
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>iOS background wake-word limit</Text>
                <Text style={styles.cardSub}>
                  iOS does not allow third-party apps to run continuous background microphone listening while closed. Instead, you can use Siri Shortcuts to launch straight into voice chat, or use Hands-Free mode while the app is open.
                </Text>
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Quick Voice Shortcuts (Siri / Deep Links)</Text>
              <Text style={styles.cardSub}>
                Create a Shortcut that opens either URL to jump straight into hands-free voice chat with Sophia or Oscar:
              </Text>
              <View style={styles.shortcutRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void copyShortcut("Sophia", WAKE_SHORTCUT_URLS.sophia)}
                  style={({ pressed }) => [styles.shortcutBtn, pressed && { opacity: 0.75 }]}
                >
                  <Ionicons name="copy-outline" size={15} color={colors.purple} />
                  <Text style={styles.shortcutText}>
                    {copied === "Sophia" ? "Copied Sophia URL" : "Copy “Sophia” link"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void copyShortcut("Oscar", WAKE_SHORTCUT_URLS.oscar)}
                  style={({ pressed }) => [styles.shortcutBtn, pressed && { opacity: 0.75 }]}
                >
                  <Ionicons name="copy-outline" size={15} color={colors.purple} />
                  <Text style={styles.shortcutText}>
                    {copied === "Oscar" ? "Copied Oscar URL" : "Copy “Oscar” link"}
                  </Text>
                </Pressable>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => { onClose(); onStartHandsFree(); }}
              style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
            >
              <Ionicons name="headset-outline" size={18} color={colors.mineInk} />
              <Text style={styles.primaryBtnText}>Start Hands-Free Voice Now</Text>
            </Pressable>

            {message ? <Text style={styles.feedback}>{message}</Text> : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(colors: Palette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.48)",
      justifyContent: "center",
      padding: 20,
    },
    sheet: {
      borderRadius: 24,
      overflow: "hidden",
      maxHeight: "82%",
      borderWidth: 1,
      borderColor: withAlpha(colors.ink, 0.12),
      backgroundColor: colors.paper,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    headerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flex: 1,
    },
    title: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.ink,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(colors.ink, 0.08),
    },
    body: {
      padding: 16,
      gap: 12,
    },
    card: {
      borderRadius: 16,
      padding: 14,
      gap: 10,
      backgroundColor: withAlpha(colors.bg, 0.65),
      borderWidth: 1,
      borderColor: colors.line,
    },
    rowBetween: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    cardTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.ink,
    },
    cardSub: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.muted,
      marginTop: 2,
    },
    metaList: {
      gap: 4,
    },
    metaItem: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.muted,
    },
    shortcutRow: {
      flexDirection: "row",
      gap: 8,
    },
    shortcutBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 12,
      backgroundColor: withAlpha(colors.purple, 0.12),
    },
    shortcutText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.purple,
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 13,
      borderRadius: 16,
      backgroundColor: colors.purple,
    },
    primaryBtnText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.mineInk,
    },
    feedback: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.ink,
      textAlign: "center",
      paddingHorizontal: 6,
    },
  });
}
