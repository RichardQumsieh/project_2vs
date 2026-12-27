/**
 * In-app animated Presentation Viewer (swipeable + Fullscreen Present Mode)
 * and Living Document Viewer (TOC, SVG charts, math/physics graphs, interactive Answer Key).
 *
 * Animations strictly use react-native-reanimated `withTiming` with smooth cubic easing — no springs.
 */

import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { GlassOrbs } from "./chat-glass";
import { isRTL, t } from "./i18n";
import {
  bidiDocText,
  formatLatexReadable,
  getDocPalette,
  resolveDocImageSource,
  sampleMathCurve,
  sophiaDocsApi,
  type ChartSpec,
  type DocFileFormat,
  type DocThemePalette,
  type DocumentSpec,
  type MathGraphSpec,
  type PresentationSpec,
  type SlideSpec,
  type SophiaDocDetail,
  type SophiaDocSummary,
} from "./sophia-docs-api";
import { useColors } from "./theme";

const EASE = Easing.out(Easing.cubic);

function RevealBlock({
  delayMs,
  resetKey,
  children,
}: {
  delayMs: number;
  resetKey: string | number;
  children: React.ReactNode;
}) {
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(10);

  useEffect(() => {
    opacity.value = 0;
    translateY.value = 10;
    opacity.value = withDelay(delayMs, withTiming(1, { duration: 360, easing: EASE }));
    translateY.value = withDelay(delayMs, withTiming(0, { duration: 380, easing: EASE }));
  }, [delayMs, opacity, resetKey, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return <Animated.View style={animStyle}>{children}</Animated.View>;
}

function NativeSvgChart({ chart, palette }: { chart: ChartSpec; palette: DocThemePalette }) {
  const W = 320;
  const H = 180;
  const padL = 34;
  const padR = 14;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = chart.series.flatMap((s) => s.values);
  const maxV = Math.max(...allVals, 1) * 1.1;
  const minV = Math.min(0, ...allVals);
  const sy = (v: number) => padT + (1 - (v - minV) / Math.max(1e-6, maxV - minV)) * plotH;
  const n = Math.max(1, chart.labels.length);

  if (chart.type === "pie" || chart.type === "doughnut") {
    const vals = chart.series[0]?.values ?? [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = 86;
    const cy = 90;
    const r = 64;
    let angle = -Math.PI / 2;
    return (
      <View style={[styles.chartBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        {chart.title ? <Text style={[styles.chartTitle, { color: palette.text }]}>{chart.title}</Text> : null}
        <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
          {chart.labels.map((lbl, idx) => {
            const v = Math.max(0, vals[idx] ?? 0);
            const frac = v / total;
            const next = angle + frac * Math.PI * 2;
            const x1 = cx + r * Math.cos(angle);
            const y1 = cy + r * Math.sin(angle);
            const x2 = cx + r * Math.cos(next);
            const y2 = cy + r * Math.sin(next);
            const large = frac > 0.5 ? 1 : 0;
            const d = `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
            const color = palette.chartSeries[idx % palette.chartSeries.length]!;
            angle = next;
            return (
              <React.Fragment key={idx}>
                <Path d={d} fill={color} stroke={palette.surface} strokeWidth={1.5} />
                <Rect x={170} y={28 + idx * 24} width={10} height={10} rx={2} fill={color} />
                <SvgText x={186} y={37 + idx * 24} fontSize={10} fill={palette.text}>
                  {`${lbl.slice(0, 14)} (${Math.round(frac * 100)}%)`}
                </SvgText>
              </React.Fragment>
            );
          })}
          {chart.type === "doughnut" ? <Circle cx={cx} cy={cy} r={32} fill={palette.surface} /> : null}
        </Svg>
      </View>
    );
  }

  return (
    <View style={[styles.chartBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      {chart.title ? <Text style={[styles.chartTitle, { color: palette.text }]}>{chart.title}</Text> : null}
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
          const val = minV + (maxV - minV) * t;
          const y = sy(val);
          return (
            <React.Fragment key={i}>
              <Line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={palette.border} strokeOpacity={0.6} strokeWidth={1} />
              <SvgText x={padL - 4} y={y + 3} fontSize={8.5} textAnchor="end" fill={palette.muted}>
                {Math.round(val)}
              </SvgText>
            </React.Fragment>
          );
        })}

        {chart.type === "bar"
          ? chart.labels.map((lbl, i) => {
              const gW = plotW / n;
              const sCount = chart.series.length;
              const barW = Math.max(8, Math.min(24, (gW * 0.7) / sCount));
              const gx = padL + i * gW + gW / 2;
              const startX = gx - (sCount * barW + (sCount - 1) * 3) / 2;
              return (
                <React.Fragment key={i}>
                  {chart.series.map((s, si) => {
                    const v = s.values[i] ?? 0;
                    const y = sy(Math.max(0, v));
                    const h = Math.max(2, Math.abs(sy(v) - sy(0)));
                    return (
                      <Rect
                        key={si}
                        x={startX + si * (barW + 3)}
                        y={y}
                        width={barW}
                        height={h}
                        rx={3}
                        fill={palette.chartSeries[si % palette.chartSeries.length]!}
                      />
                    );
                  })}
                  <SvgText x={gx} y={H - 8} fontSize={9} textAnchor="middle" fill={palette.muted}>
                    {lbl.slice(0, 10)}
                  </SvgText>
                </React.Fragment>
              );
            })
          : chart.series.map((s, si) => {
              const stepX = n > 1 ? plotW / (n - 1) : plotW;
              const color = palette.chartSeries[si % palette.chartSeries.length]!;
              const pts = s.values.slice(0, n).map((v, i) => ({ x: padL + i * stepX, y: sy(v) }));
              const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
              return (
                <React.Fragment key={si}>
                  <Path d={d} fill="none" stroke={color} strokeWidth={2.5} />
                  {pts.map((p, pi) => (
                    <Circle key={pi} cx={p.x} cy={p.y} r={3.2} fill={color} />
                  ))}
                  {si === 0 &&
                    chart.labels.map((lbl, li) => (
                      <SvgText key={li} x={padL + li * stepX} y={H - 8} fontSize={9} textAnchor="middle" fill={palette.muted}>
                        {lbl.slice(0, 10)}
                      </SvgText>
                    ))}
                </React.Fragment>
              );
            })}
      </Svg>
    </View>
  );
}

function NativeMathGraph({ graph, palette }: { graph: MathGraphSpec; palette: DocThemePalette }) {
  const W = 320;
  const H = 180;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const curves = useMemo(
    () =>
      graph.curves.map((c, idx) => ({
        label: c.label,
        color: c.color ? "#" + c.color : palette.chartSeries[idx % palette.chartSeries.length]!,
        pts: sampleMathCurve(c.expression, graph.xMin, graph.xMax, 64),
      })),
    [graph, palette.chartSeries],
  );

  const ys = curves.flatMap((c) => c.pts.map((p) => p.y));
  const yMin = graph.yMin ?? (ys.length ? Math.min(...ys) - 1 : -5);
  const yMax = graph.yMax ?? (ys.length ? Math.max(...ys) + 1 : 5);
  const sx = (x: number) => padL + ((x - graph.xMin) / Math.max(1e-6, graph.xMax - graph.xMin)) * plotW;
  const sy = (y: number) => padT + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  return (
    <View style={[styles.chartBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      {graph.title ? <Text style={[styles.chartTitle, { color: palette.text }]}>{graph.title}</Text> : null}
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke={palette.border} strokeWidth={1} />
        <Line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.border} strokeWidth={1} />
        {graph.xMin <= 0 && graph.xMax >= 0 ? (
          <Line x1={sx(0)} y1={padT} x2={sx(0)} y2={padT + plotH} stroke={palette.muted} strokeOpacity={0.6} strokeWidth={1.2} />
        ) : null}
        {yMin <= 0 && yMax >= 0 ? (
          <Line x1={padL} y1={sy(0)} x2={padL + plotW} y2={sy(0)} stroke={palette.muted} strokeOpacity={0.6} strokeWidth={1.2} />
        ) : null}
        {curves.map((c, idx) => {
          const d = c.pts.map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join(" ");
          return <Path key={idx} d={d} fill="none" stroke={c.color} strokeWidth={2.5} />;
        })}
        {graph.points?.map((pt, idx) => (
          <React.Fragment key={idx}>
            <Circle cx={sx(pt.x)} cy={sy(pt.y)} r={4} fill={palette.accent} />
            <SvgText x={sx(pt.x) + 6} y={sy(pt.y) - 5} fontSize={8.5} fill={palette.text}>
              {pt.label}
            </SvgText>
          </React.Fragment>
        ))}
        <SvgText x={padL + plotW / 2} y={H - 6} fontSize={9} textAnchor="middle" fill={palette.muted}>
          {graph.xLabel}
        </SvgText>
      </Svg>
    </View>
  );
}

function SlideCanvas({
  slide,
  index,
  total,
  palette,
  rtl,
  cookie,
}: {
  slide: SlideSpec;
  index: number;
  total: number;
  palette: DocThemePalette;
  rtl: boolean;
  cookie?: string;
}) {
  const align = rtl ? "right" : "left";
  const rk = `slide-${index}`;
  const imageSource = resolveDocImageSource(slide.imageUrl, cookie);

  return (
    <ScrollView
      style={[styles.slideCard, { backgroundColor: palette.bg, borderColor: palette.border }]}
      contentContainerStyle={styles.slideCardInner}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.topAccentBar, { backgroundColor: palette.accent }]} />

      <RevealBlock delayMs={0} resetKey={rk}>
        {slide.kicker ? (
          <Text style={[styles.kicker, { color: palette.accent, textAlign: align }]}>
            {bidiDocText(slide.kicker.toUpperCase(), rtl)}
          </Text>
        ) : null}
        <Text
          style={[
            slide.layout === "title" || slide.layout === "section" ? styles.heroTitle : styles.slideTitle,
            { color: palette.text, textAlign: align },
          ]}
        >
          {bidiDocText(slide.title, rtl)}
        </Text>
        {slide.subtitle ? (
          <Text style={[styles.slideSubtitle, { color: palette.muted, textAlign: align }]}>
            {bidiDocText(slide.subtitle, rtl)}
          </Text>
        ) : null}
      </RevealBlock>

      {imageSource ? (
        <RevealBlock delayMs={90} resetKey={rk}>
          <View style={[styles.photoFrame, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Image source={imageSource} style={styles.photoImage} resizeMode="cover" />
            {slide.imageCaption ? (
              <Text style={[styles.photoCaption, { color: palette.muted, textAlign: align }]}>
                {bidiDocText(slide.imageCaption, rtl)}
              </Text>
            ) : null}
          </View>
        </RevealBlock>
      ) : null}

      {slide.layout === "two_column" ? (
        <RevealBlock delayMs={110} resetKey={rk}>
          <View style={styles.colStack}>
            <View style={[styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              {slide.leftTitle ? (
                <Text style={[styles.panelTitle, { color: palette.accent, textAlign: align }]}>
                  {bidiDocText(slide.leftTitle, rtl)}
                </Text>
              ) : null}
              {(slide.leftBullets ?? []).map((b, i) => (
                <Text key={i} style={[styles.bulletLine, { color: palette.text, textAlign: align }]}>
                  {bidiDocText("•  " + b, rtl)}
                </Text>
              ))}
            </View>
            <View style={[styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              {slide.rightTitle ? (
                <Text style={[styles.panelTitle, { color: palette.accentAlt, textAlign: align }]}>
                  {bidiDocText(slide.rightTitle, rtl)}
                </Text>
              ) : null}
              {(slide.rightBullets ?? []).map((b, i) => (
                <Text key={i} style={[styles.bulletLine, { color: palette.text, textAlign: align }]}>
                  {bidiDocText("•  " + b, rtl)}
                </Text>
              ))}
            </View>
          </View>
          {slide.metrics && slide.metrics.length > 0 ? (
            <View style={[styles.metricsRow, rtl && styles.rowReverse]}>
              {slide.metrics.map((m, i) => (
                <View key={i} style={[styles.metricCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                  <Text style={[styles.metricVal, { color: palette.accent }]}>{m.value}</Text>
                  <Text style={[styles.metricLbl, { color: palette.muted, textAlign: "center" }]}>
                    {bidiDocText(m.label, rtl)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </RevealBlock>
      ) : null}

      {slide.layout === "chart" && slide.chart ? (
        <RevealBlock delayMs={120} resetKey={rk}>
          <NativeSvgChart chart={slide.chart} palette={palette} />
          {slide.callout ? (
            <View style={[styles.calloutBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.accent }]}>
              <Text style={[styles.calloutText, { color: palette.text, textAlign: align }]}>
                {bidiDocText(slide.callout, rtl)}
              </Text>
            </View>
          ) : null}
        </RevealBlock>
      ) : null}

      {slide.layout === "table" && slide.table ? (
        <RevealBlock delayMs={120} resetKey={rk}>
          <View style={[styles.tableWrap, { borderColor: palette.border }]}>
            <View style={[styles.tableRow, { backgroundColor: palette.accent }, rtl && styles.rowReverse]}>
              {slide.table.headers.map((h, i) => (
                <Text key={i} style={[styles.tableHeaderCell, { color: palette.dark ? palette.bg : "#FFFFFF", textAlign: align }]}>
                  {bidiDocText(h, rtl)}
                </Text>
              ))}
            </View>
            {slide.table.rows.map((row, ri) => (
              <View
                key={ri}
                style={[
                  styles.tableRow,
                  { backgroundColor: ri % 2 === 0 ? palette.surface : palette.surfaceAlt, borderTopWidth: 1, borderColor: palette.border },
                  rtl && styles.rowReverse,
                ]}
              >
                {row.map((cell, ci) => (
                  <Text key={ci} style={[styles.tableCell, { color: palette.text, textAlign: align }]}>
                    {bidiDocText(cell, rtl)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </RevealBlock>
      ) : null}

      {slide.layout === "timeline" && slide.timeline ? (
        <RevealBlock delayMs={120} resetKey={rk}>
          <View style={styles.timelineList}>
            {slide.timeline.map((item, idx) => (
              <View key={idx} style={[styles.timelineItem, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.timelineDate, { color: palette.accent, textAlign: align }]}>
                  {bidiDocText(`${idx + 1}. ${item.date}`, rtl)}
                </Text>
                <Text style={[styles.panelTitle, { color: palette.text, textAlign: align }]}>
                  {bidiDocText(item.title, rtl)}
                </Text>
                <Text style={[styles.bulletLine, { color: palette.muted, textAlign: align }]}>
                  {bidiDocText(item.detail, rtl)}
                </Text>
              </View>
            ))}
          </View>
        </RevealBlock>
      ) : null}

      {slide.layout === "quote" && slide.quote ? (
        <RevealBlock delayMs={120} resetKey={rk}>
          <View style={[styles.quoteCard, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
            <Text style={[styles.quoteGlyph, { color: palette.accent }]}>“</Text>
            <Text style={[styles.quoteBody, { color: palette.text, textAlign: align }]}>
              {bidiDocText(slide.quote.text, rtl)}
            </Text>
            <Text style={[styles.quoteAuthor, { color: palette.accent, textAlign: align }]}>
              {bidiDocText(slide.quote.role ? `${slide.quote.author} — ${slide.quote.role}` : slide.quote.author, rtl)}
            </Text>
          </View>
        </RevealBlock>
      ) : null}

      {slide.layout === "math" && slide.math ? (
        <RevealBlock delayMs={120} resetKey={rk}>
          <View style={[styles.formulaBox, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
            <Text style={[styles.formulaText, { color: palette.text }]}>
              {formatLatexReadable(slide.math.formulaLatex)}
            </Text>
          </View>
          {slide.math.steps.map((st, idx) => (
            <View key={idx} style={[styles.stepCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              <Text style={[styles.stepTitle, { color: palette.accent, textAlign: align }]}>
                {bidiDocText(`${idx + 1}. ${st.title}`, rtl)}
              </Text>
              <Text style={[styles.bulletLine, { color: palette.text, textAlign: align }]}>
                {bidiDocText(st.explanation, rtl)}
              </Text>
            </View>
          ))}
          {slide.math.graph ? <NativeMathGraph graph={slide.math.graph} palette={palette} /> : null}
          {slide.math.finalAnswerLatex ? (
            <View style={[styles.formulaBox, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
              <Text style={[styles.formulaText, { color: palette.accent }]}>
                {formatLatexReadable(slide.math.finalAnswerLatex)}
              </Text>
            </View>
          ) : null}
        </RevealBlock>
      ) : null}

      {slide.bullets && slide.bullets.length > 0 && slide.layout !== "two_column" ? (
        <RevealBlock delayMs={160} resetKey={rk}>
          <View style={[styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            {slide.bullets.map((b, i) => (
              <Text key={i} style={[styles.bulletLine, { color: palette.text, textAlign: align }]}>
                {bidiDocText("•  " + b, rtl)}
              </Text>
            ))}
          </View>
        </RevealBlock>
      ) : null}

      {slide.metrics && slide.metrics.length > 0 && slide.layout !== "two_column" ? (
        <RevealBlock delayMs={180} resetKey={rk}>
          <View style={[styles.metricsRow, rtl && styles.rowReverse]}>
            {slide.metrics.map((m, i) => (
              <View key={i} style={[styles.metricCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                <Text style={[styles.metricVal, { color: palette.accent }]}>{m.value}</Text>
                <Text style={[styles.metricLbl, { color: palette.muted, textAlign: "center" }]}>
                  {bidiDocText(m.label, rtl)}
                </Text>
              </View>
            ))}
          </View>
        </RevealBlock>
      ) : null}

      {slide.callout && slide.layout !== "chart" && slide.layout !== "table" ? (
        <RevealBlock delayMs={190} resetKey={rk}>
          <View style={[styles.calloutBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.accent }]}>
            <Text style={[styles.calloutText, { color: palette.text, textAlign: align }]}>
              {bidiDocText(slide.callout, rtl)}
            </Text>
          </View>
        </RevealBlock>
      ) : null}

      {slide.source ? (
        <Text style={[styles.sourceFoot, { color: palette.muted, textAlign: align }]}>
          {bidiDocText((rtl ? "المصدر: " : "Source: ") + slide.source, rtl)}
        </Text>
      ) : null}

      <Text style={[styles.slideFoot, { color: palette.muted }]}>
        {index + 1} / {total}
      </Text>
    </ScrollView>
  );
}

type ViewerProps = {
  visible: boolean;
  summary: SophiaDocSummary | null;
  cookie: string;
  initialPresent?: boolean;
  onClose: () => void;
};

export function SophiaDocViewer({ visible, summary, cookie, initialPresent = false, onClose }: ViewerProps) {
  const colors = useColors();
  const rtl = isRTL();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === "android" ? (StatusBar.currentHeight ?? 24) : 0);
  const bottomInset = Math.max(insets.bottom, 8);
  const [detail, setDetail] = useState<SophiaDocDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [presentMode, setPresentMode] = useState(initialPresent);
  const [showNotes, setShowNotes] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [sharingFmt, setSharingFmt] = useState<DocFileFormat | null>(null);

  useEffect(() => {
    setPresentMode(initialPresent);
    setSlideIndex(0);
    setShowNotes(false);
    setShowAnswers(false);
    if (!visible || !summary) {
      setDetail(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    sophiaDocsApi
      .get(cookie, summary.id)
      .then((res) => {
        if (active) setDetail(res.doc);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [cookie, initialPresent, summary, visible]);

  const deck = detail?.kind === "presentation" ? (detail.spec as PresentationSpec) : null;
  const docSpec = detail?.kind === "document" ? (detail.spec as DocumentSpec) : null;
  const palette = getDocPalette(detail?.theme ?? summary?.theme);
  const docRtl = (detail?.language ?? summary?.language) === "ar";
  const slideCount = deck?.slides.length ?? 0;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 22 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderRelease: (_, g) => {
          if (slideCount <= 1) return;
          if (g.dx < -35) {
            setSlideIndex((i) => Math.min(slideCount - 1, i + 1));
          } else if (g.dx > 35) {
            setSlideIndex((i) => Math.max(0, i - 1));
          }
        },
      }),
    [slideCount],
  );

  async function shareFile(fmt: DocFileFormat) {
    if (!summary || sharingFmt) return;
    setSharingFmt(fmt);
    try {
      await sophiaDocsApi.downloadAndShare(cookie, summary, fmt);
    } finally {
      setSharingFmt(null);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.modalRoot,
          {
            backgroundColor: presentMode ? palette.bg : colors.bg,
            paddingTop: topInset,
            paddingBottom: bottomInset,
          },
        ]}
      >
        {!presentMode ? (
          <GlassOrbs variant={1} />
        ) : null}

        {/* Top Bar */}
        <View style={[styles.header, { borderBottomColor: presentMode ? palette.border : colors.line }, rtl && styles.rowReverse]}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("app.close")} onPress={onClose} style={styles.iconBtn}>
            <Ionicons name="close" size={22} color={presentMode ? palette.text : colors.ink} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text
              numberOfLines={1}
              style={[styles.headerTitle, { color: presentMode ? palette.text : colors.ink }]}
            >
              {bidiDocText(summary?.title ?? "", docRtl)}
            </Text>
          </View>
          {deck ? (
            <Pressable
              onPress={() => setPresentMode((v) => !v)}
              style={[styles.pillBtn, { backgroundColor: presentMode ? palette.surfaceAlt : colors.paper, borderColor: colors.line }]}
            >
              <Ionicons
                name={presentMode ? "contract-outline" : "expand-outline"}
                size={16}
                color={presentMode ? palette.accent : colors.ink}
              />
              <Text style={[styles.pillBtnText, { color: presentMode ? palette.text : colors.ink }]}>
                {presentMode ? t("sophiaDocs.exitPresent") : t("sophiaDocs.present")}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {loading || !detail ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.purple} />
          </View>
        ) : deck ? (
          <View style={styles.deckBody} {...panResponder.panHandlers}>
            {/* Progress rail */}
            <View style={[styles.progressTrack, { backgroundColor: palette.border }]}>
              <View
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: palette.accent,
                    width: `${((slideIndex + 1) / Math.max(1, slideCount)) * 100}%`,
                  },
                ]}
              />
            </View>

            <View style={styles.slideStage}>
              <SlideCanvas
                slide={deck.slides[slideIndex]!}
                index={slideIndex}
                total={slideCount}
                palette={palette}
                rtl={docRtl}
              />
            </View>

            {showNotes && deck.slides[slideIndex]?.speakerNotes ? (
              <View style={[styles.notesBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.notesLabel, { color: palette.accent }]}>{t("sophiaDocs.speakerNotes")}</Text>
                <Text style={[styles.notesText, { color: palette.text, textAlign: docRtl ? "right" : "left" }]}>
                  {bidiDocText(deck.slides[slideIndex]!.speakerNotes!, docRtl)}
                </Text>
              </View>
            ) : null}

            {/* Bottom Controls */}
            <View style={[styles.controlsRow, { borderTopColor: presentMode ? palette.border : colors.line }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${Math.max(1, slideIndex)} / ${slideCount}`}
                onPress={() => setSlideIndex((i) => Math.max(0, i - 1))}
                disabled={slideIndex === 0}
                style={[styles.navBtn, { opacity: slideIndex === 0 ? 0.35 : 1 }]}
              >
                <Ionicons name="chevron-back" size={22} color={presentMode ? palette.text : colors.ink} />
              </Pressable>

              <Pressable
                onPress={() => setShowNotes((v) => !v)}
                style={[styles.pillBtn, { backgroundColor: presentMode ? palette.surface : colors.paper, borderColor: colors.line }]}
              >
                <Ionicons name="chatbox-ellipses-outline" size={15} color={palette.accent} />
                <Text style={[styles.pillBtnText, { color: presentMode ? palette.text : colors.ink }]}>
                  {t("sophiaDocs.notes")}
                </Text>
              </Pressable>

              {summary?.formats.map((fmt) => (
                <Pressable
                  key={fmt}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("share")} ${fmt.toUpperCase()}`}
                  onPress={() => void shareFile(fmt)}
                  disabled={sharingFmt !== null}
                  style={[styles.pillBtn, { backgroundColor: presentMode ? palette.surface : colors.paper, borderColor: colors.line }]}
                >
                  {sharingFmt === fmt ? (
                    <ActivityIndicator size="small" color={palette.accent} />
                  ) : (
                    <>
                      <Ionicons name="share-outline" size={15} color={palette.accent} />
                      <Text style={[styles.pillBtnText, { color: presentMode ? palette.text : colors.ink }]}>
                        {fmt.toUpperCase()}
                      </Text>
                    </>
                  )}
                </Pressable>
              ))}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${Math.min(slideCount, slideIndex + 2)} / ${slideCount}`}
                onPress={() => setSlideIndex((i) => Math.min(slideCount - 1, i + 1))}
                disabled={slideIndex >= slideCount - 1}
                style={[styles.navBtn, { opacity: slideIndex >= slideCount - 1 ? 0.35 : 1 }]}
              >
                <Ionicons name="chevron-forward" size={22} color={presentMode ? palette.text : colors.ink} />
              </Pressable>
            </View>
          </View>
        ) : docSpec ? (
          <View style={styles.deckBody}>
            <ScrollView contentContainerStyle={styles.docScroll} showsVerticalScrollIndicator={false}>
              <RevealBlock delayMs={0} resetKey={detail.id}>
                <View style={[styles.docHero, { backgroundColor: palette.bg, borderColor: palette.border }]}>
                  <Text style={[styles.kicker, { color: palette.accent, textAlign: docRtl ? "right" : "left" }]}>
                    {docSpec.docType.replace("_", " ").toUpperCase()}
                  </Text>
                  <Text style={[styles.heroTitle, { color: palette.text, textAlign: docRtl ? "right" : "left" }]}>
                    {bidiDocText(docSpec.title, docRtl)}
                  </Text>
                              {docSpec.coverImageUrl && resolveDocImageSource(docSpec.coverImageUrl, cookie) ? (
              <View style={[styles.photoFrame, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Image
                  source={resolveDocImageSource(docSpec.coverImageUrl, cookie)!}
                  style={styles.photoImage}
                  resizeMode="cover"
                />
              </View>
            ) : null}
            {docSpec.abstract ? (
                    <Text style={[styles.slideSubtitle, { color: palette.muted, textAlign: docRtl ? "right" : "left" }]}>
                      {bidiDocText(docSpec.abstract, docRtl)}
                    </Text>
                  ) : null}
                </View>
              </RevealBlock>

              {/* Living TOC */}
              {docSpec.includeToc && docSpec.sections.length > 1 ? (
                <View style={[styles.tocCard, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                  <Text style={[styles.kicker, { color: colors.purple, textAlign: docRtl ? "right" : "left" }]}>
                    {t("sophiaDocs.toc")}
                  </Text>
                  {docSpec.sections.map((s, idx) => (
                    <Text key={idx} style={[styles.tocItem, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                      {bidiDocText(`${idx + 1}.  ${s.heading}`, docRtl)}
                    </Text>
                  ))}
                </View>
              ) : null}

              {docSpec.sections.map((sec, idx) => (
                <RevealBlock key={idx} delayMs={Math.min(idx * 90, 360)} resetKey={`${detail.id}-${idx}`}>
                  <View style={[styles.docSection, { backgroundColor: colors.paper, borderColor: colors.line }]}>
                    {sec.kicker ? (
                      <Text style={[styles.kicker, { color: palette.accent, textAlign: docRtl ? "right" : "left" }]}>
                        {bidiDocText(sec.kicker.toUpperCase(), docRtl)}
                      </Text>
                    ) : null}
                    <Text style={[styles.slideTitle, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                      {bidiDocText(sec.heading, docRtl)}
                    </Text>
                    {sec.paragraphs.map((p, pi) => (
                      <Text key={pi} style={[styles.docPara, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                        {bidiDocText(p, docRtl)}
                      </Text>
                    ))}
                    {sec.callout ? (
                      <View style={[styles.calloutBox, { backgroundColor: colors.bg, borderColor: palette.accent }]}>
                        <Text style={[styles.panelTitle, { color: palette.accent, textAlign: docRtl ? "right" : "left" }]}>
                          {bidiDocText(sec.callout.title, docRtl)}
                        </Text>
                        <Text style={[styles.docPara, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                          {bidiDocText(sec.callout.body, docRtl)}
                        </Text>
                      </View>
                    ) : null}
                    {sec.chart ? <NativeSvgChart chart={sec.chart} palette={palette} /> : null}
                    {sec.math ? (
                      <View style={{ gap: 8 }}>
                        <View style={[styles.formulaBox, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
                          <Text style={[styles.formulaText, { color: palette.text }]}>
                            {formatLatexReadable(sec.math.formulaLatex)}
                          </Text>
                        </View>
                        {sec.math.steps.map((st, si) => (
                          <View key={si} style={[styles.stepCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                            <Text style={[styles.stepTitle, { color: palette.accent, textAlign: docRtl ? "right" : "left" }]}>
                              {bidiDocText(`${si + 1}. ${st.title}`, docRtl)}
                            </Text>
                            <Text style={[styles.bulletLine, { color: palette.text, textAlign: docRtl ? "right" : "left" }]}>
                              {bidiDocText(st.explanation, docRtl)}
                            </Text>
                          </View>
                        ))}
                        {sec.math.graph ? <NativeMathGraph graph={sec.math.graph} palette={palette} /> : null}
                      </View>
                    ) : null}
                    {sec.problems && sec.problems.length > 0 ? (
                      <View style={{ gap: 8, marginTop: 6 }}>
                        {sec.problems.map((pr) => (
                          <View key={pr.number} style={[styles.stepCard, { backgroundColor: colors.bg, borderColor: colors.line }]}>
                            <Text style={[styles.docPara, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                              {bidiDocText(`${pr.number}. ${pr.prompt}`, docRtl)}
                            </Text>
                            {pr.formulaLatex ? (
                              <Text style={[styles.formulaText, { color: palette.accent, fontSize: 13 }]}>
                                {formatLatexReadable(pr.formulaLatex)}
                              </Text>
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </RevealBlock>
              ))}

              {/* Interactive Answer Key Toggle */}
              {docSpec.answerKey && docSpec.answerKey.length > 0 ? (
                <View style={[styles.docSection, { backgroundColor: colors.paper, borderColor: palette.accent }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={showAnswers ? t("sophiaDocs.hideAnswerKey") : t("sophiaDocs.showAnswerKey")}
                    onPress={() => setShowAnswers((v) => !v)}
                    style={[styles.answerToggle, rtl && styles.rowReverse]}
                  >
                    <Text style={[styles.panelTitle, { color: palette.accent }]}>
                      {showAnswers ? t("sophiaDocs.hideAnswerKey") : t("sophiaDocs.showAnswerKey")}
                    </Text>
                    <Ionicons name={showAnswers ? "chevron-up" : "chevron-down"} size={18} color={palette.accent} />
                  </Pressable>
                  {showAnswers
                    ? docSpec.answerKey.map((ak) => (
                        <View key={ak.number} style={[styles.stepCard, { backgroundColor: colors.bg, borderColor: colors.line }]}>
                          <Text style={[styles.stepTitle, { color: palette.accent, textAlign: docRtl ? "right" : "left" }]}>
                            {bidiDocText(`#${ak.number}: ${ak.answer}`, docRtl)}
                          </Text>
                          {ak.steps.map((st, si) => (
                            <Text key={si} style={[styles.bulletLine, { color: colors.ink, textAlign: docRtl ? "right" : "left" }]}>
                              {bidiDocText("•  " + st, docRtl)}
                            </Text>
                          ))}
                        </View>
                      ))
                    : null}
                </View>
              ) : null}
            </ScrollView>

            {/* Bottom export bar */}
            <View style={[styles.controlsRow, { borderTopColor: colors.line }]}>
              {summary?.formats.map((fmt) => (
                <Pressable
                  key={fmt}
                  onPress={() => void shareFile(fmt)}
                  disabled={sharingFmt !== null}
                  style={[styles.pillBtn, { backgroundColor: colors.paper, borderColor: colors.line }]}
                >
                  {sharingFmt === fmt ? (
                    <ActivityIndicator size="small" color={colors.purple} />
                  ) : (
                    <>
                      <Ionicons name="share-outline" size={15} color={colors.purple} />
                      <Text style={[styles.pillBtnText, { color: colors.ink }]}>
                        {t("sophiaDocs.exportFormat", { format: fmt.toUpperCase() })}
                      </Text>
                    </>
                  )}
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  rowReverse: { flexDirection: "row-reverse" },
  iconBtn: { padding: 6 },
  headerCenter: { flex: 1 },
  headerTitle: { fontSize: 15, fontWeight: "700" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  deckBody: { flex: 1 },
  progressTrack: { height: 3, width: "100%" },
  progressFill: { height: 3 },
  slideStage: { flex: 1, padding: 14 },
  slideCard: { flex: 1, borderRadius: 20, borderWidth: 1, overflow: "hidden" },
  slideCardInner: { padding: 18, gap: 14 },
  topAccentBar: { height: 4, width: 52, borderRadius: 3 },
  kicker: { fontSize: 11, fontWeight: "700", letterSpacing: 1 },
  heroTitle: { fontSize: 24, fontWeight: "800", lineHeight: 31 },
  slideTitle: { fontSize: 19, fontWeight: "700", lineHeight: 25 },
  slideSubtitle: { fontSize: 13.5, lineHeight: 20 },
  colStack: { gap: 10 },
  panel: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 6 },
  panelTitle: { fontSize: 14, fontWeight: "700" },
  bulletLine: { fontSize: 13, lineHeight: 19 },
  metricsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  metricCard: { flex: 1, borderRadius: 12, borderWidth: 1, padding: 10, alignItems: "center", gap: 2 },
  metricVal: { fontSize: 18, fontWeight: "800" },
  metricLbl: { fontSize: 10.5, fontWeight: "600" },
  chartBox: { borderRadius: 14, borderWidth: 1, padding: 10, gap: 6 },
  chartTitle: { fontSize: 13, fontWeight: "700" },
  calloutBox: { borderRadius: 12, borderLeftWidth: 3, padding: 10, gap: 4, marginTop: 8 },
  calloutText: { fontSize: 13, fontWeight: "600", lineHeight: 18 },
  tableWrap: { borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  tableRow: { flexDirection: "row", paddingVertical: 8, paddingHorizontal: 8 },
  tableHeaderCell: { flex: 1, fontSize: 11.5, fontWeight: "700" },
  tableCell: { flex: 1, fontSize: 11.5 },
  timelineList: { gap: 8 },
  timelineItem: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  timelineDate: { fontSize: 11.5, fontWeight: "700" },
  quoteCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 8 },
  quoteGlyph: { fontSize: 42, fontWeight: "800", lineHeight: 42 },
  quoteBody: { fontSize: 17, fontStyle: "italic", lineHeight: 25 },
  quoteAuthor: { fontSize: 13, fontWeight: "700" },
  formulaBox: { borderRadius: 12, borderWidth: 1, padding: 12, alignItems: "center" },
  formulaText: { fontSize: 15, fontWeight: "700", textAlign: "center" },
  stepCard: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  stepTitle: { fontSize: 13, fontWeight: "700" },
  photoFrame: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    marginVertical: 10,
  },
  photoImage: {
    width: "100%",
    aspectRatio: 16 / 9,
  },
  photoCaption: {
    fontSize: 12,
    fontStyle: "italic",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  sourceFoot: {
    fontSize: 11,
    fontStyle: "italic",
    marginTop: 10,
  },
  slideFoot: { fontSize: 11, textAlign: "center", marginTop: 8 },
  notesBox: { marginHorizontal: 14, marginBottom: 8, borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  notesLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  notesText: { fontSize: 12.5, lineHeight: 18 },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    gap: 8,
  },
  navBtn: { padding: 8 },
  pillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillBtnText: { fontSize: 12, fontWeight: "700" },
  docScroll: { padding: 14, gap: 14, paddingBottom: 32 },
  docHero: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 8 },
  tocCard: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 6 },
  tocItem: { fontSize: 13, fontWeight: "600" },
  docSection: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  docPara: { fontSize: 13.5, lineHeight: 21 },
  answerToggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
