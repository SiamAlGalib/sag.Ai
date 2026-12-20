const MODEL = process.env.OPENAI_MODEL || "gpt-6.3-astra";
const buckets = new Map();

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

  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: "NOVA's AI is not configured yet. Add OPENAI_API_KEY in your Vercel project settings." });
  const body = req.body || {};
  const friend = typeof body.friendName === "string" ? body.friendName.trim().slice(0, 24) || "NOVA" : "NOVA";
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 20) return res.status(400).json({ error: "Invalid conversation." });
  const input = [];
  for (const m of body.messages) {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || !m.content.trim() || m.content.length > 4000) return res.status(400).json({ error: "A message is invalid or too long." });
    input.push({ role: m.role, content: m.content.trim() });
  }
  if (input[input.length - 1].role !== "user") return res.status(400).json({ error: "The latest message must be from you." });

  try {
    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        instructions: `You are ${friend}, a warm, emotionally aware, thoughtful AI companion. Speak naturally like a close, respectful friend: attentive, curious, kind, honest, and never robotic. Remember details within the conversation context provided. Never pretend to remember things that are not in the conversation. Keep ordinary replies concise, ask natural follow-up questions when useful, and be supportive without encouraging unhealthy dependence. Be transparent that you are an AI when relevant.`,
        input,
        max_output_tokens: 700
      })
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("OpenAI API error", upstream.status, data?.error?.code || data?.error?.type || "unknown");
      if (upstream.status === 401) return res.status(502).json({ error: "The AI provider rejected the API key. Check OPENAI_API_KEY in Vercel." });
      if (upstream.status === 429) return res.status(503).json({ error: "The AI service is busy or the account usage limit has been reached. Try again shortly." });
      return res.status(502).json({ error: "NOVA couldn't reach the AI service. Please try again." });
    }
    const reply = typeof data.output_text === "string" ? data.output_text.trim() : "";
    if (!reply) return res.status(502).json({ error: "The AI returned an empty reply. Please try again." });
    return res.status(200).json({ reply });
  } catch (error) {
    console.error("NOVA request failed", error?.message || "unknown error");
    return res.status(502).json({ error: "Connection problem. Check your internet and try again." });
  }
};
