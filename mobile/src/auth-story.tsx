/**
 * Sign in / sign up as a short story: one calm page at a time, each with a single line of copy.
 * Pages turn with an eased slide + fade (no springs, so nothing wiggles), loading states are
 * shimmer and a breathing logo instead of spinners, and the layout is top-anchored so the keyboard
 * never makes the page jump. Email/password, 2FA, recovery codes and password reset work as before;
 * "Continue with Google" appears when the server turns it on (GET /auth/providers).
 */
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StatusBar, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { ForgotPasswordModal } from "./account-recovery";
import { api, restoreApiCookie, type AuthProviders, type SignInResult, type TotpSetup } from "./api";
import {
  firstNameOf,
  isSixDigitCode,
  nextAfterRecovery,
  nextAfterSignIn,
  passcodeModeFor,
  passcodeProblem,
  showGoogleButton,
  storyCopy,
  storyDirection,
  storyProgress,
  type AuthMethod,
  type StoryStep,
} from "./auth-story-model";
import { FloatingBackdrop, useCalmMotion } from "./floating-backdrop";
import { getGoogleIdToken, GoogleSignInCancelled, googleNativeAvailable } from "./google-auth";
import { PressableScale, useReduceMotion } from "./motion";
import { useColors, type Palette } from "./theme";
import { isRTL } from "./i18n";
import { tLegal } from "./i18n-legal";
import {
  CLOUD_SOPHIA_CONSENT_VERSION,
  CLOUD_SOPHIA_PURPOSE,
  PRIVACY_VERSION,
  TERMS_VERSION,
  validateMobileAgeGate,
  type LegalPolicySlug,
} from "./legal-policies";
import { LegalViewerModal } from "./legal-viewer-modal";
import { accentLabelColor } from "./theme-controls";
import { Card, Input, Notice } from "./ui";
import { t, dirIcon } from "./i18n";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);
const OUT_MS = 170;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

type Busy = null | "primary" | "google";

