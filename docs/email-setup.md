# Email setup

Sophia sends email for three things:

1. **Security mail**: email verification codes, password-reset codes, "your password was changed", "your email was changed". These always work as soon as SMTP is configured.
2. **Friendly emails** (all optional, **off by default**): a welcome after verifying, a gentle "we miss you" after 7 days idle (and once more at 21 days, then never again), a weekly digest only when something is waiting, and "a new version is available".
3. Nothing else. No message content is ever put in an email: chats are end-to-end encrypted and the server cannot read them. The digest shows counts only.

You do not need a paid email service. Pick **one** of the two free routes below.

## Environment variables

Put these in the repo-root `.env` (or `backend/.env`) on the server, then redeploy the backend. Leave them blank to keep email off.

| Variable | Meaning |
| --- | --- |
| `SMTP_HOST` | SMTP server. Empty = email is off. |
| `SMTP_PORT` | `465` (Gmail) or `587` (Brevo). |
| `SMTP_SECURE` | `true` for port 465 (TLS from the start), `false` for 587 (STARTTLS). |
| `SMTP_USER` | SMTP login. |
| `SMTP_PASS` | SMTP password or key. **Secret.** Never commit it. |
| `MAIL_FROM` | Sender shown to people, for example `Sophia <you@gmail.com>`. |
| `APP_PUBLIC_URL` | Public web address used in email links, for example `https://sophia.apps.grok.bot`. Falls back to `FRONTEND_ORIGIN`. |
| `API_PUBLIC_ORIGIN` | Public API address. **Required for friendly emails** because the one-click unsubscribe link points at it. |
| `SOPHIA_ENGAGEMENT_EMAILS` | Set to `on` to allow the friendly emails. Default off. Security mail does not need it. |
| `SOPHIA_EMAIL_DAILY_LIMIT` | Optional ceiling of friendly emails per rolling 24 hours (default 300, the Brevo free-plan daily limit). |
| `SOPHIA_ADMIN_USER_IDS` | Existing variable. Your user id (shown in You → Usage) unlocks the admin email tools below. |

A half-filled setup (a user without a password, or no `MAIL_FROM`) counts as **off**. When email is off the app keeps working: "Forgot password?" tells people to use a recovery code, and the settings screen says email isn't set up. One line is logged once at startup, nothing crashes.

## Option A: Gmail (free, no trial needed)

You do not need Google's free trial or Google Workspace. Any normal Gmail account can send through SMTP with an **app password**.

