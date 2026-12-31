/**
 * Offline routine execution engine with:
 * 1. Full read-only tools via sophia-agent-loop.ts (email/calendar reads, documents,
 *    Money Overview & email bank sync, Travelpayouts/Duffel flights, web search, reminders)
 *    with per-run tool-step limit (4) and model-cost guard (900 max output tokens).
 * 2. Event triggers ("event" kind): new email matching filter, upcoming/new calendar event,
 *    or new bank transaction over a threshold, with durable event-key deduplication.
 * 3. Strict 24h Approval Gate: side-effecting actions NEVER execute unattended; they create
 *    a SophiaRoutinePendingAction and notify the user with Approve / Decline.
 */

import { prisma } from "./db.js";
import { env } from "./env.js";
import { decryptMemoryText, encryptMemoryText } from "./sophia-memory.js";
import { runAgentLoop, type ModelStep } from "./sophia-agent-loop.js";
import { callSophiaCompletion, consoleLogger, type ChatMessage, type ChatTool, type SophiaLogger } from "./sophia-model.js";
import { sophiaTools, type ToolName } from "./sophia-tools.js";
import { isSophiaModelConfigured, type ModelClientConfig } from "./model-provider.js";
import { searchWeb, type SearchConfig } from "./sophia-search.js";
import { listEmails, listEvents, readEmail, sendEmail, createEvent, type ConnectorDeps } from "./sophia-connectors.js";
import { liveConnectorConfig } from "./routes/sophia-connections.js";
import { ConciergeBookingService } from "./concierge-booking.js";
import { ConciergeMoneyService } from "./concierge-money.js";
import { createConnectorMailReader, runMoneyEmailSync } from "./concierge-money-email.js";

export const ROUTINE_TOOL_MAX_STEPS = 4;
export const ROUTINE_MODEL_MAX_TOKENS = 900;
export const PENDING_ACTION_EXPIRY_HOURS = 24;

export type EventTriggerType = "email" | "calendar" | "bank_transaction";

export type EventConfig = {
  eventType: EventTriggerType;
  sender?: string | null;
  subject?: string | null;
  keywords?: string[];
  minutesBefore?: number | null;
  minAmount?: number | null;
  currency?: string | null;
};

export type SideEffectActionType =
  | "send_email"
  | "send_message"
  | "create_calendar_event"
  | "book"
  | "pay"
  | "delete";

export const SIDE_EFFECT_TOOLS: ReadonlySet<string> = new Set([
  "send_email",
  "send_message",
  "create_event",
  "update_event",
  "create_calendar_event",
  "propose_payment",
  "book_flight",
  "book",
  "pay",
  "forget_memory",
  "delete_item",
  "delete",
]);

export function isSideEffectTool(name: string): boolean {
  return SIDE_EFFECT_TOOLS.has(name);
}

function mapToolToActionType(toolName: string): SideEffectActionType {
  if (toolName === "send_email") return "send_email";
  if (toolName === "send_message") return "send_message";
  if (toolName === "create_event" || toolName === "update_event" || toolName === "create_calendar_event") return "create_calendar_event";
  if (toolName === "book_flight" || toolName === "book") return "book";
  if (toolName === "pay" || toolName === "propose_payment") return "pay";
  return "delete";
}

/**
 * Natural-language detector for event-triggered routines (English & Arabic).
 * Returns an EventConfig + human-readable scheduleText + modest polling cronExpr, or null.
 */
