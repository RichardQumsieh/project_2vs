import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { withExternalActivity } from "./app-lock";
import { deviceCalendarEnabled, setDeviceCalendarEnabled } from "./device-calendar";
import { t } from "./i18n";
import { PressableScale } from "./motion";
import { connectedMeanwhile, connectOutcome } from "./connected-apps-outcome";
import { sophiaAgentApi, type ConnectionProvider } from "./sophia-agent-api";
import { useColors } from "./theme";
import { accentLabelColor } from "./theme-controls";

WebBrowser.maybeCompleteAuthSession();

const RETURN_URL = "com.sophia.messenger://connected-apps";

const ABOUT: Record<string, { icon: keyof typeof Ionicons.glyphMap; what: string; envHint: string }> = {
  google: {
    icon: "logo-google",
    what: "Gmail and Google Calendar",
    envHint: "GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET",
  },
  microsoft: {
    icon: "logo-microsoft",
    what: "Outlook mail and calendar",
    envHint: "MS_OAUTH_CLIENT_ID and MS_OAUTH_CLIENT_SECRET",
  },
};

export function describeConnectError(
  label: string,
  reason: string | null | undefined,
  detail: string | null | undefined,
  redirectUri?: string | null,
): string {
  const cb = redirectUri || "https://api.sophia-build.com/sophia/connections/callback";
  if (reason === "schema_missing" || detail === "schema_missing") {
    return "Your Sophia server database needs an update before saving connected apps. Run npx prisma db push on the server, then try again.";
  }
  if (detail === "redirect_uri_mismatch") {
    return label + " rejected the redirect URI. Add " + cb + " as an authorized redirect URI in your OAuth app settings.";
  }
  if (detail === "invalid_client" || detail === "unauthorized_client") {
    return label + " rejected the client ID or secret. Check /opt/sophia/.env for typos, extra quotes, or spaces, then recreate the backend container.";
  }
  if (detail === "no_refresh_token") {
    return label + " did not return offline access. Remove Sophia from your account permissions and connect again.";
  }
  if (reason === "denied" || detail === "access_denied") {
    return label + " sign-in was cancelled or blocked. If your Google OAuth app is in Testing mode, add your Google email under Test Users.";
  }
  if (reason === "expired") {
    return "Sign-in session expired before returning to Sophia. Please try connecting again.";
  }
  const suffix = detail ? " (" + detail + ")" : reason ? " (" + reason + ")" : "";
  return label + " did not connect" + suffix + ".";
}

