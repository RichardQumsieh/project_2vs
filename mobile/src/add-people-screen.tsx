import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, type Conversation, type SessionUser, type User } from "./api";
import { MyQrSheet, QrScanner } from "./contact-qr-ui";
import {
  DISCOVERABILITY_OPTIONS,
  generateRoomCode,
  normalizeInterestsDraft,
  type Discoverability,
  type NearbyStatus,
  type SuggestionItem,
} from "./discovery-model";
import { PressableScale } from "./motion";
import { useColors } from "./theme";
import { t, type CopyKey } from "./i18n";

const DISCOVERABILITY_COPY: Record<Discoverability, { label: CopyKey; detail: CopyKey }> = {
  everyone: { label: "addPeople.everyone", detail: "addPeople.everyoneDetail" },
  exact: { label: "addPeople.exact", detail: "addPeople.exactDetail" },
  nobody: { label: "addPeople.nobody", detail: "addPeople.nobodyDetail" },
};

function kindLabel(kind: SuggestionItem["kind"]): string {
  if (kind === "mutual") return t("addPeople.kindMutual");
  if (kind === "interests") return t("addPeople.kindInterests");
  return t("addPeople.kindSophia");
}

function remainingLabel(expiresAt: string | null, nowMs = Date.now()): string {
  if (!expiresAt) return "";
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (diffMs <= 0) return t("addPeople.expired");
  const mins = Math.ceil(diffMs / 60_000);
  return mins === 1 ? t("addPeople.oneMinLeft") : t("addPeople.minsLeft", { count: mins });
}

type AddPeopleTab = "search" | "suggestions" | "nearby" | "privacy";

const TABS: { id: AddPeopleTab; label: CopyKey; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: "search", label: "addPeople.tabSearch", icon: "search-outline" },
  { id: "suggestions", label: "addPeople.tabForYou", icon: "sparkles-outline" },
  { id: "nearby", label: "addPeople.tabNearby", icon: "radio-outline" },
  { id: "privacy", label: "addPeople.tabPrivacy", icon: "shield-checkmark-outline" },
];

