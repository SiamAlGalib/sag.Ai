/* NOVA local voice engine.
 * "g_" voices are natural Gemini voices made by api/tts.js.
 * Kokoro runs in the visitor's browser (WebGPU when available, WASM otherwise)
 * and is the backup, followed by the device's built-in voice.
 */
(() => {
  let enginePromise = null;
  let activeAudio = null;
  let activeUrl = null;
  let speechToken = 0;
  let request = null;
  let levelTimer = null;

  // Reports how loud the voice is right now, so the face can move its mouth.
  function trackLevel(read, callbacks) {
    clearInterval(levelTimer);
    levelTimer = setInterval(() => callbacks.onLevel?.(read()), 60);
  }

  function stopPlayback() {
    clearInterval(levelTimer);
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.src = "";
      activeAudio = null;
    }
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
  }

  function stop() {
    speechToken++;
    request?.abort();
    stopPlayback();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  async function createEngine() {
    const { KokoroTTS } = await import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm");
    const model = "onnx-community/Kokoro-82M-v1.0-ONNX";

    if (navigator.gpu) {
      try {
        return {
          tts: await KokoroTTS.from_pretrained(model, { device: "webgpu", dtype: "fp32" }),
          mode: "GPU"
        };
      } catch (gpuError) {
        console.warn("NOVA: WebGPU voice initialization failed; trying WASM.", gpuError);
      }
    }

    return {
      tts: await KokoroTTS.from_pretrained(model, { device: "wasm", dtype: "q8" }),
      mode: "CPU"
    };
  }

  function getEngine() {
    if (!enginePromise) {
      enginePromise = createEngine().catch(error => {
        enginePromise = null;
        throw error;
      });
    }
    return enginePromise;
  }

  // Some browsers cut off long utterances, so speak a few sentences at a time.
  function chunks(text, max = 160) {
    const out = [];
    let cur = "";
    for (const sentence of text.match(/[^.!?।؟\n]+[.!?।؟\n]*|[.!?।؟\n]+/g) || [text]) {
      for (const word of (sentence.length > max ? sentence.split(/(?<= )/) : [sentence])) {
        if (cur && cur.length + word.length > max) { out.push(cur); cur = ""; }
        cur += word;
      }
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  // Don't read formatting marks or emoji aloud.
  const speakable = text => String(text || "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_#`~]+/g, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .replace(/[ \t]+/g, " ")
    .trim();

  function nativeFallback(text, callbacks, token) {
    if (!("speechSynthesis" in window)) {
      callbacks.onError?.(new Error("This browser has no supported speech engine."));
      callbacks.onEnd?.();
      return;
    }
    // Pick a voice language from the script, so Bangla, Hindi and Arabic are read correctly.
    const lang = /[\u0980-\u09FF]/.test(text) ? "bn-BD" : /[\u0900-\u097F]/.test(text) ? "hi-IN" : /[\u0600-\u06FF]/.test(text) ? "ar-SA" : "en-US";
    const voices = window.speechSynthesis.getVoices();
    if (lang !== "en-US" && voices.length && !voices.some(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2)))) {
      const name = { bn: "Bangla", hi: "Hindi", ar: "Arabic" }[lang.slice(0, 2)];
      callbacks.onNotice?.(`Your device has no ${name} voice. Add one in your phone's text-to-speech settings.`);
    }
    const parts = chunks(text);
    let started = false;
    const next = i => {
      const utterance = new SpeechSynthesisUtterance(parts[i]);
      utterance.rate = callbacks.speed || 1;
      utterance.lang = lang;
      utterance.onstart = () => {
        if (token !== speechToken || started) return;
        started = true;
        callbacks.onStart?.("Using your device's built-in voice");
        trackLevel(() => 0.2 + Math.random() * 0.6, callbacks);
      };
      utterance.onend = () => {
        if (token !== speechToken) return;
        if (i + 1 < parts.length) return next(i + 1);
        clearInterval(levelTimer);
        callbacks.onEnd?.();
      };
      utterance.onerror = event => {
        if (token !== speechToken) return;
        clearInterval(levelTimer);
        callbacks.onError?.(new Error(event.error || "Speech playback failed."));
        callbacks.onEnd?.();
      };
      window.speechSynthesis.speak(utterance);
    };
    next(0);
  }

  async function play(blob, samples, rate, label, callbacks, token) {
    activeUrl = URL.createObjectURL(blob);
    const audio = new Audio(activeUrl);
    activeAudio = audio;
    audio.playbackRate = callbacks.playbackRate || 1;

    await new Promise((resolve, reject) => {
      audio.onplaying = () => {
        callbacks.onStart?.(label);
        trackLevel(() => {
          const start = Math.floor(audio.currentTime * rate);
          const slice = samples.subarray(start, start + 1024);
          let sum = 0;
          for (const v of slice) sum += v * v;
          return slice.length ? Math.min(1, Math.sqrt(sum / slice.length) * 6) : 0;
        }, callbacks);
      };
      audio.onended = resolve;
      audio.onerror = () => reject(new Error("Voice playback failed."));
      audio.play().catch(reject);
    });

    clearInterval(levelTimer);
    if (token === speechToken) callbacks.onEnd?.();
  }

  // Natural voice made by the server (api/tts.js). Speaks English, Bangla, Hindi and Arabic.
  async function speakOnline(text, voice, callbacks, token) {
    request = new AbortController();
    const timeout = setTimeout(() => request?.abort(), 28000);
    let response, buffer;
    try {
      response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice }),
        signal: request.signal
      });
      if (!response.ok) throw new Error("Voice service returned " + response.status);
      buffer = await response.arrayBuffer();
    } finally {
      clearTimeout(timeout);
    }
    if (token !== speechToken) return;
    // 16-bit mono PCM after the 44-byte WAV header, scaled for the mouth movement.
    const pcm = new Int16Array(buffer, 44, Math.floor((buffer.byteLength - 44) / 2));
    const samples = Float32Array.from(pcm, v => v / 32768);
    const rate = new DataView(buffer).getUint32(24, true);
    await play(new Blob([buffer], { type: "audio/wav" }), samples, rate, "NOVA is speaking",
      { ...callbacks, playbackRate: callbacks.speed || 1 }, token);
  }

  // HD voice (Supertonic 3): also runs on the user's device, with a much larger download.
  const HD_URL = "https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/main";
  let hdPromise = null;

  async function createHdEngine() {
    const lib = await import("./supertonic.js");
    let loaded;
    try {
      if (!navigator.gpu) throw new Error("No WebGPU");
      loaded = await lib.loadTextToSpeech(HD_URL + "/onnx", { executionProviders: ["webgpu"] });
    } catch (gpuError) {
      console.warn("NOVA: HD voice on GPU failed; trying CPU.", gpuError);
      loaded = await lib.loadTextToSpeech(HD_URL + "/onnx", { executionProviders: ["wasm"] });
    }
    return { lib, tts: loaded.textToSpeech, styles: {} };
  }

  async function speakHd(text, name, callbacks, token) {
    hdPromise = hdPromise || createHdEngine().catch(error => { hdPromise = null; throw error; });
    const engine = await hdPromise;
    engine.styles[name] = engine.styles[name] || await engine.lib.loadVoiceStyle([HD_URL + "/voice_styles/" + name + ".json"]);
    if (token !== speechToken) return;
    const lang = /[\u0900-\u097F]/.test(text) ? "hi" : /[\u0600-\u06FF]/.test(text) ? "ar" : "en";
    const { wav } = await engine.tts.call(text, lang, engine.styles[name], 8, callbacks.speed || 1);
    if (token !== speechToken) return;
    const blob = new Blob([engine.lib.writeWavFile(wav, engine.tts.sampleRate)], { type: "audio/wav" });
    await play(blob, Float32Array.from(wav), engine.tts.sampleRate, "NOVA is speaking · HD voice", callbacks, token);
  }

  window.novaStopSpeaking = stop;

  window.novaSpeak = async (text, callbacks = {}) => {
    stop();
    const token = speechToken;
    const cleanText = speakable(text);
    if (!cleanText) { callbacks.onEnd?.(); return; }

    let voice = callbacks.voice || "af_heart";
    if (voice.startsWith("g_")) {
      try {
        callbacks.onStatus?.("Preparing NOVA's voice…");
        await speakOnline(cleanText, voice.slice(2), callbacks, token);
        return;
      } catch (error) {
        if (token !== speechToken) return;
        console.warn("NOVA: natural voice unavailable; using a backup voice.", error);
        stopPlayback();
        voice = voice === "g_Puck" ? "am_michael" : "af_heart";
      }
    }

    // The HD model has no Bangla, so Bangla goes to the device voice below.
    if (voice.startsWith("hd_")) {
      const name = voice.slice(3);
      if (!/[\u0980-\u09FF]/.test(cleanText)) {
        try {
          callbacks.onStatus?.("Preparing HD voice. The first time downloads about 400 MB…");
          await speakHd(cleanText, name, callbacks, token);
          return;
        } catch (error) {
          if (token !== speechToken) return;
          console.warn("NOVA: HD voice unavailable; using the standard voice.", error);
          stopPlayback();
        }
      }
      voice = name === "M1" ? "am_michael" : "af_heart";
    }

    // Kokoro's model here speaks English only; use the device voice for other scripts.
    if (voice === "device" || /[\u0600-\u06FF\u0900-\u09FF]/.test(cleanText)) {
      nativeFallback(cleanText, callbacks, token);
      return;
    }

    try {
      callbacks.onStatus?.("Preparing NOVA's on-device voice…");
      const { tts, mode } = await getEngine();
      if (token !== speechToken) return;

      callbacks.onStatus?.("Generating voice on your device (" + mode + ")…");
      const result = await tts.generate(cleanText, { voice, speed: callbacks.speed || 1 });
      if (token !== speechToken) return;

      await play(result.toBlob(), result.audio, result.sampling_rate, "NOVA is speaking · local " + mode + " voice", callbacks, token);
    } catch (error) {
      if (token !== speechToken) return;
      clearInterval(levelTimer);
      console.warn("NOVA: local voice unavailable; using built-in speech fallback.", error);
      stopPlayback();
      callbacks.onStatus?.("Local voice unavailable. Switching to your browser's built-in voice…");
      nativeFallback(cleanText, callbacks, token);
    }
  };
})();
