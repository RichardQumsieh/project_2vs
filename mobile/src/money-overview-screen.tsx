/**
 * Calm glass Money Overview dashboard (read-only).
 * Features GlassOrbs texture, BlurView, existing theme colors, and withTiming
 * animations (no springs).
 *
 * Tabs:
 * - Overview: spending by category & month
 * - Subscriptions: recurring charges, forgotten flags, upcoming bills + push reminders
 * - Guardrails: monthly spending limit & per-tx cap + payment ledger
 * - Sources: CSV statement import (file picker or paste) + read-only Salt Edge / Plaid status
 */

import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { GlassOrbs } from "./chat-glass";
import { withAlpha } from "./color";
import {
  connectReadOnlyBank,
  dispatchBillReminders,
  formatMoneyCents,
  getMoneyOverview,
  getMoneyProviders,
  getPaymentGuardrails,
  getPaymentLedger,
  deleteMoneyTransaction,
  getMoneyEmailSyncStatus,
  importMoneyCsv,
  importMoneyStatement,
  runMoneyEmailSync,
  setMoneyEmailSyncOptIn,
  type MoneyEmailSyncStatus,
  type StatementPreviewRow,
  updatePaymentGuardrails,
  type BankProviderInfo,
  type MoneyCategory,
  type MoneyOverview,
  type PaymentGuardrailView,
  type PaymentLedgerView,
} from "./concierge-api";
import { t, type CopyKey } from "./i18n";
import { useColors, type Palette } from "./theme";

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

type TabId = "overview" | "subs" | "guardrails" | "sources";

function categoryLabel(cat: MoneyCategory): string {
  const key = `concierge.money.cat.${cat}` as CopyKey;
  return t(key);
}