export function AuthStory({ onSignedIn }: { onSignedIn: (cookie: string, password?: string, options?: { isNewUser?: boolean }) => Promise<void> }) {
  const colors = useColors();
  const floating = colors.bg === "#070914";
  const calmMotion = useCalmMotion();
  const reduceMotion = useReduceMotion();
  const { height } = useWindowDimensions();

  const [step, setStep] = useState<StoryStep>("welcome");
  const [method, setMethod] = useState<AuthMethod | null>(null);
  const [signup, setSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [code, setCode] = useState("");
  const [totpSetup, setTotpSetup] = useState<TotpSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [codesSaved, setCodesSaved] = useState(false);
  const [dob, setDob] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);
  const [cloudAiAccepted, setCloudAiAccepted] = useState(false);
  const [viewingPolicy, setViewingPolicy] = useState<LegalPolicySlug | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleName, setGoogleName] = useState<string | null>(null);
  const [isNewAccount, setIsNewAccount] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [passcodeConfirm, setPasscodeConfirm] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [providersReady, setProvidersReady] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  // Page turn: fade + slide the current page out, swap, then ease the next one in.
  const opacity = useSharedValue(0);
  const shift = useSharedValue(18);
  const shownRef = useRef<StoryStep>("welcome");
  const turnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: reduceMotion ? 200 : 520, easing: EASE_OUT });
    shift.value = withTiming(0, { duration: reduceMotion ? 0 : 560, easing: EASE_OUT });
    return () => { if (turnTimer.current) clearTimeout(turnTimer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    const fallback = setTimeout(() => { if (live) setProvidersReady(true); }, 2500);
    api.authProviders()
      .then((value) => { if (live) setProviders(value); })
      .catch(() => undefined)
      .finally(() => { if (live) { clearTimeout(fallback); setProvidersReady(true); } });
    return () => { live = false; clearTimeout(fallback); };
  }, []);

  const go = useCallback((next: StoryStep, message = "") => {
    const from = shownRef.current;
    if (next === from) { setError(message); return; }
    const dir = storyDirection(from, next);
    if (next !== "code" && next !== "authenticator") Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    if (turnTimer.current) clearTimeout(turnTimer.current);
    const distance = reduceMotion ? 0 : 26;
    opacity.value = withTiming(0, { duration: OUT_MS, easing: EASE_IN });
    shift.value = withTiming(-dir * distance * 0.7, { duration: OUT_MS, easing: EASE_IN });
    turnTimer.current = setTimeout(() => {
      shownRef.current = next;
      setStep(next);
      setError(message);
      opacity.value = withTiming(1, { duration: reduceMotion ? 180 : 420, easing: EASE_OUT });
      shift.value = withSequence(withTiming(dir * distance, { duration: 0 }), withTiming(0, { duration: 460, easing: EASE_OUT }));
    }, OUT_MS + 10);
  }, [opacity, shift, reduceMotion]);

  const pageStyle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateX: shift.value }] }));

  const passcodeMode = passcodeModeFor(isNewAccount);
  const copy = storyCopy(step, { signup, passcodeMode, firstName: firstNameOf(googleName ?? displayName) });
  const progress = storyProgress(step, { signup, method });
  const googleOn = showGoogleButton(providers, googleNativeAvailable());

  async function finish(vaultPassword?: string, from: StoryStep = step) {
    go("arriving");
    try {
      const session = await restoreApiCookie();
      if (!session) throw new Error("Sophia signed you in but did not return a session. Please try again.");
      await onSignedIn(session, vaultPassword, { isNewUser: signup });
    } catch (caught) {
      go(from, errorText(caught));
    }
  }

  function afterSignIn(result: SignInResult, how: AuthMethod) {
    const next = nextAfterSignIn(result, how);
    if (next === "authenticator" && "setupToken" in result) {
      setTotpSetup(result);
      setCode("");
      go("authenticator", how === "password" && !signup ? "Finish setting up your authenticator to protect this account." : "");
      return;
    }
    if (next === "code") { setCode(""); go("code"); return; }
    if (next === "passcode") { go("passcode"); return; }
    void finish(password, step);
  }

  async function run(kind: Busy, task: () => Promise<void>) {
    if (busy) return;
    setBusy(kind); setError("");
    try { await task(); }
    catch (caught) { if (!(caught instanceof GoogleSignInCancelled)) setError(errorText(caught)); }
    finally { setBusy(null); }
  }

  const continueWithGoogle = () => run("google", async () => {
    const webClientId = providers?.google.webClientId;
    if (!webClientId) throw new Error("Google sign-in isn't available right now.");
    const google = await getGoogleIdToken(webClientId);
    const result = await api.googleSignIn({ idToken: google.idToken });
    setGoogleToken(google.idToken);
    setGoogleName(result.profile?.name ?? google.name);
    setIsNewAccount(result.isNewAccount);
    setMethod("google");
    setSignup(result.isNewAccount);
    afterSignIn(result, "google");
  });

  const submitSignin = () => run("primary", async () => {
    if (!email.trim() || !password) throw new Error("Enter your email and password.");
    setMethod("password");
    const result = await api.login({ email: email.trim(), password });
    afterSignIn(result, "password");
  });

  const submitName = () => {
    if (!displayName.trim()) { setError(t("authStory.tellUsYourName")); return; }
    if (username.trim().length < 3) { setError(t("authStory.pickAUsernameWith")); return; }
    go("signup-account");
  };

  const submitSignup = () => run("primary", async () => {
    if (password !== passwordConfirm) throw new Error("Your passwords do not match.");
    const ageCheck = validateMobileAgeGate({ dateOfBirth: dob, ageAttested18Plus: ageConfirmed });
    if (!ageCheck.ok) {
      throw new Error(
        ageCheck.code === "underage"
          ? tLegal("errUnderage")
          : ageCheck.code === "invalid_dob"
            ? tLegal("errInvalidDob")
            : tLegal("errAgeRequired"),
      );
    }
    if (!legalAccepted) throw new Error(tLegal("errLegalRequired"));
    setMethod("password");
    const result = await api.register({
      username: username.trim(),
      displayName: displayName.trim() || username.trim(),
      email: email.trim(),
      password,
      passwordConfirm,
      ...(ageCheck.dateOfBirth ? { dateOfBirth: ageCheck.dateOfBirth } : {}),
      ageAttested18Plus: true,
      termsAcceptedVersion: TERMS_VERSION,
      privacyAcceptedVersion: PRIVACY_VERSION,
      ...(cloudAiAccepted
        ? {
            cloudSophiaConsent: {
              accepted: true as const,
              purposeText: CLOUD_SOPHIA_PURPOSE,
              versionId: CLOUD_SOPHIA_CONSENT_VERSION,
            },
          }
        : {}),
    });
    setTotpSetup(result);
    setCode("");
    go("authenticator");
  });

  const submitCode = () => run("primary", async () => {
    const value = code.trim();
    if (!value) throw new Error("Enter your authenticator code or a recovery code.");
    if (method === "google") {
      if (!googleToken) throw new Error("Please continue with Google again.");
      const result = await api.googleSignIn({ idToken: googleToken, code: value });
      afterSignIn(result, "google");
      return;
    }
    const result = await api.login({ email: email.trim(), password, code: value });
    afterSignIn(result, "password");
  });

  const submitAuthenticator = () => run("primary", async () => {
    if (!totpSetup) throw new Error("Authenticator setup expired. Go back and sign in again.");
    const normalized = code.replace(/\D/g, "").slice(0, 6);
    if (!isSixDigitCode(normalized)) throw new Error("Enter the 6-digit code from your authenticator app.");
    const result = await api.confirmTotp({ setupToken: totpSetup.setupToken, code: normalized });
    setRecoveryCodes(result.recoveryCodes);
    setCodesSaved(false);
    setCode("");
    go("recovery");
  });

  const submitRecovery = () => {
    if (!codesSaved) return;
    const next = nextAfterRecovery(method ?? "password");
    if (next === "passcode") go("passcode");
    else void finish(password, "recovery");
  };

  const submitPasscode = () => {
    const problem = passcodeProblem(passcode, passcodeConfirm, passcodeMode);
    if (problem) { setError(problem); return; }
    void finish(passcode, "passcode");
  };

  function back() {
    if (busy) return;
    setError("");
    switch (step) {
      case "signin":
      case "signup-name":
        go("welcome"); break;
      case "signup-account":
        go("signup-name"); break;
      case "code":
        setCode("");
        go(method === "google" ? "welcome" : "signin"); break;
      case "authenticator":
        setTotpSetup(null); setCode("");
        go(method === "google" ? "welcome" : signup ? "signup-account" : "signin",
          signup ? "Your account isn't active yet. Finish setup when you're ready." : "Sign in again when you're ready to finish authenticator setup.");
        break;
      default:
        break;
    }
  }

  function startSignin() { setSignup(false); setMethod("password"); go("signin"); }
  function startSignup() { setSignup(true); setMethod("password"); go("signup-name"); }

  const canGoBack = step === "signin" || step === "signup-name" || step === "signup-account" || step === "code" || step === "authenticator";
  const accent = floating ? "#67E8F9" : colors.purple;
  const s = styles;

  return <SafeAreaView style={[s.safe, { backgroundColor: colors.bg }]}>
    {floating ? <FloatingBackdrop calm={calmMotion} /> : null}
    <StatusBar barStyle={colors.statusBar} />
    <KeyboardAwareScrollView
      keyboardShouldPersistTaps="handled"
      bottomOffset={28}
      contentContainerStyle={[s.scroll, { paddingTop: Math.round(height * 0.06) }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={s.topRow}>
        <View style={s.backSlot}>
          {canGoBack ? <PressableScale accessibilityRole="button" accessibilityLabel={t("authStory.back")} onPress={back} pressedScale={0.9} style={[s.back, { borderColor: colors.line }]}>
            <Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} />
          </PressableScale> : null}
        </View>
        <StoryDots index={progress.index} total={progress.total} colors={colors} accent={accent} hidden={step === "arriving"} />
        <View style={s.backSlot} />
      </View>

      <View style={s.brandWrap}><StoryMark colors={colors} floating={floating} busy={busy !== null} arriving={step === "arriving"} /></View>

      <Animated.View style={[s.page, pageStyle]}>
        {step === "arriving" ? <Arriving colors={colors} accent={accent} /> : <>
          {!!copy.eyebrow && <Text style={[s.eyebrow, { color: floating ? "#C4B5FD" : colors.purple }]}>{copy.eyebrow}</Text>}
          <Text accessibilityRole="header" style={[s.title, { color: colors.ink }]}>{copy.title}</Text>
          {!!copy.line && <Text style={[s.line, { color: colors.muted }]}>{copy.line}</Text>}

          <View style={s.form}>
            {step === "welcome" && <>
              {!providersReady ? <View style={{ gap: 12 }}><Shimmer height={54} radius={18} colors={colors} /><Shimmer height={54} radius={18} colors={colors} /></View> : <>
                {googleOn && <GoogleButton onPress={continueWithGoogle} busy={busy === "google"} disabled={busy !== null} colors={colors} />}
                <StoryButton title={t("authStory.signInWithEmail")} icon="mail-outline" onPress={startSignin} disabled={busy !== null} colors={colors} floating={floating} secondary={googleOn} />
                <Pressable disabled={busy !== null} onPress={startSignup} style={s.textAction}><Text style={[s.textActionLabel, { color: accent }]}>{t("authStory.newToSophiaCreate")}</Text></Pressable>
              </>}
            </>}

            {step === "signin" && <>
              <Input label={t("authStory.emailAddress")} value={email} onChangeText={setEmail} placeholder={t("authStory.youExampleCom")} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} returnKeyType="next" />
              <Input label={t("accountRecovery.password")} value={password} onChangeText={setPassword} placeholder={t("authStory.yourPassword")} secureTextEntry autoComplete="password" editable={!busy} returnKeyType="done" onSubmitEditing={submitSignin} />
              <StoryButton title={t("authStory.signIn")} busyTitle="Opening the door" icon={dirIcon("arrow-forward")} onPress={submitSignin} busy={busy === "primary"} colors={colors} floating={floating} />
              <Pressable disabled={busy !== null} onPress={() => setForgotOpen(true)} style={s.textAction}><Text style={[s.textActionLabel, { color: accent }]}>{t("authStory.forgotPassword")}</Text></Pressable>
            </>}

            {step === "signup-name" && <>
              <Input label={t("authStory.yourName")} value={displayName} onChangeText={setDisplayName} placeholder={t("authStory.howPeopleKnowYou")} autoComplete="name" returnKeyType="next" />
              <Input label={t("authStory.username")} value={username} onChangeText={(value) => setUsername(value.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24))} placeholder={t("authStory.324LettersNumbers")} autoCapitalize="none" autoCorrect={false} returnKeyType="next" onSubmitEditing={submitName} />
              <StoryButton title={t("authStory.continue")} icon={dirIcon("arrow-forward")} onPress={submitName} colors={colors} floating={floating} />
            </>}

            {step === "signup-account" && <>
              <Input label={t("authStory.emailAddress")} value={email} onChangeText={setEmail} placeholder={t("authStory.youExampleCom")} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} returnKeyType="next" />
              <Input label={t("accountRecovery.password")} value={password} onChangeText={setPassword} placeholder={t("authStory.useAStrongUnique")} secureTextEntry autoComplete="new-password" editable={!busy} returnKeyType="next" />
              <Input label={t("authStory.confirmPassword")} value={passwordConfirm} onChangeText={setPasswordConfirm} placeholder={t("authStory.enterYourPasswordAgain")} secureTextEntry autoComplete="new-password" editable={!busy} returnKeyType="next" />
              <Input label={tLegal("dobLabel")} value={dob} onChangeText={setDob} placeholder={tLegal("dobPlaceholder")} autoCapitalize="none" keyboardType="numbers-and-punctuation" editable={!busy} returnKeyType="done" />
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: ageConfirmed }} onPress={() => setAgeConfirmed((v) => !v)} style={[s.checkRow, { flexDirection: isRTL() ? "row-reverse" : "row" }]}>
                <Ionicons name={ageConfirmed ? "checkbox" : "square-outline"} size={20} color={ageConfirmed ? accent : colors.muted} />
                <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: colors.ink, textAlign: isRTL() ? "right" : "left" }}>{tLegal("ageCheckLabel")}</Text>
              </Pressable>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: legalAccepted }} onPress={() => setLegalAccepted((v) => !v)} style={[s.checkRow, { flexDirection: isRTL() ? "row-reverse" : "row" }]}>
                <Ionicons name={legalAccepted ? "checkbox" : "square-outline"} size={20} color={legalAccepted ? accent : colors.muted} />
                <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, color: colors.ink, textAlign: isRTL() ? "right" : "left" }}>
                  {tLegal("legalCheckPrefix")}
                  <Text style={{ color: accent, fontWeight: "600" }} onPress={() => setViewingPolicy("terms")}>{tLegal("termsLink")}</Text>
                  {tLegal("andWord")}
                  <Text style={{ color: accent, fontWeight: "600" }} onPress={() => setViewingPolicy("privacy")}>{tLegal("privacyLink")}</Text>.
                </Text>
              </Pressable>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: cloudAiAccepted }} onPress={() => setCloudAiAccepted((v) => !v)} style={[s.checkRow, { flexDirection: isRTL() ? "row-reverse" : "row" }]}>
                <Ionicons name={cloudAiAccepted ? "checkbox" : "square-outline"} size={20} color={cloudAiAccepted ? accent : colors.muted} />
                <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.muted, textAlign: isRTL() ? "right" : "left" }}>{tLegal("cloudAiCheckLabel")}</Text>
              </Pressable>
              <StoryButton title={t("authStory.createAccount")} busyTitle="Making room for you" icon="sparkles-outline" onPress={submitSignup} busy={busy === "primary"} colors={colors} floating={floating} />
            </>}

            {step === "code" && <>
              <Input label={t("accountRecovery.authenticatorOrRecoveryCode")} value={code} onChangeText={setCode} placeholder={t("authStory.6DigitCodeOr")} autoCapitalize="characters" autoCorrect={false} maxLength={32} editable={!busy} autoFocus onSubmitEditing={submitCode} />
              <StoryButton title={t("authStory.verifyAndSignIn")} busyTitle="Checking" icon="shield-checkmark-outline" onPress={submitCode} busy={busy === "primary"} colors={colors} floating={floating} />
            </>}

            {step === "authenticator" && totpSetup && <Card style={s.card}>
              <Text style={[s.cardTitle, { color: colors.ink }]}>{t("authStory.setUpYourAuthenticator")}</Text>
              <Text style={[s.cardCopy, { color: colors.muted }]}>{t("authStory.inYourAuthenticatorAdd")}</Text>
              <Text selectable style={[s.secret, { color: colors.scheme === "dark" ? colors.purple : "#6D55A5", backgroundColor: colors.scheme === "dark" ? colors.lilac : "#F0ECF7" }]}>{totpSetup.secret}</Text>
              <Text style={[s.cardCopy, { color: colors.muted }]}>{t("authStory.thenEnterTheCurrent")}</Text>
              <Input label={t("accountRecovery.6DigitCode")} value={code} onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" keyboardType="number-pad" maxLength={6} editable={!busy} onSubmitEditing={submitAuthenticator} />
            </Card>}
            {step === "authenticator" && <StoryButton title={t("authStory.verifyAuthenticator")} busyTitle="Checking" icon="key-outline" onPress={submitAuthenticator} busy={busy === "primary"} colors={colors} floating={floating} />}

            {step === "recovery" && <>
              <Card style={s.card}>
                <Text selectable style={[s.codes, { color: colors.ink }]}>{recoveryCodes.join("\n")}</Text>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: codesSaved }} onPress={() => setCodesSaved((saved) => !saved)} style={s.checkRow}>
                  <View style={[s.check, { borderColor: colors.scheme === "dark" ? colors.faint : "#E6DFF0" }, codesSaved && s.checkOn, codesSaved && { backgroundColor: colors.scheme === "dark" ? colors.purple : "#6D55A5", borderColor: colors.scheme === "dark" ? colors.purple : "#6D55A5" }]}>{codesSaved && <Ionicons name="checkmark" size={15} color={colors.scheme === "dark" ? accentLabelColor(colors.purple) : "white"} />}</View>
                  <Text style={[s.checkText, { color: colors.ink }]}>{t("authStory.iSavedTheseRecovery")}</Text>
                </Pressable>
              </Card>
              <StoryButton title={t("authStory.continue")} icon={dirIcon("arrow-forward")} onPress={submitRecovery} disabled={!codesSaved} colors={colors} floating={floating} />
            </>}

            {step === "passcode" && <>
              <Input label={t("authStory.messagingPassword")} value={passcode} onChangeText={setPasscode} placeholder={passcodeMode === "create" ? t("authStory.atLeast10Characters") : t("authStory.yourMessagingPassword")} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete={passcodeMode === "create" ? "new-password" : "password"} returnKeyType={passcodeMode === "create" ? "next" : "go"} onSubmitEditing={passcodeMode === "create" ? undefined : submitPasscode} />
              {passcodeMode === "create" && <Input label={t("authStory.confirm")} value={passcodeConfirm} onChangeText={setPasscodeConfirm} placeholder={t("authStory.typeItAgain")} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="new-password" onSubmitEditing={submitPasscode} />}
              <StoryButton title={passcodeMode === "create" ? t("authStory.sealMyMessages") : t("authStory.unlockAndContinue")} icon="lock-closed-outline" onPress={submitPasscode} colors={colors} floating={floating} />
              <Pressable onPress={() => void finish(undefined, "passcode")} style={s.textAction}><Text style={[s.textActionLabel, { color: accent }]}>{t("authStory.doThisLater")}</Text></Pressable>
            </>}

            {!!error && <Notice text={error} />}
          </View>

          {(step === "welcome" || step === "signin" || step === "signup-account") && <View style={s.foot}>
            <Ionicons name="lock-closed-outline" size={15} color={floating ? "#86EFAC" : colors.green} />
            <Text style={[s.footText, { color: colors.muted }]}>{t("authStory.yourAccountIsProtected")}</Text>
          </View>}
        </>}
      </Animated.View>
    </KeyboardAwareScrollView>
    <ForgotPasswordModal visible={forgotOpen} onClose={() => setForgotOpen(false)} />
    <LegalViewerModal slug={viewingPolicy} onClose={() => setViewingPolicy(null)} />
  </SafeAreaView>;
}

