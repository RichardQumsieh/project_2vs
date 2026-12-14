import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import {
  addMonths, compareYmd, describeYmd, formatHm, formatYmd, monthGrid, parseHm, parseYmd, stepTime, weekdayLabels, ymdOf,
  type Hm, type Ymd,
} from "./date-time-model";
import { useColors } from "./theme";
import { t, dirIcon } from "./i18n";

/**
 * A small pure-JS date and time picker (no native module, so no rebuild risk).
 * DateField/TimeField look like the form inputs they replace and keep the same
 * "YYYY-MM-DD" / "HH:MM" strings, so the surrounding validation is unchanged.
 */

const QUICK_TIMES = ["09:00", "12:00", "15:00", "18:00", "19:30", "21:00"];

function FieldButton({ label, text, placeholder, icon, onPress }: { label: string; text: string; placeholder: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={label + ": " + (text || placeholder)} onPress={onPress}
    style={({ pressed }) => [styles.field, { borderColor: colors.line }, pressed && { opacity: 0.7 }]}>
    <Ionicons name={icon} size={16} color={colors.purple} />
    <Text numberOfLines={1} style={[styles.fieldText, { color: text ? colors.ink : colors.faint }]}>{text || placeholder}</Text>
  </Pressable>;
}

export function DateField({ value, onChange, label = "Date", placeholder = "Pick a date", allowPast = false, clearable = true }: {
  value: string; onChange: (value: string) => void; label?: string; placeholder?: string; allowPast?: boolean; clearable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const parsed = parseYmd(value);
  return <>
    <FieldButton label={label} text={parsed ? describeYmd(parsed) : value} placeholder={placeholder} icon="calendar-outline" onPress={() => setOpen(true)} />
    <DatePickerSheet open={open} value={value} allowPast={allowPast} clearable={clearable} onClose={() => setOpen(false)} onPick={(next) => { setOpen(false); onChange(next); }} />
  </>;
}

export function TimeField({ value, onChange, label = "Time", placeholder = "Pick a time", clearable = true, quick = QUICK_TIMES }: {
  value: string; onChange: (value: string) => void; label?: string; placeholder?: string; clearable?: boolean; quick?: string[];
}) {
  const [open, setOpen] = useState(false);
  return <>
    <FieldButton label={label} text={value} placeholder={placeholder} icon="time-outline" onPress={() => setOpen(true)} />
    <TimePickerSheet open={open} value={value} title={label} clearable={clearable} quick={quick} onClose={() => setOpen(false)} onPick={(next) => { setOpen(false); onChange(next); }} />
  </>;
}

function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const colors = useColors();
  return <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
    <Pressable accessibilityLabel={t("app.close")} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} onPress={onClose} />
    <View style={styles.center} pointerEvents="box-none">
      <View style={[styles.sheet, { backgroundColor: colors.scheme === "dark" ? "#0B1022" : colors.paper, borderColor: colors.line }]}>{children}</View>
    </View>
  </Modal>;
}

function Footer({ onClear, onCancel, onDone }: { onClear?: () => void; onCancel: () => void; onDone: () => void }) {
  const colors = useColors();
  return <View style={styles.footer}>
    {onClear ? <Pressable accessibilityRole="button" onPress={onClear} style={styles.footerButton}><Text style={[styles.footerText, { color: colors.muted }]}>{t("dateTimePicker.clear")}</Text></Pressable> : <View />}
    <View style={styles.footerRight}>
      <Pressable accessibilityRole="button" onPress={onCancel} style={styles.footerButton}><Text style={[styles.footerText, { color: colors.muted }]}>{t("app.cancel")}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onDone} style={[styles.footerButton, styles.done, { backgroundColor: colors.purple }]}><Text style={[styles.footerText, { color: "#FFFFFF" }]}>{t("dateTimePicker.done")}</Text></Pressable>
    </View>
  </View>;
}

