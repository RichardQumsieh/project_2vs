# Google Play Console — Data Safety Form Answer Sheet

> Derived strictly from the Sophia codebase (`com.sophia.messenger`).
> Contact email: `sophia.app.team@gmail.com`
> Privacy Policy URL: `https://sophia.apps.grok.bot/privacy`
> Account Deletion URL: `https://sophia.apps.grok.bot/account-deletion`
> Child Safety Standards URL: `https://sophia.apps.grok.bot/child-safety`

---

## Section 1: Overview Questions

| Question | Answer | Why (Codebase Grounding) |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** | Account info, AI prompts, optional OAuth/media/push tokens are collected to provide the service. |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | All API calls use HTTPS/TLS (`https://sophia.apps.grok.bot`, `api.x.ai`, `exp.host`, etc.). |
| Which of the following methods of account creation does your app support? | **Username and password** + **OAuth (Google Sign-In)** | `POST /auth/register`, `POST /auth/login`, `POST /auth/google`. |
| Do you provide a way for users to request that their data is deleted? | **Yes** — both **in-app** (You -> Privacy & data -> Delete my account) and **on the web** (`https://sophia.apps.grok.bot/account-deletion`). | `DELETE /account` runs full server-side deletion cascade (DB rows, S3/B2 media, push tokens, OAuth tokens, routines). |
| Does your app commit to follow the Play Families Policy? | **No** (18+ adult app only) | Enforced by 18+ age gate at sign-up and `LegalReconsentModal`. |

---

## Section 2: Data Types Collected (Not Sold; Shared Only with Processors for App Functionality)

> **Important E2EE Note:** Person-to-person chat plaintext is end-to-end encrypted (Signal/MLS) and stored locally in SQLCipher on the device. The server only relays opaque ciphertext. On-device Android auto-translation (Google ML Kit) never leaves the phone.

| Category | Data Type | Collected? | Shared? | Required or Optional? | Purpose |
|---|---|---|---|---|---|
| **Personal info** | Name (Display name / username) | Yes | No | Required (username), Optional (display name) | App functionality, Account management |
| **Personal info** | Email address | Yes | No | Required | App functionality, Account management, Security (verification/2FA) |
| **Personal info** | User IDs | Yes | No | Required | App functionality, Account management |
| **Personal info** | Other info (Optional Date of Birth / 18+ attestation, bio, interests) | Yes | No | Optional (DOB; 18+ attestation required) | Compliance (18+ age gate), App functionality |
| **Messages** | Emails | Yes (only if user connects Gmail/Outlook OAuth) | Yes (to xAI only when user asks Sophia to read/brief/draft with Cloud AI consent) | Optional | App functionality |
| **Messages** | Other in-app messages (AI chats with Sophia/Oscar, routines; P2P messages are E2EE ciphertext) | Yes | Yes (AI prompts sent to xAI only when user invokes AI with Cloud AI consent) | Optional (AI features) / Required (E2EE relay) | App functionality |
| **Photos and videos** | Photos / Videos | Yes (encrypted chat media, profile avatar, AI-generated media) | Yes (Backblaze B2 / S3 storage; xAI only when user explicitly sends an image to AI) | Optional | App functionality |
| **Audio** | Voice or sound recordings | Yes (voice messages, calls, hands-free voice with Sophia) | Yes (xAI / ElevenLabs when using cloud voice/music) | Optional | App functionality |
| **Files and docs** | Files and docs | Yes (documents saved in My Files or uploaded to Sophia) | Yes (Backblaze B2 / S3; xAI when user asks Sophia to analyze a doc) | Optional | App functionality |
| **Calendar** | Calendar events | Yes (only if user grants device calendar or connects Google/Microsoft Calendar OAuth) | Yes (xAI only when user asks Sophia to plan/brief with Cloud AI consent) | Optional | App functionality |
| **Contacts** | Contacts | Yes (only when user explicitly picks a contact to share in chat) | No | Optional | App functionality |
| **Location** | Approximate / Precise location | Yes (only when user explicitly shares location in chat or uses nearby/places) | Yes (OpenStreetMap / Google Places when searching places) | Optional | App functionality |
| **Financial info** | Purchase history | Yes (Google Play subscription & credit top-up status) | No (processed by Google Play Billing) | Optional (paid plans) | App functionality, Account management |
| **Financial info** | Other financial info (optional Money Overview bank connections / CSVs) | Yes (only if user enables and connects Plaid/Salt Edge or uploads CSV) | Yes (Plaid / Salt Edge only if connected by user) | Optional | App functionality |
| **App activity** | App interactions / In-app search history | Yes (account security activity log, routine run history; P2P chat search is 100% on-device) | No | Required (security audit) | App functionality, Fraud prevention & security |
| **App activity** | User-generated content | Yes (Glows, AI prompts, content reports) | No | Optional | App functionality, Safety & moderation |
| **Device or other IDs** | Device or other IDs (Expo Push token, device ID) | Yes | Yes (Expo `exp.host` for push delivery) | Optional (push notifications) | App functionality |

---

## Section 3: Data Types NOT Collected

- **Web browsing history**: No
- **SMS or MMS**: No
- **Health and fitness**: No
- **Race / ethnicity, political/religious beliefs (as profile tracking), sexual orientation**: No (Note: "Daily You" includes general rotating faith/life lessons shared across all users; no personal religious profile data is collected).
- **Advertising ID / Ad tracking**: No (Sophia has no third-party ad SDKs and does not sell user data).

---

## Section 4: Play Console URLs to Paste

- **Privacy Policy URL**: `https://sophia.apps.grok.bot/privacy`
- **Account Deletion URL**: `https://sophia.apps.grok.bot/account-deletion`
- **Child Safety Standards (CSAE) URL**: `https://sophia.apps.grok.bot/child-safety`
- **Developer Contact Email**: `sophia.app.team@gmail.com`
