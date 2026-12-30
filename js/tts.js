// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — озвучка текста голосом Piper на устройстве (компонент «Озвучка»).
   Текст → фонемы (piper-phonemize, espeak-ng) → звук (нейросеть ONNX, onnxruntime-web). Файлы лежат в vendor/piper. */
(function () {
  var AV = window.AV = window.AV || {};
  /* голоса: file — имя файла без расширения в vendor/piper; key — для списка в интерфейсе */
  AV.TTS_VOICES = [{ file: 'en_US-lessac-medium', name: 'English — Lessac', comp: 'Озвучка: английский (Lessac)' }];
  var pw = null, ow = null, waits = new Map(), seq = 0, ready = null, loaded = {}, cfgs = {};
  function call(w, msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++seq; waits.set(id, { res: res, rej: rej });
      w.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  }
  AV.stopTts = function () {
    if (pw) { pw.terminate(); pw = null; } if (ow) { ow.terminate(); ow = null; }
    ready = null; loaded = {}; waits.forEach(function (k) { k.rej(new Error('abort')); }); waits.clear();
  };
  async function getBuf(path, what, comp) {
    var r, msg = 'Нет компонента «' + comp + '» (' + what + '). Скачайте его на вкладке «Компоненты».';
    try { r = await fetch(path, { cache: 'no-store' }); } catch (e) { throw new Error(msg); }
    if (!r.ok) throw new Error(msg);
    return r.arrayBuffer();
  }
  function wire(w) {
    w.onmessage = function (e) { var k = waits.get(e.data.id); if (!k) return; waits.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error)); };
    w.onerror = function (e) { e.preventDefault(); waits.forEach(function (k) { k.rej(new Error('Не запустилась озвучка' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); waits.clear(); };
  }
  function start(comp) {
    if (ready) return ready;
    ready = (async function () {
      if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
      var pwasm = await getBuf('vendor/piper/piper_phonemize.wasm', 'движок фонем', comp);
      var pdata = await getBuf('vendor/piper/piper_phonemize.data', 'данные espeak-ng', comp);
      var owasm = await getBuf('vendor/piper/ort-wasm-simd-threaded.wasm', 'движок нейросети', comp);
      pw = new Worker('js/piper-phonemize-worker.js'); wire(pw);
      ow = new Worker('js/piper-worker.js', { type: 'module' }); wire(ow);
      await Promise.all([call(pw, { type: 'init', wasm: pwasm, data: pdata }, [pwasm, pdata]), call(ow, { type: 'init', wasm: owasm }, [owasm])]);
    })();
    ready.catch(function () { AV.stopTts(); });
    return ready;
  }
  async function loadVoice(v) {
    if (loaded[v.file]) return cfgs[v.file];
    var r;
    try { r = await fetch('vendor/piper/' + v.file + '.onnx.json', { cache: 'no-store' }); } catch (e) { r = null; }
    if (!r || !r.ok) throw new Error('Нет компонента «' + v.comp + '» (настройки голоса). Скачайте его на вкладке «Компоненты».');
    cfgs[v.file] = await r.json();
    var model = await getBuf('vendor/piper/' + v.file + '.onnx', 'голос', v.comp);
    await call(ow, { type: 'voice', key: v.file, model: model }, [model]);
    loaded[v.file] = true;
    return cfgs[v.file];
  }
  /* фонемы → номера символов по таблице голоса: ^, пустышка, (фонема, пустышка) …, $ */
  function toIds(cfg, phonemes) {
    var m = cfg.phoneme_id_map, ids = [m['^'][0], m['_'][0]];
    phonemes.forEach(function (p) { if (m[p]) { ids.push(m[p][0]); ids.push(m['_'][0]); } });
    ids.push(m['$'][0]);
    return ids;
  }
  /* текст на предложения не длиннее ~220 знаков */
  function sentences(text) {
    var parts = String(text).replace(/\s+/g, ' ').trim().split(/(?<=[.!?…;])\s+/), out = [];
    parts.forEach(function (s) {
      while (s.length > 220) { var cut = s.lastIndexOf(',', 220); if (cut < 60) cut = s.lastIndexOf(' ', 220); if (cut < 40) cut = 220; out.push(s.slice(0, cut + 1).trim()); s = s.slice(cut + 1).trim(); }
      if (s) out.push(s);
    });
    return out.filter(function (s) { return /[\p{L}\p{N}]/u.test(s); });
  }
  AV.ttsVoiceByFile = function (f) { return AV.TTS_VOICES.filter(function (v) { return v.file === f; })[0] || null; };
  /* озвучивает список строк; возвращает [{pcm: Float32Array, rate}] — по одному куску на строку (пустая строка даёт null) */
  AV.speakMany = async function (texts, voiceFile, opt) {
    opt = opt || {};
    var v = AV.ttsVoiceByFile(voiceFile) || { file: voiceFile, comp: 'Озвучка' }, signal = opt.signal, prog = opt.onProgress || function () {}, speed = opt.speed || 1;
    if (signal) signal.addEventListener('abort', AV.stopTts);
    prog(0, 'Загружаю движок озвучки…');
    await start(v.comp);
    prog(0.03, 'Загружаю голос…');
    var cfg = await loadVoice(v), inf = cfg.inference || {}, rate = (cfg.audio && cfg.audio.sample_rate) || 22050;
    var total = texts.reduce(function (n, t) { return n + sentences(t).length; }, 0), done = 0, out = [];
    for (var i = 0; i < texts.length; i++) {
      var parts = [], len = 0, ss = sentences(texts[i]);
      for (var j = 0; j < ss.length; j++) {
        if (signal && signal.aborted) throw new Error('abort');
        var ph = await call(pw, { type: 'phonemize', text: ss[j], voice: (cfg.espeak && cfg.espeak.voice) || 'en-us' });
        var ids = toIds(cfg, ph.phonemes);
        if (ids.length > 3) {
          var r = await call(ow, { type: 'speak', key: v.file, ids: ids, scales: [inf.noise_scale == null ? 0.667 : inf.noise_scale, (inf.length_scale == null ? 1 : inf.length_scale) / speed, inf.noise_w == null ? 0.8 : inf.noise_w], sid: cfg.default_speaker_id || 0 });
          parts.push(r.pcm); len += r.pcm.length;
          var gap = new Float32Array(Math.round(rate * 0.18)); parts.push(gap); len += gap.length;
        }
        done++; prog(0.05 + 0.95 * done / Math.max(1, total), 'Озвучиваю: ' + done + ' из ' + total);
      }
      if (!len) { out.push(null); continue; }
      var pcm = new Float32Array(len), o = 0; parts.forEach(function (p) { pcm.set(p, o); o += p.length; });
      out.push({ pcm: pcm, rate: rate });
    }
    prog(1, 'Готово');
    return out;
  };
  AV.speak = async function (text, voiceFile, opt) { return (await AV.speakMany([text], voiceFile, opt))[0]; };
  /* Float32 моно → WAV (16 бит) */
  AV.pcmToWav = function (pcm, rate) {
    var n = pcm.length, dv = new DataView(new ArrayBuffer(44 + n * 2));
    function s(o, t) { for (var i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); }
    s(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); s(36, 'data'); dv.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) { var x = Math.max(-1, Math.min(1, pcm[i])); dv.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true); }
    return new Blob([dv.buffer], { type: 'audio/wav' });
  };
})();