export function DatePickerSheet({ open, value, allowPast, clearable, onClose, onPick }: {
  open: boolean; value: string; allowPast?: boolean; clearable?: boolean; onClose: () => void; onPick: (value: string) => void;
}) {
  const colors = useColors();
  const today = ymdOf(new Date());
  const [selected, setSelected] = useState<Ymd | null>(null);
  const [view, setView] = useState({ year: today.year, month: today.month });
  useEffect(() => {
    if (!open) return;
    const initial = parseYmd(value);
    setSelected(initial);
    const base = initial ?? ymdOf(new Date());
    setView({ year: base.year, month: base.month });
  }, [open, value]);
  const cells = monthGrid(view.year, view.month, 0);
  const monthName = new Date(view.year, view.month - 1, 1).toLocaleString("en", { month: "long" });
  const canGoBack = allowPast || compareYmd({ ...addMonths(view.year, view.month, -1), day: 31 }, today) >= 0;
  return <Sheet open={open} onClose={onClose}>
    <View style={styles.monthRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("dateTimePicker.previousMonth")} disabled={!canGoBack} onPress={() => setView(addMonths(view.year, view.month, -1))} style={[styles.navButton, !canGoBack && { opacity: 0.3 }]}>
        <Ionicons name={dirIcon("chevron-back")} size={20} color={colors.ink} />
      </Pressable>
      <Text style={[styles.monthTitle, { color: colors.ink }]}>{monthName} {view.year}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t("dateTimePicker.nextMonth")} onPress={() => setView(addMonths(view.year, view.month, 1))} style={styles.navButton}>
        <Ionicons name={dirIcon("chevron-forward")} size={20} color={colors.ink} />
      </Pressable>
    </View>
    <View style={styles.grid}>
      {weekdayLabels(0).map((d) => <Text key={d} style={[styles.weekday, { color: colors.muted }]}>{d}</Text>)}
      {cells.map((day, index) => {
        if (day === null) return <View key={"pad" + index} style={styles.cell} />;
        const ymd = { year: view.year, month: view.month, day };
        const past = !allowPast && compareYmd(ymd, today) < 0;
        const isSelected = selected !== null && compareYmd(ymd, selected) === 0;
        const isToday = compareYmd(ymd, today) === 0;
        return <Pressable key={day} accessibilityRole="button" accessibilityLabel={describeYmd(ymd)} accessibilityState={{ selected: isSelected, disabled: past }} disabled={past}
          onPress={() => setSelected(ymd)} style={styles.cell}>
          <View style={[styles.dayDot, isSelected && { backgroundColor: colors.purple }, !isSelected && isToday && { borderWidth: 1, borderColor: colors.purple }]}>
            <Text style={[styles.dayText, { color: isSelected ? "#FFFFFF" : past ? colors.faint : colors.ink }]}>{day}</Text>
          </View>
        </Pressable>;
      })}
    </View>
    <Text style={[styles.summary, { color: colors.muted }]}>{selected ? describeYmd(selected) : t("dateTimePicker.noDatePicked")}</Text>
    <Footer onClear={clearable ? () => onPick("") : undefined} onCancel={onClose} onDone={() => (selected ? onPick(formatYmd(selected)) : onClose())} />
  </Sheet>;
}

export function TimePickerSheet({ open, value, title, clearable, quick = QUICK_TIMES, onClose, onPick }: {
  open: boolean; value: string; title?: string; clearable?: boolean; quick?: string[]; onClose: () => void; onPick: (value: string) => void;
}) {
  const colors = useColors();
  const [time, setTime] = useState<Hm>({ hour: 19, minute: 0 });
  useEffect(() => { if (open) setTime(parseHm(value) ?? { hour: 19, minute: 0 }); }, [open, value]);
  const stepper = (unit: "hour" | "minute", text: string) => <View style={styles.stepper}>
    <Pressable accessibilityRole="button" accessibilityLabel={"More " + unit + "s"} onPress={() => setTime((t) => stepTime(t, unit, 1))} style={styles.stepButton}>
      <Ionicons name="chevron-up" size={22} color={colors.purple} />
    </Pressable>
    <Text accessibilityLabel={unit} style={[styles.bigTime, { color: colors.ink }]}>{text}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={"Fewer " + unit + "s"} onPress={() => setTime((t) => stepTime(t, unit, -1))} style={styles.stepButton}>
      <Ionicons name="chevron-down" size={22} color={colors.purple} />
    </Pressable>
  </View>;
  const [hh, mm] = formatHm(time).split(":");
  return <Sheet open={open} onClose={onClose}>
    {title ? <Text style={[styles.monthTitle, { color: colors.ink, textAlign: "center" }]}>{title}</Text> : null}
    <View style={styles.timeRow}>
      {stepper("hour", hh)}
      <Text style={[styles.bigTime, { color: colors.muted }]}>:</Text>
      {stepper("minute", mm)}
    </View>
    <View style={styles.quickRow}>
      {quick.map((q) => {
        const on = q === formatHm(time);
        return <Pressable key={q} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { const p = parseHm(q); if (p) setTime(p); }}
          style={[styles.quick, { borderColor: on ? colors.purple : colors.line, backgroundColor: on ? colors.purple : "transparent" }]}>
          <Text style={[styles.quickText, { color: on ? "#FFFFFF" : colors.ink }]}>{q}</Text>
        </Pressable>;
      })}
    </View>
    <Footer onClear={clearable ? () => onPick("") : undefined} onCancel={onClose} onDone={() => onPick(formatHm(time))} />
  </Sheet>;
}

const styles = StyleSheet.create({
  field: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10 },
  fieldText: { flex: 1, fontSize: 14, fontWeight: "600" },
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 380, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  monthTitle: { fontSize: 16, fontWeight: "800" },
  navButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  weekday: { width: "14.2857%", textAlign: "center", fontSize: 11, fontWeight: "700", paddingVertical: 4 },
  cell: { width: "14.2857%", height: 44, alignItems: "center", justifyContent: "center" },
  dayDot: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  dayText: { fontSize: 14, fontWeight: "600" },
  summary: { textAlign: "center", fontSize: 12, marginTop: 6 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 },
  footerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  footerButton: { minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderRadius: 12 },
  done: { paddingHorizontal: 18 },
  footerText: { fontSize: 14, fontWeight: "700" },
  timeRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, marginVertical: 8 },
  stepper: { alignItems: "center" },
  stepButton: { width: 56, height: 44, alignItems: "center", justifyContent: "center" },
  bigTime: { fontSize: 40, fontWeight: "800", fontVariant: ["tabular-nums"] },
  quickRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 },
  quick: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, justifyContent: "center" },
  quickText: { fontSize: 13, fontWeight: "700" },
});
