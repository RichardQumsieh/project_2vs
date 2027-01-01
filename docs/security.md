# Sophia Security Review & Hardening

Last updated: 2027-01-01

This document summarizes the security review of Sophia across the backend (`backend/`, Fastify + Prisma + PostgreSQL + Redis), the Next.js web app (`frontend/`), the Expo Android mobile app (`mobile/`), and the Docker deployment configuration.

---

## 1. Existing Security Architecture (Verified Intact)

- **End-to-End Encryption (E2EE):** Direct chats and group chats (MLS) encrypt message content client-side; message submissions reject plaintext fields, and server logs scrub request bodies, cookies, authorization headers, and query strings (`backend/src/log-redaction.ts`).
- **Mobile Key & Token Storage:** Session cookies and the SQLCipher database key are stored in `expo-secure-store` (Android Keystore-backed). `@react-native-async-storage/async-storage` is not installed. `EXPO_PUBLIC_*` contains only public API/web URLs (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SOPHIA_WEB_URL`).
- **Web CSP & CSRF:** The Next.js app (`frontend/proxy.ts`, `frontend/lib/security-policy.ts`) generates a per-request cryptographic nonce for `Content-Security-Policy` (`script-src 'self' 'nonce-...' 'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'none'`). The API enforces an explicit CORS allowlist (`backend/src/cors-allowlist.ts`) and rejects state-changing requests whose `Origin` header is not in the allowlist.
- **Sessions & Passwords:** Sessions are JWTs backed by database `AuthSession` rows checked on every request (immediate server-side revocation). Passwords use `argon2id`, TOTP MFA is supported, and admin endpoints (`/admin/*`) are gated by `SOPHIA_ADMIN_USER_IDS`.
- **Database Queries:** All four `$queryRaw` call sites use Prisma tagged template parameterization (no string interpolation or SQL injection).
- **Network Binding:** `docker-compose.yml` binds PostgreSQL (`127.0.0.1:55432:5432`) and Redis (`127.0.0.1:6379:6379`) to localhost only, not `0.0.0.0`.

---

## 2. Secret Scan (Full Git History & Current Tree)

The full git history and current working tree were scanned for committed `.env` files, keystores (`.keystore`, `.jks`, `.p12`), private keys (`.pem`, `.key`), `google-services.json`, service accounts, and API key/token patterns (OpenAI, xAI, Google, AWS, GitHub, Stripe, Slack, Twilio, SendGrid, Resend, ElevenLabs, Anthropic, hardcoded JWTs, database URLs with passwords, `EXPO_TOKEN`).

- **Live secrets found:** **None.** No real credentials, keystores, or `.env` files were committed to git history or HEAD.
- **Benign matches verified:**
  - `backend/tests/sophia-*.test.ts`: mock test keys used only in unit tests.
  - `docker-compose.yml`, `docker-compose.prod.yml`, `backend/.env*.example`, `backend/tests/*.test.ts`: local-only default PostgreSQL credentials (`messenger:messenger`) for development/testing. **Action required:** see Section 5 below to rotate the production PostgreSQL password on the server.
  - `mobile/src/map-libs.generated.ts`: minified MapLibre library identifier matching a regex substring (false positive).

---

## 3. Findings & Fixes

### Critical

| # | Area | Finding | Status |
|---|---|---|---|
| C1 | Dependencies (frontend, mobile) | Critical advisories in transitive `cross-spawn` (frontend & mobile) and `vite` (frontend dev server RCE) reported by `npm audit`. | **Fixed** via safe non-breaking `npm audit fix` lockfile upgrades. |

### High

| # | Area | Finding | Status |
|---|---|---|---|
| H1 | Backend (SSRF) | `POST /notifications/devices` only checked `url.protocol === "https:"` on Web Push `keys.endpoint`, allowing registration of internal/private/loopback/cloud-metadata URLs (`https://127.0.0.1`, `https://169.254.169.254`, `https://10.x.x.x`, `https://[::1]`) that the server POSTs to during push dispatch. | **Fixed** in `backend/src/routes/notifications.ts` using `safeRemoteUrl` + DNS `hostIsPublic` validation. |
| H2 | Mobile (Android backup & cleartext) | No Expo config plugin set `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, `android:dataExtractionRules`, or `android:networkSecurityConfig`. By default, Android Auto Backup / ADB backup can include local app files and databases. | **Fixed** by adding `mobile/plugins/with-android-security.js` (registered in `mobile/app.json`), generating `data_extraction_rules.xml`, `backup_rules.xml`, and `network_security_config.xml`. |
| H3 | Server / Docker | Production images (`backend/Dockerfile.prod`, `frontend/Dockerfile.prod`) ran Node processes as `root`, and `docker-compose.prod.yml` lacked `no-new-privileges:true` and container memory limits. | **Fixed** by switching both production Dockerfiles to non-root `USER node` and adding `no-new-privileges:true`, `restart: unless-stopped`, and memory limits in `docker-compose.prod.yml`. |
| H4 | Dependencies (backend, mobile, frontend) | High advisories in transitive `ws`, `js-yaml`, `node-forge`. | **Fixed** via safe `npm audit fix`. Remaining transitive high advisories (`pptxgenjs` -> `image-size`, `prisma` -> `effect`, `expo` -> `minimatch`, `expo-three` -> `node-fetch`, `react-native-svg` -> `domutils`) require semver-major upgrades (tracked below). |

### Medium

| # | Area | Finding | Status |
|---|---|---|---|
| M1 | Backend (Privacy / Uploads) | Inline Glow image uploads (`PUT /glows/:id/upload/inline`) stored raw JPEG/PNG/WebP bytes without stripping EXIF/GPS/XMP metadata. | **Fixed** by adding zero-dependency lossless metadata stripping (`backend/src/exif-strip.ts`) wired into `backend/src/routes/glows.ts`. |
| M2 | Backend (Auth & Brute Force) | `POST /auth/login` returned immediately when an email did not exist (timing side-channel for email enumeration) and only rate-limited per IP, allowing distributed-IP password brute-forcing against a single account. | **Fixed** in `backend/src/routes/auth.ts` with a constant-time dummy `argon2.verify` on unknown emails and a per-account failed-attempt limit (15 failures / 15 min, reset on valid sign-in). |
| M3 | Backend (Input Validation) | `avatarUrl`, `avatarModelUrl` (`backend/src/avatar.ts`, `backend/src/schemas.ts`), and `artworkUrl` (`backend/src/music-profile.ts`) used bare `.url()`, which accepts `javascript:`, `data:`, and `file:` schemes. | **Fixed** by restricting all of them to `http://` and `https://`. |
| M4 | Backend (AI / DoS Rate Limits) | Several expensive AI and mutation routes lacked per-route rate limits: `POST /sophia/videos`, `POST /sophia/documents/:id/ask`, `POST /sophia/documents/:id/fill`, `POST /themes/ai-design`, `POST /living/validate`, and `PATCH /me/avatar`. | **Fixed** by adding per-route rate limits to each endpoint. |
| M5 | Mobile (Deep Links / WebView) | `mobile/src/room-ui.tsx` and `mobile/src/travel-results-panel.tsx` passed URLs directly to `Linking.openURL` without scheme validation; `mobile/src/youtube-embed-player.tsx` used `originWhitelist={["*"]}` and `mixedContentMode="compatibility"`. | **Fixed** by adding `mobile/src/safe-url.ts` (enforcing `http:`/`https:` with no credentials) and hardening YouTube WebView props (`originWhitelist={["https://*", "http://*"]}`, `mixedContentMode="never"`, file access disabled). |
| M6 | Web & Backend (HSTS behind TLS Proxy) | `frontend/proxy.ts` only inspected `request.nextUrl.protocol` (which is `http:` behind a TLS-terminating reverse proxy), and `backend/src/index.ts` omitted HSTS when `TRUST_PROXY` was unset even with `COOKIE_SECURE=true`. | **Fixed** by honoring `x-forwarded-proto` in `frontend/proxy.ts` and emitting HSTS on the API when `COOKIE_SECURE=true`. |

### Low

| # | Area | Finding | Status |
|---|---|---|---|
| L1 | Frontend (DOM XSS Sink) | `frontend/lib/studio/sketch-scenes.ts` built an error paragraph via `document.body.innerHTML`. | **Fixed** using `document.createElement("p")` + `textContent`. |
| L2 | Frontend (Headers) | `X-DNS-Prefetch-Control: off` was missing from document security headers. | **Fixed** in `frontend/lib/security-policy.ts`. |

---

## 4. Items Requiring Product or Major-Upgrade Decisions (Not Changed Here)

1. **Registration email/username uniqueness message (`POST /auth/register`):** Returns `409 Email or username already in use`. Changing this to a generic message affects signup UX; left unchanged for Richard's decision.
2. **90-day session lifetime (`backend/src/session-lifetime.ts`):** Intentionally long so E2EE keys stay unlocked without frequent password prompts, while still checked against the DB on every request for instant revocation. Shortening it is a product/UX tradeoff.
3. **Screenshot blocking (`FLAG_SECURE`) on mobile:** Optional; blocking screenshots prevents users from sharing Sophia replies or bug reports. Left off unless Richard wants it on specific screens (e.g., recovery codes).
4. **Semver-major dependency upgrades:** Remaining `npm audit` advisories in `pptxgenjs` (4.x), `prisma` (8.x), `expo` (59.x), `expo-three`, and `react-native-svg` require major version upgrades and full app/DB regression testing.

---

## 5. Server & Account Checklist for Richard (Run on VPS & Accounts)

Use placeholders below — never paste real secrets into git or chat.

### A. Production Server (`/opt/sophia`)
1. **Rotate the PostgreSQL password** (replaces the local `messenger:messenger` default):
   - Generate a strong 32-byte random password: `openssl rand -base64 32`
   - Update the password inside PostgreSQL:
     ```bash
     docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml exec postgres \
       psql -U messenger -d messenger -c "ALTER USER messenger WITH PASSWORD '<NEW_STRONG_DB_PASSWORD>';"
     ```
   - Set `DATABASE_URL=postgresql://messenger:<NEW_STRONG_DB_PASSWORD>@postgres:5432/messenger` and `POSTGRES_PASSWORD=<NEW_STRONG_DB_PASSWORD>` in `/opt/sophia/.env` (ensure `chmod 600 /opt/sophia/.env`).
2. **Set `TRUST_PROXY`** in `/opt/sophia/.env` to your reverse proxy's IP or CIDR (for example `127.0.0.1` or `172.16.0.0/12` — never `true`) so rate limits and audit logs see real client IPs.
3. **Verify host firewall (`ufw`):**
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   sudo ufw status verbose
   ```
   Verify `ss -tulpn` shows PostgreSQL (`55432`) and Redis (`6379`) listening only on `127.0.0.1`.
4. **Harden SSH + install `fail2ban`:**
   - Ensure your SSH public key works before disabling passwords.
   - In `/etc/ssh/sshd_config`: set `PasswordAuthentication no`, `PermitRootLogin no`, `PubkeyAuthentication yes`, then `sudo systemctl reload ssh`.
   - Install and enable `fail2ban`: `sudo apt-get update && sudo apt-get install -y fail2ban && sudo systemctl enable --now fail2ban`.
5. **Automated encrypted off-server PostgreSQL backups:**
   - Schedule a daily cron job running `pg_dump -U messenger messenger | gzip` encrypted with `age` or `gpg` and uploaded to an off-server bucket (e.g., Backblaze B2 with a write-only backup key).
   - Test restoring a backup into a staging database at least once before launch.

### B. Account Security (2FA)
Enable 2-Step Verification (authenticator app or hardware key — avoid SMS where possible) on:
- **GitHub** (`RichardQumsieh`)
- **Google accounts** (`sophia.app.team@gmail.com` and `richardqumsieh@gmail.com`)
- **Google Play Console**
- **Expo / EAS** (`sophia-build`)
- **Domain registrar / DNS** (`sophia-build.com`) and **VPS / hosting provider**
- **AI & storage providers** (xAI, Backblaze B2, SMTP provider)
