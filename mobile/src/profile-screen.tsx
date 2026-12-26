import { BlockUserAction } from "./block-button";
import { Ionicons } from "@expo/vector-icons";
import { ReadReceiptsRow } from "./read-receipts-row";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import {
  BIO_MAX,
  CLEAR_AFTER,
  clearAfterFor,
  expiryLabel,
  STATUS_EMOJI,
  STATUS_PRESETS,
  STATUS_PRIVACY_OPTIONS,
  STATUS_TEXT_MAX,
  visibleStatus,
  type ClearAfter,
  type StatusPrivacy,
} from "../../frontend/lib/profile-status";
import type { SessionUser } from "./api";
import { PressableScale, useReduceMotion } from "./motion";
import { PersonBadge } from "./person-badge";
import { BirthdayRow, BirthdaySettings, useMyBirthday } from "./birthdays-ui";
import { MusicProfileSection } from "./music-profile-section";
import { profileApi, type ProfileImageKind, type ProfileView } from "./profile-api";
import { pickProfileImage } from "./profile-image";
import { getMyProfile, publishMyProfile, subscribeMyProfile } from "./profile-store";
import { StatusLine, StatusPill } from "./status-line";
import { useColors, type Palette } from "./theme";
import { useScreenColors } from "./screen-colors";
import { t, dirIcon } from "./i18n";

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_IN = Easing.bezier(0.4, 0, 1, 1);
const AVATAR = 108;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

/** Your own profile, kept live across the app. Seeds from the session user. */
export function useMyProfile(seed: SessionUser | ProfileView): ProfileView {
  const [profile, setProfile] = useState<ProfileView>(() => {
    const known = getMyProfile();
    return known && known.id === seed.id ? { ...seed, ...known } : seed;
  });
  useEffect(() => subscribeMyProfile((next) => { if (next.id === seed.id) setProfile((current) => ({ ...current, ...next })); }), [seed.id]);
  return profile;
}

// ---------------------------------------------------------------------------
// You tab card
// ---------------------------------------------------------------------------

/** The You tab's profile card: cover strip, avatar, name, status. Opens the full profile. */
export function ProfileCard({ profile: seed }: { profile: SessionUser }) {
  const colors = useColors();
  const sc = useScreenColors();
  const profile = useMyProfile(seed);
  const [open, setOpen] = useState(false);
  const name = profile.displayName || profile.username;
  return <>
    <PressableScale accessibilityRole="button" accessibilityLabel={name + ", open your profile"} pressedScale={0.985} haptic onPress={() => setOpen(true)}
      style={[styles.card, { backgroundColor: sc.card, borderColor: sc.cardBorder }]}>
      <View style={styles.cardCover}><Cover uri={profile.coverUrl} colors={colors} /></View>
      <View style={styles.cardBody}>
        <View style={[styles.cardAvatar, { backgroundColor: sc.card }]}><PersonBadge person={profile} title={name} size={60} /></View>
        <View style={{ flex: 1, minWidth: 0, paddingTop: 22 }}>
          <Text numberOfLines={1} style={[styles.cardName, { color: sc.ink }]}>{name}</Text>
          <Text numberOfLines={1} style={[styles.cardHandle, { color: sc.secondary }]}>@{profile.username}</Text>
          {visibleStatus(profile.status)
            ? <StatusLine status={profile.status} color={sc.ink} size={12.5} style={{ marginTop: 5 }} />
            : <Text style={[styles.cardHint, { color: sc.accent }]}>{t("profileScreen.addAStatusPhoto")}</Text>}
        </View>
        <View style={[styles.cardChevron, { backgroundColor: sc.iconTile }]}><Ionicons name={dirIcon("chevron-forward")} size={16} color={sc.icon} /></View>
      </View>
    </PressableScale>
    {open ? <ProfileSheet self={profile} onClose={() => setOpen(false)} /> : null}
  </>;
}

// ---------------------------------------------------------------------------
// Full profile screen
// ---------------------------------------------------------------------------

/**
 * The profile screen, as a full-screen layer with its own calm fade-and-rise (no spring, no wiggle).
 * Pass self for your own editable profile, or person for someone else's read-only card.
 */
