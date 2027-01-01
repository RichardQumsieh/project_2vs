# Google Play Billing Setup Guide (Sophia)

This guide walks through every step needed in **Google Play Console**, **Google Cloud**, and the **Sophia backend** to enable Android subscriptions and one-time credit top-ups for `com.sophia.messenger`.

---

## 1. Prerequisites

1. A Google Play Developer account with a linked Merchant payments profile (USD bank transfer to Bank of Jordan is supported).
2. At least one Android App Bundle (`.aab`) uploaded to the **Internal testing** or **Closed testing** track with the `com.android.vending.BILLING` permission (automatically added by the `expo-iap` config plugin in `mobile/app.json`).

---

## 2. Create Subscriptions in Play Console

In Play Console, open **Sophia → Monetize with Play → Products → Subscriptions**.

### 2.1 Sophia Pro (`sophia_pro`)

1. Click **Create subscription**:
   - **Product ID:** `sophia_pro`
   - **Name:** `Sophia Pro`
2. Add Base Plan 1 — **Monthly**:
   - **Base plan ID:** `pro-monthly`
   - **Type:** Auto-renewing
   - **Billing period:** 1 month
   - **Grace period:** 3 days (recommended)
   - **Account hold:** 30 days (recommended)
   - **Prices:** Set default USD price to **$7.99** (Google Play automatically converts to local currencies including **JOD**; review and adjust if desired).
   - Click **Save** and **Activate**.
3. Add Free Trial Offer on `pro-monthly`:
   - Click **Add offer** → select base plan `pro-monthly`.
   - **Offer ID:** `pro-trial-7d`
   - **Eligibility:** New customer acquisition (never had this subscription)
   - **Phases:** Add a **Free trial** phase of **7 days**.
   - Click **Save** and **Activate**.
4. Add Base Plan 2 — **Yearly**:
   - **Base plan ID:** `pro-yearly`
   - **Type:** Auto-renewing
   - **Billing period:** 1 year
   - **Prices:** Set default USD price to **$79.99** (auto-converts to JOD and all supported regions).
   - Click **Save** and **Activate**.

### 2.2 Sophia Studio (`sophia_studio`)

1. Click **Create subscription**:
   - **Product ID:** `sophia_studio`
   - **Name:** `Sophia Studio`
2. Add Base Plan 1 — **Monthly**:
   - **Base plan ID:** `studio-monthly`
   - **Type:** Auto-renewing, **1 month**
   - **Default USD price:** **$19.99**
   - **Save** and **Activate**.
3. Add Base Plan 2 — **Yearly**:
   - **Base plan ID:** `studio-yearly`
   - **Type:** Auto-renewing, **1 year**
   - **Default USD price:** **$199.99**
   - **Save** and **Activate**.

---

## 3. Create One-Time Top-Up Products (Consumables)

In Play Console, open **Monetize with Play → Products → In-app products → Create product** for each pack:

| Product ID | Name | Credits Granted | Default USD Price | Expiry |
|---|---|---:|---:|---|
| `topup_small` | Starter Pack (250 Credits) | 250 | **$2.99** | 12 months |
| `topup_medium` | Creator Pack (620 Credits) | 620 | **$6.99** | 12 months |
| `topup_large` | Studio Pack (1,200 Credits) | 1,200 | **$12.99** | 12 months |

Activate all three products. The backend automatically acknowledges and consumes each top-up token after crediting the user so they can buy the same pack again anytime.

---

## 4. Create the Google Cloud Service Account & Grant Play API Access

1. Open **Google Cloud Console** (use or create a project for Sophia).
2. Enable the **Google Play Android Developer API** (`androidpublisher.googleapis.com`).
3. Go to **IAM & Admin → Service Accounts → Create Service Account**:
   - Name: `sophia-play-billing`
   - Create a JSON key (**Keys → Add Key → Create new key → JSON**) and download it securely. **Never commit this file to Git.**
