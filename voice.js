/* NOVA local voice engine.
 * Kokoro runs in the visitor's browser (WebGPU when available, WASM otherwise).
 * No generated audio is uploaded to the server.
 */
(() => {
  let enginePromise = null;
  let activeAudio = null;
  let activeUrl = null;
  let speechToken = 0;

  function stop() {
    speechToken++;
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.src = "";
      activeAudio = null;
    }
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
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

  function nativeFallback(text, callbacks, token) {
    if (!("speechSynthesis" in window)) {
      callbacks.onError?.(new Error("This browser has no supported speech engine."));
      callbacks.onEnd?.();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.onstart = () => {
      if (token === speechToken) callbacks.onStart?.("Using your device's built-in voice");
    };
    utterance.onend = () => {
      if (token === speechToken) callbacks.onEnd?.();
    };
    utterance.onerror = event => {
      if (token === speechToken) {
        callbacks.onError?.(new Error(event.error || "Speech playback failed."));
        callbacks.onEnd?.();
      }
    };
    window.speechSynthesis.speak(utterance);
  }

  window.novaStopSpeaking = stop;

  window.novaSpeak = async (text, callbacks = {}) => {
    stop();
    const token = speechToken;
    const cleanText = String(text || "").trim();
    if (!cleanText) return;

    try {
      callbacks.onStatus?.("Preparing NOVA's on-device voice…");
      const { tts, mode } = await getEngine();
      if (token !== speechToken) return;

      callbacks.onStatus?.("Generating voice on your device (" + mode + ")…");
      const result = await tts.generate(cleanText, { voice: "af_heart", speed: 1 });
      if (token !== speechToken) return;

      const blob = result.toBlob();
      activeUrl = URL.createObjectURL(blob);
      const audio = new Audio(activeUrl);
      activeAudio = audio;

      await new Promise((resolve, reject) => {
        audio.onplaying = () => callbacks.onStart?.("NOVA is speaking · local " + mode + " voice");
        audio.onended = resolve;
        audio.onerror = () => reject(new Error("Local voice playback failed."));
        audio.play().catch(reject);
      });

      if (token === speechToken) callbacks.onEnd?.();
    } catch (error) {
      if (token !== speechToken) return;
      console.warn("NOVA: local voice unavailable; using built-in speech fallback.", error);
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      activeUrl = null;
      activeAudio = null;
      callbacks.onStatus?.("Local voice unavailable. Switching to your browser's built-in voice…");
      nativeFallback(cleanText, callbacks, token);
    }
  };
})();