/** The Sophia mark: breathes while something loads, then grows and rounds into an orb on arrival. */
function StoryMark({ colors, floating, busy, arriving }: { colors: Palette; floating: boolean; busy: boolean; arriving: boolean }) {
  const pulse = useSharedValue(0);
  const morph = useSharedValue(0);
  useEffect(() => {
    if (busy || arriving) {
      pulse.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.sin) }), -1, true);
    } else {
      cancelAnimation(pulse);
      pulse.value = withTiming(0, { duration: 300, easing: EASE_OUT });
    }
  }, [busy, arriving, pulse]);
  useEffect(() => {
    morph.value = withTiming(arriving ? 1 : 0, { duration: 700, easing: EASE_OUT });
  }, [arriving, morph]);
  const markStyle = useAnimatedStyle(() => ({
    borderRadius: 20 + morph.value * 13,
    transform: [{ scale: 1 + morph.value * 0.35 + pulse.value * 0.05 }, { translateY: morph.value * 40 }],
  }));
  const glowStyle = useAnimatedStyle(() => ({
    opacity: 0.18 + pulse.value * 0.32 + morph.value * 0.2,
    transform: [{ scale: 1.25 + pulse.value * 0.25 + morph.value * 0.6 }, { translateY: morph.value * 40 }],
  }));
  const wordStyle = useAnimatedStyle(() => ({ opacity: 1 - morph.value, transform: [{ translateX: -morph.value * 12 }] }));
  const markColor = floating ? "#67E8F9" : colors.purple;
  return <View style={styles.brandRow}>
    <View>
      <Animated.View pointerEvents="none" style={[styles.markGlow, { backgroundColor: markColor }, glowStyle]} />
      <Animated.View style={[styles.mark, { backgroundColor: markColor }, markStyle]}>
        <Text style={[styles.markLetter, floating && { color: "#071018" }]}>s</Text>
      </Animated.View>
    </View>
    <Animated.Text style={[styles.word, { color: colors.ink }, wordStyle]}>sophia</Animated.Text>
  </View>;
}

