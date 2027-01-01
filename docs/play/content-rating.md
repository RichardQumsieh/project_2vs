# Google Play Console — Content Rating (IARC) Questionnaire Guide

> App: **Sophia** (`com.sophia.messenger`)
> Target audience: **18+ adults only** (enforced via in-app 18+ age gate at sign-up and re-consent).
> Contact email: `sophia.app.team@gmail.com`

---

## 1. App Category Selection

Choose **Communication / Social Networking** (or **Reference, News, or Educational / Utility, Productivity, Communication, or Other** -> **Communication** depending on the current Play Console IARC category tree; because Sophia includes P2P messaging and AI chat, select **Social Networking, Forums, Blogs, and UGC Sharing** or **Communication** so the UGC/messaging questions appear accurately).

---

## 2. Questionnaire Answers

| Topic | Answer | Explanation |
|---|---|---|
| **Violence** | **No** | App contains no violent gameplay, gore, or depiction of violence. |
| **Sexuality / Nudity** | **No** | App prohibits non-consensual or explicit sexual content; no adult/dating features. |
| **Profanity / Crude Humor** | **No** | Built-in UI and Daily You lessons contain no profanity. |
| **Controlled Substances (Drugs, Alcohol, Tobacco)** | **No** | No promotion or depiction of controlled substances. |
| **Gambling / Simulated Gambling** | **No** | No gambling, betting, or loot boxes. |
| **Horror / Fear** | **No** | Calm studio aesthetic. |
| **Users Interact / Exchange User-Generated Content (UGC)** | **Yes** | Users can send end-to-end encrypted P2P text, voice, and media messages, and post 24-hour Glows. In-app **Report user** and **Block user** are built into every 1:1 chat menu (`⋯`). |
| **Shares User Location** | **Yes** | Users may optionally share their location in a chat message (on-demand only; never tracked in background). |
| **Digital Purchases** | **Yes** | Paid subscription plans (Pro, Studio) and credit top-up packs via Google Play Billing. |
| **Unrestricted Web Access** | **No** | App opens external links in the system browser / Custom Tabs, not an unrestricted embedded browser with adult portals. |
| **AI-Generated Content** | **Yes** (declare in Play Console AI-Generated Content declaration) | Sophia and Oscar generate text, images, video, and music via xAI / ElevenLabs. Every AI message and generated image includes an in-app **Report** button (`POST /reports`), and crisis detection displays verified helplines. |

---

## 3. Target Audience & Store Listing Checklist

1. **Target age group**: Select **18 and over** ONLY. Do **not** check any under-18 age band (this avoids Families Policy requirements and matches our 18+ Terms & age gate).
2. **Appeal to children**: Answer **No** ("Not designed for children").
3. **App access (for Play reviewers)**: Provide a dedicated test account (email + password + TOTP secret or recovery codes) in Play Console -> App content -> App access so Google reviewers can test sign-in, AI reporting, P2P blocking/reporting, data export, and account deletion.
4. **Child Safety Standards declaration**: Link `https://sophia.apps.grok.bot/child-safety` and set Child Safety Point of Contact to `sophia.app.team@gmail.com`.
5. **AI-Generated Content policy**: Confirm in-app reporting is enabled on all AI messages and AI-generated images (implemented in `mobile/src/avatar-room.tsx` -> `POST /reports`).