4. In **Google Play Console → Users and permissions → Invite new users**:
   - Paste the service account email (e.g. `sophia-play-billing@your-project.iam.gserviceaccount.com`).
   - Under **App permissions**, add **Sophia (`com.sophia.messenger`)** and grant:
     - **View financial data, orders, and cancellation survey responses**
     - **Manage orders and subscriptions**
   - Click **Invite user** (takes effect immediately, though Google sometimes caches permissions for up to 24 hours).

---

## 5. Set Up Real-time Developer Notifications (RTDN via Pub/Sub)

RTDN keeps subscriptions, renewals, cancellations, grace periods, on-hold states, and refunds/clawbacks in sync automatically.

1. In **Google Cloud Console**, enable the **Cloud Pub/Sub API**.
2. Create a **Topic**:
   - Topic ID: `sophia-play-rtdn`
   - Copy the full topic name: `projects/<YOUR_GCP_PROJECT_ID>/topics/sophia-play-rtdn`.
3. Grant Google Play permission to publish to this topic:
   - Open the topic → **Permissions → Add Principal**:
   - Principal: `google-play-developer-notifications@system.gserviceaccount.com`
   - Role: **Pub/Sub Publisher**
4. Create a **Push Subscription** on `sophia-play-rtdn`:
   - Subscription ID: `sophia-play-rtdn-push`
   - Delivery type: **Push**
   - Endpoint URL: `https://api.sophia-build.com/billing/play/rtdn`
   - Check **Enable authentication**:
     - Select a service account (e.g. `play-rtdn-push@<YOUR_GCP_PROJECT_ID>.iam.gserviceaccount.com`) — grant it **Service Account Token Creator** if prompted.
     - Audience: `https://api.sophia-build.com/billing/play/rtdn`
   - Click **Create**.
5. In **Google Play Console → Sophia → Monetize with Play → Monetization setup**:
   - Paste the full Topic name (`projects/<YOUR_GCP_PROJECT_ID>/topics/sophia-play-rtdn`).
   - Click **Send test notification** and verify your backend logs a `200` with `{"ok":true,"action":"test_notification"}`.
   - Click **Save changes**.

---

## 6. Configure Backend Environment Variables

Add these to `backend/.env` on your production server (replace placeholders with real values; never commit them):

```env
GOOGLE_PLAY_PACKAGE_NAME=com.sophia.messenger
# Either a path to the JSON key file on the server OR the file base64-encoded:
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=/etc/sophia/play-service-account.json
PLAY_RTDN_AUDIENCE=https://api.sophia-build.com/billing/play/rtdn
PLAY_RTDN_SERVICE_ACCOUNT_EMAIL=play-rtdn-push@your-gcp-project.iam.gserviceaccount.com
```

Then apply the Prisma schema and restart the backend:

```bash
cd backend
npx prisma db push
npm run build
# restart your systemd / docker service
```

---

## 7. Add License Testers & Test with Play Test Cards

1. In **Google Play Console → Settings → License testing**:
   - Add your Gmail address and your closed-track testers' Gmail addresses.
   - Set **License response** to `RESPOND_NORMALLY`.
   - Click **Save changes**.
2. Install the Play-signed build from the **Internal** or **Closed testing** track on an Android phone signed into a license tester Google account.
3. Open **You → Plans & Credits** in Sophia:
   - Verify localized prices appear (e.g. JOD or USD).
   - Purchase **Pro Monthly** using **Test card, always approves**:
     - Verify the 7-day trial badge appears, the purchase completes, and your balance updates to **800 credits** with video unlocked.
     - Note: in Google Play license testing, subscriptions renew on an accelerated schedule (e.g., 1-month plans renew every 5 minutes, up to 6 times) so you can observe real RTDN renewals!
   - Purchase **Starter Pack (`topup_small`)** and verify **+250 credits** are added immediately.
   - Test **Test card, always declines** to confirm failed purchases grant nothing.
   - In Play Console **Order management**, refund a test order and confirm RTDN revokes the entitlement / claws back unused credits.
