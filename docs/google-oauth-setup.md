# Google sign-in, Google Calendar and Gmail: setup for all users

This guide explains why connecting Gmail says "Not set up on this server yet", why Google only
lets test users through, and the exact Google Cloud steps to make Google work for everyone.
It matches the code on branch `cas165-google-oauth`.

## 1. What the code does today

### Sign in with Google (phone app)
- The app uses the native Google account picker and sends Google's ID token to `POST /auth/google`.
- Server setting: `GOOGLE_OAUTH_CLIENT_IDS` (comma-separated client IDs, **Web** client first).
- Scopes: `email` and `profile` (plus `openid`). These are **non-sensitive**.
- Live check: `curl https://api.sophia-build.com/auth/providers` returns `"google":{"enabled":true,...}`,
  so sign-in **is** configured on the server.
- Google's rule: an app that asks only for name, email and profile is **not** limited to test users,
  even while the consent screen is in Testing, and its tokens do not expire after 7 days.
  So "Continue with Google" already works for everyone once the consent screen exists. If it fails,
  the usual cause is the Android client (package name or SHA-1), which shows
  "Google sign-in isn't set up for this app build yet".
- The website has no "Continue with Google" login. Google on the web is only used for the optional
  Google Drive backup (`NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID`, scope `drive.appdata`, non-sensitive).

### Connected apps (Gmail and Google Calendar), phone app → Settings → Connected apps
- Server settings: `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (a **Web** client with a secret).
  `GOOGLE_CALENDAR_CLIENT_ID/SECRET` and `GOOGLE_MAIL_CLIENT_ID/SECRET` belong to the older web
  Settings → Integrations pages. Before this branch they were **not** used by Connected apps.
- Redirect URI: `SOPHIA_OAUTH_REDIRECT_URL`, which Docker Compose sets by default to
  `https://api.sophia-build.com/sophia/connections/callback`. Without it, `\${API_PUBLIC_ORIGIN}/sophia/connections/callback`.
- "Not set up on this server yet" is shown when the provider's `configured` flag is false, i.e. when
  `GOOGLE_OAUTH_CLIENT_ID` or `GOOGLE_OAUTH_CLIENT_SECRET` is empty (or `SOPHIA_CONNECTED_APPS_ENABLED=false`,
  which shows "Connected apps are turned off on this server."). Tapping the button then shows
  "Google (Gmail and Calendar) needs GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in /opt/sophia/.env …".
  So the Gmail message means those two values are missing on the server.
- Before this branch, one Google button asked for all of:
  `openid`, `email`, `gmail.readonly`, `gmail.compose`, `calendar.events`.
- Tokens (refresh and access) are stored AES-256-GCM encrypted in `SophiaConnectedAccount`,
  with the key `TOTP_ENCRYPTION_KEY`. The OAuth `state` (with the PKCE verifier) is encrypted too.

## 2. How Google classifies the scopes

| Scope | Used for | Google class | What Google requires for public use |
| --- | --- | --- | --- |
| `openid`, `email`, `profile` | Sign in with Google, showing the connected address | Non-sensitive | Brand verification only (instant to a few days) |
| `drive.appdata` | Web Google Drive backup | Non-sensitive | Brand verification only |
| `calendar.events` | Read, create and change events on the user's calendars | Sensitive | Brand + sensitive-scope verification (demo video, privacy policy, homepage, domain ownership). No security assessment |
| `gmail.send` | Send mail only | Sensitive | Same as Calendar. **Not enough** for Sophia: it cannot read mail |
| `gmail.readonly` | List, search and read mail, snippets, bodies, attachments | **Restricted** | Verification **plus annual CASA security assessment** |
| `gmail.compose` | Create drafts and send | **Restricted** | Verification **plus annual CASA** |
| `gmail.metadata` | Headers and labels only, no search, no body | **Restricted** | Verification **plus annual CASA**, and too narrow for summaries |
| `gmail.modify` | Read, compose, send, label | **Restricted** | Verification **plus annual CASA** |

Sources: Google's "Choose Gmail API scopes" and "Choose Google Calendar API scopes" pages, and
Google's restricted-scope verification guide.

### Publishing states
- **Testing**: only accounts listed under Audience → Test users can grant access (max 100).
  They see a "testing" warning, and refresh tokens **expire after 7 days**, so connections break weekly.
  Exception: requests with only `openid`/`email`/`profile` (sign-in) are open to everyone.
- **In production, unverified**: anyone can start, but for sensitive or restricted scopes users see the
  "Google hasn't verified this app" warning and the app is capped at **100 new users in total**.
- **In production, verified**: everyone, no warning.

### CASA (restricted Gmail scopes)
- Needed because Sophia's server stores Gmail tokens and reads mail through the server.
- Since mid-2026 the App Defense Alliance names the levels **AL1** (formerly Tier 2) and **AL2** (formerly Tier 3).
  Google assigns the level. Gmail apps are normally AL1.
