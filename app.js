const $ = id => document.getElementById(id);
const MEMORY_KEY = "nova:memory:v1";
const FRIEND_NAME_KEY = "nova:friend-name:v1";
const PREFS_KEY = "nova:prefs:v1";
const API_KEY = "nova:gemini-key:v1";
// Tried in order, so a retired or busy model doesn't stop the chat.
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite"];

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch (e) { console.warn("NOVA could not save.", e); } },
  remove(key) { try { localStorage.removeItem(key); } catch {} }
};
function readJSON(key) { try { return JSON.parse(store.get(key) || "null"); } catch { return null; } }

const prefs = Object.assign({ theme: "dusk", speak: true, voice: "af_heart", speed: 1, lang: "" }, readJSON(PREFS_KEY));
const saved = readJSON(MEMORY_KEY) || {};
let summary = typeof saved.summary === "string" ? saved.summary.slice(0, 4000) : "";
let history = (Array.isArray(saved.messages) ? saved.messages : [])
  .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string").slice(-100);
let friend = (store.get(FRIEND_NAME_KEY) || "").trim() || "NOVA";
let recognition = null, busy = false, speaking = false, handsFree = false, generation = 0, request = null;

const savePrefs = () => store.set(PREFS_KEY, JSON.stringify(prefs));
const saveMemory = () => { history = history.slice(-100); store.set(MEMORY_KEY, JSON.stringify({ summary, messages: history })); };

function toast(message) {
  const t = $("toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.classList.remove("show"), 3200);
}

function setMode(mode, label) {
  window.novaFace?.setMode(mode);
  $("statusText").textContent = label || { idle: "Ready", listening: "Listening", thinking: "Thinking", speaking: "Speaking" }[mode];
  $("micBtn").classList.toggle("active", mode !== "idle");
  $("micBtn").setAttribute("aria-label", mode === "idle" ? "Start listening" : "Stop");
}

function addMessage(text, role, extra) {
  const el = document.createElement("div");
  el.className = "msg" + (role === "user" ? " me" : "");
  el.dir = "auto";
  el.textContent = text;
  if (extra) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = extra.label;
    b.onclick = () => extra.run(el);
    el.appendChild(b);
  }
  $("messages").appendChild(el);
  $("messages").scrollTop = $("messages").scrollHeight;
  return el;
}
const replyMessage = text => addMessage(text, "assistant", { label: "Play", run: () => { stopAll(); speak(text, true); } });

function renderHistory() {
  $("messages").replaceChildren();
  history.slice(-40).forEach(m => m.role === "user" ? addMessage(m.content, "user") : replyMessage(m.content));
  $("starters").hidden = history.length > 0;
}

function enterVoice() {
  document.body.dataset.view = "voice";
  $("greeting").textContent = `Hey, I'm ${friend}.`;
  $("caption").textContent = history.length ? "Good to see you again." : "Tap the microphone and say hello.";
  renderHistory();
}

/* Speech output */
function finishSpeaking() {
  speaking = false;
  window.novaFace?.setLevel(0);
  setMode("idle");
  if (handsFree) listen();
}

function speak(text, force) {
  if (!force && !prefs.speak) return finishSpeaking();
  if (!window.novaSpeak) return finishSpeaking();
  speaking = true;
  setMode("thinking", "Preparing voice");
  window.novaSpeak(text, {
    voice: prefs.voice,
    speed: prefs.speed,
    onStatus: message => setMode("thinking", message),
    onStart: () => setMode("speaking"),
    onLevel: v => window.novaFace?.setLevel(v),
    onEnd: () => { if (speaking) finishSpeaking(); },
    onError: e => { console.warn(e); toast("Voice playback isn't available. You can still read the reply."); }
  });
}

function stopAll() {
  speaking = false;
  generation++;
  request?.abort();
  window.novaStopSpeaking?.();
  if (recognition) { const r = recognition; recognition = null; r.abort(); }
  window.novaFace?.setLevel(0);
  setMode("idle");
}

