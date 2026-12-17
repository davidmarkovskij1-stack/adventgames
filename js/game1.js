/* =========================================================
   game1.js — «Дуэт + Голосование»
   Сеть: PeerJS (net.js) — /game1/{status, theme, pairs, votes, results, players}
   Статусы: lobby → drawing → gallery → voting → results
   ========================================================= */
(function () {
  'use strict';
  const { $, $$, store, toast, safe, debounce, throttle } = App;

  /* ---------- Темы и палитра ---------- */
  const THEMES = [
    'Снеговик на отдыхе', 'Подарок мечты', 'Олень-супергерой', 'Ёлка будущего',
    'Дед Мороз в метро', 'Новогодний монстр', 'Пряничный город', 'Кот и гирлянда',
    'Зимний космонавт', 'Рождество на Марсе'
  ];
  const COLORS = ['#1a1a1a', '#c9302c', '#d4af37', '#2e8b57', '#2f8cff', '#b026ff', '#ff8a2f', '#ff9ec7', '#8b5a2b', '#ffffff'];
  const DRAW_SECONDS = 90;
  const CANVAS_SIZE = 560; // логический размер холста

  const isHost = store.role === 'host';
  let root = null; // ссылка на /game1 (создаётся после подключения)

  // Локальное состояние
  const S = { status: 'lobby', theme: '', players: {}, pairs: {}, votes: {}, results: null, startedAt: 0, duration: DRAW_SECONDS };
  let currentPhase = null;
  let rafId = 0;
  let galleryIndex = 0;
  let mySubmitted = false; // отправил ли игрок свой рисунок

  /* ---------- Переключение фаз (через classList/hidden, без innerHTML) ---------- */
  function showPhase(view, phase) {
    $$(view === 'host' ? '[data-phase]' : '[data-pphase]').forEach((el) => {
      const name = el.dataset.phase || el.dataset.pphase;
      const on = name === phase;
      if (on && el.hidden) { el.hidden = false; el.classList.remove('appear'); void el.offsetWidth; el.classList.add('appear'); }
      else if (!on) el.hidden = true;
    });
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

  /* ---------- Разбиение игроков на пары ---------- */
  function buildPairs(playerIds) {
    const ids = playerIds.slice().sort(() => Math.random() - 0.5);
    const pairs = {};
    let n = 0;
    for (let i = 0; i < ids.length; i += 2) {
      const a = ids[i];
      let b = ids[i + 1];
      // Нечётное число игроков: последний рисует вторую половину с первым игроком
      if (!b) b = ids[0];
      pairs['pair' + n] = { top: a, bottom: b, topImg: '', bottomImg: '' };
      n++;
    }
    return pairs;
  }

  /* ---------- Подписки на состояние комнаты ---------- */
  function listen() {
    root.child('status').on('value', safe((s) => { S.status = s.val() || 'lobby'; onStatus(); }, 'Статус'));
    root.child('theme').on('value', safe((s) => { S.theme = s.val() || ''; renderTheme(); }, 'Тема'));
    // Часы телефонов могут расходиться, поэтому ведущий пишет «сколько секунд осталось на момент записи»
    // (leftAtSync), а каждое устройство отсчитывает от момента, когда само получило это значение.
    root.child('sync').on('value', (s) => {
      const v = s.val();
      if (!v) return;
      S.duration = v.duration || DRAW_SECONDS;
      S.startedAt = Date.now() - (S.duration - v.left) * 1000;
    });
    root.child('players').on('value', safe((s) => { S.players = s.val() || {}; renderPlayers(); }, 'Игроки'));
    root.child('submitted').on('value', safe((s) => {
      const sub = s.val() || {};
      const was = mySubmitted;
      mySubmitted = !!sub[store.playerId];
      // Если игрок перезагрузил страницу после отправки — сразу показываем «ожидание»
      if (!isHost && mySubmitted && !was && S.status === 'drawing') showPhase('player', 'waiting');
    }, 'Отправки'));
    root.child('pairs').on('value', safe((s) => { S.pairs = s.val() || {}; onPairs(); }, 'Пары'));
    root.child('votes').on('value', safe((s) => { S.votes = s.val() || {}; renderBars(); renderVoteState(); }, 'Голоса'));
    root.child('results').on('value', safe((s) => { S.results = s.val(); renderResults(); }, 'Итоги'));
  }

  function onStatus() {
    if (S.status === currentPhase) return;
    currentPhase = S.status;
    if (isHost) showPhase('host', S.status);
    else {
      const me = S.status === 'drawing' && mySubmitted ? 'waiting' : S.status;
      showPhase('player', me);
    }
    if (S.status === 'drawing') startTimerLoop();
    else cancelAnimationFrame(rafId);
    if (S.status === 'gallery') { galleryIndex = 0; buildCarousel(); }
    if (S.status === 'voting') { buildVoteGrid(); renderBars(); }
    if (S.status === 'results') renderResults();
    if (S.status === 'drawing' && !isHost) prepareCanvas();
  }

  /* ---------- Тема + parallax ---------- */
  function renderTheme() {
    const t1 = $('#themeText'), t2 = $('#pTheme'), g = $('#galleryTheme');
    if (t1) t1.textContent = S.theme || '…';
    if (t2) t2.textContent = S.theme || '…';
    if (g) g.textContent = S.theme || '';
  }
  function initParallax() {
    $$('.theme-banner').forEach((b) => {
      b.addEventListener('pointermove', throttle((e) => {
        const r = b.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        b.style.setProperty('--px', (x * 22).toFixed(1) + 'px');
        b.style.setProperty('--py', (y * 14).toFixed(1) + 'px');
        b.style.setProperty('--ry', (x * 8).toFixed(1) + 'deg');
        b.style.setProperty('--rx', (-y * 8).toFixed(1) + 'deg');
      }, 16));
      b.addEventListener('pointerleave', () => ['--px', '--py', '--rx', '--ry'].forEach((k) => b.style.setProperty(k, '0')));
    });
  }

  /* ---------- Таймер (progress ring), через requestAnimationFrame ---------- */
  function startTimerLoop() {
    cancelAnimationFrame(rafId);
    const ring = $('#hostTimer .ring');
    const C = 2 * Math.PI * 52;
    let lastSec = -1;
    const tick = () => {
      const total = S.duration || DRAW_SECONDS;
      const elapsed = (Date.now() - (S.startedAt || Date.now())) / 1000;
      const left = Math.max(0, total - elapsed);
      const sec = Math.ceil(left);
      if (sec !== lastSec) {
        lastSec = sec;
        const txt = fmt(sec);
        $('#hostTime').textContent = txt;
        $('#pTimer').textContent = '⏱ ' + txt;
        $('#hostTimer').classList.toggle('urgent', sec <= 10);
      }
      if (ring) ring.style.strokeDashoffset = String(C * (1 - left / total));
      if (left <= 0) {
        if (!isHost && !mySubmitted) submitDrawing(true);
        if (isHost) maybeFinishDrawing(true);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  /* ---------- Список игроков ---------- */
  const renderedPlayers = new Map();
  function syncPlayerList(ul) {
    if (!ul) return;
    const ids = Object.keys(S.players);
    // Добавляем новых
    ids.forEach((id) => {
      if (renderedPlayers.has(ul.id + id)) return;
      const li = document.createElement('li');
      li.className = 'player-chip';
      li.appendChild(App.makeAvatar(S.players[id].name));
      const span = document.createElement('span');
      span.textContent = S.players[id].name;
      li.appendChild(span);
      ul.appendChild(li);
      renderedPlayers.set(ul.id + id, li);
    });
    // Удаляем ушедших
    renderedPlayers.forEach((li, key) => {
      if (key.startsWith(ul.id) && !ids.includes(key.slice(ul.id.length))) { li.remove(); renderedPlayers.delete(key); }
    });
  }
  function renderPlayers() {
    syncPlayerList($('#hostPlayers'));
    syncPlayerList($('#playerPlayers'));
    const n = Object.keys(S.players).length;
    const pc = $('#playerCount'); if (pc) pc.textContent = n;
    const sb = $('#startBtn'); if (sb) sb.disabled = n < 2;
    const st = $('#submitTotal'); if (st) st.textContent = n;
  }

  /* ---------- Игрок: холст ---------- */
  let ctx, canvas, drawing = false, color = COLORS[0], size = 8, erasing = false;
  let lastX = 0, lastY = 0, myRole = 'top', myPairKey = null;
  let strokeQueue = [];

  function myAssignment() {
    // Для нечётного числа игроков первый игрок может быть в двух парах:
    // берём ту, где его половина ещё не отправлена.
    const mine = [];
    for (const [k, p] of Object.entries(S.pairs)) {
      if (p.top === store.playerId) mine.push({ key: k, half: 'top', done: !!p.topImg });
      if (p.bottom === store.playerId) mine.push({ key: k, half: 'bottom', done: !!p.bottomImg });
    }
    return mine.find((m) => !m.done) || mine[0] || null;
  }

  function prepareCanvas() {
    canvas = $('#drawCanvas');
    const wrap = $('#canvasWrap');
    const dpr = window.devicePixelRatio || 1; // Retina
    const cssW = wrap.clientWidth || 320;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssW * dpr);
    ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#fffdf6';
    ctx.fillRect(0, 0, cssW, cssW);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    updateGuide();
  }

  function updateGuide() {
    const a = myAssignment();
    const label = $('#guideLabel'), halfLabel = $('#halfLabel');
    if (!a) return;
    myRole = a.half; myPairKey = a.key;
    const wrap = $('#canvasWrap');
    $$('.half-guide', wrap).forEach((e) => e.remove());
    const g = document.createElement('div');
    g.className = 'half-guide';
    // Линию-подсказку рисуем только по границе половин
    g.style.top = '50%';
    wrap.appendChild(g);
    label.style.left = '10px';
    label.style.top = myRole === 'top' ? '10px' : 'calc(50% + 10px)';
    label.textContent = myRole === 'top' ? 'Рисуй здесь: верх' : 'Рисуй здесь: низ';
    halfLabel.textContent = myRole === 'top' ? 'Твоя половина — верхняя' : 'Твоя половина — нижняя';
  }

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (canvas.width / (window.devicePixelRatio || 1)) / r.width,
             y: (e.clientY - r.top) * (canvas.height / (window.devicePixelRatio || 1)) / r.height };
  }

  // Ограничиваем рисование своей половиной
  function inMyHalf(y, h) { return myRole === 'top' ? y <= h / 2 : y >= h / 2; }

  function strokeSegment(x0, y0, x1, y1, pressure) {
    const h = canvas.height / (window.devicePixelRatio || 1);
    ctx.save();
    // Клиппинг к своей половине холста — защита от выхода за линию
    ctx.beginPath();
    ctx.rect(0, myRole === 'top' ? 0 : h / 2, h, h / 2);
    ctx.clip();
    ctx.strokeStyle = erasing ? '#fffdf6' : color;
    // Чувствительность к нажатию (если стилус/Apple Pencil)
    ctx.lineWidth = size * (pressure > 0 && pressure !== 0.5 ? 0.4 + pressure * 1.2 : 1);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  function bindCanvas() {
    const wrap = $('#canvasWrap');
    if (!wrap) return;
    const down = (e) => {
      if (mySubmitted) return;
      e.preventDefault();
      canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
      drawing = true;
      const p = pos(e); lastX = p.x; lastY = p.y;
      strokeSegment(p.x, p.y, p.x + 0.01, p.y + 0.01, e.pressure);
    };
    const move = (e) => {
      if (!drawing) return;
      e.preventDefault();
      // Объединённые события дают более гладкую линию
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      strokeQueue.push(...events.map((ev) => ({ ...pos(ev), p: ev.pressure })));
      scheduleDraw();
    };
    const up = () => { drawing = false; };
    canvas = $('#drawCanvas');
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', up);
  }

  // Отрисовка в requestAnimationFrame
  let drawScheduled = false;
  function scheduleDraw() {
    if (drawScheduled) return;
    drawScheduled = true;
    requestAnimationFrame(() => {
      drawScheduled = false;
      const q = strokeQueue; strokeQueue = [];
      q.forEach((pt) => { strokeSegment(lastX, lastY, pt.x, pt.y, pt.p); lastX = pt.x; lastY = pt.y; });
    });
  }

  function buildPalette() {
    const pal = $('#palette');
    if (!pal || pal.children.length) return;
    COLORS.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'swatch' + (i === 0 ? ' active' : '');
      b.style.setProperty('--c', c);
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', 'Цвет ' + c);
      b.addEventListener('click', () => {
        color = c; erasing = false;
        $$('.swatch', pal).forEach((s) => s.classList.toggle('active', s === b));
        $('#eraserBtn').classList.remove('active');
        App.vibrate(10);
      });
      pal.appendChild(b);
    });
    $('#brushSize').addEventListener('input', (e) => { size = Number(e.target.value); });
    $('#eraserBtn').addEventListener('click', () => { erasing = !erasing; $('#eraserBtn').style.borderColor = erasing ? 'var(--accent)' : ''; });
    $('#clearBtn').addEventListener('click', () => {
      if (!ctx || mySubmitted) return;
      const w = canvas.width / (window.devicePixelRatio || 1);
      ctx.fillStyle = '#fffdf6'; ctx.fillRect(0, 0, w, w);
    });
  }

  /** Экспорт своей половины в dataURL (JPEG уменьшает вес сообщения) */
  function exportHalf() {
    const w = canvas.width, h = canvas.height;
    const out = document.createElement('canvas');
    const outW = 420; // ограничиваем размер
    out.width = outW; out.height = outW / 2;
    const octx = out.getContext('2d');
    const sy = myRole === 'top' ? 0 : h / 2;
    octx.drawImage(canvas, 0, sy, w, h / 2, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.7);
  }

  const submitDrawing = safe(async function (auto) {
    if (mySubmitted || !root) return;
    const a = myAssignment();
    if (!a) { toast('Для тебя пока нет пары', 'error'); return; }
    mySubmitted = true;
    const data = exportHalf();
    // Каждый пишет только свою половину в общую пару
    await root.update({
      ['pairs/' + a.key + '/' + (a.half === 'top' ? 'topImg' : 'bottomImg')]: data,
      ['submitted/' + store.playerId]: true
    });
    showPhase('player', 'waiting');
    if (auto) toast('Время вышло — рисунок отправлен автоматически');
    else toast('Рисунок отправлен!', 'success');
    App.vibrate([20, 40, 20]);
  }, 'Отправка');

  /* ---------- Ведущий: прогресс отправок ---------- */
  function onPairs() {
    if (isHost) {
      const sc = $('#submitCount');
      let n = 0;
      Object.values(S.pairs).forEach((p) => { if (p.topImg) n++; if (p.bottomImg) n++; });
      if (sc) sc.textContent = Math.min(n, Object.keys(S.players).length);
      if (S.status === 'drawing') maybeFinishDrawing(false);
      if (S.status === 'gallery') buildCarousel();
    } else if (S.status === 'drawing') {
      updateGuide();
    } else if (S.status === 'voting') buildVoteGrid();
  }

  function maybeFinishDrawing(force) {
    if (!isHost || S.status !== 'drawing') return;
    const pairs = Object.values(S.pairs);
    const done = pairs.length && pairs.every((p) => p.topImg && p.bottomImg);
    if (done || force) root.child('status').set('gallery');
  }

  /* ---------- Склейка половин ---------- */
  function mergedEl(pair) {
    const wrap = document.createElement('div');
    wrap.className = 'merged';
    const top = new Image(); top.className = 'top'; top.alt = 'Верх'; top.src = pair.topImg || '';
    const bot = new Image(); bot.className = 'bottom'; bot.alt = 'Низ'; bot.src = pair.bottomImg || '';
    wrap.append(top, bot);
    return wrap;
  }
  function pairLabel(pair) {
    const a = S.players[pair.top], b = S.players[pair.bottom];
    return (a ? a.name : '?') + ' + ' + (b ? b.name : '?');
  }

  /* ---------- Галерея (карусель) ---------- */
  function buildCarousel() {
    const car = $('#carousel'), dots = $('#dots');
    if (!car) return;
    const keys = Object.keys(S.pairs);
    // Строим слайды один раз; при дозагрузке картинок добавляем недостающие
    keys.forEach((k, i) => {
      if (car.querySelector('[data-k="' + k + '"]')) return;
      const slide = document.createElement('div');
      slide.className = 'slide'; slide.dataset.k = k;
      slide.appendChild(mergedEl(S.pairs[k]));
      const cap = document.createElement('div'); cap.className = 'slide-caption'; cap.textContent = pairLabel(S.pairs[k]);
      slide.appendChild(cap);
      car.appendChild(slide);
      const d = document.createElement('span'); d.className = 'dot'; dots.appendChild(d);
    });
    updateCarousel();
  }
  function updateCarousel() {
    const slides = $$('.slide', $('#carousel')), dots = $$('.dot', $('#dots'));
    slides.forEach((s, i) => {
      s.classList.toggle('active', i === galleryIndex);
      s.classList.toggle('prev', i < galleryIndex);
    });
    dots.forEach((d, i) => d.classList.toggle('active', i === galleryIndex));
  }
  function moveGallery(dir) {
    const n = Object.keys(S.pairs).length; if (!n) return;
    galleryIndex = (galleryIndex + dir + n) % n;
    updateCarousel();
  }

  /* ---------- Голосование ---------- */
  let myVote = null;
  function buildVoteGrid() {
    const grid = $('#voteGrid');
    if (!grid) return;
    Object.keys(S.pairs).forEach((k) => {
      if (grid.querySelector('[data-k="' + k + '"]')) return;
      const p = S.pairs[k];
      const card = document.createElement('button');
      card.className = 'vote-card'; card.dataset.k = k;
      const th = document.createElement('div'); th.className = 'thumb';
      const t = new Image(); t.className = 'top'; t.src = p.topImg || '';
      const b = new Image(); b.className = 'bottom'; b.src = p.bottomImg || '';
      th.append(t, b);
      const nm = document.createElement('div'); nm.textContent = pairLabel(p); nm.style.fontWeight = '600';
      card.append(th, nm);
      // Нельзя голосовать за свою пару
      if (p.top === store.playerId || p.bottom === store.playerId) card.dataset.own = '1';
      card.addEventListener('click', () => castVote(k));
      grid.appendChild(card);
    });
    renderVoteState();
  }

  const castVote = safe(async function (key) {
    if (!root || myVote) return;
    const p = S.pairs[key];
    if (p.top === store.playerId || p.bottom === store.playerId) { toast('Нельзя голосовать за свою пару 😉', 'error'); return; }
    myVote = key;
    await root.child('votes/' + store.playerId).set(key);
    toast('Голос принят!', 'success');
    App.vibrate(25);
    renderVoteState();
  }, 'Голосование');

  function renderVoteState() {
    const grid = $('#voteGrid');
    if (!grid) return;
    myVote = S.votes[store.playerId] || myVote;
    $$('.vote-card', grid).forEach((c) => {
      c.classList.toggle('selected', c.dataset.k === myVote);
      c.classList.toggle('disabled', !!myVote && c.dataset.k !== myVote || c.dataset.own === '1');
    });
    const vh = $('#voteHint'); if (vh && myVote) vh.textContent = 'Голос отдан — спасибо!';
  }

  /** Подсчёт голосов по парам */
  function tally() {
    const t = {};
    Object.keys(S.pairs).forEach((k) => (t[k] = 0));
    Object.values(S.votes).forEach((k) => { if (k in t) t[k]++; });
    return t;
  }

  /** Animated bar chart: строки создаются один раз, затем меняется только width */
  function renderBarsInto(container, final) {
    if (!container) return;
    const t = tally();
    const keys = Object.keys(t);
    const max = Math.max(1, ...Object.values(t));
    keys.forEach((k) => {
      let row = container.querySelector('[data-k="' + k + '"]');
      if (!row) {
        row = document.createElement('div'); row.className = 'bar-row'; row.dataset.k = k;
        row.innerHTML = '<span class="bar-name"></span><div class="bar-track"><div class="bar-fill"></div></div><span class="bar-val mono">0</span>';
        row.querySelector('.bar-name').textContent = pairLabel(S.pairs[k]);
        container.appendChild(row);
      }
      row.querySelector('.bar-fill').style.width = (t[k] / max * 100) + '%';
      row.querySelector('.bar-val').textContent = t[k];
      row.classList.toggle('winner', final && t[k] === max && max > 0);
    });
  }
  function renderBars() {
    const vc = $('#voteCount'); if (vc) vc.textContent = Object.keys(S.votes).length;
    if (isHost) { if (S.status === 'voting') renderBarsInto($('#liveBars'), false); }
  }

  /* ---------- Результаты ---------- */
  function renderResults() {
    if (S.status !== 'results') return;
    const t = tally();
    const entries = Object.entries(t).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return;
    const [wk] = entries[0];
    const name = S.pairs[wk] ? pairLabel(S.pairs[wk]) : '—';
    if (isHost) {
      $('#winnerName').textContent = '🏆 ' + name;
      const w = $('#winnerImg');
      if (!w.dataset.k) {
        w.dataset.k = wk;
        w.replaceChildren(...mergedEl(S.pairs[wk]).children);
        w.classList.add('slide', 'active');
        w.style.position = 'relative';
        App.confetti(140);
      }
      renderBarsInto($('#finalBars'), true);
    } else {
      $('#pWinner').textContent = 'Победил дуэт: ' + name;
    }
  }

  /* ---------- Действия ведущего ---------- */
  const startGame = safe(async function () {
    const ids = Object.keys(S.players);
    if (ids.length < 2) { toast('Нужно минимум 2 игрока', 'error'); return; }
    const theme = THEMES[Math.floor(Math.random() * THEMES.length)];
    await root.update({
      theme, pairs: buildPairs(ids), votes: null, results: null, submitted: null,
      sync: { duration: DRAW_SECONDS, left: DRAW_SECONDS }, submitted: null, status: 'drawing'
    });
  }, 'Старт');

  const finishVote = safe(async function () {
    const t = tally();
    await root.child('results').set(t);
    await root.child('status').set('results');
  }, 'Итоги');

  const resetGame = safe(async function () {
    await root.set({ status: 'lobby' });
    Net.resetSaved('game1');
    location.reload();
  }, 'Сброс');

  /* ---------- Инициализация ---------- */
  function initHost() {
    $('#hostView').hidden = false;
    // QR-код с адресом входа для игроков
    const joinUrl = App.baseUrl() + 'index.html?game=game1&room=' + Net.roomId;
    $('#joinUrl').textContent = joinUrl;
    if (window.QRCode) new QRCode($('#qrcode'), { text: joinUrl, width: 230, height: 230, colorDark: '#0a1f12', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    // Если ведущий перезагрузил страницу — возвращаемся в актуальную фазу
    $('#startBtn').addEventListener('click', debounce(startGame, 300));
    $('#skipDrawBtn').addEventListener('click', () => maybeFinishDrawing(true));
    $('#toVoteBtn').addEventListener('click', () => root.child('status').set('voting'));
    $('#finishVoteBtn').addEventListener('click', finishVote);
    $('#resetBtn').addEventListener('click', resetGame);
    $('#prevBtn').addEventListener('click', () => moveGallery(-1));
    $('#nextBtn').addEventListener('click', () => moveGallery(1));
    // Свайп по карусели
    let sx = 0;
    const car = $('#carousel');
    car.addEventListener('pointerdown', (e) => { sx = e.clientX; });
    car.addEventListener('pointerup', (e) => { const dx = e.clientX - sx; if (Math.abs(dx) > 50) moveGallery(dx < 0 ? 1 : -1); });
    document.addEventListener('keydown', (e) => { if (S.status !== 'gallery') return; if (e.key === 'ArrowRight') moveGallery(1); if (e.key === 'ArrowLeft') moveGallery(-1); });
  }

  const joinGame = safe(async function () {
    $('#playerView').hidden = false;
    $('#meName').textContent = store.name;
    $('#meAvatar').appendChild(App.makeAvatar(store.name, true));
    showPhase('player', 'lobby');
    buildPalette();
    bindCanvas();
    // Регистрируем себя; запись удаляется при отключении
    const me = root.child('players/' + store.playerId);
    await me.set({ name: store.name, joinedAt: Date.now() });
    me.onDisconnect().remove();
    $('#submitBtn').addEventListener('click', debounce(() => submitDrawing(false), 300));
  }, 'Вход');

  document.addEventListener('DOMContentLoaded', async () => {
    App.startSnow(32);
    initParallax();
    if (!isHost && !App.requireName()) return;
    const room = await App.connect('game1');
    if (!room) return;
    root = Net.ref('game1');
    // Подписки создаём после подключения: слушатели сразу получат текущее состояние
    listen();
    if (isHost) initHost(); else joinGame();
  });
})();
