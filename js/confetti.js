/* Конфетти на canvas: две пушки снизу + дождь сверху, вперемешку с эмодзи. */
const Confetti = (() => {
  const canvas = document.getElementById('confetti');
  const ctx = canvas.getContext('2d');
  const COLORS = ['#e3b65f', '#f8dc9a', '#a3405a', '#d9667f', '#6b5a9c', '#c99171', '#5f8798', '#ffffff'];
  const GRAVITY = 900;

  let W = 0;
  let H = 0;
  let parts = [];
  let raf = 0;
  let last = 0;

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  function spawn(x, y, angle, spread, speed, count, emoji) {
    for (let i = 0; i < count; i++) {
      const a = ((angle + (Math.random() - 0.5) * spread) * Math.PI) / 180;
      const v = speed * rand(0.55, 1.15);
      const isEmoji = emoji && emoji.length && Math.random() < 0.08;
      parts.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        w: rand(6, 11),
        h: rand(9, 16),
        rot: rand(0, Math.PI * 2),
        vr: isEmoji ? rand(-3, 3) : rand(-12, 12),
        tilt: rand(0, Math.PI * 2),
        vt: rand(4, 11),
        drag: isEmoji ? 2.4 : rand(2.8, 3.6),
        color: pick(COLORS),
        shape: isEmoji ? 'emoji' : Math.random() < 0.25 ? 'circle' : 'rect',
        emoji: isEmoji ? pick(emoji) : '',
        size: rand(20, 30),
        life: 0,
        ttl: rand(4.5, 7),
      });
    }
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(step);
    }
  }

  function step(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, W, H);

    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt;
      // первые доли секунды летит почти без сопротивления, потом «бумажно» парит
      const k = Math.exp(-(p.life < 0.55 ? 0.9 : p.drag) * dt);
      p.vx *= k;
      p.vy = p.vy * k + GRAVITY * dt * (p.shape === 'emoji' ? 0.7 : 1);
      p.x += (p.vx + Math.sin(p.tilt) * 28) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.tilt += p.vt * dt;

      if (p.y > H + 60 || p.life > p.ttl) {
        parts.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = Math.min(1, (p.ttl - p.life) / 0.7);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.shape === 'emoji') {
        ctx.font = `${p.size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.emoji, 0, 0);
      } else {
        ctx.scale(1, Math.cos(p.tilt));
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.w * 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    if (parts.length) {
      raf = requestAnimationFrame(step);
    } else {
      raf = 0;
      ctx.clearRect(0, 0, W, H);
    }
  }

  function rain(count, emoji) {
    for (let i = 0; i < count; i++) {
      spawn(rand(0, W), rand(-60, -10), 90, 50, rand(80, 260), 1, emoji);
    }
  }

  // amount: 1 — полный залп, меньше — скромнее (для reduced motion)
  function celebrate(amount = 1, emoji = []) {
    const n = (x) => Math.max(1, Math.round(x * amount));
    const speed = Math.max(1100, H * 1.55);
    spawn(-10, H * 0.98, -64, 34, speed, n(120), emoji);
    spawn(W + 10, H * 0.98, -116, 34, speed, n(120), emoji);
    [300, 800, 1400].forEach((d) => setTimeout(() => rain(n(55), emoji), d));
  }

  return { celebrate };
})();