function StoryDots({ index, total, colors, accent, hidden }: { index: number; total: number; colors: Palette; accent: string; hidden: boolean }) {
  return <View style={[styles.dots, hidden && { opacity: 0 }]} accessibilityLabel={`Step ${index + 1} of ${total}`}>
    {Array.from({ length: total }, (_, i) => <Dot key={i} active={i === index} done={i < index} colors={colors} accent={accent} />)}
  </View>;
}

function Dot({ active, done, colors, accent }: { active: boolean; done: boolean; colors: Palette; accent: string }) {
  const width = useSharedValue(active ? 22 : 7);
  useEffect(() => { width.value = withTiming(active ? 22 : 7, { duration: 380, easing: EASE_OUT }); }, [active, width]);
  const style = useAnimatedStyle(() => ({ width: width.value }));
  return <Animated.View style={[styles.dot, { backgroundColor: active || done ? accent : colors.line }, style]} />;
}

/** A soft light sweep over a placeholder, used instead of spinners. */
function Shimmer({ height, radius = 12, colors, width = "100%" as const }: { height: number; radius?: number; colors: Palette; width?: "100%" }) {
  const sweep = useSharedValue(-1);
  useEffect(() => {
    sweep.value = withRepeat(withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.quad) }), -1, false);
    return () => cancelAnimation(sweep);
  }, [sweep]);
  const [w, setW] = useState(300);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateX: sweep.value * w }] }));
  return <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ width, height, borderRadius: radius, overflow: "hidden", backgroundColor: colors.line }}>
    <Animated.View style={[StyleSheet.absoluteFill, { width: "60%", backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.7)" }, bar]} />
  </View>;
}

function StoryButton({ title, busyTitle, icon, onPress, busy, disabled, colors, floating, secondary }: {
  title: string; busyTitle?: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; busy?: boolean; disabled?: boolean;
  colors: Palette; floating: boolean; secondary?: boolean;
}) {
  const sweep = useSharedValue(-1);
  useEffect(() => {
    if (busy) sweep.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, false);
    else { cancelAnimation(sweep); sweep.value = -1; }
  }, [busy, sweep]);
  const [w, setW] = useState(320);
  const shine = useAnimatedStyle(() => ({ opacity: busy ? 1 : 0, transform: [{ translateX: sweep.value * w }] }));
  const bg = secondary ? "transparent" : floating ? "#67E8F9" : colors.purple;
  const ink = secondary ? (floating ? "#67E8F9" : colors.purple) : floating ? "#071018" : "#FFFFFF";
  return <PressableScale accessibilityRole="button" accessibilityState={{ busy: !!busy, disabled: !!disabled }} onPress={onPress} disabled={disabled || busy} pressedScale={0.97}
    onLayout={(e) => setW(e.nativeEvent.layout.width)}
    style={[styles.button, { backgroundColor: bg }, secondary && { borderWidth: 1.5, borderColor: floating ? "rgba(103,232,249,0.5)" : colors.lilac2 }, disabled && !busy && { opacity: 0.45 }]}>
    <Animated.View pointerEvents="none" style={[styles.buttonShine, shine]} />
    {icon && !busy ? <Ionicons name={icon} size={17} color={ink} /> : null}
    <Text style={[styles.buttonText, { color: ink }]}>{busy ? `${busyTitle ?? "One moment"}…` : title}</Text>
  </PressableScale>;
}

