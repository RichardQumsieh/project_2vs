# Customer support

Sophia support is asynchronous: users send a ticket from the app and receive a reply within 72 hours. There is no live chat.

## Setup

1. After deploying the backend, run `npx prisma db push` in `backend/` (or through the backend container). This creates `SupportTicket` and `SupportMessage`.
2. Set `ADMIN_USER_IDS=<your Sophia user id>` in the server's backend environment. Use comma-separated user IDs for more than one admin. A signed-in user can see their user ID on the contact form in the app, under the information sent with the ticket. Restart the backend after changing it.
3. Open https://sophia.apps.grok.bot/admin/support while signed in as that admin.

Existing users listed in `SOPHIA_ADMIN_USER_IDS` also have access. If both lists are empty, nobody can open the admin inbox. The server enforces this on every admin request.

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_USER_IDS` | Yes, unless `SOPHIA_ADMIN_USER_IDS` is already set | Admin access, new-ticket pushes and digest recipients |
| `SUPPORT_DIGEST_EMAIL` | No | Additional recipient for the daily digest |
| Existing `SOPHIA_MODEL_API_KEY`, `SOPHIA_MODEL_BASE_URL`, `SOPHIA_MODEL_NAME` | For AI drafts | Existing cloud model |
| Existing `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | For the email digest | Existing mailer, see [email setup](email-setup.md) |

## How it works

- **App:** You → Help & support shows a searchable FAQ in English and Arabic. Each answer asks "Did this help?". Users can then send a ticket with a category, a message and an optional screenshot. The app attaches its version, the device, the language, and the user ID is taken from the signed-in session.
- **Tickets:** a new ticket is `open`. An admin reply sets it to `awaiting_user`. A user reply, including a reply to a resolved ticket, sets it back to `open`. The 72-hour clock starts with the latest user message.
- **Admin:** the inbox sorts tickets waiting for a reply by time left. Overdue tickets are red. "AI draft reply" only fills the editor; nothing reaches the user until the admin presses Send. If the model fails, the admin sees an error and no draft is generated.
- **Notifications:** admins get a push for new tickets and user replies. Users get a push when an admin replies. Lock-screen notifications contain no ticket text.
- **Data:** screenshots are stored privately in the database (JPEG, PNG or WebP, up to 3 MB). Only the ticket owner and admins can read them. Deleting a user deletes their tickets and messages through cascading relations.
- **Limits:** 5 new tickets per user per 24 hours, 10 unresolved tickets per user, 20 user messages per hour. Initial messages are 10–4000 characters.

## Public email and daily digest

The Help center shows **sophia.app.team@gmail.com** as a fallback contact. The main route is the in-app form. Suggested reply to people who email that address:

> Thanks for contacting Sophia support. Please open Sophia → You → Help & support → Contact us, so your app version and device details are included. If you can't sign in, reply to this email and tell us what happened. We reply within 72 hours.
>
> شكرًا لتواصلك مع دعم Sophia. يرجى فتح Sophia ← أنت ← المساعدة والدعم ← تواصل معنا، حتى تُرفق معلومات إصدار التطبيق وجهازك. إذا لم تتمكن من تسجيل الدخول، فردّ على هذا البريد وأخبرنا بما حدث. نرد خلال 72 ساعة.

When SMTP is already configured, the backend emails admins once per UTC day if there are open tickets. The digest contains ticket references, usernames, categories and time left, but not message text. Without SMTP, the digest stays off and pushes still work. Setting up SMTP is optional and uses the existing mailer; no new service is needed.

## Editing the FAQ

Edit `backend/src/support-faq.ts`, bump `FAQ_VERSION`, and copy the file to `mobile/src/support-faq.ts`:

```sh
cp backend/src/support-faq.ts mobile/src/support-faq.ts
```

A backend test fails if the two copies differ. The app uses its bundled copy, so changes reach phones with the next app build.

## Follow-ups after the legal PR (cas141-legal)

1. **Account deletion FAQ: update when the legal PR merges.** The FAQ entry `privacy-delete` describes the current app, where users request account deletion through a support ticket or by email. The legal branch adds in-app account deletion and data export. Once it merges, rewrite `privacy-delete` in English and Arabic in both FAQ copies to describe in-app deletion, add an entry explaining data export, and bump `FAQ_VERSION`.
2. **Data export and deletion:** add `SupportTicket` and `SupportMessage` to the legal branch's data export. Account deletion removes these rows by cascade; confirm that the legal branch's deletion covers them. Mention support tickets and screenshots in the privacy policy and the Play Data safety form.
3. **Reports:** the legal branch stores AI-content and person-to-person reports in `ContentReport`. Support tickets already have a `type` field (`support`, `ai_report`, `user_report`) and a `sourceReportId` field, and the admin inbox can filter by type. To show reports in the inbox, create a `SupportTicket` with type `ai_report` or `user_report`, category `safety`, and `sourceReportId` set to the report ID, and keep the two statuses in sync. The user contact form always creates `support` tickets and cannot set other types. Also update the `safety-report` FAQ entry to describe the new report buttons.
