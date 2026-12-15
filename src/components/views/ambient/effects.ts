import { clamp, rand, smoothCurve, TAU, type Effect, type Pt } from './core';

export type VisualMode =
  | 'circular' | 'cassette' | 'galaxy' | 'bars' | 'aurora'
  | 'pulse' | 'led' | 'fire' | 'sakura' | 'ocean';

const ADD = 'lighter';

/** Vòng sóng ngoài lan ra từ tâm. */
interface Ring { r: number; a: number; w: number }

function stepRings(ctx: CanvasRenderingContext2D, rings: Ring[], dt: number, speed: number, color: (i: number) => string) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const ring = rings[i];
    ring.r += dt * speed;
    ring.a -= dt * 1.3;
    if (ring.a <= 0.02) { rings.splice(i, 1); continue; }
    ctx.globalAlpha = ring.a;
    ctx.strokeStyle = color(i);
    ctx.lineWidth = ring.w;
    ctx.beginPath();
    ctx.arc(0, 0, ring.r, 0, TAU);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ───────────────────────── Đĩa than 3D ─────────────────────────
function circular(): Effect {
  const orbit = Array.from({ length: 30 }, (_, i) => ({
    a: (i / 30) * TAU, s: rand(0.2, 0.55) * (Math.random() < 0.5 ? -1 : 1), o: Math.random(),
  }));
  const rings: Ring[] = [];
  let rot = 0;
  return {
    trail: 0.35,
    draw(ctx, { w, h, a, pal, t, dt, anchor }) {
      const c = anchor ?? { x: w / 2, y: h / 2, r: Math.min(w, h) * 0.18 };
      const r = c.r;
      rot += dt * (0.12 + a.level * 0.7);
      if (a.beat) rings.push({ r: r + 6, a: 0.7, w: 2 + a.kick * 3 });
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.globalCompositeOperation = ADD;

      const haloR = r * (1.95 + a.kick * 0.55);
      const halo = ctx.createRadialGradient(0, 0, r * 0.85, 0, 0, haloR);
      halo.addColorStop(0, pal.c(0, 0.38 + a.kick * 0.32));
      halo.addColorStop(0.55, pal.c(1, 0.1 + a.level * 0.12));
      halo.addColorStop(1, pal.c(2, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, TAU);
      ctx.fill();

      // Thanh phổ đối xứng, trầm ở đáy đĩa và treble ở đỉnh.
      const N = 108;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2.4, (TAU * (r + 8) / N) * 0.52);
      for (let i = 0; i < N; i++) {
        const ang = (i / N) * TAU - Math.PI / 2 + rot * 0.15;
        const u = Math.abs(i - N / 2) / (N / 2);
        const v = a.at(u * 0.94);
        const len = 3 + v * r * 0.5 + a.kick * 5;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        ctx.strokeStyle = pal.mix(u * 2 - 1, 0.55 + v * 0.45, 52 + v * 20);
        ctx.beginPath();
        ctx.moveTo(cos * (r + 8), sin * (r + 8));
        ctx.lineTo(cos * (r + 8 + len), sin * (r + 8 + len));
        ctx.stroke();
      }

      // Đường viền phổ mềm bao ngoài các thanh.
      const M = 72;
      const pts: Pt[] = [];
      for (let i = 0; i < M; i++) {
        const ang = (i / M) * TAU - Math.PI / 2 + rot * 0.15;
        const u = Math.abs(i - M / 2) / (M / 2);
        const rad = r + 14 + a.at(u * 0.94) * r * 0.56 + a.kick * 5;
        pts.push({ x: Math.cos(ang) * rad, y: Math.sin(ang) * rad });
      }
      ctx.beginPath();
      smoothCurve(ctx, pts, true);
      ctx.shadowColor = pal.c(0, 0.9);
      ctx.shadowBlur = 16;
      ctx.strokeStyle = pal.c(2, 0.85, 14);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Vòng đứt nét quay quanh đĩa.
      ctx.save();
      ctx.rotate(-rot * 0.5);
      ctx.setLineDash([2, 13]);
      ctx.lineDashOffset = -t * 6;
      ctx.strokeStyle = pal.c(1, 0.2 + a.level * 0.5, 12);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.78 + a.kick * 8, 0, TAU);
      ctx.stroke();
      ctx.restore();

      stepRings(ctx, rings, dt, 190, (i) => (i % 2 ? pal.c(2, 1, 10) : pal.c(0, 1, 10)));

      // Hạt sáng quay quanh, nở ra khi có treble.
      for (const p of orbit) {
        const ang = p.a + t * p.s * 0.35;
        const rad = r * (1.4 + 0.5 * Math.sin(t * 0.5 + p.o * 6)) + a.treble * 26;
        ctx.fillStyle = pal.c(p.o > 0.5 ? 1 : 2, 0.45 + a.treble * 0.5, 22);
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * rad, Math.sin(ang) * rad, 1.4 + a.treble * 2.8 * p.o, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

// ───────────────────────── Dải Ngân Hà ─────────────────────────
interface Star { arm: number; d: number; off: number; size: number; tone: number; tw: number }
interface Meteor { x: number; y: number; vx: number; vy: number; life: number }

function galaxy(): Effect {
  const stars: Star[] = [];
  for (let i = 0; i < 3000; i++) {
    const d = Math.pow(Math.random(), 0.85);
    stars.push({
      arm: Math.floor(Math.random() * 4),
      d,
      off: (Math.random() + Math.random() + Math.random() - 1.5) * (0.28 + d * 0.3),
      size: Math.random() < 0.05 ? rand(2.2, 3.4) : rand(1, 2),
      tone: Math.random(),
      tw: Math.random() * TAU,
    });
  }
  const dust = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * TAU, s: rand(0.6, 1.6) }));
  const rings: Ring[] = [];
  const meteors: Meteor[] = [];
  let spin = 0;
  return {
    trail: 0.2,
    draw(ctx, { w, h, a, pal, t, dt, anchor }) {
      const c = anchor ?? { x: w / 2, y: h / 2, r: 100 };
      const R = Math.min(w, h) * 0.5 * (1 + a.bass * 0.1 + a.kick * 0.1);
      spin += dt * (0.1 + a.level * 0.45);
      if (a.beat) rings.push({ r: R * 0.1, a: 0.65, w: 2.5 });
      if (a.treble > 0.45 && Math.random() < 0.05 && meteors.length < 3) {
        meteors.push({ x: rand(0, w), y: rand(0, h * 0.4), vx: rand(500, 900), vy: rand(150, 380), life: 1 });
      }

      ctx.save();
      ctx.globalCompositeOperation = ADD;
      // Bụi sao nền lấp lánh.
      ctx.fillStyle = '#ffffff';
      for (const s of dust) {
        ctx.globalAlpha = (0.25 + 0.55 * Math.abs(Math.sin(t * s.s + s.p))) * (0.5 + a.level * 0.6);
        ctx.fillRect(s.x * w, s.y * h, 1.4, 1.4);
      }

      ctx.translate(c.x, c.y);
      ctx.scale(1, 0.6);
      // Quầng bụi của đĩa thiên hà.
      const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      haze.addColorStop(0, pal.c(3, 0.2 + a.kick * 0.2, 12));
      haze.addColorStop(0.45, pal.c(0, 0.09 + a.level * 0.08));
      haze.addColorStop(1, pal.c(2, 0));
      ctx.globalAlpha = 1;
      ctx.fillStyle = haze;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, TAU);
      ctx.fill();

      // Cánh xoắn ốc phát sáng mờ.
      ctx.lineCap = 'round';
      for (let arm = 0; arm < 4; arm++) {
        ctx.beginPath();
        for (let k = 0; k <= 48; k++) {
          const d = 0.04 + (k / 48) * 0.96;
          const omega = 0.4 / (0.22 + d);
          const ang = arm * (Math.PI / 2) + d * 5.2 + spin * omega;
          const x = Math.cos(ang) * d * R;
          const y = Math.sin(ang) * d * R;
          if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.globalAlpha = 0.07 + a.level * 0.08;
        ctx.strokeStyle = arm % 2 ? pal.c(0, 1, 10) : pal.c(2, 1, 10);
        ctx.lineWidth = R * 0.09;
        ctx.stroke();
      }
      const inner = pal.c(3, 1, 22);
      const mid = pal.c(0, 1, 6);
      const outer = pal.c(2, 1, 4);
      const white = '#ffffff';
      for (const s of stars) {
        const omega = 0.4 / (0.22 + s.d);
        const ang = s.arm * (Math.PI / 2) + s.d * 5.2 + s.off + spin * omega;
        const rad = s.d * R;
        const x = Math.cos(ang) * rad;
        const y = Math.sin(ang) * rad;
        const tw = 0.55 + 0.45 * Math.sin(t * 2.2 + s.tw);
        ctx.globalAlpha = clamp(tw * (0.75 + a.level * 0.6 + (1 - s.d) * 0.3), 0, 1);
        ctx.fillStyle = s.size > 2.2 ? white : s.d < 0.25 ? inner : s.tone < 0.55 ? mid : outer;
        const size = s.size * (1 + a.bass * 0.7);
        if (size < 2) ctx.fillRect(x, y, size, size);
        else {
          ctx.beginPath();
          ctx.arc(x, y, size, 0, TAU);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // Sóng xung kích lan trên mặt đĩa.
      for (let i = rings.length - 1; i >= 0; i--) {
        const ring = rings[i];
        ring.r += dt * R * 0.9;
        ring.a -= dt * 0.9;
        if (ring.a <= 0.02 || ring.r > R * 1.3) { rings.splice(i, 1); continue; }
        ctx.globalAlpha = ring.a;
        ctx.strokeStyle = pal.c(1, 1, 18);
        ctx.lineWidth = ring.w;
        ctx.beginPath();
        ctx.arc(0, 0, ring.r, 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Lõi sáng.
      const coreR = R * (0.16 + a.bass * 0.1 + a.kick * 0.1);
      const core = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR);
      core.addColorStop(0, 'rgba(255,255,255,0.95)');
      core.addColorStop(0.25, pal.c(3, 0.7, 20));
      core.addColorStop(1, pal.c(0, 0));
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, coreR, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Sao băng.
      ctx.save();
      ctx.globalCompositeOperation = ADD;
      ctx.lineCap = 'round';
      for (let i = meteors.length - 1; i >= 0; i--) {
        const m = meteors[i];
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.life -= dt * 1.1;
        if (m.life <= 0) { meteors.splice(i, 1); continue; }
        const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 0.14, m.y - m.vy * 0.14);
        g.addColorStop(0, `rgba(255,255,255,${m.life})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(m.x - m.vx * 0.14, m.y - m.vy * 0.14);
        ctx.stroke();
      }
      ctx.restore();
    },
  };
}

// ───────────────────────── Cực quang ─────────────────────────
function aurora(): Effect {
  const stars = Array.from({ length: 170 }, () => ({ x: Math.random(), y: Math.random() * 0.7, p: Math.random() * TAU, s: rand(0.5, 1.6) }));
  // Dãy núi cố định, sinh một lần.
  const ridge = Array.from({ length: 64 }, (_, i) => 0.5 + 0.28 * Math.sin(i * 0.37) + 0.17 * Math.sin(i * 0.93 + 1.3) + 0.08 * Math.sin(i * 2.1));
  return {
    trail: 0,
    draw(ctx, { w, h, a, pal, t }) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      for (const s of stars) {
        ctx.globalAlpha = 0.2 + 0.6 * Math.abs(Math.sin(t * s.s + s.p));
        ctx.fillRect(s.x * w, s.y * h, 1.3, 1.3);
      }
      ctx.restore();

      const layers = [
        { hue: 150, base: 0.40, amp: 0.16, k: 0.0036, sp: 0.32, alpha: 0.5 },
        { hue: pal.h, base: 0.46, amp: 0.13, k: 0.0028, sp: -0.26, alpha: 0.36 },
        { hue: 275, base: 0.43, amp: 0.15, k: 0.0045, sp: 0.2, alpha: 0.34 },
        { hue: 190, base: 0.5, amp: 0.1, k: 0.0061, sp: -0.4, alpha: 0.28 },
      ];
      ctx.save();
      ctx.globalCompositeOperation = ADD;
      layers.forEach((L, li) => {
        const step = 8;
        const top: number[] = [];
        const bottom: number[] = [];
        for (let x = 0; x <= w + step; x += step) {
          const u = x / w;
          const e = a.mirror(u) * (0.65 + a.kick * 0.6);
          const sway = Math.sin(x * L.k + t * L.sp + li * 1.7) * h * 0.055 + Math.sin(x * L.k * 2.7 - t * L.sp * 1.6) * h * 0.02;
          const yTop = h * L.base + sway - e * h * L.amp;
          top.push(yTop);
          bottom.push(yTop + h * (0.2 + 0.1 * Math.sin(x * 0.006 + t * 0.4 + li)) + e * h * 0.1);
        }
        const g = ctx.createLinearGradient(0, h * 0.12, 0, h * 0.85);
        g.addColorStop(0, pal.hsl(L.hue, 0, 60));
        g.addColorStop(0.35, pal.hsl(L.hue, L.alpha, 58));
        g.addColorStop(1, pal.hsl(L.hue + 30, 0, 40));

        // Tấm rèm sáng.
        ctx.beginPath();
        ctx.moveTo(0, top[0]);
        top.forEach((y, i) => ctx.lineTo(i * step, y));
        for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(i * step, bottom[i]);
        ctx.closePath();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = g;
        ctx.fill();

        // Các tia dọc tạo nếp rèm.
        ctx.fillStyle = g;
        for (let i = 0; i < top.length; i += 1) {
          const fold = 0.5 + 0.5 * Math.sin(i * 0.9 + t * 1.3 + li * 2);
          ctx.globalAlpha = 0.18 * fold * (0.6 + a.level);
          ctx.fillRect(i * step, top[i], 4, (bottom[i] - top[i]) * (0.8 + 0.5 * fold));
        }

        // Viền sáng trên mép rèm.
        ctx.globalAlpha = 0.65;
        ctx.strokeStyle = pal.hsl(L.hue, 0.85, 72);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        top.forEach((y, i) => (i ? ctx.lineTo(i * step, y) : ctx.moveTo(0, y)));
        ctx.stroke();
      });
      ctx.restore();

      // Dãy núi phía trước.
      ctx.save();
      const baseY = h * 0.9;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < ridge.length; i++) {
        ctx.lineTo((i / (ridge.length - 1)) * w, baseY - ridge[i] * h * 0.12);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      const mg = ctx.createLinearGradient(0, baseY - h * 0.15, 0, h);
      mg.addColorStop(0, 'rgba(5,7,14,0.92)');
      mg.addColorStop(1, 'rgba(3,4,8,1)');
      ctx.fillStyle = mg;
      ctx.fill();
      ctx.restore();
    },
  };
}

// ───────────────────────── Sóng biển ─────────────────────────
function ocean(): Effect {
  const glints = Array.from({ length: 46 }, () => ({ k: Math.random(), p: Math.random() * TAU, s: rand(0.8, 2) }));
  const foam: Array<{ x: number; y: number; life: number; vx: number; vy: number }> = [];
  return {
    trail: 0,
    draw(ctx, { w, h, a, pal, t, dt, anchor }) {
      const horizon = h * 0.64;
      const cx = anchor?.x ?? w / 2;
      const cy = anchor?.y ?? h * 0.4;
      const cr = anchor?.r ?? 100;

      ctx.save();
      ctx.globalCompositeOperation = ADD;
      // Vầng sáng như mặt trăng / mặt trời phía sau ảnh bìa.
      const sunR = cr * (2.3 + a.kick * 0.6);
      const sun = ctx.createRadialGradient(cx, cy, cr * 0.9, cx, cy, sunR);
      sun.addColorStop(0, pal.c(0, 0.5 + a.kick * 0.25, 8));
      sun.addColorStop(0.5, pal.c(1, 0.14));
      sun.addColorStop(1, pal.c(1, 0));
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);

      // Ánh sáng chân trời.
      const sky = ctx.createLinearGradient(0, horizon - h * 0.28, 0, horizon);
      sky.addColorStop(0, pal.c(2, 0));
      sky.addColorStop(1, pal.c(1, 0.16 + a.level * 0.1));
      ctx.fillStyle = sky;
      ctx.fillRect(0, horizon - h * 0.28, w, h * 0.28);

      const waves = [
        { hue: 215, l: 36, alpha: 0.5, amp: 0.012, k: 0.0045, sp: 0.5, y: 0 },
        { hue: 205, l: 42, alpha: 0.5, amp: 0.016, k: 0.0062, sp: -0.7, y: 0.035 },
        { hue: 225, l: 40, alpha: 0.52, amp: 0.022, k: 0.0038, sp: 0.55, y: 0.075 },
        { hue: pal.h, l: 48, alpha: 0.42, amp: 0.028, k: 0.0075, sp: -0.95, y: 0.12 },
        { hue: 190, l: 54, alpha: 0.46, amp: 0.036, k: 0.0052, sp: 0.85, y: 0.17 },
      ];
      waves.forEach((L, li) => {
        const step = 10;
        const crest: number[] = [];
        for (let x = 0; x <= w + step; x += step) {
          const e = a.mirror(x / w);
          const y = horizon + h * L.y +
            Math.sin(x * L.k + t * L.sp + li * 1.9) * h * L.amp * (1 + a.bass * 1.2) +
            Math.sin(x * L.k * 2.4 - t * L.sp * 0.8) * h * L.amp * 0.4 -
            e * h * (0.012 + li * 0.012) * (0.7 + a.kick);
          crest.push(y);
        }
        const g = ctx.createLinearGradient(0, horizon - 20, 0, h);
        g.addColorStop(0, pal.hsl(L.hue, L.alpha, L.l + 12));
        g.addColorStop(1, pal.hsl(L.hue, 0.04, L.l - 10));
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(0, h);
        crest.forEach((y, i) => ctx.lineTo(i * step, y));
        ctx.lineTo(w + step, h);
        ctx.closePath();
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = pal.hsl(L.hue, 0.5 + a.level * 0.4, 80);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        crest.forEach((y, i) => (i ? ctx.lineTo(i * step, y) : ctx.moveTo(0, y)));
        ctx.stroke();

        // Bọt sóng bắn lên ở những đỉnh sóng khi có nhịp.
        if (a.beat && li >= 2) {
          for (let k = 0; k < 4; k++) {
            const idx = Math.floor(Math.random() * crest.length);
            foam.push({ x: idx * step, y: crest[idx], life: 1, vx: rand(-30, 30), vy: rand(-140, -60) });
          }
        }
      });

      // Ánh trăng lấp lánh trên mặt nước.
      ctx.fillStyle = '#e0f2fe';
      for (const g of glints) {
        const spread = (0.04 + g.k * 0.34) * w * (0.6 + a.level);
        const gx = cx + Math.sin(g.p + t * 0.4) * spread;
        const gy = horizon + 12 + g.k * (h - horizon) * 0.9;
        ctx.globalAlpha = (0.12 + 0.55 * Math.abs(Math.sin(t * g.s + g.p))) * (0.4 + a.level * 1.1);
        ctx.fillRect(gx - 12 - g.k * 26, gy, 24 + g.k * 52, 2);
      }

      ctx.globalAlpha = 1;
      for (let i = foam.length - 1; i >= 0; i--) {
        const f = foam[i];
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vy += 380 * dt;
        f.life -= dt * 1.6;
        if (f.life <= 0) { foam.splice(i, 1); continue; }
        ctx.fillStyle = `rgba(224,242,254,${f.life * 0.8})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, 1.8, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

// ───────────────────────── Hoa anh đào ─────────────────────────
interface Petal {
  x: number; y: number; z: number; rot: number; vr: number; flip: number; vf: number;
  phase: number; bx: number; by: number; shade: number;
}

function sakura(): Effect {
  const make = (w: number, h: number, scatter: boolean): Petal => ({
    x: rand(-20, w + 20),
    y: scatter ? rand(0, h) : rand(-60, -10),
    z: rand(0.3, 1),
    rot: rand(0, TAU), vr: rand(-1.4, 1.4),
    flip: rand(0, TAU), vf: rand(1.5, 4),
    phase: rand(0, TAU), bx: 0, by: 0,
    shade: Math.floor(Math.random() * 5),
  });
  const petals: Petal[] = [];
  const orbs = Array.from({ length: 16 }, () => ({ x: Math.random(), y: Math.random(), r: rand(30, 90), vx: rand(-6, 6), vy: rand(-5, 5), p: Math.random() * TAU }));
  let wind = 0;
  return {
    trail: 0,
    draw(ctx, { w, h, a, pal, t, dt, anchor }) {
      while (petals.length < 130) petals.push(make(w, h, true));
      const target = Math.sin(t * 0.25) * 25 + a.kick * 160 + a.mid * 40;
      wind += (target - wind) * (1 - Math.exp(-dt * 3));

      if (a.beat && anchor) {
        for (let k = 0; k < 14; k++) {
          const p = make(w, h, false);
          const ang = rand(0, TAU);
          p.x = anchor.x + Math.cos(ang) * anchor.r;
          p.y = anchor.y + Math.sin(ang) * anchor.r;
          p.z = rand(0.6, 1);
          p.bx = Math.cos(ang) * rand(120, 320);
          p.by = Math.sin(ang) * rand(120, 320) - 60;
          petals.push(p);
        }
      }

      ctx.save();
      ctx.globalCompositeOperation = ADD;
      // Bokeh mờ phía sau.
      for (const o of orbs) {
        o.x += (o.vx * dt) / w;
        o.y += (o.vy * dt) / h;
        if (o.x < -0.1) o.x = 1.1; else if (o.x > 1.1) o.x = -0.1;
        if (o.y < -0.1) o.y = 1.1; else if (o.y > 1.1) o.y = -0.1;
        const r = o.r * (1 + a.bass * 0.35);
        const g = ctx.createRadialGradient(o.x * w, o.y * h, 0, o.x * w, o.y * h, r);
        const al = (0.05 + 0.04 * Math.sin(t * 0.7 + o.p)) + a.level * 0.09;
        g.addColorStop(0, `hsla(${340 + o.p * 6}, 90%, 80%, ${al})`);
        g.addColorStop(1, 'hsla(340, 90%, 80%, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(o.x * w - r, o.y * h - r, r * 2, r * 2);
      }
      ctx.restore();

      const shades = ['#ffd1e0', '#ffb7d0', '#ffc2d8', '#ffa8c5', '#ffe0ec'];
      ctx.save();
      for (let i = petals.length - 1; i >= 0; i--) {
        const p = petals[i];
        p.phase += dt * (1 + p.z);
        p.flip += dt * p.vf * (1 + a.mid * 2);
        p.rot += dt * p.vr * (1 + a.level * 2.2);
        p.bx *= Math.exp(-dt * 1.6);
        p.by *= Math.exp(-dt * 1.6);
        p.x += (wind * p.z + Math.sin(p.phase) * 22 + p.bx) * dt;
        p.y += ((26 + 70 * p.z) * (1 + a.level * 1.4) + Math.cos(p.phase * 0.7) * 10 + p.by) * dt;
        if (p.y > h + 30 || p.x > w + 60 || p.x < -80) {
          if (petals.length > 130 && i >= 130) { petals.splice(i, 1); continue; }
          Object.assign(p, make(w, h, false));
          continue;
        }
        const size = 5 + p.z * 9;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(Math.cos(p.flip) * 0.85 + (Math.cos(p.flip) >= 0 ? 0.15 : -0.15), 1);
        ctx.globalAlpha = 0.3 + 0.65 * p.z;
        ctx.fillStyle = shades[p.shade];
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.78);
        ctx.bezierCurveTo(size * 0.98, -size * 0.95, size * 0.92, size * 0.45, 0, size);
        ctx.bezierCurveTo(-size * 0.92, size * 0.45, -size * 0.98, -size * 0.95, 0, -size * 0.78);
        ctx.fill();
        ctx.globalAlpha *= 0.55;
        ctx.strokeStyle = pal.hsl(335, 0.9, 70);
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(0, -size * 0.55);
        ctx.lineTo(0, size * 0.7);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    },
  };
}

// ───────────────────────── Xung nhịp ─────────────────────────
interface Spark { x: number; y: number; vx: number; vy: number; life: number }

function pulse(): Effect {
  const rings: Ring[] = [];
  const sparks: Spark[] = [];
  let rot = 0;
  let flash = 0;
  return {
    trail: 0.5,
    draw(ctx, { w, h, a, pal, dt, anchor }) {
      const c = anchor ?? { x: w / 2, y: h / 2, r: Math.min(w, h) * 0.14 };
      const r = c.r;
      rot += dt * (0.25 + a.level * 1.4);
      if (a.beat) {
        rings.push({ r: r + 6, a: 0.85, w: 2 + a.kick * 4 });
        rings.push({ r: r + 2, a: 0.5, w: 1.5 });
        flash = a.kick;
        for (let i = 0; i < 26; i++) {
          const ang = rand(0, TAU);
          const sp = rand(180, 520) * (0.6 + a.kick);
          sparks.push({ x: Math.cos(ang) * (r + 8), y: Math.sin(ang) * (r + 8), vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1 });
        }
      }
      flash *= Math.exp(-dt * 7);

      ctx.save();
      // Tia sáng toàn màn hình khi trống đập.
      if (flash > 0.02) {
        ctx.globalCompositeOperation = ADD;
        const fl = ctx.createRadialGradient(c.x, c.y, r, c.x, c.y, Math.max(w, h) * 0.7);
        fl.addColorStop(0, pal.c(0, flash * 0.16));
        fl.addColorStop(1, pal.c(0, 0));
        ctx.fillStyle = fl;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.translate(c.x, c.y);
      ctx.globalCompositeOperation = ADD;

      const glowR = r * (2.1 + a.bass * 1.3);
      const glow = ctx.createRadialGradient(0, 0, r * 0.8, 0, 0, glowR);
      glow.addColorStop(0, pal.c(0, 0.16 + a.bass * 0.22));
      glow.addColorStop(1, pal.c(0, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, TAU);
      ctx.fill();

      // Sóng xung kích, tách màu hai lớp như lệch kênh màu.
      for (let i = rings.length - 1; i >= 0; i--) {
        const ring = rings[i];
        ring.r += dt * (320 + a.bass * 260);
        ring.a -= dt * 1.35;
        if (ring.a <= 0.02 || ring.r > Math.max(w, h)) { rings.splice(i, 1); continue; }
        ctx.lineWidth = ring.w;
        ctx.globalAlpha = ring.a * 0.8;
        ctx.strokeStyle = pal.c(0, 1, 4);
        ctx.beginPath();
        ctx.arc(-3, 0, ring.r, 0, TAU);
        ctx.stroke();
        ctx.strokeStyle = pal.c(2, 1, 8);
        ctx.beginPath();
        ctx.arc(3, 0, ring.r, 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Gai phổ tỏa tròn, đối xứng.
      const N = 144;
      const reach = Math.min(w, h) * 0.2;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.6;
      const tips: Pt[] = [];
      for (let i = 0; i < N; i++) {
        const ang = (i / N) * TAU - Math.PI / 2 + rot * 0.1;
        const u = Math.abs(i - N / 2) / (N / 2);
        const v = a.at(u * 0.92);
        const len = 4 + v * v * reach + a.kick * 10;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        ctx.strokeStyle = pal.mix(u * 2 - 1, 0.45 + v * 0.4, 44 + v * 16);
        ctx.beginPath();
        ctx.moveTo(cos * (r + 10), sin * (r + 10));
        ctx.lineTo(cos * (r + 10 + len), sin * (r + 10 + len));
        ctx.stroke();
        if (i % 2 === 0) tips.push({ x: cos * (r + 14 + len), y: sin * (r + 14 + len) });
      }
      ctx.beginPath();
      smoothCurve(ctx, tips, true);
      ctx.strokeStyle = pal.c(1, 0.5, 26);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Lục giác xoay.
      ctx.save();
      ctx.rotate(rot * 0.4);
      ctx.strokeStyle = pal.c(2, 0.3 + a.kick * 0.5, 16);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const hexR = r * 1.45 + a.kick * 14;
      for (let i = 0; i <= 6; i++) {
        const ang = (i / 6) * TAU;
        const x = Math.cos(ang) * hexR;
        const y = Math.sin(ang) * hexR;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Tia lửa bắn ra.
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= Math.exp(-dt * 1.8);
        s.vy *= Math.exp(-dt * 1.8);
        s.life -= dt * 1.5;
        if (s.life <= 0) { sparks.splice(i, 1); continue; }
        ctx.fillStyle = pal.c(i % 3, s.life, 24);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 1.5 + s.life * 2, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    },
  };
}

// ───────────────────────── LED Rock ─────────────────────────
function led(): Effect {
  let peaks = new Float32Array(0);
  let vel = new Float32Array(0);
  return {
    trail: 0,
    draw(ctx, { w, h, a, pal }) {
      const barW = 13;
      const gap = 4;
      const seg = 7;
      const segGap = 3;
      const half = Math.max(6, Math.ceil(w / 2 / (barW + gap)));
      const baseY = h - 150;
      const maxSeg = Math.max(6, Math.floor((h * 0.34) / (seg + segGap)));
      if (peaks.length !== half) { peaks = new Float32Array(half); vel = new Float32Array(half); }
      const colors = Array.from({ length: maxSeg }, (_, s) => {
        const k = s / maxSeg;
        return `hsl(${Math.round(135 - k * 135)}, 95%, ${52 + k * 6}%)`;
      });

      ctx.save();
      // Vũng sáng dưới chân dàn LED.
      ctx.globalCompositeOperation = ADD;
      const pool = ctx.createLinearGradient(0, baseY - 40, 0, baseY + 90);
      pool.addColorStop(0, pal.c(0, 0));
      pool.addColorStop(0.4, pal.c(0, 0.12 + a.level * 0.25));
      pool.addColorStop(1, pal.c(0, 0));
      ctx.fillStyle = pool;
      ctx.fillRect(0, baseY - 40, w, 130);
      ctx.globalCompositeOperation = 'source-over';

      for (let i = 0; i < half; i++) {
        const u = i / half;
        const v = a.at(Math.pow(u, 0.9) * 0.93);
        const lit = Math.min(maxSeg, Math.round(v * maxSeg * (0.9 + a.kick * 0.2)));
        if (lit > peaks[i]) { peaks[i] = lit; vel[i] = 0; }
        else { vel[i] += 0.06; peaks[i] = Math.max(0, peaks[i] - vel[i]); }
        const off = i * (barW + gap);
        const xs = [w / 2 + gap / 2 + off, w / 2 - gap / 2 - barW - off];
        for (const x of xs) {
          if (x + barW < 0 || x > w) continue;
          // Nền cột mờ.
          ctx.fillStyle = 'rgba(255,255,255,0.035)';
          ctx.fillRect(x, baseY - maxSeg * (seg + segGap), barW, maxSeg * (seg + segGap) - segGap);
          for (let s = 0; s < lit; s++) {
            const y = baseY - s * (seg + segGap) - seg;
            ctx.fillStyle = colors[s];
            ctx.fillRect(x, y, barW, seg);
            // Phản chiếu mờ xuống sàn.
            if (s < 6) {
              ctx.globalAlpha = 0.16 * (1 - s / 6);
              ctx.fillRect(x, baseY + 6 + s * (seg + segGap) * 0.55, barW, seg * 0.55);
              ctx.globalAlpha = 1;
            }
          }
          if (peaks[i] > 0.6) {
            ctx.fillStyle = 'rgba(255,255,255,0.95)';
            ctx.fillRect(x, baseY - Math.floor(peaks[i]) * (seg + segGap) - seg, barW, 3);
          }
        }
      }
      // Vạch sàn.
      const line = ctx.createLinearGradient(0, 0, w, 0);
      line.addColorStop(0, 'rgba(255,255,255,0)');
      line.addColorStop(0.5, 'rgba(255,255,255,0.35)');
      line.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = line;
      ctx.fillRect(0, baseY + 2, w, 1.5);
      ctx.restore();
    },
  };
}

// ───────────────────────── Lửa Metal ─────────────────────────
interface Flame { x: number; y: number; vx: number; vy: number; life: number; decay: number; size: number; seed: number; ember: boolean }

function makeFlameSprites(): HTMLCanvasElement[] {
  const sprites: HTMLCanvasElement[] = [];
  const steps = 14;
  for (let i = 0; i < steps; i++) {
    const k = i / (steps - 1);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    if (!g) continue;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    const hue = Math.round(58 - k * 58);
    const light = Math.round(58 - k * 26);
    grad.addColorStop(0, `hsla(${hue}, 100%, ${light + 8}%, 0.9)`);
    grad.addColorStop(0.35, `hsla(${hue}, 100%, ${light}%, 0.55)`);
    grad.addColorStop(1, `hsla(${Math.max(0, hue - 12)}, 100%, ${light - 18}%, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    sprites.push(c);
  }
  return sprites;
}

function fire(): Effect {
  const ps: Flame[] = [];
  let sprites: HTMLCanvasElement[] = [];
  return {
    trail: 0.5,
    draw(ctx, { w, h, a, t, dt }) {
      if (!sprites.length) sprites = makeFlameSprites();
      const base = h - 110;
      const step = 16;
      if (ps.length < 1300) {
        for (let x = 0; x <= w; x += step) {
          const e = Math.max(a.mirror(x / w), a.bass * 0.55);
          const n = e * e * dt * 60 * 0.75 + (Math.random() < 0.06 ? 1 : 0) * 0.15;
          let count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
          while (count-- > 0) {
            ps.push({
              x: x + rand(-step / 2, step / 2),
              y: base + rand(0, 26),
              vx: rand(-30, 30),
              vy: -(260 + e * 760 + rand(0, 160)),
              life: 1,
              decay: rand(0.42, 0.75),
              size: 16 + e * 40 + rand(0, 10),
              seed: Math.random() * TAU,
              ember: false,
            });
          }
        }
      }
      if (a.beat) {
        for (let k = 0; k < 26; k++) {
          ps.push({
            x: rand(0, w), y: base + 8, vx: rand(-90, 90), vy: -rand(380, 820), life: 1,
            decay: rand(0.35, 0.7), size: rand(2, 3.6), seed: Math.random() * TAU, ember: true,
          });
        }
      }

      ctx.save();
      ctx.globalCompositeOperation = ADD;
      const glow = ctx.createLinearGradient(0, h - 300, 0, h);
      glow.addColorStop(0, 'rgba(0,0,0,0)');
      glow.addColorStop(1, `rgba(255,60,0,${0.12 + a.bass * 0.2 + a.kick * 0.12})`);
      ctx.fillStyle = glow;
      ctx.fillRect(0, h - 300, w, 300);

      let alive = 0;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        p.life -= dt * p.decay;
        if (p.life <= 0) continue;
        p.vx += Math.sin(t * 3.2 + p.seed + p.y * 0.012) * 90 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy *= Math.exp(-dt * (p.ember ? 0.3 : 1.2));
        if (p.ember) {
          p.vy += 260 * dt * 0.4;
          ctx.globalAlpha = Math.min(1, p.life * 1.4);
          ctx.fillStyle = `hsl(${Math.round(35 + p.life * 20)}, 100%, 70%)`;
          ctx.fillRect(p.x, p.y, p.size, p.size * (2 + Math.abs(p.vy) * 0.004));
        } else {
          const idx = Math.min(sprites.length - 1, Math.floor((1 - p.life) * sprites.length));
          const s = p.size * (0.45 + p.life * 0.85);
          ctx.globalAlpha = clamp(p.life * 0.34, 0, 1);
          ctx.drawImage(sprites[idx], p.x - s, p.y - s, s * 2, s * 2);
        }
        ps[alive++] = p;
      }
      ps.length = alive;
      ctx.restore();
    },
  };
}

// ───────────────────────── Sóng phổ quang ─────────────────────────
function bars(): Effect {
  let peaks = new Float32Array(0);
  return {
    trail: 0,
    draw(ctx, { w, h, a, pal }) {
      const half = clamp(Math.floor(w / 26), 20, 64);
      const total = half * 2;
      const baseY = h - 150;
      const maxH = h * 0.36;
      const span = w * 0.92;
      const slot = span / total;
      const barW = Math.max(3, slot * 0.62);
      const x0 = (w - span) / 2;
      if (peaks.length !== total) peaks = new Float32Array(total);

      ctx.save();
      const tops: Pt[] = [];
      for (let i = 0; i < total; i++) {
        const u = i / (total - 1);
        const v = a.mirror(u);
        const bh = Math.max(4, v * maxH * (0.9 + a.kick * 0.25));
        peaks[i] = Math.max(bh, peaks[i] - 1.3);
        const x = x0 + i * slot + (slot - barW) / 2;
        const y = baseY - bh;
        const g = ctx.createLinearGradient(0, y, 0, baseY);
        g.addColorStop(0, pal.mix(u * 2 - 1, 1, 22));
        g.addColorStop(1, pal.mix(u * 2 - 1, 0.45, -6));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, [barW / 2, barW / 2, 2, 2]);
        ctx.fill();

        // Phản chiếu.
        const rg = ctx.createLinearGradient(0, baseY + 4, 0, baseY + 4 + bh * 0.45);
        rg.addColorStop(0, pal.mix(u * 2 - 1, 0.28, 10));
        rg.addColorStop(1, pal.mix(u * 2 - 1, 0, 10));
        ctx.fillStyle = rg;
        ctx.fillRect(x, baseY + 4, barW, bh * 0.45);

        // Chấm đỉnh rơi chậm.
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(x, baseY - peaks[i] - 6, barW, 2.5);
        tops.push({ x: x + barW / 2, y });
      }

      // Dải sóng mượt nối đỉnh các thanh, phát sáng.
      ctx.globalCompositeOperation = ADD;
      ctx.beginPath();
      smoothCurve(ctx, tops, false);
      ctx.shadowColor = pal.c(0, 0.9);
      ctx.shadowBlur = 18;
      ctx.strokeStyle = pal.c(2, 0.7, 26);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineTo(tops[tops.length - 1].x, baseY);
      ctx.lineTo(tops[0].x, baseY);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
      fill.addColorStop(0, pal.c(0, 0.18));
      fill.addColorStop(1, pal.c(0, 0));
      ctx.fillStyle = fill;
      ctx.fill();

      const line = ctx.createLinearGradient(x0, 0, x0 + span, 0);
      line.addColorStop(0, pal.c(0, 0));
      line.addColorStop(0.5, pal.c(1, 0.8, 20));
      line.addColorStop(1, pal.c(2, 0));
      ctx.fillStyle = line;
      ctx.fillRect(x0, baseY + 1, span, 2);
      ctx.restore();
    },
  };
}

// ───────────────────────── Băng cát-sét ─────────────────────────
function cassette(): Effect {
  const motes = Array.from({ length: 80 }, () => ({
    x: Math.random(), y: Math.random(), r: rand(0.8, 2.6), vx: rand(-8, 8), vy: rand(-14, -3), p: Math.random() * TAU,
  }));
  return {
    trail: 0,
    draw(ctx, { w, h, a, t, dt }) {
      ctx.save();
      ctx.globalCompositeOperation = ADD;
      const cx = w / 2;
      const cy = h * 0.44;
      const R = Math.min(w, h) * (0.5 + a.bass * 0.08);
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      glow.addColorStop(0, `rgba(255,170,70,${0.14 + a.kick * 0.2})`);
      glow.addColorStop(0.6, `rgba(255,110,40,${0.05 + a.level * 0.08})`);
      glow.addColorStop(1, 'rgba(255,110,40,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      for (const m of motes) {
        m.x += (m.vx * dt) / w;
        m.y += ((m.vy - a.level * 18) * dt) / h;
        if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
        if (m.x < -0.05) m.x = 1.05; else if (m.x > 1.05) m.x = -0.05;
        ctx.globalAlpha = (0.15 + 0.5 * Math.abs(Math.sin(t * 0.8 + m.p))) * (0.5 + a.level);
        ctx.fillStyle = '#ffd9a0';
        ctx.beginPath();
        ctx.arc(m.x * w, m.y * h, m.r, 0, TAU);
        ctx.fill();
      }

      // Dải VU ấm dưới chân màn hình.
      ctx.globalAlpha = 1;
      const n = 48;
      const base = h - 150;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const v = a.mirror(u);
        const bh = 3 + v * h * 0.1;
        const x = w * 0.18 + u * w * 0.64;
        const g = ctx.createLinearGradient(0, base - bh, 0, base);
        g.addColorStop(0, `rgba(255,190,90,${0.5 + v * 0.4})`);
        g.addColorStop(1, 'rgba(255,90,30,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, base - bh, Math.max(3, (w * 0.64) / n - 3), bh);
      }
      ctx.restore();
    },
  };
}

export function createEffect(mode: VisualMode): Effect {
  switch (mode) {
    case 'circular': return circular();
    case 'galaxy': return galaxy();
    case 'aurora': return aurora();
    case 'ocean': return ocean();
    case 'sakura': return sakura();
    case 'pulse': return pulse();
    case 'led': return led();
    case 'fire': return fire();
    case 'bars': return bars();
    case 'cassette': return cassette();
  }
}

