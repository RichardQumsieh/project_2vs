/**
 * Sophia's native tools (OpenAI-compatible function calling).
 *
 * Server tools run on the API (themes, memory, media generation).
 * Client tools run on the person's phone, because only the device can read and
 * encrypt end-to-end encrypted chats (open, read, draft, send, send media).
 * The model sees one list; the loop routes each call by `where`.
 */

import { z } from "zod";
import type { ChatTool } from "./sophia-model.js";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a #RRGGBB hex colour");
const chatRef = z.string().trim().min(1).max(80).describe("A chat or contact name, @username, or chat id from list_chats.");
const ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

export const TOOL_SPECS = {
  // ---- server tools -------------------------------------------------------
  apply_theme: {
    where: "server",
    description: "Generate a complete app theme from a description and apply it across the app right now (saved to the account). Use for any request to change the app's look, colours or vibe.",
    schema: z.object({
      prompt: z.string().trim().min(2).max(180).describe("What the theme should feel like, e.g. 'rainy night, deep blue glass with soft neon'."),
    }).strict(),
  },
  modify_theme: {
    where: "server",
    description: "Tweak the theme that is currently applied (e.g. 'darker', 'more neon', 'warmer', 'less purple') and apply the result.",
    schema: z.object({
      tweak: z.string().trim().min(2).max(120),
    }).strict(),
  },
  remember: {
    where: "server",
    description: "Save a durable fact about the person (name they like, preferences, interests, people in their life). Never store secrets, passwords or card numbers.",
    schema: z.object({
      kind: z.enum(["fact", "preference", "tone", "interest"]),
      text: z.string().trim().min(2).max(200),
    }).strict(),
  },
  forget_memory: {
    where: "server",
    description: "Forget a saved memory note that matches the given text or id when the person asks you to forget something.",
    schema: z.object({
      query: z.string().trim().min(2).max(160).describe("Words from the memory note to forget, or its id."),
    }).strict(),
  },
  analyze_document: {
    where: "server",
    description: "Read and summarize a PDF, contract, invoice, receipt, or form the person attached (returns summary, key dates, amounts, parties, obligations, risky clauses, and fillable PDF form fields). Use document_id if provided, or omit to inspect their latest attached document.",
    schema: z.object({
      document_id: z.string().uuid().optional(),
    }).strict(),
  },
  ask_document: {
    where: "server",
    description: "Answer a specific question grounded in the extracted text of an attached document (Arabic or English). Use document_id or omit for their latest document.",
    schema: z.object({
      document_id: z.string().uuid().optional(),
      question: z.string().trim().min(2).max(1000),
    }).strict(),
  },
  fill_pdf_form: {
    where: "server",
    description: "Fill AcroForm fields on an attached fillable PDF using pdf-lib. Returns the filled values for the person to review plus a download link for the filled PDF.",
    schema: z.object({
      document_id: z.string().uuid().optional(),
      fields: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).describe("Map of PDF field name to value."),
      flatten: z.boolean().optional(),
    }).strict(),
  },
  create_routine: {
    where: "server",
    description: "Create a recurring scheduled routine or price-drop watch in natural language (e.g. 'Every Sunday, plan my week', 'Remind me when that flight drops in price under $450'). Stored in their timezone and delivered as both a chat message and a push notification.",
    schema: z.object({
      text: z.string().trim().min(3).max(500).describe("Natural-language routine instruction and schedule."),
      title: z.string().trim().min(1).max(80).optional(),
      kind: z.enum(["schedule", "watch"]).optional(),
      time_zone: z.string().trim().max(64).optional(),
    }).strict(),
  },
  list_routines: {
    where: "server",
    description: "List the person's active and paused routines and watch alerts.",
    schema: z.object({}).strict(),
  },
  manage_routine: {
    where: "server",
    description: "Pause, resume, edit, or delete one of the person's routines by id.",
    schema: z.object({
      id: z.string().uuid(),
      action: z.enum(["pause", "resume", "delete", "edit"]),
      text: z.string().trim().min(3).max(500).optional(),
      title: z.string().trim().min(1).max(80).optional(),
    }).strict(),
  },
  generate_image: {
    where: "server",
    description: "Generate a brand-new AI image from a prompt when the person asks to make, create, draw, paint, design, render, or generate an image. Do NOT use this when they ask to see real photos or pictures of a person, movie, place, or thing — use find_media instead. Returns a media_id once the image is ready; the person sees a preview card in the studio.",
    schema: z.object({
      prompt: z.string().trim().min(3).max(900),
      aspect_ratio: z.enum(ASPECTS).optional(),
    }).strict(),
  },
  generate_video: {
    where: "server",
    description: "Generate a video from 2 seconds up to 60 minutes (3600s). Short clips (2–10s) render quickly; call wait_for_media for short clips. Longer videos (11–3600s, paid plans) render in the background as stitched scenes stored in the cloud vault and stream directly in chat — never claim a video is too big for chat. Optionally animate an image you generated earlier (from_media_id, short clips only).",
    schema: z.object({
      prompt: z.string().trim().min(3).max(900),
      duration_seconds: z.number().int().min(2).max(3600).optional().describe("Length in seconds (2–10s for quick clips, 11–3600s for background long videos). Default 6."),
      aspect_ratio: z.enum(ASPECTS).optional(),
      from_media_id: z.string().uuid().optional(),
    }).strict(),
  },
  check_media: {
    where: "server",
    description: "Look up the current status of a generated image or video without waiting.",
    schema: z.object({ media_id: z.string().uuid() }).strict(),
  },
  create_presentation: {
    where: "server",
    description: "Create a sophisticated, animated PowerPoint (.pptx) presentation (plus optional PDF and an animated in-app slide deck preview). Supports executive, keynote, pitch, academic, and lesson decks, native editable charts, tables, timelines, quotes, modest cover/section imagery, teacher-grade math & physics formulas with step-by-step working and function graphs, speaker notes, and Arabic RTL layouts.",
    schema: z.object({
      topic: z.string().trim().min(3).max(800).describe("What the presentation is about and what it should cover."),
      title: z.string().trim().max(140).optional(),
      slides_count: z.number().int().min(4).max(18).optional().describe("Default 8."),
      theme: z.enum(["obsidian_gold", "ivory_editorial", "midnight_cobalt", "emerald_scholar", "petra_sand", "arctic_minimal"]).optional(),
      language: z.enum(["en", "ar"]).optional().describe("Language of the slides ('ar' builds a full RTL Arabic deck)."),
      audience: z.string().trim().max(120).optional(),
      style: z.enum(["executive", "keynote", "academic", "pitch", "lesson"]).optional(),
      include_images: z.boolean().optional().describe("Default true (uses at most 1-2 modest images)."),
      include_math: z.boolean().optional().describe("True for math/physics formulas, derivations, and function graphs."),
      data_notes: z.string().trim().max(2000).optional().describe("Specific facts, numbers, or equations to weave in."),
    }).strict(),
  },
  create_document: {
    where: "server",
    description: "Create a sophisticated Word (.docx) document (plus optional PDF and an animated in-app living document). Supports reports, briefs, proposals, research papers, study guides, lesson plans, and teacher-grade math/physics worksheets with proper LaTeX formulas, function graphs, tables, charts, table of contents, and an Answer Key.",
    schema: z.object({
      topic: z.string().trim().min(3).max(800).describe("What the document should cover."),
      title: z.string().trim().max(140).optional(),
      doc_type: z.enum(["report", "brief", "proposal", "worksheet", "lesson_plan", "study_guide", "research_paper"]).optional(),
      theme: z.enum(["obsidian_gold", "ivory_editorial", "midnight_cobalt", "emerald_scholar", "petra_sand", "arctic_minimal"]).optional(),
      language: z.enum(["en", "ar"]).optional().describe("Language of the document ('ar' builds a full RTL Arabic document)."),
      include_toc: z.boolean().optional().describe("Include a Table of Contents (default true)."),
      include_images: z.boolean().optional().describe("Default true (at most 1 cover image)."),
      include_answer_key: z.boolean().optional().describe("Include worked solutions & Answer Key for worksheets/lessons."),
      data_notes: z.string().trim().max(2000).optional(),
    }).strict(),
  },

  search_x: {
    where: "server",
    description: "Live search of X (Twitter): the latest posts by specific people (handles) and/or about a topic, with links, post times and engagement. Use it whenever they ask what someone is saying/posting lately, for reactions, or for anything happening right now on X. Results appear as cards in the studio.",
    schema: z.object({
      query: z.string().trim().max(200).optional().describe("Topic or keywords. Optional when handles are given."),
      handles: z.array(z.string().trim().regex(/^@?[A-Za-z0-9_]{1,15}$/, "an X handle like @nvidia")).max(10).optional().describe("X handles, e.g. ['nvidia'] for posts from those accounts. Resolve well-known people to their real handle; if unsure, search by name in query instead."),
      from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD. Defaults to the last 14 days."),
      to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      max_results: z.number().int().min(1).max(8).optional(),
    }).strict().refine((value) => Boolean(value.query?.trim()) || Boolean(value.handles?.length), "give a query or at least one handle"),
  },
  search_web: {
    where: "server",
    description: "Live web or news search with citations (title, source, time, link). Use it for current events, prices, scores, weather, releases, facts that may have changed, or anything you are not sure about. Set news=true for headlines. Results appear as cards in the studio.",
    schema: z.object({
      query: z.string().trim().min(2).max(300),
      news: z.boolean().optional(),
      recency: z.enum(["day", "week", "month", "year", "any"]).optional(),
      max_results: z.number().int().min(1).max(8).optional(),
    }).strict(),
  },
  find_media: {
    where: "server",
    description: "Find real photos and videos from the web and display them directly in the chat as a visual collage card (6–9 photos + 2–3 videos). Call this whenever the person asks to see, show, or find photos, pictures, pics, images, or videos of a real person, actor, character, movie, place, car, outfit, or topic (e.g. 'photos of Robert Pattinson as James Bond', 'show me pictures of Petra', 'videos of Northern Lights') — they do not need to say 'search'. Do NOT use this to draw or generate new AI artwork (use generate_image for make/create/draw/generate).",
    schema: z.object({
      query: z.string().trim().min(2).max(200).describe("Clear visual search query, e.g. 'Robert Pattinson James Bond'."),
      max_images: z.number().int().min(1).max(9).optional().describe("Number of photos to include (default 9, max 9)."),
      max_videos: z.number().int().min(0).max(3).optional().describe("Number of videos to include (default 3, max 3)."),
    }).strict(),
  },
  fetch_url: {
    where: "server",
    description: "Read one public web page (article, blog post, docs) and get its title and main text, to summarise or answer from it. Use after search when a snippet isn't enough, or when they share a link.",
    schema: z.object({ url: z.string().trim().url().max(2000) }).strict(),
  },

  list_emails: {
    where: "server",
    description: "List recent emails from their connected Gmail or Outlook, newest first, optionally filtered with a search query (Gmail syntax like 'from:ada is:unread newer_than:2d'; for Outlook plain keywords). Returns ids for read_email.",
    schema: z.object({
      query: z.string().trim().max(200).optional(),
      unread_only: z.boolean().optional(),
      max_results: z.number().int().min(1).max(20).optional(),
      provider: z.enum(["google", "microsoft"]).optional(),
    }).strict(),
  },
  read_email: {
    where: "server",
    description: "Read one email (from list_emails) in full: sender, recipients, subject, date and text.",
    schema: z.object({ id: z.string().trim().min(3).max(450) }).strict(),
  },
  draft_email: {
    where: "server",
    description: "Save an email as a draft in their Gmail/Outlook without sending it. Use reply_to_id to draft a reply to an email from list_emails.",
    schema: z.object({
      to: z.array(z.string().trim().email()).min(1).max(20),
      cc: z.array(z.string().trim().email()).max(20).optional(),
      subject: z.string().trim().max(250),
      body: z.string().trim().min(1).max(20000),
      reply_to_id: z.string().trim().max(450).optional(),
      provider: z.enum(["google", "microsoft"]).optional(),
    }).strict(),
  },

  search_booking_options: {
    where: "server",
    description: "Search restaurants, flights, hotels or rides and present 2-4 option cards in the chat (price, time, rating, key terms). Never books anything on its own — the person approves an option with a tap.",
    schema: z.object({
      category: z.enum(["restaurant", "flight", "hotel", "ride"]),
      query: z.string().trim().min(1).max(160).describe("What they want to book, e.g. 'Italian dinner in Abdoun' or 'Amman to Dubai'."),
      location: z.string().trim().max(120).optional(),
      origin: z.string().trim().max(80).optional().describe("Departure city/IATA code or ride pickup."),
      destination: z.string().trim().max(120).optional().describe("Arrival city/IATA code, hotel city, or ride drop-off."),
      date: z.string().trim().max(32).optional().describe("YYYY-MM-DD date or check-in date."),
      return_date: z.string().trim().max(32).optional().describe("YYYY-MM-DD return or check-out date."),
      time: z.string().trim().max(16).optional().describe("Preferred time, e.g. '19:30'."),
      party_size: z.number().int().min(1).max(12).optional(),
      currency: z.string().trim().min(3).max(8).optional(),
    }).strict(),
  },
  propose_payment: {
    where: "server",
    description: "Prepare a guarded payment confirmation sheet for the person to review and tap Confirm. Checks their monthly limit and per-transaction cap. NEVER charges without their tap.",
    schema: z.object({
      merchant: z.string().trim().min(1).max(140),
      description: z.string().trim().min(1).max(280).describe("Exactly what is being paid for."),
      amount: z.number().positive().max(500_000).describe("Amount in major currency units, e.g. 24.50."),
      currency: z.string().trim().min(3).max(8).optional().describe("ISO currency code, e.g. USD or JOD."),
      category: z.enum(["dining", "groceries", "transport", "travel", "utilities", "subscriptions", "shopping", "health", "entertainment", "other"]).optional(),
      booking_id: z.string().trim().max(80).optional(),
    }).strict(),
  },
  money_overview: {
    where: "server",
    description: "Read-only overview of where the person's money went: spending by category and month, detected recurring subscriptions (flagging possibly forgotten ones), and upcoming bills.",
    schema: z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("Optional YYYY-MM month; defaults to current month."),
    }).strict(),
  },
  check_bill_reminders: {
    where: "server",
    description: "List upcoming recurring bills due soon and optionally send push reminder notifications for bills due within 3 days.",
    schema: z.object({
      send_notifications: z.boolean().optional().describe("Set true only when the person asks to be reminded or notified now."),
    }).strict(),
  },

  // ---- client tools (run on the phone) -----------------------------------
  list_chats: {
    where: "client",
    description: "List the person's chats on this device, optionally filtered by a name. Use it to resolve who 'Ada' is before opening or sending.",
    schema: z.object({ query: z.string().trim().max(80).optional() }).strict(),
  },
  open_chat: {
    where: "client",
    description: "Open a chat in a mini window floating over the studio (Sophia stays live). The person can drag, resize, minimise or close it.",
    schema: z.object({ chat: chatRef }).strict(),
  },
  close_chat: {
    where: "client",
    description: "Close the mini chat window.",
    schema: z.object({}).strict(),
  },
  read_chat: {
    where: "client",
    description: "Read decrypted messages of a chat on the device (supports date ranges via since/until and up to 150 messages for briefs). Only when the person asks you to read, brief, summarise or reply to that chat.",
    schema: z.object({
      chat: chatRef.optional(),
      limit: z.number().int().min(1).max(150).optional(),
      since: z.string().trim().min(1).max(40).optional(),
      until: z.string().trim().min(1).max(40).optional(),
    }).strict(),
  },
  draft_message: {
    where: "client",
    description: "Put a message into the chat's composer as a draft without sending it.",
    schema: z.object({ chat: chatRef.optional(), text: z.string().trim().min(1).max(4000) }).strict(),
  },
  send_message: {
    where: "client",
    description: "Send a text message in a chat through the end-to-end encrypted path. The phone shows a one-tap confirm unless the person allowed auto-send. The result says whether it was sent, cancelled, queued or failed.",
    schema: z.object({ chat: chatRef.optional(), text: z.string().trim().min(1).max(4000) }).strict(),
  },
  send_media: {
    where: "client",
    description: "Send a generated image or finished video (media_id) as an end-to-end encrypted attachment in a chat, with an optional caption. Same confirm rules as send_message.",
    schema: z.object({ media_id: z.string().uuid(), chat: chatRef.optional(), caption: z.string().trim().max(500).optional() }).strict(),
  },
  wait_for_media: {
    where: "client",
    description: "Wait (showing progress to the person) until a generated video or image is ready or has failed. Returns the final status.",
    schema: z.object({ media_id: z.string().uuid() }).strict(),
  },
  change_setting: {
    where: "client",
    description: "Change a studio setting: avatarAutomatic (Sophia moves on her own) or voiceMuted (her spoken voice).",
    schema: z.object({ key: z.enum(["avatarAutomatic", "voiceMuted"]), value: z.boolean() }).strict(),
  },
  start_call: {
    where: "client",
    description: "Start an audio or video call with a chat. The person confirms on the phone first.",
    schema: z.object({ chat: chatRef, mode: z.enum(["audio", "video"]).optional() }).strict(),
  },
  send_email: {
    where: "client",
    description: "Send an email from their connected Gmail/Outlook. The phone ALWAYS shows a confirm card (they can edit, send or cancel); report the real result. Use reply_to_id to reply to an email from list_emails.",
    schema: z.object({
      to: z.array(z.string().trim().email()).min(1).max(20),
      cc: z.array(z.string().trim().email()).max(20).optional(),
      subject: z.string().trim().max(250),
      body: z.string().trim().min(1).max(20000),
      reply_to_id: z.string().trim().max(450).optional(),
      provider: z.enum(["google", "microsoft"]).optional(),
    }).strict(),
  },
  list_events: {
    where: "client",
    description: "List calendar events between two times from every connected calendar (Google, Outlook) plus the phone's own calendar when allowed. Returns ids for update_event.",
    schema: z.object({ from: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00"), to: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00") }).strict(),
  },
  find_free_time: {
    where: "client",
    description: "Find free slots between two times across their calendars, optionally only within working hours, at least duration_minutes long.",
    schema: z.object({
      from: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00"),
      to: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00"),
      duration_minutes: z.number().int().min(5).max(600).optional(),
      day_start: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("Local HH:MM, default 09:00"),
      day_end: z.string().regex(/^\d{2}:\d{2}$/).optional().describe("Local HH:MM, default 18:00"),
    }).strict(),
  },
  create_event: {
    where: "client",
    description: "Create a calendar event. The phone ALWAYS shows a confirm card first. target: 'account' (connected Google/Outlook, default when connected) or 'device' (the phone's calendar). Attendees get invitations.",
    schema: z.object({
      title: z.string().trim().min(1).max(250),
      start: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00"),
      end: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00"),
      location: z.string().trim().max(250).optional(),
      description: z.string().trim().max(4000).optional(),
      attendees: z.array(z.string().trim().email()).max(30).optional(),
      all_day: z.boolean().optional(),
      target: z.enum(["account", "device"]).optional(),
      provider: z.enum(["google", "microsoft"]).optional(),
    }).strict(),
  },
  update_event: {
    where: "client",
    description: "Change an event from list_events (move, rename, relocate, add attendees). Only the fields given change. The phone ALWAYS shows a confirm card first.",
    schema: z.object({
      id: z.string().trim().min(3).max(450),
      title: z.string().trim().min(1).max(250).optional(),
      start: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00").optional(),
      end: z.string().trim().min(10).max(40).describe("ISO 8601 date-time, with their UTC offset, e.g. 2026-12-06T15:00:00+03:00").optional(),
      location: z.string().trim().max(250).optional(),
      description: z.string().trim().max(4000).optional(),
      attendees: z.array(z.string().trim().email()).max(30).optional(),
    }).strict(),
  },
  open_link: {
    where: "client",
    description: "Open a web link for the person in the in-app browser over the studio (e.g. a search result, article or post). They close it to come back.",
    schema: z.object({ url: z.string().trim().url().max(2000), title: z.string().trim().max(120).optional() }).strict(),
  },
  control_music: {
    where: "client",
    description: "Control Sophia's music studio on the phone: play, pause, mute, stop, change or turn off room ambience, create music from a prompt (including custom ensembles like 3 flutes and 2 violins), twist the current track (slower, softer, warmer, add/remove instruments), or save a music preference. Use whenever they ask to play, change, create, or remember music.",
    schema: z.object({
      action: z.enum(["play", "pause", "mute", "stop", "ambience", "create", "twist", "save_pref", "recall"]),
      prompt: z.string().trim().max(400).optional(),
      ambience: z.enum(["rain", "cafe", "fireplace", "wind", "off"]).optional(),
      twist: z.enum(["slower", "softer", "warmer", "add", "remove", "key", "mood"]).optional(),
      preference: z.string().trim().max(160).optional(),
    }).strict(),
  },
  open_app: {
    where: "client",
    description: "Open another app on the phone, prefilled where the app supports it: whatsapp (chat with phone + text), youtube (search or video), maps (directions or search), phone (dialer, confirmed first), sms (compose), email (compose), calendar, camera, settings, spotify (search), x (profile or search), instagram (profile), browser (url), playstore (an app's page). Falls back to the web or the Play Store when the app isn't installed. You can open and prefill; you cannot press buttons inside other apps, so they finish there (e.g. tap Send in WhatsApp).",
    schema: z.object({
      app: z.enum(["whatsapp", "youtube", "maps", "phone", "sms", "email", "calendar", "camera", "settings", "spotify", "x", "instagram", "browser", "playstore"]),
      action: z.enum(["open", "search", "chat", "directions", "call", "compose", "video", "profile", "url"]).optional(),
      query: z.string().trim().max(300).optional().describe("Search text, place, destination, song, handle or app id depending on the app."),
      phone: z.string().trim().regex(/^\+?[0-9 ()\-]{3,20}$/, "a phone number with country code, e.g. +962791234567").optional(),
      text: z.string().trim().max(1000).optional().describe("Prefilled message text (WhatsApp, SMS, email body)."),
      to: z.string().trim().max(200).optional().describe("Email address for email compose."),
      subject: z.string().trim().max(200).optional(),
      url: z.string().trim().url().max(2000).optional(),
      mode: z.enum(["driving", "walking", "transit", "bicycling"]).optional().describe("Travel mode for maps directions."),
    }).strict(),
  },
  compute_math: {
    where: "server",
    description: "Compute exact math, physics and statistics on the server (symbolic algebra and calculus, equation solving, numeric integration and roots, ODEs, descriptive statistics, hypothesis tests, regression, correlation, distributions, Bayes, unit conversion and dimensional checks). Use it to verify every non-trivial result. Variables may be single letters (x, v0) or Greek names (alpha ... omega, theta1, lambda). Expressions use ^ for powers.",
    schema: z.object({
      operation: z.enum([
        "simplify", "expand", "factor", "derivative", "integrate", "definite_integral", "limit", "solve", "solve_system",
        "series", "sum", "evaluate", "equivalent", "substitute", "latex",
        "numeric_integrate", "numeric_roots", "ode_solve",
        "describe", "t_test_one", "t_test_two", "t_test_paired", "chi_square_goodness", "chi_square_independence",
        "linear_regression", "multiple_regression", "correlation", "proportion_test",
        "distribution", "bayes_discrete", "bayes_conjugate",
        "convert_units", "check_dimensions",
      ]),
      expression: z.string().max(400).optional().describe("The expression or equation, e.g. x^2-4 or sin(omega*t)."),
      expressions: z.array(z.string().max(400)).max(6).optional().describe("Equations for solve_system, or dy/dt expressions for ode_solve."),
      other: z.string().max(400).optional().describe("Second expression for equivalent."),
      variable: z.string().max(20).optional().describe("Variable to work with (default x; t for ODEs)."),
      variables: z.array(z.string().max(20)).max(6).optional().describe("State variables for ode_solve."),
      order: z.number().int().min(1).max(12).optional(),
      lower: z.union([z.string().max(40), z.number()]).optional().describe("Lower bound; 'inf', '-inf', 'pi' allowed."),
      upper: z.union([z.string().max(40), z.number()]).optional().describe("Upper bound; 'inf', '-inf', 'pi' allowed."),
      point: z.union([z.string().max(40), z.number()]).optional(),
      direction: z.enum(["+", "-"]).optional(),
      substitutions: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional(),
      initial: z.array(z.number()).max(6).optional(),
      parameters: z.record(z.string(), z.number()).optional(),
      steps: z.number().int().min(10).max(20000).optional(),
      data: z.array(z.number()).max(5000).optional().describe("Sample values (x values for regression)."),
      data2: z.array(z.number()).max(5000).optional().describe("Second sample (y values for regression)."),
      expected: z.array(z.number()).max(5000).optional(),
      table: z.array(z.array(z.number()).max(100)).max(100).optional(),
      columns: z.array(z.array(z.number()).max(5000)).max(20).optional(),
      mu0: z.number().optional(),
      alpha: z.number().min(0.0001).max(0.5).optional(),
      welch: z.boolean().optional(),
      successes: z.number().int().min(0).optional(),
      n: z.number().int().min(1).optional(),
      p0: z.number().min(0).max(1).optional(),
      distribution: z.string().max(40).optional().describe("normal, t, chi_square, f, binomial, poisson, exponential, uniform."),
      kind: z.string().max(20).optional().describe("pdf, cdf, quantile, sf."),
      x: z.number().optional(),
      params: z.record(z.string(), z.number()).optional(),
      hypotheses: z.array(z.object({ name: z.string().max(80).optional(), prior: z.number().min(0), likelihood: z.number().min(0) })).max(50).optional(),
      model: z.string().max(40).optional().describe("beta_binomial, normal_known_variance, gamma_poisson."),
      value: z.number().optional(),
      from: z.string().max(60).optional(),
      to: z.string().max(60).optional(),
    }).passthrough(),
  },
  plot_figure: {
    where: "server",
    description: "Draw a publication-quality figure and save it so it appears in the chat. Kinds: function (curves y=f(x)), parametric, polar, implicit (F(x,y)=0), scatter, line, bar, histogram, box, surface3d, curve3d, vector_field, phase_portrait, free_body, circuit, optics. Expressions use x (and y for fields/surfaces, t for parametric). Returns the figure id and URL.",
    schema: z.object({
      kind: z.enum(["function", "parametric", "polar", "implicit", "scatter", "line", "bar", "histogram", "box", "surface3d", "curve3d", "vector_field", "phase_portrait", "free_body", "circuit", "optics"]),
      title: z.string().max(160).optional(),
      alt: z.string().max(300).optional().describe("Short description of the figure for accessibility."),
      caption: z.string().max(240).optional(),
      xLabel: z.string().max(60).optional(),
      yLabel: z.string().max(60).optional(),
      zLabel: z.string().max(60).optional(),
      expression: z.string().max(400).optional(),
      curves: z.array(z.object({
        expression: z.string().max(400).optional(),
        xExpression: z.string().max(400).optional(),
        yExpression: z.string().max(400).optional(),
        label: z.string().max(120).optional(),
        dashed: z.boolean().optional(),
      })).max(7).optional(),
      xRange: z.tuple([z.number(), z.number()]).optional(),
      yRange: z.tuple([z.number(), z.number()]).optional(),
      logX: z.boolean().optional(),
      logY: z.boolean().optional(),
      points: z.array(z.object({ x: z.number(), y: z.number(), label: z.string().max(60).optional() })).max(50).optional(),
      vlines: z.array(z.number()).max(20).optional(),
      hlines: z.array(z.number()).max(20).optional(),
      data: z.array(z.number()).max(5000).optional(),
      data2: z.array(z.number()).max(5000).optional(),
      series: z.array(z.object({ name: z.string().max(80).optional(), x: z.array(z.number()).max(5000).optional(), y: z.array(z.number()).max(5000).optional(), values: z.array(z.number()).max(5000).optional() })).max(7).optional(),
      labels: z.array(z.string().max(60)).max(100).optional(),
      bins: z.number().int().min(1).max(100).optional(),
      groups: z.array(z.object({ name: z.string().max(60).optional(), values: z.array(z.number()).max(5000) })).max(12).optional(),
      regression: z.boolean().optional(),
      azimuth: z.number().optional(),
      elevation: z.number().optional(),
      u: z.string().max(400).optional(),
      v: z.string().max(400).optional(),
      streamlines: z.boolean().optional(),
      body: z.enum(["block", "incline", "hanging"]).optional(),
      angleDeg: z.number().optional(),
      forces: z.array(z.object({ label: z.string().max(40), angleDeg: z.number(), magnitude: z.number().optional() })).max(10).optional(),
      circuit: z.object({
        layout: z.enum(["series", "parallel"]).optional(),
        source: z.string().max(40).optional(),
        components: z.array(z.object({ type: z.enum(["resistor", "capacitor", "inductor", "lamp", "switch", "ammeter", "voltmeter"]), label: z.string().max(40).optional() })).max(8).optional(),
      }).optional(),
      optics: z.object({
        element: z.enum(["convex_lens", "concave_lens", "concave_mirror", "convex_mirror"]).optional(),
        focalLength: z.number(),
        objectDistance: z.number(),
        objectHeight: z.number().optional(),
      }).optional(),
    }).strict(),
  },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;
