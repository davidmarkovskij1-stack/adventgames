/* =========================================================
   app.js — общая логика: роль, имя, playerId, утилиты, toast,
   снег, конфетти, ripple, подключение к комнате
   ========================================================= */
(function () {
  'use strict';

  const LS = {
    role: 'advent_role',
    name: 'advent_name',
    pid: 'advent_pid'
  };

  /* ---------- Утилиты ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /** Debounce: вызывает функцию после паузы в вызовах */
  function debounce(fn, wait = 250) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  /** Throttle: не чаще одного вызова за wait мс (первый вызов — сразу) */
  function throttle(fn, wait = 300) {
    let last = 0;
    return function (...args) {
      const now = Date.now();
      if (now - last >= wait) {
        last = now;
        return fn.apply(this, args);
      }
    };
  }

  /** Короткий уникальный id */
  function uid() {
    return 'p_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  /** Экранирование текста (на случай, если где-то используется innerHTML) */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** Цвета аватара по имени */
  const AVATARS = [
    ['#f0d77a', '#d4af37'], ['#ff9a9e', '#c9302c'], ['#a1ffce', '#00c27a'],
    ['#9be7ff', '#2f8cff'], ['#d9a7ff', '#b026ff'], ['#ffd1a1', '#ff8a2f']
  ];
  function avatarColors(name) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return AVATARS[h % AVATARS.length];
  }
  /** Создаёт элемент-аватар */
  function makeAvatar(name, large = false) {
    const el = document.createElement('span');
    el.className = 'avatar' + (large ? ' lg' : '');
    const [a, b] = avatarColors(name);
    el.style.setProperty('--av1', a);
    el.style.setProperty('--av2', b);
    el.textContent = (String(name).trim()[0] || '?').toUpperCase();
    return el;
  }

  /* ---------- Состояние пользователя ---------- */
  const store = {
    get role() { return localStorage.getItem(LS.role) || 'player'; },
    set role(v) { localStorage.setItem(LS.role, v); },
    get name() { return localStorage.getItem(LS.name) || ''; },
    set name(v) { localStorage.setItem(LS.name, String(v).trim().slice(0, 18)); },
    get playerId() {
      let id = localStorage.getItem(LS.pid);
      if (!id) { id = uid(); localStorage.setItem(LS.pid, id); }
      return id;
    }
  };

  /* ---------- Toast-уведомления ---------- */
  function toast(message, type = 'info', ms = 3200) {
    let stack = $('.toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      stack.setAttribute('role', 'status');
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = message;
    stack.appendChild(el);
    // Ограничим стек, чтобы не засорять экран
    while (stack.children.length > 4) stack.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }, ms);
  }

  /** Error boundary: оборачивает функцию, ошибки показывает через toast */
  function safe(fn, label = 'Ошибка') {
    return function (...args) {
      try {
        const res = fn.apply(this, args);
        if (res && typeof res.catch === 'function') {
          res.catch((e) => { console.error(e); toast(label + ': ' + (e.message || e), 'error'); });
        }
        return res;
      } catch (e) {
        console.error(e);
        toast(label + ': ' + (e.message || e), 'error');
      }
    };
  }

  // Глобальные ловушки ошибок
  window.addEventListener('error', (e) => toast('Что-то пошло не так: ' + (e.message || 'ошибка'), 'error'));
  window.addEventListener('unhandledrejection', (e) => toast('Ошибка: ' + ((e.reason && e.reason.message) || e.reason), 'error'));

  /* ---------- Снегопад ---------- */
  function startSnow(count = 36, glyph = '❄') {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = document.createElement('div');
    layer.className = 'snow-layer';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const f = document.createElement('span');
      f.className = 'snowflake';
      f.textContent = glyph;
      f.style.left = Math.random() * 100 + 'vw';
      f.style.fontSize = (0.6 + Math.random() * 1.1).toFixed(2) + 'rem';
      f.style.opacity = (0.35 + Math.random() * 0.6).toFixed(2);
      f.style.animationDuration = (9 + Math.random() * 14).toFixed(1) + 's';
      f.style.animationDelay = (-Math.random() * 20).toFixed(1) + 's';
      f.style.setProperty('--drift', (Math.random() * 120 - 60).toFixed(0) + 'px');
      frag.appendChild(f);
    }
    layer.appendChild(frag);
    document.body.appendChild(layer);
  }

  /* ---------- Конфетти ---------- */
  function confetti(count = 120) {
    const colors = ['#d4af37', '#c9302c', '#00ff88', '#b026ff', '#f7f4ec', '#ff2e63', '#00e5ff'];
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const c = document.createElement('i');
      c.className = 'confetti';
      const angle = Math.random() * Math.PI * 2;
      const dist = 160 + Math.random() * Math.max(window.innerWidth, 600) * 0.6;
      c.style.setProperty('--x', Math.cos(angle) * dist + 'px');
      c.style.setProperty('--y', Math.sin(angle) * dist * 0.9 + 220 + 'px');
      c.style.setProperty('--r', (Math.random() * 1080 - 540).toFixed(0) + 'deg');
      c.style.setProperty('--d', (1.6 + Math.random() * 1.8).toFixed(2) + 's');
      c.style.setProperty('--c', colors[i % colors.length]);
      frag.appendChild(c);
    }
    layer.appendChild(frag);
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 4000);
  }

  /* ---------- Ripple-эффект на кнопках ---------- */
  function attachRipple(root = document) {
    root.addEventListener('pointerdown', (e) => {
      const target = e.target.closest('.btn, .bet-btn, .vote-card, .knock-btn');
      if (!target || target.disabled) return;
      const rect = target.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const dot = document.createElement('span');
      dot.className = 'ripple-dot';
      dot.style.width = dot.style.height = size + 'px';
      dot.style.left = e.clientX - rect.left - size / 2 + 'px';
      dot.style.top = e.clientY - rect.top - size / 2 + 'px';
      if (getComputedStyle(target).position === 'static') target.style.position = 'relative';
      target.style.overflow = 'hidden';
      target.appendChild(dot);
      dot.addEventListener('animationend', () => dot.remove());
    }, { passive: true });
  }

  /** Haptic-отклик (если поддерживается) */
  function vibrate(pattern = 30) {
    if (navigator.vibrate) { try { navigator.vibrate(pattern); } catch (_) { /* игнор */ } }
  }

  /** Плавная анимация числа (requestAnimationFrame) */
  function animateNumber(el, to, duration = 700) {
    const from = Number(el.dataset.value || 0);
    el.dataset.value = to;
    if (from === to) { el.textContent = Math.round(to); return; }
    const start = performance.now();
    function frame(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * eased);
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ---------- Подключение к комнате (PeerJS) ---------- */
  /** Берёт код комнаты из адреса (?room=XXXXX) */
  function roomFromUrl() {
    const r = new URLSearchParams(location.search).get('room');
    return r ? r.trim().toUpperCase() : '';
  }

  /** Обновляет бейдж статуса соединения */
  function setConnChip(state, detail) {
    const chip = $('#roleChip');
    if (!chip) return;
    const live = state === 'open';
    chip.classList.toggle('live', live);
    if (state === 'open') chip.textContent = (store.role === 'host' ? 'Ведущий · ' + detail : 'Игрок: ' + store.name);
    else if (state === 'reconnecting') chip.textContent = 'Переподключение…';
    else if (state === 'error') chip.textContent = 'Ошибка связи';
    else chip.textContent = 'Подключение…';
  }

  /**
   * Запускает сеть: ведущий создаёт комнату, игрок подключается по коду.
   * Возвращает Promise с кодом комнаты. Ошибки показываются красивым toast.
   */
  async function connect(game) {
    const isHost = store.role === 'host';
    setConnChip('connecting');
    try {
      if (isHost) return await Net.startHost(game, setConnChip);
      const room = roomFromUrl() || sessionStorage.getItem('advent_join_' + game) || '';
      if (!room) { toast('Нет кода комнаты — отсканируйте QR-код ведущего', 'error', 6000); setConnChip('error'); return null; }
      sessionStorage.setItem('advent_join_' + game, room);
      return await Net.startPlayer(game, room, store.playerId, setConnChip);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Не удалось подключиться', 'error', 7000);
      setConnChip('error');
      return null;
    }
  }

  /** Базовый URL сайта (для QR-кода): текущая папка без имени файла */
  function baseUrl() {
    return location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
  }

  /** Обработка клика по переключателю роли и ссылок */
  function requireName(redirect = 'index.html') {
    if (store.role === 'player' && !store.name) {
      location.replace(redirect);
      return false;
    }
    return true;
  }

  // Публичное API
  window.App = {
    $, $$, debounce, throttle, uid, esc, store, toast, safe,
    startSnow, confetti, attachRipple, vibrate, animateNumber,
    connect, roomFromUrl, baseUrl, requireName, makeAvatar, avatarColors
  };

  document.addEventListener('DOMContentLoaded', () => attachRipple());
})();