export function ConnectedAppsScreen({ cookie }: { cookie: string }) {
  const colors = useColors();
  const [enabled, setEnabled] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [redirectUri, setRedirectUri] = useState<string | null>(null);
  const [providers, setProviders] = useState<ConnectionProvider[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [setupHint, setSetupHint] = useState("");
  const [device, setDevice] = useState(false);

  const load = useCallback(async () => {
    setError("");
    const result = await sophiaAgentApi.connections(cookie);
    setEnabled(result.enabled);
    setSchemaReady(result.schemaReady !== false);
    setRedirectUri(result.redirectUri ?? null);
    setProviders(result.providers);
  }, [cookie]);

  useEffect(() => {
    void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("connectedAppsScreen.connectedAppsCouldNot")));
    void deviceCalendarEnabled().then(setDevice);
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
      setDevice(await deviceCalendarEnabled());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("connectedAppsScreen.connectedAppsCouldNot"));
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  async function connect(provider: ConnectionProvider) {
    setSetupHint("");
    if (!enabled) {
      setSetupHint(t("connectedAppsScreen.connectedAppsAreTurned"));
      return;
    }
    if (!provider.configured) {
      const hint = ABOUT[provider.id]?.envHint;
      const cb = redirectUri || "https://api.sophia-build.com/sophia/connections/callback";
      setSetupHint(
        hint
          ? provider.label + " needs " + hint + " in /opt/sophia/.env (not backend/.env) plus redirect URI " + cb + " registered with " + (provider.id === "microsoft" ? "Microsoft Entra" : "Google Cloud") + ". Then recreate the backend container."
          : t("connectedAppsScreen.notSetUpOn"),
      );
      return;
    }
    setBusy(provider.id);
    setError("");
    setNotice("");
    try {
      const { url, returnUrl } = await sophiaAgentApi.startConnection(cookie, provider.id);
      const targetReturn = returnUrl || RETURN_URL;
      const result = await withExternalActivity(() => WebBrowser.openAuthSessionAsync(url, targetReturn));
      const outcome = result.type === "success" ? connectOutcome(result.url) : null;
      if (outcome && !outcome.ok) {
        setError(describeConnectError(provider.label, outcome.reason, outcome.detail, redirectUri));
        await load();
      } else if (outcome?.ok) {
        setNotice(provider.label + " is connected. Sophia can now read your mail and calendar there.");
        await load();
      } else {
        // No deep link came back. The server may still have finished the connection.
        let after: ConnectionProvider | undefined;
        try {
          const refreshed = await sophiaAgentApi.connections(cookie);
          setEnabled(refreshed.enabled);
          setSchemaReady(refreshed.schemaReady !== false);
          setRedirectUri(refreshed.redirectUri ?? null);
          setProviders(refreshed.providers);
          after = refreshed.providers.find((entry) => entry.id === provider.id);
        } catch {
          await load().catch(() => undefined);
        }
        if (connectedMeanwhile(provider, after)) {
          setNotice(provider.label + " is connected. Sophia can now read your mail and calendar there.");
        } else if (result.type === "cancel" || result.type === "dismiss") {
          setNotice("Sign-in window closed before finishing. Tap Connect again to retry.");
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : provider.label + " could not be connected.");
    } finally {
      setBusy(null);
    }
  }

  function disconnect(provider: ConnectionProvider) {
    Alert.alert("Disconnect " + provider.label + "?", t("connectedAppsScreen.sophiaWillStopReading"), [
      { text: t("app.cancel"), style: "cancel" },
      {
        text: t("connectedAppsScreen.disconnect"),
        style: "destructive",
        onPress: () => {
          setBusy(provider.id);
          setError("");
          void sophiaAgentApi.disconnect(cookie, provider.id)
            .then((result) => {
              setNotice(result.revoked
                ? provider.label + " is disconnected and access was revoked."
                : provider.label + " is disconnected. To be thorough, also remove \"Sophia\" from the apps with access in your " + (provider.id === "microsoft" ? "Microsoft account (account.live.com/consent/Manage or myapps.microsoft.com)" : "Google account") + ".");
              return load();
            })
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t("connectedAppsScreen.couldNotDisconnect")))
            .finally(() => setBusy(null));
        },
      },
    ]);
  }

  async function toggleDevice(next: boolean) {
    setError("");
    const on = await withExternalActivity(() => setDeviceCalendarEnabled(next)).catch(() => false);
    setDevice(on);
    if (next && !on) setError(t("connectedAppsScreen.calendarPermissionWasNot"));
  }

  const anyUnconfigured = (providers ?? []).some((p) => !p.configured);

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.purple} />}
    >
      <Text style={[styles.heading, { color: colors.ink }]}>{t("app.connectedApps")}</Text>
      <Text style={[styles.subtitle, { color: colors.muted }]}>{t("connectedAppsScreen.letSophiaReadYour")}</Text>

      {providers === null && !error ? (
        <View style={styles.skeletonGroup} accessibilityLabel="Loading connected apps">
          {[0, 1].map((idx) => (
            <View key={idx} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
              <View style={[styles.iconBox, { backgroundColor: colors.lilac, opacity: 0.6 }]} />
              <View style={{ flex: 1, gap: 6 }}>
                <View style={[styles.skelLine, { width: "58%", backgroundColor: colors.line }]} />
                <View style={[styles.skelLine, { width: "82%", height: 10, backgroundColor: colors.line }]} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {!enabled ? (
        <View style={[styles.banner, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
          <Ionicons name="information-circle-outline" size={18} color={colors.purple} />
          <Text style={[styles.bannerText, { color: colors.ink }]}>{t("connectedAppsScreen.connectedAppsAreTurned")}</Text>
        </View>
      ) : null}

      {!schemaReady ? (
        <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.amber }]}>
          <Ionicons name="warning-outline" size={18} color={colors.amber} />
          <Text style={[styles.bannerText, { color: colors.ink }]}>
            Your Sophia server database needs an update before Connected apps can save accounts. Run npx prisma db push on the server, then pull to refresh.
          </Text>
        </View>
      ) : null}

      {(providers ?? []).map((provider) => {
        const about = ABOUT[provider.id];
        const needsReconnect = provider.connected && (provider.status ?? "").toLowerCase() !== "connected";
        const ready = provider.configured && enabled;
        return (
          <View key={provider.id} style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
            <View style={[styles.iconBox, { backgroundColor: colors.lilac }]}>
              <Ionicons name={about?.icon ?? "apps-outline"} size={19} color={colors.purple} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>{provider.label}</Text>
              <Text style={[styles.rowSub, { color: needsReconnect ? colors.amber : colors.muted }]}>
                {!provider.configured
                  ? t("connectedAppsScreen.notSetUpOn")
                  : needsReconnect
                    ? t("connectedAppsScreen.accessExpiredReconnectTo")
                    : provider.connected
                      ? provider.email ?? t("connectedAppsScreen.connected")
                      : about?.what ?? ""}
              </Text>
            </View>
            {busy === provider.id ? (
              <ActivityIndicator color={colors.purple} />
            ) : provider.connected && !needsReconnect ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={"Disconnect " + provider.label}
                onPress={() => disconnect(provider)}
                hitSlop={10}
                style={[styles.pillBtn, { borderColor: colors.red }]}
              >
                <Text style={[styles.pillBtnText, { color: colors.red }]}>{t("connectedAppsScreen.disconnect")}</Text>
              </PressableScale>
            ) : (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={(needsReconnect ? "Reconnect " : "Connect ") + provider.label}
                disabled={busy !== null}
                onPress={() => void connect(provider)}
                hitSlop={10}
                style={[
                  styles.pillBtn,
                  ready
                    ? { backgroundColor: colors.purple, borderColor: colors.purple }
                    : { backgroundColor: "transparent", borderColor: colors.line },
                ]}
              >
                <Text style={[styles.pillBtnText, { color: ready ? (colors.scheme === "dark" ? accentLabelColor(colors.purple, colors.bg) : "#FFFFFF") : colors.muted }]}>
                  {!provider.configured
                    ? "Setup info"
                    : needsReconnect
                      ? t("connectedAppsScreen.reconnect")
                      : t("connectedAppsScreen.connect")}
                </Text>
              </PressableScale>
            )}
          </View>
        );
      })}

      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        <View style={[styles.iconBox, { backgroundColor: colors.lilac }]}>
          <Ionicons name="calendar-outline" size={19} color={colors.purple} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: colors.ink }]}>{t("connectedAppsScreen.thisPhoneSCalendar")}</Text>
          <Text style={[styles.rowSub, { color: colors.muted }]}>{t("connectedAppsScreen.readAndAddEvents")}</Text>
        </View>
        <Switch
          accessibilityLabel={t("connectedAppsScreen.useThisPhoneS")}
          value={device}
          trackColor={{ false: colors.line, true: colors.purple }}
          onValueChange={(next) => void toggleDevice(next)}
        />
      </View>

      {setupHint ? (
        <View style={[styles.banner, { backgroundColor: colors.lilac, borderColor: colors.line }]}>
          <Ionicons name="construct-outline" size={18} color={colors.purple} />
          <Text style={[styles.bannerText, { color: colors.ink }]}>{setupHint}</Text>
        </View>
      ) : anyUnconfigured && enabled ? (
        <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.line }]}>
          <Ionicons name="shield-checkmark-outline" size={17} color={colors.muted} />
          <Text style={[styles.bannerText, { color: colors.muted }]}>
            Cloud mail and calendar connections require OAuth credentials on the server. Tap "Setup info" for details, or enable your phone's calendar above for instant on-device scheduling.
          </Text>
        </View>
      ) : null}

      {notice ? (
        <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.green }]}>
          <Ionicons name="checkmark-circle-outline" size={18} color={colors.green} />
          <Text style={[styles.bannerText, { color: colors.green }]}>{notice}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.banner, { backgroundColor: colors.paper, borderColor: colors.red }]}>
          <Ionicons name="alert-circle-outline" size={18} color={colors.red} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={[styles.bannerText, { color: colors.red }]}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading connected apps"
              hitSlop={8}
              onPress={() => void onRefresh()}
            >
              <Text style={{ color: colors.purple, fontWeight: "700", fontSize: 13 }}>Try again</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 18, gap: 12, paddingBottom: 36 },
  heading: { fontFamily: "Georgia", fontSize: 26, letterSpacing: -0.3 },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  skeletonGroup: { gap: 10 },
  skelLine: { height: 13, borderRadius: 6, opacity: 0.65 },
  card: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    padding: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconBox: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  rowTitle: { fontSize: 15, fontWeight: "700" },
  rowSub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  pillBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pillBtnText: { fontSize: 13, fontWeight: "700" },
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 13,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: { flex: 1, fontSize: 12.5, lineHeight: 18 },
});
