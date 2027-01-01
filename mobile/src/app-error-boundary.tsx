import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { t } from "./i18n";
import { useColors, type Palette } from "./theme";
import { reportCrash } from "./crash-report";

type Props = { children: React.ReactNode };
type State = { failed: boolean; attempt: number };

function CrashScreen({ onRetry, colors }: { onRetry: () => void; colors: Palette }) {
  return (
    <View style={[styles.screen, { backgroundColor: colors.bg }]} accessibilityRole="alert">
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.icon, { backgroundColor: colors.lilac }]}>
          <Ionicons name="refresh-outline" size={30} color={colors.purple} />
        </View>
        <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">{t("crash.title")}</Text>
        <Text style={[styles.body, { color: colors.muted }]}>{t("crash.body")}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("crash.retry")}
          onPress={onRetry}
          style={({ pressed }) => [styles.button, { backgroundColor: colors.purple, opacity: pressed ? 0.85 : 1 }]}
        >
          <Text style={styles.buttonText}>{t("crash.retry")}</Text>
        </Pressable>
        <Text style={[styles.hint, { color: colors.faint }]}>{t("crash.hint")}</Text>
      </ScrollView>
    </View>
  );
}

function ThemedCrashScreen({ onRetry }: { onRetry: () => void }) {
  const colors = useColors();
  return <CrashScreen onRetry={onRetry} colors={colors} />;
}

/**
 * Catches render errors anywhere in the app and shows a calm recovery screen
 * instead of closing the app. The crash is reported to Sophia's own server.
 */
export class AppErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    void reportCrash("render", error, info?.componentStack ?? null);
  }

  private retry = () => {
    this.setState((state) => ({ failed: false, attempt: state.attempt + 1 }));
  };

  render() {
    if (this.state.failed) return <ThemedCrashScreen onRetry={this.retry} />;
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, paddingVertical: 48, gap: 14 },
  icon: { width: 64, height: 64, borderRadius: 22, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  title: { fontFamily: "Georgia", fontSize: 26, lineHeight: 32, textAlign: "center" },
  body: { fontSize: 15, lineHeight: 22, textAlign: "center", maxWidth: 320 },
  button: { minHeight: 48, minWidth: 180, borderRadius: 16, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, marginTop: 10 },
  buttonText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  hint: { fontSize: 12, lineHeight: 18, textAlign: "center", maxWidth: 300, marginTop: 4 },
});