1. Sign in to the Gmail account you want to send from (a dedicated one such as `sophia.app.noreply@gmail.com` is better than your personal one).
2. Turn on **2-Step Verification**: Google Account → Security → 2-Step Verification.
3. Open <https://myaccount.google.com/apppasswords>, create an app password named "Sophia" and copy the 16 characters.
4. Set:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=sophia.app.noreply@gmail.com
SMTP_PASS=abcdefghijklmnop
MAIL_FROM=Sophia <sophia.app.noreply@gmail.com>
APP_PUBLIC_URL=https://sophia.apps.grok.bot
```

Limits and caveats: a personal Gmail account may send roughly 500 emails a day, and Gmail always rewrites the sender to the Gmail address. Messages come "from" Gmail, which is fine for codes but looks less polished than your own domain. If Google ever blocks the sign-in, create a new app password.

## Option B: Brevo free SMTP relay (300 emails/day)

Better if you own a domain, or want a branded sender and delivery stats.

1. Create a free account at <https://www.brevo.com>.
2. **Senders, Domains & dedicated IPs → Senders**: add and verify the address you will send from. With your own domain, also add the SPF and DKIM records Brevo shows (this improves inbox placement a lot).
3. **SMTP & API → SMTP**: copy the **SMTP login** (it looks like `something@smtp-brevo.com`) and create an **SMTP key**.
4. Set:

```
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<your Brevo SMTP login>
SMTP_PASS=<your Brevo SMTP key>
MAIL_FROM=Sophia <hello@yourdomain.com>
APP_PUBLIC_URL=https://sophia.apps.grok.bot
```

The free plan allows 300 emails a day. Brevo adds a small footer to free-plan mail.

## Turning it on

1. Add the variables and redeploy:

```
cd /opt/sophia && git pull && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml" && $C up -d --build --force-recreate backend
```

2. In the app open **You → Email & recovery**, enter your email, **Send code**, then type the 6-digit code. Your own email is now verified.
3. Check SMTP works: add your user id to `SOPHIA_ADMIN_USER_IDS` and call (while signed in as you, with your session cookie):
   - `GET /admin/email/preview?kind=welcome|miss_7|miss_21|digest|update` returns the subject, HTML and text. Nothing is sent.
   - `POST /admin/email/test` with `{"kind":"digest"}` sends a sample **only to your own verified address**. It needs SMTP but not `SOPHIA_ENGAGEMENT_EMAILS`, so you can test before going live.
4. When you are happy, set `SOPHIA_ENGAGEMENT_EMAILS=on` (and make sure `API_PUBLIC_ORIGIN` is set) and redeploy. Until then the only email that leaves the server is security mail that a person asked for.

## What each person controls (You → Email & recovery)

- **Email**: add or change it, and verify it with a 6-digit code (15 minutes, 5 tries, one use). Changing it needs a code sent to the new address and notifies the old one.
- **Emails from Sophia**: *Only account & security* (off), *Essential updates* (welcome and "new version"), or *Friendly nudges & digest* (everything). The default is everything, and it only applies once the address is verified. The one-click **Unsubscribe** link in every friendly email sets it to the first option.
- **Recovery codes**: 10 one-time codes shown once, stored hashed. They reset a password with no email at all.

## Rules the friendly emails follow

- Verified addresses only, and only when SMTP is configured **and** `SOPHIA_ENGAGEMENT_EMAILS=on`.
- Every email has a one-click unsubscribe link and `List-Unsubscribe` plus `List-Unsubscribe-Post` headers.
- At most **1 friendly email per person per 3 days** (the welcome email is exempt from waiting but counts toward the limit). Anything held back is sent later, and dropped after 14 days.
- Quiet hours 21:00 to 08:00 in the person's timezone (the app tells the server its timezone). With no known timezone, sends only between 10:00 and 16:00 UTC.
- "We miss you": after 7 days idle, then once more after 21 days idle, then never again. Nobody idle for more than 60 days is contacted. "Idle" means no authenticated app use (background notification housekeeping does not count).
- Weekly digest: only when there is something to report, never to accounts younger than 7 days or idle for more than 45 days.
- A scheduler in the backend runs every 5 minutes. Every send is claimed in the database with a unique key, so two backend instances or a restart can never send the same email twice.

### For other features

- **Update notices**: `import { sendUpdateAnnouncement } from "./engagement-runtime.js"` then `await sendUpdateAnnouncement("1.4.0", ["Promise receipts", "Sealed bids"], "https://…/download")`. It queues one email per eligible person and sends what the caps allow now; the rest follows on later ticks. `POST /admin/email/announce` (admin only) does the same with `{ version, notes[], url }`.
- **Digest numbers**: the server cannot see deals or promises that live inside encrypted messages. A feature that stores its own server-side counts can add them to the digest with `registerDigestSignal(async (userId, now) => [{ count, singular: "promise due", plural: "promises due" }])`. Built in: tasks due within 7 days, mail/calendar actions waiting for approval, and unseen notifications.

## Password reset

- **By email**: "Forgot password?" takes an email or username. If that account has a *verified* email, a 6-digit code (and on web a link) is sent. The screen says the same thing whether or not the account exists. The code is single use, hashed, expires in 15 minutes and locks after 5 wrong tries. At most one request per minute and three per hour per account, and five per 15 minutes per IP.
- **Second factor**: if the account has an authenticator (every finished account does) the reset also needs a current authenticator code or an unused recovery code.
- **Without email**: "Use a recovery code instead" takes username, one recovery code and an authenticator code (or two different recovery codes if the phone is lost). Five failures lock that account's recovery reset for 15 minutes.
- **After a reset**: every session, trusted browser and messaging device is revoked, and other devices are signed out. A "your password was changed" email goes to the verified address.
- Regenerating recovery codes needs the password plus a current authenticator code and invalidates the old set.

### What happens to encrypted data on a reset

The server never sees your password or private keys, so it cannot re-wrap them. A reset therefore works like this:

| Data | What happens |
| --- | --- |
| New messages | Fine. Signing in after the reset creates a new device identity and new keys; contacts' phones pick it up automatically. |
| This phone's old device vault (password-derived) | Replaced. The old device identity and ratchet state are not restored. |
| Older history in the account archive (password-wrapped) | The old password wrap no longer opens. Enter the **history recovery code** shown when the account was created (not the account recovery codes). The app then re-wraps the archive under the new password. |
| Older history if the history recovery code (and any Drive backup) is lost | **Not recoverable.** This is by design: nobody, including the server, can unlock it. The reset screens say so before the password is changed. |

The 10 *account* recovery codes (this feature) and the *history* recovery code are different things: the first proves who you are to the server, the second decrypts old messages on your device. Save both.

## Caveats

- Mobile "last active" is recorded when the signed-in app talks to the server (at most every 30 minutes), so someone who keeps the app open counts as active. Push/badge housekeeping does not.
- A person can be locked out of one reset attempt by someone who knows their username and burns the 5 tries; they can request a new code a minute later.
- Free providers cap daily volume (Gmail about 500, Brevo 300). Security mail is not counted by `SOPHIA_EMAIL_DAILY_LIMIT`, so keep some headroom.

## Troubleshooting: "We couldn't send the email"

Since this fix the backend accepts the common variable spellings (`SMTP_PASSWORD`, `MAIL_HOST`, `MAIL_USER`, `EMAIL_FROM`, `GMAIL_APP_PASSWORD`, ...). It also removes the spaces Google shows in app passwords, defaults to `smtp.gmail.com:465` with TLS, sends as the Gmail login address, and corrects a 465/587 TLS mismatch. Every failed send is logged with a `[smtp]` line: the SMTP code, the response code, a one-line fix, and the server reply with the password and addresses removed.

```
cd /opt/sophia && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml"
# 1. Which SMTP variables does the container actually see? (prints names only, never values)
$C exec backend sh -c 'env | grep -E "^(SMTP|MAIL|EMAIL|GMAIL)_" | cut -d= -f1'
# 2. Log in to the mail server and print the reason if it fails (add your address to also send a test mail)
$C exec backend node dist/scripts/smtp-check.js
$C exec backend node dist/scripts/smtp-check.js you@gmail.com
# 3. Read the real error from the last attempts
$C logs backend --since 30m | grep -i smtp
```

| smtp-check says | Fix |
| --- | --- |
| `NOT CONFIGURED` | The variables are not in the container. Put them in `/opt/sophia/.env` (or `backend/.env`), then run the `up -d --force-recreate backend` command. A plain `restart` does not reload env files. |
| `code=EAUTH response=535` | Gmail rejected the login. `SMTP_USER` must be the full Gmail address, and `SMTP_PASS` a 16-letter app password from https://myaccount.google.com/apppasswords with 2-Step Verification on. A normal Gmail password never works. |
| `ETIMEDOUT` / `ESOCKET` / `ECONNREFUSED` | Outbound SMTP is blocked. Google Cloud always blocks port 25 but allows 465 and 587. Check the VPC firewall egress rules. |
| `wrong version number` | TLS mismatch: use 465 with `SMTP_SECURE=true`, or 587 with `SMTP_SECURE=false`. |
| `response=421/454` | Gmail is rate limiting this account (about 500 mails a day). Wait and try again. |

Signed-in admins (`SOPHIA_ADMIN_USER_IDS`) can run the same check over HTTP with `POST /admin/email/smtp-check` and the body `{}`, or `{ "send": true }` to also mail their own address.
