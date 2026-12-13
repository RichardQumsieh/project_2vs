# Sophia's voice

The avatar and the interview speak with a cloud neural voice served by the backend. The phone
falls back to its on-device voice (expo-speech) only when the server can't produce audio.

## How it works

1. The phone splits a reply into chunks (cloud-voice.ts). The first sentence is fetched alone so
   audio starts fast; the next chunk is fetched while the current one plays.
2. POST /voice/tts (signed in, 90 requests a minute, up to 1,500 characters) shapes the text for
   the ear: no markdown, emoji, links or code; contractions in English ("I'm", "don't"); pauses
   for "..." and laughs for "haha" (xAI speech tags).
3. A delivery is picked from the avatar's emotion or the content: warm, cheerful, excited,
   empathetic (soft, a little slower) or calm. It sets the speed and speech tags (xAI) or the
   spoken instructions (OpenAI-compatible).
4. Language is detected per chunk: Arabic script uses SOPHIA_TTS_ARABIC_LANGUAGE (ar-SA by
   default), everything else English. The voice matches the avatar persona (masculine today).
5. The response is base64 mp3 plus per-character timestamps. The phone fires word boundaries
   against the player's real playback position, so the mouth follows the actual audio. When the
   phone already has the microphone permission, the real loudness of the audio drives the mouth
   too.
6. Audio is cached on the server (an in-memory LRU of 48 MB keyed by a SHA-256 of provider, model,
   voice, language, style and text) and on the phone (the last 40 clips). Cache hits cost nothing.
7. Every provider call is metered as feature voice:tts (kind ai). Each user has a daily character
   budget (SOPHIA_TTS_DAILY_CHARS). When it runs out the phone uses its own voice until the next
   UTC day.

If /voice/tts answers 503 (not configured), 429 (budget) or 404 (an older server), the phone uses
the device voice for 10 minutes (30 minutes after a 429) before it tries the cloud voice again.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| SOPHIA_TTS_PROVIDER | xai | xai, openai (any OpenAI-compatible /audio/speech) or off |
| SOPHIA_TTS_API_KEY | (empty) | Voice key. With xai and no value, SOPHIA_MODEL_API_KEY is reused when the chat model is on api.x.ai |
| SOPHIA_TTS_BASE_URL | https://api.x.ai/v1 (openai: https://api.openai.com/v1) | HTTPS base URL |
| SOPHIA_TTS_VOICE | rex (openai: ash) | Voice for the masculine avatar |
| SOPHIA_TTS_VOICE_FEMININE | ara (openai: coral) | Voice for a feminine avatar |
| SOPHIA_TTS_MODEL | gpt-4o-mini-tts | Model name, OpenAI-compatible providers only |
| SOPHIA_TTS_ARABIC_LANGUAGE | ar-SA | Language code sent for Arabic text (ar-EG and ar-AE also work on xAI) |
| SOPHIA_TTS_DAILY_CHARS | 60000 | Characters one user may synthesize per UTC day |

With the existing xAI setup nothing new is required: the voice works as soon as the backend with
this route is deployed. xAI bills text-to-speech by characters (about $15 per million), so a
200-character reply costs about $0.003, and repeated lines are served from the cache.

Other xAI voices to try with SOPHIA_TTS_VOICE: sal (smooth), leo (British, authoritative), and the
newer voices listed by GET https://api.x.ai/v1/tts/voices.