function GoogleButton({ onPress, busy, disabled, colors }: { onPress: () => void; busy: boolean; disabled: boolean; colors: Palette }) {
  const sweep = useSharedValue(-1);
  useEffect(() => {
    if (busy) sweep.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, false);
    else { cancelAnimation(sweep); sweep.value = -1; }
  }, [busy, sweep]);
  const [w, setW] = useState(320);
  const shine = useAnimatedStyle(() => ({ opacity: busy ? 1 : 0, transform: [{ translateX: sweep.value * w }] }));
  const dark = colors.scheme === "dark";
  return <PressableScale accessibilityRole="button" accessibilityLabel={t("authStory.continueWithGoogle")} onPress={onPress} disabled={disabled} pressedScale={0.97}
    onLayout={(e) => setW(e.nativeEvent.layout.width)}
    style={[styles.button, styles.google, { backgroundColor: dark ? "#131314" : "#FFFFFF", borderColor: dark ? "#8E918F" : "#DADCE0" }, disabled && !busy && { opacity: 0.6 }]}>
    <Animated.View pointerEvents="none" style={[styles.buttonShine, { backgroundColor: dark ? "rgba(255,255,255,0.08)" : "rgba(66,133,244,0.10)" }, shine]} />
    <GoogleG />
    <Text style={[styles.buttonText, { color: dark ? "#E3E3E3" : "#1F1F1F" }]}>{busy ? t("authStory.talkingToGoogle") : t("authStory.continueWithGoogle")}</Text>
  </PressableScale>;
}

