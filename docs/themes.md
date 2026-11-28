# Themes

A person describes a look, for example "Spiderman Tom Holland theme". Sophia returns a theme they can preview live, tweak, save, and apply on the web and on mobile. The same saved theme follows the account, so it shows up on their other devices.

The theme includes a name, one emoji, font weight, bubble style (`rounded`, `soft`, `square`, or `cloud`), corner radius, an icon accent, a gradient, light and dark palettes, and a wallpaper motif. Palettes cover primary, secondary, accent, background, surface, both bubble fills, and the text colors on each surface. The wallpaper is one of `gradient`, `dots`, `waves`, `grid`, `rings`, `rays`, or `diagonal`, plus two to four hex colors. Clients draw the pattern themselves. The model is instructed not to return logos, photographs, SVG, or URLs.

## How a prompt becomes a theme

`POST /themes/generate` asks the Cloud Sophia model when `SOPHIA_MODEL_API_KEY` is set. `SOPHIA_MODEL_BASE_URL` defaults to `https://api.x.ai/v1` when it is left empty, and `SOPHIA_MODEL_NAME` defaults to `grok-4.7`. The request uses an inlined JSON schema. If the model returns prose, a fenced block, or slightly messy colors, the server extracts the JSON, fixes shorthand colors and punctuation in the name, and tries once more.

Colors that miss WCAG AA are rewritten. Body text must be at least 4.5:1. Accents and icon color must be at least 3:1. The generate response lists which fields changed. A theme is not rejected only because a color was too faint.

If the key is missing, or the model errors, times out, or still returns something unusable after the retry, the server builds a palette locally and still returns 200. `source` is `mock` when no model is configured and `fallback` when the model was tried and did not succeed. `notice` explains which case it was. Prompts such as spiderman, batman, ocean, and sunset map to fixed palettes. Other prompts use a stable hash. "darker", "lighter", "warmer", "cooler", and "rounder" change that palette. Generating a theme does not fail because the model is down.

The server log for a fallback records a short reason (status or parse error). It does not record the prompt or the API key.

`GET /health` includes `sophiaModelConfigured`. That is true when `SOPHIA_MODEL_API_KEY` is set.

## Limits and gallery

`POST /themes/generate` allows 8 generations per user per hour, on top of the route limit. Prompts are capped at 180 characters, tweaks at 120, and the JSON body at 8000 bytes. A person can keep 40 themes. A basic content filter rejects prompts that ask for sexual content involving minors, slurs, or remote images. Those requests still fail, on purpose.

Saved themes can be applied to the whole app or as a chat wallpaper. Publishing adds the theme to `GET /themes/gallery` without the private prompt. Gallery search matches the name. Anyone signed in can install, like, or report a theme. Three reports flag it, and a flagged theme leaves the gallery.

## What to run on the server

Theme rows live in Postgres. This repo does not keep a Prisma Migrate history.

1. On the API server, open the `backend` folder.
2. Run `npx prisma db push`.
3. If you apply SQL yourself instead, run `backend/prisma/sql/20261128_themes_notifications.sql` against the same database.

Until those tables exist, generating a preview still works. Saving, applying, and the gallery respond with a message that names `npx prisma db push`. Set `SOPHIA_MODEL_API_KEY` (and, if you are not using xAI, `SOPHIA_MODEL_BASE_URL` and `SOPHIA_MODEL_NAME`) in the backend environment, then restart the API. Do not put the key in the app or in git.
