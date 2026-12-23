/* The companion's presence: a short sound wave that moves with the conversation. */
(() => {
  const canvas = document.getElementById("face");
  const ctx = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  // Bar heights, relative to the tallest.
  const BARS = [0.1, 0.19, 0.41, 1, 0.56, 0.39, 0.56, 1, 0.41, 0.19, 0.1];
  let mode = "idle", level = 0, open = 0, move = 0;

  window.novaFace = { setMode: m => { mode = m; }, setLevel: v => { level = v; } };

  function draw(now) {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const t = calm.matches ? 0 : now / 1000;
    const target = calm.matches ? 0 : { idle: 0.08, listening: 0.3, thinking: 0.35, speaking: 0.25 }[mode] ?? 0.08;
    move += (target - move) * 0.08;
    open += ((mode === "speaking" ? Math.min(1, level) : 0) - open) * 0.35;

    // Short and centred: at most 260px wide and about 110px tall.
    const step = Math.min(w / 14, h / 6, 24);
    const max = step * 4.6;
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--text").trim();
    ctx.lineWidth = step * 0.48;
    ctx.lineCap = "round";
    BARS.forEach((base, i) => {
      const phase = mode === "thinking" ? t * 6 - i * 0.7 : t * (mode === "idle" ? 2 : 8) + i * 1.7;
      const swing = 1 + Math.sin(phase) * move + open * 0.5 * Math.abs(Math.sin(t * 11 + i * 2.3));
      const bh = Math.max(1, Math.min(max * 1.3, base * max * swing));
      const x = w / 2 + (i - (BARS.length - 1) / 2) * step;
      ctx.beginPath();
      ctx.moveTo(x, h / 2 - bh / 2);
      ctx.lineTo(x, h / 2 + bh / 2);
      ctx.stroke();
    });
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
