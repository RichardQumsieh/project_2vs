import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import React, { useEffect } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import type { AlbumChatPayload } from "../../frontend/lib/chat-payload";
import { t } from "./i18n";
import { useDecryptedMedia } from "./media-decrypt-cache";
import { useColors } from "./theme";
import { useViewerChrome } from "./viewer-chrome";

const TIMING_IN = { duration: 230, easing: Easing.out(Easing.cubic) };
const TIMING_OUT = { duration: 180, easing: Easing.in(Easing.cubic) };

type Props = {
  visible: boolean;
  conversationId: string;
  messageId: string;
  payload: AlbumChatPayload | null;
  fromMe: boolean;
  senderName: string;
  starred?: boolean;
  onClose: () => void;
  onSelectPhoto: (mediaId: string) => void;
  onToggleStar?: () => void;
  onDelete?: () => void;
};

function AlbumSheetTile({
  conversationId,
  item,
  index,
  size,
  onPress,
}: {
  conversationId: string;
  item: AlbumChatPayload["items"][number];
  index: number;
  size: number;
  onPress: () => void;
}) {
  const file = useDecryptedMedia({
    conversationId,
    mediaId: item.id,
    bytes: item.bytes,
    maxBytes: 6_500_000,
    key: item.k,
    nonce: item.n,
    mime: item.mime,
    prefix: "photo",
  });

  return (
    <Pressable
      accessibilityRole="image"
      accessibilityLabel={t("photo")}
      onPress={onPress}
      style={[styles.tile, { width: size, height: size }]}
    >
      {file.uri ? (
        <Image source={{ uri: file.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : file.phase === "loading" ? (
        <ActivityIndicator color="#FFFFFF" size="small" />
      ) : (
        <Ionicons name="image-outline" size={22} color="rgba(255,255,255,0.6)" />
      )}
      <View style={styles.indexPill}>
        <Text style={styles.indexText}>{index + 1}</Text>
      </View>
    </Pressable>
  );
}

export function AlbumGridSheet({
  visible,
  conversationId,
  payload,
  fromMe,
  senderName,
  starred,
  onClose,
  onSelectPhoto,
  onToggleStar,
  onDelete,
}: Props) {
  const colors = useColors();
  const chrome = useViewerChrome();
  const { width, height } = useWindowDimensions();
  const translateY = useSharedValue(height * 0.12);
  const opacity = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      opacity.value = withTiming(1, TIMING_IN);
      translateY.value = withTiming(0, TIMING_IN);
    } else {
      opacity.value = 0;
      translateY.value = height * 0.12;
    }
  }, [visible, height, opacity, translateY]);

  const animateClose = () => {
    opacity.value = withTiming(0, TIMING_OUT);
    translateY.value = withTiming(height * 0.12, TIMING_OUT, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  };

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  if (!visible || !payload) return null;

  const cols = 3;
  const gap = 4;
  const horizontalPad = 12;
  const tileSize = Math.floor((width - horizontalPad * 2 - gap * (cols - 1)) / cols);

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={animateClose}>
      <Animated.View style={[styles.root, { backgroundColor: colors.scheme === "dark" ? "#0B0A10" : "#111018" }, animStyle]}>
        <View style={[styles.header, { paddingTop: chrome.paddingTop, paddingLeft: chrome.paddingLeft, paddingRight: chrome.paddingRight }]}>
          <BlurView intensity={34} tint="dark" style={StyleSheet.absoluteFill} />
          <Pressable accessibilityRole="button" accessibilityLabel={t("cancel")} onPress={animateClose} style={styles.headerBtn}>
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>{t("mediaViewer.albumTitle", { count: payload.items.length })}</Text>
            <Text style={styles.headerSub} numberOfLines={1}>{senderName}</Text>
          </View>
          <View style={styles.headerRight}>
            {onToggleStar ? (
              <Pressable accessibilityRole="button" accessibilityLabel={starred ? t("mediaViewer.starred") : t("mediaViewer.star")} onPress={onToggleStar} style={styles.headerBtn}>
                <Ionicons name={starred ? "star" : "star-outline"} size={20} color={starred ? "#F5C451" : "#FFFFFF"} />
              </Pressable>
            ) : null}
            {fromMe && onDelete ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("mediaViewer.delete")} onPress={() => { animateClose(); onDelete(); }} style={styles.headerBtn}>
                <Ionicons name="trash-outline" size={20} color="#FF7B7B" />
              </Pressable>
            ) : null}
          </View>
        </View>

        <FlatList
          data={payload.items}
          keyExtractor={(item) => item.id}
          numColumns={cols}
          contentContainerStyle={{
            paddingHorizontal: horizontalPad,
            paddingTop: 12,
            paddingBottom: Math.max(24, chrome.paddingBottom + 16),
            gap,
          }}
          columnWrapperStyle={{ gap }}
          ListHeaderComponent={
            payload.caption?.trim() ? (
              <Text style={styles.caption}>{payload.caption.trim()}</Text>
            ) : undefined
          }
          renderItem={({ item, index }) => (
            <AlbumSheetTile
              conversationId={conversationId}
              item={item}
              index={index}
              size={tileSize}
              onPress={() => {
                onClose();
                onSelectPhoto(item.id);
              }}
            />
          )}
        />
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    overflow: "hidden",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.12)",
  },
  headerBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  headerCenter: { flex: 1, alignItems: "center", gap: 2 },
  headerTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  headerSub: { color: "rgba(255,255,255,0.68)", fontSize: 12 },
  headerRight: { flexDirection: "row", alignItems: "center" },
  caption: { color: "rgba(255,255,255,0.9)", fontSize: 14, lineHeight: 20, marginBottom: 10, paddingHorizontal: 4 },
  tile: {
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "#1A1924",
    alignItems: "center",
    justifyContent: "center",
  },
  indexPill: {
    position: "absolute",
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  indexText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700" },
});
