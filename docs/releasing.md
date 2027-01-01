# Releasing Sophia and telling users about updates

Users learn about new versions from **update notices**:

- **Mobile** asks `GET /app/latest?platform=android` on launch, when it comes back to the foreground, and every 6 hours.
  - Newer build: a "What's new in Sophia" sheet with the notes and an **Update** button. "Later" hides the sheet for that version and leaves a small banner. Tapping the banner opens the sheet again.
  - Installed build lower than `minSupportedBuild`: a blocking "Please update Sophia" screen. The Update button still works.
  - **You → Check for updates** shows the installed version and checks on demand.
  - If a new version is found while the app is in the background, it posts a local notification, but only if the user already allowed notifications. Tapping it opens the "What's new" sheet.
- **Web** checks its own build id (`/app-version`) every 5 minutes and when the tab becomes visible. When a new deployment is live, it shows a "new version" toast with **Refresh** and a link to the mobile download.
- **Backend** `GET /app/latest` is public. It returns `{ platform, version, build, notes[], downloadUrl, minSupportedBuild, publishedAt, platforms }`.

## Where the release info comes from (lowest to highest priority)

1. `backend/app-release.json` in the repo. Both backend Dockerfiles copy it into the image.
2. Environment overrides on the backend:
   - `SOPHIA_APP_RELEASE_JSON`: the same shape as the file.
   - `SOPHIA_APP_RELEASE_BUILD`, `_VERSION`, `_NOTES` (separated by `|` or new lines), `_DOWNLOAD_URL`, `_MIN_SUPPORTED_BUILD`, `_PUBLISHED_AT`: these apply to every platform.
   - `SOPHIA_APP_RELEASE_ANDROID_BUILD`, `SOPHIA_APP_RELEASE_IOS_BUILD`, and so on: these apply to one platform.
   - `SOPHIA_APP_RELEASE_FILE`: path to a different JSON file.
   - The production compose files only pass through the variables they list. To use these overrides on the server, add them to the server compose file or its env.
3. An admin override saved in the database by `POST /admin/app-release`. Only user ids listed in `SOPHIA_ADMIN_USER_IDS` can call it; anyone else gets 404.

## Release flow

1. Build the APK locally (`/workspace/localbuild.sh`). Note the `versionCode` from the build log ("Incrementing versionCode from 44 to 45"). The app compares this number.
2. Create a GitHub release and attach the APK, for example `Sophia-build-45.apk`.
3. **Make the release public.** Builds so far were saved as **draft** releases, and only people with repo access can see or download a draft. Users tapping Update need a public release:
   - On GitHub, open the release, click **Edit**, untick **Set as a draft** (and don't tick prerelease unless intended), then **Publish release**.
   - Or with the API: `gh release edit <tag> --draft=false` (needs a token with repo access).
   - Check it in a private browser window while signed out: `https://github.com/RichardQumsieh/project_2vs/releases/download/<tag>/Sophia-build-45.apk` should download.
   - A direct asset link looks like the URL above. `https://github.com/RichardQumsieh/project_2vs/releases/latest` opens the latest public release page.
4. Write the notice:
   ```bash
   node scripts/publish-release-notice.mjs --build 45 --version 1.0.0 \
     --notes "Sketch cards spin in chat|Daily brief moved to Plan" \
     --url https://github.com/RichardQumsieh/project_2vs/releases/download/<tag>/Sophia-build-45.apk
   ```
   Add `--min-build 44` only when older builds must stop working. Leave it at 0 otherwise.
5. Commit `backend/app-release.json`, open a PR, and merge after CI is green and Richard approves.
6. Deploy the backend:
   ```bash
   cd /opt/sophia && git pull && C="docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.server.yml" && $C up -d --build --force-recreate backend
   ```
7. Check: `curl -s https://api.sophia-build.com/app/latest?platform=android`

### Without a redeploy (admin API)

```bash
curl -X POST https://api.sophia-build.com/admin/app-release \
  -H "Content-Type: application/json" -b "messenger_session=<your session cookie>" \
  -d '{"platform":"android","version":"1.0.0","build":45,"notes":["..."],"downloadUrl":"https://...apk"}'
```
`GET /admin/app-release` shows the current values and where they come from. `{"clear": true}` removes the admin override, so the file and env values apply again. The admin override is merged field by field and wins over the file, so remember to clear it, or update it, at the next release.

## Notes

- The shipped `app-release.json` has `build: 0`, which means "no notice". Nothing appears until the first real release is published with the script.
- Email announcements are **not** part of this feature. `scripts/publish-release-notice.mjs` and `backend/src/routes/app-release.ts` have `TODO(update-email)` hooks for the mailer's `sendUpdateAnnouncement(version, notes, url)`.
- Firebase push (FCM) isn't used. A fully closed app can't check for updates, so users see the notice the next time they open it.

## Google Play builds

Build a signed app bundle locally with scripts/build-play-aab.sh. It uses the EAS production profile, which sets EXPO_PUBLIC_PLAY_STORE=1 so update buttons open Google Play instead of downloading an APK. See [play/signing.md](play/signing.md) and [play/launch-checklist.md](play/launch-checklist.md).
