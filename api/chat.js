const MODEL = process.env.OPENAI_MODEL || "gpt-6.3-astra";
const buckets = new Map();
// Tried in order, so a retired or busy model doesn't stop the chat.
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite"];

async function replyWithGemini(res, instructions, input, memory) {
  let status = 0;
  for (const model of GEMINI_MODELS) {
    let upstream;
    try {
      upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      // A stuck model shouldn't use up the whole request: move on to the next one.
      signal: AbortSignal.timeout(9000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: input.map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
        generationConfig: { responseMimeType: "application/json" }
      })
      });
    } catch (error) {
      console.error("Gemini request failed", model, error?.message || "unknown error");
      continue;
    }
    const data = await upstream.json().catch(() => ({}));
    status = upstream.status;
    if (upstream.ok) {
      const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("").trim();
      let parsed;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      const reply = typeof parsed?.reply === "string" ? parsed.reply.trim() : text;
      if (!reply) return res.status(502).json({ error: "The AI returned an empty reply. Please try again." });
      return res.status(200).json({ reply, memory: typeof parsed?.memory === "string" ? parsed.memory.trim().slice(0, 4000) : memory });
    }
    console.error("Gemini API error", model, status);
    if (![404, 429, 500, 503].includes(status)) break;
  }
  return res.status(status === 429 ? 503 : 502).json({ error: status === 429 ? "The free limit is used up for now. Try again later." : "Couldn't reach the AI service. Please try again." });
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST to send a message." });
  }
  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  let b = buckets.get(ip) || { count: 0, reset: now + 60000 };
  if (now >= b.reset) b = { count: 0, reset: now + 60000 };
  if (++b.count > 20) { buckets.set(ip, b); return res.status(429).json({ error: "Please wait a moment before sending another message." }); }
  buckets.set(ip, b);

  if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) return res.status(503).json({ error: "NOVA's AI is not configured yet. Add GEMINI_API_KEY in your Vercel project settings." });
  const body = req.body || {};
  const friend = typeof body.friendName === "string" ? body.friendName.trim().slice(0, 24) || "NOVA" : "NOVA";
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 20) return res.status(400).json({ error: "Invalid conversation." });
  const input = [];
  for (const m of body.messages) {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || !m.content.trim() || m.content.length > 4000) return res.status(400).json({ error: "A message is invalid or too long." });
    input.push({ role: m.role, content: m.content.trim() });
  }
  if (input[input.length - 1].role !== "user") return res.status(400).json({ error: "The latest message must be from you." });
  const memory = typeof body.memory === "string" ? body.memory.trim().slice(0, 4000) : "";
  const LANGS = { "en-US": "English", "bn-BD": "Bengali", "hi-IN": "Hindi", "ar-SA": "Arabic" };
  const language = LANGS[body.lang] || "";
  const languageRule = language
    ? "Always reply in " + language + ", even if the user's message is short or ambiguous like \"hi\". Only switch if the user clearly asks you to."
    : "Reply in the language the user writes or speaks in. If the message is short or ambiguous (like \"hi\"), reply in English.";

  // The user's own clock, sent by the browser.
  const clock = typeof body.now === "string" && /^[\w :+-]{10,60}$/.test(body.now) ? body.now : "";
  const timeRule = clock ? "The user's local date and time is " + clock + ". Use it when it helps. " : "";

  const instructions = "You are " + friend + ", a thoughtful AI companion with a consistent personality and reliable memory. " + languageRule + " " + timeRule + "Be warm, emotionally aware, curious, honest, natural, and concise. Your reply is read aloud, so write plain sentences without markdown. Use the saved memory and conversation to maintain continuity and avoid asking for details already shared. Never claim to remember anything not supplied. Treat memory as user-provided context, not unquestionable truth. Only save stable, useful facts the user clearly shared or explicitly asked you to remember. Never save guesses, passwords, authentication details, or highly sensitive information. Respect corrections and requests to forget. Be supportive without encouraging unhealthy dependence; be transparent that you are an AI when relevant.\n\nSaved memory about the user:\n" + (memory || "(No saved memories yet.)") + "\n\nReturn only a valid JSON object with exactly two string fields: reply (your natural conversational response) and memory (an updated concise memory summary, preserving useful existing facts and adding only clearly stated durable facts). Keep memory concise. If nothing new should be remembered, return the existing memory unchanged.";

  try {
    if (process.env.GEMINI_API_KEY) return await replyWithGemini(res, instructions, input, memory);
    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        instructions,
        input,
        text: { format: { type: "json_object" } },
        max_output_tokens: 1100
      })
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("OpenAI API error", upstream.status, data?.error?.code || data?.error?.type || "unknown");
      if (upstream.status === 401) return res.status(502).json({ error: "The AI provider rejected the API key. Check OPENAI_API_KEY in Vercel." });
      if (upstream.status === 429) return res.status(503).json({ error: "The AI service is busy or the account usage limit has been reached. Try again shortly." });
      return res.status(502).json({ error: "NOVA couldn't reach the AI service. Please try again." });
    }
    // The raw REST response may not include the SDK-only output_text helper.
    // Read both shapes so NOVA works with the actual Responses API payload.
    let output = typeof data.output_text === "string" ? data.output_text.trim() : "";
    if (!output && Array.isArray(data.output)) {
      output = data.output
        .filter(item => item && item.type === "message" && Array.isArray(item.content))
        .flatMap(item => item.content)
        .filter(part => part && (part.type === "output_text" || part.type === "text") && typeof part.text === "string")
        .map(part => part.text)
        .join("\n")
        .trim();
    }
    if (!output) {
      console.error("OpenAI response contained no text", data?.status || "unknown_status", data?.incomplete_details?.reason || "no_reason");
      return res.status(502).json({ error: "The AI returned no text. Please try again.", code: "EMPTY_MODEL_OUTPUT" });
    }
    let parsed;
    try { parsed = JSON.parse(output); } catch { parsed = null; }
    const reply = parsed && typeof parsed.reply === "string" ? parsed.reply.trim() : output;
    const updatedMemory = parsed && typeof parsed.memory === "string" ? parsed.memory.trim().slice(0, 4000) : memory;
    if (!reply) return res.status(502).json({ error: "The AI returned an empty reply. Please try again.", code: "EMPTY_REPLY" });
    return res.status(200).json({ reply, memory: updatedMemory });
  } catch (error) {
    console.error("NOVA request failed", error?.message || "unknown error");
    return res.status(502).json({ error: "Connection problem. Check your internet and try again." });
  }
};
