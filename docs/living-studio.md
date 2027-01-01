# Living Studio

Living Studio is Sophia's app builder. You describe an app, the cloud model writes a real
multi-file web app (`index.html` plus JS and CSS), and the phone runs it in a locked-down
WebView. You keep improving it through conversation, with several chats per app and a
version history. Open it from the **Studio** tab, from **You → Living Studio**,
or from a chat's attach menu (**Studio app**).

The older Living canvas (themes, screens and interpreter mini-apps) is now a section of Living Studio,
below Your apps. Its saved mini-apps, pinned screens and mini-app data stay in the same encrypted storage
on the phone. Old navigation targets and links (living, living-canvas, library) open that section.

## Runtime and sandbox

- Apps run as real HTML/CSS/JS in `react-native-webview` (`mobile/src/studio-webview.tsx`).
- Each app is loaded with its own made-up https base URL, `https://<id>.studio.sophia.invalid`,
  so `localStorage` and other page storage never mix between apps. Nothing is fetched from it.
- A strict Content-Security-Policy is placed first in the document: `default-src 'none'`,
  `connect-src 'none'`, `frame-src 'none'`, `form-action 'none'`, `base-uri 'none'`. Images and
  media may only be `data:`, `blob:` or camera streams. Inline scripts are allowed because the
  app code is inlined.
- Local `<script src>`, stylesheet `<link>` and SVG `<img>` references are inlined before the
  app runs (`mobile/src/studio-html.ts`).
- Top-level navigation is blocked except for the app's own document and `about:blank`.
  Popups, multiple windows, file access, cookies and geolocation are off. Link clicks away
  from the page and form submissions are cancelled.
- The injected bridge removes WebRTC, `window.open`, and frames (`iframe`, `object`, `embed`).
- Camera and microphone go through `getUserMedia`, which the bridge wraps so the app's own
  permission prompt runs first.

## Bridge API (`window.sophia`)

All methods return Promises. Wait for `await sophia.ready` before calling them. Methods that
need a permission reject with an `Error` whose `name` is `PermissionDenied` when refused.

| API | What it does |
| --- | --- |
| `sophia.app` | `{ id, name, version }` |
| `sophia.request(capability)` | Ask once for `camera`, `microphone`, `photos`, `clipboard`, `sensors` or `network`; resolves to a boolean. |
| `sophia.camera.start({ facing, audio?, width?, height? })` | Live stream; `facing` is `'user'` or `'environment'`. Attach with `video.srcObject`. |
| `sophia.camera.stop(stream)`, `sophia.camera.switch(stream, facing)` | Stop or switch cameras. |
| `sophia.camera.zoom(stream, level)`, `sophia.camera.torch(stream, on)` | Hardware zoom/torch if available; resolve `false` otherwise (use CSS `transform: scale()` for zoom). |
| `sophia.camera.snapshot(video, { mirror?, filter?, quality? })` | JPEG data URL of the current frame. |
| `sophia.microphone.start()` / `stop(stream)` | Audio-only stream. |
| `sophia.photos.save(dataUrl, { name? })` | Save an image to the gallery. |
| `sophia.photos.pick({ multiple? })` | `[{ dataUrl, width, height, name }]`. |
| `sophia.storage.get/set/remove/keys/clear` | Private key-value store for this app (up to 20 MB). |
| `sophia.files.write/read/list/remove/usage` | Private file store for this app, limited by free space. One write is at most about 50 MB. |
| `sophia.haptics.tap/success/warning/error`, `sophia.vibrate(ms)` | Haptics. |
| `sophia.clipboard.copy(text)`, `sophia.clipboard.paste()` | Paste asks the user first. |
| `sophia.sensors.motion(callback)` | Accelerometer and orientation; returns an unsubscribe function. |
| `sophia.net.fetch(url, { method?, headers?, body?, as? })` | Opt-in network, https only. Never Sophia's API, localhost or the local network; no cookies. |
| `sophia.toast(text)` | Short notice inside the app. |

### Permissions