/* Replies: your own free Gemini key if set, otherwise this site's server. */
async function askGemini(key, signal) {
  const instructions = `You are ${friend}, a warm, honest AI friend. Reply in the language the user uses, naturally and concisely. Be supportive without encouraging unhealthy dependence, and say you are an AI when it matters. Never claim to remember anything not supplied. Never save passwords or highly sensitive information. Respect requests to forget.
Saved memory about the user:
${summary || "(nothing yet)"}
Return only JSON with two strings: "reply" (your answer) and "memory" (the saved memory, updated only with lasting facts the user clearly stated).`;
  let status = 0;
  for (const model of GEMINI_MODELS) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: history.slice(-20).map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
        generationConfig: { responseMimeType: "application/json" }
      })
    });
    const data = await res.json().catch(() => ({}));
    status = res.status;
    if (res.ok) {
      const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("").trim();
      try { return JSON.parse(text); } catch { return { reply: text }; }
    }
    if (![404, 429, 500, 503].includes(status)) {
      console.warn("Gemini error", status, data.error?.message);
      break;
    }
  }
  if (status === 429) throw new Error("You've reached the free limit for now. Try again later.");
  if ([400, 401, 403].includes(status)) throw new Error("Google didn't accept the request. Check your key in Settings.");
  throw new Error("The AI is busy. Please try again.");
}

async function askServer(signal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ friendName: friend, messages: history.slice(-20), memory: summary })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "To start talking, add your free AI key in Settings (top right).");
  return data;
}

/* Conversation */
async function send(text) {
  text = text.trim();
  if (!text || busy) return false;
  stopAll();
  const run = generation;
  busy = true;
  $("sendBtn").disabled = true;
  $("starters").hidden = true;
  history.push({ role: "user", content: text.slice(0, 4000) });
  saveMemory();
  const mine = addMessage(text, "user");
  const typing = addMessage("", "assistant");
  typing.classList.add("typing");
  typing.setAttribute("aria-label", `${friend} is typing`);
  typing.innerHTML = "<span></span><span></span><span></span>";
  $("caption").textContent = `You: “${text}”`;
  setMode("thinking");
  request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 35000);

  try {
    const key = store.get(API_KEY);
    const data = key ? await askGemini(key, request.signal) : await askServer(request.signal);
    if (!data.reply) throw new Error("The reply was empty. Please try again.");
    if (run !== generation) throw new DOMException("Stopped", "AbortError");
    if (typeof data.memory === "string") summary = data.memory.slice(0, 4000);
    const reply = data.reply.slice(0, 4000);
    history.push({ role: "assistant", content: reply });
    saveMemory();
    typing.remove();
    replyMessage(reply);
    $("caption").textContent = reply;
    speak(reply);
  } catch (error) {
    history.pop();
    saveMemory();
    typing.remove();
    const message = error.name === "AbortError" ? "Stopped before a reply arrived."
      : error instanceof TypeError ? "No connection. Check your internet and try again."
      : error.message;
    mine.remove();
    const failed = addMessage(text, "user", { label: "Try again", run: el => { if (!busy) { el.remove(); note.remove(); send(text); } } });
    const note = addMessage(message, "assistant");
    note.classList.add("error");
    $("caption").textContent = message;
    if (handsFree) setHandsFree(false);
    setMode("idle");
  } finally {
    clearTimeout(timeout);
    busy = false;
    $("sendBtn").disabled = false;
  }
  return true;
}

/* Speech input */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

function listen() {
  if (!Recognition) {
    setHandsFree(false);
    toast("Voice input isn't available in this browser. Try Chrome, or type instead.");
    openChat();
    return;
  }
  if (recognition || busy || document.body.dataset.view !== "voice" || $("settings").open || document.hidden) return;
  const r = recognition = new Recognition();
  let heard = "";
  r.lang = prefs.lang || navigator.language || "en-US";
  r.interimResults = true;
  r.onstart = () => setMode("listening");
  r.onresult = e => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) heard += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    $("caption").textContent = interim || heard;
  };
  r.onerror = e => {
    setHandsFree(false);
    if (e.error === "not-allowed") toast("Allow microphone access in your browser to talk.");
    else $("caption").textContent = "I couldn't hear anything. Tap the microphone to try again.";
  };
  r.onend = () => {
    if (recognition !== r) return;
    recognition = null;
    setMode("idle");
    if (heard.trim()) send(heard);
    else if (handsFree) { setHandsFree(false); $("caption").textContent = "Hands-free paused because it was quiet."; }
  };
  try { r.start(); } catch { recognition = null; toast("Couldn't start the microphone. Please try again."); }
}

