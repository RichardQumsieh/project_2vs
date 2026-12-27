import { Ionicons } from "@expo/vector-icons";
import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import React, { memo, useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { requestBytes } from "./api";
import { ImageViewer } from "./image-viewer";
import { appLocale } from "./i18n";
import { useReduceMotion } from "./motion";
import { figureAspect, figureFileName, type SophiaFigure } from "./sophia-figures";
import { useColors } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/** Local copies of fetched figures, keyed by id, shared across bubbles and reopened chats. */
const localFiles = new Map<string, { uri: string; mime: string }>();
const inflight = new Map<string, Promise<{ uri: string; mime: string }>>();

async function loadFigure(figure: SophiaFigure, cookie: string | null | undefined) {
  const cached = localFiles.get(figure.id);
  if (cached) return cached;
  const pending = inflight.get(figure.id);
  if (pending) return pending;
  const task = (async () => {
    const { bytes, mime } = await requestBytes(figure.url, cookie);
    if (!mime.startsWith("image/")) throw new Error("Not an image");
    const file = new File(Paths.cache, figureFileName(figure, mime));
    file.create({ overwrite: true, intermediates: true });
    await file.write(bytes);
    const entry = { uri: file.uri, mime };
    localFiles.set(figure.id, entry);
    return entry;
  })();
  inflight.set(figure.id, task);
  try {
    return await task;
  } finally {
    inflight.delete(figure.id);
  }
}

const copy = () => appLocale() === "ar"
  ? { failed: "تعذّر تحميل الشكل", retry: "إعادة المحاولة", figure: "شكل" }
  : { failed: "Couldn't load this figure", retry: "Try again", figure: "Figure" };

function Skeleton() {
  const colors = useColors();
  const reduceMotion = useReduceMotion();
  const pulse = useSharedValue(0.55);
  useEffect(() => {
    if (reduceMotion) return;
    pulse.value = withRepeat(withTiming(1, { duration: 900, easing: EASE }), -1, true);
  }, [pulse, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style, { backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.08)" : colors.lilac }]} />;
}

function FigureCard({ figure, cookie, onOpen }: { figure: SophiaFigure; cookie: string | null | undefined; onOpen: (uri: string, mime: string) => void }) {
  const colors = useColors();
  const [state, setState] = useState<{ status: "loading" } | { status: "ready"; uri: string; mime: string } | { status: "error" }>(() => {
    const cached = localFiles.get(figure.id);
    return cached ? { status: "ready", ...cached } : { status: "loading" };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    if (localFiles.has(figure.id) && attempt === 0) return;
    setState({ status: "loading" });
    loadFigure(figure, cookie).then(
      (entry) => { if (alive) setState({ status: "ready", ...entry }); },
      () => { if (alive) setState({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [figure, cookie, attempt]);

  const labels = copy();
  const frame = [styles.card, { aspectRatio: figureAspect(figure), borderColor: colors.line, backgroundColor: colors.scheme === "dark" ? "rgba(255,255,255,0.04)" : colors.paper }];

  if (state.status === "error") {
    return <View style={[frame, styles.center]}>
      <Ionicons name="image-outline" size={22} color={colors.muted} />
      <Text style={[styles.errorText, { color: colors.muted }]}>{labels.failed}</Text>
      <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} hitSlop={8} style={[styles.retry, { borderColor: colors.line }]}>
        <Ionicons name="refresh" size={13} color={colors.purple} />
        <Text style={[styles.retryText, { color: colors.purple }]}>{labels.retry}</Text>
      </Pressable>
    </View>;
  }

  return <Pressable
    accessibilityRole="imagebutton"
    accessibilityLabel={figure.alt || labels.figure}
    disabled={state.status !== "ready"}
    onPress={() => { if (state.status === "ready") onOpen(state.uri, state.mime); }}
    style={({ pressed }) => [frame, pressed && { opacity: 0.9 }]}
  >
    {state.status === "ready" ? (
      <Image source={{ uri: state.uri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={220} accessibilityLabel={figure.alt || labels.figure} />
    ) : <Skeleton />}
  </Pressable>;
}

/** Rounded figure cards shown under an assistant message, with a full-screen pinch viewer. */
export const FigureCards = memo(function FigureCards({ figures, cookie }: { figures: SophiaFigure[] | undefined; cookie: string | null | undefined }) {
  const colors = useColors();
  const [viewer, setViewer] = useState<{ uri: string; mime: string } | null>(null);
  const onOpen = useCallback((uri: string, mime: string) => setViewer({ uri, mime }), []);
  if (!figures || figures.length === 0) return null;
  return <View style={styles.list}>
    {figures.map((figure) => <View key={figure.id} style={styles.item}>
      <FigureCard figure={figure} cookie={cookie} onOpen={onOpen} />
      {figure.alt ? <Text style={[styles.caption, { color: colors.muted }]} numberOfLines={3}>{figure.alt}</Text> : null}
    </View>)}
    <ImageViewer uri={viewer?.uri ?? null} mime={viewer?.mime} onClose={() => setViewer(null)} />
  </View>;
});

const styles = StyleSheet.create({
  list: { alignSelf: "flex-start", width: "86%", gap: 8, marginTop: 6 },
  item: { gap: 4 },
  card: { width: "100%", borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  center: { alignItems: "center", justifyContent: "center", gap: 6, padding: 12 },
  errorText: { fontSize: 13 },
  retry: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5, marginTop: 2 },
  retryText: { fontSize: 12.5, fontWeight: "600" },
  caption: { fontSize: 12.5, lineHeight: 17, paddingHorizontal: 4 },
});