export function MoneyOverviewPanel({
  cookie,
  top,
  bottom,
  onClose,
}: {
  cookie: string;
  top: number;
  bottom: number;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = colors.scheme === "dark" ? "dark" : "light";
  const progress = useSharedValue(0);

  const [tab, setTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<MoneyOverview | null>(null);
  const [guardrails, setGuardrails] = useState<PaymentGuardrailView | null>(null);
  const [ledger, setLedger] = useState<PaymentLedgerView[]>([]);
  const [providers, setProviders] = useState<BankProviderInfo[]>([]);
  const [monthlyInput, setMonthlyInput] = useState("500");
  const [perTxInput, setPerTxInput] = useState("");
  const [csvDraft, setCsvDraft] = useState("");
  const [importPreview, setImportPreview] = useState<{ count: number; rows: StatementPreviewRow[] } | null>(null);
  const [emailSync, setEmailSync] = useState<MoneyEmailSyncStatus | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    progress.value = withTiming(1, { duration: 300, easing: EASE });
  }, [progress]);

  const panelMotion = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 18 }, { scale: 0.98 + progress.value * 0.02 }],
  }));

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, gr, ld, pr] = await Promise.all([
        getMoneyOverview(cookie),
        getPaymentGuardrails(cookie),
        getPaymentLedger(cookie),
        getMoneyProviders(cookie),
      ]);
      setOverview(ov.overview);
      setGuardrails(gr.guardrails);
      setMonthlyInput(String((gr.guardrails.monthlyLimitCents / 100).toFixed(0)));
      setPerTxInput(gr.guardrails.perTxCapCents ? String((gr.guardrails.perTxCapCents / 100).toFixed(0)) : "");
      setLedger(ld.entries);
      setProviders(pr.providers);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not load Money Overview.");
    } finally {
      setLoading(false);
    }
  }, [cookie]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleSaveGuardrails() {
    const monthly = Math.round(Number(monthlyInput) * 100);
    const perTx = perTxInput.trim() ? Math.round(Number(perTxInput) * 100) : null;
    if (!Number.isFinite(monthly) || monthly < 100) {
      setBanner("Enter a valid monthly spending limit.");
      return;
    }
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await updatePaymentGuardrails(cookie, {
        monthlyLimitCents: monthly,
        perTxCapCents: perTx,
        currency: guardrails?.currency ?? "USD",
      });
      setGuardrails(res.guardrails);
      setBanner(t("concierge.money.savedGuardrails"));
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not save guardrails.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handlePickCsv() {
    setBusyAction(true);
    setBanner(null);
    setImportPreview(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          "text/csv",
          "text/comma-separated-values",
          "text/plain",
          "application/pdf",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
        ],
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const asset = picked.assets[0]!;
      const filename = asset.name || "statement.csv";
      const lower = filename.toLowerCase();
      const mimeType = asset.mimeType || "";
      const isBinary =
        lower.endsWith(".pdf") ||
        lower.endsWith(".xlsx") ||
        lower.endsWith(".xls") ||
        mimeType.includes("pdf") ||
        mimeType.includes("spreadsheet") ||
        mimeType.includes("excel");

      if (isBinary) {
        const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
        const res = await importMoneyStatement(cookie, {
          filename,
          mimeType: mimeType || undefined,
          base64,
          institution: filename,
        });
        setOverview(res.overview);
        setImportPreview({ count: res.imported, rows: res.preview });
        setBanner(
          t("concierge.money.statementImported", {
            count: String(res.imported),
            format: res.format.toUpperCase(),
            skipped: String(res.skippedDuplicates),
          }),
        );
        const es = await getMoneyEmailSyncStatus(cookie).catch(() => null);
        if (es) setEmailSync(es);
      } else {
        const text = await FileSystem.readAsStringAsync(asset.uri);
        const res = await importMoneyStatement(cookie, {
          filename,
          mimeType: mimeType || "text/csv",
          text,
          institution: filename,
        });
        setOverview(res.overview);
        setImportPreview({ count: res.imported, rows: res.preview });
        setBanner(
          t("concierge.money.statementImported", {
            count: String(res.imported),
            format: res.format.toUpperCase(),
            skipped: String(res.skippedDuplicates),
          }),
        );
        const es = await getMoneyEmailSyncStatus(cookie).catch(() => null);
        if (es) setEmailSync(es);
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : t("concierge.money.importFailed"));
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleEmailSync() {
    setBusyAction(true);
    setBanner(null);
    try {
      const next = !(emailSync?.enabled ?? false);
      await setMoneyEmailSyncOptIn(cookie, next);
      if (next && (emailSync?.connectedProviders.length ?? 0) > 0) {
        const run = await runMoneyEmailSync(cookie);
        setOverview(run.overview);
        setBanner(t("concierge.money.emailSyncDone", { count: String(run.imported), emails: String(run.emailsUsed.length) }));
      }
      const fresh = await getMoneyEmailSyncStatus(cookie);
      setEmailSync(fresh);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Email sync failed.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRunEmailSync() {
    setBusyAction(true);
    setBanner(null);
    try {
      const run = await runMoneyEmailSync(cookie);
      setOverview(run.overview);
      setBanner(t("concierge.money.emailSyncDone", { count: String(run.imported), emails: String(run.emailsUsed.length) }));
      const fresh = await getMoneyEmailSyncStatus(cookie);
      setEmailSync(fresh);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Email sync failed.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRemoveTransaction(txId: string) {
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await deleteMoneyTransaction(cookie, txId);
      setOverview(res.overview);
      setBanner(t("concierge.money.txRemoved"));
      const fresh = await getMoneyEmailSyncStatus(cookie);
      setEmailSync(fresh);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not remove transaction.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleImportPastedCsv() {
    if (!csvDraft.trim()) return;
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await importMoneyCsv(cookie, csvDraft.trim(), "Pasted CSV Statement");
      setOverview(res.overview);
      setCsvDraft("");
      setBanner(t("concierge.money.csvImported", { count: String(res.imported), skipped: String(res.skippedDuplicates) }));
      setTab("overview");
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "CSV import failed.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleConnectBank(provider: "plaid" | "saltedge") {
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await connectReadOnlyBank(cookie, provider);
      if (res.connectUrl) {
        await WebBrowser.openBrowserAsync(res.connectUrl);
      }
      setBanner(res.message);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Bank link unavailable.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDispatchReminders() {
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await dispatchBillReminders(cookie);
      setBanner(res.sent > 0
        ? t("concierge.money.remindersSent", { count: String(res.sent) })
        : t("concierge.money.remindersNone"));
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not send bill reminders.");
    } finally {
      setBusyAction(false);
    }
  }

  const tabs: Array<{ id: TabId; label: CopyKey }> = [
    { id: "overview", label: "concierge.money.tabOverview" },
    { id: "subs", label: "concierge.money.tabSubs" },
    { id: "guardrails", label: "concierge.money.tabGuardrails" },
    { id: "sources", label: "concierge.money.tabSources" },
  ];

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)} style={[StyleSheet.absoluteFill, styles.scrim]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("capabilities.close")} onPress={onClose} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View accessibilityViewIsModal style={[styles.panel, { top, bottom }, panelMotion]}>
        <GlassOrbs variant={1} />
        <BlurView pointerEvents="none" intensity={60} tint={tint} style={StyleSheet.absoluteFill} />
        <View pointerEvents="none" style={styles.edge} />

        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>{t("concierge.money.eyebrow")}</Text>
            <Text accessibilityRole="header" style={styles.title}>{t("concierge.money.title")}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t("capabilities.close")} onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={18} color={colors.ink} />
          </Pressable>
        </View>

        <View style={styles.tabRow}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setTab(item.id)}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>{t(item.label)}</Text>
              </Pressable>
            );
          })}
        </View>

        {banner ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{banner}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.purple} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
            {tab === "overview" && overview ? (
              <>
                <View style={styles.heroCard}>
                  <Text style={styles.heroLabel}>{t("concierge.money.monthTotal", { month: overview.selectedMonth })}</Text>
                  <Text style={styles.heroAmount}>{formatMoneyCents(overview.monthTotalCents, overview.currency)}</Text>
                  {overview.monthDeltaPct !== null ? (
                    <Text style={styles.heroDelta}>
                      {t("concierge.money.vsLastMonth", { delta: `${overview.monthDeltaPct > 0 ? "+" : ""}${overview.monthDeltaPct}` })}
                    </Text>
                  ) : null}
                </View>

                <Text style={styles.sectionTitle}>{t("concierge.money.byCategory")}</Text>
                {overview.categories.length === 0 ? (
                  <Text style={styles.emptyText}>{t("concierge.money.noTransactions")}</Text>
                ) : (
                  overview.categories.map((cat) => (
                    <View key={cat.category} style={styles.catRow}>
                      <View style={styles.catHead}>
                        <Text style={styles.catName}>{categoryLabel(cat.category)}</Text>
                        <Text style={styles.catVal}>
                          {formatMoneyCents(cat.totalCents, overview.currency)} ({cat.sharePct}%)
                        </Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View style={[styles.barFill, { width: `${Math.max(4, cat.sharePct)}%` }]} />
                      </View>
                    </View>
                  ))
                )}
              </>
            ) : null}

            {tab === "subs" && overview ? (
              <>
                <Text style={styles.sectionTitle}>{t("concierge.money.subscriptions")}</Text>
                {overview.subscriptions.length === 0 ? (
                  <Text style={styles.emptyText}>{t("concierge.money.noSubscriptions")}</Text>
                ) : (
                  overview.subscriptions.map((sub) => (
                    <View key={sub.normalizedMerchant} style={styles.listCard}>
                      <View style={styles.catHead}>
                        <Text style={styles.listTitle}>{sub.merchant}</Text>
                        <Text style={styles.catVal}>{formatMoneyCents(sub.averageAmountCents, sub.currency)}/{sub.cadence}</Text>
                      </View>
                      {sub.possiblyForgotten ? (
                        <View style={styles.warnRow}>
                          <Text style={styles.warnBadge}>{t("concierge.money.forgottenBadge")}</Text>
                          <Text style={styles.warnReason} numberOfLines={2}>{sub.forgottenReason}</Text>
                        </View>
                      ) : null}
                    </View>
                  ))
                )}

                <View style={styles.sectionHeadRow}>
                  <Text style={styles.sectionTitle}>{t("concierge.money.upcomingBills")}</Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busyAction}
                    onPress={() => { void handleDispatchReminders(); }}
                    style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                  >
                    <Ionicons name="notifications-outline" size={13} color={colors.purple} />
                    <Text style={styles.smallActionText}>{t("concierge.money.sendReminders")}</Text>
                  </Pressable>
                </View>

                {overview.upcomingBills.length === 0 ? (
                  <Text style={styles.emptyText}>{t("concierge.money.noUpcomingBills")}</Text>
                ) : (
                  overview.upcomingBills.map((bill) => (
                    <View key={bill.reminderKey} style={styles.listCard}>
                      <View style={styles.catHead}>
                        <Text style={styles.listTitle}>{bill.merchant}</Text>
                        <Text style={styles.catVal}>{formatMoneyCents(bill.amountCents, bill.currency)}</Text>
                      </View>
                      <Text style={styles.mutedLine}>
                        {bill.daysUntilDue === 0
                          ? t("concierge.money.dueToday")
                          : t("concierge.money.dueInDays", { days: String(bill.daysUntilDue) })}
                      </Text>
                    </View>
                  ))
                )}
              </>
            ) : null}

            {tab === "guardrails" && guardrails ? (
              <>
                <Text style={styles.sectionTitle}>{t("concierge.money.guardrailsTitle")}</Text>
                <View style={styles.listCard}>
                  <Text style={styles.mutedLine}>
                    {t("concierge.pay.monthSpend", {
                      spent: formatMoneyCents(guardrails.monthSpentCents, guardrails.currency),
                      limit: formatMoneyCents(guardrails.monthlyLimitCents, guardrails.currency),
                    })}
                  </Text>
                  <Text style={styles.inputLabel}>{t("concierge.money.monthlyLimit", { currency: guardrails.currency })}</Text>
                  <TextInput
                    value={monthlyInput}
                    onChangeText={setMonthlyInput}
                    keyboardType="numeric"
                    style={styles.input}
                    placeholderTextColor={colors.muted}
                  />
                  <Text style={styles.inputLabel}>{t("concierge.money.perTxLimit", { currency: guardrails.currency })}</Text>
                  <TextInput
                    value={perTxInput}
                    onChangeText={setPerTxInput}
                    keyboardType="numeric"
                    placeholder="—"
                    style={styles.input}
                    placeholderTextColor={colors.muted}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busyAction}
                    onPress={() => { void handleSaveGuardrails(); }}
                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.primaryBtnText}>{t("concierge.money.saveGuardrails")}</Text>
                  </Pressable>
                </View>

                <Text style={styles.sectionTitle}>{t("concierge.money.recentLedger")}</Text>
                {ledger.length === 0 ? (
                  <Text style={styles.emptyText}>{t("concierge.money.noLedger")}</Text>
                ) : (
                  ledger.map((item) => (
                    <View key={item.id} style={styles.listCard}>
                      <View style={styles.catHead}>
                        <Text style={styles.listTitle}>{item.merchant}</Text>
                        <Text style={styles.catVal}>{formatMoneyCents(item.amountCents, item.currency)}</Text>
                      </View>
                      <Text style={styles.mutedLine}>
                        {item.status}{item.receiptNumber ? ` · ${item.receiptNumber}` : ""}
                      </Text>
                    </View>
                  ))
                )}
              </>
            ) : null}

            {tab === "sources" ? (
              <>
                <Text style={styles.sectionTitle}>{t("concierge.money.importStatementTitle")}</Text>
                <View style={styles.listCard}>
                  <Text style={styles.mutedLine}>{t("concierge.money.importStatementHint")}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("concierge.money.pickStatement")}
                    disabled={busyAction}
                    onPress={() => { void handlePickCsv(); }}
                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                  >
                    <Ionicons name="document-text-outline" size={15} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                    <Text style={styles.primaryBtnText}>{t("concierge.money.pickStatement")}</Text>
                  </Pressable>
                  {importPreview && importPreview.rows.length > 0 ? (
                    <View style={{ gap: 6, marginTop: 6 }}>
                      <Text style={styles.listTitle}>
                        {t("concierge.money.previewTitle", { count: String(importPreview.count) })}
                      </Text>
                      {importPreview.rows.slice(0, 5).map((row, idx) => (
                        <View key={`${row.date}-${row.merchant}-${idx}`} style={styles.catHead}>
                          <Text style={[styles.mutedLine, { flex: 1 }]} numberOfLines={1}>
                            {row.date} · {row.merchant}
                          </Text>
                          <Text style={styles.catVal}>{formatMoneyCents(row.amountCents, row.currency)}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <TextInput
                    value={csvDraft}
                    onChangeText={setCsvDraft}
                    multiline
                    placeholder={"Date,Description,Amount\n2026-12-10,Carrefour,-42.50"}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.csvInput]}
                  />
                  {csvDraft.trim().length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busyAction}
                      onPress={() => { void handleImportPastedCsv(); }}
                      style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallActionText}>{t("concierge.money.importPasted")}</Text>
                    </Pressable>
                  ) : null}
                </View>

                
                <Text style={styles.sectionTitle}>{t("concierge.money.emailSyncTitle")}</Text>
                <View style={styles.listCard}>
                  <Text style={styles.mutedLine}>{t("concierge.money.emailSyncHint")}</Text>
                  {emailSync && emailSync.connectedProviders.length === 0 ? (
                    <Text style={styles.mutedLine}>{t("concierge.money.emailSyncNoMail")}</Text>
                  ) : (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={emailSync?.enabled ? t("concierge.money.emailSyncDisable") : t("concierge.money.emailSyncEnable")}
                        disabled={busyAction}
                        onPress={() => { void handleToggleEmailSync(); }}
                        style={({ pressed }) => [styles.primaryBtn, { flex: 1 }, pressed && styles.pressed]}
                      >
                        <Ionicons name="mail-outline" size={15} color={(colors.scheme === "dark" ? "#0B1020" : "#FFFFFF")} />
                        <Text style={styles.primaryBtnText}>
                          {emailSync?.enabled ? t("concierge.money.emailSyncDisable") : t("concierge.money.emailSyncEnable")}
                        </Text>
                      </Pressable>
                      {emailSync?.enabled ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t("concierge.money.emailSyncNow")}
                          disabled={busyAction}
                          onPress={() => { void handleRunEmailSync(); }}
                          style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.smallActionText}>
                            {busyAction ? t("concierge.money.emailSyncing") : t("concierge.money.emailSyncNow")}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  )}
                  {emailSync?.lastSyncedAt ? (
                    <Text style={styles.mutedLine}>
                      {t("concierge.money.emailSyncLastAt", { date: emailSync.lastSyncedAt.slice(0, 16).replace("T", " ") })}
                    </Text>
                  ) : null}
                  {emailSync && emailSync.syncedEmails.length > 0 ? (
                    <View style={{ gap: 6, marginTop: 4 }}>
                      <Text style={styles.listTitle}>{t("concierge.money.emailsUsedTitle")}</Text>
                      {emailSync.syncedEmails.slice(0, 6).map((em) => (
                        <View key={em.messageId} style={styles.catHead}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.mutedLine} numberOfLines={1}>{em.subject}</Text>
                            <Text style={styles.mutedLine} numberOfLines={1}>{em.from}</Text>
                          </View>
                          <Text style={styles.catVal}>{em.transactionCount}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {emailSync && emailSync.recentTransactions.length > 0 ? (
                    <View style={{ gap: 6, marginTop: 6 }}>
                      <Text style={styles.listTitle}>{t("concierge.money.recentTxTitle")}</Text>
                      {emailSync.recentTransactions.slice(0, 8).map((tx) => (
                        <View key={tx.id} style={styles.catHead}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.mutedLine} numberOfLines={1}>
                              {tx.occurredAt} · {tx.merchant} ({tx.source})
                            </Text>
                          </View>
                          <Text style={styles.catVal}>{formatMoneyCents(tx.amountCents, tx.currency)}</Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("concierge.money.removeTx")}
                            disabled={busyAction}
                            onPress={() => { void handleRemoveTransaction(tx.id); }}
                            style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.smallActionText}>{t("concierge.money.removeTx")}</Text>
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>

                <Text style={styles.sectionTitle}>{t("concierge.money.bankLinksTitle")}</Text>
                {providers.filter((p) => p.provider !== "csv").map((p) => (
                  <View key={p.provider} style={styles.listCard}>
                    <View style={styles.catHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.listTitle}>{p.name}</Text>
                        <Text style={styles.mutedLine}>{p.regions}</Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busyAction}
                        onPress={() => { void handleConnectBank(p.provider as "plaid" | "saltedge"); }}
                        style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.smallActionText}>
                          {p.configured ? t("concierge.money.connect") : t("concierge.money.needsServerKey")}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </>
            ) : null}
          </ScrollView>
        )}
      </Animated.View>
    </View>
  );
}

function makeStyles(c: Palette) {
  const dark = c.scheme === "dark";
  const surface = dark ? "rgba(18, 16, 28, 0.84)" : "rgba(255, 255, 255, 0.88)";
  const border = dark ? "rgba(255, 255, 255, 0.14)" : "rgba(39, 36, 51, 0.11)";
  const subSurface = dark ? "rgba(255, 255, 255, 0.06)" : "rgba(39, 36, 51, 0.045)";

  return StyleSheet.create({
    scrim: { backgroundColor: dark ? "rgba(0,0,0,0.56)" : "rgba(18,16,28,0.32)" },
    panel: {
      position: "absolute",
      left: 12,
      right: 12,
      borderRadius: 24,
      overflow: "hidden",
      backgroundColor: surface,
      padding: 16,
      gap: 12,
    },
    edge: {
      position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: border,
    },
    header: { flexDirection: "row", alignItems: "center", gap: 10 },
    headerCopy: { flex: 1, gap: 2 },
    eyebrow: { fontSize: 10, fontWeight: "700", letterSpacing: 1.1, color: c.purple },
    title: { fontSize: 20, fontWeight: "700", color: c.ink },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: subSurface,
    },
    tabRow: { flexDirection: "row", gap: 6 },
    tabPill: {
      flex: 1,
      paddingVertical: 8,
      paddingHorizontal: 6,
      borderRadius: 12,
      backgroundColor: subSurface,
      alignItems: "center",
    },
    tabPillActive: {
      backgroundColor: withAlpha(c.purple, 0.2),
      borderWidth: 1,
      borderColor: withAlpha(c.purple, 0.45),
    },
    tabText: { fontSize: 12, fontWeight: "600", color: c.muted },
    tabTextActive: { color: c.ink, fontWeight: "700" },
    banner: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: withAlpha(c.purple, 0.14),
      borderWidth: 1,
      borderColor: withAlpha(c.purple, 0.3),
    },
    bannerText: { fontSize: 12, color: c.ink, fontWeight: "600" },
    centerBox: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40 },
    scrollBody: { gap: 12, paddingBottom: 18 },
    heroCard: {
      borderRadius: 18,
      padding: 16,
      gap: 4,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
    },
    heroLabel: { fontSize: 12, color: c.muted },
    heroAmount: { fontSize: 28, fontWeight: "800", color: c.ink },
    heroDelta: { fontSize: 12, fontWeight: "600", color: c.purple },
    sectionTitle: { fontSize: 13, fontWeight: "700", color: c.ink, marginTop: 4 },
    sectionHeadRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4 },
    emptyText: { fontSize: 13, color: c.muted, lineHeight: 19 },
    catRow: { gap: 6 },
    catHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
    catName: { fontSize: 13, fontWeight: "600", color: c.ink },
    catVal: { fontSize: 13, fontWeight: "700", color: c.ink },
    barTrack: { height: 7, borderRadius: 4, backgroundColor: subSurface, overflow: "hidden" },
    barFill: { height: 7, borderRadius: 4, backgroundColor: c.purple },
    listCard: {
      borderRadius: 14,
      padding: 12,
      gap: 6,
      backgroundColor: subSurface,
      borderWidth: 1,
      borderColor: border,
    },
    listTitle: { fontSize: 14, fontWeight: "700", color: c.ink },
    mutedLine: { fontSize: 12, color: c.muted, lineHeight: 17 },
    warnRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 },
    warnBadge: {
      fontSize: 10,
      fontWeight: "700",
      color: c.amber,
      backgroundColor: withAlpha(c.amber, 0.16),
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      overflow: "hidden",
    },
    warnReason: { fontSize: 11, color: c.muted, flex: 1 },
    inputLabel: { fontSize: 12, fontWeight: "600", color: c.ink, marginTop: 4 },
    input: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: border,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      color: c.ink,
      backgroundColor: dark ? "rgba(0,0,0,0.22)" : "rgba(255,255,255,0.65)",
    },
    csvInput: { minHeight: 74, textAlignVertical: "top", fontSize: 12 },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: c.purple,
      paddingVertical: 11,
      paddingHorizontal: 14,
      borderRadius: 12,
      marginTop: 4,
    },
    primaryBtnText: { fontSize: 13, fontWeight: "700", color: dark ? "#0B1020" : "#FFFFFF" },
    smallActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: withAlpha(c.purple, 0.14),
      borderWidth: 1,
      borderColor: withAlpha(c.purple, 0.3),
    },
    smallActionText: { fontSize: 11, fontWeight: "700", color: c.purple },
    pressed: { opacity: 0.8 },
  });
}