export function ProfileSheet({ self, person, onClose }: { self?: ProfileView; person?: ProfileView | null; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const editable = Boolean(self);
  const live = useLiveProfile(self ?? person ?? null, editable);
  const profile = live.profile;
  const [sheet, setSheet] = useState<"none" | "status" | "edit">("none");
  const [birthday, setBirthday] = useMyBirthday(editable);
  const [birthdayOpen, setBirthdayOpen] = useState(false);
  const progress = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const coverHeight = Math.round(Math.min(260, width / 2.2) + insets.top * 0.6);
  const closing = useRef(false);

  useEffect(() => {
    progress.value = withTiming(1, { duration: reduceMotion ? 140 : 340, easing: EASE_OUT });
  }, [progress, reduceMotion]);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    progress.value = withTiming(0, { duration: reduceMotion ? 100 : 220, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(onClose); });
  }, [onClose, progress, reduceMotion]);

  const layer = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: interpolate(progress.value, [0, 1], [reduceMotion ? 0 : 36, 0]) },
      { scale: interpolate(progress.value, [0, 1], [reduceMotion ? 1 : 0.985, 1]) },
    ],
  }));
  const onScroll = useAnimatedScrollHandler((event) => { scrollY.value = event.contentOffset.y; });
  // Pull down: the cover stretches from its top edge. Scroll up: it drifts at half speed.
  const coverStyle = useAnimatedStyle(() => {
    const y = scrollY.value;
    return {
      transform: [
        { translateY: y < 0 ? y / 2 : y * 0.45 },
        { scale: y < 0 ? 1 + -y / coverHeight : 1 },
      ],
    };
  });
  const barStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [coverHeight - insets.top - 90, coverHeight - insets.top - 40], [0, 1], Extrapolation.CLAMP),
  }));

  const name = profile ? profile.displayName || profile.username : "";
  const status = visibleStatus(profile?.status);

  return <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (birthdayOpen ? setBirthdayOpen(false) : sheet !== "none" ? setSheet("none") : close())}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, layer]}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}>
        <Animated.View style={[{ height: coverHeight }, coverStyle]}>
          {profile ? <Cover uri={profile.coverUrl} colors={colors} /> : <Shimmer style={StyleSheet.absoluteFill} colors={colors} />}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.coverShade]} />
        </Animated.View>

        <View style={[styles.body, { backgroundColor: colors.bg }]}>
          <View style={styles.avatarWrap}>
            <View style={[styles.avatarRing, { borderColor: colors.purple, backgroundColor: colors.bg }]}>
              {profile ? <PersonBadge person={profile} title={name} size={AVATAR} /> : <Shimmer style={{ width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2 }} colors={colors} />}
            </View>
            {editable && profile ? <PressableScale accessibilityRole="button" accessibilityLabel={t("profileScreen.changeProfilePhoto")} pressedScale={0.9} haptic onPress={() => setSheet("edit")}
              style={[styles.avatarBadge, { backgroundColor: colors.purple, borderColor: colors.bg }]}>
              <Ionicons name="camera" size={15} color="white" />
            </PressableScale> : null}
          </View>

          {profile ? <Animated.View style={styles.identity}>
            <Text style={[styles.name, { color: colors.ink }]} numberOfLines={2}>{name}</Text>
            <Text style={[styles.handle, { color: colors.muted }]}>@{profile.username}</Text>

            {status ? <Pressable disabled={!editable} accessibilityRole={editable ? "button" : undefined} accessibilityLabel={editable ? t("profileScreen.editYourStatus") : undefined} onPress={() => setSheet("status")} style={{ alignSelf: "stretch", alignItems: "center", marginTop: 14 }}>
              <StatusPill status={status} />
              {status.expiresAt ? <Text style={[styles.expiry, { color: colors.faint }]}>{expiryLabel(status.expiresAt)}</Text> : null}
            </Pressable> : editable ? <PressableScale accessibilityRole="button" onPress={() => setSheet("status")} pressedScale={0.96} style={[styles.addStatus, { borderColor: colors.line }]}>
              <Ionicons name="happy-outline" size={16} color={colors.purple} />
              <Text style={[styles.addStatusText, { color: colors.purple }]}>{t("profileScreen.setAStatus")}</Text>
            </PressableScale> : null}

            {profile.bio ? <Text style={[styles.bio, { color: colors.ink }]}>{profile.bio}</Text>
              : editable ? <Pressable onPress={() => setSheet("edit")} accessibilityRole="button"><Text style={[styles.bioHint, { color: colors.muted }]}>{t("profileScreen.addAShortBio")}</Text></Pressable> : null}

            {editable ? <View style={styles.actions}>
              <PressableScale accessibilityRole="button" pressedScale={0.97} haptic onPress={() => setSheet("edit")} style={[styles.primary, { backgroundColor: colors.purple }]}>
                <Ionicons name="create-outline" size={17} color="white" /><Text style={styles.primaryText}>{t("profileScreen.editProfile")}</Text>
              </PressableScale>
              <PressableScale accessibilityRole="button" pressedScale={0.97} haptic onPress={() => setSheet("status")} style={[styles.secondary, { borderColor: colors.line, backgroundColor: colors.paper }]}>
                <Ionicons name="chatbubble-ellipses-outline" size={17} color={colors.purple} /><Text style={[styles.secondaryText, { color: colors.purple }]}>{status ? t("profileScreen.status") : t("profileScreen.setStatus")}</Text>
              </PressableScale>
            </View> : null}

            {editable ? <View style={[styles.privacyRow, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <Ionicons name="eye-outline" size={17} color={colors.muted} />
              <Text style={[styles.privacyText, { color: colors.muted }]}>{t("profileScreen.statusVisibleTo")}{" "}<Text style={{ color: colors.ink, fontWeight: "700" }}>{STATUS_PRIVACY_OPTIONS.find((option) => option.id === (profile.statusPrivacy ?? "everyone"))?.label.toLowerCase()}</Text></Text>
            </View> : null}
            {editable ? <ReadReceiptsRow /> : null}
            {editable ? <BirthdayRow mine={birthday} onPress={() => setBirthdayOpen(true)} /> : null}
            {!editable && profile ? <BlockUserAction userId={profile.id} label={name} /> : null}
            {profile ? <MusicProfileSection userId={profile.id} editable={editable} personName={name} /> : null}
            {live.error ? <Text style={[styles.error, { color: colors.red }]}>{live.error}</Text> : null}
          </Animated.View> : <ProfileSkeleton colors={colors} />}
        </View>
      </Animated.ScrollView>

      <Animated.View pointerEvents="none" style={[styles.topBar, { height: insets.top + 54, backgroundColor: colors.bg, borderBottomColor: colors.line }, barStyle]}>
        <Text numberOfLines={1} style={[styles.topTitle, { color: colors.ink, marginTop: insets.top }]}>{name}</Text>
      </Animated.View>
      <PressableScale accessibilityRole="button" accessibilityLabel={t("profileScreen.closeProfile")} pressedScale={0.9} haptic onPress={close} style={[styles.closeButton, { top: insets.top + 8 }]}>
        <Ionicons name="chevron-down" size={22} color="white" />
      </PressableScale>

      {editable && profile ? <>
        <BottomSheet open={sheet === "status"} onClose={() => setSheet("none")} title={t("profileScreen.yourStatus")}>
          <StatusEditor profile={profile} onDone={() => setSheet("none")} />
        </BottomSheet>
        <BottomSheet open={sheet === "edit"} onClose={() => setSheet("none")} title={t("profileScreen.editProfile")}>
          <ProfileEditor profile={profile} onDone={() => setSheet("none")} />
        </BottomSheet>
        <BirthdaySettings inline open={birthdayOpen} initial={birthday ?? null} onClose={() => setBirthdayOpen(false)} onSaved={(value) => { setBirthday(value); setBirthdayOpen(false); }} />
      </> : null}
    </Animated.View>
  </Modal>;
}

/** Loads the freshest profile in the background. Shows the seed right away; skeleton only when there is none. */
function useLiveProfile(seed: ProfileView | null, self: boolean) {
  const [profile, setProfile] = useState<ProfileView | null>(seed);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!self) return;
    return subscribeMyProfile((next) => setProfile((current) => (current && current.id !== next.id ? current : { ...(current ?? next), ...next })));
  }, [self]);
  useEffect(() => {
    let alive = true;
    const load = self ? profileApi.me() : seed ? profileApi.user(seed.id) : null;
    if (!load) return;
    load.then((reply) => {
      if (!alive) return;
      if (self) publishMyProfile(reply.profile);
      setProfile((current) => ({ ...(current ?? {}), ...reply.profile }));
    }).catch((cause) => {
      // An older server has no profile route yet; the seed is still a fine profile to show.
      if (alive && !seed) setError(errorText(cause));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [self, seed?.id]);
  return { profile, error };
}

/** Someone else's profile card (contact card). Opened from a chat or a person row. */
export function PersonProfileSheet({ person, onClose }: { person: ProfileView; onClose: () => void }) {
  return <ProfileSheet person={person} onClose={onClose} />;
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function Cover({ uri, colors }: { uri?: string | null; colors: Palette }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  if (uri && !failed) {
    return <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={260} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
  }
  // No cover yet: a soft gradient in the theme's own colours.
  return <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="xMidYMid slice" viewBox="0 0 300 120">
    <Defs>
      <LinearGradient id="cover" x1="0" y1="0" x2="1" y2="1">
        <Stop offset="0" stopColor={colors.purple} stopOpacity="0.9" />
        <Stop offset="1" stopColor={colors.lilac2} stopOpacity="1" />
      </LinearGradient>
    </Defs>
    <Rect x="0" y="0" width="300" height="120" fill="url(#cover)" />
    <Circle cx="250" cy="10" r="70" fill="#ffffff" opacity="0.12" />
    <Circle cx="40" cy="120" r="55" fill="#ffffff" opacity="0.1" />
    <Circle cx="170" cy="70" r="24" fill="#ffffff" opacity="0.08" />
  </Svg>;
}

function Shimmer({ style, colors }: { style: object; colors: Palette }) {
  const pulse = useSharedValue(0.45);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 820, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [pulse]);
  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return <Animated.View style={[{ backgroundColor: colors.line }, style, animated]} />;
}

function ProfileSkeleton({ colors }: { colors: Palette }) {
  return <View style={[styles.identity, { gap: 12 }]} accessibilityLabel={t("profileScreen.loadingProfile")}>
    <Shimmer colors={colors} style={{ width: 180, height: 24, borderRadius: 8 }} />
    <Shimmer colors={colors} style={{ width: 110, height: 14, borderRadius: 6 }} />
    <Shimmer colors={colors} style={{ width: 200, height: 32, borderRadius: 16, marginTop: 6 }} />
    <Shimmer colors={colors} style={{ width: "86%", height: 14, borderRadius: 6, marginTop: 8 }} />
    <Shimmer colors={colors} style={{ width: "64%", height: 14, borderRadius: 6 }} />
  </View>;
}

/** A bottom sheet that eases up and fades its scrim; stays mounted through the exit. */
function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(open);
  const shown = useSharedValue(0);
  useEffect(() => {
    if (open) {
      setMounted(true);
      shown.value = withTiming(1, { duration: reduceMotion ? 120 : 320, easing: EASE_OUT });
    } else if (mounted) {
      shown.value = withTiming(0, { duration: reduceMotion ? 90 : 220, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(setMounted, false); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const scrim = useAnimatedStyle(() => ({ opacity: shown.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(shown.value, [0, 1], [reduceMotion ? 24 : 520, 0]) }], opacity: reduceMotion ? shown.value : 1 }));
  if (!mounted) return null;
  return <View style={StyleSheet.absoluteFill} pointerEvents={open ? "auto" : "none"}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} style={StyleSheet.absoluteFill} onPress={onClose} />
    </Animated.View>
    <KeyboardAvoidingView behavior="padding" style={styles.sheetHost} pointerEvents="box-none">
      <Animated.View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: insets.bottom + 16, maxHeight: "92%" }, panel]}>
        <View style={[styles.grabber, { backgroundColor: colors.line }]} />
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, { color: colors.ink }]}>{title}</Text>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("app.close")} pressedScale={0.9} onPress={onClose} style={[styles.sheetClose, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <Ionicons name="close" size={18} color={colors.ink} />
          </PressableScale>
        </View>
        {children}
      </Animated.View>
    </KeyboardAvoidingView>
  </View>;
}

function Chip({ label, selected, onPress, icon }: { label: string; selected: boolean; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap }) {
  const colors = useColors();
  return <PressableScale accessibilityRole="button" accessibilityState={{ selected }} pressedScale={0.95} onPress={() => { void Haptics.selectionAsync().catch(() => undefined); onPress(); }}
    style={[styles.chip, { borderColor: selected ? colors.purple : colors.line, backgroundColor: selected ? colors.lilac : colors.paper }]}>
    {icon ? <Ionicons name={icon} size={14} color={selected ? colors.purple : colors.muted} /> : null}
    <Text style={[styles.chipText, { color: selected ? colors.purple : colors.ink }]}>{label}</Text>
  </PressableScale>;
}

// ---------------------------------------------------------------------------
// Status editor
// ---------------------------------------------------------------------------

const PRIVACY_ICON: Record<StatusPrivacy, keyof typeof Ionicons.glyphMap> = { everyone: "globe-outline", contacts: "people-outline", nobody: "lock-closed-outline" };

function StatusEditor({ profile, onDone }: { profile: ProfileView; onDone: () => void }) {
  const colors = useColors();
  const current = visibleStatus(profile.status);
  const [text, setText] = useState(current?.text ?? "");
  const [emoji, setEmoji] = useState<string | null>(current?.emoji ?? null);
  const [clearAfter, setClearAfter] = useState<ClearAfter>(current ? clearAfterFor(current.expiresAt) : "today");
  const [privacy, setPrivacy] = useState<StatusPrivacy>(profile.statusPrivacy ?? "everyone");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<"save" | "clear" | null>(null);
  const [error, setError] = useState("");
  const canSave = text.trim().length > 0 || Boolean(emoji);

  async function save() {
    if (!canSave) return;
    setBusy("save"); setError("");
    try {
      const reply = await profileApi.setStatus({ text, emoji, clearAfter, privacy });
      publishMyProfile(reply.profile);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onDone();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(null); }
  }
  async function clear() {
    setBusy("clear"); setError("");
    try {
      const reply = await profileApi.clearStatus();
      publishMyProfile(reply.profile);
      onDone();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(null); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingBottom: 4 }}>
    <View style={[styles.statusInput, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <PressableScale accessibilityRole="button" accessibilityLabel={emoji ? t("profileScreen.changeEmoji") : t("profileScreen.pickAnEmoji")} pressedScale={0.9} onPress={() => setPicking((value) => !value)}
        style={[styles.emojiButton, { backgroundColor: colors.lilac }]}>
        {emoji ? <Text style={styles.emojiLarge}>{emoji}</Text> : <Ionicons name="happy-outline" size={22} color={colors.purple} />}
      </PressableScale>
      <TextInput
        value={text}
        onChangeText={(value) => setText(value.replace(/[\r\n]+/g, " ").slice(0, STATUS_TEXT_MAX))}
        placeholder={t("profileScreen.whatSYourStatus")}
        placeholderTextColor={colors.faint}
        selectionColor={colors.purple}
        maxLength={STATUS_TEXT_MAX}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        style={[styles.statusText, { color: colors.ink }]}
      />
      {text ? <Pressable accessibilityRole="button" accessibilityLabel={t("profileScreen.clearText")} hitSlop={8} onPress={() => setText("")}><Ionicons name="close-circle" size={18} color={colors.faint} /></Pressable> : null}
    </View>
    <Text style={[styles.counter, { color: text.length > STATUS_TEXT_MAX - 10 ? colors.amber : colors.faint }]}>{text.length}/{STATUS_TEXT_MAX}</Text>

    {picking ? <View style={styles.emojiGrid}>
      {STATUS_EMOJI.map((item) => <PressableScale key={item} accessibilityRole="button" accessibilityLabel={item} pressedScale={0.85}
        onPress={() => { setEmoji(item); setPicking(false); void Haptics.selectionAsync().catch(() => undefined); }}
        style={[styles.emojiCell, emoji === item && { backgroundColor: colors.lilac }]}><Text style={styles.emojiCellText}>{item}</Text></PressableScale>)}
      {emoji ? <PressableScale accessibilityRole="button" accessibilityLabel={t("profileScreen.noEmoji")} pressedScale={0.85} onPress={() => { setEmoji(null); setPicking(false); }} style={styles.emojiCell}>
        <Ionicons name="ban-outline" size={20} color={colors.muted} />
      </PressableScale> : null}
    </View> : null}

    <View style={{ gap: 4 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{t("profileScreen.quickPicks")}</Text>
      {STATUS_PRESETS.map((preset) => <Pressable key={preset.text} accessibilityRole="button" onPress={() => { setEmoji(preset.emoji); setText(preset.text); setClearAfter(preset.clearAfter); void Haptics.selectionAsync().catch(() => undefined); }}
        style={({ pressed }) => [styles.preset, pressed && { backgroundColor: colors.lilac }]}>
        <Text style={styles.presetEmoji}>{preset.emoji}</Text>
        <Text style={[styles.presetText, { color: colors.ink }]}>{preset.text}</Text>
        <Text style={[styles.presetClear, { color: colors.faint }]}>{CLEAR_AFTER.find((option) => option.id === preset.clearAfter)?.label}</Text>
      </Pressable>)}
    </View>

    <View style={{ gap: 8 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{t("profileScreen.clearAfter")}</Text>
      <View style={styles.chips}>{CLEAR_AFTER.map((option) => <Chip key={option.id} label={option.label} selected={clearAfter === option.id} onPress={() => setClearAfter(option.id)} />)}</View>
    </View>

    <View style={{ gap: 8 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{t("profileScreen.whoCanSeeIt")}</Text>
      <View style={styles.chips}>{STATUS_PRIVACY_OPTIONS.map((option) => <Chip key={option.id} icon={PRIVACY_ICON[option.id]} label={option.label} selected={privacy === option.id} onPress={() => setPrivacy(option.id)} />)}</View>
      <Text style={[styles.help, { color: colors.faint }]}>{STATUS_PRIVACY_OPTIONS.find((option) => option.id === privacy)?.detail}</Text>
    </View>

    {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <View style={styles.actions}>
      {current ? <PressableScale accessibilityRole="button" disabled={busy !== null} pressedScale={0.97} onPress={() => void clear()} style={[styles.secondary, { borderColor: colors.line, backgroundColor: colors.paper }]}>
        {busy === "clear" ? <ActivityIndicator color={colors.red} /> : <Text style={[styles.secondaryText, { color: colors.red }]}>{t("profileScreen.clearStatus")}</Text>}
      </PressableScale> : null}
      <PressableScale accessibilityRole="button" disabled={!canSave || busy !== null} pressedScale={0.97} onPress={() => void save()} style={[styles.primary, { backgroundColor: colors.purple }, (!canSave || busy !== null) && { opacity: 0.55 }]}>
        {busy === "save" ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>{t("profileScreen.saveStatus")}</Text>}
      </PressableScale>
    </View>
  </ScrollView>;
}

// ---------------------------------------------------------------------------
// Profile editor
// ---------------------------------------------------------------------------

function ProfileEditor({ profile, onDone }: { profile: ProfileView; onDone: () => void }) {
  const colors = useColors();
  const [displayName, setDisplayName] = useState(profile.displayName ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [uploading, setUploading] = useState<ProfileImageKind | null>(null);
  const [preview, setPreview] = useState<{ avatar?: string | null; cover?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const avatarUri = preview.avatar !== undefined ? preview.avatar : profile.avatarUrl;
  const coverUri = preview.cover !== undefined ? preview.cover : profile.coverUrl;
  const dirty = displayName.trim() !== (profile.displayName ?? "") || bio.trim() !== (profile.bio ?? "");

  async function upload(kind: ProfileImageKind, source: "library" | "camera") {
    setError("");
    try {
      const image = await pickProfileImage(kind, source);
      if (!image) return;
      setPreview((current) => ({ ...current, [kind]: image.uri }));
      setUploading(kind);
      const reply = await profileApi.uploadImage(kind, image.base64);
      publishMyProfile(reply.profile);
      setPreview((current) => ({ ...current, [kind]: undefined }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (cause) {
      setPreview((current) => ({ ...current, [kind]: undefined }));
      setError(errorText(cause));
    } finally { setUploading(null); }
  }
  async function remove(kind: ProfileImageKind) {
    setError(""); setUploading(kind);
    try {
      const reply = await profileApi.removeImage(kind);
      publishMyProfile(reply.profile);
    } catch (cause) { setError(errorText(cause)); } finally { setUploading(null); }
  }
  // The photo source picker is its own Modal so it always opens on top of the profile screen and the edit
  // sheet (an in-app alert card would be drawn by a host underneath the profile Modal on some phones).
  const [photoKind, setPhotoKind] = useState<ProfileImageKind | null>(null);
  function choose(kind: ProfileImageKind) {
    void Haptics.selectionAsync().catch(() => undefined);
    setPhotoKind(kind);
  }
  async function save() {
    if (!displayName.trim()) { setError(t("profileScreen.yourNameCanT")); return; }
    if (!dirty) { onDone(); return; }
    setBusy(true); setError("");
    try {
      const reply = await profileApi.updateAbout({ displayName: displayName.trim(), bio: bio.trim() || null });
      publishMyProfile(reply.profile);
      onDone();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  }

  return <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingBottom: 4 }}>
    <PhotoSourceSheet
      kind={photoKind}
      hasAvatar={Boolean(profile.avatarUrl)}
      hasCover={Boolean(profile.coverUrl)}
      onClose={() => setPhotoKind(null)}
      onPick={(kind, action) => { if (action === "remove") void remove(kind); else void upload(kind, action); }}
    />
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={t("profileScreen.changeCoverPhoto")} disabled={uploading !== null} onPress={() => choose("cover")} style={[styles.editCover, { borderColor: colors.line }]}>
        <Cover uri={coverUri} colors={colors} />
        <View style={styles.editCoverChip}><Ionicons name="image-outline" size={14} color="white" /><Text style={styles.editCoverText}>{coverUri ? t("profileScreen.changeCover") : t("profileScreen.addCover")}</Text></View>
        {uploading === "cover" ? <View style={styles.uploading}><ActivityIndicator color="white" /></View> : null}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("profileScreen.changeProfilePhoto")} disabled={uploading !== null} onPress={() => choose("avatar")} style={[styles.editAvatar, { backgroundColor: colors.bg, borderColor: colors.purple }]}>
        <PersonBadge person={{ ...profile, avatarUrl: avatarUri ?? null }} title={displayName || profile.username} size={78} />
        {uploading === "avatar" ? <View style={[styles.uploading, { borderRadius: 39 }]}><ActivityIndicator color="white" /></View> : null}
        <View style={[styles.editAvatarBadge, { backgroundColor: colors.purple, borderColor: colors.bg }]}><Ionicons name="camera" size={13} color="white" /></View>
      </Pressable>
    </View>

    <View style={{ gap: 7, marginTop: 30 }}>
      <Text style={[styles.label, { color: colors.muted }]}>{t("profileScreen.name")}</Text>
      <TextInput value={displayName} onChangeText={setDisplayName} maxLength={80} placeholder={t("authStory.howPeopleKnowYou")} placeholderTextColor={colors.faint} selectionColor={colors.purple}
        style={[styles.field, { color: colors.ink, backgroundColor: colors.paper, borderColor: colors.line }]} />
    </View>
    <View style={{ gap: 7 }}>
      <View style={styles.labelRow}><Text style={[styles.label, { color: colors.muted }]}>{t("profileScreen.bio")}</Text><Text style={[styles.counter, { color: bio.length > BIO_MAX - 15 ? colors.amber : colors.faint }]}>{bio.length}/{BIO_MAX}</Text></View>
      <TextInput value={bio} onChangeText={(value) => setBio(value.slice(0, BIO_MAX))} maxLength={BIO_MAX} multiline placeholder={t("profileScreen.aLineAboutYou")} placeholderTextColor={colors.faint} selectionColor={colors.purple}
        style={[styles.field, styles.bioField, { color: colors.ink, backgroundColor: colors.paper, borderColor: colors.line }]} />
    </View>

    {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
    <PressableScale accessibilityRole="button" disabled={busy || uploading !== null} pressedScale={0.97} onPress={() => void save()} style={[styles.primary, { backgroundColor: colors.purple }, (busy || uploading !== null) && { opacity: 0.6 }]}>
      {busy ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>{dirty ? t("profileScreen.saveChanges") : t("dateTimePicker.done")}</Text>}
    </PressableScale>
  </ScrollView>;
}

type PhotoAction = "camera" | "library" | "remove";

/**
 * "Take photo / Choose from library / Remove" for the profile and cover photos.
 * A transparent Modal opened after the profile Modal, so Android stacks it on top. The scrim fades and the
 * panel eases up (timing only, no bounce); it stays mounted through the exit, and the chosen action runs
 * once the sheet is gone so the camera or gallery never opens under a half-closed sheet.
 */
function PhotoSourceSheet({ kind, hasAvatar, hasCover, onClose, onPick }: { kind: ProfileImageKind | null; hasAvatar: boolean; hasCover: boolean; onClose: () => void; onPick: (kind: ProfileImageKind, action: PhotoAction) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const [shownKind, setShownKind] = useState<ProfileImageKind | null>(kind);
  const [visible, setVisible] = useState(kind !== null);
  const pending = useRef<PhotoAction | null>(null);
  const shown = useSharedValue(0);
  const finish = useCallback(() => {
    setVisible(false);
    const action = pending.current;
    pending.current = null;
    if (action && shownKind) onPick(shownKind, action);
  }, [onPick, shownKind]);
  useEffect(() => {
    if (kind) {
      pending.current = null;
      setShownKind(kind);
      setVisible(true);
      shown.value = withTiming(1, { duration: reduceMotion ? 120 : 300, easing: EASE_OUT });
    } else if (visible) {
      shown.value = withTiming(0, { duration: reduceMotion ? 90 : 210, easing: EASE_IN }, (done) => { if (done) scheduleOnRN(finish); });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  const scrim = useAnimatedStyle(() => ({ opacity: shown.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(shown.value, [0, 1], [reduceMotion ? 16 : 360, 0]) }], opacity: reduceMotion ? shown.value : 1 }));
  if (!visible || !shownKind) return null;
  const avatar = shownKind === "avatar";
  const has = avatar ? hasAvatar : hasCover;
  const pick = (action: PhotoAction) => { pending.current = action; onClose(); };
  const options: { action: PhotoAction; icon: keyof typeof Ionicons.glyphMap; label: string; danger?: boolean }[] = [
    { action: "camera", icon: "camera-outline", label: t("profileScreen.takePhoto") },
    { action: "library", icon: "images-outline", label: t("profileScreen.chooseFromLibrary") },
    ...(has ? [{ action: "remove" as const, icon: "trash-outline" as const, label: t("agentScreens.remove"), danger: true }] : []),
  ];
  return <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} style={StyleSheet.absoluteFill} onPress={onClose} />
    </Animated.View>
    <View style={styles.sheetHost} pointerEvents="box-none">
      <Animated.View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: insets.bottom + 14 }, panel]}>
        <View style={[styles.grabber, { backgroundColor: colors.line }]} />
        <Text accessibilityRole="header" style={[styles.sheetTitle, { color: colors.ink }]}>{avatar ? t("profileScreen.profilePhoto") : t("profileScreen.coverPhoto")}</Text>
        <Text style={[styles.photoHint, { color: colors.muted }]}>{avatar ? t("profileScreen.aSquarePhotoPeople") : t("profileScreen.aWidePhotoAcross")}</Text>
        <View style={[styles.photoOptions, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          {options.map((option, index) => <Pressable
            key={option.action}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            onPress={() => pick(option.action)}
            style={({ pressed }) => [styles.photoOption, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }, pressed && { backgroundColor: colors.lilac }]}
          >
            <View style={[styles.photoOptionIcon, { backgroundColor: option.danger ? "rgba(251,113,133,0.14)" : colors.lilac }]}>
              <Ionicons name={option.icon} size={19} color={option.danger ? colors.red : colors.purple} />
            </View>
            <Text style={[styles.photoOptionText, { color: option.danger ? colors.red : colors.ink }]}>{option.label}</Text>
          </Pressable>)}
        </View>
        <PressableScale accessibilityRole="button" pressedScale={0.97} onPress={onClose} style={[styles.photoCancel, { borderColor: colors.line }]}>
          <Text style={[styles.photoCancelText, { color: colors.ink }]}>{t("app.cancel")}</Text>
        </PressableScale>
      </Animated.View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  photoHint: { fontSize: 13.5, lineHeight: 19, marginTop: 4, marginBottom: 14 },
  photoOptions: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  photoOption: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14 },
  photoOptionIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  photoOptionText: { fontSize: 15.5, fontWeight: "600", flex: 1 },
  photoCancel: { minHeight: 50, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center", marginTop: 12 },
  photoCancelText: { fontSize: 15.5, fontWeight: "700" },
  card: { borderRadius: 22, borderWidth: 1, overflow: "hidden", marginBottom: 22 },
  cardCover: { height: 64, overflow: "hidden" },
  cardBody: { flexDirection: "row", alignItems: "flex-start", gap: 14, paddingHorizontal: 16, paddingBottom: 16, marginTop: -30 },
  cardAvatar: { padding: 3, borderRadius: 40 },
  cardName: { fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  cardHandle: { fontSize: 13, marginTop: 1 },
  cardHint: { fontSize: 12.5, marginTop: 5, fontWeight: "600" },
  cardChevron: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", marginTop: 34 },

  coverShade: { backgroundColor: "rgba(0,0,0,0.08)" },
  body: { paddingHorizontal: 22, borderTopStartRadius: 26, borderTopEndRadius: 26, marginTop: -22 },
  avatarWrap: { alignSelf: "center", marginTop: -AVATAR / 2 - 6 },
  avatarRing: { padding: 4, borderRadius: AVATAR, borderWidth: 2 },
  avatarBadge: { position: "absolute", right: 2, bottom: 6, width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", borderWidth: 3 },
  identity: { alignItems: "center", paddingTop: 12 },
  name: { fontFamily: "Georgia", fontSize: 27, lineHeight: 33, letterSpacing: -0.5, textAlign: "center" },
  handle: { fontSize: 14, marginTop: 3 },
  expiry: { fontSize: 11.5, marginTop: 6 },
  addStatus: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 14, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderStyle: "dashed" },
  addStatusText: { fontSize: 13.5, fontWeight: "600" },
  bio: { fontSize: 15, lineHeight: 22, textAlign: "center", marginTop: 16, paddingHorizontal: 8 },
  bioHint: { fontSize: 14, lineHeight: 20, textAlign: "center", marginTop: 16 },
  actions: { flexDirection: "row", gap: 10, marginTop: 22, alignSelf: "stretch" },
  primary: { flex: 1, minHeight: 48, borderRadius: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  primaryText: { color: "white", fontSize: 15, fontWeight: "700" },
  secondary: { flex: 1, minHeight: 48, borderRadius: 16, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  secondaryText: { fontSize: 15, fontWeight: "700" },
  privacyRow: { flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch", marginTop: 14, padding: 14, borderRadius: 16, borderWidth: 1 },
  privacyText: { fontSize: 13.5, flex: 1 },
  error: { fontSize: 13.5, lineHeight: 19, marginTop: 12, textAlign: "center" },
  topBar: { position: "absolute", left: 0, right: 0, top: 0, alignItems: "center", justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 70 },
  topTitle: { fontSize: 16, fontWeight: "700" },
  closeButton: { position: "absolute", left: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.34)", alignItems: "center", justifyContent: "center" },

  sheetHost: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopStartRadius: 28, borderTopEndRadius: 28, paddingHorizontal: 20, paddingTop: 8, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: -6 }, elevation: 18 },
  grabber: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, marginBottom: 10 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  sheetTitle: { fontFamily: "Georgia", fontSize: 22, letterSpacing: -0.3 },
  sheetClose: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: "center", justifyContent: "center" },

  statusInput: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 18, padding: 8, paddingRight: 14 },
  emojiButton: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  emojiLarge: { fontSize: 24 },
  statusText: { flex: 1, fontSize: 16, minHeight: 40 },
  counter: { fontSize: 11.5, alignSelf: "flex-end", marginTop: -10 },
  emojiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  emojiCell: { width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  emojiCellText: { fontSize: 24 },
  label: { fontSize: 10.5, letterSpacing: 1.2, fontWeight: "700" },
  labelRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  preset: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 12 },
  presetEmoji: { fontSize: 19, width: 26, textAlign: "center" },
  presetText: { flex: 1, fontSize: 15 },
  presetClear: { fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  chipText: { fontSize: 13.5, fontWeight: "600" },
  help: { fontSize: 12 },

  editCover: { height: 112, borderRadius: 18, overflow: "hidden", borderWidth: 1 },
  editCoverChip: { position: "absolute", right: 10, bottom: 10, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(0,0,0,0.45)", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  editCoverText: { color: "white", fontSize: 12.5, fontWeight: "700" },
  editAvatar: { position: "absolute", left: 16, bottom: -34, padding: 3, borderRadius: 48, borderWidth: 2 },
  editAvatarBadge: { position: "absolute", right: -2, bottom: -2, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  uploading: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center" },
  field: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  bioField: { minHeight: 92, textAlignVertical: "top" },
});
