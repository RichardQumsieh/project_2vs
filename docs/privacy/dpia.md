# DPIA-lite: AI chat, voice and calls

Scope: Sophia AI chat (including memory and briefs), hands-free voice, and voice/video calls. Prepared as a lightweight data protection impact assessment for GDPR Art. 35 and Jordan PDPL No. 24 of 2023. Not a legal opinion.

## 1. Sophia AI chat, memory and briefs
- **Processing:** user prompts, replies, conversation summaries, memory notes and profile facts, chat briefs the user requests. Stored encrypted at rest with the server key. Sent to xAI (and optional fallbacks) only with Cloud AI consent.
- **Risks:** sensitive content typed by users (health, beliefs, relationships) sent to a US processor; memory keeps personal facts longer than a single chat; prompt text leaking into logs.
- **Mitigations in place:** separate Cloud AI consent that can be withdrawn in Settings -> Privacy & data; 18+ gate; encrypted storage; export now includes decrypted chats, memories and facts; deletion removes them; provider error bodies are no longer written to logs; P2P chats are only sent to AI when the user asks for a brief or better translation.
- **Residual risk / decisions:** AI memory opt-out toggle (planned); whether memory should be on by default.

## 2. Hands-free voice
- **Processing:** microphone audio recorded on the phone, sent to the backend, forwarded to ElevenLabs or OpenAI for transcription; replies may be spoken by cloud TTS.
- **Risks:** voice is personal data and can reveal identity; background voices of other people may be captured; audio sent without clear notice.
- **Mitigations in place:** `/voice/stt` now requires Cloud AI consent (403 otherwise, audio not forwarded); recordings are not stored on the server; the temporary recording on the phone is deleted after upload; microphone permission is requested by Android at first use.
- **Residual risk / decisions:** just-in-time notice before the first voice upload; on-device speech recognition as an option.

## 3. Voice and video calls
- **Processing:** signaling metadata through the server; media peer-to-peer with WebRTC DTLS-SRTP encryption, relayed by our TURN server when needed. No recording.
- **Risks:** metadata reveals who talks to whom and when; TURN relay sees IP addresses; group calls add participant lists.
- **Mitigations in place:** media encrypted end to end by WebRTC; short-lived call state; TURN credentials are short-lived HMAC credentials; policy now describes calls.
- **Residual risk / decisions:** call log retention on devices; whether to keep any server-side call history.

## 4. Outcome
With the mitigations above, the remaining risks are moderate and mainly depend on processor terms (xAI, ElevenLabs, OpenAI) and clear user notices. Review again before public launch and whenever a new AI processor is added.
