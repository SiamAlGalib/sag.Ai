const $ = id => document.getElementById(id);
const MEMORY_KEY = "nova:memory:v1";
const FRIEND_NAME_KEY = "nova:friend-name:v1";
const PREFS_KEY = "nova:prefs:v1";

// Delete any key saved by an earlier version.
try { localStorage.removeItem("nova:gemini-key:v1"); } catch {}

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch (e) { console.warn("NOVA could not save.", e); } },
  remove(key) { try { localStorage.removeItem(key); } catch {} }
};
function readJSON(key) { try { return JSON.parse(store.get(key) || "null"); } catch { return null; } }

const prefs = Object.assign({ theme: "dusk", speak: true, voice: "af_heart", speed: 1, lang: "" }, readJSON(PREFS_KEY));
// Two voices only, both made on the user's device. Map older choices onto them.
if (!["af_heart", "am_michael", "hd_F1", "hd_M1"].includes(prefs.voice)) {
  prefs.voice = /^(am_|bm_|g_Puck)/.test(prefs.voice) ? "am_michael" : "af_heart";
  store.set(PREFS_KEY, JSON.stringify(prefs));
}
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
  document.body.dataset.mode = mode;
  $("statusText").textContent = label || { idle: "Ready", listening: "Listening", thinking: "Processing", speaking: "Speaking" }[mode];
  $("micBtn").classList.toggle("active", mode !== "idle");
  $("micBtn").setAttribute("aria-label", mode === "idle" ? "Start listening" : "Stop");
  if (mode !== "speaking") stopBargeIn();
  updateWakeLock();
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
const replyMessage = text => addMessage(text, "assistant", { label: "Play", run: () => { if (busy) return; stopAll(); speak(text, true); } });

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

/* Keep the screen on during a conversation: browsers can't use the mic once it's off. */
let wakeLock = null, wakePending = false;
async function updateWakeLock() {
  const wanted = () => !document.hidden && (handsFree || recognition || speaking || busy);
  if (!navigator.wakeLock || wakePending) return;
  if (!wanted()) { wakeLock?.release().catch(() => {}); wakeLock = null; return; }
  if (wakeLock && !wakeLock.released) return;
  wakePending = true;
  try { wakeLock = await navigator.wakeLock.request("screen"); } catch {}
  wakePending = false;
  if (!wanted()) { wakeLock?.release().catch(() => {}); wakeLock = null; }
}

/* Talk over the reply to stop it (hands-free only). Echo cancellation keeps
   NOVA's own voice from counting, and only a sustained louder sound does. */
let barge = null, audioContext = null;
async function startBargeIn() {
  stopBargeIn();
  if (!handsFree || !Recognition || !navigator.mediaDevices?.getUserMedia) return;
  const session = barge = {};
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (barge !== session) return stream.getTracks().forEach(t => t.stop());
    session.stream = stream;
    audioContext = audioContext || new AudioContext();
    await audioContext.resume();
    if (barge !== session) return;
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    session.source = audioContext.createMediaStreamSource(stream);
    session.source.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    let loud = 0, ticks = 0;
    session.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      const level = Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
      loud = level > 0.06 ? loud + 1 : 0;
      // Skip the first half second while echo cancellation settles.
      if (++ticks > 10 && loud >= 5) { stopAll(); listen(); }
    }, 50);
  } catch (error) {
    console.warn("NOVA: talk-to-interrupt is unavailable.", error);
  }
}
function stopBargeIn() {
  if (!barge) return;
  clearInterval(barge.timer);
  barge.source?.disconnect();
  barge.stream?.getTracks().forEach(t => t.stop());
  barge = null;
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
  setMode("thinking");
  window.novaSpeak(text, {
    voice: prefs.voice,
    speed: prefs.speed,
    onStatus: () => setMode("thinking"),
    onStart: () => { setMode("speaking"); startBargeIn(); },
    onLevel: v => window.novaFace?.setLevel(v),
    onNotice: toast,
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

/* Replies come from this site's server, which holds the AI key. */
async function askServer(signal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ friendName: friend, messages: history.slice(-20), memory: summary, lang: prefs.lang, now: new Date().toString().slice(0, 33) })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Chat isn't available right now. Please try again later.");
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
  const entry = { role: "user", content: text.slice(0, 4000) };
  history.push(entry);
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
    const data = await askServer(request.signal);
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
    // The chat was cleared while we waited: nothing to restore.
    if (!history.includes(entry)) return false;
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
    if (handsFree && !speaking) listen();
  }
  return true;
}

/* Speech input */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let quietSince = 0, micErrors = 0;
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
  let quiet = false;
  r.onstart = () => { if (recognition === r) setMode("listening"); };
  r.onresult = e => {
    let interim = "";
    micErrors = 0;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) heard += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    $("caption").textContent = interim || heard;
  };
  r.onerror = e => {
    // Ignore a session we already stopped ourselves.
    if (recognition !== r) return;
    // Silence isn't a failure in hands-free: keep listening.
    if (handsFree && ["no-speech", "aborted", "audio-capture", "network"].includes(e.error) && ++micErrors < 5) { quiet = true; return; }
    setHandsFree(false);
    if (e.error === "not-allowed") toast("Allow microphone access in your browser to talk.");
    else $("caption").textContent = "I couldn't hear anything. Tap the microphone to try again.";
  };
  r.onend = () => {
    if (recognition !== r) return;
    recognition = null;
    if (heard.trim()) { quietSince = 0; setMode("idle"); send(heard); return; }
    quietSince = quietSince || Date.now();
    // Listen again, but give up after 3 quiet minutes to save battery.
    if (handsFree && Date.now() - quietSince < 180000) { setTimeout(listen, quiet ? 250 : 800); return; }
    if (handsFree) { setHandsFree(false); $("caption").textContent = "Hands-free paused because it was quiet."; }
    setMode("idle");
  };
  try { r.start(); } catch {
    recognition = null;
    if (handsFree && ++micErrors < 5) setTimeout(listen, 500);
    else { setHandsFree(false); toast("Couldn't start the microphone. Please try again."); }
  }
}

function setHandsFree(on) {
  handsFree = on;
  quietSince = 0;
  micErrors = 0;
  if (on) { audioContext = audioContext || new AudioContext(); audioContext.resume(); }
  else stopBargeIn();
  updateWakeLock();
  $("handsFreeBtn").setAttribute("aria-pressed", String(on));
  $("modeNote").textContent = on ? "Hands-free is on. Talk any time, even while I'm answering." : "Hands-free is off";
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
  if (recognition || speaking || busy || handsFree) { setHandsFree(false); stopAll(); }
  else { setHandsFree(true); listen(); }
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
document.addEventListener("visibilitychange", () => {
  // The mic stops when the page is hidden; hands-free picks up again on return.
  if (document.hidden) {
    stopBargeIn();
    if (recognition) { const r = recognition; recognition = null; r.abort(); setMode("idle"); }
  } else {
    updateWakeLock();
    if (handsFree && !speaking && !busy) { quietSince = 0; listen(); }
  }
});

$("settingsBtn").onclick = () => {
  setHandsFree(false);
  if (recognition) stopAll();
  $("setName").value = friend;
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
