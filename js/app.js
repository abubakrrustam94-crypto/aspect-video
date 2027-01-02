// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — интерфейс: очередь, превью, настройки, экспорт */
(function () {
  /* смешанные версии (index.html из старого кэша, скрипты новые): не стартуем, heal.js сам очистит кэш и перезагрузит страницу */
  var mv = document.querySelector('meta[name="av-version"]');
  if (mv && typeof APP_VERSION !== 'undefined' && mv.content !== APP_VERSION) return;
  var AV = window.AV;
  var video = $('#video'), pv = $('#preview'), pctx = pv.getContext('2d', { alpha: false });
  var Q = [], cur = -1, uid = 0;
  var busy = false, abort = null, wmImg = null, wl = null, stripToken = 0;
  var results = [], FS = null, CS = null;
  var VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|3gp|ts|mts|m2ts|ogv)$/i;

  /* ---------- вспомогательное ---------- */
  function item() { return Q[cur] || null; }
  function wmObj() {
    return { on: S.wmOn, type: S.wmType, text: S.wmText, color: S.wmColor, shadow: S.wmShadow, opacity: S.wmOpacity,
      size: S.wmSize, pos: S.wmPos, margin: S.wmMargin, angle: S.wmAngle, when: S.wmWhen, sec: S.wmSec };
  }
  /* shortOver и fmtOver нужны предпросмотру результата: он меньше и всегда MP4/WebM */
  function outSize(it, shortOver, fmtOver) {
    var o = AV.orientedSize(it.vw, it.vh, it.rot), f = fmtOver || S.format;
    return AV.computeSize(S.rw, S.rh, shortOver != null ? shortOver : (f === 'gif' ? Math.min(S.short || 480, 480) : S.short), o.w, o.h);
  }
  /* отрезки исходника, которые попадут в результат: целый фрагмент или куски между вырезанными паузами */
  function segsOf(it) { return it.cuts && it.cuts.length ? it.cuts : [[it.start, it.end]]; }
  function srcDur(it) { return segsOf(it).reduce(function (a, g) { return a + (g[1] - g[0]); }, 0); }
  /* Скорость кусками: it.spd = [{ start, end, speed }] в секундах исходника. Вне кусков идёт общая скорость S.speed.
     piecesIn режет отрезки на куски с одной скоростью; куски вне фрагмента и вырезанных пауз в результат не попадают. */
  function rangesOf(it) { return it && it.spd && it.spd.length ? it.spd.slice().sort(function (a, b) { return a.start - b.start; }) : []; }
  function piecesIn(it, base) {
    var rs = rangesOf(it), out = [];
    base.forEach(function (sg) {
      var b = sg[1], cur = sg[0];
      rs.forEach(function (r) {
        if (r.end <= cur || r.start >= b) return;
        var a2 = Math.max(cur, r.start), e2 = Math.min(b, r.end);
        if (a2 > cur) out.push({ start: cur, end: a2, speed: S.speed });
        out.push({ start: a2, end: e2, speed: r.speed }); cur = e2;
      });
      if (cur < b) out.push({ start: cur, end: b, speed: S.speed });
    });
    /* стоп-кадры: из куска вырезаем 0,04 с и растягиваем на нужную длину; звук такого куска молчит (frz) */
    (it && it.frz ? it.frz.slice().sort(function (x, y) { return x.t - y.t; }) : []).forEach(function (f) {
      for (var i = 0; i < out.length; i++) {
        var pc = out[i]; if (pc.frz) continue;
        if (f.t >= pc.start - 0.001 && f.t < pc.end - 0.045) {
          var tt = Math.max(f.t, pc.start), e2 = Math.min(pc.end, tt + 0.04), add = [];
          if (tt > pc.start + 0.001) add.push({ start: pc.start, end: tt, speed: pc.speed });
          add.push({ start: tt, end: e2, speed: (e2 - tt) / f.dur, frz: true });
          if (pc.end - e2 > 0.001) add.push({ start: e2, end: pc.end, speed: pc.speed });
          Array.prototype.splice.apply(out, [i, 1].concat(add)); break;
        }
      }
    });
    return out;
  }
  /* правки (скорость, стоп-кадры, громкость, наклейки) для копии ролика на отрезке [a, b] исходника */
  function editsFor(it, a, b) {
    return {
      spd: (it.spd || []).filter(function (r) { return r.end > a && r.start < b; }).map(function (r) { return { start: Math.max(r.start, a), end: Math.min(r.end, b), speed: r.speed }; }),
      frz: (it.frz || []).filter(function (f) { return f.t >= a && f.t < b; }).map(function (f) { return Object.assign({}, f); }),
      vol: (it.vol || []).filter(function (v) { return v.end > a && v.start < b; }).map(function (v) { return Object.assign({}, v); }),
      marks: (it.marks || []).filter(function (k) { return k.end > a && k.start < b; }).map(function (k) { return Object.assign({}, k); })
    };
  }
  function piecesOf(it) { return piecesIn(it, segsOf(it)); }
  function durOf(it) { return piecesOf(it).reduce(function (a, p) { return a + (p.end - p.start) / p.speed; }, 0); }
  function outAt(it, t) {                                // сколько секунд результата прошло к моменту t исходника
    var acc = 0, ps = piecesOf(it);
    for (var i = 0; i < ps.length; i++) {
      if (t >= ps[i].end) acc += (ps[i].end - ps[i].start) / ps[i].speed;
      else { if (t > ps[i].start) acc += (t - ps[i].start) / ps[i].speed; break; }
    }
    return acc;
  }
  function rateAt(it, t) {
    var ps = piecesOf(it);
    for (var i = 0; i < ps.length; i++) if (t >= ps[i].start && t < ps[i].end) return ps[i].frz ? 1 : ps[i].speed;
    return S.speed;
  }
  function setRate() {                                      // только при реальной смене: частые записи playbackRate на телефонах замораживают кадр при живом звуке
    var it = item(), r = Math.min(16, Math.max(0.0625, it ? rateAt(it, video.currentTime) : S.speed));
    if (Math.abs(video.playbackRate - r) > 0.001) video.playbackRate = r;
  }
  function groupDur(items) { return items.reduce(function (a, it) { return a + durOf(it); }, 0); }
  function outFps(dur) { return S.format === 'gif' ? (dur * 15 <= 900 ? 15 : 10) : S.fps; }
  function stabOk(it) {
    return !!(it.stab && it.stab.level === S.stab && it.stab.from <= it.start + 0.05 && it.stab.to >= it.end - 0.05);
  }
  function gradeObj() { var g = { b: S.colBright, c: S.colContrast, s: S.colSat, w: S.colWarm, f: S.colFilter, lut: S.lut !== 'none' && AV.lutGet && AV.lutGet(S.lut) ? { id: S.lut, amt: S.lutAmt } : null }; return AV.hasGrade(g) ? g : null; }
  function rparams(it) {
    return {
      rot: it.rot, fh: it.fh, fv: it.fv, mode: S.mode, color: S.color,
      focusAt: S.mode === 'crop' && S.faceTrack && it.track ? function (t) { return AV.focusAt(it.track, t); } : null,
      stab: S.stab && stabOk(it) ? it.stab : null,
      caps: it.caps && it.caps.length ? it.caps : null,
      marks: it.marks && it.marks.length ? it.marks : null,
      capStyle: { pos: S.capPos, size: S.capSize, color: S.capColor, box: S.capBox, look: S.capLook, font: S.capFont, hi: S.capHi, spk: S.capSpkColor },
      zoom: S.mode === 'crop' ? S.cropZoom : 1,
      grade: gradeObj(),
      pip: pipLive(),
      wm: wmObj(), wmImg: wmImg
    };
  }
  /* dur — длина результата в секундах. При лимите размера битрейт считается из него: 90 % лимита на видео и звук, остальное — запас на контейнер и неточность кодека */
  /* Сколько битрейта нужно кодеку для того же качества, что у H.264: HEVC около 70 %, AV1 около 60 % */
  var CODEC_EFF = { h264: 1, hevc: 0.7, av1: 0.6 };
  function bitrateFor(o, fps, dur, clip, plain) {
    if (S.target && !clip && S.format !== 'gif' && dur > 0)
      return Math.max(100000, Math.min(60000000, Math.floor((S.target * 1048576 * 8 * 0.9) / dur - (S.mute ? 0 : 128000))));
    var eff = clip || plain || S.format !== 'mp4' ? 1 : (CODEC_EFF[S.codec] || 1);
    return Math.max(1000000, Math.min(60000000, Math.round(o.w * o.h * (fps || S.fps) * S.quality * eff)));
  }
  function baseName(f) { return (f.name || 'video').replace(/\.[^.]+$/, ''); }
  function download(url, name) {
    var a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- привязка настроек к элементам ---------- */
  function syncUI() {
    if (window.AV && AV.renderInfo && window.AVTab === 'info') AV.renderInfo(item());
    var tm = $('#targetMb'); if (tm && document.activeElement !== tm) tm.value = [0, 10, 25, 50, 100].indexOf(S.target) >= 0 ? '' : S.target;
    $$('[data-key]').forEach(function (e) {
      var k = e.dataset.key;
      if (e.type === 'checkbox') e.checked = !!S[k];
      else if (document.activeElement !== e) e.value = S[k];
    });
    $$('[data-out]').forEach(function (o) {
      var k = o.dataset.out, v = S[k];
      o.textContent = (k === 'fadeIn' || k === 'fadeOut' ? Number(v).toFixed(1) : String(v).replace('.', ',')) + (o.dataset.unit || '');
    });
    $$('[data-group]').forEach(function (g) {
      var k = g.dataset.group;
      $$('[data-val]', g).forEach(function (b) {
        var on = String(S[k]) === b.dataset.val;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
    Array.prototype.forEach.call($('#presets').children, function (c) { c.classList.toggle('active', c.dataset.id === S.rw + ':' + S.rh); });
    if (document.activeElement !== $('#cw')) $('#cw').value = S.rw;
    if (document.activeElement !== $('#ch')) $('#ch').value = S.rh;
    var cit = item(), fhOn = cit ? cit.fh : S.flipH, fvOn = cit ? cit.fv : S.flipV;
    $('#flipH').setAttribute('aria-pressed', fhOn); $('#flipH').classList.toggle('active', fhOn);
    $('#flipV').setAttribute('aria-pressed', fvOn); $('#flipV').classList.toggle('active', fvOn);
    $('#rotAll').hidden = Q.length < 2;
    var it0 = item(); $('#smoothRow').hidden = S.speed >= 1 && !rangesOf(it0).some(function (r) { return r.speed < 1; });
    $('#colorRow').hidden = S.mode !== 'color';
    $('#faceRow').hidden = S.mode !== 'crop';
    $('#tapNote').hidden = !(S.faceMode === 'tap' && S.faceTrack);
    updateFmtNote();
    $('#modeNote').textContent = {
      blur: 'Поля заполняются размытой копией самого видео.',
      mirror: 'За краями кадра продолжается отражение видео.',
      color: 'Поля заливаются выбранным цветом.',
      smart: 'Поля продолжают цвета края кадра и темнеют к краю экрана: похоже на подсветку.',
      crop: 'Кадр заполняется целиком, края обрезаются. Остальные режимы ничего не режут.'
    }[S.mode];
    $('#wmTextRow').hidden = S.wmType !== 'text';
    $('#wmColorRow').hidden = S.wmType !== 'text';
    $('#wmImgRow').hidden = S.wmType !== 'image';
    $('#wmAngleRow').hidden = S.wmPos !== 'tile';
    $('#wmSecRow').hidden = S.wmWhen !== 'first';
    updateFaceStatus();
    updateNamePreview();
    updateEstimate();
  }
  function fontCheck() {
    var n = $('#capFontNote'); if (!n || !AV.ensureFonts) return;
    var key = S.capFont;
    if (!AV.FONT_FAMILIES[key]) { n.hidden = true; return; }
    AV.ensureFonts([], key).then(function (ok) {
      n.hidden = ok; if (!ok) n.textContent = 'Шрифт не загрузился. Скачайте компонент «Шрифты подписей» на вкладке «Компоненты» или подключитесь к сети. Пока рисуется обычный шрифт.';
      drawSoon();
    });
  }
  function afterSet(k) {
    if (k === 'capFont' || k === '*') fontCheck();
    if (k === '*') Q.forEach(function (it) { it.track = null; it.noFace = false; it.stab = null; });   // поворот у каждого видео свой и от наборов не меняется
    if (k === 'faceMode' || k === 'trackObj') Q.forEach(function (it) { it.track = null; it.noFace = false; });
    if (k === 'faceMode' && S.faceMode === 'tap' && S.faceTrack) toast('Нажмите на нужного человека в превью.');
    if ((k === 'faceMode' || k === 'trackObj') && S.mode === 'crop' && S.faceTrack && item() && (S.trackObj || S.faceMode !== 'tap')) runFaces(item());
    syncUI();
    if (k === 'speed' || k === '*') setRate();
    if (k === 'mute' || k === '*') video.muted = S.mute;
    if (k === 'faceTrack' && S.faceTrack && S.mode === 'crop' && item() && !item().track && !item().noFace) runFaces(item());
    if (k === 'mode' && S.mode === 'crop' && S.faceTrack && item() && !item().track && !item().noFace) runFaces(item());
    if (!/^(col|wm|cap|pip|voice|music|trans|cover|fade)/.test(k)) updateInfo();   // на подпись, цвет и знак размер и длина не влияют: очередь заново не строим
    drawSoon();
  }
  onSet(afterSet);

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-group] [data-val]');
    if (!b) return;
    var g = b.closest('[data-group]'), v = b.dataset.val;
    if (busy) return;
    if (g.dataset.group === 'codec' && CS && CS[v] === false) { toast('Этот кодек не поддерживается на этом устройстве.', true); return; }
    if (g.dataset.group === 'format' && FS && FS[v] === false) { toast('Этот формат не поддерживается в вашем браузере.', true); return; }
    set(g.dataset.group, g.hasAttribute('data-num') ? Number(v) : v);
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t.dataset || !t.dataset.key) return;
    var k = t.dataset.key;
    if (t.type === 'checkbox') set(k, t.checked);
    else if (t.type === 'range') set(k, Number(t.value));
    else set(k, t.value);
  });

  /* ---------- форматы и сценарии ---------- */
  AV.PRESETS.forEach(function (p) {
    var b = el('button', 'chip'); b.type = 'button'; b.dataset.id = p.id;
    b.append(document.createTextNode(p.id), el('small', '', p.hint));
    b.addEventListener('click', function () { if (!busy) setMany({ rw: p.w, rh: p.h }); });
    $('#presets').appendChild(b);
  });
  AV.SCENARIOS.forEach(function (sc) {
    var b = el('button', 'chip', sc.name); b.type = 'button';
    b.addEventListener('click', function () { if (busy) return; setMany(sc.set); toast('Выбрано: ' + sc.name); });
    $('#scenarios').appendChild(b);
  });
  function onCustom() {
    var w = parseInt($('#cw').value, 10), h = parseInt($('#ch').value, 10);
    if (w >= 1 && h >= 1 && !busy) setMany({ rw: Math.min(100, w), rh: Math.min(100, h) });
  }
  $('#cw').addEventListener('input', onCustom);
  $('#ch').addEventListener('input', onCustom);

  /* ---------- вкладки ---------- */
  /* активная вкладка всегда по центру полосы (на узком экране видно соседей и ясно, что есть что листать) */
  function centerTab(b) {
    var bar = b.parentNode;
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    var to = b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2;
    try { bar.scrollTo({ left: to, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } catch (e) { bar.scrollLeft = to; }
  }
  function setTab(name) {
    if (name === 'video') setTimeout(tlStrip, 30);
    window.AVTab = name;
    $$('#settingsTabs [data-tab]').forEach(function (b) {
      var on = b.dataset.tab === name;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on) requestAnimationFrame(function () { centerTab(b); });
    });
    $$('#colSettings .card[data-tab]').forEach(function (c) { c.hidden = c.dataset.tab !== name; });
    ls.set(TAB_KEY, name);
    if (name === 'export') updateEstimate();
    if (name === 'info') AV.renderInfo(item());
    document.dispatchEvent(new CustomEvent('avtab', { detail: name }));
  }
  window.setSettingsTab = setTab;
  $('#settingsTabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });
  $('#settingsTabs').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    var tabs = $$('#settingsTabs [data-tab]'), i = tabs.findIndex(function (b) { return b.getAttribute('aria-selected') === 'true'; });
    i = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[i].focus(); setTab(tabs[i].dataset.tab);
    e.preventDefault();
  });

  /* ---------- тема ---------- */
  function resolvedTheme() {
    var m = ls.get(THEME_KEY);
    return m === 'light' || m === 'dark' ? m : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  }
  function applyTheme() {
    var t = resolvedTheme();
    document.documentElement.dataset.theme = t;
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === 'light' ? '#faf8ff' : '#0f0f14';
    $('#themeBtn use').setAttribute('href', t === 'light' ? '#i-moon' : '#i-sun');
    $('#themeBtn').setAttribute('aria-label', t === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему');
    document.dispatchEvent(new CustomEvent('avtheme'));
  }
  window.applyTheme = applyTheme;
  applyTheme();
  $('#themeBtn').addEventListener('click', function () { ls.set(THEME_KEY, resolvedTheme() === 'light' ? 'dark' : 'light'); applyTheme(); });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () { if (!ls.get(THEME_KEY)) applyTheme(); });

  /* ---------- добавление файлов ---------- */
  function probe(file) {
    return new Promise(function (resolve, reject) {
      var v = document.createElement('video'), url = URL.createObjectURL(file), done = false;
      v.preload = 'metadata'; v.muted = true;
      var fin = function (err) {
        if (done) return; done = true; clearTimeout(timer);
        if (err) { URL.revokeObjectURL(url); reject(err); }
        else resolve({ url: url, vw: v.videoWidth, vh: v.videoHeight, dur: v.duration });
        v.removeAttribute('src'); v.load();
      };
      var timer = setTimeout(function () { fin(new Error('timeout')); }, 15000);
      v.onloadedmetadata = function () { (v.videoWidth && isFinite(v.duration)) ? fin() : fin(new Error('nometa')); };
      v.onerror = function () { fin(new Error('decode')); };
      v.src = url;
    });
  }
  /* Подсказка, почему видео не открылось и как его перевести */
  var helpCmd = '';
  function showFmtHelp(d, n) {
    helpCmd = d.cmd;
    $('#fmtHelpTitle').textContent = d.title;
    $('#fmtHelpText').textContent = d.text + (n > 1 ? ' Не открылось файлов: ' + n + '.' : '');
    $('#fmtHelpCmd').textContent = d.cmd;
    $('#fmtHelp').hidden = false;
  }
  $('#fmtHelpClose').addEventListener('click', function () { $('#fmtHelp').hidden = true; });
  $('#fmtHelpCopy').addEventListener('click', async function () {
    try { await navigator.clipboard.writeText(helpCmd); toast('Команда скопирована. В Termux сначала: pkg install ffmpeg'); }
    catch (e) { toast('Не удалось скопировать: выделите команду вручную.', true); }
  });
  /* H.265, который браузер не показывает: переводим в H.264 программным декодером (компонент «Программный HEVC») */
  var hevcCancel = false;
  async function hevcFallback(f) {
    if (!AV.hevcProbe || !(await AV.hevcProbe(f))) return null;
    var have = false;
    try { var hr = await fetch('vendor/libde265/NOTICE', { cache: 'no-store' }); have = hr.ok && (await hr.text()).length > 20; } catch (e) { have = false; }  // обычный GET: служебный обработчик отдаёт файл из хранилища компонентов, в том числе без сети
    if (f.size > 1.5 * 1073741824) { toast('Это видео H.265 больше 1,5 ГБ: перевод держит результат в памяти и на телефоне не поместится. Переведите его в H.264 на компьютере.', true); return null; }
    if (!have) { toast('Это видео H.265. Чтобы открыть его на этом устройстве, скачайте компонент «Программный HEVC» на вкладке «Компоненты».', true); return null; }
    hevcCancel = false; showProgress(true); setProgress('Перевод H.265 → H.264', 0, 'Запускаю декодер…');
    try {
      var out = await AV.hevcConvert(f, function (fr, tx) { setProgress('Перевод H.265 → H.264', fr, tx); }, { cancel: function () { return hevcCancel; } });
      if (out.hevcInfo && out.hevcInfo.audioNote) toast(out.hevcInfo.audioNote, true);
      else toast('Видео H.265 переведено в H.264 (это делается один раз, на время работы).');
      return out;
    } catch (err) {
      if (!/Отменено/.test(err && err.message)) { toast('Не удалось перевести H.265: ' + (err && err.message), true); logError('HEVC: ' + (err && err.message), 'файл'); }
      return null;
    } finally { showProgress(false); }
  }
  async function addFiles(files) {
    if (AV.probeFormats) AV.probeFormats();
    var list = Array.prototype.filter.call(files, function (f) { return (f.type && f.type.indexOf('video/') === 0) || VIDEO_EXT.test(f.name); });
    if (!list.length) { toast('Это не видео. Выберите видеофайл.', true); return; }
    var first = Q.length === 0, added = 0, failed = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      try {
        var p;
        try { p = await probe(f); }
        catch (e0) { var cf = await hevcFallback(f); if (!cf) throw e0; f = cf; p = await probe(f); }
        Q.push({ id: ++uid, file: f, url: p.url, name: f.name, vw: p.vw, vh: p.vh, dur: p.dur, start: 0, end: p.dur, track: null, noFace: false, caps: [], cuts: null, stab: null, tap: null, sound: null, rot: S.rot, fh: S.flipH, fv: S.flipV });
        added++;
        (function (qi) { AV.readMeta(f, { vw: qi.vw, vh: qi.vh, dur: qi.dur }).then(function (m) { qi.meta = m; if (item() === qi) AV.renderInfo(qi); }); })(Q[Q.length - 1]);
      } catch (err) {
        toast('Не удалось открыть «' + f.name + '». Так бывает с HEVC/H.265, AVI и MKV: переведите в MP4 (H.264) или откройте в Chrome.', true);
        logError('Не открылся файл (' + (f.type || 'тип неизвестен') + ', ' + fmtBytes(f.size) + '): ' + (err && err.message), 'файл');
        failed.push(f);
      }
    }
    if (failed.length) AV.diagnose(failed[failed.length - 1]).then(function (d) { showFmtHelp(d, failed.length); }).catch(function () { /* подсказка не обязательна */ });
    if (!added) return;
    $('#uploadZone').hidden = true; $('#resumeBar').hidden = true;
    $('#previewCard').hidden = false; $('#queueCard').hidden = false; $('#toolbar').hidden = false;
    renderQueue();
    if (first || cur < 0) await select(0);
    else toast('Добавлено видео: ' + added);
  }
  var fi = $('#fileInput');
  $('#uploadZone').addEventListener('click', function (e) { if (!e.target.closest('button')) fi.click(); });
  $('#uploadBtn').addEventListener('click', function () { fi.click(); });
  $('#addMore').addEventListener('click', function () { if (!busy) fi.click(); });
  fi.addEventListener('change', function () { if (fi.files.length) addFiles(fi.files); fi.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); $('#uploadZone').classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); $('#uploadZone').classList.remove('over'); }); });
  document.addEventListener('drop', function (e) { if (!busy && e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

  /* ---------- очередь ---------- */
  function renderQueue() {
    var box = $('#queue'); box.replaceChildren();
    Q.forEach(function (it, i) {
      var row = el('div', 'q-item' + (i === cur ? ' on' : '')); row.setAttribute('role', 'listitem');
      var b = el('button', 'q-main'); b.type = 'button';
      b.append(el('b', '', it.name), el('small', '', it.vw + '×' + it.vh + ' · ' + fmtTime(srcDur(it))));
      if (i === cur) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', function () { if (!busy) select(i); });
      var x = el('button', 'q-x', '✕'); x.type = 'button'; x.setAttribute('aria-label', 'Убрать из очереди: ' + it.name);
      x.addEventListener('click', function () { if (!busy) removeItem(i); });
      row.append(b, x); box.appendChild(row);
    });
    $('#qCount').textContent = Q.length > 1 ? Q.length + ' шт.' : '';
    $('#qPos').textContent = (cur + 1) + ' из ' + Q.length;
    $('#prevItem').disabled = Q.length < 2 || cur <= 0;
    $('#nextItem').disabled = Q.length < 2 || cur >= Q.length - 1;
    $('#saveAllBtn').hidden = Q.length < 2;
    $('#applyAll').hidden = Q.length < 2;
    $('#saveAllBtn span').textContent = 'Сохранить все (' + Q.length + ')';
  }
  function removeItem(i) {
    URL.revokeObjectURL(Q[i].url);
    Q.splice(i, 1);
    if (!Q.length) {
      cur = -1; video.removeAttribute('src'); video.load();
      $('#previewCard').hidden = true; $('#queueCard').hidden = true; $('#toolbar').hidden = true; $('#uploadZone').hidden = false;
      updateFaceStatus(); updateEstimate(); updateNamePreview(); renderCaps();
      return;
    }
    if (i < cur) cur--;
    else if (i === cur) { cur = Math.min(cur, Q.length - 1); select(cur, true); return; }
    renderQueue();
  }
  $('#prevItem').addEventListener('click', function () { if (!busy && cur > 0) select(cur - 1); });
  $('#nextItem').addEventListener('click', function () { if (!busy && cur < Q.length - 1) select(cur + 1); });

  function loadVideo(it) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var ok = function () { if (done) return; done = true; cleanup(); resolve(); };
      var bad = function () { if (done) return; done = true; cleanup(); reject(new Error('Видео не открылось')); };
      var cleanup = function () { video.removeEventListener('loadeddata', ok); video.removeEventListener('error', bad); };
      video.addEventListener('loadeddata', ok); video.addEventListener('error', bad);
      video.muted = S.mute; setRate();
      video.src = it.url; video.load();
    });
  }
  async function select(i, force) {
    if (i === cur && !force) return;
    cur = i;
    var it = Q[i];
    video.pause();
    renderQueue();
    try { await loadVideo(it); } catch (e) { toast('Не удалось показать видео «' + it.name + '».', true); return; }
    syncTrim(it);
    try { video.currentTime = Math.min(it.start + 0.05, it.dur / 2); } catch (e2) { /* ничего */ }
    syncUI(); updateInfo(); draw(); renderCaps(); updateStabStatus(); updateSilStatus(); renderScenes(); renderSpd(); renderMarks(); renderFrz(); renderVol(); renderRev(); AV.renderInfo(it);
    makeStrip(it);
    if (S.mode === 'crop' && S.faceTrack && !it.track && !it.noFace) runFaces(it);
  }
  function syncTrim(it) {
    [$('#start'), $('#end'), $('#seek')].forEach(function (r) { r.max = it.dur; });
    $('#start').value = it.start; $('#end').value = it.end;
    $('#startLbl').textContent = fmtTime(it.start); $('#endLbl').textContent = fmtTime(it.end);
    tlPaint(it);
  }

  /* ---------- превью ---------- */
  /* стоп-кадр в превью: на нужном месте ставим видео на паузу и через dur секунд продолжаем */
  var holding = false, holdTimer = 0, frzDone = null;
  function checkHold(t) {
    var it = item(); if (!it || !it.frz) return;
    it.frz.some(function (f) {
      if (t >= f.t && t < f.t + 0.35 && frzDone !== f) {
        frzDone = f; holding = true; video.pause();
        holdTimer = setTimeout(function () { holdTimer = 0; if (holding) { holding = false; video.play(); } }, f.dur * 1000);
        return true;
      }
      return false;
    });
  }
  function endHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } holding = false; }
  /* Перерисовка по требованию: при перетаскивании ползунка событий десятки в секунду, а кадр рисуем один раз за такт экрана. */
  var drawQ = 0, timeLbl = $('#timeLbl'), seekEl = $('#seek');
  AV.onFonts = function () { drawSoon(); };
  AV.onLottie = function () { drawSoon(); };
  function drawSoon() {
    if (drawQ) return;
    drawQ = requestAnimationFrame(function () { drawQ = 0; try { draw(); } catch (e) { logError(e, 'превью'); } });
  }
  /* Адаптивное качество превью: если на слабом телефоне кадр рисуется дольше ~26 мс (меньше 40 к/с не получится, видео начнёт
     «тормозить»), во время просмотра размер превью уменьшается до половины, а на паузе снова полный. */
  var pScale = 1, drawEma = 8;
  AV.previewScale = function () { return pScale; };
  AV.noteDraw = function (ms, playing) {
    if (!playing) { if (pScale !== 1) { pScale = 1; drawEma = 8; return true; } return false; }
    drawEma = drawEma * 0.85 + ms * 0.15;
    if (drawEma > 26 && pScale > 0.5) { pScale = Math.max(0.5, pScale * 0.85); drawEma = 16; return false; }
    if (drawEma < 9 && pScale < 1) { pScale = Math.min(1, pScale * 1.1); }
    return false;
  };
  function draw() {
    var it = item();
    if (!it || !video.videoWidth) return;
    var t0 = performance.now();
    var o = outSize(it), p = AV.previewSize(o.w, o.h, Math.round(720 * (video.paused ? 1 : pScale)));
    if (pv.width !== p.w || pv.height !== p.h) { pv.width = p.w; pv.height = p.h; }
    var t = video.currentTime;
    syncPip(t, it);
    AV.renderAt(pctx, p.w, p.h, video, Object.assign(rparams(it), {
      outDur: durOf(it), fadeIn: S.fadeIn, fadeOut: S.fadeOut
    }), t, outAt(it, t));
    if (!video.paused) { setRate(); setVol(); if (!holding) checkHold(t); }
    if (S.mode === 'crop' && S.faceTrack && S.faceMode === 'tap' && it.tap && AV.layout) {
      var L = AV.layout, mx = L.x + it.tap.x * L.dw, my = L.y + it.tap.y * L.dh, rr = Math.max(8, p.w * 0.03);
      pctx.save(); pctx.lineWidth = Math.max(2, p.w * 0.006);
      pctx.strokeStyle = 'rgba(0,0,0,.7)'; pctx.beginPath(); pctx.arc(mx, my, rr + pctx.lineWidth, 0, 6.2832); pctx.stroke();
      pctx.strokeStyle = '#fff'; pctx.beginPath(); pctx.arc(mx, my, rr, 0, 6.2832); pctx.stroke(); pctx.restore();
    }
    timeLbl.textContent = fmtTime(t);
    if (document.activeElement !== seekEl) seekEl.value = t;
    if (AV.noteDraw(performance.now() - t0, !video.paused)) drawSoon();
  }
  function updateInfo() {
    var it = item(); if (!it) return;
    var o = outSize(it);
    $('#info').textContent = it.vw + '×' + it.vh + ' → ' + o.w + '×' + o.h + ' · ' + fmtTime(durOf(it)) + (it.cuts ? ' (паузы вырезаны)' : '');
    renderQueue();
  }
  video.addEventListener('seeked', function () { if (frzDone && video.currentTime < frzDone.t - 0.05) frzDone = null; draw(); });
  video.addEventListener('loadeddata', draw);
  /* Страховка: если браузер перестал присылать кадры (бывает на телефонах), а видео играет, рисуем сами по таймеру кадров. */
  var lastDrawAt = 0, guardOn = false;
  function guardLoop() {
    if (video.paused || video.ended || busy) { guardOn = false; return; }
    if (performance.now() - lastDrawAt > 90) { try { draw(); } catch (e) { logError(e, 'превью'); } lastDrawAt = performance.now(); }
    requestAnimationFrame(guardLoop);
  }
  video.addEventListener('play', function () { if (!guardOn) { guardOn = true; lastDrawAt = performance.now(); requestAnimationFrame(guardLoop); } });
  AV.onVideoFrame(video, function (t) {
    if (busy) return;
    lastDrawAt = performance.now();
    try { draw(); } catch (e) { logError(e, 'превью'); }
    var it = item();
    if (it && !video.paused && t >= it.end - 0.03) { video.pause(); video.currentTime = it.start; }
  });
  $('#play').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    if (holding) { endHold(); $('#play use').setAttribute('href', '#i-play'); $('#play').setAttribute('aria-label', 'Играть'); return; }
    if (video.paused) {
      if (video.currentTime < it.start || video.currentTime >= it.end - 0.05) { video.currentTime = it.start; frzDone = null; }
      setRate(); video.play();
    } else video.pause();
  });
  video.addEventListener('play', function () { $('#play use').setAttribute('href', '#i-pause'); $('#play').setAttribute('aria-label', 'Пауза'); });
  video.addEventListener('pause', function () { if (holding) { draw(); return; } $('#play use').setAttribute('href', '#i-play'); $('#play').setAttribute('aria-label', 'Играть'); draw(); });
  $('#seek').addEventListener('input', function () { video.currentTime = parseFloat($('#seek').value); });
  /* Горячие клавиши: пробел — пуск/пауза; ← → — кадр назад/вперёд (с Shift — секунда); I и O — начало и конец; S — сохранить */
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !item() || busy || document.querySelector('.modal:not([hidden])')) return;
    var tg = e.target, tag = tg.tagName;
    if (/TEXTAREA|SELECT/.test(tag) || (tag === 'INPUT' && tg.type !== 'checkbox') || (tg.isContentEditable)) return;
    var k = e.key;
    if (k === ' ') { if (/^(INPUT|BUTTON|SUMMARY|A)$/.test(tag)) return; e.preventDefault(); $('#play').click(); return; }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (tg.closest && tg.closest('[role="tablist"],[role="group"]')) return;     // стрелки там нужны для переключения
      e.preventDefault(); video.pause();
      var d = (k === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 1 / 30);
      video.currentTime = Math.max(0, Math.min(item().dur, video.currentTime + d));
      return;
    }
    if (/^(INPUT|BUTTON|SUMMARY|A)$/.test(tag) && tag !== 'BUTTON') return;
    if (k === 'f' || k === 'F' || k === 'а' || k === 'А') { e.preventDefault(); $('#fsBtn').click(); }
    else if (k === 'i' || k === 'I') { e.preventDefault(); $('#setStart').click(); }
    else if (k === 'o' || k === 'O') { e.preventDefault(); $('#setEnd').click(); }
    else if (k === 's' || k === 'S') { e.preventDefault(); $('#saveBtn').click(); }
  });

  /* полоса миниатюр под ползунком: рисуется отдельным видео, превью не трогает */
  async function makeStrip(it) {
    var token = ++stripToken, cv = $('#strip'), w = Math.max(240, Math.round(cv.clientWidth || 320));
    /* Миниатюрам даём место: сначала первый кадр и превью, потом, когда телефон свободен, второе видео для полосы. */
    await new Promise(function (res) { if (window.requestIdleCallback) requestIdleCallback(function () { res(); }, { timeout: 1200 }); else setTimeout(res, 300); });
    if (token !== stripToken) return;
    var h = 44, N = Math.max(4, Math.min(12, Math.round(w / 56)));
    cv.width = w * 2 / 2; cv.height = h;
    var g = cv.getContext('2d'); g.fillStyle = '#222'; g.fillRect(0, 0, w, h);
    var v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = it.url;
    try {
      await new Promise(function (res, rej) { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 8000); });
      var tw = w / N;
      for (var i = 0; i < N; i++) {
        if (token !== stripToken) return;
        await AV.seekTo(v, Math.min(it.dur - 0.05, (it.dur * (i + 0.5)) / N));
        var k = Math.max(tw / v.videoWidth, h / v.videoHeight), dw = v.videoWidth * k, dh = v.videoHeight * k;
        g.save(); g.beginPath(); g.rect(i * tw, 0, tw, h); g.clip();
        g.drawImage(v, i * tw + (tw - dw) / 2, (h - dh) / 2, dw, dh); g.restore();
      }
    } catch (e) { /* миниатюры не обязательны */ }
    v.removeAttribute('src'); v.load();
    if (token === stripToken) tlStrip();
  }

  /* ---------- фрагмент ---------- */
  /* ---------- полоса обрезки: два края и бегунок ---------- */
  function tlPaint(it) {
    var tl = $('#tl'); if (!tl) return;
    it = it || item(); if (!it || !(it.dur > 0)) return;
    var a = it.start / it.dur * 100, b = it.end / it.dur * 100, t = Math.min(1, Math.max(0, (video.currentTime || 0) / it.dur)) * 100;
    tl.querySelector('.tl-l').style.width = a + '%'; tl.querySelector('.tl-r').style.width = (100 - b) + '%';
    tl.querySelector('.tl-s').style.left = a + '%'; tl.querySelector('.tl-e').style.left = b + '%';
    tl.querySelector('.tl-head').style.left = t + '%';
    tl.querySelectorAll('.tl-spd').forEach(function (n) { n.remove(); });
    rangesOf(it).forEach(function (r) {
      var d = el('div', 'tl-spd' + (r.speed < 1 ? ' slow' : ' fast')); d.style.left = (r.start / it.dur * 100) + '%'; d.style.width = (Math.max(0, r.end - r.start) / it.dur * 100) + '%'; tl.appendChild(d);
    });
  }
  function tlStrip() {                                 // картинка полосы берётся из ленты кадров под превью
    var src = $('#strip'), dst = $('#tlStrip'); if (!src || !dst) return;
    var w = Math.max(240, Math.round(dst.clientWidth || 320)); dst.width = w; dst.height = 44;
    try { dst.getContext('2d').drawImage(src, 0, 0, src.width, src.height, 0, 0, w, 44); } catch (e) { /* ничего */ }
  }
  (function () {
    var tl = $('#tl'), drag = null;
    function tOf(ev) { var r = tl.getBoundingClientRect(), it = item(); return it ? Math.min(it.dur, Math.max(0, (ev.clientX - r.left) / r.width * it.dur)) : 0; }
    tl.addEventListener('pointerdown', function (ev) {
      var it = item(); if (!it || busy) return;
      var r = tl.getBoundingClientRect(), x = ev.clientX - r.left, xs = it.start / it.dur * r.width, xe = it.end / it.dur * r.width;
      var ds = Math.abs(x - xs), de = Math.abs(x - xe);
      drag = ds <= 22 || de <= 22 ? (ds <= de ? 'start' : 'end') : 'seek';
      try { tl.setPointerCapture(ev.pointerId); } catch (e) { /* ничего */ }
      move(ev); ev.preventDefault();
    });
    function move(ev) {
      var it = item(); if (!it || !drag) return;
      var t = tOf(ev);
      if (drag === 'seek') { video.currentTime = Math.min(it.end, Math.max(it.start, t)); tlPaint(it); return; }
      var inp = drag === 'start' ? $('#start') : $('#end');
      inp.value = t; inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
    tl.addEventListener('pointermove', move);
    function stop() { drag = null; }
    tl.addEventListener('pointerup', stop); tl.addEventListener('pointercancel', stop);
    video.addEventListener('timeupdate', function () { tlPaint(); });
    window.addEventListener('resize', tlStrip);
  })();

  $('#start').addEventListener('input', function () {
    var it = item(); if (!it) return;
    it.cuts = null; it.start = Math.max(0, Math.min(parseFloat($('#start').value), it.end - 0.2));
    $('#start').value = it.start; $('#startLbl').textContent = fmtTime(it.start);
    video.currentTime = it.start; updateInfo(); updateEstimate();
  });
  $('#end').addEventListener('input', function () {
    var it = item(); if (!it) return;
    it.cuts = null; it.end = Math.min(it.dur, Math.max(parseFloat($('#end').value), it.start + 0.2));
    $('#end').value = it.end; $('#endLbl').textContent = fmtTime(it.end);
    video.currentTime = Math.max(it.start, it.end - 0.1); updateInfo(); updateEstimate();
  });
  $('#setStart').addEventListener('click', function () {
    var it = item(); if (!it) return;
    it.cuts = null; it.start = Math.min(video.currentTime, it.end - 0.2); syncTrim(it); updateInfo(); updateEstimate();
  });
  $('#setEnd').addEventListener('click', function () {
    var it = item(); if (!it) return;
    it.cuts = null; it.end = Math.max(video.currentTime, it.start + 0.2); syncTrim(it); updateInfo(); updateEstimate();
  });

  /* ---------- поворот ---------- */
  /* поворот относится к выбранному видео; последний выбор запоминается как значение для новых видео */
  function orientChanged(it) {
    it.track = null; it.noFace = false; it.stab = null; it.tap = null;
    set('rot', it.rot, true); set('flipH', it.fh, true); set('flipV', it.fv, true);
    syncUI(); updateInfo(); draw();
    if (S.mode === 'crop' && S.faceTrack && S.faceMode !== 'tap') runFaces(it);
  }
  $('#rotL').addEventListener('click', function () { var it = item(); if (!busy && it) { it.rot = (it.rot + 270) % 360; orientChanged(it); } });
  $('#rotR').addEventListener('click', function () { var it = item(); if (!busy && it) { it.rot = (it.rot + 90) % 360; orientChanged(it); } });
  $('#flipH').addEventListener('click', function () { var it = item(); if (!busy && it) { it.fh = !it.fh; orientChanged(it); } });
  $('#flipV').addEventListener('click', function () { var it = item(); if (!busy && it) { it.fv = !it.fv; orientChanged(it); } });
  $('#rotAll').addEventListener('click', function () {
    var c = item(); if (!c || busy) return;
    Q.forEach(function (it) { if (it !== c) { it.rot = c.rot; it.fh = c.fh; it.fv = c.fv; it.track = null; it.noFace = false; it.stab = null; it.tap = null; } });
    syncUI(); updateInfo(); renderQueue(); toast('Поворот применён ко всем видео: ' + Q.length);
  });

  /* ---------- водяной знак ---------- */
  $('#wmPick').addEventListener('click', function () { $('#wmFile').click(); });
  $('#wmFile').addEventListener('change', function () {
    var f = $('#wmFile').files[0]; $('#wmFile').value = '';
    if (!f) return;
    if (f.size > 20 * 1048576) { toast('Картинка знака слишком большая (больше 20 МБ).', true); return; }
    var img = new Image(), url = URL.createObjectURL(f);
    img.onload = function () { if (wmImg && wmImg.src && wmImg.src !== url) URL.revokeObjectURL(wmImg.src); wmImg = img; $('#wmImgName').textContent = f.name; set('wmOn', true); draw(); };
    img.onerror = function () { URL.revokeObjectURL(url); toast('Не удалось открыть картинку.', true); };
    img.src = url;
  });

  /* ---------- слежение за лицом ---------- */
  var facesRunning = false;
  function updateFaceStatus() {
    var it = item(), s = $('#faceStatus'), b = $('#faceRun');
    if (!s) return;
    b.disabled = facesRunning || !it || busy;
    if (facesRunning) return;
    s.textContent = !it ? '' : it.track ? (S.trackObj ? 'Объект найден: кадр будет следовать за ним.' : 'Лицо найдено: кадр будет следовать за ним.') : it.noFace ? 'Лиц не найдено. Кадр режется по центру.' : 'Ещё не искали.';
  }
  async function runFaces(it, sig) {
    if (facesRunning || !it) return;
    facesRunning = true; updateFaceStatus();
    var s = $('#faceStatus'); s.textContent = 'Подготовка…';
    var fv = document.createElement('video'); fv.muted = true; fv.preload = 'auto'; fv.playsInline = true; fv.src = it.url;
    var ac = new AbortController();
    try {
      await new Promise(function (res, rej) { fv.onloadeddata = res; fv.onerror = rej; setTimeout(function () { rej(new Error('timeout')); }, 15000); });
      var track = await (S.trackObj ? AV.trackSalient : AV.trackFaces)({
        start: 0, end: it.dur, step: Math.max(0.5, it.dur / 120), signal: sig || ac.signal, mode: S.faceMode, tap: it.tap,
        grab: async function (t) { await AV.seekTo(fv, t); var o = AV.getOriented(fv, it.rot, it.fh, it.fv); return o; },
        onProgress: function (f) { s.textContent = (S.trackObj ? 'Ищу объект: ' : 'Ищу лицо: ') + Math.round(f * 100) + '%'; }
      });
      it.track = track; it.noFace = !track;
      if (!track) toast(S.trackObj ? 'Заметного объекта не нашлось. Кадр режется по центру.' : 'Лиц не найдено. Кадр режется по центру.');
    } catch (e) {
      if (e && e.aborted) return;                       // отмена экспорта: молча выходим, ошибку не показываем
      logError(e, 'лица');
      toast('Не получилось запустить поиск лиц: ' + (e && e.message), true);
    } finally {
      fv.removeAttribute('src'); fv.load();
      facesRunning = false; updateFaceStatus(); draw();
      var nowIt = item();                              // пока шёл поиск, могли переключиться на другое видео: ему поиск не запускался
      if (!busy && nowIt && nowIt !== it && S.mode === 'crop' && S.faceTrack && S.faceMode !== 'tap' && !nowIt.track && !nowIt.noFace) setTimeout(function () { runFaces(nowIt); }, 0);
    }
  }
  pv.addEventListener('click', function (e) {
    var it = item();
    if (!it || busy || S.mode !== 'crop' || !S.faceTrack || S.faceMode !== 'tap' || !AV.layout) return;
    var r = pv.getBoundingClientRect(), L = AV.layout;
    var cx = ((e.clientX - r.left) / r.width) * pv.width, cy = ((e.clientY - r.top) / r.height) * pv.height;
    it.tap = { x: Math.max(0, Math.min(1, (cx - L.x) / L.dw)), y: Math.max(0, Math.min(1, (cy - L.y) / L.dh)) };
    it.track = null; it.noFace = false; runFaces(it);
  });
  $('#faceRun').addEventListener('click', function () { var it = item(); if (it) { it.track = null; it.noFace = false; runFaces(it); } });

  /* ---------- подписи и субтитры ---------- */
  function renderCaps() {
    var it = item(), box = $('#capList'); box.replaceChildren();
    $('#capClear').disabled = !it || !it.caps.length; $('#capSpk').disabled = !it || !it.caps.length; $('#capSpkClear').disabled = !it || !it.caps.some(function (c) { return typeof c.spk === 'number'; });
    if (!it) return;
    it.caps.sort(function (a, b) { return a.start - b.start; });
    it.caps.forEach(function (c, i) {
      var row = el('div', 'cap-row'); row.setAttribute('role', 'listitem');
      var tx = el('input'); tx.type = 'text'; tx.value = c.text; tx.maxLength = 200; tx.setAttribute('aria-label', 'Текст подписи ' + (i + 1));
      tx.addEventListener('input', function () { c.text = tx.value; drawSoon(); });
      function num(v, label, key) {
        var n = el('input', 'cap-t'); n.type = 'number'; n.step = '0.1'; n.min = '0'; n.inputMode = 'decimal'; n.value = (Math.round(v * 10) / 10).toString(); n.setAttribute('aria-label', label + ' ' + (i + 1) + ', секунды');
        n.addEventListener('input', function () { var x = parseFloat(n.value); if (isFinite(x) && x >= 0) { c[key] = x; drawSoon(); } });
        n.addEventListener('change', function () { if (c.end <= c.start) c.end = c.start + 0.5; renderCaps(); });
        return n;
      }
      var del = el('button', 'q-x', '✕'); del.type = 'button'; del.setAttribute('aria-label', 'Убрать подпись ' + (i + 1));
      del.addEventListener('click', function () { it.caps.splice(i, 1); renderCaps(); draw(); });
      if (typeof c.spk === 'number' && AV.SPK_COLORS) { row.style.borderLeft = '4px solid ' + AV.SPK_COLORS[c.spk % AV.SPK_COLORS.length]; row.title = 'Говорящий ' + (c.spk + 1); }
      row.append(tx, num(c.start, 'Начало подписи', 'start'), num(c.end, 'Конец подписи', 'end'), del);
      box.appendChild(row);
    });
  }
  $('#capAdd').addEventListener('click', function () {
    var it = item(); if (!it) { toast('Сначала выберите видео.'); return; }
    var t = video.currentTime;
    it.caps.push({ text: 'Текст', start: t, end: Math.min(it.dur, t + 2.5) });
    renderCaps(); draw();
    var rows = $$('#capList .cap-row'), idx = it.caps.length - 1;
    it.caps.forEach(function (c, i) { if (c.start === t && c.text === 'Текст') idx = i; });
    var inp = rows[idx] && rows[idx].querySelector('input[type=text]'); if (inp) { inp.focus(); inp.select(); }
  });
  $('#capImport').addEventListener('click', function () { if (!item()) toast('Сначала выберите видео.'); else $('#capFile').click(); });
  $('#capFile').addEventListener('change', async function () {
    var f = $('#capFile').files[0]; $('#capFile').value = '';
    var it = item(); if (!f || !it) return;
    if (f.size > 2 * 1048576) { toast('Файл субтитров слишком большой (больше 2 МБ).', true); return; }
    try {
      var list = AV.parseSubs(await f.text());
      if (!list.length) { toast('В файле не нашлось подписей. Нужен формат SRT или VTT.', true); return; }
      list = list.filter(function (c) { return c.start < it.dur; }).slice(0, 500);
      it.caps = it.caps.concat(list); renderCaps(); draw();
      toast('Добавлено подписей: ' + list.length);
    } catch (e) { logError(e, 'субтитры'); toast('Не удалось прочитать файл.', true); }
  });
  /* автосубтитры: Whisper на устройстве */
  var capAbort = null;
  $('#capAuto').addEventListener('click', async function () {
    var it = item(); if (!it || busy) { if (!it) toast('Сначала выберите видео.'); return; }
    capAbort = new AbortController(); setBusy(true); showProgress(true); setProgress('Распознаю речь', 0, 'Подготовка…'); lockOn();
    var title = S.asrEngine === 'tiny' ? 'Распознаю речь (TinyASR)' : S.asrEngine === 'vosk' ? 'Распознаю речь (Vosk)' : 'Распознаю речь';
    try {
      var list = await AV.transcribe(it.file, it.dur, it.start, it.end, { lang: $('#capLang').value, engine: S.asrEngine, signal: capAbort.signal, onProgress: function (f, t) { setProgress(title, f, t); },
        onLang: function (l, why) {
          var nm = { ru: 'русский', en: 'английский', uk: 'украинский', tg: 'таджикский' }[l] || l;
          toast(why ? 'Язык не определён (' + why + '), беру русский. Выбери язык вручную, если речь другая.' : 'Язык речи определён: ' + nm + '. Если это не так, выбери язык вручную.');
        } });
      if (!list.length) { toast('Речь не найдена. Если в ролике говорят тихо, подними громкость или выбери язык вручную.', true); }
      else { it.caps = it.caps.concat(list.slice(0, 500)); renderCaps(); draw(); toast('Распознано подписей: ' + list.length + '. Проверь текст: нейросеть бывает неточной.'); }
    } catch (err) {
      if (err && err.message === 'abort') toast('Распознавание остановлено.');
      else { logError(err, 'субтитры (речь)'); toast('Не получилось: ' + ((err && err.message) || err), true); }
    } finally { AV.stopWhisper(); if (AV.stopTiny) AV.stopTiny(); if (AV.stopLid) AV.stopLid(); capAbort = null; lockOff(); showProgress(false); setBusy(false); }
  });
  /* перевод подписей на устройстве */
  $('#capTr').addEventListener('click', async function () {
    var it = item(); if (!it || busy) { if (!it) toast('Сначала выберите видео.'); return; }
    if (!it.caps.length) { toast('Сначала добавьте подписи: распознайте речь или загрузите файл.'); return; }
    var texts = it.caps.map(function (c) { return c.text; }), from = $('#capTrFrom').value || AV.guessLang(texts), to = $('#capTrTo').value;
    if (!from) { toast('Не удалось определить язык подписей, выбери его вручную.', true); return; }
    if (from === to) { toast('Язык подписей уже тот, на который нужно перевести.'); return; }
    if (!AV.translateKeys(from, to)) { toast('Такой пары нет. Есть: английский ↔ русский, английский → украинский, русский → украинский.', true); return; }
    capAbort = new AbortController(); setBusy(true); showProgress(true); setProgress('Перевожу подписи', 0, 'Подготовка…'); lockOn();
    try {
      var out = await AV.translateTexts(texts, from, to, { signal: capAbort.signal, onProgress: function (f, t) { setProgress('Перевожу подписи', f, t); } });
      it.caps.forEach(function (c, i) { if (out[i] !== c.text) { if (c.orig === undefined) c.orig = c.text; c.text = String(out[i]).slice(0, 200); } });
      renderCaps(); draw(); toast('Переведено подписей: ' + it.caps.length + '. Проверь текст: перевод бывает неточным.');
    } catch (err) {
      if (err && err.message === 'abort') toast('Перевод остановлен.');
      else { logError(err, 'перевод подписей'); toast('Не получилось: ' + ((err && err.message) || err), true); }
    } finally { AV.stopTranslate(); capAbort = null; lockOff(); showProgress(false); setBusy(false); }
  });
  /* говорящие: нейросеть на устройстве отделяет голоса, подписям ставится номер говорящего */
  $('#capSpk').addEventListener('click', async function () {
    var it = item(); if (!it || busy) { if (!it) toast('Сначала выберите видео.'); return; }
    if (!it.caps.length) { toast('Сначала добавьте подписи: распознайте речь или загрузите файл.'); return; }
    capAbort = new AbortController(); setBusy(true); showProgress(true); setProgress('Определяю говорящих', 0, 'Подготовка…'); lockOn();
    try {
      var from = Math.max(it.start, Math.min.apply(null, it.caps.map(function (c) { return c.start; }))), to = Math.min(it.end, Math.max.apply(null, it.caps.map(function (c) { return c.end; })));
      var r = await AV.detectSpeakers(it.file, it.dur, from, Math.max(from + 1, to), { num: parseInt($('#spkNum').value, 10) || 0, signal: capAbort.signal });
      var n = AV.assignSpeakers(it.caps, r.segs);
      if (r.count > 1) set('capSpkColor', true);
      renderCaps(); draw();
      $('#capSpkNote').textContent = 'Найдено голосов: ' + r.count + '. Подписей помечено: ' + n + '. Если подписи перепутаны, укажите число говорящих вручную и повторите.';
      toast('Говорящих: ' + r.count + (r.count < 2 ? '. Один голос, цвета не нужны.' : '. У подписей теперь свой цвет у каждого.'));
    } catch (err) {
      if (err && err.message === 'abort') toast('Остановлено.');
      else { logError(err, 'говорящие'); toast('Не получилось: ' + ((err && err.message) || err), true); }
    } finally { if (AV.stopSpeakers) AV.stopSpeakers(); capAbort = null; lockOff(); showProgress(false); setBusy(false); }
  });
  $('#capSpkClear').addEventListener('click', function () {
    var it = item(); if (!it) return;
    it.caps.forEach(function (c) { delete c.spk; }); renderCaps(); draw(); toast('Метки говорящих убраны.');
  });
  $('#capTrBack').addEventListener('click', function () {
    var it = item(); if (!it) return;
    var n = 0; it.caps.forEach(function (c) { if (c.orig !== undefined) { c.text = c.orig; delete c.orig; n++; } });
    renderCaps(); draw(); toast(n ? 'Оригинал возвращён: ' + n : 'Переведённых подписей нет.');
  });
  $('#infoCopy').addEventListener('click', function () {
    var it = item(); if (!it || !it.meta) return;
    var text = AV.metaText(it.meta);
    (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Скопировано'); }, function () { toast('Не удалось скопировать. Выделите текст вручную.', true); });
  });
  $('#capClear').addEventListener('click', function () { var it = item(); if (it) { it.caps = []; renderCaps(); draw(); } });

  /* ---------- стабилизация ---------- */
  function updateStabStatus() {
    var it = item(), s = $('#stabStatus'); if (!s) return;
    $('#stabRun').disabled = !it || busy || !S.stab || stabBusy;
    if (stabBusy) return;
    s.textContent = !S.stab ? '' : !it ? '' : stabOk(it) ? 'Рассчитано: видно в превью.' : 'Ещё не рассчитано.';
  }
  var stabBusy = false;
  async function runStab(it) {
    if (stabBusy || !it || !S.stab) return;
    stabBusy = true; updateStabStatus();
    var s = $('#stabStatus'); s.textContent = 'Подготовка…';
    var fv = document.createElement('video'); fv.muted = true; fv.preload = 'auto'; fv.playsInline = true; fv.className = 'vhide'; fv.src = it.url; document.body.appendChild(fv);
    try {
      await new Promise(function (res, rej) { fv.onloadeddata = res; fv.onerror = rej; setTimeout(function () { rej(new Error('timeout')); }, 15000); });
      var level = S.stab, from = it.start, to = it.end;
      var st = await AV.analyzeStab({
        start: from, end: to, level: level, signal: busy && abort ? abort.signal : undefined,
        grab: async function (t) { await AV.seekTo(fv, t); return AV.getOriented(fv, it.rot, it.fh, it.fv); },
        onProgress: function (f) { s.textContent = 'Считаю сдвиги: ' + Math.round(f * 100) + '%'; if (busy) setProgress(stabTitle, f * 0.2, 'Стабилизация: ' + Math.round(f * 100) + '%'); }
      });
      it.stab = { track: st.track, zoom: st.zoom, level: level, from: from, to: to };
    } catch (e) {
      if (e && e.aborted) throw e;
      logError(e, 'стабилизация'); toast('Не получилось рассчитать стабилизацию: ' + (e && e.message), true);
    } finally {
      fv.removeAttribute('src'); fv.load(); fv.remove();
      stabBusy = false; updateStabStatus(); draw();
    }
  }
  var stabTitle = '';
  $('#stabRun').addEventListener('click', function () { var it = item(); if (it) { it.stab = null; runStab(it); } });
  onSet(function (k) { if (k === 'stab' || k === '*') updateStabStatus(); });

  /* ---------- жесты в превью: двойное нажатие = перемотка на 5 с, два пальца = приближение (в режиме «Обрезать») ---------- */
  (function () {
    var pts = {}, lastTap = 0, lastX = 0, pinch0 = 0, zoom0 = 1, flashT = 0, fl = $('#dtFlash');
    function flash(side, text) {
      fl.className = 'dt-flash ' + side; fl.textContent = text; void fl.offsetWidth; fl.classList.add('on');
      clearTimeout(flashT); flashT = setTimeout(function () { fl.classList.remove('on'); }, 600);
    }
    function tapMode() { return S.mode === 'crop' && S.faceTrack && S.faceMode === 'tap'; }
    pv.addEventListener('pointerdown', function (e) {
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length === 2 && S.mode === 'crop' && !busy) { var a = pts[ids[0]], b = pts[ids[1]]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y) || 1; zoom0 = S.cropZoom; }
    });
    pv.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return; pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length === 2 && pinch0 && S.mode === 'crop' && !busy) {
        var a = pts[ids[0]], b = pts[ids[1]], z = zoom0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch0;
        z = Math.round(Math.min(3, Math.max(1, z)) * 20) / 20;
        if (z !== S.cropZoom) set('cropZoom', z);
      }
    });
    function up(e) {
      var was = Object.keys(pts).length; delete pts[e.pointerId];
      if (was >= 2) { pinch0 = 0; lastTap = 0; return; }
      if (e.type === 'pointercancel' || busy || tapMode()) return;
      var it = item(); if (!it) return;
      var now = performance.now(), r = pv.getBoundingClientRect();
      if (now - lastTap < 320 && Math.abs(e.clientX - lastX) < 40) {
        var right = e.clientX - r.left > r.width / 2, d = right ? 5 : -5;
        video.currentTime = Math.min(it.end, Math.max(it.start, video.currentTime + d));
        draw(); flash(right ? 'r' : 'l', (right ? '+5' : '−5') + ' с'); lastTap = 0;
      } else { lastTap = now; lastX = e.clientX; }
    }
    pv.addEventListener('pointerup', up); pv.addEventListener('pointercancel', up);
  })();

  /* ---------- скорость устройства ---------- */
  function benchHint() {
    var h = $('#benchHint'), st = $('#benchStatus'), b = AV.benchLoad(); if (!h) return;
    if (!b) { h.textContent = ''; return; }
    var d = new Date(b.at), pad = function (n) { return String(n).padStart(2, '0'); };
    st.textContent = 'Замер от ' + pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + ': около ' + Math.round(b.fps) + ' кадров/с в 720p.';
    var it = item(); if (!it) { h.textContent = ''; return; }
    var o = outSize(it), grp = S.concat && Q.length > 1 ? Q : [it], dur = groupDur(grp), fps = outFps(dur), e = AV.benchEstimate(b, o.w, o.h, fps, dur), msg = 'Ваше видео (' + o.w + '×' + o.h + ', ' + fps + ' кадров/с, ' + fmtTime(dur) + ') сохранится примерно за ' + fmtTime(e.seconds) + '.';
    var tips = [];
    if (e.seconds > Math.max(120, dur * 3)) tips.push('Чтобы быстрее: выберите 720p или 30 кадров/с');
    if (b.fps < 25 && (S.denoise || S.smooth)) tips.push('шумоподавление и плавное замедление на этом устройстве заметно добавят времени');
    h.textContent = msg + (tips.length ? ' ' + tips.join('; ') + '.' : '');
    benchAdvice(b, it, grp, dur);
  }
  /* Подбор: самое крупное разрешение и частота, при которых сохранение уложится в запас по времени. Выше текущих настроек не поднимаем. */
  var benchRec = null;
  function benchAdvice(b, it, grp, dur) {
    var btn = $('#benchApply'), note = $('#benchRec'); benchRec = null;
    if (S.format === 'gif' || S.format === 'mp3') { btn.hidden = true; note.textContent = ''; return; }
    var budget = Math.max(90, dur * 2), shorts = [2160, 1440, 1080, 720, 480], fpss = [120, 60, 30, 24], best = null, src = Math.min(it.vw, it.vh), cap = S.short || src;
    shorts.forEach(function (sh) {
      if (sh > cap) return;
      fpss.forEach(function (f) {
        if (f > S.fps) return;
        var sz = outSize(it, sh), e = AV.benchEstimate(b, sz.w, sz.h, f, dur);
        if (e.seconds <= budget && (!best || sh * f > best.sh * best.f)) best = { sh: sh, f: f, sec: e.seconds };
      });
    });
    if (!best) best = { sh: 480, f: 24, sec: 0 };
    var curOk = AV.benchEstimate(b, outSize(it).w, outSize(it).h, S.fps, dur).seconds <= budget;
    if (curOk) { btn.hidden = true; note.textContent = 'Текущие настройки подходят для этого устройства.'; return; }
    benchRec = best; btn.hidden = false; btn.textContent = 'Применить: ' + best.sh + 'p, ' + best.f + ' кадров/с';
    note.textContent = 'Рекомендуем ' + best.sh + 'p, ' + best.f + ' кадров/с, чтобы сохранение заняло не дольше ' + fmtTime(budget) + '.';
  }
  $('#benchApply').addEventListener('click', function () {
    if (!benchRec || busy) return;
    set('short', benchRec.sh); set('fps', benchRec.f); toast('Настройки применены');
  });
  $('#benchRun').addEventListener('click', async function () {
    var b = this, st = $('#benchStatus'); if (b.disabled || busy) return;
    b.disabled = true; st.textContent = 'Проверяю…';
    try { await AV.benchRun(function (f) { st.textContent = 'Проверяю: ' + Math.round(f * 100) + '%'; }); benchHint(); toast('Замер готов'); }
    catch (e) { logError(e, 'замер'); st.textContent = (e && e.message) || 'Замер не получился.'; toast(st.textContent, true); }
    b.disabled = false;
  });

  /* ---------- картинка в картинке ---------- */
  var pip = null;
  function pipLive() { if (!pip) return null; pip.pos = S.pipPos; pip.size = S.pipSize; pip.round = S.pipRound; pip.start = S.pipStart; return pip; }
  function syncPip(t, it) {                       // в превью второе видео идёт вместе с основным
    if (busy) return;                              // при экспорте второе видео ведёт сам экспорт
    if (!pip) return;
    var tt = outAt(it, t) - S.pipStart;
    if (pip.kind === 'image') { pip.show = tt >= 0; return; }
    if (tt < 0 || tt > pip.dur - 0.05) { pip.show = false; if (!pip.el.paused) pip.el.pause(); return; }
    pip.show = true;
    if (!video.paused) {
      if (pip.el.paused) { pip.el.currentTime = tt; var pr = pip.el.play(); if (pr && pr.catch) pr.catch(function () { /* браузер не дал играть */ }); }
      else if (Math.abs(pip.el.currentTime - tt) > 0.35) pip.el.currentTime = tt;
    } else {
      if (!pip.el.paused) pip.el.pause();
      if (Math.abs(pip.el.currentTime - tt) > 0.03) pip.el.currentTime = tt;
    }
  }
  function pipUI() {
    $('#pipClear').hidden = !pip; $('#pipOpts').hidden = !pip;
    $('#pipStatus').textContent = pip ? (pip.kind === 'image' ? 'Фото: ' : 'Видео: ') + pip.name + (pip.kind === 'video' ? ' (' + fmtTime(pip.dur) + ')' : '') + '.' : 'Ничего не выбрано.';
  }
  function pipDrop() { if (pip) { try { if (pip.kind === 'video') { pip.el.pause(); pip.el.removeAttribute('src'); pip.el.load(); } URL.revokeObjectURL(pip.url); } catch (e) { /* ничего */ } } pip = null; }
  $('#pipPick').addEventListener('click', function () { $('#pipFile').value = ''; $('#pipFile').click(); });
  $('#pipClear').addEventListener('click', function () { pipDrop(); pipUI(); draw(); updateEstimate(); });
  $('#pipFile').addEventListener('change', async function () {
    var f = this.files && this.files[0]; if (!f || busy) return;
    if (f.size > 300 * 1048576) { toast('Файл больше 300 МБ.', true); return; }
    var url = URL.createObjectURL(f), isV = /^video\//.test(f.type) || (!f.type && /\.(mp4|mov|webm|m4v)$/i.test(f.name));
    try {
      var el = isV ? document.createElement('video') : new Image(), np;
      if (isV) { el.muted = true; el.playsInline = true; el.preload = 'auto'; }
      await new Promise(function (res, rej) { el[isV ? 'onloadeddata' : 'onload'] = res; el.onerror = function () { rej(new Error('не читается')); }; setTimeout(function () { rej(new Error('долго')); }, 15000); el.src = url; });
      np = { el: el, kind: isV ? 'video' : 'image', w: isV ? el.videoWidth : el.naturalWidth, h: isV ? el.videoHeight : el.naturalHeight, dur: isV ? el.duration : 0, name: f.name, url: url, show: false };
      if (!(np.w > 0 && np.h > 0) || (isV && !(np.dur > 0.2))) throw new Error('пустой файл');
      if (isV && np.dur > 900) throw new Error('длиннее 15 минут');
    } catch (e) { URL.revokeObjectURL(url); toast('Не удалось открыть этот файл как видео или фото.', true); return; }
    pipDrop(); pip = np;
    if (pip.kind === 'video') pip.el.addEventListener('seeked', function () { if (pip && pip.el === this) draw(); });
    pipUI(); draw(); toast('Добавлено. Угол, размер и время появления меняются ниже.');
  });

  /* ---------- голос с микрофона ---------- */
  var voice = null, rec = null, voiceAudio = null;
  function voiceUI() {
    $('#voiceClear').hidden = !voice; $('#voicePlay').hidden = !voice; $('#voiceOpts').hidden = !voice;
    $('#voiceRec').textContent = rec ? 'Остановить запись' : (voice ? 'Записать заново' : 'Записать голос');
    if (!rec) $('#voiceStatus').textContent = voice ? 'Записано ' + fmtTime(voice.dur) + ', с секунды ' + fmtTime(voice.start) + ' результата.' : 'Записи нет.';
  }
  async function voiceStop() {
    if (!rec) return; var r = rec; clearInterval(r.timer);
    try { r.mr.stop(); } catch (e) { /* уже остановлена */ }
    r.stream.getTracks().forEach(function (t) { t.stop(); });
    if (!video.paused) $('#play').click();
  }
  $('#voiceRec').addEventListener('click', async function () {
    if (rec) { voiceStop(); return; }
    var it = item(); if (!it || busy) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') { toast('Этот браузер не умеет записывать голос.', true); return; }
    var stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { toast('Нет доступа к микрофону. Разрешите его для этого сайта в настройках браузера.', true); return; }
    var mr = new MediaRecorder(stream), chunks = [], r = { mr: mr, stream: stream, t0: performance.now(), start: outAt(it, Math.max(it.start, Math.min(video.currentTime, it.end))), itemId: it.id };
    rec = r; mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = async function () {
      rec = null;
      var blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' }), ac = null;
      try {
        var AC = window.AudioContext || window.webkitAudioContext; ac = new AC({ sampleRate: 48000 });
        var buf = await ac.decodeAudioData(await blob.arrayBuffer());
        if (!(buf.length > 4800)) throw new Error('пустая запись');
        if (voice) URL.revokeObjectURL(voice.url);
        voice = { itemId: r.itemId, start: r.start, l: buf.getChannelData(0).slice(), r: (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice(), dur: buf.length / buf.sampleRate, url: URL.createObjectURL(blob) };
        toast('Голос записан.'); updateEstimate();
      } catch (e2) { toast('Запись не получилась или слишком короткая.', true); logError(e2, 'голос'); }
      finally { if (ac) { try { ac.close(); } catch (e3) { /* ничего */ } } }
      voiceUI();
    };
    if (video.currentTime >= it.end - 0.1) video.currentTime = it.start;
    mr.start(); if (video.paused) $('#play').click();
    r.timer = setInterval(function () {
      var s = (performance.now() - r.t0) / 1000; $('#voiceStatus').textContent = 'Идёт запись… ' + fmtTime(s);
      if (s > 300) voiceStop();
    }, 250);
    voiceUI(); $('#voiceStatus').textContent = 'Идёт запись… 0:00.0';
  });
  $('#voicePlay').addEventListener('click', function () {
    if (!voice) return;
    if (voiceAudio && !voiceAudio.paused) { voiceAudio.pause(); return; }
    voiceAudio = new Audio(voice.url); var pr = voiceAudio.play(); if (pr && pr.catch) pr.catch(function () { /* не дали играть */ });
  });
  $('#voiceClear').addEventListener('click', function () { if (voiceAudio) voiceAudio.pause(); if (voice) URL.revokeObjectURL(voice.url); voice = null; voiceUI(); updateEstimate(); });
  /* озвучка текста: Piper на устройстве; результат становится «голосом» как запись с микрофона */
  async function ttsApply(it, pcm, rate, start) {
    var AC = window.AudioContext || window.webkitAudioContext, ac = new AC({ sampleRate: 48000 }), blob = AV.pcmToWav(pcm, rate);
    try {
      var buf = await ac.decodeAudioData(await blob.arrayBuffer());
      if (voice) URL.revokeObjectURL(voice.url);
      var ch = buf.getChannelData(0).slice();
      voice = { itemId: it.id, start: start, l: ch, r: ch, dur: buf.length / buf.sampleRate, url: URL.createObjectURL(blob) };
    } finally { try { ac.close(); } catch (e) { /* ничего */ } }
    voiceUI(); updateEstimate();
  }
  async function ttsRun(what) {
    var it = item(); if (!it || busy) { if (!it) toast('Сначала выберите видео.'); return; }
    var texts, caps = null;
    if (what === 'caps') {
      caps = it.caps.filter(function (c) { return /\S/.test(c.text) && c.end > it.start && c.start < it.end; }).sort(function (a, b) { return a.start - b.start; });
      if (!caps.length) { toast('Подписей нет: распознайте речь, загрузите файл или напишите их.'); return; }
      texts = caps.map(function (c) { return c.text; });
    } else {
      var t = $('#ttsText').value.trim(); if (!t) { toast('Введите текст для озвучки.'); return; }
      texts = [t];
    }
    capAbort = new AbortController(); setBusy(true); showProgress(true); setProgress('Озвучиваю текст', 0, 'Подготовка…'); lockOn();
    try {
      var out = await AV.speakMany(texts, $('#ttsVoice').value, { speed: parseFloat($('#ttsSpeed').value) || 1, signal: capAbort.signal, onProgress: function (f, tx) { setProgress('Озвучиваю текст', f, tx); } });
      var rate = (out.filter(Boolean)[0] || {}).rate;
      if (!rate) throw new Error('В тексте нет слов для озвучки.');
      var start, pcm;
      if (!caps) { pcm = out[0].pcm; start = outAt(it, Math.max(it.start, Math.min(video.currentTime, it.end))); }
      else {
        var t0 = outAt(it, Math.max(it.start, caps[0].start)), cur = 0, place = [];
        out.forEach(function (o, i) { if (!o) return; var at = Math.max(cur, outAt(it, Math.max(it.start, Math.min(it.end, caps[i].start))) - t0); place.push([at, o.pcm]); cur = at + o.pcm.length / rate + 0.1; });
        pcm = new Float32Array(Math.ceil(cur * rate) + 1); place.forEach(function (p) { pcm.set(p[1], Math.round(p[0] * rate)); }); start = t0;
      }
      await ttsApply(it, pcm, rate, start);
      toast('Озвучка готова: ' + fmtTime(voice.dur) + '. Прослушай её в блоке «Голос с микрофона».');
    } catch (err) {
      if (err && err.message === 'abort') toast('Озвучка остановлена.');
      else { logError(err, 'озвучка'); toast('Не получилось: ' + ((err && err.message) || err), true); }
    } finally { AV.stopTts(); capAbort = null; lockOff(); showProgress(false); setBusy(false); }
  }
  $('#ttsGo').addEventListener('click', function () { ttsRun('text'); });
  $('#ttsCaps').addEventListener('click', function () { ttsRun('caps'); });

  /* ---------- обложка ---------- */
  var cover = null;
  function coverUI() {
    $('#coverClear').hidden = !cover; $('#coverImg').hidden = !cover; $('#coverFirstRow').hidden = !cover;
    if (cover) $('#coverImg').src = cover.url;
    $('#coverStatus').textContent = cover ? 'Обложка: кадр на ' + fmtTime(cover.t) + '. В MP4 она запишется, в WebM и GIF обложек нет.' : 'Обложка не выбрана.';
  }
  $('#coverTake').addEventListener('click', async function () {
    var it = item(); if (!it || busy) return;
    var o = outSize(it, null, 'mp4'), k = Math.min(1, 1280 / Math.max(o.w, o.h)), W = Math.max(2, Math.round(o.w * k)), H = Math.max(2, Math.round(o.h * k)), t = video.currentTime;
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    try {
      AV.renderAt(cv.getContext('2d', { alpha: false }), W, H, video, Object.assign(rparams(it), { outDur: durOf(it), fadeIn: 0, fadeOut: 0 }), t, outAt(it, t));
      var blob = await new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.9); });
      if (!blob) throw new Error('не вышло сжать кадр');
      var u8 = new Uint8Array(await blob.arrayBuffer()), img = await createImageBitmap(blob);
      if (cover) { URL.revokeObjectURL(cover.url); try { cover.img.close(); } catch (e) { /* ничего */ } }
      cover = { itemId: it.id, t: t, u8: u8, img: img, url: URL.createObjectURL(blob) };
      coverUI(); toast('Обложка выбрана.');
    } catch (e) { toast('Не удалось взять кадр.', true); logError(e, 'обложка'); }
  });
  $('#coverClear').addEventListener('click', function () { if (cover) { URL.revokeObjectURL(cover.url); try { cover.img.close(); } catch (e) { /* ничего */ } } cover = null; coverUI(); });

  /* ---------- музыка ---------- */
  var music = null, MUSIC_MAX_SEC = 300, MUSIC_MAX_MB = 40;
  function musicUI() {
    $('#musicClear').hidden = !music; $('#musicOpts').hidden = !music;
    $('#musicStatus').textContent = music ? 'Музыка: ' + music.name + ' (' + fmtTime(music.dur) + (music.cut ? ', обрезано до 5 минут' : '') + ').' : 'Музыка не выбрана.';
  }
  $('#musicPick').addEventListener('click', function () { $('#musicFile').value = ''; $('#musicFile').click(); });
  $('#musicClear').addEventListener('click', function () { music = null; musicUI(); updateEstimate(); });
  var LIB = { calm: 'Спокойная', upbeat: 'Бодрая', lofi: 'Лоу-фай', epic: 'Эпичная', happy: 'Весёлая', mystery: 'Таинственная' };
  $('#musicLib').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-lib]'); if (!b || busy) return;
    try {
      var r = await fetch('vendor/music/' + b.dataset.lib + '.mp3'); if (!r.ok) throw new Error('HTTP ' + r.status);
      await loadMusic(await r.arrayBuffer(), LIB[b.dataset.lib] || b.dataset.lib);
    } catch (e2) { toast('Дорожка не загрузилась. Скачайте компонент «Звуки и музыка» на вкладке «Компоненты» или подключитесь к сети.', true); logError(e2, 'музыка'); }
  });
  $('#musicFile').addEventListener('change', async function () {
    var f = this.files && this.files[0]; if (!f || busy) return;
    if (f.size > MUSIC_MAX_MB * 1048576) { toast('Файл музыки больше ' + MUSIC_MAX_MB + ' МБ.', true); return; }
    await loadMusic(await f.arrayBuffer(), f.name);
  });
  async function loadMusic(bytes, title) {
    $('#musicStatus').textContent = 'Читаю музыку…';
    var ac = null, f = { name: title };
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) throw new Error('Браузер не умеет читать звук.');
      ac = new AC({ sampleRate: 48000 });
      var buf = await ac.decodeAudioData(bytes);
      if (buf.sampleRate !== 48000) throw new Error('Не удалось привести звук к 48 кГц.');
      var n = Math.min(buf.length, Math.round(MUSIC_MAX_SEC * 48000)), l = buf.getChannelData(0).slice(0, n), r = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice(0, n);
      music = { name: f.name, l: l, r: r, dur: n / 48000, cut: buf.length > n };
      toast('Музыка добавлена.');
    } catch (e) { toast('Не удалось прочитать этот звуковой файл. Прежняя музыка осталась.', true); logError(e, 'музыка'); }
    finally { if (ac) { try { ac.close(); } catch (e2) { /* ничего */ } } }
    musicUI(); updateEstimate();
  }

  /* ---------- наклейки ---------- */
  function marksChanged() { drawSoon(); }
  function renderMarks() {
    var it = item(), list = $('#markList'); if (!list) return;
    list.replaceChildren(); if (!it || !it.marks) return;
    var NAMES = { arrow: 'Стрелка', frame: 'Рамка', emoji: 'Смайл', blur: 'Размытие', mosaic: 'Мозаика' };
    it.marks.forEach(function (m, idx) {
      var row = el('div', 'mk-row'); row.setAttribute('role', 'listitem');
      row.appendChild(el('div', 'mk-head', NAMES[m.type] + ' ' + (idx + 1) + ' · ' + fmtTime(m.start) + ' – ' + fmtTime(m.end)));
      function slider(label, min, max, step, val, fn) {
        var lb = el('label', 'mk-f'), sp = el('span', '', label), inp = el('input'); inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = val;
        inp.addEventListener('input', function () { fn(+inp.value); marksChanged(); });
        lb.append(sp, inp); return lb;
      }
      function btn(text, fn) { var b = el('button', 'btn btn-outlined btn-sm', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
      var hide = m.type === 'blur' || m.type === 'mosaic';
      row.append(slider('Слева направо', 0, 1, 0.01, m.x, function (v) { m.x = v; }), slider('Сверху вниз', 0, 1, 0.01, m.y, function (v) { m.y = v; }));
      if (hide) row.append(slider('Ширина', 0.03, 1, 0.01, m.w, function (v) { m.w = v; }), slider('Высота', 0.03, 1, 0.01, m.h, function (v) { m.h = v; }), slider('Сила', 0.03, 0.5, 0.01, m.s, function (v) { m.s = v; }));
      else row.append(slider('Размер', 0.03, 0.8, 0.01, m.s, function (v) { m.s = v; }), slider('Поворот', -180, 180, 5, m.rot, function (v) { m.rot = v; }));
      var tools = el('div', 'row'); tools.style.margin = '0';
      var anSel = el('select', 'select'); anSel.setAttribute('aria-label', 'Анимация');
      (hide ? [['none', 'Без анимации'], ['move', 'Движение']] : [['none', 'Без анимации'], ['pop', 'Появление'], ['pulse', 'Пульс'], ['shake', 'Качание'], ['move', 'Движение']]).forEach(function (p) { var o = el('option', '', p[1]); o.value = p[0]; if (p[0] === (m.anim || 'none')) o.selected = true; anSel.appendChild(o); });
      anSel.addEventListener('change', function () {
        m.anim = anSel.value; if (m.anim === 'move' && typeof m.x2 !== 'number') { m.x2 = Math.min(1, m.x + 0.25); m.y2 = m.y; }
        renderMarks(); marksChanged();
      });
      if (m.anim === 'move') row.append(slider('Конец: слева направо', 0, 1, 0.01, m.x2 == null ? m.x : m.x2, function (v) { m.x2 = v; }), slider('Конец: сверху вниз', 0, 1, 0.01, m.y2 == null ? m.y : m.y2, function (v) { m.y2 = v; }));
      tools.appendChild(anSel);
      if (hide) {
        var shp = el('select', 'select'); shp.setAttribute('aria-label', 'Форма области');
        [['rect', 'Прямоугольник'], ['oval', 'Овал']].forEach(function (p) { var o = el('option', '', p[1]); o.value = p[0]; if (p[0] === (m.shape || 'rect')) o.selected = true; shp.appendChild(o); });
        shp.addEventListener('change', function () { m.shape = shp.value; marksChanged(); }); tools.appendChild(shp);
      } else if (m.type === 'emoji') {
        var sel = el('select', 'select'); sel.setAttribute('aria-label', 'Какой смайл');
        AV.MARK_EMOJI.forEach(function (e) { var o = el('option', '', e); o.value = e; if (e === m.emo) o.selected = true; sel.appendChild(o); });
        sel.addEventListener('change', function () { m.emo = sel.value; if (!AV.lottieKey(m.emo)) m.alot = false; renderMarks(); marksChanged(); }); tools.appendChild(sel);
        if (AV.lottieKey(m.emo)) {
          var lb = el('label', 'switch'), li = el('input'); li.type = 'checkbox'; li.checked = !!m.alot; li.setAttribute('aria-label', 'Анимированное эмодзи');
          lb.append(li, el('span', 'track'), el('span', '', 'Анимированное'));
          li.addEventListener('change', function () {
            m.alot = li.checked; marksChanged();
            if (m.alot) AV.lottieLoad(m.emo).then(function () { toast('Анимированные эмодзи: Google Noto, CC BY 4.0. Если выложите видео, укажите это в описании.'); }, function (e) { m.alot = false; li.checked = false; marksChanged(); toast((e && e.message) || 'Не получилось загрузить анимацию.', true); });
          });
          tools.appendChild(lb);
        }
      } else {
        var col = el('input'); col.type = 'color'; col.value = m.color; col.className = 'mk-col'; col.setAttribute('aria-label', 'Цвет наклейки');
        col.addEventListener('input', function () { if (/^#[0-9a-f]{6}$/i.test(col.value)) { m.color = col.value; marksChanged(); } }); tools.appendChild(col);
      }
      tools.append(
        btn('Показать с этого места', function () { var t = Math.max(it.start, Math.min(video.currentTime, it.end)); if (t >= m.end) m.end = Math.min(it.end, t + 2); m.start = t; renderMarks(); marksChanged(); }),
        btn('Убрать с этого места', function () { var t = Math.max(it.start, Math.min(video.currentTime, it.end)); if (t <= m.start + 0.1) { toast('Конец должен быть позже начала.', true); return; } m.end = t; renderMarks(); marksChanged(); }),
        btn('Удалить', function () { it.marks = it.marks.filter(function (x) { return x !== m; }); renderMarks(); marksChanged(); }));
      row.appendChild(tools); list.appendChild(row);
    });
  }
  function addMark(type) {
    var it = item(); if (!it || busy) return;
    if ((it.marks || []).length >= 50) { toast('Наклеек уже много: удалите лишние.', true); return; }
    var t = Math.max(it.start, Math.min(video.currentTime, it.end - 0.3));
    var hideT = type === 'blur' || type === 'mosaic';
    it.marks = (it.marks || []).concat([{ type: type, x: 0.5, y: 0.5, s: hideT ? 0.15 : type === 'frame' ? 0.3 : 0.2, w: 0.3, h: 0.2, shape: 'rect', rot: 0, color: type === 'arrow' ? '#ff3b30' : '#ffd60a', emo: AV.MARK_EMOJI[0], start: t, end: Math.min(it.end, t + 3) }]);
    renderMarks(); marksChanged(); toast('Наклейка добавлена: она на месте, где стоит бегунок, и держится 3 секунды.');
  }
  $('#markArrow').addEventListener('click', function () { addMark('arrow'); });
  $('#markFrame').addEventListener('click', function () { addMark('frame'); });
  $('#markEmoji').addEventListener('click', function () { addMark('emoji'); });
  $('#markBlur').addEventListener('click', function () { addMark('blur'); });
  $('#markMosaic').addEventListener('click', function () { addMark('mosaic'); });

  /* ---------- цвет, реверс ---------- */
  $('#colReset').addEventListener('click', function () { ['colBright', 'colContrast', 'colSat', 'colWarm', 'colFilter', 'lut', 'lutAmt'].forEach(function (k) { set(k, DEF[k]); }); draw(); toast('Цвет сброшен.'); });
  $('#lutLoad').addEventListener('click', function () { $('#lutFile').click(); });
  $('#lutFile').addEventListener('change', async function () {
    var f = this.files[0]; this.value = ''; if (!f) return;
    try {
      if (f.size > 20 * 1048576) throw new Error('Файл слишком большой для таблицы цвета.');
      AV.lutSetCustom(AV.lutParseCube(await f.text())); set('lut', 'custom'); if (!S.lutAmt) set('lutAmt', 100); draw();
      $('#lutNote').textContent = 'Загружена таблица: ' + f.name + '.'; toast('Таблица цвета загружена.');
    } catch (e) { toast((e && e.message) || 'Не получилось прочитать таблицу.', true); }
  });
  function renderRev() {
    var it = item(), b = $('#revBtn'); if (!b) return;
    var on = !!(it && it.rev);
    b.textContent = on ? 'Выключить реверс' : 'Включить реверс';
    $('#revStatus').textContent = on ? 'Реверс включён: видео пойдёт задом наперёд в готовом файле.' : 'Реверс выключен.';
  }
  $('#revBtn').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    if (!it.rev) {
      var len = piecesOf(it).reduce(function (acc, p) { return acc + (p.end - p.start); }, 0);
      if (len > 60.5) { toast('Реверс работает для фрагмента до 60 секунд. Сначала обрежьте видео.', true); return; }
    }
    it.rev = !it.rev; renderRev();
    toast(it.rev ? 'Реверс включён. В превью играет как обычно: проверьте кнопкой «Показать 3 с» или сохраните.' : 'Реверс выключен.');
  });

  /* ---------- стоп-кадры ---------- */
  var FRZ_DURS = [1, 2, 3, 5];
  function frzChanged(it) { updateInfo(); updateEstimate(); tlPaint(it); draw(); }
  function renderFrz() {
    var it = item(), list = $('#frzList'); if (!list) return;
    list.replaceChildren(); if (!it) return;
    var fs = (it.frz || []).slice().sort(function (x, y) { return x.t - y.t; });
    $('#frzStatus').textContent = fs.length ? 'Стоп-кадров: ' + fs.length + '.' : 'Поставьте бегунок на нужный кадр и нажмите кнопку.';
    fs.forEach(function (f) {
      var row = el('div', 'sc-row'); row.setAttribute('role', 'listitem');
      var lb = el('span', 'sp-lb'); lb.append(el('span', 'mono', fmtTime(f.t)));
      var sel = el('select', 'select'); sel.setAttribute('aria-label', 'Сколько секунд стоит кадр');
      FRZ_DURS.forEach(function (v) { var o = el('option', '', String(v)); o.value = v; if (v === f.dur) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', function () { f.dur = +sel.value; frzChanged(it); });
      var bd = el('button', 'btn btn-outlined btn-sm', '✕'); bd.type = 'button'; bd.setAttribute('aria-label', 'Удалить стоп-кадр');
      bd.addEventListener('click', function () { it.frz = it.frz.filter(function (x) { return x !== f; }); renderFrz(); frzChanged(it); });
      row.append(lb, sel, bd); list.appendChild(row);
    });
  }
  $('#frzAdd').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    var t = video.currentTime;
    if (t < it.start || t > it.end - 0.1) { toast('Бегунок должен стоять внутри выбранного фрагмента.', true); return; }
    if ((it.frz || []).length >= 50) { toast('Стоп-кадров уже много.', true); return; }
    if ((it.frz || []).some(function (f) { return Math.abs(f.t - t) < 0.2; })) { toast('Здесь уже есть стоп-кадр.', true); return; }
    it.frz = (it.frz || []).concat([{ t: t, dur: 2 }]); renderFrz(); frzChanged(it);
    toast('Стоп-кадр добавлен на 2 секунды.');
  });

  /* ---------- громкость по кускам ---------- */
  var VOL_LIST = [[0, 'Без звука'], [0.5, 'Тише (50%)'], [1.5, 'Громче (150%)'], [2, 'Громче (200%)'], [3, 'Громче (300%)']];
  function volChanged(it) { updateInfo(); tlPaint(it); setVol(); }
  function setVol() {                                          // в превью слышно только до 100%, выше громкость есть лишь в готовом файле
    var it = item(); if (!it || video.paused) return;
    var v = it.vol && it.vol.length ? Math.min(1, AV.volAt(it.vol, video.currentTime)) : 1;
    if (Math.abs(video.volume - v) > 0.02) video.volume = v;
  }
  function renderVol() {
    var it = item(), list = $('#volList'); if (!list) return;
    list.replaceChildren(); if (!it) return;
    var vs = (it.vol || []).slice().sort(function (x, y) { return x.start - y.start; });
    $('#volStatus').textContent = vs.length ? 'Кусков: ' + vs.length + '.' : 'Кусок начнётся с места, где стоит бегунок.';
    vs.forEach(function (v) {
      var row = el('div', 'sc-row'); row.setAttribute('role', 'listitem');
      var lb = el('span', 'sp-lb'); lb.append(el('span', 'mono', fmtTime(v.start) + ' – ' + fmtTime(v.end)));
      var sel = el('select', 'select'); sel.setAttribute('aria-label', 'Громкость куска');
      VOL_LIST.forEach(function (p) { var o = el('option', '', p[1]); o.value = p[0]; if (p[0] === v.gain) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', function () { v.gain = +sel.value; volChanged(it); });
      function mk(text, fn) { var b = el('button', 'btn btn-outlined btn-sm', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
      var bs = mk('Начало здесь', function () { var t = Math.max(it.start, Math.min(video.currentTime, it.end)); if (t >= v.end - 0.1) { toast('Начало должно быть раньше конца.', true); return; } v.start = t; renderVol(); volChanged(it); });
      var be = mk('Конец здесь', function () { var t = Math.max(it.start, Math.min(video.currentTime, it.end)); if (t <= v.start + 0.1) { toast('Конец должен быть позже начала.', true); return; } v.end = t; renderVol(); volChanged(it); });
      var bd = mk('✕', function () { it.vol = it.vol.filter(function (x) { return x !== v; }); renderVol(); volChanged(it); }); bd.setAttribute('aria-label', 'Удалить кусок');
      row.append(lb, sel, bs, be, bd); list.appendChild(row);
    });
  }
  $('#volAdd').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    var t = Math.max(it.start, Math.min(video.currentTime, it.end - 0.3));
    if ((it.vol || []).length >= 100) { toast('Кусков уже много.', true); return; }
    it.vol = (it.vol || []).concat([{ start: t, end: Math.min(it.end, t + 2), gain: 0 }]); renderVol(); volChanged(it);
    toast('Кусок добавлен: по умолчанию без звука. Громкость и границы меняйте в списке.');
  });

  /* ---------- скорость кусками ---------- */
  var SPD_LIST = [0.25, 0.5, 0.75, 1.5, 2, 3, 4];
  function spdChanged(it) { updateInfo(); updateEstimate(); tlPaint(it); syncUI(); draw(); setRate(); }
  function renderSpd() {
    var it = item(), list = $('#spdList'); if (!list) return;
    list.replaceChildren(); if (!it) return;
    var rs = rangesOf(it); $('#spdStatus').textContent = rs.length ? 'Кусков: ' + rs.length + '.' : 'Кусок начнётся с места, где стоит бегунок.';
    rs.forEach(function (r) {
      var row = el('div', 'sc-row'); row.setAttribute('role', 'listitem');
      var lb = el('span', 'sp-lb'); lb.append(el('span', 'mono', fmtTime(r.start) + ' – ' + fmtTime(r.end)));
      var sel = el('select', 'select'); sel.setAttribute('aria-label', 'Скорость куска');
      SPD_LIST.forEach(function (v) { var o = el('option', '', v + '×'); o.value = v; if (v === r.speed) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', function () { r.speed = +sel.value; spdChanged(it); });
      function mkBtn(text, label, fn) { var b = el('button', 'btn btn-outlined btn-sm', text); b.type = 'button'; b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; }
      var bs = mkBtn('Начало здесь', 'Начало куска: текущее время', function () {
        var t = Math.max(it.start, Math.min(video.currentTime, it.end));
        if (t >= r.end - 0.1) { toast('Начало должно быть раньше конца.', true); return; }
        if (rangesOf(it).some(function (x) { return x !== r && x.end > t && x.start < r.end && x.start < r.start; })) { toast('Куски не должны пересекаться.', true); return; }
        r.start = t; renderSpd(); spdChanged(it);
      });
      var be = mkBtn('Конец здесь', 'Конец куска: текущее время', function () {
        var t = Math.max(it.start, Math.min(video.currentTime, it.end));
        if (t <= r.start + 0.1) { toast('Конец должен быть позже начала.', true); return; }
        if (rangesOf(it).some(function (x) { return x !== r && x.start < t && x.end > r.start && x.start > r.start; })) { toast('Куски не должны пересекаться.', true); return; }
        r.end = t; renderSpd(); spdChanged(it);
      });
      var bd = mkBtn('✕', 'Удалить кусок', function () { it.spd = it.spd.filter(function (x) { return x !== r; }); renderSpd(); spdChanged(it); });
      row.append(lb, sel, bs, be, bd); list.appendChild(row);
    });
  }
  $('#spdAdd').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    var t = Math.max(it.start, Math.min(video.currentTime, it.end - 0.3)), rs = rangesOf(it);
    if (rs.some(function (r) { return t >= r.start && t < r.end; })) { toast('В этом месте уже есть кусок. Передвиньте бегунок.', true); return; }
    var end = Math.min(it.end, t + 2);
    rs.forEach(function (r) { if (r.start > t && r.start < end) end = r.start; });
    if (end - t < 0.2) { toast('Здесь не хватает места для куска.', true); return; }
    it.spd = (it.spd || []).concat([{ start: t, end: end, speed: 0.5 }]);
    renderSpd(); spdChanged(it); toast('Кусок добавлен: по умолчанию замедление 0,5×. Границы меняйте кнопками «Начало здесь» и «Конец здесь».');
  });

  /* ---------- полный экран ---------- */
  /* Показываем блок плеера (картинка и управление). Где нет Fullscreen API (iPhone), растягиваем его на всё окно сами. */
  var player = $('#player'), fsBtn = $('#fsBtn');
  function fsActive() { return document.fullscreenElement === player || document.webkitFullscreenElement === player || player.classList.contains('pfs'); }
  function fsUI() {
    var on = fsActive();
    fsBtn.querySelector('use').setAttribute('href', on ? '#i-fs-exit' : '#i-fs'); fsBtn.setAttribute('aria-label', on ? 'Выйти из полного экрана' : 'На весь экран');
    document.body.classList.toggle('pfs-lock', player.classList.contains('pfs'));
    $('#fsRot').hidden = !on;
    if (on) idleKick(); else { fsOrient = 'auto'; applyOrient(); player.classList.remove('fs-idle'); }
    setTimeout(draw, 60);
  }
  /* Ориентация в полном экране: авто → вертикально → горизонтально. Сначала просим систему (работает на Android),
     если не дала, кладём блок на бок сами. */
  var fsOrient = 'auto', ORI_NAMES = { auto: 'Авто', portrait: 'Вертикально', landscape: 'Горизонтально' }, ORI_SHORT = { auto: 'Авто', portrait: 'Верт.', landscape: 'Гориз.' };
  function applyOrient() {
    var so = screen.orientation, want = fsOrient, locked = false;
    function turnIfNeeded() {
      var land = window.innerWidth > window.innerHeight, need = (want === 'portrait' && land) || (want === 'landscape' && !land);
      player.classList.toggle('fs-turn', need && fsActive());
      setTimeout(draw, 80);
    }
    player.classList.remove('fs-turn');
    if (want === 'auto') { try { if (so && so.unlock) so.unlock(); } catch (e) { /* ничего */ } setTimeout(draw, 80); return; }
    if (so && so.lock && document.fullscreenElement === player) {
      so.lock(want).then(function () { locked = true; setTimeout(draw, 200); }, function () { turnIfNeeded(); });
    } else turnIfNeeded();
  }
  function setOrient(m) {
    fsOrient = m; $('#fsRotLbl').textContent = ORI_SHORT[m];
    $('#fsRot').setAttribute('aria-label', 'Ориентация: ' + ORI_NAMES[m].toLowerCase() + '. Нажмите, чтобы сменить');
    applyOrient(); idleKick();
  }
  $('#fsRot').addEventListener('click', function () { setOrient(fsOrient === 'auto' ? 'portrait' : fsOrient === 'portrait' ? 'landscape' : 'auto'); });
  window.addEventListener('resize', function () { if (fsActive() && fsOrient !== 'auto' && !document.fullscreenElement) applyOrient(); });
  /* Панель гаснет через 3 секунды, пока видео играет; касание экрана возвращает её. */
  var idleT = 0;
  function idleKick() {
    player.classList.remove('fs-idle'); clearTimeout(idleT);
    if (fsActive()) idleT = setTimeout(function () { if (fsActive() && !video.paused) player.classList.add('fs-idle'); }, 3000);
  }
  ['pointerdown', 'pointermove', 'keydown', 'touchstart'].forEach(function (ev) { player.addEventListener(ev, idleKick, { passive: true }); });
  video.addEventListener('play', idleKick); video.addEventListener('pause', idleKick);
  function fsEnter() {
    var rq = player.requestFullscreen || player.webkitRequestFullscreen;
    if (rq) { try { var pr = rq.call(player); if (pr && pr.catch) pr.catch(function () { player.classList.add('pfs'); fsUI(); }); return; } catch (e) { /* ниже запасной вариант */ } }
    player.classList.add('pfs'); fsUI();
  }
  function fsExit() {
    if (player.classList.contains('pfs')) { player.classList.remove('pfs'); fsUI(); return; }
    var ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) { try { ex.call(document); } catch (e) { /* ничего */ } }
  }
  fsBtn.addEventListener('click', function () { if (fsActive()) fsExit(); else fsEnter(); });
  document.addEventListener('fullscreenchange', fsUI); document.addEventListener('webkitfullscreenchange', fsUI);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && player.classList.contains('pfs')) { e.stopPropagation(); fsExit(); } }, true);

  /* ---------- сцены ---------- */
  var scAbort = null;
  function renderScenes() {
    var it = item(), list = $('#scList'); if (!list) return;
    list.replaceChildren();
    var has = !!(it && it.scenes && it.scenes.length);
    $('#scActs').hidden = !has || it.scenes.length < 2; $('#scNote').hidden = $('#scActs').hidden;
    if (!has) { if (it && it.scenes) $('#scStatus').textContent = 'Сцены не найдены: ролик снят одним планом.'; return; }
    $('#scStatus').textContent = 'Найдено сцен: ' + it.scenes.length + '.';
    it.scenes.forEach(function (sc, i) {
      var row = el('div', 'sc-row'); row.setAttribute('role', 'listitem');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = 'sc' + i; cb.checked = sc.keep !== false;
      cb.addEventListener('change', function () { sc.keep = cb.checked; });
      var lb = el('label'); lb.htmlFor = cb.id; lb.append(document.createTextNode('Сцена ' + (i + 1) + ' '), el('span', 'mono', fmtTime(sc.start) + ' – ' + fmtTime(sc.end)));
      var go = el('button', 'btn btn-outlined btn-sm'); go.type = 'button'; go.setAttribute('aria-label', 'Показать сцену ' + (i + 1)); go.appendChild(svgIcon('play'));
      go.addEventListener('click', function () { video.currentTime = sc.start; draw(); tlPaint(); });
      row.append(cb, lb, go); list.appendChild(row);
    });
  }
  $('#scRun').addEventListener('click', async function () {
    var it = item(), b = this; if (!it || busy) return;
    if (scAbort) { scAbort.abort(); return; }
    scAbort = new AbortController(); b.textContent = 'Отмена';
    var st = $('#scStatus'), fv = document.createElement('video'); fv.muted = true; fv.preload = 'auto'; fv.playsInline = true; fv.src = it.url;
    try {
      await new Promise(function (res, rej) { fv.onloadeddata = res; fv.onerror = rej; setTimeout(function () { rej(new Error('timeout')); }, 15000); });
      var sc = await AV.findScenes({ video: fv, start: it.start, end: it.end, signal: scAbort.signal, onProgress: function (f) { st.textContent = 'Ищу сцены: ' + Math.round(f * 100) + '%'; } });
      it.scenes = sc.length > 1 ? sc : [];
      if (!sc.length || sc.length < 2) it.scenes = [];
      renderScenes();
      if (!it.scenes.length) toast('Резких смен кадра не нашлось.');
    } catch (e) {
      if (!(e && e.aborted)) { logError(e, 'сцены'); toast('Не получилось найти сцены: ' + ((e && e.message) || e), true); }
      st.textContent = 'Поиск остановлен.';
    } finally { fv.removeAttribute('src'); fv.load(); scAbort = null; b.textContent = 'Найти сцены'; }
  });
  $('#scKeep').addEventListener('click', function () {
    var it = item(); if (!it || busy || !it.scenes) return;
    var iv = [];
    it.scenes.forEach(function (sc) { if (sc.keep === false) return; var l = iv[iv.length - 1]; if (l && Math.abs(sc.start - l[1]) < 0.001) l[1] = sc.end; else iv.push([sc.start, sc.end]); });
    if (!iv.length) { toast('Отметьте хотя бы одну сцену.', true); return; }
    it.start = iv[0][0]; it.end = iv[iv.length - 1][1]; it.cuts = iv.length > 1 ? iv : null;
    syncTrim(it); video.currentTime = it.start; updateInfo(); updateEstimate(); draw();
    if (it.cuts) updateSilStatus();
    toast(iv.length > 1 ? 'Оставлено кусков: ' + iv.length : 'Оставлена одна сцена');
  });
  $('#scSplit').addEventListener('click', function () {
    var it = item(); if (!it || busy || !it.scenes) return;
    var m = /^(.*?)(\.[^.]*)?$/.exec(it.name), at = cur + 1, n = 0;
    it.scenes.forEach(function (sc, i) {
      if (sc.keep === false) return;
      var c = Object.assign({}, it, { id: ++uid, url: URL.createObjectURL(it.file), name: m[1] + '_сцена' + (i + 1) + (m[2] || ''), start: sc.start, end: sc.end, cuts: null, scenes: null, caps: it.caps ? it.caps.slice() : [] }, editsFor(it, sc.start, sc.end));
      Q.splice(at++, 0, c); n++;
    });
    if (!n) { toast('Отметьте хотя бы одну сцену.', true); return; }
    renderQueue(); updateEstimate(); toast('В очередь добавлено видео: ' + n);
  });

  /* ---------- тишина ---------- */
  function updateSilStatus() {
    var it = item(), s = $('#silStatus'); if (!s) return;
    if (!it || !it.cuts) return;
    s.textContent = 'Оставлено кусков: ' + it.cuts.length + ', длина ' + fmtTime(srcDur(it)) + ' из ' + fmtTime(it.dur) + '. В превью ролик играет целиком, паузы убираются при сохранении.';
  }
  async function soundOf(it) {
    if (!it.sound) it.sound = await AV.analyzeAudio(it.file, it.dur);
    return it.sound;
  }
  function silRun(kind) {
    var it = item(), s = $('#silStatus'); if (!it || busy) return;
    var btns = $$('#silCard button'); btns.forEach(function (b) { b.disabled = true; });
    s.textContent = 'Анализирую звук…';
    var clip = function (a) { return a.map(function (x) { return [Math.max(it.start, x[0]), Math.min(it.end, x[1])]; }).filter(function (x) { return x[1] - x[0] >= 0.2; }); };
    var vadTry = S.silSpeech && AV.vadIntervals                     // детектор Silero (компонент «Язык и речь»), если он скачан
      ? AV.vadIntervals(it.file, it.dur, it.start, it.end, { minSilence: 0.7 }).then(function (v) { return clip(v); }, function () { return null; }).finally(function () { AV.stopLid(); })
      : Promise.resolve(null);
    var musSecs = 0;
    vadTry.then(function (vadIv) {
      if (!(S.silSpeech && S.silMusic && AV.soundKinds)) return [vadIv, null];
      s.textContent = 'Ищу музыку…';
      return AV.soundKinds(it.file, it.dur, it.start, it.end, {}).then(function (k) { return [vadIv, clip(k.music)]; }, function (e) { toast((e && e.message) || 'Музыку найти не удалось.', true); return [vadIv, null]; });
    }).then(function (two) {
      return soundOf(it).then(function (an) { return [an, two[0], two[1]]; });
    }).then(function (pair) {
      var an = pair[0], iv, usedVad = false;
      if (pair[1] && pair[1].length) { iv = pair[1]; usedVad = true; }
      else iv = clip((S.silSpeech ? AV.speechIntervals : AV.soundIntervals)(an, 0.7, 0.12));
      if (pair[2] && pair[2].length) {                    // музыку оставляем: объединяем её куски с речью
        iv = AV.mergeIv(iv.concat(pair[2]), 0.7); musSecs = pair[2].reduce(function (n, x) { return n + x[1] - x[0]; }, 0);
      }
      if (!iv.length && S.silSpeech) {                  // речи нет (музыка, шум): ищем по громкости, как раньше
        iv = clip(AV.soundIntervals(an, 0.7, 0.12));
        if (iv.length) toast('Речи не нашлось, паузы ищу по громкости.');
      }
      if (!iv.length) { s.textContent = 'В выбранном фрагменте не нашлось звука.'; toast('Звук не найден: нечего оставлять.', true); return; }
      var before = srcDur(it);
      it.start = iv[0][0]; it.end = iv[iv.length - 1][1];
      it.cuts = kind === 'cut' && iv.length > 1 ? iv : null;
      syncTrim(it); video.currentTime = it.start; updateInfo(); updateEstimate(); draw();
      var saved = before - srcDur(it);
      s.textContent = saved < 0.2 ? 'Тишины не нашлось, ролик остался как был.' : it.cuts ? '' : 'Убрано по краям: ' + fmtTime(saved) + '.';
      if (usedVad && saved >= 0.2) toast('Речь найдена детектором Silero.');
      if (musSecs >= 1) toast('Музыку оставил: ' + fmtTime(musSecs) + '.');
      if (it.cuts) updateSilStatus();
    }).catch(function (e) {
      s.textContent = (e && e.message) || 'Не удалось разобрать звук.';
      toast(s.textContent, true);
    }).finally(function () { btns.forEach(function (b) { b.disabled = busy; }); });
  }
  $('#silEdge').addEventListener('click', function () { silRun('edge'); });
  $('#silCut').addEventListener('click', function () { silRun('cut'); });
  $('#silReset').addEventListener('click', function () {
    var it = item(); if (!it || busy) return;
    it.cuts = null; it.start = 0; it.end = it.dur; syncTrim(it); video.currentTime = 0; updateInfo(); updateEstimate(); draw();
    $('#silStatus').textContent = 'Ролик возвращён целиком.';
  });

  /* ---------- формат результата ---------- */
  function updateFmtNote() {
    var n = $('#fmtNote'); if (!n) return;
    var t = { mp4: 'Работает почти везде: телефоны, соцсети, мессенджеры. Звук AAC.',
      webm: 'Для сайтов и Android. Звук Opus. Старые iPhone могут не открыть.',
      gif: 'Без звука. Не больше 480 пикселей по короткой стороне и 15 кадров/с, до 60 секунд. Файл получается большим.',
      mp3: 'Только звук, без картинки: 160 кбит/с, стерео. Учитываются обрезка, скорость, громкость, шумоподавление, музыка и голос. Картинка, подписи и наклейки не нужны.' }[S.format] || '';
    if (FS && FS[S.format] === false) t = 'Этот формат не поддерживается в вашем браузере. Выберите другой.';
    n.textContent = t;
    $$('#fmtCard [data-group="format"] [data-val]').forEach(function (b) { b.setAttribute('aria-disabled', FS && FS[b.dataset.val] === false ? 'true' : 'false'); });
    var cr = $('#codecRow');
    if (cr) {
      cr.hidden = S.format !== 'mp4';
      $$('#codecRow [data-val]').forEach(function (b) { b.setAttribute('aria-disabled', CS && CS[b.dataset.val] === false ? 'true' : 'false'); });
      var cn = $('#codecNote');
      if (cn) cn.textContent = CS && CS[S.codec] === false ? 'Этот кодек не поддерживается на этом устройстве. Видео будет сжато H.264.' : {
        h264: 'Подходит везде. Размер обычный.',
        hevc: 'Файл примерно на 30 % меньше при том же качестве. Открывается на новых телефонах и в Safari, на старых устройствах и в части мессенджеров может не открыться.',
        av1: 'Файл примерно на 40 % меньше при том же качестве, но сохраняется дольше. Открывается на новых устройствах и в Chrome; на iPhone и в части мессенджеров может не открыться.'
      }[S.codec] || '';
    }
  }
  /* Проверка кодеков (создаёт пробные кодировщики, ~40 мс) не мешает показать страницу: делаем, когда браузер свободен, или сразу при добавлении видео. */
  var probed = false;
  function probeFormats() {
    if (probed) return; probed = true;
    AV.formatSupport().then(function (r) { FS = r; updateFmtNote(); }).catch(function () { /* оставим как есть */ });
    AV.codecSupport().then(function (r) { CS = r; updateFmtNote(); updateEstimate(); }).catch(function () { /* оставим как есть */ });
  }
  AV.probeFormats = probeFormats;
  if (window.requestIdleCallback) requestIdleCallback(probeFormats, { timeout: 2500 }); else setTimeout(probeFormats, 1200);

  /* ---------- имя файла, оценка размера ---------- */
  function nextN(index) { return String((+ls.get(COUNT_KEY) || 0) + 1 + (index || 0)).padStart(3, '0'); }
  function fileName(it, o, index, ext) {
    var tpl = S.nameTpl || '{name}';
    if (S.counter && tpl.indexOf('{n}') < 0) tpl += '_{n}';
    var d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); };
    var base = AV.makeName(tpl, {
      name: baseName(it.file), ratio: S.rw + 'x' + S.rh, size: o.w + 'x' + o.h, n: nextN(index),
      date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    }, S.translit);
    return base + '.' + (ext || 'mp4');
  }
  function updateNamePreview() {
    var it = item(), p = $('#namePrev'); if (!p) return;
    p.textContent = it ? 'Пример: ' + fileName(it, outSize(it), 0) : '';
  }

  /* ---------- применить к остальным видео ---------- */
  function clampList(list, dur) {
    return (list || []).filter(function (v) { return v.start < dur - 0.1; }).map(function (v) { var c = Object.assign({}, v); c.end = Math.min(c.end, dur); return c; });
  }
  $('#aaRun').addEventListener('click', function () {
    var c = item(); if (!c || busy || Q.length < 2) return;
    var on = function (id) { return $('#' + id).checked; }, n = 0, what = [];
    if (!on('aaRot') && !on('aaTrim') && !on('aaVol') && !on('aaSpd') && !on('aaMarks')) { toast('Отметьте, что копировать.', true); return; }
    Q.forEach(function (it) {
      if (it === c) return;
      n++;
      if (on('aaRot')) { it.rot = c.rot; it.fh = c.fh; it.fv = c.fv; it.track = null; it.noFace = false; it.stab = null; it.tap = null; }
      if (on('aaTrim')) {
        var a = Math.min(c.start, Math.max(0, it.dur - 0.3)), b = Math.min(c.end, it.dur);
        if (b - a < 0.3) { a = 0; b = it.dur; }
        it.start = a; it.end = b; it.cuts = null; it.stab = null; it.tap = null;
      }
      if (on('aaVol')) it.vol = clampList(c.vol, it.dur);
      if (on('aaSpd')) it.spd = clampList(c.spd, it.dur);
      if (on('aaMarks')) it.marks = clampList(c.marks, it.dur);
    });
    ['aaRot', 'aaTrim', 'aaVol', 'aaSpd', 'aaMarks'].forEach(function (id) { if (on(id)) what.push($('#' + id).parentNode.lastChild.textContent.toLowerCase()); });
    syncUI(); updateInfo(); renderQueue(); updateEstimate();
    toast('Скопировано на ' + n + ' ' + (n === 1 ? 'видео' : 'видео') + ': ' + what.join(', ') + '.');
  });

  /* ---------- размер при других настройках ---------- */
  function renderEstTable(it, o, fps, dur) {
    var box = $('#estBox'), g = $('#estGrid');
    if (!box) return;
    if (!it || S.format !== 'mp4' || S.target) { box.hidden = true; return; }
    box.hidden = false; g.replaceChildren();
    var codecs = [['h264', 'H.264']];
    if (CS && CS.hevc) codecs.push(['hevc', 'H.265']);
    if (CS && CS.av1) codecs.push(['av1', 'AV1']);
    var qs = [[0.07, 'Компактный'], [0.12, 'Хороший'], [0.2, 'Максимум']], audio = S.mute ? 0 : 128000;
    var head = el('div', 'est-row est-head'); head.setAttribute('role', 'row');
    head.append(el('span', '', ''));
    qs.forEach(function (q) { head.append(el('span', '', q[1])); });
    g.appendChild(head);
    codecs.forEach(function (cd) {
      var row = el('div', 'est-row'); row.setAttribute('role', 'row'); row.append(el('b', '', cd[1]));
      qs.forEach(function (q) {
        var br = Math.max(1000000, Math.min(60000000, Math.round(o.w * o.h * fps * q[0] * (CODEC_EFF[cd[0]] || 1))));
        var cell = el('span', cd[0] === S.codec && Math.abs(q[0] - S.quality) < 0.001 ? 'on' : '', '~' + fmtBytes((br + audio) * dur / 8));
        cell.setAttribute('role', 'cell'); row.append(cell);
      });
      g.appendChild(row);
    });
  }

  function updateEstimate() {
    var it = item(), n = $('#estNote'), w = $('#memWarn'); if (!n) return;
    if (!it) { n.textContent = ''; w.hidden = true; return; }
    var o = outSize(it), grp = S.concat && Q.length > 1 ? Q : [it], dur = groupDur(grp), fps = outFps(dur);
    var est = S.format === 'mp3' ? 160000 * dur / 8 : S.format === 'gif' ? dur * fps * o.w * o.h * 0.3 : (bitrateFor(o, fps, dur) + (S.mute || S.format === 'gif' ? 0 : 128000)) * dur / 8;
    n.textContent = S.format === 'mp3' ? 'Результат: только звук, ~' + fmtBytes(est) + ' (' + fmtTime(dur) + (grp.length > 1 ? ', склейка из ' + grp.length : '') + ').' : 'Результат ' + o.w + '×' + o.h + ', ' + fps + ' кадров/с, ~' + fmtBytes(est) + ' (' + fmtTime(dur) + (grp.length > 1 ? ', склейка из ' + grp.length : '') + ').';
    var warn = '';
    if (S.format === 'mp3') { w.hidden = true; $('#fitNote') && ($('#fitNote').textContent = ''); benchHint(); return; }
    if (S.target && S.format !== 'gif' && bitrateFor(o, fps, dur) / (o.w * o.h * fps) < 0.03) warn = 'Для лимита ' + S.target + ' МБ это видео слишком длинное: качество будет низким. Уменьшите размер кадра, обрежьте видео или выберите больший лимит.';
    else if (S.format !== 'gif' && it.meta && it.meta.v && it.meta.v.fps > 0 && fps > it.meta.v.fps * 1.2 && !S.smooth) warn = 'В исходном видео около ' + Math.round(it.meta.v.fps) + ' кадров/с. ' + fps + ' кадров/с не добавят плавности: кадры повторятся, а файл станет больше. Лучше выбрать ' + (it.meta.v.fps > 45 ? '60' : it.meta.v.fps > 27 ? '30' : '24') + '.';
    else if (S.format === 'gif' && dur * fps > 900) warn = 'Для GIF слишком длинно: не больше 90 секунд. Сократите фрагмент или ускорьте видео.';
    else if (!AV.hasOpfs() && est > DEV_MEM * 90 * 1048576) warn = 'Файл получится большим, а запись на диск в этом браузере недоступна: он собирается в памяти. На слабом телефоне может не хватить памяти. Уменьшите размер, битрейт или длину.';
    else if (est > 1.5 * 1073741824) warn = 'Файл получится больше 1,5 ГБ. Для соцсетей лучше уменьшить размер или выбрать «Компактный» битрейт.';
    w.hidden = !warn; w.textContent = warn;
    renderEstTable(it, o, fps, dur);
    benchHint();
    var fn = $('#fitNote');
    if (fn) {
      if (S.target && S.format !== 'gif') {
        var bpp = bitrateFor(o, fps, dur) / (o.w * o.h * fps), q = bpp >= 0.07 ? 'хорошее' : bpp >= 0.045 ? 'среднее' : bpp >= 0.03 ? 'низкое' : 'плохое';
        fn.textContent = 'Уложится в ' + S.target + ' МБ. Качество при таком лимите: ' + q + '.';
      } else fn.textContent = '';
    }
  }

  /* ---------- экспорт ---------- */
  async function lockOn() { try { if (navigator.wakeLock) wl = await navigator.wakeLock.request('screen'); } catch (e) { wl = null; } }
  function lockOff() { try { if (wl) wl.release(); } catch (e) { /* ничего */ } wl = null; }
  document.addEventListener('visibilitychange', function () { if (busy && document.visibilityState === 'visible' && (!wl || wl.released)) lockOn(); });

  var pStart = 0, pEta = 0;
  function showProgress(on) {
    if (on) { pStart = Date.now(); pEta = 0; $('#pEta').textContent = ''; }
    $('#progress').hidden = !on;
    document.body.classList.toggle('progress-on', on);
  }
  function setProgress(title, frac, text) {
    $('#pTitle').textContent = title;
    $('#pBar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    $('#pPct').textContent = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    $('#pText').textContent = text || '';
    /* примерное время: по скорости с начала, со сглаживанием, чтобы цифра не прыгала */
    var f = Math.max(0, Math.min(1, frac)), sec = (Date.now() - pStart) / 1000, eta = $('#pEta');
    if (f >= 0.04 && sec >= 2 && f < 1) {
      var left = sec * (1 - f) / f; pEta = pEta ? pEta * 0.7 + left * 0.3 : left;
      eta.textContent = pEta < 5 ? 'почти готово' : 'осталось ~' + Math.floor(pEta / 60) + ':' + String(Math.round(pEta % 60) % 60).padStart(2, '0');
    } else if (f < 0.04) eta.textContent = 'оцениваю время…';
    else eta.textContent = '';
  }
  function setBusy(b) {
    busy = b;
    $$('#colSettings input, #colSettings button, #saveBtn, #saveAllBtn, #addMore, #prevItem, #nextItem, #play').forEach(function (x) {
      if (x.closest('#settingsTabs')) return;
      x.disabled = b;
    });
    if (!b) { renderQueue(); updateFaceStatus(); }
  }
  $('#pCancel').addEventListener('click', function () { hevcCancel = true; if (abort) abort.abort(); if (capAbort) capAbort.abort(); });

  /* Для экспорта у каждого файла своё скрытое видео: так склейка читает несколько файлов, а превью не мешает */
  var exVids = new Map();
  function exportVideoFor(it) {
    if (exVids.has(it.id)) return exVids.get(it.id).pr;
    var v = document.createElement('video'); v.className = 'vhide'; v.muted = true; v.playsInline = true; v.preload = 'auto';
    var pr = new Promise(function (resolve, reject) {
      v.onloadeddata = function () { AV.primeVideo(v).then(function () { resolve(v); }, function () { resolve(v); }); };
      v.onerror = function () { reject(new Error('Не открылось видео «' + it.name + '».')); };
    });
    exVids.set(it.id, { pr: pr, el: v });
    v.src = it.url; document.body.appendChild(v);
    return pr;
  }
  function releaseExportVideos() {
    exVids.forEach(function (x) { x.el.removeAttribute('src'); x.el.load(); x.el.remove(); });
    exVids.clear();
  }

  /* group — одно видео или несколько (склейка) */
  /* Короткие звуки (переходы, наклейки): лежат в vendor/sounds/, декодируются один раз в моно 48 кГц */
  var sfxCache = {};
  async function sfxBuf(name) {
    if (sfxCache[name]) return sfxCache[name];
    var r = await fetch('vendor/sounds/' + name + '.mp3'); if (!r.ok) throw new Error('HTTP ' + r.status);
    var AC = window.AudioContext || window.webkitAudioContext, ac = new AC({ sampleRate: 48000 }), mono;
    try {
      var b = await ac.decodeAudioData(await r.arrayBuffer()), l = b.getChannelData(0), rr = b.numberOfChannels > 1 ? b.getChannelData(1) : l;
      mono = new Float32Array(b.length); for (var i = 0; i < mono.length; i++) mono[i] = (l[i] + rr[i]) / 2;
    } finally { try { ac.close(); } catch (e) { /* ничего */ } }
    return (sfxCache[name] = mono);
  }
  var TRANS_SFX = { dip: 'whoosh', flash: 'shutter', wipe: 'swish', slide: 'whoosh' };
  async function sfxFor(group, fmt) {
    var wantT = S.sfxTrans && group.length > 1 && S.transition !== 'none' && fmt !== 'mp3', wantM = S.sfxMarks, out = { sfx: null, warn: '' };
    if (!wantT && !wantM) return out;
    try {
      var sf = {};
      if (wantT) sf.trans = { buf: await sfxBuf(TRANS_SFX[S.transition] || 'whoosh'), vol: 0.7, lead: 0.15 };
      if (wantM) {
        var pop = await sfxBuf('pop'); sf.marks = [];
        group.forEach(function (g) { (g.marks || []).forEach(function (m) { if (m.type !== 'blur' && m.type !== 'mosaic') sf.marks.push({ file: g.file, t: m.start, buf: pop, vol: 0.6 }); }); });
      }
      out.sfx = sf;
    } catch (e) { out.warn = 'Звуки переходов и наклеек не добавлены: нужен компонент «Звуки и музыка» или сеть.'; logError(e, 'звуки'); }
    return out;
  }
  async function exportGroup(group, title, clip) {
    var i, it;
    for (i = 0; i < group.length; i++) {
      it = group[i];
      if (S.mode === 'crop' && S.faceTrack && !it.track && !it.noFace) { setProgress(title, 0, 'Ищу лицо…'); await runFaces(it, abort.signal); }
      if (S.stab && !stabOk(it)) { stabTitle = title; setProgress(title, 0, 'Стабилизация…'); await runStab(it); }
      if (abort.signal.aborted) { var ae = new Error('Отменено'); ae.aborted = true; throw ae; }
    }
    /* clip = { start, end }: короткий предпросмотр результата. Он меньше, без звука и без затуханий, всегда MP4 (или WebM, если MP4 нет) */
    var fmt = clip ? (FS && FS.mp4 === false ? 'webm' : 'mp4') : S.format;
    var o = outSize(group[0], clip ? Math.min(S.short || 480, 480) : null, fmt);
    var clipP = clip ? piecesIn(group[0], [[clip.start, clip.end]]) : null;
    var dur = clip ? clipP.reduce(function (a, p) { return a + (p.end - p.start) / p.speed; }, 0) : groupDur(group), fps = clip ? Math.min(S.fps, 30) : outFps(dur), segs = [];
    group.forEach(function (g, gi) {
      var r = rparams(g), ps = clip ? clipP : piecesOf(g), at0 = segs.length;
      if (g.rev) {
        var srcLen = ps.reduce(function (acc, pc) { return acc + (pc.end - pc.start); }, 0);
        if (srcLen > 60.5) throw new Error('Реверс работает для фрагмента до 60 секунд. Обрежьте видео или выключите реверс.');
        ps = ps.slice().reverse();
      }
      ps.forEach(function (pc) {
        segs.push({ file: g.file, start: pc.start, end: pc.end, speed: pc.speed, frz: !!pc.frz, rev: !!g.rev, vol: g.vol && g.vol.length ? g.vol : null, dur: g.dur, r: r, load: function () { return exportVideoFor(g); } });
      });
      if (segs.length > at0) { if (gi > 0) segs[at0].tIn = true; if (gi < group.length - 1) segs[segs.length - 1].tOut = true; }
    });
    var common = {
      format: fmt, segs: segs, W: o.w, H: o.h, fps: fps, bitrate: bitrateFor(o, fps, dur, !!clip), bitrateAvc: bitrateFor(o, fps, dur, !!clip, true), codec: clip || fmt !== 'mp4' ? 'h264' : S.codec, speed: segs.length === 1 ? segs[0].speed : S.speed,
      mute: clip ? true : S.mute, vol: S.vol / 100, norm: S.norm, denoise: !clip && S.denoise, denoiseHq: !clip && S.denoise && S.denoiseHq, dateMode: S.dateMode, metaTitle: S.mTitle, metaGps: S.mGps && group[0] && group[0].meta && group[0].meta.gps ? { lat: group[0].meta.gps.lat, lon: group[0].meta.gps.lon } : null, srcDate: group[0] && group[0].meta && group[0].meta.created ? +group[0].meta.created : 0, smooth: !clip && S.smooth, fadeIn: clip ? 0 : S.fadeIn, fadeOut: clip ? 0 : S.fadeOut,
      tOff: clip ? outAt(group[0], clip.start) - outAt(group[0], group[0].start) : 0,
      /* для записи в реальном времени (только один цельный отрезок) */
      video: video, file: group[0].file, start: segs[0].start, end: segs[0].end, r: segs[0].r,
      trans: !clip && group.length > 1 && S.transition !== 'none' && S.format !== 'gif' && S.format !== 'mp3' ? { type: S.transition, dur: S.transDur } : null,
      pip: pip && fmt !== 'gif' && fmt !== 'mp3' ? pipLive() : null,
      voice: !clip && voice && voice.itemId === group[0].id && fmt !== 'gif' ? { l: voice.l, r: voice.r, start: voice.start, vol: S.voiceVol / 100, duck: S.voiceDuck } : null,
      cover: !clip && fmt === 'mp4' && cover && cover.itemId === group[0].id ? cover.u8 : null,
      coverFirst: !clip && cover && cover.itemId === group[0].id && S.coverFirst && cover.img ? cover.img : null,
      music: !clip && music && S.format !== 'gif' ? { l: music.l, r: music.r, vol: S.musicVol / 100, duck: S.musicDuck, loop: S.musicLoop } : null,
      fast: window.AV_NOFAST ? false : undefined, audioStream: window.AV_NOSTREAM ? false : undefined,   // только для проверок
      onProgress: function (f, t) { setProgress(title, f, t); }, signal: abort.signal
    };
    var res, single = segs.length === 1 && group.length === 1;
    try {
      var ftx = []; group.forEach(function (g) { (g.caps || []).forEach(function (c) { ftx.push(c.text); }); (g.marks || []).forEach(function (m) { if (m.emo) ftx.push(m.emo); }); });
      if (AV.lottiePrepare) { var lerr = await AV.lottiePrepare(group.reduce(function (a, g) { return a.concat(g.marks || []); }, [])); if (lerr) toast(lerr + ' Эмодзи будут обычными, без анимации.', true); }
      if (!clip && AV.ensureFonts) await AV.ensureFonts(ftx, S.capFont);      // шрифты и эмодзи должны быть готовы до первого кадра
      var sfxWarn = '';
      if (!clip && fmt !== 'gif') { var sx = await sfxFor(group, fmt); if (sx.sfx) common.sfx = sx.sfx; sfxWarn = sx.warn; }
      if (fmt === 'mp4' && !AV.canWebCodecs()) throw new Error('NO_H264');
      if (fmt === 'webm' && typeof VideoEncoder === 'undefined') throw new Error('NO_VP9');
      res = await AV.exportMedia(common);
      if (sfxWarn) (res.warnings = res.warnings || []).push(sfxWarn);
    } catch (err) {
      if (err && err.aborted) throw err;
      if (err && /Не хватает места/.test(err.message)) throw err;
      if (err && err.message === 'NO_VP9') throw new Error('Этот браузер не умеет кодировать WebM. Выберите MP4.');
      if (fmt === 'gif' || fmt === 'webm' || fmt === 'mp3') throw err;
      if (!err || err.message !== 'NO_H264') logError(err, 'WebCodecs');
      if (abort.signal.aborted) throw err;
      if (segs.some(function (sg) { return sg.rev; })) throw new Error('Реверс работает только в быстром режиме, а он недоступен в этом браузере.');
      if (!single) throw new Error('Склейка и вырезанные паузы работают только в быстром режиме, а он недоступен в этом браузере.' + (err && err.message && err.message !== 'NO_H264' ? ' (' + err.message + ')' : ''));
      toast('Быстрый режим недоступен. Идёт запись в реальном времени, не закрывайте вкладку.', false, { ms: 5000 });
      res = await AV.exportRealtime(common);
    } finally { releaseExportVideos(); }
    res.o = o; res.fmt = fmt; res.group = group;
    return res;
  }

  async function runQueue(all, opts) {
    opts = opts || {};
    if (busy || !item()) return;
    var items = opts.items || (all ? Q.slice() : [item()]), startCur = cur;
    var groups = opts.groups || (all && S.concat && items.length > 1 ? [items] : items.map(function (x) { return [x]; }));
    var skip = [];
    if (opts.rec) { AV.session.adopt(opts.rec); skip = AV.session.doneSet(); }
    else AV.session.begin(items, groups.map(function (g) { return g.map(function (x) { return items.indexOf(x); }); }));
    abort = new AbortController();
    var dir = null;
    if (S.toFolder && window.showDirectoryPicker) {
      try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); }
      catch (e) { toast('Папка не выбрана: файлы будут в списке «Готовые видео».'); }
    }
    setBusy(true); showProgress(true); setProgress('Старт', 0, 'Подготовка…'); lockOn();
    var done = 0, lastErr = null;
    try {
      for (var i = 0; i < groups.length; i++) {
        if (skip.indexOf(i) >= 0) { done++; continue; }
        var grp = groups[i], it = grp[0], qi = Q.indexOf(it);
        if (qi !== cur) { await select(qi); }
        video.pause();
        var res, title = grp.length > 1 ? 'Склейка из ' + grp.length + ' видео' : groups.length > 1 ? 'Видео ' + (i + 1) + ' из ' + groups.length : 'Сохраняю видео';
        var tStart = performance.now();
        try { res = await exportGroup(grp, title); }
        catch (err) {
          if (err && err.aborted) throw err;
          lastErr = err; logError(err, 'экспорт');
          toast('«' + it.name + '»: ' + ((err && err.message) || err), true);
          continue;
        }
        if (S.target && res.fmt !== 'gif' && res.blob.size > S.target * 1048576) (res.warnings = res.warnings || []).push('Файл получился ' + fmtBytes(res.blob.size) + ', больше лимита ' + S.target + ' МБ. Уменьшите размер кадра или выберите больший лимит.');
        if (AV.perfAdd) AV.perfAdd({ fmt: res.fmt, w: res.o.w, h: res.o.h, dur: groupDur(grp), ms: performance.now() - tStart, eng: res.engine });
        var name = fileName(it, res.o, 0, res.ext);   // счётчик растёт после каждого сохранения, поэтому сдвиг по номеру группы давал дыры: 001, 003, 005
        if (grp.length > 1) name = name.replace(/(\.[^.]+)$/, '_склейка$1');
        var opfs = res.opfsName || null;
        if (!opfs) { var pb = await AV.persistBlob(res.blob, res.ext); if (pb) { res.blob = pb.blob; opfs = pb.name; } }   // готовое видео переживёт перезапуск и не держит память
        var saved = false;
        if (dir) {
          try {
            var fh = await dir.getFileHandle(name, { create: true }), w = await fh.createWritable();
            await w.write(res.blob); await w.close(); saved = true;
          } catch (e2) { logError(e2, 'папка'); toast('В папку записать не удалось, файл в списке ниже.', true); }
        }
        ls.set(COUNT_KEY, String((+ls.get(COUNT_KEY) || 0) + 1));
        if (AV.afterSave) AV.afterSave();
        await AV.session.done(i, { name: name, opfs: opfs, ext: res.ext, fmt: res.fmt, type: res.blob.type, w: res.o.w, h: res.o.h, warnings: res.warnings, streamed: !!res.streamed });
        addResult({ engine: res.engine, name: name, blob: res.blob, url: URL.createObjectURL(res.blob), o: res.o, warnings: res.warnings, ext: res.ext, fmt: res.fmt, saved: saved, streamed: res.streamed });
        done++;
      }
      if (done) toast(done > 1 ? 'Готово: ' + done + ' видео' : 'Готово');
      else if (!lastErr) toast('Ничего не сохранено.');
    } catch (err2) {
      if (err2 && err2.aborted) toast('Сохранение отменено.');
      else { logError(err2, 'экспорт'); toast('Не получилось: ' + ((err2 && err2.message) || err2), true); }
    } finally {
      AV.session.clear();                 // дошли до конца или отменили: журнал не нужен. После сбоя он остаётся.
      releaseExportVideos();
      lockOff(); showProgress(false); setBusy(false);
      if (startCur >= 0 && startCur < Q.length && startCur !== cur) await select(startCur); else { video.currentTime = item() ? item().start : 0; draw(); }
      document.dispatchEvent(new CustomEvent('avsaved'));
    }
  }
  $('#targetMb').addEventListener('input', function () {
    var v = parseFloat(this.value.replace(',', '.'));
    if (busy) return;
    if (this.value === '') { set('target', 0); return; }
    if (v >= 1 && v <= 5000) set('target', Math.round(v * 10) / 10);
  });
  $('#saveBtn').addEventListener('click', function () { runQueue(false); });
  $('#saveAllBtn').addEventListener('click', function () { runQueue(true); });

  /* ---------- предпросмотр результата ---------- */
  var clipUrl = '', clipOpener = null;
  function clipClose() {
    var v = $('#clipVideo'); v.pause(); v.removeAttribute('src'); v.load();
    if (clipUrl) { URL.revokeObjectURL(clipUrl); clipUrl = ''; }
    $('#clipDlg').hidden = true;
    if (clipOpener && clipOpener.focus) clipOpener.focus();
  }
  $('#clipClose').addEventListener('click', clipClose);
  $('#clipDlg').addEventListener('click', function (e) { if (e.target === $('#clipDlg')) clipClose(); });
  $('#clipDlg').addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.stopPropagation(); clipClose(); }
    else if (e.key === 'Tab') {
      var f = [$('#clipVideo'), $('#clipClose')], i = f.indexOf(document.activeElement);
      e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  async function runClip() {
    var it = item(); if (busy || !it) return;
    var t = video.currentTime; if (t < it.start || t >= it.end - 0.25) t = it.start;
    var end = Math.min(it.end, t + 3 * rateAt(it, t));
    clipOpener = document.activeElement;
    video.pause(); abort = new AbortController();
    setBusy(true); showProgress(true); setProgress('Предпросмотр', 0, 'Подготовка…'); lockOn();
    try {
      var res = await exportGroup([it], 'Предпросмотр', { start: t, end: end });
      var v = $('#clipVideo'); clipUrl = URL.createObjectURL(res.blob); v.src = clipUrl;
      $('#clipNote').textContent = 'Показано ' + fmtTime(end - t) + ' источника с места ' + fmtTime(t) + ': без звука и в уменьшенном размере. Итоговый файл будет в выбранном формате и размере.' +
        (res.warnings && res.warnings.length ? ' ' + res.warnings.join(' ') : '');
      $('#clipDlg').hidden = false; $('#clipClose').focus(); v.play().catch(function () { /* ждём нажатия */ });
    } catch (err) {
      if (err && err.aborted) toast('Предпросмотр отменён.');
      else { logError(err, 'предпросмотр'); toast('Не получилось: ' + ((err && err.message) || err), true); }
    } finally {
      releaseExportVideos(); lockOff(); showProgress(false); setBusy(false);
      video.currentTime = Math.max(it.start, t); draw();
    }
  }
  $('#clipBtn').addEventListener('click', runClip);

  /* ---------- результаты ---------- */
  function zipBtn() { var b = $('#zipAll'); b.hidden = results.length < 2; }
  function addResult(r) {
    results.unshift(r); zipBtn();
    var list = $('#resultList'); list.replaceChildren();
    results.forEach(function (x, i) {
      var card = el('article', 'res-card' + (i === 0 ? ' fresh' : '')), isGif = x.ext === 'gif', isAud = x.ext === 'mp3';
      var th = el('div', 'res-thumb'); th.style.aspectRatio = x.o.w + ' / ' + x.o.h;
      var media;
      if (isAud) { th.style.aspectRatio = ''; media = el('audio'); media.controls = true; media.preload = 'metadata'; media.src = x.url; media.setAttribute('aria-label', 'Прослушать: ' + x.name); media.style.width = '100%'; }
      else if (isGif) { media = el('img'); media.alt = 'Готовая GIF-анимация'; media.src = x.url; }
      else { media = el('video'); media.muted = true; media.playsInline = true; media.preload = 'metadata'; media.src = x.url + '#t=0.1'; media.setAttribute('aria-label', 'Предпросмотр: ' + x.name); }
      th.appendChild(media);
      if (!isGif && !isAud) {
        var pl = el('button', 'res-play'); pl.type = 'button'; pl.setAttribute('aria-label', 'Смотреть: ' + x.name);
        pl.appendChild(svgIcon('play'));
        pl.addEventListener('click', function () {
          if (media.controls) return;
          $$('.res-thumb video').forEach(function (v) { if (v !== media) { v.pause(); v.controls = false; v.closest('.res-thumb').classList.remove('on'); } });
          media.muted = false; media.controls = true; th.classList.add('on'); media.play().catch(function () { /* ждём нажатия */ });
        });
        th.appendChild(pl);
      }
      var info = el('div', 'res-info');
      var chips = el('div', 'res-chips');
      [(x.ext || 'mp4').toUpperCase(), isAud ? 'только звук' : x.o.w + '×' + x.o.h, fmtBytes(x.blob.size)].forEach(function (t) { chips.appendChild(el('span', 'res-chip', t)); });
      info.append(el('b', '', x.name), chips);
      if (i === 0) info.prepend(el('span', 'res-badge', 'Готово'));
      var extra = (x.saved ? 'Сохранено в папку' : '') + (x.streamed ? (x.saved ? ' · ' : '') + 'Записано на диск' : '');
      if (extra) info.appendChild(el('small', '', extra));
      var chk = el('small', 'res-check', 'Проверяю файл…'); info.appendChild(chk);
      if (x.ext === 'mp4' || x.ext === 'webm') {
        AV.readMeta(new File([x.blob], x.name, { type: x.blob.type }), { vw: x.o.w, vh: x.o.h, dur: 0 }).then(function (m) {
          var bits = [], bad = false;
          if (x.ext === 'mp4') { bad = !m.v || m.v.w !== x.o.w || m.v.h !== x.o.h; if (m.v && m.v.w) bits.push(m.v.w + '×' + m.v.h); }
          if (m.v && m.v.codec) bits.push(m.v.codec); if (m.a && m.a.codec) bits.push(m.a.codec); if (x.ext === 'mp4' && m.dur) bits.push(fmtTime(m.dur));
          chk.textContent = bad ? 'Размер в файле не совпал с ожидаемым: ' + bits.join(' · ') : 'Проверено: ' + (bits.join(' · ') || 'файл читается');
          chk.classList.toggle('bad', bad);
        }).catch(function () { chk.textContent = ''; });
      } else chk.remove();
      var acts = el('div', 'res-acts');
      var dl = el('a', 'btn btn-main', 'Скачать'); dl.href = x.url; dl.download = x.name; dl.prepend(svgIcon('save'));
      acts.append(dl);
      var f = new File([x.blob], x.name, { type: x.blob.type || 'video/mp4' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        var sh = el('button', 'btn btn-tonal', 'Поделиться'); sh.type = 'button';
        sh.addEventListener('click', function () { navigator.share({ files: [f] }).catch(function () { /* отменено */ }); });
        acts.append(sh);
      }
      card.append(th, info, acts); list.appendChild(card);
    });
    var warns = []; results.slice(0, 1).forEach(function (x) { (x.warnings || []).forEach(function (w) { warns.push(w); }); });
    if (r.ext === 'webm' && r.fmt !== 'webm') warns.push('Браузер записал WebM: на некоторых устройствах такой файл открывается не везде.');
    var n = $('#resultNote'); n.hidden = !warns.length; n.textContent = warns.join(' ');
    $('#resultCard').hidden = false;
    $('#resultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#zipAll').addEventListener('click', async function () {
    var b = this; if (b.disabled || results.length < 2) return;
    var old = b.textContent; b.disabled = true;
    try {
      var z = await AV.makeZip(results.slice().reverse().map(function (r) { return { name: r.name, blob: r.blob }; }), function (f) { b.textContent = 'Архив ' + Math.round(f * 100) + '%'; });
      var url = URL.createObjectURL(z), d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); };
      download(url, 'aspect-video_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.zip');
      setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
      toast('Архив готов: ' + results.length + ' видео');
    } catch (e) { logError(e, 'архив'); toast((e && e.message) || 'Не удалось собрать архив', true); }
    b.disabled = false; b.textContent = old;
  });
  $('#clearResults').addEventListener('click', function () {
    $$('#resultList video').forEach(function (v) { v.pause(); v.removeAttribute('src'); v.load(); });
    results.forEach(function (r) { URL.revokeObjectURL(r.url); });
    results.length = 0; $('#resultList').replaceChildren(); zipBtn();
    $('#resultCard').hidden = true;
    AV.cleanOpfs();                        // файлы на диске нужны, пока результаты в списке
    toast('Список очищен, место освобождено');
  });

  /* ---------- кадр как картинка ---------- */
  function snap(type) {
    var it = item(); if (!it || busy) return;
    var o = outSize(it), c = document.createElement('canvas'); c.width = o.w; c.height = o.h;
    var t = video.currentTime;
    AV.renderAt(c.getContext('2d', { alpha: false }), o.w, o.h, video, Object.assign(rparams(it), { outDur: durOf(it), fadeIn: 0, fadeOut: 0 }), t, Math.max(0, (t - it.start) / S.speed));
    var mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' }[type];
    c.toBlob(function (b) {
      if (!b || b.type !== mime) { toast(b && type === 'avif' ? 'Этот браузер не умеет сохранять в AVIF. Выберите WebP или JPG.' : b ? 'Этот браузер не умеет сохранять в ' + type.toUpperCase() + '.' : 'Не получилось сохранить кадр.', true); return; }
      var url = URL.createObjectURL(b);
      download(url, baseName(it.file) + '_кадр_' + fmtTime(t).replace(':', '-').replace('.', '_') + '.' + type);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }, mime, type === 'png' ? undefined : 0.9);
  }
  $('#snapPng').addEventListener('click', function () { snap('png'); });
  $('#snapJpg').addEventListener('click', function () { snap('jpg'); });
  $('#snapWebp').addEventListener('click', function () { snap('webp'); });
  $('#snapAvif').addEventListener('click', function () { snap('avif'); });

  /* ---------- продолжение после сбоя ---------- */
  var resumeRec = null;
  async function initResume() {
    var m = await AV.session.load();
    if (!m) return;
    resumeRec = m;
    $('#resumeText').textContent = 'Прошлое сохранение не завершилось: готово ' + m.done.filter(function (d) { return d.opfs; }).length + ' из ' + m.groups.length + '. Готовое останется, остальное сделаем заново.';
    if (!Q.length) $('#resumeBar').hidden = false;
  }
  function pickFiles() {
    return new Promise(function (resolve) {
      var inp = $('#resumeFile'); inp.value = '';
      inp.onchange = function () { resolve(Array.prototype.slice.call(inp.files)); };
      inp.oncancel = function () { resolve([]); };
      inp.click();
    });
  }
  $('#resumeGo').addEventListener('click', async function () {
    var m = resumeRec; if (!m || busy) return;
    if (Q.length) { toast('Сначала уберите видео из списка.', true); return; }
    var files = await AV.session.files(m), need = [];
    files.forEach(function (f, i) { if (!f) need.push(i); });
    if (need.length) {
      toast('Копий видео нет. Выберите те же файлы: ' + need.map(function (i) { return m.items[i].name; }).join(', '));
      var picked = await pickFiles();
      need.forEach(function (i) {
        var f = picked.filter(function (p) { return p.name === m.items[i].name && p.size === m.items[i].size; })[0];
        if (f) files[i] = f;
      });
      if (files.some(function (f) { return !f; })) { toast('Не нашлось нужных файлов. Выберите те же видео.', true); return; }
    }
    await addFiles(files);
    if (Q.length !== m.items.length) { toast('Не все видео открылись, продолжить нельзя.', true); return; }
    m.items.forEach(function (sv, i) {
      var it = Q[i];
      it.start = Math.max(0, Math.min(sv.start, it.dur)); it.end = Math.max(it.start + 0.1, Math.min(sv.end, it.dur));
      it.cuts = sv.cuts || null; it.caps = sv.caps || []; it.tap = sv.tap || null;
      it.rot = [0, 90, 180, 270].indexOf(sv.rot) >= 0 ? sv.rot : it.rot; it.fh = sv.fh === true; it.fv = sv.fv === true;
    });
    var okDone = [];
    for (var k = 0; k < m.done.length; k++) {
      var d = m.done[k], blob = d.opfs ? await AV.readOpfs(d.opfs, d.type) : null;
      if (!blob) continue;                              // файла нет: эта группа пойдёт заново
      okDone.push(d);
      addResult({ name: d.name, blob: blob, url: URL.createObjectURL(blob), o: { w: d.w, h: d.h }, warnings: d.warnings || [], ext: d.ext, fmt: d.fmt, saved: false, streamed: !!d.streamed, engine: 'restored' });
    }
    m.done = okDone;
    $('#resumeBar').hidden = true; resumeRec = null;
    syncTrim(Q[0]); updateInfo(); updateEstimate(); renderCaps();
    await runQueue(true, { rec: m, items: Q.slice(), groups: m.groups.map(function (g) { return g.map(function (ix) { return Q[ix]; }); }) });
  });
  $('#resumeDrop').addEventListener('click', async function () {
    await AV.session.clear(); AV.cleanOpfs(); resumeRec = null; $('#resumeBar').hidden = true; toast('Журнал удалён.');
  });

  /* ---------- последний проект ---------- */
  var projArmed = false, projLast = '', projRec = null;
  function projSnap() {
    return { v: 1, ts: Date.now(), items: Q.map(function (it) {
      return { name: it.name, size: it.file.size, start: it.start, end: it.end, cuts: it.cuts, caps: it.caps, tap: it.tap, rot: it.rot, fh: it.fh, fv: it.fv, spd: it.spd || [], marks: it.marks || [], frz: it.frz || [], vol: it.vol || [], rev: !!it.rev };
    }) };
  }
  setInterval(function () {                               // раз в пару секунд сверяем и пишем только если что-то поменялось
    if (!projArmed) { if (Q.length) projArmed = true; else return; }
    if (!Q.length) { if (projLast) { projLast = ''; AV.project.clear(); } return; }
    var snap = projSnap(), key = JSON.stringify(snap.items);
    if (key !== projLast) { projLast = key; AV.project.save(snap); }
  }, 2500);
  async function initProject() {
    var m = await AV.project.load();
    if (!m || Q.length || resumeRec) return;
    projRec = m;
    $('#projText').textContent = 'Последний проект, файлов: ' + m.items.length + ' (' + m.items.slice(0, 3).map(function (x) { return x.name; }).join(', ') + (m.items.length > 3 ? '…' : '') +
      '). Выберите те же файлы, и обрезка, подписи и повороты вернутся. Сами видео сайт не хранит.';
    $('#projBar').hidden = false;
  }
  $('#projGo').addEventListener('click', function () { $('#projFile').value = ''; $('#projFile').click(); });
  $('#projFile').addEventListener('change', async function () {
    var m = projRec, picked = Array.prototype.slice.call($('#projFile').files); if (!m || !picked.length || busy) return;
    var ordered = [], metas = [];
    m.items.forEach(function (sv) {
      var f = picked.filter(function (p) { return p.name === sv.name && p.size === sv.size && ordered.indexOf(p) < 0; })[0];
      if (f) { ordered.push(f); metas.push(sv); }
    });
    if (!ordered.length) { toast('Среди выбранных нет файлов проекта. Нужны те же видео.', true); return; }
    $('#projBar').hidden = true; projRec = null;
    await addFiles(ordered);
    ordered.forEach(function (f, i) {
      var it = Q.filter(function (q) { return q.file === f; })[0], sv = metas[i]; if (!it) return;
      it.start = Math.max(0, Math.min(sv.start, it.dur - 0.2)); it.end = Math.max(it.start + 0.2, Math.min(sv.end == null ? it.dur : sv.end, it.dur));
      it.cuts = sv.cuts ? sv.cuts.filter(function (c) { return c[0] < it.dur; }) : null; if (it.cuts && !it.cuts.length) it.cuts = null;
      it.caps = sv.caps.filter(function (c) { return c.start < it.dur; }); it.tap = sv.tap;
      it.marks = (sv.marks || []).filter(function (k) { return k.start < it.dur; });
      it.rev = sv.rev === true;
      it.frz = (sv.frz || []).filter(function (f) { return f.t < it.dur; }); it.vol = (sv.vol || []).filter(function (v) { return v.start < it.dur; });
      it.spd = (sv.spd || []).filter(function (r) { return r.start < it.dur; }); it.rot = sv.rot; it.fh = sv.fh; it.fv = sv.fv; it.track = null; it.noFace = false; it.stab = null;
    });
    if (m.settings) Object.keys(m.settings).forEach(function (k) { set(k, m.settings[k]); });
    var c = item(); if (c) { syncTrim(c); video.currentTime = c.start; syncUI(); updateInfo(); updateEstimate(); renderCaps(); renderSpd(); renderMarks(); renderFrz(); renderVol(); renderRev(); draw(); }
    toast(ordered.length < m.items.length ? 'Открыто видео: ' + ordered.length + ' из ' + m.items.length + '. Остальных среди выбранных не нашлось.' : 'Проект открыт.');
  });
  $('#projDrop').addEventListener('click', async function () { await AV.project.clear(); projRec = null; $('#projBar').hidden = true; toast('Проект забыт.'); });
  window.AVProjectReset = function () { return AV.project.clear(); };

  /* ---------- проект в файл ---------- */
  $('#projSave').addEventListener('click', function () {
    if (!Q.length) { toast('Сначала добавьте видео.', true); return; }
    var settings = {}; Object.keys(DEF).forEach(function (k) { if (k !== 'mGps') settings[k] = S[k]; });
    var text = AV.project.toFile(projSnap().items, settings), blob = new Blob([text], { type: 'application/json' }), url = URL.createObjectURL(blob);
    var d = new Date(), pad = function (n) { return String(n).padStart(2, '0'); };
    download(url, 'aspect-project_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.avproj');
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000); toast('Проект сохранён.');
  });
  $('#projLoad').addEventListener('click', function () { $('#projLoadFile').value = ''; $('#projLoadFile').click(); });
  $('#projLoadFile').addEventListener('change', async function () {
    var f = this.files && this.files[0]; if (!f || busy) return;
    if (f.size > 5 * 1048576) { toast('Файл слишком большой для проекта.', true); return; }
    var m = AV.project.parseFile(await f.text());
    if (!m) { toast('Это не файл проекта Aspect Studio Video.', true); return; }
    projRec = m;
    $('#projText').textContent = 'Проект из файла, видео: ' + m.items.length + ' (' + m.items.slice(0, 3).map(function (x) { return x.name; }).join(', ') + (m.items.length > 3 ? '…' : '') + '). Выберите те же видео, и всё вернётся: обрезка, подписи, скорость кусками и настройки.';
    $('#projBar').hidden = false; $('#projBar').scrollIntoView({ block: 'center' });
  });

  /* ---------- длинное видео: разбить на части ---------- */
  $('#partGo').addEventListener('click', function () {
    var it = item(), min = Math.round(+$('#partMin').value), note = $('#partNote'); if (!it || busy) return;
    if (it.rev) { note.textContent = 'Сначала выключите реверс: части шли бы в прямом порядке.'; return; }
    if (!(min >= 1 && min <= 240)) { note.textContent = 'Укажите длину части от 1 до 240 минут.'; return; }
    var limit = min * 60, ps = piecesOf(it), parts = [], cur0 = null, acc = 0, i;
    for (i = 0; i < ps.length; i++) {                     // идём по кускам и режем там, где набралась нужная длина результата
      var p = ps[i], a = p.start;
      if (cur0 === null) cur0 = a;
      while (true) {
        var room = (limit - acc) * p.speed, len = p.end - a;
        if (len <= room + 1e-6) { acc += len / p.speed; break; }
        var cut = a + room; parts.push([cur0, cut]); cur0 = cut; a = cut; acc = 0;
        if (p.end - a < 0.05) { cur0 = null; break; }
      }
    }
    if (cur0 !== null && acc > 0.05) parts.push([cur0, ps[ps.length - 1].end]);
    if (parts.length < 2) { note.textContent = 'Результат короче ' + min + ' мин: делить нечего.'; return; }
    if (parts.length > 40) { note.textContent = 'Получилось бы ' + parts.length + ' частей. Выберите длину побольше.'; return; }
    var m = /^(.*?)(\.[^.]*)?$/.exec(it.name), at = cur + 1;
    parts.forEach(function (pr, k) {
      var cuts = it.cuts ? it.cuts.map(function (c) { return [Math.max(c[0], pr[0]), Math.min(c[1], pr[1])]; }).filter(function (c) { return c[1] - c[0] > 0.05; }) : null;
      var c2 = Object.assign({}, it, { id: ++uid, url: URL.createObjectURL(it.file), name: m[1] + '_часть' + (k + 1) + (m[2] || ''), start: pr[0], end: pr[1], cuts: cuts && cuts.length > 1 ? cuts : null,
        scenes: null, caps: it.caps ? it.caps.slice() : [] }, editsFor(it, pr[0], pr[1]));
      if (cuts && cuts.length === 1) { c2.start = cuts[0][0]; c2.end = cuts[0][1]; }
      Q.splice(at++, 0, c2);
    });
    renderQueue(); updateEstimate(); note.textContent = 'В очередь добавлено частей: ' + parts.length + '. Исходное видео осталось: удалите его, если оно не нужно.';
    toast('Добавлено частей: ' + parts.length);
  });

  /* ---------- старт ---------- */
  $('#folderCard').hidden = !window.showDirectoryPicker;
  if (!window.showDirectoryPicker && S.toFolder) set('toFolder', false, true);
  setTab(['frame', 'video', 'wm', 'export', 'info', 'components', 'about'].indexOf(ls.get(TAB_KEY)) >= 0 ? ls.get(TAB_KEY) : 'frame');
  syncUI();
  initResume().then(function () { return AV.cleanOpfs(); }, function () { return AV.cleanOpfs(); }).then(initProject, initProject);
  window.AVApp = {
    pip: function () { return pipLive(); }, Q: function () { return Q; }, select: select, addFiles: addFiles, runQueue: runQueue, results: function () { return results; },
    runFaces: function () { return runFaces(item()); }, runStab: function () { return runStab(item()); }, formatSupport: function () { return FS; }, outSize: function () { return outSize(item()); }, setTab: setTab, hasJournal: function () { return !!resumeRec; }
  };
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () { /* офлайн не включится */ });
})();
