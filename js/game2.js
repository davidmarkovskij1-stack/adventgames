/* =========================================================
   game2.js — «Мемный аукцион»
   Сеть: PeerJS (net.js) — /game2/{status, currentLot, bet, leader, knockPhase, players}
   Статусы: lobby → auction → finished
   Ставки выполняются через transaction() — без гонок.
   Синхронизация только через события комнаты (без setInterval).
   ========================================================= */
(function () {
  'use strict';
  const { $, $$, store, toast, safe, debounce, throttle } = App;

  const START_BALANCE = 1000;
  const START_BID = 10;
  const BLITZ_EVERY = 8; // каждый 8-й лот — блиц

  /* ---------- Полный массив лотов (36 шт.) ---------- */
  const LOTS = [
    { name: 'Носок Шрека', emoji: '🧦', type: 'cringe', desc: 'Пахнет болотом. Подлинность не проверена.', value: 120 },
    { name: 'Подписка на тишину', emoji: '🤫', type: 'norm', desc: '12 месяцев без чужих разговоров.', value: 150 },
    { name: 'Тапок бабушки', emoji: '👵', type: 'hype', desc: 'Летающий снаряд. Попадает всегда.', value: 220 },
    { name: 'Дискета WinXP', emoji: '💾', type: 'norm', desc: 'Хранит 1.44 МБ ностальгии.', value: 140 },
    { name: 'Кринж-комплимент', emoji: '🤖', type: 'cringe', desc: '«Ты красивый, как обновление без багов».', value: 90 },
    { name: 'Право на музыку', emoji: '🎵', type: 'hype', desc: 'Ты выбираешь плейлист на весь вечер.', value: 260 },
    { name: 'Невидимый друг', emoji: '👻', type: 'norm', desc: 'Всегда поддержит. Никогда не ответит.', value: 130 },
    { name: 'Пустой энергетик', emoji: '⚡', type: 'cringe', desc: 'Энергия внутри — только в воспоминаниях.', value: 70 },
    { name: 'Мем с котом', emoji: '😹', type: 'hype', desc: 'Тот самый, который все уже видели.', value: 200 },
    { name: 'Заряд 1%', emoji: '🪫', type: 'cringe', desc: 'Живёт на последнем дыхании.', value: 80 },
    { name: 'Wi-Fi соседа', emoji: '📶', type: 'hype', desc: 'Пароль: 12345678. Ну почти.', value: 240 },
    { name: 'Эхо из лифта', emoji: '🛗', type: 'norm', desc: 'Повторяет твои лучшие шутки.', value: 110 },
    { name: 'Сертификат на «потом»', emoji: '📜', type: 'cringe', desc: 'Действителен никогда.', value: 60 },
    { name: 'Золотая пельмень', emoji: '🥟', type: 'hype', desc: 'Единственный в своём роде.', value: 230 },
    { name: 'Плед-невидимка', emoji: '🛌', type: 'norm', desc: 'Греет только в мыслях.', value: 125 },
    { name: 'Скрин «Ты где?»', emoji: '📱', type: 'cringe', desc: 'Двенадцать пропущенных. Все от мамы.', value: 85 },
    { name: 'Мини-динозавр', emoji: '🦖', type: 'hype', desc: 'Карманный. Почти не кусается.', value: 210 },
    { name: 'Чат без уведомлений', emoji: '🔕', type: 'norm', desc: 'Покой за 5 минут.', value: 135 },
    { name: 'Мем-квота на шутку', emoji: '🎤', type: 'hype', desc: 'Одна шутка, которую все оценят.', value: 190 },
    { name: 'Липовый диплом', emoji: '🎓', type: 'cringe', desc: 'Магистр кринжа, МГУ (Мем-Государственный).', value: 75 },
    { name: 'Пиксельный меч', emoji: '🗡️', type: 'norm', desc: 'Урон: 8 бит.', value: 145 },
    { name: 'Печенька судьбы', emoji: '🥠', type: 'norm', desc: '«Сегодня ты что-то купишь».', value: 105 },
    { name: 'Игнор на 5 минут', emoji: '🙉', type: 'cringe', desc: 'Выдаёт право никого не слышать.', value: 65 },
    { name: 'Радужный единорог', emoji: '🦄', type: 'hype', desc: 'Любит радугу и громкую музыку.', value: 270 },
    { name: 'Голос из подвала', emoji: '🎙️', type: 'cringe', desc: 'Бубнит что-то про налоги.', value: 55 },
    { name: 'Костюм картошки', emoji: '🥔', type: 'norm', desc: 'Размер L. Комфортный.', value: 115 },
    { name: 'Тик-ток на 3 секунды', emoji: '⏱️', type: 'hype', desc: 'Вирусный. Но недолго.', value: 215 },
    { name: 'Мем про понедельник', emoji: '📅', type: 'cringe', desc: 'Каждый понедельник в 8:00. Навсегда.', value: 50 },
    { name: 'Пакет из пакета', emoji: '🛍️', type: 'norm', desc: 'Матрёшка из полиэтилена.', value: 100 },
    { name: 'Космический тапок', emoji: '🚀', type: 'hype', desc: 'Побывал на орбите. Возможно.', value: 250 },
    { name: 'Звук Windows 95', emoji: '🔊', type: 'norm', desc: 'Включает ностальгию на полную.', value: 120 },
    { name: 'Эмоциональный кактус', emoji: '🌵', type: 'cringe', desc: 'Колется, но душевно.', value: 70 },
    { name: 'Билет в никуда', emoji: '🎫', type: 'hype', desc: 'Место 13А. Вид — отличный.', value: 195 },
    { name: 'Пончик-призрак', emoji: '🍩', type: 'norm', desc: 'Сладкий. Но его нет.', value: 110 },
    { name: 'Грустный смайлик', emoji: '🥲', type: 'cringe', desc: 'Улыбается сквозь слёзы.', value: 60 },
    { name: 'Золотой мем', emoji: '🏅', type: 'hype', desc: 'Главный мем вечера. Бесценно.', value: 300 }
  ];

  const TITLES = ['Король кринжа 👑', 'Мем-магнат 💎', 'Коллекционер хайпа 🔥', 'Скупщик носков 🧦', 'Шопоголик 🛍️', 'Тихий инвестор 🕶️'];
  const KNOCK_LABELS = ['', 'Стук 1', 'Стук 2', 'ПРОДАНО'];

  const isHost = store.role === 'host';
  let root = null; // ссылка на /game2 (создаётся после подключения)

  const S = { status: 'lobby', lotIndex: -1, bet: 0, leader: null, knock: 0, players: {}, blitz: null, order: [] };
  let currentPhase = null;
  let lastBet = 0;

  /* ---------- Утилиты ---------- */
  function showPhase(view, phase) {
    $$(view === 'host' ? '[data-phase]' : '[data-pphase]').forEach((el) => {
      const name = el.dataset.phase || el.dataset.pphase;
      const on = name === phase;
      if (on && el.hidden) { el.hidden = false; el.classList.remove('appear'); void el.offsetWidth; el.classList.add('appear'); }
      else if (!on) el.hidden = true;
    });
  }
  function flash(red) {
    const f = $('#flash');
    f.classList.toggle('red', !!red);
    f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  }
  function currentLot() { return S.order[S.lotIndex] !== undefined ? LOTS[S.order[S.lotIndex]] : null; }
  const isBlitz = () => !!S.blitz;

  /* ---------- Подписки на состояние комнаты (никаких setInterval) ---------- */
  function listen() {
    root.child('status').on('value', safe((s) => { S.status = s.val() || 'lobby'; onStatus(); }, 'Статус'));
    root.child('order').on('value', safe((s) => { S.order = s.val() || []; renderLot(); }, 'Порядок'));
    root.child('currentLot').on('value', safe((s) => { S.lotIndex = s.val() === null ? -1 : s.val(); renderLot(); }, 'Лот'));
    root.child('blitz').on('value', safe((s) => { S.blitz = s.val(); renderLot(); }, 'Блиц'));
    // Ставка и лидер хранятся ОДНИМ узлом, чтобы их нельзя было рассинхронизировать
    root.child('bid').on('value', safe((s) => {
      const b = s.val() || { amount: 0, leader: null };
      S.bet = b.amount || 0;
      S.leader = b.leader || null;
      renderBet(); renderLeader();
    }, 'Ставка'));
    root.child('knockPhase').on('value', safe((s) => { onKnock(s.val() || 0); }, 'Стук'));
    root.child('players').on('value', safe((s) => { S.players = s.val() || {}; renderPlayers(); renderMe(); if (S.status === 'finished') renderFinal(); }, 'Игроки'));
  }

  function onStatus() {
    if (S.status === currentPhase) return;
    const prev = currentPhase;
    currentPhase = S.status;
    showPhase(isHost ? 'host' : 'player', S.status);
    if (S.status === 'finished') { renderFinal(); if (prev) App.confetti(180); }
  }

  /* ---------- Отрисовка лота ---------- */
  let lastLotKey = null;
  function renderLot() {
    const lot = currentLot();
    document.body.classList.toggle('blitz', isBlitz());
    if (!lot) return;
    const key = S.lotIndex + ':' + (S.blitz || '');
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    const setType = (id) => { const e = $(id); if (e) { e.textContent = lot.type; e.className = 'type-badge ' + lot.type; } };
    const setTitle = (id) => { const e = $(id); if (e) { e.textContent = lot.name; e.dataset.text = lot.name; } };
    // Хост
    set('#lotNum', S.lotIndex + 1); set('#lotTotal', S.order.length);
    setType('#lotType'); set('#lotEmoji', lot.emoji); setTitle('#lotTitle'); set('#lotDesc', lot.desc);
    set('#blitzMult', S.blitz ? '×' + S.blitz : '');
    const worth = Math.round(lot.value * (S.blitz || 1));
    set('#lotDesc', lot.desc + '  ·  Ценность: ' + worth + ' ★' + (S.blitz ? ' (×' + S.blitz + ')' : ''));
    // Игрок
    setType('#pLotType'); set('#pLotEmoji', lot.emoji); setTitle('#pLotTitle');
    set('#pLotWorth', 'Ценность: ' + worth + ' ★' + (S.blitz ? ' (блиц ×' + S.blitz + ')' : ''));
    const pb = $('#pBlitz'); if (pb) pb.textContent = S.blitz ? '⚡ БЛИЦ ×' + S.blitz + ' ⚡' : '';
    if (key !== lastLotKey) {
      lastLotKey = key;
      lastBet = 0; // новый лот — начинаем счёт ставок заново
      const card = $('#lotCard') || $('.lot-card');
      if (card) { card.classList.remove('appear'); void card.offsetWidth; card.classList.add('appear'); }
      if (S.blitz) { flash(true); App.vibrate([60, 40, 60]); }
      if (!isHost && S.lotIndex >= 0 && S.blitz) toast('⚡ БЛИЦ ×' + S.blitz + '! Цена лота изменена', 'error');
    }
    updateBetButtons();
  }

  /* ---------- Ставка и лидер ---------- */
  function renderBet() {
    const text = S.bet > 0 ? S.bet : START_BID;
    [$('#betDisplay'), $('#pBet')].forEach((el) => {
      if (!el) return;
      el.textContent = text;
      if (S.bet > lastBet) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    });
    if (S.bet > lastBet && S.bet > 0) flash(false);
    lastBet = S.bet;
    updateBetButtons();
  }

  function renderLeader() {
    const p = S.leader ? S.players[S.leader] : null;
    if (isHost) {
      const box = $('#leaderBox'), none = $('#noLeader');
      box.hidden = !p; none.hidden = !!p;
      if (p) {
        const av = $('#leaderAvatar'); av.replaceChildren(App.makeAvatar(p.name));
        $('#leaderName').textContent = p.name;
      }
    } else {
      $('#pLeader').textContent = p ? (S.leader === store.playerId ? '👑 Лидер — ты!' : 'Лидер: ' + p.name) : 'Ставок пока нет';
    }
    updateBetButtons();
  }

  /* ---------- Кнопки ставок игрока ---------- */
  function updateBetButtons() {
    if (isHost) return;
    const me = S.players[store.playerId];
    const bal = me ? me.balance : 0;
    const iAmLeader = S.leader === store.playerId;
    const live = S.status === 'auction' && S.knock < 3 && currentLot();
    $$('#betButtons .bet-btn').forEach((b) => {
      const inc = Number(b.dataset.inc);
      const need = (S.bet || START_BID - 1) + inc;
      b.disabled = !live || iAmLeader || need > bal;
    });
    const hint = $('#betHint');
    if (hint) hint.textContent = iAmLeader ? 'Ты лидируешь — ждём конкурентов' : (live ? 'Нажми, чтобы перебить ставку' : 'Торги закрыты');
  }

  /* ---------- Стуки ---------- */
  function onKnock(n) {
    const prev = S.knock;
    S.knock = n;
    if (isHost) {
      $$('#knockDots .knock-dot').forEach((d, i) => d.classList.toggle('on', i < n));
      $('#knock1').disabled = n >= 1;
      $('#knock2').disabled = n !== 1;
      $('#knockSold').disabled = n >= 3;
    }
    if (n > prev && n > 0) {
      flash(n === 3);
      App.vibrate(n === 3 ? [100, 50, 100] : 40);
      if (!isHost) toast(KNOCK_LABELS[n] + '!', n === 3 ? 'error' : 'info', 1500);
    }
    updateBetButtons();
  }

  /* ---------- Игроки / баланс ---------- */
  const rendered = new Map();
  function renderPlayers() {
    const ul = $('#hostPlayers');
    const ids = Object.keys(S.players);
    if (ul) {
      ids.forEach((id) => {
        if (rendered.has(id)) return;
        const li = document.createElement('li'); li.className = 'player-chip';
        li.append(App.makeAvatar(S.players[id].name));
        const sp = document.createElement('span'); sp.textContent = S.players[id].name; li.append(sp);
        ul.append(li); rendered.set(id, li);
      });
      rendered.forEach((li, id) => { if (!ids.includes(id)) { li.remove(); rendered.delete(id); } });
    }
    const pc = $('#playerCount'); if (pc) pc.textContent = ids.length;
    const sb = $('#startBtn'); if (sb) sb.disabled = ids.length < 1;
    updateBetButtons();
  }

  function renderMe() {
    if (isHost) return;
    const me = S.players[store.playerId];
    if (!me) return;
    App.animateNumber($('#balance'), me.balance);
    // Инвентарь: добавляем только новые эмодзи
    const inv = $('#inventory');
    const items = me.items ? Object.values(me.items) : [];
    while (inv.children.length < items.length) {
      const s = document.createElement('span'); s.textContent = items[inv.children.length]; inv.append(s);
    }
  }

  /* ---------- Ставка через transaction() ---------- */
  const placeBet = safe(function (inc) {
    if (!S.players[store.playerId]) return;
    App.vibrate(15);
    // Транзакция по узлу bid: сумма и лидер меняются атомарно.
    // Баланс читаем в момент выполнения, а не из старой копии.
    return root.child('bid').transaction((cur) => {
      const bid = cur || { amount: 0, leader: null };
      const meNow = S.players[store.playerId];
      if (!meNow || S.knock >= 3 || bid.leader === store.playerId) return; // abort
      const next = (bid.amount > 0 ? bid.amount : START_BID - 1) + inc;
      if (next > meNow.balance) return; // не хватает монет — abort
      return { amount: next, leader: store.playerId };
    }, (err, committed, snap) => {
      if (err) { toast('Не удалось поставить: ' + err.message, 'error'); return; }
      if (!committed) { toast('Ставка не принята: тебя уже перебили или не хватает монет', 'error'); return; }
      // Новая ставка сбрасывает стуки
      root.child('knockPhase').set(0);
      toast('Твоя ставка: ' + snap.val().amount + ' 🪙', 'success', 1600);
    });
  }, 'Ставка');
  // Throttle — защита от случайного дабл-тапа
  const placeBetThrottled = throttle(placeBet, 350);

  /* ---------- Действия ведущего ---------- */
  function shuffledOrder() {
    const idx = LOTS.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    return idx.slice(0, 24); // 24 лота за игру
  }

  const startAuction = safe(async function () {
    const updates = { status: 'auction', order: shuffledOrder(), currentLot: 0, bid: null, knockPhase: 0, blitz: null, sold: null };
    // Стартовые балансы
    Object.keys(S.players).forEach((id) => { updates['players/' + id + '/balance'] = START_BALANCE; updates['players/' + id + '/items'] = null; updates['players/' + id + '/spent'] = 0; });
    await root.update(updates);
  }, 'Старт');

  async function nextLot() {
    const next = S.lotIndex + 1;
    if (next >= S.order.length) { await root.update({ status: 'finished', knockPhase: 0 }); return; }
    // Блиц каждый N-й лот: множитель 0.1 или 5.0
    const blitz = (next + 1) % BLITZ_EVERY === 0 ? (Math.random() < 0.5 ? 0.1 : 5) : null;
    await root.update({ currentLot: next, bid: null, knockPhase: 0, blitz, sold: null });
  }

  const knock = safe(async function (n) {
    if (S.knock >= n) return;
    await root.child('knockPhase').set(n);
    if (n === 3) await sellLot();
  }, 'Стук');

  /** Продажа лота: списываем баланс у лидера и выдаём предмет */
  const sellLot = safe(async function () {
    const lot = currentLot();
    const soldIndex = S.lotIndex;
    if (!lot) return;
    // Атомарно помечаем лот проданным: второй вызов для того же лота ничего не сделает
    let first = false;
    await new Promise((res) => root.child('sold').transaction((cur) => {
      if (cur === soldIndex) return; // уже продан
      return soldIndex;
    }, (e, committed) => { first = !!committed; res(); }));
    if (!first) return;

    if (S.leader) {
      const pid = S.leader, price = S.bet;
      const worth = Math.round(lot.value * (S.blitz || 1));
      await root.child('players/' + pid).transaction((p) => {
        if (!p) return;
        p.balance = Math.max(0, (p.balance || 0) - price);
        p.spent = (p.spent || 0) + price;
        p.score = (p.score || 0) + worth;
        p.items = p.items || {};
        p.items['i' + soldIndex] = lot.emoji;
        return p;
      });
      const who = S.players[pid] ? S.players[pid].name : 'игрок';
      toast('Продано: ' + lot.name + ' → ' + who + ' за ' + price, 'success');
    } else {
      toast('Лот не продан — ставок не было');
    }
    // Пауза, чтобы зал увидел «ПРОДАНО», затем следующий лот
    await new Promise((r) => setTimeout(r, 1400));
    if (S.lotIndex === soldIndex) await nextLot();
  }, 'Продажа');

  const resetGame = safe(async function () {
    await root.set({ status: 'lobby' });
    Net.resetSaved('game2');
    location.reload();
  }, 'Сброс');

  /* ---------- Финал ---------- */
  let finalRendered = false;
  function renderFinal() {
    const list = Object.entries(S.players).map(([id, p]) => ({ id, ...p }))
      .sort((a, b) => ((b.score || 0) + (b.balance || 0) / 10) - ((a.score || 0) + (a.balance || 0) / 10));
    if (isHost) {
      const box = $('#leaderboard');
      box.replaceChildren();
      list.forEach((p, i) => {
        const row = document.createElement('div'); row.className = 'board-row'; row.style.animationDelay = (i * 0.12) + 's';
        const rk = document.createElement('span'); rk.className = 'rank-badge r' + (i + 1); rk.textContent = i + 1;
        const info = document.createElement('div');
        const nm = document.createElement('b'); nm.textContent = p.name;
        const tt = document.createElement('div'); tt.className = 'board-title'; tt.textContent = TITLES[i % TITLES.length];
        const items = document.createElement('div'); items.className = 'inventory'; items.style.marginTop = '4px';
        Object.values(p.items || {}).forEach((e) => { const s = document.createElement('span'); s.textContent = e; s.style.fontSize = '1.1rem'; items.append(s); });
        info.append(nm, tt, items);
        const sc = document.createElement('b'); sc.className = 'mono'; sc.textContent = (p.score || 0) + ' ★'; sc.style.color = 'var(--accent)';
        row.append(rk, App.makeAvatar(p.name), info, sc);
        box.append(row);
      });
    } else {
      const idx = list.findIndex((p) => p.id === store.playerId);
      if (idx >= 0) {
        $('#myPlace').textContent = (idx + 1) + ' место';
        $('#myTitle').textContent = TITLES[idx % TITLES.length];
        const fi = $('#finalInventory'); fi.replaceChildren();
        Object.values(list[idx].items || {}).forEach((e) => { const s = document.createElement('span'); s.textContent = e; fi.append(s); });
      }
    }
  }

  /* ---------- Инициализация ---------- */
  function initHost() {
    $('#hostView').hidden = false;
    const joinUrl = App.baseUrl() + 'index.html?game=game2&room=' + Net.roomId;
    $('#joinUrl').textContent = joinUrl;
    if (window.QRCode) new QRCode($('#qrcode'), { text: joinUrl, width: 230, height: 230, colorDark: '#0d0d0d', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    $('#startBtn').addEventListener('click', debounce(startAuction, 300));
    $('#knock1').addEventListener('click', () => knock(1));
    $('#knock2').addEventListener('click', () => knock(2));
    $('#knockSold').addEventListener('click', () => knock(3));
    $('#skipLotBtn').addEventListener('click', safe(nextLot, 'Пропуск'));
    $('#resetBtn').addEventListener('click', resetGame);
  }

  const joinGame = safe(async function () {
    $('#playerView').hidden = false;
    $('#meName').textContent = store.name;
    $('#meAvatar').append(App.makeAvatar(store.name, true));
    showPhase('player', 'lobby');
    const me = root.child('players/' + store.playerId);
    // Не затираем баланс при повторном входе
    const snap = await me.once('value');
    if (!snap.exists()) await me.set({ name: store.name, balance: START_BALANCE, score: 0, spent: 0 });
    else await me.child('name').set(store.name);
    $$('#betButtons .bet-btn').forEach((b) => b.addEventListener('click', () => placeBetThrottled(Number(b.dataset.inc))));
  }, 'Вход');

  document.addEventListener('DOMContentLoaded', async () => {
    App.startSnow(22, '✦');
    if (!isHost && !App.requireName()) return;
    const room = await App.connect('game2');
    if (!room) return;
    root = Net.ref('game2');
    listen();
    if (isHost) initHost(); else joinGame();
  });
})();
