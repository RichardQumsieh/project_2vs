/**
 * WhatsApp-style timestamp for text bubbles: the time (and ticks) sit at the bottom-right, on the
 * same line as the text when it fits, instead of taking a whole extra line under every message.
 */
import React, { useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { inlineMetaMode } from "./message-ui-layout";

type Line = { width: number };

export function InlineMetaText({
  text,
  textStyle,
  maxContentWidth,
  meta,
  children,
}: {
  /** The plain text, used only for the invisible measuring copy. */
  text: string;
  textStyle: StyleProp<TextStyle>;
  /** Widest the bubble content can be, so a one-line message knows if the time fits beside it. */
  maxContentWidth: number;
  meta: React.ReactNode;
  children: React.ReactNode;
}) {
  const [lines, setLines] = useState<Line[] | null>(null);
  const [metaSize, setMetaSize] = useState<{ width: number; height: number } | null>(null);

  const mode = lines && metaSize
    ? inlineMetaMode({
        lineCount: lines.length,
        lastLineWidth: lines[lines.length - 1]?.width ?? 0,
        widestLineWidth: Math.max(0, ...lines.map((line) => line.width)),
        metaWidth: metaSize.width,
        maxContentWidth: maxContentWidth > 0 ? maxContentWidth : Number.POSITIVE_INFINITY,
      })
    : null;

  const metaView = (
    <View
      pointerEvents="none"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setMetaSize((current) => current && Math.abs(current.width - width) < 0.5 && Math.abs(current.height - height) < 0.5 ? current : { width, height });
      }}
      style={styles.metaRow}
    >
      {meta}
    </View>
  );

  return (
    <View>
      <Text
        style={[textStyle, styles.measure]}
        onTextLayout={(event) => {
          const next = event.nativeEvent.lines.map((line) => ({ width: line.width }));
          setLines((current) => current && current.length === next.length && current.every((line, index) => Math.abs(line.width - next[index]!.width) < 0.5) ? current : next);
        }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {text}
      </Text>
      {mode === "beside" ? (
        <View style={styles.beside}>
          <View style={styles.shrink}>{children}</View>
          {metaView}
        </View>
      ) : (
        <View style={mode === "below" && metaSize ? { paddingBottom: Math.max(0, metaSize.height - 2) } : null}>
          {children}
          <View style={[styles.corner, mode === null && styles.hidden]}>{metaView}</View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  measure: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  beside: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  shrink: { flexShrink: 1 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 3 },
  corner: { position: "absolute", end: 0, bottom: 0 },
  hidden: { opacity: 0 },
});
