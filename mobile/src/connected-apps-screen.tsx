import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { deviceCalendarEnabled, setDeviceCalendarEnabled } from "./device-calendar";
import { sophiaAgentApi, type ConnectionProvider } from "./sophia-agent-api";
import { C } from "./ui";

const RETURN_URL = "com.sophia.messenger://connected-apps";

const ABOUT: Record<string, { icon: keyof typeof Ionicons.glyphMap; what: string }> = {
  google: { icon: "logo-google", what: "Gmail and Google Calendar" },
  microsoft: { icon: "logo-microsoft", what: "Outlook mail and calendar" },
};

/** Reads the status the server callback put on the deep link. */
export function connectOutcome(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const status = parsed.searchParams.get("status");
    if (!status) return null;
    return { provider: parsed.searchParams.get("provider"), ok: status === "connected", reason: parsed.searchParams.get("reason") };
  } catch {
    return null;
  }
}

export function ConnectedAppsScreen({ cookie }: { cookie: string }) {
  const [enabled, setEnabled] = useState(true);
  const [providers, setProviders] = useState<ConnectionProvider[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [device, setDevice] = useState(false);

  const load = useCallback(async () => {
    const result = await sophiaAgentApi.connections(cookie);
    setEnabled(result.enabled);
    setProviders(result.providers);
  }, [cookie]);

  useEffect(() => {
    void load().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Connected apps could not be loaded."));
    void deviceCalendarEnabled().then(setDevice);
  }, [load]);

  async function connect(provider: ConnectionProvider) {
    setBusy(provider.id);
    setError("");
    setNotice("");
    try {
      const { url } = await sophiaAgentApi.startConnection(cookie, provider.id);
      const result = await WebBrowser.openAuthSessionAsync(url, RETURN_URL);
      const outcome = result.type === "success" ? connectOutcome(result.url) : null;
      if (outcome && !outcome.ok) setError(`${provider.label} did not connect${outcome.reason ? ` (${outcome.reason})` : ""}.`);
      else if (outcome?.ok) setNotice(`${provider.label} is connected. Sophia can now read your mail and calendar there.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${provider.label} could not be connected.`);
    } finally {
      setBusy(null);
    }
  }

  function disconnect(provider: ConnectionProvider) {
    Alert.alert(`Disconnect ${provider.label}?`, "Sophia will stop reading this mail and calendar. Saved tokens are deleted.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: () => {
          setBusy(provider.id);
          setError("");
          void sophiaAgentApi.disconnect(cookie, provider.id)
            .then((result) => {
              setNotice(result.revoked
                ? `${provider.label} is disconnected and access was revoked.`
                : `${provider.label} is disconnected. To be thorough, also remove "Sophia" from the apps with access in your ${provider.id === "microsoft" ? "Microsoft account (account.live.com/consent/Manage or myapps.microsoft.com)" : "Google account"}.`);
              return load();
            })
            .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not disconnect."))
            .finally(() => setBusy(null));
        },
      },
    ]);
  }

  async function toggleDevice(next: boolean) {
    setError("");
    const on = await setDeviceCalendarEnabled(next).catch(() => false);
    setDevice(on);
    if (next && !on) setError("Calendar permission was not granted. You can allow it in the phone's Settings.");
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 32 }}>
      <Text style={{ color: C.ink, fontFamily: "Georgia", fontSize: 26 }}>Connected apps</Text>
      <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>
        Let Sophia read your mail and calendar so she can summarize, draft and schedule for you. She always shows a card and waits for your tap before sending an email or changing your calendar. Tokens are encrypted at rest and you can disconnect at any time.
      </Text>
      {providers === null && !error ? <ActivityIndicator color={C.purple} /> : null}
      {!enabled ? <Text style={{ color: C.muted }}>Connected apps are turned off on this server.</Text> : null}
      {(providers ?? []).map((provider) => {
        const about = ABOUT[provider.id];
        const needsReconnect = provider.connected && provider.status !== "connected";
        return (
          <View key={provider.id} style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10 }}>
            <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: C.lilac }}>
              <Ionicons name={about?.icon ?? "apps-outline"} size={18} color={C.purple} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>{provider.label}</Text>
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>
                {!provider.configured
                  ? "Not set up on this server yet"
                  : needsReconnect
                    ? "Access expired. Reconnect to keep using it."
                    : provider.connected
                      ? provider.email ?? "Connected"
                      : about?.what ?? ""}
              </Text>
            </View>
            {busy === provider.id ? (
              <ActivityIndicator color={C.purple} />
            ) : provider.connected && !needsReconnect ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Disconnect ${provider.label}`} onPress={() => disconnect(provider)} hitSlop={8}>
                <Text style={{ color: C.red, fontWeight: "700" }}>Disconnect</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${needsReconnect ? "Reconnect" : "Connect"} ${provider.label}`}
                disabled={!provider.configured || !enabled || busy !== null}
                onPress={() => void connect(provider)}
                hitSlop={8}
                style={{ opacity: !provider.configured || !enabled ? 0.4 : 1 }}
              >
                <Text style={{ color: C.purple, fontWeight: "700" }}>{needsReconnect ? "Reconnect" : "Connect"}</Text>
              </Pressable>
            )}
          </View>
        );
      })}
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10 }}>
        <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: C.lilac }}>
          <Ionicons name="calendar-outline" size={18} color={C.purple} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>This phone's calendar</Text>
          <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>Read and add events on the device. Nothing is uploaded except what Sophia needs to answer you.</Text>
        </View>
        <Switch accessibilityLabel="Use this phone's calendar" value={device} onValueChange={(next) => void toggleDevice(next)} />
      </View>
      {notice ? <Text style={{ color: C.green }}>{notice}</Text> : null}
      {error ? <Text style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView>
  );
}
