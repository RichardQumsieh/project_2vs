import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Conversation, type User } from "./api";
import { GroupAvatar, LocalGroupPhoto } from "./group-avatar";
import {
  GROUP_CREATE_STEPS, GROUP_DESCRIPTION_MAX, GROUP_MAX_MEMBERS, GROUP_MIN_OTHERS, GROUP_NAME_MAX,
  checkStep, createGroupBody, nextStep, previousStep, toggleMember, type GroupCreateStep,
} from "./group-create-model";
import { pickGroupPhoto, type PreparedGroupPhoto } from "./group-photo";
import { dirIcon, isRTL, t } from "./i18n";
import { PersonBadge } from "./person-badge";
import { ActionButton, Notice } from "./ui";
import { useColors } from "./theme";

const STEP_LABEL: Record<GroupCreateStep, "groups.stepMembers" | "groups.stepDetails" | "groups.stepReview"> = {
  members: "groups.stepMembers",
  details: "groups.stepDetails",
  review: "groups.stepReview",
};

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Guided group creation: pick members, set name/photo/description, review, then create. */
export function NewGroupFlow({ visible, cookie, onClose, onCreated }: {
  visible: boolean;
  cookie: string;
  onClose: () => void;
  onCreated: (conversation: Conversation) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const rtl = isRTL();
  const [step, setStep] = useState<GroupCreateStep>("members");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<User[]>([]);
  const [selected, setSelected] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<PreparedGroupPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [createdWithoutPhoto, setCreatedWithoutPhoto] = useState<Conversation | null>(null);

  const progress = useSharedValue(1 / 3);
  useEffect(() => {
    progress.value = withTiming((GROUP_CREATE_STEPS.indexOf(step) + 1) / 3, { duration: 260, easing: Easing.out(Easing.cubic) });
  }, [step, progress]);
  const barStyle = useAnimatedStyle(() => ({ width: progress.value * 100 + "%" }));

  useEffect(() => {
    if (!visible) return;
    setStep("members"); setQuery(""); setPeople([]); setSelected([]); setName(""); setDescription("");
    setPhoto(null); setError(""); setBusy(false); setCreatedWithoutPhoto(null);
  }, [visible]);

  useEffect(() => {
    if (!visible || step !== "members" || query.trim().length < 2) { setPeople([]); return; }
    let live = true;
    const timer = setTimeout(() => {
      setSearching(true);
      api.lookupPeople(cookie, query.trim())
        .then((result) => { if (live) { setPeople(result.users); setError(""); } })
        .catch((cause) => { if (live) setError(message(cause, t("app.noOneFoundYet"))); })
        .finally(() => { if (live) setSearching(false); });
    }, 260);
    return () => { live = false; clearTimeout(timer); };
  }, [cookie, query, step, visible]);

  const draft = { memberIds: selected.map((person) => person.id), name, description, photoBase64: photo?.base64 ?? null };
  const stepCheck = checkStep(step, draft);
  const align = { textAlign: rtl ? "right" : "left" } as const;

  async function choosePhoto() {
    setError("");
    try {
      const picked = await pickGroupPhoto();
      if (picked) setPhoto(picked);
    } catch (cause) {
      setError(message(cause, t("groups.couldNotPickPhoto")));
    }
  }

  function goNext() {
    if (!stepCheck.ok) {
      if (stepCheck.reason === "name") setError(t("groups.nameRequired"));
      return;
    }
    setError("");
    setStep(nextStep(step));
  }

  function goBack() {
    const previous = previousStep(step);
    setError("");
    if (previous) setStep(previous);
    else onClose();
  }

  async function create() {
    if (!checkStep("review", draft).ok || busy) return;
    setBusy(true); setError("");
    let conversation: Conversation;
    try {
      conversation = await api.createGroup(cookie, createGroupBody(draft));
    } catch (cause) {
      setError(message(cause, t("groups.nameRequired")));
      setBusy(false);
      return;
    }
    if (photo) {
      try {
        const uploaded = await api.uploadGroupPhoto(conversation.id, photo.base64);
        conversation = { ...conversation, photoUrl: uploaded.photoUrl };
      } catch (cause) {
        setCreatedWithoutPhoto(conversation);
        setError(t("groups.photoFailedAfterCreate", { error: message(cause, t("groups.couldNotUpdatePhoto")) }));
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    onCreated(conversation);
  }

  const photoPreview = (size: number) => photo
    ? <LocalGroupPhoto uri={photo.uri} size={size} />
    : <GroupAvatar conversationId={name || "new"} title={name || "#"} size={size} />;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={goBack}>
      <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: Math.max(insets.top, 12) }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("groups.back")} hitSlop={10} onPress={goBack} style={styles.iconBtn}>
            <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.ink} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.ink }, align]}>{t("groups.newGroup")}</Text>
            <Text style={[{ color: colors.muted, fontSize: 12 }, align]}>{t("groups.stepOf", { step: GROUP_CREATE_STEPS.indexOf(step) + 1 })} · {t(STEP_LABEL[step])}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t("groups.cancel")} hitSlop={10} onPress={onClose} style={styles.iconBtn}>
            <Ionicons name="close" size={22} color={colors.ink} />
          </Pressable>
        </View>
        <View style={[styles.track, { backgroundColor: colors.line }]}>
          <Animated.View style={[styles.fill, { backgroundColor: colors.purple }, barStyle as never]} />
        </View>

        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 24 }]} keyboardShouldPersistTaps="handled">
          {step === "members" ? <>
            <Text style={[styles.h2, { color: colors.ink }, align]}>{t("groups.pickMembersTitle")}</Text>
            <Text style={[{ color: colors.muted, lineHeight: 19 }, align]}>{t("groups.pickMembersHint")}</Text>
            {selected.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {selected.map((person) => <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={person.displayName || person.username} onPress={() => setSelected((current) => current.filter((item) => item.id !== person.id))} style={[styles.chip, { backgroundColor: colors.lilac }]}>
                <PersonBadge person={person} size={26} />
                <Text numberOfLines={1} style={{ color: colors.ink, fontWeight: "600", maxWidth: 110 }}>{person.displayName || person.username}</Text>
                <Ionicons name="close-circle" size={16} color={colors.muted} />
              </Pressable>)}
            </ScrollView> : null}
            <TextInput value={query} onChangeText={setQuery} placeholder={t("app.searchByNameOr")} placeholderTextColor={colors.faint} autoCapitalize="none" style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }, align]} />
            {searching ? <ActivityIndicator color={colors.purple} style={{ marginTop: 20 }} /> : query.trim().length < 2 ? <Text style={[styles.hint, { color: colors.muted }]}>{t("app.enterAtLeastTwo")}</Text> : people.length ? people.map((person) => {
              const on = selected.some((item) => item.id === person.id);
              const full = !on && selected.length >= GROUP_MAX_MEMBERS - 1;
              return <Pressable key={person.id} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: full }} disabled={full} onPress={() => {
                const ids = toggleMember(selected.map((item) => item.id), person.id);
                setSelected((current) => ids.includes(person.id) ? (current.some((item) => item.id === person.id) ? current : [...current, person]) : current.filter((item) => item.id !== person.id));
              }} style={[styles.personRow, { borderBottomColor: colors.line, opacity: full ? 0.5 : 1 }]}>
                <PersonBadge person={person} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={[{ color: colors.ink, fontWeight: "700" }, align]}>{person.displayName || person.username}</Text>
                  <Text style={[{ color: colors.muted, fontSize: 12 }, align]}>@{person.username}</Text>
                </View>
                <View style={[styles.check, { borderColor: colors.line }, on && { backgroundColor: colors.purple, borderColor: colors.purple }]}>{on ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}</View>
              </Pressable>;
            }) : <Text style={[styles.hint, { color: colors.muted }]}>{t("app.noOneFoundYet")}</Text>}
          </> : null}

          {step === "details" ? <>
            <Text style={[styles.h2, { color: colors.ink }, align]}>{t("groups.detailsTitle")}</Text>
            <Text style={[styles.label, { color: colors.muted }, align]}>{t("groups.photoLabel")}</Text>
            <View style={styles.photoRow}>
              <Pressable accessibilityRole="button" accessibilityLabel={photo ? t("groups.changePhoto") : t("groups.addPhoto")} onPress={() => void choosePhoto()}>
                {photoPreview(84)}
                <View style={[styles.cameraBadge, { backgroundColor: colors.purple, borderColor: colors.bg }]}><Ionicons name="camera" size={14} color="#FFFFFF" /></View>
              </Pressable>
              <View style={{ gap: 6 }}>
                <Pressable accessibilityRole="button" onPress={() => void choosePhoto()}><Text style={{ color: colors.purple, fontWeight: "700" }}>{photo ? t("groups.changePhoto") : t("groups.addPhoto")}</Text></Pressable>
                {photo ? <Pressable accessibilityRole="button" onPress={() => setPhoto(null)}><Text style={{ color: colors.red, fontWeight: "700" }}>{t("groups.removePhoto")}</Text></Pressable> : null}
              </View>
            </View>
            <Text style={[styles.label, { color: colors.muted }, align]}>{t("groups.nameLabel")}</Text>
            <TextInput value={name} onChangeText={setName} placeholder={t("groups.namePlaceholder")} placeholderTextColor={colors.faint} maxLength={GROUP_NAME_MAX} style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }, align]} />
            <Text style={[styles.label, { color: colors.muted }, align]}>{t("groups.descriptionLabel")}</Text>
            <TextInput value={description} onChangeText={setDescription} placeholder={t("groups.descriptionPlaceholder")} placeholderTextColor={colors.faint} maxLength={GROUP_DESCRIPTION_MAX} multiline style={[styles.input, styles.multiline, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }, align]} />
          </> : null}

          {step === "review" ? <>
            <Text style={[styles.h2, { color: colors.ink }, align]}>{t("groups.reviewTitle")}</Text>
            <Text style={[{ color: colors.muted }, align]}>{t("groups.reviewHint")}</Text>
            <View style={styles.reviewHero}>
              {photoPreview(96)}
              <Text style={[styles.reviewName, { color: colors.ink }]}>{name.trim()}</Text>
              {!photo ? <Text style={{ color: colors.muted, fontSize: 12 }}>{t("groups.noPhoto")}</Text> : null}
            </View>
            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <View style={styles.cardHead}>
                <Text style={[styles.label, { color: colors.muted }]}>{t("groups.description")}</Text>
                <Pressable accessibilityRole="button" onPress={() => setStep("details")}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("groups.edit")}</Text></Pressable>
              </View>
              <Text style={[{ color: description.trim() ? colors.ink : colors.muted, lineHeight: 20 }, align]}>{description.trim() || t("groups.noDescription")}</Text>
            </View>
            <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <View style={styles.cardHead}>
                <Text style={[styles.label, { color: colors.muted }]}>{t("groups.reviewMembers", { count: selected.length + 1 })}</Text>
                <Pressable accessibilityRole="button" onPress={() => setStep("members")}><Text style={{ color: colors.purple, fontWeight: "700" }}>{t("groups.edit")}</Text></Pressable>
              </View>
              <View style={styles.memberLine}><Ionicons name="star" size={16} color={colors.purple} /><Text style={{ color: colors.ink, fontWeight: "700" }}>{t("groups.reviewYou")}</Text></View>
              {selected.map((person) => <View key={person.id} style={styles.memberLine}>
                <PersonBadge person={person} size={32} />
                <View style={{ flex: 1 }}>
                  <Text style={[{ color: colors.ink, fontWeight: "600" }, align]}>{person.displayName || person.username}</Text>
                  <Text style={[{ color: colors.muted, fontSize: 12 }, align]}>@{person.username}</Text>
                </View>
              </View>)}
            </View>
            <View style={styles.secure}><Ionicons name="shield-checkmark" size={14} color="#34D399" /><Text style={{ color: colors.muted, fontSize: 12 }}>{t("groups.encryptedNote")}</Text></View>
          </> : null}

          {!!error && <Notice text={error} />}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12), borderTopColor: colors.line, backgroundColor: colors.bg }]}>
          {createdWithoutPhoto ? <ActionButton title={t("groups.openGroup")} icon={dirIcon("arrow-forward")} onPress={() => onCreated(createdWithoutPhoto)} />
            : step === "members" ? <>
              <Text style={{ color: colors.muted, fontSize: 12, textAlign: "center" }}>{t("app.peopleSelected", { count: selected.length })}</Text>
              <ActionButton title={t("groups.next")} icon={dirIcon("arrow-forward")} onPress={goNext} disabled={selected.length < GROUP_MIN_OTHERS} />
            </> : step === "details" ? <ActionButton title={t("groups.next")} icon={dirIcon("arrow-forward")} onPress={goNext} disabled={!name.trim()} />
              : <ActionButton title={busy ? t("groups.creating") : t("groups.create")} icon="people" onPress={() => void create()} busy={busy} />}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: "Georgia", fontSize: 22 },
  track: { height: 3, marginHorizontal: 16, borderRadius: 2, overflow: "hidden" },
  fill: { height: 3, borderRadius: 2 },
  content: { padding: 16, gap: 10 },
  h2: { fontSize: 18, fontWeight: "800" },
  label: { fontSize: 12, fontWeight: "700", letterSpacing: 0.3, textTransform: "uppercase", marginTop: 6 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  multiline: { minHeight: 96, textAlignVertical: "top" },
  hint: { textAlign: "center", paddingTop: 28 },
  chips: { gap: 8, paddingVertical: 4 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 999 },
  personRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth },
  check: { width: 22, height: 22, borderRadius: 8, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  photoRow: { flexDirection: "row", alignItems: "center", gap: 18 },
  cameraBadge: { position: "absolute", right: 0, bottom: 0, width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  reviewHero: { alignItems: "center", gap: 6, paddingVertical: 8 },
  reviewName: { fontFamily: "Georgia", fontSize: 24 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  memberLine: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 },
  secure: { flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center", marginTop: 4 },
  footer: { paddingHorizontal: 16, paddingTop: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
});
