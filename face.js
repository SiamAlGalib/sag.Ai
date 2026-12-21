/* The companion's face: a soft shape that breathes, blinks, listens and talks. */
(() => {
  const canvas = document.getElementById("face");
  const ctx = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let mode = "idle", level = 0, open = 0, energy = 0, nextBlink = 2000, look = { x: 0, y: 0 };

  window.novaFace = { setMode: m => { mode = m; }, setLevel: v => { level = v; } };
  addEventListener("pointermove", e => {
    look = { x: (e.clientX / innerWidth - 0.5) * 2, y: (e.clientY / innerHeight - 0.5) * 2 };
  });

  const color = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function blob(cx, cy, r, t, wobble, phase) {
    ctx.beginPath();
    for (let i = 0; i <= 90; i++) {
      const a = (i / 90) * Math.PI * 2;
      const k = 1 + wobble * (Math.sin(a * 3 + t * 1.3 + phase) * 0.6 + Math.sin(a * 5 - t * 0.9 + phase) * 0.4);
      ctx.lineTo(cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k);
    }
    ctx.closePath();
  }

  function draw(now) {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const t = calm.matches ? 0 : now / 1000;
    const target = { idle: 0.2, listening: 0.6, thinking: 0.4, speaking: 0.8 }[mode] ?? 0.2;
    energy += (target - energy) * 0.06;
    open += ((mode === "speaking" ? level : 0) - open) * 0.35;

    const cx = w / 2, cy = h / 2 + Math.sin(t * 1.4) * 4;
    const r = Math.max(40, Math.min(w, h, 460) * 0.34) * (1 + Math.sin(t * 1.4) * 0.012 + open * 0.05);
    const a = color("--face"), b = color("--face2"), ink = color("--eye");

    if (mode === "listening" && !calm.matches) {
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.55 + i / 3) % 1;
        ctx.globalAlpha = (1 - p) * 0.45;
        ctx.strokeStyle = a;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r * (1.05 + p * 0.4), 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 0.28;
    ctx.fillStyle = b;
    blob(cx, cy, r * 1.14, t * 0.7, 0.03 + energy * 0.05, 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    blob(cx, cy, r, t, 0.012 + energy * 0.035, 0);
    ctx.fill();

    let blink = 1;
    if (now > nextBlink && !calm.matches) {
      const p = (now - nextBlink) / 160;
      if (p >= 1) nextBlink = now + 2200 + Math.random() * 3500;
      else blink = Math.abs(p * 2 - 1);
    }
    const thinking = mode === "thinking";
    const gx = (thinking ? Math.sin(t * 2.4) * 0.09 : look.x * 0.05) * r;
    const gy = (thinking ? -0.11 : look.y * 0.04) * r;
    const eyeH = r * (mode === "listening" ? 0.15 : 0.125) * Math.max(blink, 0.08);

    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    for (const side of [-1, 1]) {
      const x = cx + side * r * 0.32 + gx, y = cy - r * 0.08 + gy;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.075, eyeH, 0, 0, Math.PI * 2);
      ctx.fill();
      if (blink > 0.6) {
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(x + r * 0.022, y - eyeH * 0.4, r * 0.022, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink;
      }
    }

    const mx = cx + gx * 0.5, my = cy + r * 0.24 + gy * 0.4;
    ctx.lineWidth = Math.max(3, r * 0.035);
    ctx.lineCap = "round";
    ctx.beginPath();
    if (open > 0.04) {
      ctx.ellipse(mx, my + r * 0.02, r * (0.11 + open * 0.04), r * (0.025 + open * 0.13), 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (thinking) {
      ctx.moveTo(mx - r * 0.08, my);
      ctx.lineTo(mx + r * 0.08, my);
      ctx.stroke();
    } else {
      ctx.arc(mx, my - r * 0.08, r * 0.17, Math.PI * 0.25, Math.PI * 0.75);
      ctx.stroke();
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
