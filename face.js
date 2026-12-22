/* The companion's face: a friendly robot with a glowing visor, LED eyes and an equalizer mouth. */
(() => {
  const canvas = document.getElementById("face");
  const ctx = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let mode = "idle", level = 0, open = 0, energy = 0, nextBlink = 2000, look = { x: 0, y: 0 }, gaze = { x: 0, y: 0 };
  let movedAt = -1e9, tappedAt = -1e9;
  let talk = 0; // 0 = quiet, 1 = talking; eased so gestures start and stop smoothly

  window.novaFace = { setMode: m => { mode = m; }, setLevel: v => { level = v; } };
  addEventListener("pointermove", e => {
    movedAt = performance.now();
    look = { x: (e.clientX / innerWidth - 0.5) * 2, y: (e.clientY / innerHeight - 0.5) * 2 };
  });

  canvas.addEventListener("pointerdown", () => { tappedAt = performance.now(); });

  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  function rgb(c) {
    const m = c.match(/#?([0-9a-f]{6})/i);
    if (m) { const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
    const q = c.match(/\d+/g);
    return q ? q.slice(0, 3).map(Number) : [200, 180, 255];
  }
  function mix(c, target, t, alpha = 1) {
    const a = rgb(c), b = rgb(target);
    return `rgba(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")},${alpha})`;
  }
  const ease = (cur, to, k) => cur + (to - cur) * k;
  // Rounded rectangle path (x, y = top left).
  function rr(x, y, w, h, rad) {
    rad = Math.min(rad, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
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
    energy = ease(energy, target, 0.06);
    open = ease(open, mode === "speaking" ? level : 0, 0.35);
    talk = ease(talk, mode === "speaking" && !calm.matches ? 1 : 0, 0.07);
    // Talking style: nod on the words, sway and tilt slowly.
    const nod = (Math.sin(t * 5.2) * 0.018 + open * 0.05) * talk;
    const sway = Math.sin(t * 1.3) * 0.05 * talk;
    const tilt = (Math.sin(t * 1.9) * 0.05 + Math.sin(t * 3.1) * 0.02) * talk;
    // Look around on its own when the pointer has been still for a while.
    const aim = now - movedAt > 4000 ? { x: Math.sin(t * 0.7) * 0.9, y: Math.sin(t * 0.43) * 0.5 } : look;
    gaze.x = ease(gaze.x, aim.x, 0.08);
    gaze.y = ease(gaze.y, aim.y, 0.08);
    // A tap makes it jump and wiggle for under a second.
    const tap = calm.matches ? 1 : Math.min(1, (now - tappedAt) / 800);
    const hop = Math.sin(tap * Math.PI);
    const wiggle = Math.sin(tap * Math.PI * 6) * (1 - tap) * 0.12;

    const thinking = mode === "thinking", listening = mode === "listening", speaking = mode === "speaking";
    const float = Math.sin(t * 1.5) * 5;
    const cx = w / 2, cy = h / 2 + float + 6;
    const r = Math.max(40, Math.min(w, h, 460) * 0.34);
    const a = css("--face");
    const led = mix(a, "#ffffff", 0.3);
    const ledCore = mix(a, "#ffffff", 0.75);
    const blur = k => r * k * dpr;

    // Glow behind the robot.
    const glow = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, Math.max(r * 0.7, Math.min(r * (1.7 + energy * 0.25), cx, w - cx, cy, h - cy)));
    glow.addColorStop(0, mix(a, "#ffffff", 0.1, 0.42 + energy * 0.18));
    glow.addColorStop(1, mix(a, "#ffffff", 0.1, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Shadow on the floor.
    const ss = 1 - float / 90;
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 1.12 - float, r * 0.7 * ss, r * 0.075 * ss, 0, 0, Math.PI * 2);
    ctx.fill();

    // Listening rings.
    if (listening && !calm.matches) {
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.55 + i / 3) % 1;
        ctx.globalAlpha = (1 - p) * 0.5;
        ctx.strokeStyle = led;
        ctx.lineWidth = 2.5;
        const k = 1.06 + p * 0.4;
        rr(cx - r * 0.95 * k, cy - r * 0.8 * k, r * 1.9 * k, r * 1.6 * k, r * 0.4 * k);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Hands come up and gesture while talking, taking turns.
    if (talk > 0.02) {
      for (const side of [-1, 1]) {
        const beat = Math.max(0, Math.sin(t * 2.4 + (side > 0 ? Math.PI : 0)));
        ctx.save();
        ctx.globalAlpha = talk;
        ctx.translate(cx + side * r * (1.23 + beat * 0.04), cy + r * (0.95 - 0.35 * talk - beat * 0.3 - open * 0.08));
        ctx.rotate(side * (0.25 + beat * 0.45) + Math.sin(t * 6 + side) * 0.1 * beat);
        ctx.fillStyle = "#2a2c39";
        ctx.strokeStyle = led;
        ctx.lineWidth = Math.max(1.5, r * 0.02);
        rr(-r * 0.11, -r * 0.13, r * 0.22, r * 0.27, r * 0.1);
        ctx.fill();
        ctx.stroke();
        // Thumb.
        rr(-side * r * 0.16 - r * 0.04, -r * 0.05, r * 0.08, r * 0.15, r * 0.04);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Everything below is drawn around the head's centre, with a slight tilt toward the pointer.
    ctx.save();
    ctx.translate(cx + sway * r, cy - hop * r * 0.18 + nod * r);
    ctx.rotate((thinking ? Math.sin(t * 1.6) * 0.03 : gaze.x * 0.035) + wiggle + tilt);

    // Antenna.
    ctx.strokeStyle = "#2a2c38";
    ctx.lineWidth = r * 0.05;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.78);
    ctx.lineTo(0, -r * 1.0);
    ctx.stroke();
    const pulse = 0.65 + Math.sin(t * (speaking ? 9 : 3)) * 0.35 * (0.4 + energy);
    ctx.shadowColor = led;
    ctx.shadowBlur = blur(0.2) * pulse;
    ctx.fillStyle = mix(led, "#ffffff", 0.2 * pulse);
    ctx.beginPath();
    ctx.arc(0, -r * 1.07, r * 0.075, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Radio waves from the antenna: faster while talking or listening.
    if (!calm.matches) {
      ctx.strokeStyle = led;
      ctx.lineWidth = Math.max(1.5, r * 0.018);
      for (let i = 0; i < 3; i++) {
        const p = (t * (speaking || listening ? 1.1 : 0.45) + i / 3) % 1;
        ctx.globalAlpha = (1 - p) * (0.35 + energy * 0.5);
        for (const angle of [0, Math.PI]) {
          ctx.beginPath();
          ctx.arc(0, -r * 1.07, r * (0.14 + p * 0.42), angle - 0.6, angle + 0.6);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // Ear pods.
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(0, -r * 0.2, 0, r * 0.2);
      g.addColorStop(0, "#3d4050");
      g.addColorStop(1, "#171821");
      ctx.fillStyle = g;
      rr(side < 0 ? -r * 1.08 : r * 0.9, -r * 0.2, r * 0.18, r * 0.42, r * 0.07);
      ctx.fill();
      ctx.fillStyle = led;
      ctx.globalAlpha = 0.6 + energy * 0.3;
      rr(side < 0 ? -r * 1.04 : r * 0.96, -r * 0.1, r * 0.06, r * 0.22, r * 0.03);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Head: dark metal.
    const head = ctx.createLinearGradient(-r, -r * 0.8, r * 0.9, r * 0.8);
    head.addColorStop(0, "#565a6d");
    head.addColorStop(0.45, "#2a2c39");
    head.addColorStop(1, "#111219");
    ctx.fillStyle = head;
    rr(-r * 0.95, -r * 0.8, r * 1.9, r * 1.6, r * 0.4);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 2;
    ctx.stroke();
    // Soft sheen along the top.
    ctx.save();
    rr(-r * 0.95, -r * 0.8, r * 1.9, r * 1.6, r * 0.4);
    ctx.clip();
    const sheen = ctx.createLinearGradient(0, -r * 0.8, 0, -r * 0.1);
    sheen.addColorStop(0, "rgba(255,255,255,0.22)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(-r, -r * 0.8, r * 2, r * 0.8);
    ctx.restore();

    // Visor screen.
    const vx = -r * 0.81, vy = -r * 0.62, vw = r * 1.62, vh = r * 0.78;
    const vg = ctx.createLinearGradient(0, vy, 0, vy + vh);
    vg.addColorStop(0, "#07080d");
    vg.addColorStop(1, "#151822");
    ctx.fillStyle = vg;
    rr(vx, vy, vw, vh, r * 0.26);
    ctx.fill();
    ctx.save();
    rr(vx, vy, vw, vh, r * 0.26);
    ctx.clip();
    // Faint scan lines and a glass reflection.
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    for (let y = vy; y < vy + vh; y += 5) ctx.fillRect(vx, y, vw, 1.5);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.beginPath();
    ctx.moveTo(vx, vy);
    ctx.lineTo(vx + vw * 0.55, vy);
    ctx.lineTo(vx + vw * 0.3, vy + vh);
    ctx.lineTo(vx, vy + vh);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = mix(a, "#ffffff", 0.2, 0.55);
    ctx.lineWidth = 2;
    rr(vx, vy, vw, vh, r * 0.26);
    ctx.stroke();

    // Eyes: glowing LED shapes.
    let blink = 1;
    if (now > nextBlink && !calm.matches) {
      const p = (now - nextBlink) / 160;
      if (p >= 1) nextBlink = now + 2200 + Math.random() * 3500;
      else blink = Math.abs(p * 2 - 1);
    }
    const gx = thinking ? Math.sin(t * 2.2) * r * 0.05 + r * 0.03 : gaze.x * r * 0.05;
    const gy = thinking ? -r * 0.04 : gaze.y * r * 0.035;
    const eyeW = r * 0.2, baseH = r * (listening ? 0.36 : 0.3);
    const vcy = vy + vh / 2;
    // Now and then while talking, the eyes curve into a happy ^ ^.
    const happy = speaking && talk > 0.5 && t % 4.5 > 3.6;
    for (const side of [-1, 1]) {
      if (happy) {
        ctx.shadowColor = led;
        ctx.shadowBlur = blur(0.16);
        ctx.strokeStyle = led;
        ctx.lineWidth = r * 0.075;
        ctx.beginPath();
        ctx.arc(side * r * 0.33 + gx, vcy + gy + r * 0.06, r * 0.11, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        ctx.shadowBlur = 0;
        continue;
      }
      const sh = thinking && side === 1 ? 0.7 : 1;
      const eh = Math.max(baseH * sh * Math.max(blink, 0.08), r * 0.03);
      const ex = side * r * 0.33 + gx - eyeW / 2, ey = vcy + gy - eh / 2;
      ctx.shadowColor = led;
      ctx.shadowBlur = blur(0.16);
      ctx.fillStyle = led;
      rr(ex, ey, eyeW, eh, eyeW * 0.46);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = ledCore;
      rr(ex + eyeW * 0.2, ey + eh * 0.14, eyeW * 0.6, eh * 0.38, eyeW * 0.28);
      ctx.fill();
    }

    // Cheek lights.
    for (const side of [-1, 1]) {
      ctx.shadowColor = "rgba(255,110,150,0.9)";
      ctx.shadowBlur = blur(0.08);
      ctx.fillStyle = `rgba(255,120,160,${0.55 + open * 0.3})`;
      ctx.beginPath();
      ctx.arc(side * r * 0.68, r * 0.42, r * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    // Mouth: a row of LED bars that smile when quiet and dance when talking.
    const n = 7, gap = r * 0.105, barW = r * 0.062;
    ctx.shadowColor = led;
    ctx.shadowBlur = blur(0.07);
    ctx.fillStyle = led;
    for (let i = 0; i < n; i++) {
      const d = (i - (n - 1) / 2) / ((n - 1) / 2);
      let bh;
      if (speaking || open > 0.04) bh = r * (0.04 + open * 0.24 * (0.35 + 0.65 * Math.abs(Math.sin(t * 9 + i * 1.7))));
      else if (thinking) bh = r * (0.04 + 0.05 * (Math.sin(t * 5 - i * 0.9) + 1));
      else if (listening) bh = r * (0.045 + 0.02 * Math.sin(t * 3 + i * 0.8));
      else bh = r * 0.045;
      const curve = (1 - d * d) * r * 0.05 + r * 0.45 - (open > 0.04 ? 0 : 0);
      rr((i - (n - 1) / 2) * gap - barW / 2, curve - bh / 2 + r * 0.02, barW, bh, barW / 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    ctx.restore();
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
