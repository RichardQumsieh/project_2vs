import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { AppState, Keyboard, StyleSheet, Text, View } from "react-native";
import { appLockEnabled } from "../../frontend/lib/app-lock-policy";
import { bootstrapDevice, isUnlocked, lockDevice } from "../../frontend/lib/session";
import {
  asActivityState,
  createLockController,
  currentLockDelayMs,
  externalActivityActive,
  subscribeAppLockSetting,
  subscribeExternalActivity,
} from "./app-lock";
import { wipeDecryptedCache } from "./media-cache";
import { useColors } from "./theme";
import { ActionButton, Input, Notice } from "./ui";
import { t } from "./i18n";

/**
 * The optional App lock. It renders nothing unless the user turned App lock ON in Settings
 * (OFF by default), so a signed-in user is never asked for a password on open, resume or chat open.
 * When it is on, it locks after the chosen delay, and the account password unlocks it again.
 */
export function AppLockGate({ onSignOut }: { onSignOut: () => void }) {
  const colors = useColors();
  const [enabled, setEnabled] = useState(appLockEnabled());
  const [locked, setLocked] = useState(() => appLockEnabled() && !isUnlocked());
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => subscribeAppLockSetting(() => {
    const next = appLockEnabled();
    setEnabled(next);
    if (!next) setLocked(false);
  }), []);

  useEffect(() => {
    if (!enabled || locked) return;
    const controller = createLockController({
      now: () => Date.now(),
      delayMs: () => currentLockDelayMs(),
      externalActivity: externalActivityActive,
      appState: () => asActivityState(AppState.currentState),
      onLock: () => {
        Keyboard.dismiss();
        void wipeDecryptedCache().catch(() => undefined);
        void lockDevice().finally(() => setLocked(true));
      },
      schedule: (lockAt, fire) => {
        const timer = setTimeout(fire, Math.max(0, lockAt - Date.now()));
        return () => clearTimeout(timer);
      },
    });
    const appState = AppState.addEventListener("change", (state) => controller.evaluate(asActivityState(state)));
    const unsubscribe = subscribeExternalActivity(() => controller.evaluate(asActivityState(AppState.currentState)));
    return () => {
      appState.remove();
      unsubscribe();
      controller.dispose();
    };
  }, [enabled, locked]);

  async function unlock() {
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      await bootstrapDevice(password);
      setPassword("");
      setLocked(false);
    } catch {
      setError(t("appLockGate.thatPasswordDidnT"));
    } finally {
      setBusy(false);
    }
  }

  if (!enabled || !locked) return null;
  return <View style={[styles.root, { backgroundColor: colors.bg }]} accessibilityViewIsModal>
    <View style={styles.icon}><Ionicons name="lock-closed" size={23} color={colors.green} /></View>
    <Text style={[styles.title, { color: colors.ink }]}>{t("appLockGate.sophiaIsLocked")}</Text>
    <Text style={[styles.copy, { color: colors.muted }]}>{t("appLockGate.appLockIsOn")}</Text>
    <Input
      label={t("accountRecovery.password")}
      value={password}
      onChangeText={setPassword}
      placeholder={t("appLockGate.yourSophiaPassword")}
      secureTextEntry
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="go"
      onSubmitEditing={() => void unlock()}
      editable={!busy}
    />
    {!!error && <Notice text={error} />}
    <ActionButton title={t("appLockGate.unlock")} icon="lock-open-outline" onPress={() => void unlock()} busy={busy} disabled={!password} />
    <ActionButton title={t("appLockGate.signOutInstead")} secondary onPress={onSignOut} />
  </View>;
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 100, elevation: 100, justifyContent: "center", paddingHorizontal: 24, gap: 15 },
  icon: { width: 52, height: 52, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(34,197,94,0.14)" },
  title: { fontFamily: "Georgia", fontSize: 26, lineHeight: 32, marginTop: 4 },
  copy: { fontSize: 14, lineHeight: 21, marginBottom: 3 },
});
