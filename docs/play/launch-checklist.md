# Sophia Google Play launch checklist: January 1–25, 2027

Target: public launch on **Monday, January 25, 2027**. All dates are Amman time.
**R** = Richard does it himself in Play Console or with testers. **E** = engineering.

## The closed testing rule

Personal developer accounts created after November 13, 2023 must run a closed test with **at least 12 testers who have been opted in continuously for at least 14 days**. A tester who opts out stops counting, and the days restart if they opt back in. Internal testing doesn't count toward this requirement. Production access review usually takes seven days or less.

Source: [App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en), checked January 1, 2027.

Timing risk: if 12 testers opt in on January 4, the 14 days end on January 18. Review can then take up to about seven days, so January 25 is achievable only if identity verification and Google's review are quick. Start today, recruit 15–20 testers, and don't promise a fixed public date to users until production access is granted.

## Week 1: Friday, January 1 – Sunday, January 3

### Account
- [ ] **R — Jan 1:** Turn on 2-step verification for the Google account that will own the app. Go to [Play Console sign-up](https://play.google.com/console/signup), accept the Developer Distribution Agreement, and pay the **US$25 one-time** registration fee with a Visa, Mastercard or other accepted card (not prepaid).
- [ ] **R — Jan 1:** Choose **Personal account**. Enter a developer name (for example "Sophia") and your legal name and address exactly as on your ID.
- [ ] **R — Jan 1:** Complete identity verification: upload a government ID if asked, and verify your email and phone. Google may also ask to verify the payment card.
- [ ] **R — Jan 1–2:** Install the **Google Play Console** app on your Android phone and complete the required device verification.
- [ ] **R:** Watch email for verification results. Personal accounts display some developer information publicly on Google Play; use sophia.app.team@gmail.com as the public support contact.

Guide: [Get started with Play Console](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en).

### Payments profile
- [ ] **R — by Jan 3:** Ask Bank of Jordan for the exact account holder name, IBAN, SWIFT/BIC and branch details for receiving **USD** international transfers, and ask about incoming transfer fees. Use a USD account if the bank offers one. Don't send bank details through chat or commit them anywhere.
- [ ] **R:** In Play Console → **Settings → Payments profile**, create a payments profile for yourself, located in **Jordan**. Use your legal name and physical address. Add the public business details and set the customer support email to sophia.app.team@gmail.com.
- [ ] **R:** Add the Bank of Jordan account as the payout method. Enter the details exactly as the bank gave them and complete Google's bank verification. If the form doesn't offer the currency you expect, stop and ask Bank of Jordan or Google before choosing another currency.
- [ ] **R:** Complete any tax information Google requests.
- [ ] **R:** Confirm the current service fee shown for your account; Google Play takes its service fee from each sale before paying out.

Guide: [Create a payments profile](https://support.google.com/googleplay/android-developer/answer/7161426?hl=en).

### Testers
- [ ] **R — Jan 1:** Create a Google Group named, for example, "Sophia Testers", at [Google Groups](https://groups.google.com). Either add testers yourself or allow people to join and review requests.
- [ ] **R — Jan 1–2:** Send the invitation in [tester-recruitment.md](tester-recruitment.md) and collect at least 15 adult testers (18+) with Android 13 or later.

### App and signing
- [ ] **R — as soon as the account is verified:** Click **Create app**. App name: "Sophia: AI Assistant & Chat". Default language: English (United States). Choose **App** and **Free**. Accept the declarations.
- [ ] **R + E — before releasing any build:** Set up Play App Signing. Export the existing key with Google's PEPK tool so Play updates install over the sideloaded APK, create a new upload key, and register its certificate. Follow [signing.md](signing.md).
- [ ] **E:** After Richard approves, merge this release preparation together with the legal and Google Play billing work, and deploy the backend changes.
- [ ] **E:** Confirm the release bundle contains no broad photo or video permissions. Picking uses the Android system photo picker; test picking and saving a photo and a video on a phone.
- [ ] **E:** Build the release .aab with scripts/build-play-aab.sh and the new upload key. Don't upload a test bundle signed with the old key.

## Week 1–2: declarations, internal testing and start of closed testing (January 2–4)

### App content declarations
Fill these in under **Play Console → App content** (**R** submits; **E** prepares the answers).

| Section | Answer for Sophia |
| --- | --- |
| Privacy policy | Public URL of the published privacy policy: <PRIVACY_POLICY_URL>. Open it while signed out to check it. |
| App access | Some functionality is restricted. Provide a dedicated review account in Play Console only, never in this repository. Make sure the reviewer can get past two-step verification and unlock messaging. Add instructions for the AI chat, calls and account deletion. |
| Ads | **No**, the app contains no ads. Advertising ID: declare that the app doesn't use it. |
| Content rating | Complete the IARC questionnaire. Answer honestly: users can interact with each other, share content and share their location when they choose; the AI generates text and images; digital purchases exist; the app itself doesn't provide news. Answer for user-generated content as the questionnaire asks. |
| Target audience and content | **18 and over only**. Don't join the Designed for Families programme. |
| Data safety | Yes, data is collected. Use the inventory below and reconcile it with the final privacy policy. Data is encrypted in transit. Users can request account deletion in the app and at <ACCOUNT_DELETION_URL>. |
| Government apps | **No.** |
| Financial features | Complete the form. Money Overview is a read-only view of spending from imported statements or optional read-only bank connections; the assistant may also answer general money questions. If the form offers a personal finance option, choose it; otherwise choose **Other** and use the text below. If the AI gives budgeting or money suggestions and Google's wording fits, also consider **Financial advice**. Don't select banking, loans, payments or trading. If the form requires a single answer and none fits, ask Google Play support rather than declaring no financial features incorrectly. |
| Health apps | Complete the form. Sophia has no medical monitoring or diagnosis. The companion and Daily You offer general wellbeing and health education, and the app shows crisis helplines. Check the health definition: Google includes apps offering guidance on stress management, mindfulness and wellness coaching. If any feature fits a listed category, declare that category; otherwise declare no health features. Don't declare Health Connect. |
| News app | **No.** Sophia doesn't publish a news feed. Web search results on request don't make it a news app. |
| Foreground service permissions | Microphone, camera, media playback, and data sync if listed. Use [permissions.md](permissions.md) and attach videos. |
| Full-screen intent | Incoming voice and video calls only. |
| Photo and video permissions | Not required. The app uses the system photo picker and doesn't request broad photo or video access. |

Financial description:

> Sophia shows users a read-only overview of their own spending and subscriptions from statements they import or from an optional read-only connection. Sophia does not hold funds, move money, issue credit or trade securities.

### Data safety inventory (draft)
Confirm each item against the published privacy policy and the final legal changes.

- Personal info: name, email address, user IDs; religious beliefs only if inferred from or expressed to the assistant (check how faith-related conversations are stored).
- Messages: encrypted private messages stored and relayed by the service; messages and files sent to the AI assistant. Declare encrypted messages as Google's definitions require.
- Photos and videos, audio (voice notes and voice conversations), files and docs: when the user sends, stores or shares them with the assistant.
- Location: approximate and precise location, optional, when the user shares a location.
- Contacts: a single contact the user chooses to share, optional.
- Calendar: optional, when the user connects it or asks for planning.
- Financial info: imported statements or optional read-only bank data; purchase history for subscriptions. Google Play processes card payments.
- Email: content from an email account the user connects, optional.
- App activity, app info and performance, device or other IDs: declare whatever the server and included SDKs actually collect.
- Purposes: app functionality, account management, security and fraud prevention. Advertising: none.
- List AI and other service providers according to Google's rules for service providers and sharing.

Also check AI-generated content policy: the app must let users **report or flag offensive AI content** inside the app, and it needs moderation, reporting and blocking for user-generated content. Google also asks apps with account creation to notify users under child safety standards where applicable; complete the child safety declaration if Play Console shows one.

### Store listing
- [ ] **R:** Take the screenshots in [listing/screenshots.md](listing/screenshots.md).
- [ ] **R:** Upload English and Arabic text, icon-512.png, feature-graphic-1024x500.png and screenshots from [listing/](listing/README.md). Set the contact email to sophia.app.team@gmail.com and fill in the remaining contact details. Select category and tags.

### Internal testing
- [ ] **R — Jan 2–3:** **Test and release → Internal testing** → add your own email (and up to a few trusted people). Create a release and upload the .aab.
- [ ] **R:** Before rolling out, re-check that the app signing certificate in Play Console is DB:41:2E:FA:89:6E:CB:6F:50:DD:86:D3:46:11:FC:31:79:16:C3:B8.
- [ ] **R:** Roll out internally, install from Play over the existing sideloaded APK, and confirm chats remain. Run through sign-in, AI chat, voice, a call, and the update check.
- [ ] **E:** Fix any blocking problem and build a new bundle with a higher versionCode.

### Subscriptions
- [ ] **R — once billing is integrated and a bundle with the billing permission has been uploaded:** **Monetize → Products → Subscriptions**. Create **Pro** ($7.99/month) and **Studio** ($19.99/month) monthly base plans, using the product IDs engineering provides. Activate them.
- [ ] **R:** Add testers' emails under **Settings → License testing**.
- [ ] **E:** Test purchase, restore, cancellation and renewal with license testers. Digital subscriptions in the Android app must use Google Play Billing.
- [ ] **R:** If billing isn't ready by January 4, start the closed test without purchases so the 14 days aren't delayed.

## Closed testing: Monday, January 4 – Monday, January 18

- [ ] **R — Jan 4:** **Test and release → Closed testing** → manage the default closed track. Under **Testers**, add the Google Group email, or create an email list. Set the feedback email to sophia.app.team@gmail.com.
- [ ] **R:** Choose countries, at least Jordan, plus any country where testers live.
- [ ] **R:** Promote the internal build to closed testing (or upload a newer one), review warnings and send for review. Turn on **managed publishing** if you want to control when approved changes go live.
- [ ] **R:** Once available, copy the opt-in link and send the second part of [tester-recruitment.md](tester-recruitment.md). Testers must join the group, open the opt-in link, tap **Become a tester**, and install from Google Play.
- [ ] **R — Jan 4 evening:** Check that at least 12 testers are opted in. The 14-day count starts when the 12th tester opts in. Write down that date.
- [ ] **R — daily:** Check the opted-in count. If it drops toward 12, recruit replacements immediately; new testers need their own full 14 days.
- [ ] **R — Jan 6, 10, 14 and 17:** Send a short reminder asking testers to use the app and send feedback. Give them different tasks: AI chat and voice, Daily You, private messaging and a call, search and translation, routines, offline behaviour.
- [ ] **R:** Keep a simple feedback log: date, tester, phone model, issue, and what changed. This log supplies the production access answers.
- [ ] **E:** Check pre-launch report, Android vitals and server errors after every upload. Ship fixes through closed testing; updating the app doesn't reset the testers' 14 days.
- [ ] **E:** Confirm the deployed server is stable and privacy policy and account deletion pages remain reachable.

## Production access: January 19–22

- [ ] **R — Jan 19 (or later, when Play Console enables it):** **Dashboard → Apply for production**. Answer with the drafts below, **replacing every bracket with real results**.
- [ ] **R:** Keep the closed test running while Google reviews the application.
- [ ] **E:** Prepare the production bundle and fix remaining issues.
- [ ] **R:** If Google asks for more testing, continue the closed test and follow its feedback.

### Draft answers

**How easy or difficult was it to recruit testers?**
> [Easy / neither easy nor difficult / difficult]. I recruited friends, family members and colleagues in Jordan through personal messages, plus a few people who were already using an early version of the app.

**Tester engagement**
> [N] testers remained opted in for the full 14 days, using [list phone brands] on Android [versions]. I sent task lists every few days asking them to chat with the AI by text and voice, read the daily lesson, send private messages, make a call, search chats and create a routine. [Describe what most testers actually used.] Testers used the same core features expected of real users. [Mention any difference, for example: purchases were tested only by license testers.]

**Feedback summary and collection**
> Feedback was collected through [WhatsApp group / email / form] and a short check-in every few days. Testers liked [actual positive feedback]. The most common problems were [actual issue 1], [actual issue 2] and [actual issue 3]. [N] issues were fixed during testing.

**Target audience**
> Adults aged 18 and over, initially in Jordan and other Arabic- and English-speaking countries, who want private messaging together with an AI assistant for daily organisation and learning.

**Value to users**
> Sophia combines end-to-end encrypted conversations and calls with an AI assistant that helps users plan, write, search and summarise their information. A daily lesson supports personal growth, and the app is available in Arabic and English without advertising.

**Estimated installs in the first year**
> Choose a conservative range, for example the option that includes [your estimate]. Don't inflate it.

**Changes made from the closed test**
> We [actual fix] after testers reported [issue]. We also [actual improvement]. Version [x] addressed [crashes or performance issues found in the pre-launch report].

**How you decided the app is ready**
> The latest build [version] has no known critical bugs. [Describe crash and ANR results from Android vitals and the pre-launch report.] We tested installation and updating over the previous version, sign-in, messaging, calls, AI chat, account deletion and [subscription purchases]. The privacy policy, terms and data deletion pages are published.

## Launch: January 23–25

- [ ] **R:** Once production access is approved, open **Test and release → Production → Countries/regions** and select **Jordan** and any other launch countries.
- [ ] **R:** Enable managed publishing before submitting, so an approved release can wait for January 25.
- [ ] **R:** Promote the tested closed-testing build to production, or upload a newer verified .aab. Add release notes in English and Arabic.
- [ ] **R:** Start with a **staged rollout of 20%** if Play Console offers staged rollout for the first production release. Google's first release of a new app may not offer percentages; in that case release normally, optionally limiting the initial countries.
- [ ] **R:** On January 25, publish the approved changes from **Publishing overview**.
- [ ] **E:** Watch crashes, ANRs, server errors, sign-ins and purchases for the first hours and every day afterwards.
- [ ] **R:** If there are no serious problems, increase to **50% after 2 days** (January 27) and **100% after another 2 days** (January 29). If crashes rise, halt the rollout immediately and ship a fixed build with a higher versionCode.
- [ ] **R + E:** Update the shared server update notice only after the corresponding Play release is available, so Play users aren't prompted too early.
- [ ] **R:** Reply to Play reviews and keep supporting the closed testers.