function GoogleG() {
  return <Svg width={18} height={18} viewBox="0 0 48 48">
    <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </Svg>;
}

function Arriving({ colors, accent }: { colors: Palette; accent: string }) {
  return <View style={styles.arriving} accessibilityLiveRegion="polite">
    <Text style={[styles.arrivingTitle, { color: colors.ink }]}>{t("authStory.openingYourSpace")}</Text>
    <Text style={[styles.line, { color: colors.muted, textAlign: "center" }]}>{t("authStory.unpackingYourChatsAnd")}</Text>
    <View style={{ width: 180, marginTop: 22 }}><Shimmer height={4} radius={2} colors={{ ...colors, line: accent + "33" }} /></View>
  </View>;
}

const mono = Platform.OS === "ios" ? "Menlo" : "monospace";

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 27, paddingBottom: 36 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 40 },
  backSlot: { width: 40, height: 40 },
  back: { width: 40, height: 40, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", gap: 6, alignItems: "center" },
  dot: { height: 7, borderRadius: 4 },
  brandWrap: { marginTop: 22 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  mark: { width: 58, height: 58, alignItems: "center", justifyContent: "center" },
  markGlow: { position: "absolute", width: 58, height: 58, borderRadius: 29 },
  markLetter: { color: "white", fontFamily: "Georgia", fontStyle: "italic", fontSize: 37, marginTop: -3 },
  word: { fontFamily: "Georgia", fontSize: 25, letterSpacing: -0.6 },
  page: { marginTop: 30 },
  eyebrow: { fontSize: 11, fontWeight: "700", letterSpacing: 1.6 },
  title: { fontFamily: "Georgia", fontSize: 38, lineHeight: 44, letterSpacing: -1.3, marginTop: 12 },
  line: { fontSize: 15, lineHeight: 23, marginTop: 12, maxWidth: 310 },
  form: { gap: 16, marginTop: 28 },
  button: { minHeight: 54, borderRadius: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, paddingHorizontal: 18, overflow: "hidden" },
  buttonText: { fontSize: 15, fontWeight: "700", letterSpacing: 0.1 },
  buttonShine: { position: "absolute", top: 0, bottom: 0, left: 0, width: "55%", backgroundColor: "rgba(255,255,255,0.22)" },
  google: { borderWidth: 1 },
  textAction: { alignItems: "center", padding: 10 },
  textActionLabel: { fontSize: 13, fontWeight: "600" },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, marginTop: 26 },
  footText: { fontSize: 11 },
  card: { gap: 12, padding: 15 },
  cardTitle: { color: "#272433", fontSize: 14, fontWeight: "700" },
  cardCopy: { color: "#898592", fontSize: 12, lineHeight: 18 },
  secret: { color: "#6D55A5", backgroundColor: "#F0ECF7", borderRadius: 12, padding: 13, textAlign: "center", fontFamily: mono, fontWeight: "700", letterSpacing: 1 },
  codes: { color: "#272433", fontFamily: mono, fontSize: 13, lineHeight: 24, textAlign: "center" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  check: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: "#E6DFF0", alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: "#6D55A5", borderColor: "#6D55A5" },
  checkText: { color: "#272433", fontSize: 12, lineHeight: 18, flex: 1 },
  arriving: { alignItems: "center", marginTop: 80 },
  arrivingTitle: { fontFamily: "Georgia", fontSize: 28, letterSpacing: -0.8 },
});
