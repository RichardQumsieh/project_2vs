import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import React, { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, api } from "./api";
import { useColors } from "./theme";
import { useScreenColors } from "./screen-colors";
import { ActionButton, C, Card, Input, Notice } from "./ui";
import { t, dirIcon } from "./i18n";
import { linkColor } from "./theme-controls";

/** Email-send failures from the server, by code: "not set up" vs "set up wrong" vs "try again later". */
export function mailErrorText(caught: unknown): string | null {
  const code = caught instanceof ApiError ? caught.code : undefined;
  if (code === "mail_off") return t("accountRecovery.mailOff");
  if (code === "mail_misconfigured") return t("accountRecovery.mailMisconfigured");
  if (code === "send_failed") return t("accountRecovery.mailTemporary");
  return null;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof ApiError || error instanceof Error ? error.message : fallback;
}

const HISTORY_WARNING = "Heads up: after a reset, older encrypted history can only be reopened with your history recovery code (the one shown when you created the account). Without it, that history cannot be recovered by anyone.";

/** Forgot password: emailed 6-digit code, or an offline recovery code when there is no email. */
export function ForgotPasswordModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const colors = useColors();
  const [step, setStep] = useState<"request" | "code" | "recovery" | "done">("request");
  const [identifier, setIdentifier] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const close = () => {
    setStep("request"); setIdentifier(""); setEmailCode(""); setRecoveryCode(""); setCode(""); setPassword(""); setConfirm(""); setError(""); setInfo("");
    onClose();
  };

  async function run(action: () => Promise<void>) {
    setBusy(true); setError("");
    try { await action(); } catch (caught) { setError(errorText(caught, "That didn\u2019t work. Try again.")); } finally { setBusy(false); }
  }

  const request = () => run(async () => {
    const result = await api.forgotPassword(identifier.trim());
    setInfo(result.message);
    setStep("code");
  });
  const resetWithEmailCode = () => run(async () => {
    if (password !== confirm) throw new Error("Your passwords do not match.");
    await api.resetPassword({ identifier: identifier.trim(), emailCode: emailCode.replace(/\s/g, ""), code: code.trim(), password, passwordConfirm: confirm });
    setStep("done");
  });
  const resetWithRecovery = () => run(async () => {
    if (password !== confirm) throw new Error("Your passwords do not match.");
    await api.resetPasswordWithRecoveryCode({ identifier: identifier.trim(), recoveryCode: recoveryCode.trim(), code: code.trim(), password, passwordConfirm: confirm });
    setStep("done");
  });

  const link = (label: string, next: "request" | "code" | "recovery") => (
    <Pressable onPress={() => { setStep(next); setError(""); }} style={styles.link}><Text style={[styles.linkText, { color: linkColor(colors) }]}>{label}</Text></Pressable>
  );

  return <Modal visible={visible} animationType="slide" onRequestClose={close}>
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.bg }]}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.ink }]}>{step === "done" ? t("accountRecovery.passwordChanged") : t("accountRecovery.resetYourPassword")}</Text>
          <Pressable accessibilityLabel={t("app.close")} onPress={close} hitSlop={10}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
        </View>
        {step === "request" && <>
          <Text style={[styles.copy, { color: colors.muted }]}>{t("accountRecovery.enterYourEmailOr")}</Text>
          <Input label={t("accountRecovery.emailOrUsername")} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoCorrect={false} editable={!busy} />
          {!!error && <Notice text={error} />}
          <ActionButton title={t("accountRecovery.sendResetCode")} icon="mail-outline" onPress={request} busy={busy} disabled={identifier.trim().length < 3} />
          {link("I already have a code", "code")}
          {link("Use a recovery code instead", "recovery")}
        </>}
        {(step === "code" || step === "recovery") && <>
          {!!info && step === "code" && <Notice tone="info" text={info} />}
          <Text style={[styles.copy, { color: colors.muted }]}>{step === "code" ? t("accountRecovery.enterTheCodeFrom") : t("accountRecovery.enterOneRecoveryCode")}</Text>
          <Input label={t("accountRecovery.emailOrUsername")} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoCorrect={false} editable={!busy} />
          {step === "code"
            ? <Input label={t("accountRecovery.6DigitCodeFrom")} value={emailCode} onChangeText={setEmailCode} keyboardType="number-pad" maxLength={7} editable={!busy} />
            : <Input label={t("accountRecovery.recoveryCode")} value={recoveryCode} onChangeText={setRecoveryCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} editable={!busy} />}
          <Input label={t("accountRecovery.authenticatorOrRecoveryCode")} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={40} editable={!busy} />
          <Input label={t("accountRecovery.newPassword")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" editable={!busy} />
          <Input label={t("accountRecovery.confirmNewPassword")} value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" editable={!busy} />
          <Notice tone="info" text={HISTORY_WARNING} />
          {!!error && <Notice text={error} />}
          <ActionButton title={t("accountRecovery.resetPassword")} icon="key-outline" onPress={step === "code" ? resetWithEmailCode : resetWithRecovery} busy={busy} disabled={!identifier || !password || !code} />
          {step === "code" ? link("Use a recovery code instead", "recovery") : link("Use an emailed code instead", "request")}
        </>}
        {step === "done" && <>
          <Notice tone="success" text={t("accountRecovery.yourPasswordWasChanged")} />
          <Text style={[styles.copy, { color: colors.muted }]}>{t("accountRecovery.signInWithThe")}</Text>
          <ActionButton title={t("accountRecovery.backToSignIn")} icon={dirIcon("arrow-forward")} onPress={close} />
        </>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

type Info = Awaited<ReturnType<typeof api.securityInfo>>;
const PREFS: { value: Info["emailPrefs"]; label: string; hint: string }[] = [
  { value: "off", label: t("accountRecovery.onlyAccountSecurity"), hint: t("accountRecovery.noFriendlyEmailsAt") },
  { value: "essential", label: t("accountRecovery.essentialUpdates"), hint: t("accountRecovery.aWelcomeNoteAnd") },
  { value: "all", label: t("accountRecovery.friendlyNudgesDigest"), hint: t("accountRecovery.plusARareNudge") },
];

function EmailSecurityScreen({ cookie, onClose }: { cookie: string; onClose: () => void }) {
  const colors = useColors();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try { setInfo(await api.securityInfo(cookie)); } catch (caught) { setError(errorText(caught, "Couldn\u2019t load your settings.")); }
  }, [cookie]);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (caught) { setError(mailErrorText(caught) ?? errorText(caught, "That didn\u2019t work. Try again.")); } finally { setBusy(false); }
  }

  const verified = Boolean(info?.emailVerified && !info?.pendingEmail);
  return <SafeAreaView style={[styles.screen, { backgroundColor: colors.bg }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.ink }]}>{t("accountRecovery.emailRecovery")}</Text>
        <Pressable accessibilityLabel={t("app.close")} onPress={onClose} hitSlop={10}><Ionicons name="close" size={24} color={colors.ink} /></Pressable>
      </View>
      {!info ? (error ? <Notice text={error} /> : <Text style={{ color: colors.muted }}>{t("accountRecovery.loading")}</Text>) : <>
        <Text style={[styles.copy, { color: colors.muted }]}>{t("accountRecovery.aVerifiedEmailLets")}</Text>
        <Card style={{ gap: 12 }}>
          <Text style={[styles.label, { color: colors.ink }]}>{info.pendingEmail ?? info.email}</Text>
          <Text style={{ color: verified ? (colors.scheme === "dark" ? colors.green : C.green) : (colors.scheme === "dark" ? colors.red : C.red), fontWeight: "700" }}>{verified ? t("accountRecovery.verified") : t("accountRecovery.notVerified")}</Text>
          {!info.mailAvailable && <Notice tone="info" text={t("accountRecovery.emailIsnTSet")} />}
          {info.mailAvailable && (!verified || changing) && <>
            {changing && <Input label={t("accountRecovery.newEmail")} value={newEmail} onChangeText={setNewEmail} autoCapitalize="none" keyboardType="email-address" editable={!busy} />}
            <ActionButton title={t("accountRecovery.sendCode")} icon="mail-outline" busy={busy} disabled={changing && !newEmail.includes("@")} onPress={() => run(async () => {
              const result = await api.requestEmailVerification(changing ? newEmail.trim() : undefined, cookie);
              setSent(true); setNotice("We sent a 6-digit code to " + result.sentTo + ".");
              await load();
            })} />
            {sent && <>
              <Input label={t("accountRecovery.6DigitCode")} value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" maxLength={6} editable={!busy} />
              <ActionButton title={t("accountRecovery.verify")} icon="checkmark" busy={busy} disabled={code.length !== 6} onPress={() => run(async () => {
                await api.verifyEmail(code, cookie);
                setSent(false); setCode(""); setChanging(false); setNewEmail(""); setNotice(t("accountRecovery.emailVerified"));
                await load();
              })} />
            </>}
          </>}
          {info.mailAvailable && verified && !changing && <Pressable onPress={() => setChanging(true)} style={styles.link}><Text style={[styles.linkText, { color: linkColor(colors) }]}>{t("accountRecovery.useADifferentEmail")}</Text></Pressable>}
        </Card>

        <Text style={[styles.label, { color: colors.ink }]}>{t("accountRecovery.emailsFromSophia")}</Text>
        {PREFS.map((option) => {
          const selected = info.emailPrefs === option.value;
          return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ selected }} disabled={busy} onPress={() => run(async () => { await api.setEmailPreferences({ emailPrefs: option.value }, cookie); await load(); })}
            style={[styles.option, { borderColor: selected ? linkColor(colors) : "rgba(128,128,160,0.3)" }]}>
            <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? linkColor(colors) : colors.muted} />
            <View style={{ flex: 1 }}><Text style={{ color: colors.ink, fontWeight: "600" }}>{option.label}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{option.hint}</Text></View>
          </Pressable>;
        })}

        <Text style={[styles.label, { color: colors.ink }]}>{t("accountRecovery.recoveryCodes")}{info.recoveryCodesRemaining}{" "}{t("accountRecovery.unused")}</Text>
        <Text style={[styles.copy, { color: colors.muted }]}>{t("accountRecovery.enterYourPasswordAnd")}</Text>
        <Input label={t("accountRecovery.password")} value={password} onChangeText={setPassword} secureTextEntry editable={!busy} />
        <Input label={t("accountRecovery.authenticatorCode")} value={totp} onChangeText={(value) => setTotp(value.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" maxLength={6} editable={!busy} />
        <ActionButton title={t("accountRecovery.generateNewCodes")} icon="refresh" busy={busy} disabled={!password || totp.length !== 6} onPress={() => run(async () => {
          const result = await api.regenerateRecoveryCodes({ password, code: totp }, cookie);
          setCodes(result.recoveryCodes); setPassword(""); setTotp("");
          await load();
        })} />
        {codes && <Card style={{ gap: 10 }}>
          <Notice tone="info" text={t("accountRecovery.saveTheseNowThey")} />
          <Text selectable style={[styles.codes, { color: colors.ink }]}>{codes.join("\n")}</Text>
          <ActionButton title={t("accountRecovery.copyCodes")} icon="copy-outline" secondary onPress={() => { void Clipboard.setStringAsync(codes.join("\n")); setNotice(t("accountRecovery.copied")); }} />
        </Card>}
        {!!notice && <Notice tone="success" text={notice} />}
        {!!error && <Notice text={error} />}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

/** You → Email & recovery. Opens its own full-screen modal so it needs no navigation changes. */
export function EmailSecurityRow({ cookie }: { cookie: string }) {
  const sc = useScreenColors();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // Tell the server our timezone so friendly emails respect quiet hours.
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timezone) void api.setEmailPreferences({ timezone }, cookie).catch(() => undefined);
  }, [cookie]);
  return <>
    <Pressable accessibilityRole="button" style={({ pressed }) => [styles.row, styles.rowBleed, pressed && { backgroundColor: sc.pressed }]} onPress={() => setOpen(true)}>
      <View style={[styles.rowIcon, { backgroundColor: sc.iconTile }]}><Ionicons name="mail-outline" size={18} color={sc.icon} /></View>
      <View style={{ flex: 1 }}><Text style={{ color: sc.ink, fontSize: 15, fontWeight: "600" }}>{t("accountRecovery.emailRecovery")}</Text><Text style={{ color: sc.secondary, fontSize: 12, marginTop: 2 }}>{t("accountRecovery.verifyYourEmailRecovery")}</Text></View>
      <Ionicons name={dirIcon("chevron-forward")} size={17} color={sc.chevron} />
    </Pressable>
    <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
      <EmailSecurityScreen cookie={cookie} onClose={() => setOpen(false)} />
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 22, gap: 16, paddingBottom: 60 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: "Georgia", fontSize: 30, letterSpacing: -1 },
  copy: { fontSize: 14, lineHeight: 21 },
  label: { fontSize: 15, fontWeight: "700" },
  link: { alignItems: "center", padding: 10 },
  linkText: { color: C.purple, fontSize: 13, fontWeight: "600" },
  option: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  codes: { fontFamily: "Courier", fontSize: 14, lineHeight: 22 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12 },
  rowBleed: { marginHorizontal: -16, paddingHorizontal: 16, minHeight: 72, gap: 12 },
  rowIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
