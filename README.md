# NOVA — AI Companion

Voice-first AI companion interface with a secure serverless chat endpoint.

## Features

- Animated companion face that blinks, listens, thinks and talks.
- Chat panel (side by side on desktop, slide-up on phones) with replay and retry.
- Hands-free mode: the microphone reopens after each reply.
- Settings: name, three looks, voice, speed, input language, editable memory, chat download.

Files: `index.html`, `styles.css`, `app.js`, `face.js`, `voice.js`, `api/chat.js`.

## Deploy

1. Import this repository into Vercel.
2. Keep the project root as the root directory; no build command is needed.
3. In **Project → Settings → Environment Variables**, add:
   - `GEMINI_API_KEY` — free Google Gemini key; every visitor uses it, so nobody has to paste their own.
   - `OPENAI_API_KEY` — alternative, used only if there is no Gemini key.
   - `OPENAI_MODEL` — optional; defaults to `gpt-6.3-astra`.
4. Redeploy after saving the variables.

The browser calls `/api/chat`; the API key stays on the server and is never sent to the browser. GitHub Pages cannot run the API route, so use Vercel for the live AI version.

## Local development

Use Node.js 20+ and `npx vercel dev`. Put your key in `.env.local`; never commit it.

Conversation history is stored in the browser and recent messages are sent with each request. Voice recognition and spoken replies depend on browser support and microphone permission.


## Natural voices

Voices are made on the visitor's device by default. The optional "Natural woman" and "Natural man" voices use Gemini TTS through `api/tts.js` with the same `GEMINI_API_KEY` as chat. Reply text is sent to Google to make the audio. If it fails or the quota is used up, NOVA uses the on-device voice below.

## On-device voice

NOVA uses Kokoro 82M for local neural text-to-speech in the visitor's browser:
- WebGPU is tried first; WASM/CPU is used when WebGPU is unavailable or fails.
- The model is downloaded from the model host on first use and can then be cached by the browser.
- Generated speech stays on the visitor's device. The chat text still goes to the serverless /api/chat endpoint and the configured AI provider.
- If the local model cannot load or play, NOVA falls back to the browser's built-in SpeechSynthesis voice.
- The first voice generation can take longer while the model downloads and initializes. Performance and memory use depend on the visitor's device.

The local voice engine is in voice.js and uses kokoro-js 1.2.1 with the onnx-community/Kokoro-82M-v1.0-ONNX model. Kokoro is Apache-2.0 licensed. See the Kokoro project: https://github.com/hexgrad/kokoro


## NOVA memory and companion brain

- The browser saves up to 100 recent chat messages and a concise AI-maintained memory summary in local storage on that device.
- The saved summary and recent conversation are supplied to the chat endpoint so NOVA can maintain continuity between visits.
- NOVA's companion instructions prioritize consistency, careful reasoning from supplied context, honest memory, and not inventing personal details.
- Use **Clear memory** in Settings to erase the locally stored conversation and summary.
- Memory is device/browser-specific. It is not synced between devices and clearing browser site data also clears it.
- Chat text and the memory summary are sent to the configured AI provider when replying. Do not use this feature for passwords or highly sensitive information.
