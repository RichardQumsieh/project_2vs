# Sign in with Google

Sophia's phone app can sign people in or create their account with **Continue with Google**. It is
free: no Firebase, no paid Google plan, and no Google Cloud billing account are needed.

Google sign-in stays **off** until the server has `GOOGLE_OAUTH_CLIENT_IDS`. While it is off,
`POST /auth/google` answers `503` and `GET /auth/providers` reports `google.enabled: false`, so the app
just doesn't show the button.

## How it works

1. The app opens Google's account picker (`@react-native-google-signin/google-signin`, free API) and gets
   a short-lived **ID token**.
2. The app sends the ID token to `POST /auth/google`. The server checks Google's signature (Google's
   public keys), the issuer, the expiry and that the token was made for one of **our** client IDs.
3. The server finds the person:
   - a Google account we've seen before → its Sophia account;
   - otherwise an existing Sophia account with the **same email** (only if Google says the email is
     verified) → the Google account is linked to it;
   - otherwise → a new Sophia account (username from the email, name from Google).
4. From there it's exactly like password sign-in: two-step verification (authenticator setup for new
   accounts, the 6-digit or recovery code for accounts that have it), the same rate limits and the same
   90-day session.
5. New Google accounts then choose a **messaging password** on the phone. It encrypts their chats on
   the device and never leaves it (Google sign-in does not give Sophia a password to derive keys from).
   Linked accounts enter their existing Sophia password to unlock their chats.

Google accounts can still set a normal password later with **Forgot password?**.

## Set up Google Cloud (free, about 10 minutes)

1. **Create a project.** Open <https://console.cloud.google.com/>, sign in with the company Google
   account, click the project picker at the top → **New project** → name it `Sophia` → **Create**.
   No billing account is needed.
2. **Consent screen.** Go to **APIs & Services → OAuth consent screen** (newer consoles call it
   **Google Auth Platform → Branding / Audience**) → **Get started**.
   - App name: `Sophia`. User support email: your email.
   - Audience: **External**.
   - Contact email: your email → agree → **Create**.
   - Scopes: you don't need to add any. Sophia only uses `openid`, `email` and `profile`, which
     don't require Google's app review.
   - While the app is in **Testing**, only the test users you add under **Audience → Test users** can sign
     in (up to 100). Add your own Gmail to try it.
   - When you're ready for everyone: **Audience → Publish app → Confirm**. With only the basic scopes
     this is instant. (If you upload a logo, Google may ask for a quick brand check first.)
3. **Web client ID** (the server and the app use this one to receive ID tokens).
   **APIs & Services → Credentials → Create credentials → OAuth client ID** →
   Application type **Web application** → Name `Sophia web` → **Create**.
   Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). You don't need its client secret
   for sign-in.
4. **Android client ID** (lets Google trust the Sophia APK).
   **Create credentials → OAuth client ID** → Application type **Android**:
   - Name: `Sophia Android`
   - Package name: `com.sophia.messenger`
   - SHA-1 certificate fingerprint:

     ```
     DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8
     ```

     This is the release signing key used by the local APK builds (`/workspace/localbuild.sh` uses
     the Expo-managed Android keystore). Fingerprints are public, not secrets. To re-check it from any
     APK: `apksigner verify --print-certs Sophia-build-NN.apk` and read the "SHA-1 digest" line. If you
     ever publish through Google Play with Play App Signing, add a **second** Android client with the
     SHA-1 Play shows under **Setup → App integrity**.
   - **Create**. Nothing to copy: Google matches the app by package name + SHA-1.

## Turn it on on the server

Add this line to the server's `.env` (repo root `/opt/sophia/.env` or `backend/.env`). Put the
**Web** client ID first. Add more IDs after commas if you create them (iOS later, for example):

```
GOOGLE_OAUTH_CLIENT_IDS=1234567890-abc.apps.googleusercontent.com
```

Then redeploy:

```
cd /opt/sophia && git pull && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml" && $C up -d --build --force-recreate backend
```

The container runs `prisma db push` on start, which creates the new `AuthIdentity` table.

Check it: `curl https://api.sophia-build.com/auth/providers` should show
`{"google":{"enabled":true,"webClientId":"…"}}`.

## What the app needs

Nothing to type into the app or the build. The app asks `/auth/providers` for the Web client ID, so you
can change it on the server without a new APK. The button needs an APK that includes the native Google
module (the first build after this change).

`GOOGLE_OAUTH_CLIENT_IDS` is separate from `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`,
which are for Sophia's Connected Apps (Gmail/Calendar access). You can reuse the same Web client for
both if you like.

## iOS (later)

When an iOS build is made: create an **iOS** OAuth client (bundle ID `com.sophia.messenger`), add its ID
to `GOOGLE_OAUTH_CLIENT_IDS`, and add the library's config plugin to `mobile/app.json` with
`{"iosUrlScheme": "com.googleusercontent.apps.<the iOS client's number part>"}`. Android doesn't need the
plugin (and the plugin without options expects Firebase, which Sophia doesn't use).

## Troubleshooting

| What you see | Why / fix |
| --- | --- |
| No Google button | `GOOGLE_OAUTH_CLIENT_IDS` is empty, the server wasn't redeployed, or the APK is older than this change. |
| "Google sign-in isn't set up for this app build yet" | Google returned DEVELOPER_ERROR: the Android client's package name or SHA-1 doesn't match the installed APK. |
| "That sign-in didn't go through" | The ID token was for a client ID not in `GOOGLE_OAUTH_CLIENT_IDS` (put the **Web** client ID there), or it expired. |
| "Your Google email isn't verified yet" | Google hasn't verified that address; Sophia won't create or link an account on an unverified email. |
| Only some people can sign in | The consent screen is still in **Testing**. Publish it (step 2). |
