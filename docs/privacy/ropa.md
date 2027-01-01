# Record of Processing Activities (ROPA)

Controller: Richard Qumsieh, individual developer, Amman, Jordan. Contact: sophia.app.team@gmail.com.
Scope: Sophia Android app (com.sophia.messenger), web app and Node/Prisma backend.
Laws considered: EU GDPR Art. 30, Jordan Personal Data Protection Law No. 24 of 2023, Google Play User Data policy.
Last reviewed: 2027-01-01 (privacy audit branch cas158-privacy-audit, on top of PR #225).

General safeguards: TLS in transit; P2P chats end-to-end encrypted (Signal / MLS) with local SQLCipher; Sophia AI content, memories and OAuth tokens encrypted at rest with the server key; Argon2id passwords; TOTP 2FA; log redaction that drops provider error bodies.

Retention job (`backend/src/privacy-retention.ts`, every 6 hours): expired/revoked sessions, tokens, trusted browsers and email codes 7 days after expiry; account activity 12 months; closed content reports 12 months after filing; email send records 90 days; listen-together chat 30 days. Glows expire after 24 hours (existing job).

Account deletion (`deleteUserAccountCascade`): deletes the user and cascaded rows, B2/vault objects (chat media, profile images, glows, saved AI media, documents, videos, artifacts, journey photos, shared music, group photos once #226 merges), push devices, OAuth and bank connections, orphan tables, waitlist sign-ups by email. Messages and group MLS blobs sent by the deleted user stay as ciphertext for the other members, detached from the deleted device (senderDeviceId set to null).

Export (`GET /account/export`, v1.1): profile, consents, devices, push devices, conversation memberships, decrypted Sophia chats, memories and profile facts, routines, artifacts, connected apps, blocks, reports, bookmarks, tasks, reminders, daily briefs, account activity. P2P plaintext is only on the device and is exported locally.

| # | Feature | Data | Purpose | Lawful basis | Storage | Processors / recipients | Retention | Export | Deletion | Policy disclosure |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Account & profile | username, email, password hash, TOTP secret, DOB / 18+ attestation, consent versions, display name, avatar, bio, status | account, security, age gate | contract; legal obligation (18+) | Postgres, B2 (images) | SMTP provider, Google Sign-In | until account deletion | yes | yes | yes |
| 2 | P2P chats & groups (E2EE, MLS) | public keys, ciphertext envelopes, MLS blobs, delivery metadata, group title/description/photo (#226) | deliver messages | contract | Postgres (ciphertext), B2 (encrypted media), SQLCipher on device | Backblaze B2 | server ciphertext until delivered/conversation deleted; messages of deleted senders kept detached for other members | metadata only (plaintext exported on device) | yes, other members' copies of ciphertext kept | yes |
| 3 | Voice & video calls (1:1 and group) | signaling (participants, call type, timing) in Redis/memory; TURN relay credentials | connect calls | contract | Redis / memory, short-lived | own TURN server (coturn) if configured | call state expires; no recordings | no (transient) | n/a | yes (added) |
| 4 | Sophia AI chat, memory, brief | prompts, replies, summaries, memory notes, profile facts, chat briefs | AI companion features | consent (Cloud AI) | Postgres, encrypted at rest | xAI, optional fallbacks | until deleted or account deletion | yes, decrypted (v1.1) | yes | yes |
| 5 | Hands-free voice / STT / TTS | voice recordings (STT), reply text (TTS) | voice conversation | consent (Cloud AI; STT now enforces it) | not stored on server; temp file on phone deleted | ElevenLabs or OpenAI (STT), xAI/ElevenLabs (TTS) | transient | n/a | n/a | yes (added) |
| 6 | 3D studio | avatar config, studio state | render avatar | contract | Postgres | none for face data (no camera face analysis) | until deletion | profile fields partly | yes | yes (added) |
| 7 | Music Studio & YouTube | music prompts, generated tracks, search queries, play history, taste profile | music generation and playback | contract; consent for AI generation | Postgres, vault/B2 | xAI, ElevenLabs, YouTube Data API, embedded YouTube player (IP address) | until deletion | partial | yes, incl. shared music B2 objects | yes (added) |
| 8 | Living Studio generated apps | app description/prompt | generate mini apps | consent (Cloud AI) | Postgres (generated spec), app data on device | xAI | until deletion | partial | yes | yes (added) |
| 9 | Daily You, routines, Glows | lessons read, routine prompts and runs, Glow media, viewers, audience | engagement features | contract; consent for AI | Postgres, B2 | xAI | Glows 24h; rest until deletion | yes (routines, briefs) | yes | yes |
| 10 | Contacts picker, location/places | picked contact card shared in chat, shared location, nearby cell, journey locations | user-initiated sharing | consent | mostly E2EE in chat; NearbyPresence, JourneyStop | OpenStreetMap, Google Places | nearby presence expires; journey precise location expires | partial | yes | yes |
| 11 | Google/Outlook mail & calendar, work connectors | encrypted OAuth tokens, mirrored message metadata/snippets, calendar events | briefs, routines, assistant actions | consent | Postgres | Google, Microsoft, GitHub, Linear, Slack; xAI when user asks | until disconnect/deletion | connection metadata | yes | yes |
| 12 | Bank aggregation (Money) | bank connection tokens, transactions, CSV imports | Money overview | consent | Postgres | Plaid, Salt Edge | until disconnect/deletion | not itemised (follow-up) | yes | yes |
| 13 | Push notifications | Expo push token, platform, preferences | deliver notifications | contract | Postgres | Expo | until deletion; revoked tokens removed with account | platform only | yes | yes |
| 14 | Support tickets (#224) | ticket text, screenshots, device/app version | answer support requests | contract | Postgres | none (admin only); AI draft replies may use xAI if enabled by admin | decision needed | included once #224 merges | cascade with user | yes (added) |
| 15 | Crash telemetry (launch-gaps PR, not yet present) | crash reports | stability | legitimate interests | Postgres | none | decision needed | follow-up | follow-up | follow-up when merged |
| 16 | Billing (#223) | Play purchase tokens, order ids, subscription status, credit ledger | subscriptions and credits | contract; legal obligation (accounting) | Postgres | Google Play | decision needed for post-deletion retention of transaction records | partial | cascade with user | yes (added) |
| 17 | Reports & moderation | reporter, target, reason, details, optional AI excerpt | safety, CSAE compliance | legal obligation; legitimate interests | Postgres | authorities where legally required | closed reports 12 months | yes | reporter's reports deleted; target link cleared | yes |
| 18 | Logs & usage metering | request method/path, IP for rate limiting, usage counters | security, reliability, quotas | legitimate interests | server logs, Postgres UsageDaily | hosting provider | logs per host rotation; UsageDaily until deletion | usage not itemised | yes | yes |

## Gaps still open
- Money/bank transactions, usage counters and crash telemetry are not itemised in the export.
- Listen-together chat is plaintext on the server (deleted after 30 days). Consider E2EE or not storing it.
- Support ticket and crash telemetry retention need a decision from Richard.