export function AddPeopleSheet({
  visible,
  cookie,
  profile,
  initialTab = "search",
  onClose,
  onOpenConversation,
}: {
  visible: boolean;
  cookie: string;
  profile: SessionUser;
  initialTab?: AddPeopleTab;
  onClose: () => void;
  onOpenConversation?: (conversation: Conversation) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<AddPeopleTab>(initialTab);
  const [qrView, setQrView] = useState<"mine" | "scan" | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  // Search state
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<User[]>([]);
  const [searching, setSearching] = useState(false);
  const [startingUserId, setStartingUserId] = useState<string | null>(null);

  // Settings & Suggestions state
  const [discoverability, setDiscoverability] = useState<Discoverability>("everyone");
  const [showInSuggestions, setShowInSuggestions] = useState(false);
  const [interestsDraft, setInterestsDraft] = useState((profile.interests ?? []).join(", "));
  const [savingSettings, setSavingSettings] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // Blocks state
  const [blockedUsers, setBlockedUsers] = useState<{ user: User; blockedAt: string }[]>([]);

  // Nearby state
  const [nearby, setNearby] = useState<NearbyStatus>({ active: false, expiresAt: null, hasArea: false, roomCode: null, people: [] });
  const [roomInput, setRoomInput] = useState("");
  const [nearbyBusy, setNearbyBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setTab(initialTab);
      setError("");
      setInfo("");
    }
  }, [visible, initialTab]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.discoverySettings(cookie);
      setDiscoverability(res.discoverability);
      setShowInSuggestions(res.showInSuggestions);
      setInterestsDraft(res.interests.join(", "));
    } catch {
      // Older server fallback
    }
  }, [cookie]);

  const loadSuggestions = useCallback(async () => {
    setLoadingSuggestions(true);
    try {
      const res = await api.suggestions(cookie);
      setSuggestions(res.suggestions);
      setShowInSuggestions(res.showInSuggestions);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.loadSuggestionsFailed"));
    } finally {
      setLoadingSuggestions(false);
    }
  }, [cookie]);

  const loadBlocks = useCallback(async () => {
    try {
      const res = await api.blocks(cookie);
      setBlockedUsers(res.blocks);
    } catch {
      setBlockedUsers([]);
    }
  }, [cookie]);

  const loadNearby = useCallback(async () => {
    try {
      const res = await api.nearbyStatus(cookie);
      setNearby(res);
    } catch {
      // ignore transient poll errors
    }
  }, [cookie]);

  useEffect(() => {
    if (!visible) return;
    void loadSettings();
    if (tab === "suggestions") void loadSuggestions();
    if (tab === "privacy") void loadBlocks();
    if (tab === "nearby") void loadNearby();
  }, [visible, tab, loadSettings, loadSuggestions, loadBlocks, loadNearby]);

  // Poll nearby while active and visible
  useEffect(() => {
    if (!visible || tab !== "nearby" || !nearby.active) return;
    const timer = setInterval(() => { void loadNearby(); }, 10_000);
    return () => clearInterval(timer);
  }, [visible, tab, nearby.active, loadNearby]);

  // Debounced username search
  useEffect(() => {
    if (!visible || tab !== "search") return;
    const trimmed = query.trim();
    if (trimmed.length < 2) { setResults([]); setSearching(false); return; }
    let alive = true;
    setSearching(true);
    setError("");
    const timer = setTimeout(() => {
      void api.lookupPeople(cookie, trimmed)
        .then((res) => { if (alive) setResults(res.users); })
        .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : t("addPeople.searchFailed")); })
        .finally(() => { if (alive) setSearching(false); });
    }, 220);
    return () => { alive = false; clearTimeout(timer); };
  }, [visible, tab, query, cookie]);

  async function startRequest(person: User) {
    setStartingUserId(person.id);
    setError("");
    setInfo("");
    try {
      const convo = await api.createDirect(cookie, person.username);
      if (onOpenConversation) {
        onClose();
        onOpenConversation(convo);
      } else {
        setInfo(`Message request ready for @${person.username}. Open your Inbox to send your first message.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.startFailed"));
    } finally {
      setStartingUserId(null);
    }
  }

  async function shareInviteLink() {
    setError("");
    try {
      const invite = await api.myContactInvite();
      const link = invite.url || invite.appUrl;
      await Share.share({
        message: `Add me on Sophia (@${profile.username}): ${link}`,
        url: link,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.shareFailed"));
    }
  }

  async function updateSettings(patch: { discoverability?: Discoverability; showInSuggestions?: boolean; interests?: string[] }) {
    setSavingSettings(true);
    setError("");
    try {
      const res = await api.updateDiscoverySettings(cookie, patch);
      setDiscoverability(res.discoverability);
      setShowInSuggestions(res.showInSuggestions);
      setInterestsDraft(res.interests.join(", "));
      if (patch.interests || patch.showInSuggestions !== undefined) {
        void loadSuggestions();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.saveFailed"));
    } finally {
      setSavingSettings(false);
    }
  }

  async function startNearbyWithArea() {
    setNearbyBusy(true);
    setError("");
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setError(t("addPeople.locationDenied"));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const roomCode = roomInput.trim().length === 4 ? roomInput.trim() : undefined;
      await api.nearbyStart(cookie, { lat: pos.coords.latitude, lng: pos.coords.longitude, roomCode });
      await loadNearby();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.nearbyFailed"));
    } finally {
      setNearbyBusy(false);
    }
  }

  async function startNearbyWithRoom() {
    const code = roomInput.trim();
    if (!/^\d{4}$/.test(code)) {
      setError(t("addPeople.enterRoomCode"));
      return;
    }
    setNearbyBusy(true);
    setError("");
    try {
      await api.nearbyStart(cookie, { roomCode: code });
      await loadNearby();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.joinFailed"));
    } finally {
      setNearbyBusy(false);
    }
  }

  async function stopNearby() {
    setNearbyBusy(true);
    setError("");
    try {
      await api.nearbyStop(cookie);
      setNearby({ active: false, expiresAt: null, hasArea: false, roomCode: null, people: [] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.stopNearbyFailed"));
    } finally {
      setNearbyBusy(false);
    }
  }

  async function unblock(userId: string) {
    try {
      await api.unblockUser(userId);
      setBlockedUsers((cur) => cur.filter((row) => row.user.id !== userId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("addPeople.unblockFailed"));
    }
  }

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <View style={[styles.scrim, { backgroundColor: colors.scrim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t("addPeople.close")} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(20, insets.bottom + 10) }]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.ink }]}>{t("addPeople.title")}</Text>
              <Text style={[styles.sub, { color: colors.muted }]}>{t("addPeople.subtitle")}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t("requests.closeLabel")} onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>

          <View style={styles.tabs} accessibilityRole="tablist">
            {TABS.map((item) => {
              const on = tab === item.id;
              return (
                <PressableScale
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  onPress={() => { setTab(item.id); setError(""); setInfo(""); }}
                  style={[styles.tab, on ? { backgroundColor: colors.purple } : { borderColor: colors.line, borderWidth: 1, backgroundColor: colors.paper }]}
                >
                  <Ionicons name={item.icon} size={14} color={on ? "#FFFFFF" : colors.ink} />
                  <Text style={[styles.tabText, { color: on ? "#FFFFFF" : colors.ink }]}>{t(item.label)}</Text>
                </PressableScale>
              );
            })}
          </View>

          {error ? <Text style={[styles.error, { color: colors.red }]}>{error}</Text> : null}
          {info ? <Text style={[styles.info, { color: colors.purple }]}>{info}</Text> : null}

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {tab === "search" ? (
              <>
                <View style={styles.quickRow}>
                  <PressableScale accessibilityRole="button" onPress={() => setQrView("mine")} style={[styles.quickBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <Ionicons name="qr-code-outline" size={18} color={colors.purple} />
                    <Text style={[styles.quickText, { color: colors.ink }]}>{t("addPeople.myQr")}</Text>
                  </PressableScale>
                  <PressableScale accessibilityRole="button" onPress={() => setQrView("scan")} style={[styles.quickBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <Ionicons name="scan-outline" size={18} color={colors.purple} />
                    <Text style={[styles.quickText, { color: colors.ink }]}>{t("addPeople.scanQr")}</Text>
                  </PressableScale>
                  <PressableScale accessibilityRole="button" onPress={() => void shareInviteLink()} style={[styles.quickBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <Ionicons name="share-outline" size={18} color={colors.purple} />
                    <Text style={[styles.quickText, { color: colors.ink }]}>{t("addPeople.shareLink")}</Text>
                  </PressableScale>
                </View>

                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t("addPeople.searchPlaceholder")}
                  placeholderTextColor={colors.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, { color: colors.ink, borderColor: colors.line, backgroundColor: colors.paper }]}
                />

                {searching ? (
                  <ActivityIndicator color={colors.purple} style={{ marginVertical: 20 }} />
                ) : query.trim().length < 2 ? (
                  <Text style={[styles.hint, { color: colors.muted }]}>
                    {t("addPeople.typeMore")}
                  </Text>
                ) : results.length === 0 ? (
                  <Text style={[styles.hint, { color: colors.muted }]}>{t("addPeople.noResults")}</Text>
                ) : results.map((person) => (
                  <View key={person.id} style={[styles.personCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <View style={[styles.avatar, { backgroundColor: colors.lilac }]}>
                      <Text style={[styles.avatarText, { color: colors.purple }]}>{(person.displayName || person.username).slice(0, 1).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{person.displayName || person.username}</Text>
                      <Text style={[styles.handle, { color: colors.muted }]}>@{person.username}</Text>
                    </View>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={startingUserId === person.id}
                      onPress={() => void startRequest(person)}
                      style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                    >
                      {startingUserId === person.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.pillBtnText}>{t("addPeople.message")}</Text>}
                    </PressableScale>
                  </View>
                ))}
              </>
            ) : null}

            {tab === "suggestions" ? (
              <>
                <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.showMe")}</Text>
                      <Text style={[styles.cardCopy, { color: colors.muted }]}>{t("addPeople.showMeDetail")}</Text>
                    </View>
                    <Switch
                      value={showInSuggestions}
                      onValueChange={(value) => void updateSettings({ showInSuggestions: value })}
                      trackColor={{ false: colors.line, true: colors.purple }}
                    />
                  </View>
                </View>

                <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.interests")}</Text>
                  <Text style={[styles.cardCopy, { color: colors.muted }]}>{t("addPeople.interestsDetail")}</Text>
                  <View style={styles.interestRow}>
                    <TextInput
                      value={interestsDraft}
                      onChangeText={setInterestsDraft}
                      placeholder={t("addPeople.interestsPlaceholder")}
                      placeholderTextColor={colors.faint}
                      style={[styles.input, { flex: 1, color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
                    />
                    <PressableScale
                      accessibilityRole="button"
                      disabled={savingSettings}
                      onPress={() => void updateSettings({ interests: normalizeInterestsDraft(interestsDraft) })}
                      style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                    >
                      <Text style={styles.pillBtnText}>{t("addPeople.save")}</Text>
                    </PressableScale>
                  </View>
                </View>

                {loadingSuggestions ? (
                  <ActivityIndicator color={colors.purple} style={{ marginVertical: 20 }} />
                ) : suggestions.length === 0 ? (
                  <Text style={[styles.hint, { color: colors.muted }]}>
                    {t("addPeople.noSuggestions")}
                  </Text>
                ) : suggestions.map((item) => (
                  <View key={item.user.id} style={[styles.personCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    <View style={[styles.avatar, { backgroundColor: colors.lilac }]}>
                      <Text style={[styles.avatarText, { color: colors.purple }]}>{(item.user.displayName || item.user.username).slice(0, 1).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{item.user.displayName || item.user.username}</Text>
                        <Text style={[styles.kindBadge, { color: colors.purple, backgroundColor: colors.lilac }]}>{kindLabel(item.kind)}</Text>
                      </View>
                      <Text style={[styles.handle, { color: colors.muted }]}>@{item.user.username}</Text>
                      <Text style={[styles.reason, { color: colors.ink }]}>{item.reason}</Text>
                    </View>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={startingUserId === item.user.id}
                      onPress={() => void startRequest(item.user)}
                      style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                    >
                      {startingUserId === item.user.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.pillBtnText}>{t("addPeople.request")}</Text>}
                    </PressableScale>
                  </View>
                ))}
              </>
            ) : null}

            {tab === "nearby" ? (
              <>
                <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.nearbyTitle")}</Text>
                  <Text style={[styles.cardCopy, { color: colors.muted }]}>
                    Only people who currently have Nearby turned on can see you. We convert your area to a coarse ~1 km cell, never store or show your exact location, and automatically clear it after 15 minutes.
                  </Text>
                </View>

                {!nearby.active ? (
                  <>
                    <PressableScale
                      accessibilityRole="button"
                      disabled={nearbyBusy}
                      onPress={() => void startNearbyWithArea()}
                      style={[styles.primaryBtn, { backgroundColor: colors.purple }]}
                    >
                      {nearbyBusy ? <ActivityIndicator color="#FFFFFF" /> : (
                        <>
                          <Ionicons name="location-outline" size={18} color="#FFFFFF" />
                          <Text style={styles.primaryBtnText}>{t("addPeople.nearbyOn")}</Text>
                        </>
                      )}
                    </PressableScale>

                    <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                      <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.roomTitle")}</Text>
                      <Text style={[styles.cardCopy, { color: colors.muted }]}>{t("addPeople.roomDetail")}</Text>
                      <View style={styles.interestRow}>
                        <TextInput
                          value={roomInput}
                          onChangeText={(value) => setRoomInput(value.replace(/[^0-9]/g, "").slice(0, 4))}
                          placeholder="e.g. 4821"
                          placeholderTextColor={colors.faint}
                          keyboardType="number-pad"
                          maxLength={4}
                          style={[styles.input, { flex: 1, color: colors.ink, borderColor: colors.line, backgroundColor: colors.bg }]}
                        />
                        <PressableScale
                          accessibilityRole="button"
                          onPress={() => setRoomInput(generateRoomCode())}
                          style={[styles.outlineBtn, { borderColor: colors.line }]}
                        >
                          <Text style={[styles.outlineBtnText, { color: colors.ink }]}>{t("addPeople.generate")}</Text>
                        </PressableScale>
                        <PressableScale
                          accessibilityRole="button"
                          disabled={nearbyBusy}
                          onPress={() => void startNearbyWithRoom()}
                          style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                        >
                          <Text style={styles.pillBtnText}>{t("addPeople.join")}</Text>
                        </PressableScale>
                      </View>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                      <View style={styles.switchRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.cardTitle, { color: colors.ink }]}>
                            {t("addPeople.nearbyIsOn", { time: remainingLabel(nearby.expiresAt) })}
                          </Text>
                          <Text style={[styles.cardCopy, { color: colors.muted }]}>
                            {nearby.hasArea ? t("addPeople.areaActive") : ""}{nearby.hasArea && nearby.roomCode ? " · " : ""}{nearby.roomCode ? t("addPeople.roomCode", { code: nearby.roomCode }) : ""}
                          </Text>
                        </View>
                        <PressableScale
                          accessibilityRole="button"
                          disabled={nearbyBusy}
                          onPress={() => void stopNearby()}
                          style={[styles.outlineBtn, { borderColor: colors.red }]}
                        >
                          <Text style={[styles.outlineBtnText, { color: colors.red }]}>{t("addPeople.turnOff")}</Text>
                        </PressableScale>
                      </View>
                    </View>

                    {nearby.people.length === 0 ? (
                      <Text style={[styles.hint, { color: colors.muted }]}>
                        Waiting for others nearby to turn it on… This list refreshes automatically.
                      </Text>
                    ) : nearby.people.map((person) => (
                      <View key={person.id} style={[styles.personCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                        <View style={[styles.avatar, { backgroundColor: colors.lilac }]}>
                          <Text style={[styles.avatarText, { color: colors.purple }]}>{(person.displayName || person.username).slice(0, 1).toUpperCase()}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>{person.displayName || person.username}</Text>
                          <Text style={[styles.handle, { color: colors.muted }]}>
                            @{person.username} · {person.matchKind === "room" ? t("addPeople.sameRoom") : t("addPeople.nearbyArea")}
                          </Text>
                        </View>
                        <PressableScale
                          accessibilityRole="button"
                          disabled={startingUserId === person.id}
                          onPress={() => void startRequest(person)}
                          style={[styles.pillBtn, { backgroundColor: colors.purple }]}
                        >
                          {startingUserId === person.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.pillBtnText}>{t("addPeople.request")}</Text>}
                        </PressableScale>
                      </View>
                    ))}
                  </>
                )}
              </>
            ) : null}

            {tab === "privacy" ? (
              <>
                <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.whoCanFind")}</Text>
                  <Text style={[styles.cardCopy, { color: colors.muted }]}>{t("addPeople.whoCanFindDetail")}</Text>
                  {DISCOVERABILITY_OPTIONS.map((option) => {
                    const selected = discoverability === option.id;
                    return (
                      <PressableScale
                        key={option.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        onPress={() => void updateSettings({ discoverability: option.id })}
                        style={[styles.radioRow, { borderColor: selected ? colors.purple : colors.line, backgroundColor: selected ? colors.lilac : colors.bg }]}
                      >
                        <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={18} color={selected ? colors.purple : colors.muted} />
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.radioTitle, { color: colors.ink }]}>{t(DISCOVERABILITY_COPY[option.id].label)}</Text>
                          <Text style={[styles.cardCopy, { color: colors.muted }]}>{t(DISCOVERABILITY_COPY[option.id].detail)}</Text>
                        </View>
                      </PressableScale>
                    );
                  })}
                </View>

                <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Text style={[styles.cardTitle, { color: colors.ink }]}>{t("addPeople.blockedUsers", { count: blockedUsers.length })}</Text>
                  {blockedUsers.length === 0 ? (
                    <Text style={[styles.cardCopy, { color: colors.muted }]}>{t("addPeople.noBlocked")}</Text>
                  ) : blockedUsers.map((row) => (
                    <View key={row.user.id} style={styles.blockRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.name, { color: colors.ink }]}>{row.user.displayName || row.user.username}</Text>
                        <Text style={[styles.handle, { color: colors.muted }]}>@{row.user.username}</Text>
                      </View>
                      <PressableScale
                        accessibilityRole="button"
                        onPress={() => void unblock(row.user.id)}
                        style={[styles.outlineBtn, { borderColor: colors.line }]}
                      >
                        <Text style={[styles.outlineBtnText, { color: colors.purple }]}>{t("block.unblock")}</Text>
                      </PressableScale>
                    </View>
                  ))}
                </View>
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>

      <MyQrSheet visible={qrView === "mine"} profile={profile} onClose={() => setQrView(null)} onScan={() => { setQrView(null); setTimeout(() => setQrView("scan"), 280); }} />
      <QrScanner visible={qrView === "scan"} cookie={cookie} onClose={() => setQrView(null)} onShowMyCode={() => { setQrView(null); setTimeout(() => setQrView("mine"), 280); }} onOpenConversation={(row) => { setQrView(null); onClose(); onOpenConversation?.(row); }} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, height: "88%" },
  header: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 12 },
  title: { fontSize: 22, fontWeight: "800" },
  sub: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  tabs: { flexDirection: "row", gap: 6, marginBottom: 12 },
  tab: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 9, borderRadius: 12 },
  tabText: { fontSize: 12, fontWeight: "700" },
  error: { fontSize: 13, marginBottom: 8 },
  info: { fontSize: 13, marginBottom: 8, fontWeight: "600" },
  body: { gap: 10, paddingBottom: 24 },
  quickRow: { flexDirection: "row", gap: 8 },
  quickBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 14, borderWidth: 1 },
  quickText: { fontSize: 13, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14 },
  hint: { fontSize: 13, lineHeight: 19, textAlign: "center", paddingVertical: 18, paddingHorizontal: 10 },
  card: { padding: 14, borderRadius: 16, borderWidth: 1, gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: "700" },
  cardCopy: { fontSize: 12, lineHeight: 17 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  interestRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  personCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 16, borderWidth: 1 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 16, fontWeight: "800" },
  name: { fontSize: 15, fontWeight: "700" },
  handle: { fontSize: 12, marginTop: 1 },
  reason: { fontSize: 12, marginTop: 3 },
  kindBadge: { fontSize: 10, fontWeight: "700", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, overflow: "hidden" },
  pillBtn: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  pillBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 13, borderRadius: 14 },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  outlineBtn: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  outlineBtnText: { fontSize: 13, fontWeight: "700" },
  radioRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 11, borderRadius: 12, borderWidth: 1 },
  radioTitle: { fontSize: 14, fontWeight: "700", marginBottom: 2 },
  blockRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 6 },
});
