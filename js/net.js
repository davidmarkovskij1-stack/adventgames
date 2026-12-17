/* =========================================================
   net.js — сетевой слой на PeerJS (замена Firebase, без сервера)
   ---------------------------------------------------------
   Ведущий хранит всё состояние игры в браузере и рассылает его игрокам.
   Игроки подключаются к ведущему напрямую по коду комнаты (из QR-кода).
   Мини-API повторяет нужную часть Firebase:
     Net.ref(path).on('value', cb)   — подписка на значение
     Net.ref(path).set(v) / .update(obj) / .remove()
     Net.ref(path).transaction(fn, done)
     Net.ref(path).onDisconnect().remove()
   Записи игроков выполняются на ведущем строго по очереди — гонок нет.
   ========================================================= */
(function () {
  'use strict';

  const PREFIX = 'advent-v1-';                       // префикс id в публичном брокере PeerJS
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих символов (0/O, 1/I)

  /* ---------- Работа с деревом состояния ---------- */
  const split = (p) => String(p || '').split('/').filter(Boolean);
  const clone = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));

  function getAt(obj, parts) {
    let cur = obj;
    for (const k of parts) {
      if (cur === null || typeof cur !== 'object' || !(k in cur)) return null;
      cur = cur[k];
    }
    return cur === undefined ? null : cur;
  }

  function setAt(parts, value) {
    if (!parts.length) { N.state = value === null ? {} : value; return; }
    let cur = N.state;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    const last = parts[parts.length - 1];
    if (value === null) delete cur[last]; else cur[last] = value;
  }

  /** Удаляем пустые ветки (поведение как в Firebase) */
  function prune(obj) {
    if (obj === null || typeof obj !== 'object') return;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (v !== null && typeof v === 'object') {
        prune(v);
        if (Object.keys(v).length === 0) delete obj[k];
      }
    }
  }

  /* ---------- Состояние сети ---------- */
  const N = {
    isHost: false,
    peer: null,
    game: '',
    roomId: '',
    state: {},
    listeners: [],
    conns: new Map(),        // pid -> соединение (на ведущем)
    hostConn: null,          // соединение с ведущим (у игрока)
    disconnectOps: [],       // операции «при отключении» (у игрока)
    pending: new Map(),      // ожидающие ответа запросы
    reqId: 1,
    statusCb: null,
    ready: false
  };
  const status = (s, d) => { if (N.statusCb) N.statusCb(s, d); };

  /* ---------- Подписчики ---------- */
  function fire(l) {
    const val = clone(getAt(N.state, split(l.path)));
    const snap = { val: () => clone(val), exists: () => val !== null, key: split(l.path).pop() || null };
    try { l.cb(snap); } catch (e) { console.error(e); }
  }
  const notifyAll = () => N.listeners.slice().forEach(fire);

  /* ---------- Применение операций к дереву ---------- */
  function applySet(path, value) {
    setAt(split(path), value === undefined ? null : clone(value));
    prune(N.state);
  }
  function applyUpdate(path, obj) {
    const base = split(path);
    Object.keys(obj || {}).forEach((k) => applySet([...base, ...split(k)].join('/'), obj[k]));
  }
  function applyOp(op) {
    if (op.op === 'update') applyUpdate(op.path, op.value); else applySet(op.path, op.value);
  }

  /* ---------- Рассылка (объединяем частые записи в один кадр) ---------- */
  let bcastQueued = false;
  function scheduleBroadcast() {
    if (bcastQueued) return;
    bcastQueued = true;
    setTimeout(() => {
      bcastQueued = false;
      // Сохраняем состояние: ведущий переживает случайную перезагрузку страницы
      try { sessionStorage.setItem('advent_state_' + N.game, JSON.stringify(N.state)); } catch (_) { /* переполнение — не критично */ }
      const msg = { t: 'state', s: N.state };
      N.conns.forEach((c) => { if (c.open) c.send(msg); });
      notifyAll();
    }, 25);
  }

  /* ---------- Запросы игрок → ведущий ---------- */
  function request(msg) {
    return new Promise((resolve, reject) => {
      if (!N.hostConn || !N.hostConn.open) { reject(new Error('Нет связи с ведущим')); return; }
      const id = N.reqId++;
      msg.id = id;
      const timer = setTimeout(() => { N.pending.delete(id); reject(new Error('Ведущий не отвечает')); }, 8000);
      N.pending.set(id, (res) => { clearTimeout(timer); resolve(res); });
      N.hostConn.send(msg);
    });
  }

  function write(op) {
    if (N.isHost) { applyOp(op); scheduleBroadcast(); return Promise.resolve(); }
    return request({ t: 'write', op });
  }

  /** Транзакция. У ведущего выполняется сразу. У игрока — compare-and-set на ведущем с повтором. */
  function runTransaction(path, fn, done) {
    const parts = split(path);
    if (N.isHost) {
      const cur = clone(getAt(N.state, parts));
      let next;
      try { next = fn(cur); } catch (e) { if (done) done(e, false, null); return Promise.resolve(); }
      if (next === undefined) { if (done) done(null, false, { val: () => cur }); return Promise.resolve(); }
      applySet(path, next); scheduleBroadcast();
      if (done) done(null, true, { val: () => clone(next) });
      return Promise.resolve();
    }
    const attempt = (left) => {
      const cur = clone(getAt(N.state, parts));
      let next;
      try { next = fn(cur); } catch (e) { if (done) done(e, false, null); return Promise.resolve(); }
      if (next === undefined) { if (done) done(null, false, { val: () => cur }); return Promise.resolve(); }
      return request({ t: 'cas', path, expect: cur, value: clone(next) }).then((res) => {
        if (res && res.ok) { if (done) done(null, true, { val: () => clone(next) }); return null; }
        // Значение успели изменить: берём актуальное и пробуем снова
        if (res) { setAt(parts, clone(res.cur)); }
        if (left > 0) return attempt(left - 1);
        if (done) done(null, false, { val: () => clone(res && res.cur) });
        return null;
      }, (err) => { if (done) done(err, false, null); });
    };
    return attempt(4);
  }

  /* ---------- Публичный Ref ---------- */
  function ref(path) {
    path = split(path).join('/');
    return {
      path,
      child: (c) => ref(path ? path + '/' + split(c).join('/') : split(c).join('/')),
      on(evt, cb) {
        const l = { path, cb };
        N.listeners.push(l);
        if (N.ready) fire(l);
        return cb;
      },
      off(evt, cb) { N.listeners = N.listeners.filter((l) => !(l.path === path && (!cb || l.cb === cb))); },
      once() {
        const val = clone(getAt(N.state, split(path)));
        return Promise.resolve({ val: () => clone(val), exists: () => val !== null });
      },
      set: (value) => write({ op: 'set', path, value: clone(value) }),
      update: (obj) => write({ op: 'update', path, value: clone(obj) }),
      remove: () => write({ op: 'set', path, value: null }),
      transaction: (fn, done) => runTransaction(path, fn, done),
      onDisconnect() {
        return {
          remove() {
            N.disconnectOps.push({ op: 'set', path, value: null });
            // Сообщаем ведущему, что удалить, если мы пропадём
            if (N.hostConn && N.hostConn.open) N.hostConn.send({ t: 'ops', ops: N.disconnectOps });
            return Promise.resolve();
          }
        };
      }
    };
  }

  /* ---------- Ведущий: обработка сообщений игроков ---------- */
  function hostHandle(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'hello':
        conn.pid = msg.pid;
        N.conns.set(msg.pid, conn);
        conn.send({ t: 'state', s: N.state });
        break;
      case 'ops':   // список операций на случай отключения этого игрока
        conn.disconnectOps = Array.isArray(msg.ops) ? msg.ops : [];
        break;
      case 'write':
        applyOp(msg.op);
        conn.send({ t: 'ack', id: msg.id, res: { ok: true } });
        scheduleBroadcast();
        break;
      case 'cas': {
        const cur = clone(getAt(N.state, split(msg.path)));
        if (JSON.stringify(cur) === JSON.stringify(msg.expect)) {
          applySet(msg.path, msg.value);
          conn.send({ t: 'ack', id: msg.id, res: { ok: true } });
          scheduleBroadcast();
        } else {
          conn.send({ t: 'ack', id: msg.id, res: { ok: false, cur } });
        }
        break;
      }
      default: break;
    }
  }

  function hostOnConnection(conn) {
    conn.on('data', (m) => hostHandle(conn, m));
    conn.on('close', () => {
      if (conn.pid && N.conns.get(conn.pid) === conn) {
        N.conns.delete(conn.pid);
        // Игрок пропал: выполняем его операции «при отключении»
        (conn.disconnectOps || []).forEach((op) => applyOp(op));
        scheduleBroadcast();
      }
    });
    conn.on('error', (e) => console.warn('Ошибка соединения', e));
  }

  /* ---------- Запуск ведущего ---------- */
  function newRoomCode() {
    let s = '';
    for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return s;
  }

  function startHost(game, onStatus) {
    N.isHost = true; N.game = game; N.statusCb = onStatus;
    return new Promise((resolve, reject) => {
      if (!window.Peer) { reject(new Error('Не загрузилась библиотека PeerJS. Проверьте интернет.')); return; }
      const key = 'advent_room_' + game;
      const create = (code, tries) => {
        const peer = new Peer(PREFIX + game + '-' + code, { debug: 1 });
        peer.on('open', () => {
          N.peer = peer; N.roomId = code; N.ready = true;
          sessionStorage.setItem(key, code);
          // Восстанавливаем состояние после перезагрузки вкладки ведущего
          try { const saved = sessionStorage.getItem('advent_state_' + game); if (saved) N.state = JSON.parse(saved) || {}; } catch (_) { N.state = {}; }
          peer.on('connection', hostOnConnection);
          status('open', code);
          notifyAll();
          resolve(code);
        });
        peer.on('error', (err) => {
          if (err.type === 'unavailable-id' && tries > 0) { peer.destroy(); sessionStorage.removeItem(key); create(newRoomCode(), tries - 1); return; }
          status('error', err.type || err.message);
          if (!N.ready) reject(err);
        });
        peer.on('disconnected', () => { status('reconnecting'); try { peer.reconnect(); } catch (_) { /* повтор позже */ } });
      };
      create(sessionStorage.getItem(key) || newRoomCode(), 5);
    });
  }

  /* ---------- Запуск игрока ---------- */
  function startPlayer(game, room, pid, onStatus) {
    N.isHost = false; N.game = game; N.statusCb = onStatus;
    return new Promise((resolve, reject) => {
      if (!window.Peer) { reject(new Error('Не загрузилась библиотека PeerJS. Проверьте интернет.')); return; }
      let settled = false;
      const peer = new Peer(undefined, { debug: 1 });
      N.peer = peer;

      const connect = () => {
        const conn = peer.connect(PREFIX + game + '-' + room, { reliable: true });
        N.hostConn = conn;
        let opened = false;
        const timer = setTimeout(() => {
          if (opened) return;
          try { conn.close(); } catch (_) { /* уже закрыто */ }
          if (!settled) { settled = true; reject(new Error('Ведущий не найден. Проверьте, что экран ведущего открыт.')); }
        }, 12000);
        conn.on('open', () => {
          opened = true; clearTimeout(timer);
          conn.send({ t: 'hello', pid });
          if (N.disconnectOps.length) conn.send({ t: 'ops', ops: N.disconnectOps }); // после переподключения
          N.roomId = room;
          status('open', room);
          if (!settled) { settled = true; resolve(room); }
        });
        conn.on('data', (m) => {
          if (!m) return;
          if (m.t === 'state') { N.state = m.s || {}; N.ready = true; notifyAll(); }
          else if (m.t === 'ack') { const cb = N.pending.get(m.id); if (cb) { N.pending.delete(m.id); cb(m.res); } }
        });
        conn.on('close', () => {
          status('reconnecting');
          setTimeout(() => { if (N.hostConn === conn && !conn.open) connect(); }, 1500);
        });
        conn.on('error', () => { /* обработает close */ });
      };

      peer.on('open', connect);
      peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) { /* повтор позже */ } });
      peer.on('error', (e) => {
        if (e.type === 'peer-unavailable' && !settled) { settled = true; reject(new Error('Комната не найдена. Отсканируйте QR-код заново.')); }
        else console.warn('PeerJS:', e.type);
      });
    });
  }

  window.Net = {
    startHost, startPlayer, ref,
    get isHost() { return N.isHost; },
    get roomId() { return N.roomId; },
    /** Сброс сохранённого состояния и комнаты ведущего (новая игра) */
    resetSaved(game) { sessionStorage.removeItem('advent_state_' + game); },
    /** Серверная метка времени: на ведущем — его часы, на игроке — со смещением */
    now() { return Date.now(); }
  };
})();
