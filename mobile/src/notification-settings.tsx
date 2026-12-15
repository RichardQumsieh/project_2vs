import React, { useEffect, useState } from "react";
import { Switch, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { api } from "./api";
import { sophiaCall } from "./call-native";
import { registerPushToken } from "./push-registration";
import { ActionButton, Card, Notice } from "./ui";
import { t } from "./i18n";

function message(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

export function NotificationSettings({ cookie }: { cookie: string }) {
  const [hidePreviews, setHidePreviews] = useState(true);
  const [conversationId, setConversationId] = useState("");
  const [fullScreen, setFullScreen] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.notificationSettings(cookie).then((settings) => setHidePreviews(settings.hidePreviews)).catch((cause) => setError(message(cause)));
    void sophiaCall()?.canUseFullScreenIntent().then(setFullScreen).catch(() => setFullScreen(null));
  }, [cookie]);

  return <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Text style={{ fontSize: 22 }}>{t("app.notifications")}</Text>
    <Text>{t("notificationSettings.sophiaAlertsYouWhen")}</Text>
    <Text>{t("notificationSettings.incomingCallsUseA")}</Text>
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <Text style={{ flex: 1 }}>{t("notificationSettings.hideSenderNamesAnd")}</Text>
        <Switch value={hidePreviews} onValueChange={(value) => {
          setHidePreviews(value);
          void api.saveNotificationSettings(value, cookie).catch((cause) => setError(message(cause)));
        }} />
      </View>
    </Card>
    <ActionButton title={t("notificationSettings.enableNotifications")} busy={busy} onPress={() => {
      setBusy(true);
      void registerPushToken(cookie).then((token) => setNotice(token ? t("notificationSettings.notificationsAreOnFor") : t("notificationSettings.notificationPermissionWasNot")))
        .catch((cause) => setError(message(cause)))
        .finally(() => setBusy(false));
    }} />
    {fullScreen === false ? <ActionButton title={t("notificationSettings.allowFullScreenCalls")} secondary onPress={() => sophiaCall()?.openFullScreenSettings()} /> : null}
    <TextInput value={conversationId} onChangeText={setConversationId} placeholder={t("notificationSettings.conversationIdToMute")} style={{ borderWidth: 1, borderRadius: 12, padding: 10 }} />
    <ActionButton title={t("notificationSettings.muteChat")} secondary onPress={() => void api.setConversationMute(conversationId.trim(), true, cookie).then(() => setNotice(t("notificationSettings.muted"))).catch((cause) => setError(message(cause)))} />
    {!!error && <Notice text={error} />}
    {!!notice && <Notice text={notice} tone="success" />}
  </KeyboardAwareScrollView>;
}