export function parseEventTrigger(raw: string): { eventConfig: EventConfig; scheduleText: string; cronExpr: string } | null {
  const text = raw.trim();
  const lower = text.toLowerCase();

  // 1. Bank transaction / large spend event trigger
  const isBankEvent =
    /(?:bank|card|spend|charge|transaction|purchase|debit).*(?:over|above|exceed|more than|>|alert)|(?:when|whenever|if).*(?:spend|charge|transaction|bank).*(?:over|above|>|\d)|نبهني.*(?:صرف|خصم|معاملة|شراء|حركة).*(?:أكثر من|فوق|\d)|عند.*(?:صرف|خصم|شراء).*(?:أكثر من|فوق|\d)/i.test(text);
  if (isBankEvent) {
    const amtMatch = text.match(/(?:over|above|exceeds?|more than|>|أكثر من|فوق)\s*(?:USD|EUR|GBP|JOD|JD|SAR|AED|\$|€|£)?\s*(\d+(?:\.\d{1,2})?)\s*(USD|EUR|GBP|JOD|JD|SAR|AED|دينار|د\.أ)?/i);
    const minAmount = amtMatch ? Number(amtMatch[1]) : 50;
    const curRaw = (amtMatch?.[2] || (text.match(/\b(JOD|USD|EUR|GBP|SAR|AED)\b/i)?.[1]) || (/دينار|د\.أ/.test(text) ? "JOD" : "")).toUpperCase();
    const currency = curRaw === "JD" || curRaw === "دينار" || curRaw === "د.أ" ? "JOD" : (curRaw || null);
    return {
      eventConfig: {
        eventType: "bank_transaction",
        minAmount: Number.isFinite(minAmount) && minAmount > 0 ? minAmount : 50,
        currency,
      },
      scheduleText: `When a bank transaction exceeds ${minAmount}${currency ? " " + currency : ""}`,
      cronExpr: "*/15 * * * *",
    };
  }

  // 2. Upcoming meeting / new calendar event trigger
  const beforeMatch = text.match(/(\d{1,3})\s*(?:min(?:ute)?s?|دقيق[ةه]|دقائق)\s*(?:before|prior to|قبل)\s*(?:my\s+)?(?:next\s+|any\s+|every\s+)?(?:meeting|event|call|appointment|اجتماع|موعد)/i)
    ?? text.match(/(?:قبل)\s*(?:أي\s+|كل\s+)?(?:اجتماع|موعد)[^\d]*(\d{1,3})\s*(?:دقيق[ةه]|دقائق)/i);
  const isNewCalEvent = /(?:when|whenever|if).*(?:new\s+)?(?:calendar\s+event|meeting\s+is\s+added|invite\s+arrives)|عندما\s+يضاف\s+(?:موعد|اجتماع)/i.test(text);
  if (beforeMatch || isNewCalEvent) {
    const mins = beforeMatch ? Math.max(5, Math.min(180, Number(beforeMatch[1]))) : 15;
    return {
      eventConfig: {
        eventType: "calendar",
        minutesBefore: mins,
      },
      scheduleText: beforeMatch ? `${mins} min before upcoming meetings` : "When a new calendar event arrives",
      cronExpr: "*/10 * * * *",
    };
  }

  // 3. Incoming email event trigger ("when my boss emails...", "when I get an email from...")
  const isEmailEvent =
    /(?:when|whenever|if)\s+(?:.*\s+)?(?:emails?\s+me|emails?\b|sends?\s+(?:me\s+)?an?\s+email|(?:i\s+)?(?:get|receive)\s+an?\s+email|an?\s+email\s+(?:from|about|arrives))|(?:عندما|إذا|اذا)\s+(?:يصلني|وصلني|يصل|وصل|يرسل).*?(?:بريد|إيميل|ايميل|رسالة بريد)/i.test(text);
  if (isEmailEvent) {
    let sender: string | null = null;
    let subject: string | null = null;
    const keywords: string[] = [];

    const fromMatch = text.match(/(?:from|من)\s+([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+|[A-Za-z\u0600-\u06FF][A-Za-z0-9\u0600-\u06FF .-]{1,40}?)(?:\s+(?:about|with|emails?|arrives|summarize|ping|notify|لخص|نبهني)|[,.;]|$)/i);
    const subjEmailsMatch = text.match(/(?:when|whenever|if)\s+(?:my\s+)?([A-Za-z\u0600-\u06FF][A-Za-z0-9\u0600-\u06FF ._-]{1,30})\s+emails?\b/i);
    if (fromMatch?.[1]) sender = fromMatch[1].trim();
    else if (subjEmailsMatch?.[1] && !/^(?:i|an?|the|someone|anyone)$/i.test(subjEmailsMatch[1].trim())) {
      sender = subjEmailsMatch[1].trim();
    }

    const aboutMatch = text.match(/(?:about|regarding|subject|عن|بخصوص)\s+([A-Za-z0-9\u0600-\u06FF _-]{2,40}?)(?:[,.;]|\s+(?:arrives|summarize|ping|notify|and|لخص|نبهني)|$)/i);
    if (aboutMatch?.[1]) {
      subject = aboutMatch[1].trim();
      keywords.push(subject);
    }

    const desc = sender ? `When ${sender} emails` : subject ? `When an email about "${subject}" arrives` : "When a matching email arrives";
    return {
      eventConfig: {
        eventType: "email",
        sender,
        subject,
        keywords,
      },
      scheduleText: desc,
      cronExpr: "*/15 * * * *",
    };
  }

  // Explicit lower-case fallback if caller mentions event trigger
  if (lower.startsWith("on email:") || lower.startsWith("on calendar:") || lower.startsWith("on bank:")) {
    const eventType: EventTriggerType = lower.startsWith("on email:") ? "email" : lower.startsWith("on calendar:") ? "calendar" : "bank_transaction";
    return {
      eventConfig: { eventType, keywords: [text.slice(text.indexOf(":") + 1).trim()].filter(Boolean) },
      scheduleText: `Event trigger (${eventType})`,
      cronExpr: "*/15 * * * *",
    };
  }

  return null;
}

export type TriggeredEvent = {
  eventKey: string;
  summary: string;
  data: Record<string, unknown>;
};

export type EventPollDeps = {
  db?: typeof prisma;
  connectorDeps?: ConnectorDeps;
  listEmailsFn?: (userId: string, query?: string) => Promise<Array<{ id: string; from: string; subject: string; date: string | null; snippet: string }>>;
  listEventsFn?: (userId: string, fromIso: string, toIso: string) => Promise<Array<{ id: string; title: string; start: string; end: string }>>;
  now?: Date;
  log?: SophiaLogger;
};

/**
 * Evaluates an event-triggered routine against connected mail, calendar, or recent bank transactions.
 * Dedupes against SophiaRoutineRun(routineId, eventKey) so the same event NEVER fires twice.
 */
export async function evaluateEventTrigger(
  routine: { id: string; userId: string; eventConfig: EventConfig },
  deps: EventPollDeps = {},
): Promise<TriggeredEvent | null> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const cfg = routine.eventConfig;
  const log = deps.log ?? consoleLogger;
  const connDeps = deps.connectorDeps ?? { db, key: env.TOTP_ENCRYPTION_KEY, config: liveConnectorConfig() };

  const alreadyFired = async (eventKey: string): Promise<boolean> => {
    const existing = await db.sophiaRoutineRun.findFirst({
      where: { routineId: routine.id, eventKey },
      select: { id: true },
    });
    return Boolean(existing);
  };

  if (cfg.eventType === "email") {
    const queryParts = [cfg.sender, cfg.subject, ...(cfg.keywords ?? [])].filter((s): s is string => Boolean(s && s.trim()));
    const query = queryParts.join(" ").trim() || undefined;
    let emails: Array<{ id: string; from: string; subject: string; date: string | null; snippet: string }> = [];
    try {
      emails = deps.listEmailsFn
        ? await deps.listEmailsFn(routine.userId, query)
        : await listEmails(connDeps, routine.userId, { query, max: 6 });
    } catch (err) {
      log.warn({ routineId: routine.id, eventType: "email", err: err instanceof Error ? err.message : String(err) }, "[sophia-routines] event email poll failed");
      return null;
    }
    for (const msg of emails) {
      const hay = `${msg.from} ${msg.subject} ${msg.snippet}`.toLowerCase();
      if (cfg.sender && !msg.from.toLowerCase().includes(cfg.sender.toLowerCase()) && !hay.includes(cfg.sender.toLowerCase())) {
        continue;
      }
      if (cfg.subject && !msg.subject.toLowerCase().includes(cfg.subject.toLowerCase()) && !hay.includes(cfg.subject.toLowerCase())) {
        continue;
      }
      if (cfg.keywords && cfg.keywords.length > 0 && !cfg.keywords.some((kw) => hay.includes(kw.toLowerCase()))) {
        continue;
      }
      const eventKey = `email:${msg.id}`;
      if (await alreadyFired(eventKey)) continue;
      return {
        eventKey,
        summary: `New email from ${msg.from}: "${msg.subject}" — ${msg.snippet}`,
        data: { id: msg.id, from: msg.from, subject: msg.subject, date: msg.date, snippet: msg.snippet },
      };
    }
    return null;
  }

  if (cfg.eventType === "calendar") {
    const mins = Math.max(5, Math.min(180, cfg.minutesBefore ?? 15));
    const fromIso = now.toISOString();
    const toIso = new Date(now.getTime() + (mins + 10) * 60_000).toISOString();
    let events: Array<{ id: string; title: string; start: string; end: string }> = [];
    try {
      events = deps.listEventsFn
        ? await deps.listEventsFn(routine.userId, fromIso, toIso)
        : (await listEvents(connDeps, routine.userId, fromIso, toIso)).events;
    } catch (err) {
      log.warn({ routineId: routine.id, eventType: "calendar", err: err instanceof Error ? err.message : String(err) }, "[sophia-routines] event calendar poll failed");
      return null;
    }
    for (const ev of events) {
      const startMs = Date.parse(ev.start);
      if (!Number.isFinite(startMs)) continue;
      const diffMins = (startMs - now.getTime()) / 60_000;
      if (diffMins < -2 || diffMins > mins + 5) continue;
      const eventKey = `cal:${ev.id}:${ev.start}`;
      if (await alreadyFired(eventKey)) continue;
      return {
        eventKey,
        summary: `Upcoming meeting "${ev.title}" starts at ${ev.start}`,
        data: { id: ev.id, title: ev.title, start: ev.start, end: ev.end },
      };
    }
    return null;
  }

  if (cfg.eventType === "bank_transaction") {
    const minCents = Math.round((cfg.minAmount ?? 50) * 100);
    const since = new Date(now.getTime() - 48 * 3600 * 1000);
    const txs = await db.financeTransaction.findMany({
      where: {
        userId: routine.userId,
        amountCents: { gte: minCents },
        createdAt: { gte: since },
        ...(cfg.currency ? { currency: cfg.currency.toUpperCase() } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    for (const tx of txs) {
      const eventKey = `tx:${tx.id}`;
      if (await alreadyFired(eventKey)) continue;
      const amt = (tx.amountCents / 100).toFixed(2);
      return {
        eventKey,
        summary: `Bank spend alert: ${tx.currency} ${amt} at ${tx.merchant} (${tx.occurredAt.toISOString().slice(0, 10)})`,
        data: { id: tx.id, merchant: tx.merchant, amountCents: tx.amountCents, currency: tx.currency, category: tx.category },
      };
    }
    return null;
  }

  return null;
}

const ROUTINE_TOOL_SET: ReadonlySet<string> = new Set([
  "list_emails",
  "read_email",
  "list_events",
  "find_free_time",
  "money_overview",
  "check_bill_reminders",
  "search_booking_options",
  "search_web",
  "list_routines",
  "send_email",
  "send_message",
  "create_event",
  "propose_payment",
  "forget_memory",
]);

const ROUTINE_AGENT_TOOLS: ChatTool[] = sophiaTools({ search: true })
  .filter((tool) => ROUTINE_TOOL_SET.has(tool.function.name))
  .map((tool) =>
    SIDE_EFFECT_TOOLS.has(tool.function.name)
      ? {
          ...tool,
          function: {
            ...tool.function,
            description: `SIDE EFFECT (requires user approval): ${tool.function.description} Queued as a 24h approval card, NEVER executed unattended.`,
          },
        }
      : tool,
  );

export type PendingActionCreated = {
  id: string;
  actionType: SideEffectActionType;
  title: string;
  summary: string;
  expiresAt: string;
};

export type RoutineAgentRunResult = {
  text: string;
  toolSteps: number;
  pendingActions: PendingActionCreated[];
};

export async function runRoutineWithTools(
  input: {
    routineId: string;
    userId: string;
    conversationId: string | null;
    title: string;
    prompt: string;
    memories: string[];
    eventContext?: string | null;
  },
  deps: {
    db?: typeof prisma;
    encryptionKey?: string;
    modelConfig?: () => (ModelClientConfig & { reasoningEffort?: string }) | null;
    searchConfig?: () => SearchConfig;
    connectorDeps?: ConnectorDeps;
    callModel?: (input: { messages: ChatMessage[]; tools: ChatTool[]; maxTokens: number }) => Promise<{ text: string; toolCalls: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }>;
    now?: Date;
    log?: SophiaLogger;
  } = {},
): Promise<RoutineAgentRunResult> {
  const db = deps.db ?? prisma;
  const key = deps.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;
  const now = deps.now ?? new Date();
  const cfg = deps.modelConfig?.() ?? null;
  const connDeps = deps.connectorDeps ?? { db: prisma, key, config: liveConnectorConfig() };
  const moneyService = new ConciergeMoneyService(db);
  const bookingService = new ConciergeBookingService(db);
  const pendingActions: PendingActionCreated[] = [];
  let toolSteps = 0;

  if (!deps.callModel && (!cfg || !isSophiaModelConfigured(cfg))) {
    throw new Error("AI model is not configured on the server; routine could not run.");
  }

  const systemContent = [
    "You are Sophia running an unattended background routine for the user.",
    "You may freely use read-only tools (emails, calendar, documents, money overview, bank email sync, flights, web search) up to a strict budget of 4 steps.",
    "NEVER claim a side-effecting action (sending email/message, booking, paying, deleting, creating calendar events) was already executed: those tools queue a 24h approval card for the user to Approve or Decline.",
    "Reply crisply in the language of the user's routine (English or Arabic) with no filler.",
    input.memories.length > 0 ? `Memories:\n${input.memories.map((m) => `- ${m}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  const userContent = input.eventContext
    ? `Triggered event:\n${input.eventContext}\n\nRoutine instruction:\n${input.prompt}`
    : input.prompt;

  const loopResult = await runAgentLoop(
    [
      { role: "system", content: systemContent },
      { role: "user", content: userContent },
    ],
    {
      tools: ROUTINE_AGENT_TOOLS,
      maxSteps: ROUTINE_TOOL_MAX_STEPS,
      complete: async (messages: ChatMessage[], tools: ChatTool[]): Promise<ModelStep> => {
        if (deps.callModel) {
          const r = await deps.callModel({ messages, tools, maxTokens: ROUTINE_MODEL_MAX_TOKENS });
          return { text: r.text, toolCalls: r.toolCalls, finishReason: "stop" };
        }
        const r = await callSophiaCompletion({
          config: cfg!,
          messages,
          tools,
          temperature: 0.4,
          maxTokens: ROUTINE_MODEL_MAX_TOKENS,
          timeoutMs: 45_000,
          log: deps.log ?? consoleLogger,
          purpose: "sophia-routine-agent",
        });
        return { text: r.text, toolCalls: r.toolCalls, finishReason: r.finishReason };
      },
      executeServerTool: async (name: ToolName, args: Record<string, unknown>) => {
        toolSteps += 1;

        // STRICT APPROVAL GATE: side-effecting tools NEVER execute unattended.
        if (isSideEffectTool(name)) {
          const actionType = mapToolToActionType(name);
          const expiresAt = new Date(now.getTime() + PENDING_ACTION_EXPIRY_HOURS * 3600 * 1000);
          const actionTitle = `${actionType.replace(/_/g, " ")} (${input.title})`.slice(0, 160);
          const summary = JSON.stringify(args).slice(0, 320);
          const created = await db.sophiaRoutinePendingAction.create({
            data: {
              routineId: input.routineId,
              userId: input.userId,
              conversationId: input.conversationId,
              actionType,
              title: actionTitle,
              summaryCiphertext: encryptMemoryText(summary, key),
              payloadCiphertext: encryptMemoryText(JSON.stringify({ tool: name, args }), key),
              status: "pending",
              expiresAt,
            },
          });
          pendingActions.push({
            id: created.id,
            actionType,
            title: actionTitle,
            summary,
            expiresAt: expiresAt.toISOString(),
          });
          return {
            ok: true,
            summary: `Queued ${actionType} for user approval (expires in 24h). Not executed yet.`,
            data: { pendingApproval: true, actionId: created.id, expiresAt: expiresAt.toISOString() },
          };
        }

        try {
          switch (name) {
            case "list_emails": {
              const list = await listEmails(connDeps, input.userId, {
                query: typeof args.query === "string" ? args.query : undefined,
                max: typeof args.max === "number" ? Math.min(10, args.max) : 5,
              });
              return { ok: true, summary: `Found ${list.length} email(s)`, data: { emails: list } };
            }
            case "read_email": {
              const mail = await readEmail(connDeps, input.userId, String(args.id ?? ""));
              return { ok: true, summary: `Read email "${mail.subject}"`, data: { mail } };
            }
            case "list_events":
            case "find_free_time": {
              const from = String(args.from ?? now.toISOString());
              const to = String(args.to ?? new Date(now.getTime() + 7 * 86_400_000).toISOString());
              const res = await listEvents(connDeps, input.userId, from, to);
              return { ok: true, summary: `Found ${res.events.length} event(s)`, data: { events: res.events } };
            }
            case "money_overview": {
              const emailConn = await db.bankConnection.findFirst({ where: { userId: input.userId, provider: "email", status: "connected" } });
              if (emailConn) {
                const reader = createConnectorMailReader(connDeps);
                await runMoneyEmailSync(input.userId, { db, mailReader: reader, getOverview: (uid) => moneyService.getOverview(uid) }).catch(() => undefined);
              }
              const overview = await moneyService.getOverview(input.userId, typeof args.month === "string" ? args.month : undefined, now);
              return { ok: true, summary: `Money overview (${overview.currency} ${(overview.monthTotalCents / 100).toFixed(2)})`, data: { overview } };
            }
            case "check_bill_reminders": {
              const overview = await moneyService.getOverview(input.userId, undefined, now);
              return { ok: true, summary: `${overview.upcomingBills.length} upcoming bill(s)`, data: { upcomingBills: overview.upcomingBills } };
            }
            case "search_booking_options": {
              const proposal = await bookingService.proposeOptions({
                userId: input.userId,
                search: {
                  category: (typeof args.category === "string" ? args.category : "flight") as "flight" | "restaurant" | "hotel" | "ride",
                  query: String(args.query ?? ""),
                  origin: typeof args.origin === "string" ? args.origin : undefined,
                  destination: typeof args.destination === "string" ? args.destination : undefined,
                  date: typeof args.date === "string" ? args.date : undefined,
                  returnDate: typeof args.returnDate === "string" ? args.returnDate : undefined,
                },
              });
              return { ok: true, summary: `Found ${proposal.options.length} option(s)`, data: { options: proposal.options } };
            }
            case "search_web": {
              const searchCfg = deps.searchConfig?.();
              if (!searchCfg) return { ok: false, summary: "Web search not configured", error: "Search unavailable" };
              const res = await searchWeb({ query: String(args.query ?? ""), max: 5 }, searchCfg);
              return { ok: true, summary: `Found ${res.items.length} web result(s)`, data: { items: res.items } };
            }
            case "list_routines": {
              const rows = await db.sophiaRoutine.findMany({ where: { userId: input.userId }, take: 10 });
              const docs = await db.sophiaDocument.findMany({ where: { userId: input.userId }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, fileName: true } });
              return { ok: true, summary: `${rows.length} routine(s), ${docs.length} document(s)`, data: { routines: rows.map((r) => ({ id: r.id, title: r.title, kind: r.kind })), documents: docs } };
            }
            default:
              return { ok: false, summary: `Tool ${name} not enabled in unattended routines`, error: "Unsupported tool" };
          }
        } catch (err) {
          return { ok: false, summary: `${name} failed`, error: err instanceof Error ? err.message : "Tool error" };
        }
      },
    },
  );

  // Also intercept any client-side side-effecting calls (e.g. send_email, send_message, create_event)
  // that runAgentLoop paused on, queuing each as a 24h pending approval action (never executed unattended).
  for (const call of loopResult.pending) {
    if (isSideEffectTool(call.name)) {
      toolSteps += 1;
      const actionType = mapToolToActionType(call.name);
      const expiresAt = new Date(now.getTime() + PENDING_ACTION_EXPIRY_HOURS * 3600 * 1000);
      const actionTitle = `${actionType.replace(/_/g, " ")} (${input.title})`.slice(0, 160);
      const summary = JSON.stringify(call.args).slice(0, 320);
      const created = await db.sophiaRoutinePendingAction.create({
        data: {
          routineId: input.routineId,
          userId: input.userId,
          conversationId: input.conversationId,
          actionType,
          title: actionTitle,
          summaryCiphertext: encryptMemoryText(summary, key),
          payloadCiphertext: encryptMemoryText(JSON.stringify({ tool: call.name, args: call.args }), key),
          status: "pending",
          expiresAt,
        },
      });
      pendingActions.push({
        id: created.id,
        actionType,
        title: actionTitle,
        summary,
        expiresAt: expiresAt.toISOString(),
      });
    }
  }

  if (loopResult.failure) {
    const reason = loopResult.failure instanceof Error
      ? loopResult.failure.message
      : "AI model call failed during routine execution.";
    throw new Error(reason);
  }

  const nonSideEffectPending = loopResult.pending.filter((c) => !isSideEffectTool(c.name));
  if (nonSideEffectPending.length > 0 && !loopResult.final?.reply?.trim() && pendingActions.length === 0) {
    throw new Error(`Routine requested phone-only tool(s) that cannot run unattended on the server: ${nonSideEffectPending.map((c) => c.name).join(", ")}.`);
  }

  const replyText =
    loopResult.final?.reply?.trim() ||
    (pendingActions.length > 0
      ? `Prepared ${pendingActions.map((a) => a.title).join(", ")} for your approval (expires in 24h).`
      : "");
  if (!replyText) {
    throw new Error("AI returned an empty response for this routine.");
  }
  return {
    text: replyText,
    toolSteps,
    pendingActions,
  };
}

export async function resolvePendingRoutineAction(
  input: { actionId: string; userId: string; decision: "approve" | "decline" },
  deps: {
    db?: typeof prisma;
    encryptionKey?: string;
    connectorDeps?: ConnectorDeps;
    executeApproved?: (actionType: string, payload: Record<string, unknown>) => Promise<string>;
    now?: Date;
  } = {},
): Promise<{ id: string; status: string; result: string | null }> {
  const db = deps.db ?? prisma;
  const key = deps.encryptionKey ?? env.TOTP_ENCRYPTION_KEY;
  const now = deps.now ?? new Date();

  const action = await db.sophiaRoutinePendingAction.findFirst({
    where: { id: input.actionId, userId: input.userId },
  });
  if (!action) throw new Error("Pending action not found.");
  if (action.status !== "pending") {
    throw new Error(`This action was already ${action.status}.`);
  }
  if (action.expiresAt.getTime() <= now.getTime()) {
    await db.sophiaRoutinePendingAction.update({
      where: { id: action.id },
      data: { status: "expired", resolvedAt: now },
    });
    throw new Error("This pending action expired after 24 hours and can no longer be executed.");
  }

  if (input.decision === "decline") {
    await db.sophiaRoutinePendingAction.update({
      where: { id: action.id },
      data: { status: "declined", resolvedAt: now, resultCiphertext: encryptMemoryText("Declined by user.", key) },
    });
    return { id: action.id, status: "declined", result: "Declined by user." };
  }

  // Approved by user: execute the queued side-effecting action.
  let payload: { tool?: string; args?: Record<string, unknown> } = {};
  try {
    payload = JSON.parse(decryptMemoryText(action.payloadCiphertext, key)) as { tool?: string; args?: Record<string, unknown> };
  } catch {
    payload = {};
  }
  const args = payload.args ?? {};
  const connDeps = deps.connectorDeps ?? { db: prisma, key, config: liveConnectorConfig() };

  try {
    let resultMsg = "Action approved and executed.";
    if (deps.executeApproved) {
      resultMsg = await deps.executeApproved(action.actionType, args);
    } else if (action.actionType === "send_email") {
      await sendEmail(connDeps, input.userId, {
        to: [String(args.to ?? "")],
        subject: String(args.subject ?? "(no subject)"),
        body: String(args.body ?? ""),
      });
      resultMsg = `Email sent to ${String(args.to ?? "")}.`;
    } else if (action.actionType === "create_calendar_event") {
      const created = await createEvent(connDeps, input.userId, {
        title: String(args.title ?? "Event"),
        start: String(args.start ?? ""),
        end: String(args.end ?? ""),
        attendees: Array.isArray(args.attendees) ? args.attendees.map(String) : undefined,
      });
      resultMsg = `Calendar event created: ${created.title}.`;
    } else {
      resultMsg = `Approved ${action.actionType}.`;
    }

    await db.sophiaRoutinePendingAction.update({
      where: { id: action.id },
      data: { status: "approved", resolvedAt: now, resultCiphertext: encryptMemoryText(resultMsg, key) },
    });
    return { id: action.id, status: "approved", result: resultMsg };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Action execution failed.";
    await db.sophiaRoutinePendingAction.update({
      where: { id: action.id },
      data: { status: "failed", resolvedAt: now, resultCiphertext: encryptMemoryText(errMsg, key) },
    });
    throw new Error(errMsg);
  }
}
