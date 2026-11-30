import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { emojiCategories } from "./emoji-data";
import { C } from "./ui";

const categoryIcons: Record<string, keyof typeof Ionicons.glyphMap> = {
  smileys: "happy-outline",
  gestures: "hand-left-outline",
  hearts: "heart-outline",
  animals: "paw-outline",
  food: "restaurant-outline",
  things: "sparkles-outline",
};

export function EmojiPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState(emojiCategories[0].id);
  const category = emojiCategories.find((item) => item.id === categoryId) ?? emojiCategories[0];

  return <View style={styles.root}>
    <View style={styles.header}>
      <View style={styles.tabs}>
        {emojiCategories.map((item) => {
          const selected = item.id === category.id;
          return <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}
            onPress={() => setCategoryId(item.id)}
            style={[styles.tab, selected && styles.tabSelected]}
          >
            <Ionicons
              name={categoryIcons[item.id] ?? "ellipse-outline"}
              size={17}
              color={selected ? C.purple : C.muted}
            />
          </Pressable>;
        })}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close emoji picker"
        onPress={onClose}
        style={styles.closeButton}
      >
        <Ionicons name="chevron-down" size={19} color={C.muted} />
      </Pressable>
    </View>
    <ScrollView
      contentContainerStyle={styles.grid}
      keyboardShouldPersistTaps="always"
      showsVerticalScrollIndicator={false}
    >
      {category.emoji.map((emoji, index) => (
        <Pressable
          key={`${category.id}-${index}`}
          accessibilityRole="button"
          accessibilityLabel={`Insert ${emoji}`}
          onPress={() => onPick(emoji)}
          style={({ pressed }) => [styles.cell, pressed && styles.cellPressed]}
        >
          <Text style={styles.glyph}>{emoji}</Text>
        </Pressable>
      ))}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  root: {
    height: 248,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
    backgroundColor: C.paper,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tabs: { flexDirection: "row", gap: 4, flex: 1 },
  tab: {
    width: 38,
    height: 32,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  tabSelected: { backgroundColor: C.lilac },
  closeButton: {
    width: 34,
    height: 32,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 8,
    paddingBottom: 14,
  },
  cell: {
    width: "12.5%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cellPressed: { backgroundColor: C.lilac, borderRadius: 10 },
  glyph: { fontSize: 26 },
});