- AL1: the developer usually runs the scan (for example OWASP ZAP) and fills in a self-assessment
  questionnaire, and an authorized lab reviews the evidence and issues the Letter of Validation.
  The old free, fully self-verified tier (Tier 1 / AL0) is "not currently offered". Google's FAQ still
  mentions a "free tier 2" self-scan, but a lab must still review and sign it, and labs charge for that.
- Published lab prices (late 2026): AL1 about **$499–$1,000** per app at the low end
  (Secusy $499/$599/$999, TAC Security $675/$855), up to about $3,000 fully managed.
  AL2 about $3,000–$9,000 plus a certification fee.
- Repeats **every 12 months**. Typical time: 2–6 weeks of lab work; one reported case took about 8 weeks
  from Google's request to approval.

## 3. What changed in this branch

- **Gmail is off by default.** The Google button now asks only for `openid email calendar.events`,
  and the row is labelled "Google Calendar". Set `SOPHIA_GOOGLE_GMAIL_ENABLED=true` to turn Gmail back on.
- **Separate clients are supported.** Connected apps now also accepts
  `GOOGLE_CALENDAR_CLIENT_ID/SECRET` and `GOOGLE_MAIL_CLIENT_ID/SECRET`, falling back to
  `GOOGLE_OAUTH_CLIENT_ID/SECRET`.
- If Gmail is enabled and uses a **different client** from Calendar, Connected apps shows a separate
  **Gmail** row. Its grant is stored separately (`google_mail`), refreshed with the Gmail client, and can be
  disconnected without touching Calendar. Put that Gmail client in a **separate Google Cloud project**:
  Google reviews each project by every scope its clients request, so a project that never asks for Gmail
  scopes can be verified for Calendar without CASA.
- If Gmail is enabled on the **same** client, behaviour is as before: one "Google (Gmail and Calendar)"
  button asking for all scopes.
- Existing Google connections keep working as long as the client that issued them is still configured.
- Tokens stay encrypted exactly as before. No database change.

Trade-off: while Gmail is off, Sophia cannot read, draft or send Gmail, and the bank-alert email scan
cannot use Gmail. Outlook is unaffected.

## 4. Recommended plan

1. **Now (free, about 1 hour):** create the Google client, add the server settings, publish the consent
   screen. Sign-in and Google Calendar then work for everyone. Calendar needs sensitive-scope verification
   (free, usually a few days to a few weeks).
2. **Gmail later:** keep `SOPHIA_GOOGLE_GMAIL_ENABLED=false` until you decide to pay for CASA.
   When ready, create a second Cloud project for Gmail, set `GOOGLE_MAIL_CLIENT_ID/SECRET`, go through
   restricted-scope verification and CASA (about $500–$1,000 per year for AL1), then set
   `SOPHIA_GOOGLE_GMAIL_ENABLED=true`.
3. Narrower scopes do not avoid CASA: reading or summarising mail needs `gmail.readonly`, and drafts need
   `gmail.compose`; both are restricted. `gmail.send` alone (sensitive) would only allow sending.
   Calendar already uses the narrower `calendar.events` instead of full `calendar`.

## 5. Google Cloud Console steps (Calendar + sign-in project)

Use `sophia.app.team@gmail.com` and turn on 2-Step Verification for it.

### 5.1 Before you start: a public homepage on a domain you own
Google checks that the homepage and privacy policy are public and on a domain you verified.
- `https://sophia.apps.grok.bot/`, `/privacy` and `/terms` currently answer with a sign-in page
  ("An app made with Grok Build … Open this app"), and `grok.bot` is not your domain, so you cannot
  verify it in Search Console. Google's reviewer would also be stopped by that sign-in page.
- `sophia-build.com` is yours (DNS is on Google Cloud DNS), but the bare domain does not serve a website yet
  (`api.sophia-build.com` is the API).
- Fix: serve the Sophia homepage, `/privacy` and `/terms` publicly at `https://sophia-build.com/`
  (for example point the domain at the existing frontend and make sure no sign-in wall is in front),
  with the privacy policy linked from the homepage.
- Add to the privacy policy Google's Limited Use statement, for example:
  "Sophia's use and transfer to any other app of information received from Google APIs will adhere to the
  Google API Services User Data Policy, including the Limited Use requirements." Also describe what
  Calendar (and later Gmail) data is read, that tokens are encrypted, and that disconnecting deletes them.

### 5.2 Project
1. Open <https://console.cloud.google.com/> → project picker → **New project** → name `Sophia` → **Create**.
   If Google sign-in was already set up, reuse that project (the live Web client ID starts with `33225647972-`).

