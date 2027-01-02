// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — последний проект.
   Хранит в IndexedDB только описание: имена файлов, размеры, фрагмент, вырезанные паузы, подписи, поворот. Самих видео здесь нет
   (они остаются на устройстве, а при открытии проекта вы выбираете те же файлы). Запись идёт сама, когда что-то меняется;
   пустая очередь стирает проект. Настройки формата и качества и так хранятся отдельно, в localStorage. */
(function () {
  var AV = (window.AV = window.AV || {});
  var DB = 'aspect-video-project', STORE = 'kv', chain = Promise.resolve();

  function open() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('нет IndexedDB')); return; }
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error || new Error('IndexedDB')); };
      r.onblocked = function () { rej(new Error('IndexedDB занята')); };
    });
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
        t.oncomplete = function () { db.close(); res(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { db.close(); rej(t.error); };
        t.onabort = function () { db.close(); rej(t.error || new Error('отменено')); };
      });
    });
  }
  function queue(fn) {                                  // записи идут по очереди и не роняют приложение
    chain = chain.then(fn).catch(function (e) { if (window.logError) window.logError(e, 'проект'); });
    return chain;
  }
  /* Только допустимые поля нужных типов: данные из хранилища не доверяем */
  function clean(m) {
    if (!m || (m.v !== 1 && m.v !== 2) || !Array.isArray(m.items) || !m.items.length) return null;
    var items = [];
    for (var i = 0; i < Math.min(m.items.length, 50); i++) {
      var x = m.items[i];
      if (!x || typeof x.name !== 'string' || typeof x.size !== 'number') continue;
      var num = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? v : null; };
      var caps = Array.isArray(x.caps) ? x.caps.filter(function (c) { return c && typeof c.text === 'string' && num(c.start) !== null && num(c.end) !== null; })
        .slice(0, 500).map(function (c) { var o = { text: c.text.slice(0, 200), start: c.start, end: c.end }; if (Number.isInteger(c.spk) && c.spk >= 0 && c.spk < 20) o.spk = c.spk; return o; }) : [];
      var cuts = Array.isArray(x.cuts) ? x.cuts.filter(function (c) { return Array.isArray(c) && num(c[0]) !== null && num(c[1]) !== null && c[1] > c[0]; }).slice(0, 500).map(function (c) { return [c[0], c[1]]; }) : null;
      var spd = Array.isArray(x.spd) ? x.spd.filter(function (r) { return r && num(r.start) !== null && num(r.end) !== null && r.end > r.start && num(r.speed) !== null && r.speed >= 0.1 && r.speed <= 8; })
        .slice(0, 100).map(function (r) { return { start: r.start, end: r.end, speed: r.speed }; }) : [];
      var frz = Array.isArray(x.frz) ? x.frz.filter(function (f) { return f && num(f.t) !== null && typeof f.dur === 'number' && isFinite(f.dur); }).slice(0, 50).map(function (f) { return { t: f.t, dur: Math.min(10, Math.max(0.5, f.dur)) }; }) : [];
      var vol = Array.isArray(x.vol) ? x.vol.filter(function (v) { return v && num(v.start) !== null && num(v.end) !== null && typeof v.gain === 'number' && isFinite(v.gain); }).slice(0, 100).map(function (v) { return { start: v.start, end: v.end, gain: Math.min(4, Math.max(0, v.gain)) }; }) : [];
      var marks = Array.isArray(x.marks) ? x.marks.filter(function (k) {
        return k && ['arrow', 'frame', 'emoji', 'blur', 'mosaic'].indexOf(k.type) >= 0 && num(k.start) !== null && num(k.end) !== null && typeof k.x === 'number' && typeof k.y === 'number' && typeof k.s === 'number' && isFinite(k.x + k.y + k.s);
      }).slice(0, 50).map(function (k) {
        return { type: k.type, x: Math.min(1, Math.max(0, k.x)), y: Math.min(1, Math.max(0, k.y)), s: Math.min(0.8, Math.max(0.03, k.s)), rot: typeof k.rot === 'number' && isFinite(k.rot) ? Math.max(-360, Math.min(360, k.rot)) : 0,
          color: typeof k.color === 'string' && /^#[0-9a-f]{6}$/i.test(k.color) ? k.color : '#ff3b30', emo: typeof k.emo === 'string' && (window.AV && AV.MARK_EMOJI ? AV.MARK_EMOJI.indexOf(k.emo) >= 0 : true) ? k.emo : '😀', start: k.start, end: k.end,
          anim: ['none', 'pop', 'pulse', 'shake', 'move'].indexOf(k.anim) >= 0 ? k.anim : 'none', x2: typeof k.x2 === 'number' && isFinite(k.x2) ? Math.min(1, Math.max(0, k.x2)) : k.x, y2: typeof k.y2 === 'number' && isFinite(k.y2) ? Math.min(1, Math.max(0, k.y2)) : k.y,
          w: typeof k.w === 'number' && isFinite(k.w) ? Math.min(1, Math.max(0.03, k.w)) : 0.3, h: typeof k.h === 'number' && isFinite(k.h) ? Math.min(1, Math.max(0.03, k.h)) : 0.2, shape: k.shape === 'oval' ? 'oval' : 'rect', alot: k.alot === true };
      }) : [];
      var tap = x.tap && num(x.tap.x) !== null && num(x.tap.y) !== null ? { x: Math.min(1, x.tap.x), y: Math.min(1, x.tap.y) } : null;
      items.push({
        name: x.name.slice(0, 300), size: x.size, start: num(x.start) || 0, end: num(x.end), cuts: cuts && cuts.length ? cuts : null, caps: caps, tap: tap, spd: spd, marks: marks, frz: frz, vol: vol, rev: x.rev === true,
        rot: [0, 90, 180, 270].indexOf(x.rot) >= 0 ? x.rot : 0, fh: x.fh === true, fv: x.fv === true
      });
    }
    return items.length ? { v: 2, ts: typeof m.ts === 'number' ? m.ts : 0, items: items } : null;
  }
  AV.project = {
    load: async function () { try { return clean(await tx('readonly', function (st) { return st.get('meta'); })); } catch (e) { return null; } },
    save: function (m) { var copy = JSON.parse(JSON.stringify(m)); return queue(function () { return tx('readwrite', function (st) { st.put(copy, 'meta'); }); }); },
    clear: function () { return queue(function () { return tx('readwrite', function (st) { st.clear(); }); }); },
    clean: clean,
    /* Файл проекта (.avproj): описание работы и настройки. Текст разбирается так же осторожно, как данные из хранилища. */
    toFile: function (items, settings) {
      return JSON.stringify({ app: 'aspect-studio-video', v: 2, ts: Date.now(), ver: typeof APP_VERSION === 'string' ? APP_VERSION : '', items: items, settings: settings }, null, 1);
    },
    parseFile: function (text) {
      var o; try { o = JSON.parse(text); } catch (e) { return null; }
      if (!o || o.app !== 'aspect-studio-video') return null;
      var m = clean(o); if (!m) return null;
      var st = {};
      if (o.settings && typeof o.settings === 'object') Object.keys(DEF).forEach(function (k) {
        if (k === 'mGps' || !Object.prototype.hasOwnProperty.call(o.settings, k)) return;
        var v = cleanVal(k, o.settings[k]); if (v !== undefined) st[k] = v;
      });
      m.settings = st; return m;
    }
  };
})();