export const TOOL_NAMES = Object.keys(TOOL_SPECS) as ToolName[];
export const CLIENT_TOOL_NAMES = TOOL_NAMES.filter((name) => TOOL_SPECS[name].where === "client");
export const SERVER_TOOL_NAMES = TOOL_NAMES.filter((name) => TOOL_SPECS[name].where === "server");

export function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(TOOL_SPECS, name);
}

export function isClientTool(name: string) {
  return isToolName(name) && TOOL_SPECS[name].where === "client";
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

/** The OpenAI-compatible `tools` array sent with every turn. */
export const MEDIA_TOOLS: readonly ToolName[] = ["generate_image", "generate_video", "check_media", "send_media", "wait_for_media"];
export const SEARCH_TOOLS: readonly ToolName[] = ["search_x", "search_web", "find_media"];

export function sophiaTools(options: { media?: boolean; search?: boolean; mediaSearch?: boolean } = {}): ChatTool[] {
  return TOOL_NAMES
    .filter((name) => options.media !== false || !MEDIA_TOOLS.includes(name))
    .filter((name) => {
      if (name === "find_media") return (options.mediaSearch ?? options.search) !== false;
      return options.search !== false || !SEARCH_TOOLS.includes(name);
    })
    .map((name) => ({
      type: "function" as const,
      function: { name, description: TOOL_SPECS[name].description, parameters: jsonSchema(TOOL_SPECS[name].schema) },
    }));
}

export type ParsedToolArgs =
  | { ok: true; name: ToolName; args: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Parse and validate one tool call's raw JSON arguments.
 * The error text is fed back to the model so it can fix the call.
 */
export function parseToolArguments(name: string, raw: string): ParsedToolArgs {
  if (!isToolName(name)) return { ok: false, error: `Unknown tool "${name}". Available tools: ${TOOL_NAMES.join(", ")}.` };
  let value: unknown;
  try {
    value = raw && raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return { ok: false, error: `The arguments for ${name} were not valid JSON. Send a JSON object.` };
  }
  const parsed = TOOL_SPECS[name].schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
    return { ok: false, error: `Invalid arguments for ${name}: ${issues}. Fix them and call the tool again.` };
  }
  return { ok: true, name, args: parsed.data as Record<string, unknown> };
}
