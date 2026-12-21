// Turns a reply into natural speech with Gemini TTS. Uses the same GEMINI_API_KEY as chat.
// Tried in order, so a busy or used-up model doesn't silence the voice.
const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
const VOICES = ["Kore", "Puck"]; // woman, man
const buckets = new Map();

// Gemini normally returns a WAV file; add the header if it sends raw PCM.
function toWav(audio) {
  if (audio.subarray(0, 4).toString() === "RIFF") return audio;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + audio.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(audio.length, 40);
  return Buffer.concat([header, audio]);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST." });
  }
  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  let b = buckets.get(ip) || { count: 0, reset: now + 60000 };
  if (now >= b.reset) b = { count: 0, reset: now + 60000 };
  if (++b.count > 20) { buckets.set(ip, b); return res.status(429).json({ error: "Too many voice requests." }); }
  buckets.set(ip, b);

  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: "Voice is not configured." });
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  // Longer replies would be too large to return; the browser voice handles those.
  if (!text || text.length > 1200) return res.status(400).json({ error: "Text is empty or too long." });
  const voiceName = VOICES.includes(req.body.voice) ? req.body.voice : VOICES[0];

  let status = 502;
  for (const model of TTS_MODELS) {
    try {
      const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
          }
        }),
        signal: AbortSignal.timeout(14000)
      });
      const data = await upstream.json().catch(() => ({}));
      const encoded = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData.data;
      if (upstream.ok && encoded) {
        res.setHeader("Content-Type", "audio/wav");
        return res.status(200).send(toWav(Buffer.from(encoded, "base64")));
      }
      status = upstream.status === 429 ? 429 : 502;
      console.error("Gemini TTS error", model, upstream.status, data?.error?.message || "no audio");
    } catch (error) {
      console.error("Gemini TTS request failed", model, error?.message || "unknown error");
    }
  }
  return res.status(status).json({ error: "Voice is unavailable right now." });
};
