/* Сценарий: разгон → подарки по одному превращаются в «приз» → дробь → раскрытие → фанфары. */
(() => {
  const C = window.CONFIG;
  const $ = (s) => document.querySelector(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const fill = (s, n = 1) =>
    String(s == null ? '' : s)
      .split('{name}').join(C.name)
      .split('{age}').join(C.age)
      .split('{from}').join(C.from)
      .split('{n}').join(n)
      .replace(/ (?=\p{Extended_Pictographic})/gu, '\u00a0'); // эмодзи не отрывается от слова
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Вибрация есть на Android (на iPhone браузеры её не поддерживают — просто ничего не произойдёт)
  const buzz = (pattern) => {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) {}
  };

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /* --- Тексты --- */
  document.title = fill(C.title);
  $('#title').textContent = fill(C.title);
  $('#subtitle').textContent = fill(C.subtitle);

  const btn = $('#spin');
  const btnLabel = btn.querySelector('span');
  btnLabel.textContent = C.spinButton;

  const resultEl = $('#result');
  const resultTitle = $('#result-title');
  const resultText = $('#result-text');

  /* --- Колесо --- */
  const wheelEl = $('#wheel');
  Wheel.build(wheelEl, C.prizes, C.colors, String(C.age));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => Wheel.refit());
  wheelEl.addEventListener('click', () => btn.click());

  /* --- Звук ---
     Все вызовы звука идут через S: если звук на телефоне сломается, колесо всё равно крутится. */
  const S = {};
  Object.keys(Sound).forEach((k) => {
    S[k] = (...args) => {
      try {
        const r = Sound[k](...args);
        if (r && typeof r.catch === 'function') r.catch((e) => console.warn('Звук:', k, e));
        return r;
      } catch (e) {
        console.warn('Звук:', k, e);
      }
    };
  });
  S.init();
  S.loadMusic(C.music);

  // Первый экран «Открыть»: нажатие включает звук и фоновую музыку
  const gate = $('#gate');
  if (C.gate) {
    $('#gate-text').textContent = fill(C.gate.text);
    $('#gate-btn').textContent = fill(C.gate.button);
    $('#gate-hint').textContent = fill(C.gate.hint);
    document.body.classList.add('is-gated');
    $('#gate-btn').addEventListener('click', () => {
      S.unlock();
      S.startMusic();
      gate.classList.add('is-gone');
      document.body.classList.remove('is-gated');
      setTimeout(() => {
        gate.hidden = true;
        btn.focus({ preventScroll: true });
      }, 700);
    });
    $('#gate-btn').focus({ preventScroll: true });
  } else {
    gate.hidden = true;
  }

  /* --- Результат --- */
  function setResult(title, text, mode) {
    resultEl.classList.remove('is-in', 'is-suspense');
    resultTitle.textContent = title;
    resultText.textContent = text;
    void resultEl.offsetWidth; // перезапуск анимации
    if (mode) resultEl.classList.add(mode);
  }

  function showResult(attempt) {
    const r = C.results[Math.min(attempt, C.results.length) - 1];
    setResult(fill(r.title, attempt), fill(r.text, attempt), 'is-in');
  }

  function showGreeting() {
    const g = $('#greeting');
    if (!g.hidden) return;
    $('#greeting-title').textContent = fill(C.greeting.title);
    const body = $('#greeting-text');
    body.innerHTML = '';
    [].concat(C.greeting.text).forEach((line) => {
      const p = document.createElement('p');
      p.textContent = fill(line);
      body.appendChild(p);
    });
    $('#greeting-sign').textContent = fill(C.greeting.sign);
    g.hidden = false;
    const fp = $('#fineprint');
    fp.textContent = fill(C.fineprint);
    fp.hidden = false;
    const rect = g.getBoundingClientRect();
    if (rect.bottom > window.innerHeight) {
      g.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    }
  }

  /* --- Главный сценарий --- */
  let attempt = 0;
  let busy = false;
  let idleTimer = 0;
  const setState = (s) => (wheelEl.dataset.state = s);

  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    attempt += 1;
    clearTimeout(idleTimer);
    btn.disabled = true;
    btnLabel.textContent = C.spinningButton;
    try {
      await play();
    } catch (e) {
      console.error(e);
      window.dispatchEvent(new ErrorEvent('error', { message: String((e && e.message) || e), error: e }));
    }
    btnLabel.textContent = C.retryButtons[Math.min(attempt, C.retryButtons.length) - 1];
    btn.disabled = false;
    busy = false;
    idleTimer = setTimeout(() => {
      if (!busy) setState('idle');
    }, 6000);
  });

  async function play() {
    S.unlock();
    S.startMusic();
    S.stopWaltz();
    setResult('', '');

    // Повторная попытка: подарки «возвращаются» — вдруг повезёт?
    if (attempt > 1) {
      if (wheelEl.getBoundingClientRect().top < 0) {
        wheelEl.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        await wait(450);
      }
      await Wheel.restore(C.prizes, (k) => S.restore(k));
      await wait(380);
    }

    const N = Wheel.count;
    const banned = C.neverLand || [];
    const allowed = [...Array(N).keys()].filter((i) => !banned.includes(C.prizes[i]));
    const pool = allowed.length ? allowed : [...Array(N).keys()];
    const first = C.prizes.indexOf(C.firstLand);
    const target = attempt === 1 && first >= 0 ? first : pool[Math.floor(Math.random() * pool.length)];
    const others = shuffle([...Array(N).keys()].filter((i) => i !== target));
    const cues = others.map((idx, k) => ({
      at: 0.2 + 0.62 * (k / Math.max(1, others.length - 1)),
      fn: () => {
        try {
          Wheel.setLabel(idx, C.punchline);
        } catch (e) {
          console.warn(e);
        }
        S.flap();
        buzz(15);
      },
    }));

    setState('spin');
    await Wheel.spinTo(target, {
      duration: attempt === 1 ? 6800 : 5600,
      turns: attempt === 1 ? 7 : 6,
      onTick: S.tick,
      cues,
    });

    // Пауза — под стрелкой ещё настоящий подарок
    setState('suspense');
    setResult('', fill(C.suspense), 'is-suspense');
    const stopFocus = Wheel.focus(target);
    S.suspense();
    await wait(1400);
    stopFocus();

    // Раскрытие
    S.reveal();
    const reveal = Wheel.setLabel(target, C.punchline, { big: true });
    setState('win');
    try {
      Confetti.celebrate(reduceMotion ? 0.3 : 1, C.confettiEmoji);
    } catch (e) {
      console.warn(e);
    }
    buzz([60, 40, 160]);
    showResult(attempt);

    if (attempt === 1) {
      setTimeout(() => S.birthday(), 2200); // только если фоновой музыки нет
      setTimeout(showGreeting, 2300);
    }

    await Promise.race([reveal, wait(1500)]);
    await wait(500);
  }
})();