function setHandsFree(on) {
  handsFree = on;
  $("handsFreeBtn").setAttribute("aria-pressed", String(on));
  $("modeNote").textContent = on ? "Hands-free is on. The mic reopens after each reply." : "Hands-free is off";
}

/* Interface */
const openChat = () => { $("chat").classList.add("open"); if (matchMedia("(min-width:900px)").matches) $("textInput").focus(); };
const closeChat = () => $("chat").classList.remove("open");

function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelectorAll("[data-theme-id]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themeId === prefs.theme)));
}

$("nameForm").onsubmit = e => {
  e.preventDefault();
  const name = $("friendName").value.trim();
  if (!name) return;
  friend = name;
  store.set(FRIEND_NAME_KEY, friend);
  enterVoice();
};
$("micBtn").onclick = () => {
  if (recognition || speaking || busy) { setHandsFree(false); stopAll(); }
  else listen();
};
$("handsFreeBtn").onclick = () => {
  setHandsFree(!handsFree);
  if (handsFree && !speaking && !busy) listen();
};
$("chatBtn").onclick = openChat;
$("chatClose").onclick = closeChat;
$("textForm").onsubmit = e => {
  e.preventDefault();
  if (busy) return;
  const value = $("textInput").value;
  $("textInput").value = "";
  send(value);
};
$("starters").onclick = e => { if (e.target.matches("button")) send(e.target.textContent); };
addEventListener("keydown", e => { if (e.key === "Escape") closeChat(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && recognition) { setHandsFree(false); stopAll(); } });

$("settingsBtn").onclick = () => {
  setHandsFree(false);
  if (recognition) stopAll();
  $("setName").value = friend;
  $("setKey").value = store.get(API_KEY) || "";
  $("setSpeak").checked = prefs.speak;
  $("setVoice").value = prefs.voice;
  $("setSpeed").value = prefs.speed;
  $("speedOut").textContent = `${prefs.speed}×`;
  $("setLang").value = prefs.lang;
  $("setMemory").value = summary;
  $("settings").showModal();
};
$("setName").onchange = e => {
  friend = e.target.value.trim() || friend;
  store.set(FRIEND_NAME_KEY, friend);
  $("greeting").textContent = `Hey, I'm ${friend}.`;
};
$("setKey").onchange = e => {
  const key = e.target.value.trim();
  if (key) store.set(API_KEY, key); else store.remove(API_KEY);
  toast(key ? "Key saved. Close Settings and say hello." : "Key removed.");
};
$("themes").onclick = e => { if (!e.target.dataset.themeId) return; prefs.theme = e.target.dataset.themeId; savePrefs(); applyTheme(); };
$("setSpeak").onchange = e => { prefs.speak = e.target.checked; savePrefs(); if (!prefs.speak && speaking) stopAll(); };
$("setVoice").onchange = e => { prefs.voice = e.target.value; savePrefs(); };
$("setSpeed").oninput = e => { prefs.speed = Number(e.target.value); $("speedOut").textContent = `${prefs.speed}×`; savePrefs(); };
$("setLang").onchange = e => { prefs.lang = e.target.value; savePrefs(); };
$("setMemory").onchange = e => { summary = e.target.value.trim(); saveMemory(); toast("Memory saved."); };
$("exportBtn").onclick = () => {
  if (!history.length) return toast("There's no conversation to download yet.");
  const text = history.map(m => `${m.role === "user" ? "You" : friend}: ${m.content}`).join("\n\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = "nova-chat.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$("clearBtn").onclick = () => {
  if (!confirm("Clear saved memory and chat history from this device? This can't be undone.")) return;
  stopAll();
  summary = "";
  history = [];
  store.remove(MEMORY_KEY);
  $("setMemory").value = "";
  renderHistory();
  $("caption").textContent = "Memory cleared. We can start fresh.";
  toast("Memory cleared.");
};

applyTheme();
if (store.get(FRIEND_NAME_KEY)?.trim()) enterVoice();
