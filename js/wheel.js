/* Колесо: рисует SVG, крутит, подменяет подписи и качает стрелку на штырьках. */
const Wheel = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const VIEWBOX = '-260 -260 520 520';
  const R = 232;          // радиус диска
  const HUB_R = 50;
  // Подписи идут вдоль радиуса: от центра к краю, середина — на LABEL_R
  const LABEL_IN = HUB_R + 14;
  const LABEL_OUT = R - 18;
  const LABEL_R = (LABEL_IN + LABEL_OUT) / 2;
  const FONT = 26;        // базовый размер подписи (уменьшается, если слово не влезает)
  const BULBS = 24;

  let N = 8;
  let SECTOR = 45;
  let maxLabelWidth = 100;

  let root, disc, pointer;
  let labels = [];
  let flashes = [];
  let rotation = 0;
  let spinning = false;

  // стрелка: пружина + контакт со штырьками
  let pAngle = 0;
  let pVel = 0;
  let pRaf = 0;
  let pLast = 0;

  const mod = (a, m) => ((a % m) + m) % m;
  const rad = (d) => (d * Math.PI) / 180;
  const pt = (r, deg) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))];
  const f2 = (n) => n.toFixed(2);

  function make(tag, attrs, parent) {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }

  function sectorPath(i) {
    const a0 = i * SECTOR - SECTOR / 2;
    const a1 = i * SECTOR + SECTOR / 2;
    const [x0, y0] = pt(R, a0);
    const [x1, y1] = pt(R, a1);
    const large = SECTOR > 180 ? 1 : 0;
    return `M0 0L${f2(x0)} ${f2(y0)}A${R} ${R} 0 ${large} 1 ${f2(x1)} ${f2(y1)}Z`;
  }

  function build(el, items, colors, hubText) {
    root = el;
    N = items.length;
    SECTOR = 360 / N;
    maxLabelWidth = LABEL_OUT - LABEL_IN;
    root.innerHTML = '';

    const glow = document.createElement('div');
    glow.className = 'glow';
    const base = document.createElement('div');
    base.className = 'base';
    root.append(glow, base);

    /* --- Рама с лампочками (не вращается) --- */
    const frame = make('svg', { viewBox: VIEWBOX, class: 'layer frame', 'aria-hidden': 'true' });
    frame.innerHTML = `
      <defs>
        <linearGradient id="ringGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#f8dc9a"/>
          <stop offset=".35" stop-color="#d7a450"/>
          <stop offset=".7" stop-color="#8b5d20"/>
          <stop offset="1" stop-color="#d9a64e"/>
        </linearGradient>
        <radialGradient id="bulbGrad">
          <stop offset="0" stop-color="#fffdf3"/>
          <stop offset=".45" stop-color="#ffe6a3"/>
          <stop offset="1" stop-color="#ffcf6a" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle r="259" fill="url(#ringGrad)"/>
      <circle r="254" fill="#24170f"/>
      <circle r="239.5" fill="url(#ringGrad)"/>
      <circle r="235.5" fill="#120a10"/>`;
    const sockets = make('g', {}, frame);
    const bulbs = make('g', {}, frame);
    for (let k = 0; k < BULBS; k++) {
      const [x, y] = pt(246.8, (k + 0.5) * (360 / BULBS));
      make('circle', { cx: f2(x), cy: f2(y), r: 3, fill: '#5b3d14' }, sockets);
      // --k растёт против часовой стрелки, поэтому «бегущий огонь» идёт по часовой
      make('circle', { cx: f2(x), cy: f2(y), r: 7, fill: 'url(#bulbGrad)', class: 'bulb', style: `--k:${BULBS - k}` }, bulbs);
    }

    /* --- Диск (вращается) --- */
    disc = document.createElement('div');
    disc.className = 'layer disc';
    const ds = make('svg', { viewBox: VIEWBOX, 'aria-hidden': 'true' });
    const gSectors = make('g', {}, ds);
    items.forEach((_, i) => make('path', { d: sectorPath(i), fill: colors[i % colors.length] }, gSectors));
    const gFlash = make('g', {}, ds);
    flashes = items.map((_, i) => make('path', { d: sectorPath(i), fill: '#fff', class: 'flash' }, gFlash));
    items.forEach((_, i) => {
      const [x, y] = pt(R, i * SECTOR - SECTOR / 2);
      make('line', { x1: 0, y1: 0, x2: f2(x), y2: f2(y), class: 'sep' }, ds);
    });
    make('circle', { r: R, class: 'rim' }, ds);
    items.forEach((_, i) => {
      const [x, y] = pt(R - 9, i * SECTOR - SECTOR / 2);
      make('circle', { cx: f2(x), cy: f2(y), r: 4.2, class: 'peg' }, ds);
    });
    const gLabels = make('g', {}, ds);
    labels = items.map((txt, i) => {
      const g = make('g', { transform: `rotate(${f2(i * SECTOR)}) translate(0 ${-LABEL_R}) rotate(-90)` }, gLabels);
      const t = make('text', { class: 'label', 'text-anchor': 'middle', dy: '.35em' }, g);
      t.textContent = txt;
      return t;
    });
    disc.appendChild(ds);

    /* --- Тень, блик и центр (не вращаются) --- */
    const ov = make('svg', { viewBox: VIEWBOX, class: 'layer overlay', 'aria-hidden': 'true' });
    ov.innerHTML = `
      <defs>
        <radialGradient id="shade" cx="0" cy="0" r="${R}" gradientUnits="userSpaceOnUse">
          <stop offset=".22" stop-color="#000" stop-opacity=".22"/>
          <stop offset=".45" stop-color="#000" stop-opacity="0"/>
          <stop offset=".85" stop-color="#000" stop-opacity=".05"/>
          <stop offset="1" stop-color="#000" stop-opacity=".28"/>
        </radialGradient>
        <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#fff" stop-opacity=".16"/>
          <stop offset=".46" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <circle r="${R}" fill="url(#shade)"/>
      <circle r="${R}" fill="url(#sheen)"/>`;
    const hub = make('g', { class: 'hub' }, ov);
    make('circle', { r: HUB_R + 6, fill: '#000', opacity: '.28' }, hub);
    make('circle', { r: HUB_R, fill: '#1e1526', stroke: 'url(#ringGrad)', 'stroke-width': 6 }, hub);
    make('circle', { r: HUB_R - 9, fill: 'none', stroke: '#fff', 'stroke-opacity': '.08' }, hub);
    const num = make('text', { class: 'hub-num', 'text-anchor': 'middle', dy: '.34em', 'font-size': 54 }, hub);
    num.textContent = hubText;

    /* --- Стрелка --- */
    pointer = document.createElement('div');
    pointer.className = 'pointer';
    pointer.innerHTML = `
      <svg viewBox="0 0 64 78" aria-hidden="true">
        <defs>
          <linearGradient id="ptrGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#f8dc9a"/>
            <stop offset="1" stop-color="#d49b45"/>
          </linearGradient>
        </defs>
        <path d="M8 8H56L32 70Z" fill="url(#ptrGrad)" stroke="#fff" stroke-width="5" stroke-linejoin="round"/>
        <circle cx="32" cy="19" r="4" fill="#7a5418" opacity=".5"/>
      </svg>`;

    root.append(frame, disc, ov, pointer);
    refit();
    setRotation(0);
  }

  /* --- Подписи --- */

  function fit(t) {
    t.style.fontSize = FONT + 'px';
    const w = t.getComputedTextLength();
    if (w > maxLabelWidth) t.style.fontSize = Math.max(14, Math.floor((FONT * maxLabelWidth) / w)) + 'px';
  }

  function refit() {
    labels.forEach(fit);
  }

  function flash(i, color = '#fff', peak = 0.6) {
    const f = flashes[i];
    f.setAttribute('fill', color);
    f.animate([{ opacity: 0 }, { opacity: peak }, { opacity: 0 }], { duration: 560, easing: 'ease-out' });
  }

  // Переворачивает подпись (как табло) и пишет новый текст
  async function setLabel(i, text, { big = false } = {}) {
    const t = labels[i];
    const half = big ? 200 : 140;
    flash(i, big ? '#f8dc9a' : '#fff', big ? 0.85 : 0.55);
    const out = t.animate([{ transform: 'scale(1, 1)' }, { transform: 'scale(1, 0)' }], {
      duration: half,
      easing: 'ease-in',
      fill: 'forwards',
    });
    await out.finished;
    t.textContent = text;
    fit(t);
    const back = big
      ? t.animate(
          [{ transform: 'scale(1, 0)' }, { transform: 'scale(1.5)', offset: 0.55 }, { transform: 'scale(1)' }],
          { duration: 620, easing: 'cubic-bezier(.2,.8,.25,1)' }
        )
      : t.animate([{ transform: 'scale(1, 0)' }, { transform: 'scale(1, 1)' }], { duration: half, easing: 'ease-out' });
    out.cancel();
    await back.finished;
  }

  // Возвращает все подарки обратно (волной по кругу)
  function restore(items, onEach) {
    return Promise.all(
      items.map(
        (txt, i) =>
          new Promise((res) =>
            setTimeout(() => {
              if (onEach) onEach(i);
              setLabel(i, txt).then(res);
            }, i * 75)
          )
      )
    );
  }

  // Пульсация сектора, пока идёт барабанная дробь. Возвращает функцию-стоп.
  function focus(i) {
    const a = flashes[i];
    a.setAttribute('fill', '#fff');
    const pulseSector = a.animate([{ opacity: 0 }, { opacity: 0.3 }], {
      duration: 330,
      direction: 'alternate',
      iterations: Infinity,
      easing: 'ease-in-out',
    });
    const pulseLabel = labels[i].animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)' }], {
      duration: 330,
      direction: 'alternate',
      iterations: Infinity,
      easing: 'ease-in-out',
    });
    return () => {
      pulseSector.cancel();
      pulseLabel.cancel();
    };
  }

  /* --- Вращение --- */

  function setRotation(r) {
    rotation = r;
    disc.style.transform = `rotate(${r.toFixed(3)}deg)`;
    kickPointer();
  }

  const easeOutQuart = (p) => 1 - Math.pow(1 - p, 4);
  const easeInOutSine = (p) => (1 - Math.cos(Math.PI * p)) / 2;
  const tickIndex = (r) => Math.floor((r + SECTOR / 2) / SECTOR);

  // Какой сектор сейчас под стрелкой
  function indexAt(r = rotation) {
    return mod(Math.round(-r / SECTOR), N);
  }

  /**
   * Крутит колесо так, чтобы под стрелкой оказался сектор target.
   * cues: [{ at: 0..1, fn }] — вызываются, когда прогресс вращения доходит до at.
   */
  function safe(fn, ...args) {
    try {
      fn(...args);
    } catch (e) {
      console.warn(e);
    }
  }

  function spinTo(target, { duration = 6500, turns = 7, onTick, cues = [] } = {}) {
    return new Promise((resolve) => {
      const start = rotation;
      const jitter = (Math.random() * 2 - 1) * (SECTOR / 2 - 11);
      let end = -(target * SECTOR + jitter);
      end += Math.ceil((start + turns * 360 - end) / 360) * 360;

      const back = 14;       // замах назад перед стартом
      const backDur = 420;
      const from = start - back;
      const queue = cues.slice().sort((a, b) => a.at - b.at);
      let lastIdx = tickIndex(start);
      let lastTick = 0;
      let prevR = start;
      let prevNow = 0;
      let speed = 0; // 0..1, сглаженная скорость для громкости щелчков
      const t0 = performance.now();
      spinning = true;

      function frame(now) {
        const t = now - t0;
        let r;
        let done = false;
        if (t < backDur) {
          r = start - back * easeInOutSine(t / backDur);
        } else {
          const p = Math.min(1, (t - backDur) / duration);
          r = from + (end - from) * easeOutQuart(p);
          while (queue.length && queue[0].at <= p) safe(queue.shift().fn);
          done = p >= 1;
        }
        setRotation(r);

        if (prevNow) {
          const v = Math.abs(r - prevR) / Math.max(1, now - prevNow) * 1000; // градусов в секунду
          speed += (Math.min(1, v / 1400) - speed) * 0.3;
        }
        prevR = r;
        prevNow = now;

        const idx = tickIndex(r);
        if (idx !== lastIdx) {
          lastIdx = idx;
          if (onTick && now - lastTick > 30) {
            lastTick = now;
            safe(onTick, speed);
          }
        }

        if (done) {
          spinning = false;
          queue.forEach((c) => safe(c.fn));
          resolve(indexAt(end));
        } else {
          requestAnimationFrame(frame);
        }
      }
      requestAnimationFrame(frame);
    });
  }

  /* --- Стрелка цепляется за штырьки --- */

  function kickPointer() {
    if (!pRaf && pointer) {
      pLast = performance.now();
      pRaf = requestAnimationFrame(pointerLoop);
    }
  }

  function pointerLoop(now) {
    const dt = Math.min(0.032, Math.max(0.001, (now - pLast) / 1000));
    pLast = now;
    const zone = Math.min(11, SECTOR * 0.3);
    const u = mod(rotation + SECTOR / 2, SECTOR); // штырёк под стрелкой при u = 0
    const target = u > SECTOR - zone ? (-26 * (u - (SECTOR - zone))) / zone : 0;

    if (target < pAngle) {
      // штырёк давит на стрелку
      pAngle = target;
      pVel = 0;
    } else {
      // отпустило — пружинит обратно
      const acc = 900 * (target - pAngle) - 16 * pVel;
      pVel += acc * dt;
      pAngle += pVel * dt;
    }
    pointer.style.transform = `rotate(${pAngle.toFixed(2)}deg)`;

    const settled = Math.abs(target - pAngle) < 0.05 && Math.abs(pVel) < 0.05;
    pRaf = spinning || !settled ? requestAnimationFrame(pointerLoop) : 0;
  }

  return {
    build,
    refit,
    setLabel,
    restore,
    focus,
    spinTo,
    indexAt,
    get rotation() {
      return rotation;
    },
    get count() {
      return N;
    },
  };
})();