Camera, microphone, photos, clipboard (paste), sensors and network ask the user the first time
each app uses them. A grant is remembered per app and can be switched off in the app's settings.
A refusal is not remembered, but the app cannot ask again for 15 seconds. Storage, files and
haptics stay private to the app and never prompt.

Known limit: on Android, the WebView grants camera and microphone capture to any page once the
Sophia app itself holds the system permission. The per-app prompt is enforced by the injected
script, so a deliberately hostile app could bypass that one check. It still cannot send anything
out, because the page has no network access.

## Storage layout

Everything stays in files under the phone's private document directory:

```
studio/index.json                    app list (metadata, permissions)
studio/apps/<id>/v/<n>.json          version n: files, prompt, diff
studio/apps/<id>/chats.json          every builder chat about the app
studio/apps/<id>/data/kv.json        sophia.storage
studio/apps/<id>/data/files/<name>   sophia.files
```

Nothing here is in SQLite and nothing is uploaded except when you share an app. The last 40
versions are kept. App code is capped at 8 MB and 60 files; app data is limited by free space.

## Versions, chats and iteration

- Every generation and every restore creates a version. The history shows date, size, files
  added, changed and removed, and how many bytes changed.
- Each app has several chats, each with its own history. The active chat's last 12 messages and
  the current files are sent to the model with each request.
- App errors appear in a banner with "Ask Sophia to fix".

## Sharing

A shared app travels as one encrypted `.txt` attachment through the normal end-to-end encrypted
media pipeline. The chat message carries only a small `PM1STU:` card (attachment id, key, nonce,
name, version, size). The backend accepts encrypted file uploads up to 450 MB and a bundle is at
most 8 MB, so no chunking is needed. Shares above 2 MB ask for confirmation first.

The recipient can **Open** the app in a throwaway sandbox (nothing it saves is kept, permissions
end when it closes) or **Remix** it into their own Studio. Only the app code is shared; its saved
data stays on the sender's phone.

## Generation (backend)

`POST /studio/generate` (signed in) with `{ prompt, name?, files?, history? }`. Without `files` it
creates a new app; with `files` it edits the current one. It returns `{ mode, name, emoji,
description, reply, edit, bytes, warnings, source, notice }`, where `edit` holds whole-file
writes, patches and deletions that the phone applies and validates again.

- Output checks: text types only, safe relative paths, 400 KB per file, 8 MB per app, 60 files,
  `index.html` required, no missing local references, no remote scripts or styles. Invalid replies
  are retried up to twice with the reason.
- A camera, mirror or selfie request whose code never calls `sophia.camera.start` is retried.
- Rate limits: 30 per user per hour, and 6 requests per minute on the route. Body limit 1 MB;
  edits of apps over about 700 KB of code are refused.
- Without `SOPHIA_MODEL_API_KEY`, or if a new app fails, it returns a hand-written "Hair Mirror"
  camera app for camera requests and a starter app otherwise. Failed edits change nothing.

## Build notes

- No new native module: `react-native-webview` was already a dependency. `app.json` already
  declares CAMERA, RECORD_AUDIO and the iOS camera and microphone usage strings.
- No database change.

## Editing a Sketch → 3D app

Sketch apps (`index.html` loads `sophia:three`, plus `sketch.js`) are edited with a few extra rules, enforced by the server (`backend/src/studio-generate.ts`):

- The model never sees the sketch image (`sketch.js` is a placeholder in its prompt) and can't change or delete `sketch.js`. The edit that goes back to the phone never contains it either.
- The runtime scripts stay wired, so the app stays a Sketch → 3D app (chats keep showing the live 3D preview).
- There is no network in the sandbox. Scenes that load textures, maps or data from a URL are sent back to the model with an explanation.
- For globes, maps, continents and countries the app gets `earth.js` (`backend/src/studio-earth.ts`): an offline `window.SophiaEarth` with simplified continent outlines and about 55 labelled countries (borders are not drawn). If the model can't deliver, a ready-made Earth globe is built from it instead of an error.
- When an edit fails, the message says why (took too long, too big, tried to use the internet) instead of a generic error.
