/*
 * Звук: фоновая музыка (mp3 из config.music, крутится по кругу) + звуки рулетки,
 * которые синтезируются на лету через Web Audio API.
 * Браузеры дают звук только после нажатия, поэтому unlock() вызывается по клику.
 */
const Sound = (() => {
  const SFX_VOLUME = 0.9;

  let ctx = null;
  let out = null;       // общий выход (сюда же — кнопка «без звука»)
  let sfx = null;       // звуки рулетки
  let musicGain = null; // фоновая музыка
  let noiseBuf = null;
  let muted = false;
  let unlocked = false;
  let silentTag = null;

  let track = null;     // { buffer, loopStart, loopEnd, volume }
  let musicLoad = null; // Promise загрузки
  let musicSrc = null;
  let loopsQueued = 0;
  let waltz = null;

  const isIOS =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  function freq(name) {
    const [, p, o] = name.match(/^([A-G][#b]?)(\d)$/);
    return 440 * Math.pow(2, (NOTE[p] + (Number(o) + 1) * 12 - 69) / 12);
  }

  /* --- Инициализация --- */

  function init() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch (e) {}
    ctx = new AC(); // до нажатия будет «на паузе» — это нормально

    out = ctx.createGain();
    out.connect(ctx.destination);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.002;
    comp.release.value = 0.2;
    comp.connect(out);
    sfx = ctx.createGain();
    sfx.gain.value = SFX_VOLUME;
    sfx.connect(comp);

    musicGain = ctx.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(out);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    document.addEventListener('visibilitychange', () => {
      if (!unlocked) return;
      if (document.hidden) {
        ctx.suspend();
        if (silentTag) silentTag.pause();
      } else if (!muted) {
        ctx.resume();
        playSilentTag();
      }
    });
    return ctx;
  }

  // Полсекунды тишины в WAV. На iPhone играющий <audio> переводит страницу
  // в режим «медиа», и звук слышно даже при включённом беззвучном режиме.
  function silentWavUrl() {
    const rate = 8000;
    const n = rate / 2;
    const buf = new ArrayBuffer(44 + n);
    const v = new DataView(buf);
    const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    v.setUint32(4, 36 + n, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate, true);
    v.setUint16(32, 1, true);
    v.setUint16(34, 8, true);
    str(36, 'data');
    v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }

  function playSilentTag() {
    if (!isIOS) return;
    try {
      if (!silentTag) {
        silentTag = new Audio(silentWavUrl());
        silentTag.loop = true;
        silentTag.setAttribute('playsinline', '');
      }
      const p = silentTag.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) {}
  }

  function unlock() {
    if (!init()) return;
    playSilentTag();
    if (ctx.state !== 'running') ctx.resume();
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, 22050);
    s.connect(ctx.destination);
    s.start(0);
    unlocked = true;
  }

  /* --- Фоновая музыка --- */

  function loadMusic(cfg) {
    if (!cfg || !cfg.src || !init()) return;
    musicLoad = fetch(cfg.src)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))
      .then((buffer) => {
        const loopStart = Math.max(0, cfg.loopStart || 0);
        const loopEnd = cfg.loopEnd && cfg.loopEnd > loopStart ? Math.min(cfg.loopEnd, buffer.duration) : buffer.duration;
        track = { buffer, loopStart, loopEnd, volume: cfg.volume == null ? 0.6 : cfg.volume };
        return track;
      })
      .catch((e) => {
        console.warn('Фоновая музыка не загрузилась:', cfg.src, e);
        track = null;
        return null;
      });
  }

  // Цикл с плавной склейкой: конец куска перетекает в начало (равная громкость, без щелчка)
  const XF = 0.08;
  const FADE_IN = new Float32Array(64).map((_, i) => Math.sin((i / 63) * (Math.PI / 2)));
  const FADE_OUT = FADE_IN.slice().reverse();

  function queueLoop(when, offset, fadeIn) {
    const t = track;
    const src = ctx.createBufferSource();
    src.buffer = t.buffer;
    const g = ctx.createGain();
    src.connect(g);
    g.connect(musicGain);
    if (fadeIn) g.gain.setValueCurveAtTime(FADE_IN, when, XF);
    else g.gain.setValueAtTime(1, when);
    const end = when + (t.loopEnd - offset); // в этот момент доходим до loopEnd
    g.gain.setValueCurveAtTime(FADE_OUT, end - XF / 2, XF);
    src.start(when, offset);
    src.stop(end + XF / 2 + 0.02);
    loopsQueued += 1;
    return { src, next: end - XF / 2 };
  }

  function chainLoop(cur, nxt) {
    cur.src.onended = () => {
      if (!musicSrc) return;
      const after = queueLoop(nxt.next, Math.max(0, track.loopStart - XF / 2), true);
      chainLoop(nxt, after);
    };
  }

  async function startMusic() {
    if (musicSrc || !musicLoad) return;
    const t = await musicLoad;
    if (!t || musicSrc) return;
    const now = ctx.currentTime + 0.05;
    musicGain.gain.cancelScheduledValues(now);
    musicGain.gain.setValueAtTime(0.0001, now);
    musicGain.gain.exponentialRampToValueAtTime(t.volume, now + 1.5);
    const first = queueLoop(now, t.loopStart, false);
    const second = queueLoop(first.next, Math.max(0, t.loopStart - XF / 2), true);
    chainLoop(first, second);
    musicSrc = first.src;
  }

  // Плавно сделать музыку тише (level 0..1 от обычной громкости)
  function musicLevel(level, time = 0.25) {
    if (!track || !musicSrc) return;
    musicGain.gain.setTargetAtTime(Math.max(0.0001, track.volume * level), ctx.currentTime, time);
  }

  const hasMusic = () => !!track;

  /* --- Кирпичики --- */

  const ready = () => ctx && unlocked && !muted;
  const now = () => ctx.currentTime;

  function link(...nodes) {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  }
  function osc(type, f, t, stop) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.start(t);
    o.stop(stop);
    return o;
  }
  function amp(v = 0) {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  }
  function filter(type, f, q = 0.7) {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }
  function noise(t, dur) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    s.start(t, Math.random() * 1.5, dur + 0.05);
    return s;
  }
  function env(g, t, peak, attack, release) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
  }
  function panner(pan) {
    if (!ctx.createStereoPanner) return amp(1);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    return p;
  }

  function bell(f, t, dur, vel, dest = sfx) {
    [
      [1, 1, 1],
      [2, 0.3, 0.55],
      [3, 0.1, 0.35],
      [4.16, 0.06, 0.22],
    ].forEach(([mult, a, d]) => {
      const g = amp();
      env(g, t, vel * a, 0.004, dur * d);
      link(osc('sine', f * mult, t, t + dur * d + 0.05), g, dest);
    });
  }

  /* --- Звуки рулетки --- */

  // Пластиковый язычок цепляет штырёк. speed 0..1: на скорости — тихая трещотка, в конце — чёткий «тк»
  function tick(speed = 0.5) {
    if (!ready()) return;
    const t = now();
    const lvl = 0.08 + 0.2 * (1 - Math.min(1, speed));
    const g = amp();
    env(g, t, lvl, 0.0006, 0.014);
    link(noise(t, 0.03), filter('bandpass', 3000 + Math.random() * 700, 2.2), g, sfx);
    const g2 = amp();
    env(g2, t, lvl * 0.7, 0.0008, 0.022);
    const o = osc('sine', 1250 + Math.random() * 120, t, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(800, t + 0.02);
    link(o, g2, sfx);
  }

  // Табличка переворачивается (как на табло)
  function flap() {
    if (!ready()) return;
    const t = now();
    [0, 0.035].forEach((d, i) => {
      const g = amp();
      env(g, t + d, i ? 0.07 : 0.11, 0.0008, 0.018);
      link(noise(t + d, 0.04), filter('bandpass', 2200 + i * 500, 1.4), g, sfx);
    });
  }

  // Хлопок конфетти-пушки (pan: -1 слева, 1 справа)
  function pop(t, pan) {
    const p = panner(pan);
    p.connect(sfx);
    const g = amp();
    env(g, t, 0.32, 0.001, 0.1);
    link(noise(t, 0.15), filter('lowpass', 1600), g, p);
    const g2 = amp();
    env(g2, t, 0.35, 0.002, 0.14);
    const o = osc('sine', 170, t, t + 0.2);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    link(o, g2, p);
  }

  // Тишина перед раскрытием: музыка чуть отходит назад
  function suspense() {
    musicLevel(0.55, 0.3);
  }

  // Раскрытие: звонкое «та-да» + хлопки пушек, музыка возвращается
  function reveal() {
    if (!ready()) return;
    const t = now() + 0.02;
    ['G5', 'C6', 'E6', 'G6'].forEach((nm, i) => bell(freq(nm), t + i * 0.055, 1.6, 0.13));
    ['C7', 'E7'].forEach((nm) => bell(freq(nm), t + 0.24, 2.2, 0.07));
    pop(t + 0.02, -0.7);
    pop(t + 0.09, 0.7);
    setTimeout(() => musicLevel(1, 0.4), 500);
  }

  // Подарки «возвращаются» при повторе — обнадёживающий звон
  const RESTORE_NOTES = ['C6', 'D6', 'E6', 'G6', 'A6', 'C7', 'D7', 'E7', 'G7', 'A7'];
  function restore(k = 0) {
    if (!ready()) return;
    bell(freq(RESTORE_NOTES[k % RESTORE_NOTES.length]), now(), 0.8, 0.08);
  }

  // Короткий звон: «звук включён»
  function chime() {
    if (!ready()) return;
    const t = now() + 0.02;
    ['C6', 'E6', 'G6'].forEach((nm, i) => bell(freq(nm), t + i * 0.08, 0.8, 0.09));
  }

  /* --- Запасная мелодия, если фоновой музыки нет: «С днём рождения тебя» (общественное достояние) --- */

  const MELODY = [
    ['G4', 0.75], ['G4', 0.25], ['A4', 1], ['G4', 1], ['C5', 1], ['B4', 2],
    ['G4', 0.75], ['G4', 0.25], ['A4', 1], ['G4', 1], ['D5', 1], ['C5', 2],
    ['G4', 0.75], ['G4', 0.25], ['G5', 1], ['E5', 1], ['C5', 1], ['B4', 1], ['A4', 1],
    ['F5', 0.75], ['F5', 0.25], ['E5', 1], ['C5', 1], ['D5', 1], ['C5', 3],
  ];

  function birthday() {
    if (!ready() || hasMusic()) return;
    stopWaltz();
    const bus = amp(1);
    bus.connect(sfx);
    waltz = bus;
    const beat = 0.46;
    const t0 = now() + 0.1;
    let b = 0;
    MELODY.forEach(([nm, d]) => {
      bell(freq(nm), t0 + b * beat, Math.max(0.7, d * beat * 2), 0.18, bus);
      b += d;
    });
  }

  function stopWaltz() {
    if (!waltz || !ctx) return;
    const w = waltz;
    waltz = null;
    w.gain.setTargetAtTime(0, now(), 0.12);
    setTimeout(() => w.disconnect(), 1500);
  }

  function setMuted(v) {
    muted = v;
    if (!out) return;
    out.gain.setTargetAtTime(v ? 0 : 1, now(), 0.05);
  }

  return {
    init,
    unlock,
    loadMusic,
    startMusic,
    hasMusic,
    tick,
    flap,
    suspense,
    reveal,
    restore,
    chime,
    birthday,
    stopWaltz,
    setMuted,
    isMuted: () => muted,
    isUnlocked: () => unlocked,
    state: () => (ctx ? ctx.state : 'none'),
    debug: () => ({ state: ctx ? ctx.state : 'none', time: ctx ? +ctx.currentTime.toFixed(2) : 0, loopsQueued, track: track ? { dur: +track.buffer.duration.toFixed(2), loopStart: track.loopStart, loopEnd: track.loopEnd } : null }),
  };
})();