### 5.3 Branding (Google Auth Platform → Branding)
1. **App name:** `Sophia`.
2. **User support email:** `sophia.app.team@gmail.com`.
3. **App logo:** the Sophia icon, 120×120 PNG/JPG, under 1 MB. Uploading a logo triggers brand review.
4. **Application home page:** `https://sophia-build.com/`.
5. **Application privacy policy link:** `https://sophia-build.com/privacy`.
6. **Application terms of service link:** `https://sophia-build.com/terms`.
7. **Authorized domains:** `sophia-build.com`.
8. **Developer contact information:** your email.
9. **Save**, then **Verify branding** when offered.

### 5.4 Domain verification (Search Console)
1. Open <https://search.google.com/search-console> with the same Google account that is an Owner or Editor of the project.
2. **Add property** → **Domain** → `sophia-build.com` → copy the TXT record.
3. Add that TXT record in the DNS for `sophia-build.com` (Google Cloud DNS zone) → back in Search Console → **Verify**.

### 5.5 Audience
1. Google Auth Platform → **Audience** → User type **External**.
2. Leave it in Testing until the clients and server settings work; add your own Gmail under **Test users**.

### 5.6 APIs
1. **APIs & Services → Library** → enable **Google Calendar API**.
2. Enable **Gmail API** only in the Gmail project (step 6).

### 5.7 Clients (Google Auth Platform → Clients)
1. **Web client** (used by the server for Calendar, and by sign-in to receive ID tokens):
   **Create client** → Application type **Web application** → name `Sophia server`.
   **Authorized redirect URIs:**
   - `https://api.sophia-build.com/sophia/connections/callback`
   - optional, only if you use the old web Settings → Integrations pages:
     `https://api.sophia-build.com/integrations/calendar/google/callback`
   **Create**, then copy the **Client ID** and **Client secret**.
2. **Android client** (needed for "Continue with Google" in the APK):
   **Create client** → **Android** → name `Sophia Android` → package `com.sophia.messenger` →
   SHA-1 `DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8`.
   If Play App Signing is used later, add a second Android client with the SHA-1 from
   Play Console → Setup → App integrity.

### 5.8 Data Access (scopes)
Google Auth Platform → **Data Access** → **Add or remove scopes**:
- non-sensitive: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
- sensitive: `https://www.googleapis.com/auth/calendar.events`
- do **not** add any Gmail scope in this project.
Save.

### 5.9 Server settings
Add to `/opt/sophia/.env` (placeholders only):
```
GOOGLE_OAUTH_CLIENT_IDS=<web client id>.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_ID=<web client id>.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=<web client secret>
SOPHIA_GOOGLE_GMAIL_ENABLED=false
```
Then redeploy:
```
cd /opt/sophia && git pull && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml" && $C up -d --build --force-recreate backend
```
Check: Connected apps shows "Google Calendar" with a **Connect** button, and connecting opens Google's consent screen.

### 5.10 Publish and verify
1. Audience → **Publish app** → **Confirm**. The app is now "In production".
2. Branding → **Verify branding**.
3. Verification Center / Data Access → **Prepare for verification** → submit.
4. Answer Google's emails from the contact address. Sensitive-scope review usually takes days to a few weeks.

### 5.11 Demo video (unlisted YouTube link)
Record the phone screen, in English:
1. Open Sophia, show **Continue with Google** and the Google account picker (sign-in).
2. Go to Settings → Connected apps → **Connect** on Google Calendar.
3. Show the full Google consent screen, including the browser address bar with the `client_id` and the
   Calendar permission, then tap Allow.
4. Back in Sophia, ask Sophia "What's on my calendar tomorrow?" and show the events.
5. Ask Sophia to add an event, show the confirm tap, then show the event in Google Calendar.
6. Show disconnecting in Connected apps, and the privacy policy link.

## 6. Gmail later (separate project)
1. New project `Sophia Gmail`. Repeat Branding with the same name, links and domain.
2. Enable **Gmail API**.
3. Create a **Web application** client with the same redirect URI
   `https://api.sophia-build.com/sophia/connections/callback`.
4. Data Access: add `gmail.readonly` and `gmail.compose`.
5. Server:
   ```
   GOOGLE_MAIL_CLIENT_ID=<gmail project web client id>.apps.googleusercontent.com
   GOOGLE_MAIL_CLIENT_SECRET=<gmail project web client secret>
   ```
   Keep `SOPHIA_GOOGLE_GMAIL_ENABLED=false` until Google approves. Until then Gmail works only for test users.
6. Publish, submit restricted-scope verification, record a demo video showing the Gmail consent and
   Sophia listing, summarising, drafting and sending (with the confirm tap) email.
7. When Google asks, complete CASA with an authorized lab, then set `SOPHIA_GOOGLE_GMAIL_ENABLED=true`
   and recreate the backend. A **Gmail** row appears in Connected apps.
