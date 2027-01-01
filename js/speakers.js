// SPDX-License-Identifier: GPL-3.0-or-later
/* Музыка и речь (YAMNet через MediaPipe, компонент «Музыка и речь») и определение говорящих (sherpa-onnx: pyannote + CAM++,
   компонент «Говорящие»). Всё работает на устройстве, звук никуда не уходит. */
(function () {
  'use strict';
  var MUSIC_COMP = '«Музыка и речь»', SPK_COMP = '«Говорящие»', MAX_MUSIC = 40 * 60, MAX_SPK = 15 * 60, SR = 16000;
  var MUSIC_NAMES = { 'Music': 1, 'Musical instrument': 1 };

  async function getBuf(path, what, comp) {
    var r, msg = 'Нет компонента ' + comp + ' (' + what + '). Скачайте его на вкладке «Компоненты».';
    try { r = await fetch(path, { cache: 'no-store' }); } catch (e) { throw new Error(msg); }
    if (!r.ok) throw new Error(msg);
    return r.arrayBuffer();
  }
  function abs(p) { return new URL(p, document.baseURI).href; }
  /* склеивает куски, между которыми меньше gap секунд */
  AV.mergeIv = function (iv, gap) {
    var a = iv.map(function (x) { return [x[0], x[1]]; }).sort(function (p, q) { return p[0] - q[0]; }), out = [];
    a.forEach(function (x) { var l = out[out.length - 1]; if (l && x[0] - l[1] <= gap) l[1] = Math.max(l[1], x[1]); else out.push(x); });
    return out;
  };

  /* ---------- музыка и речь ---------- */
  /* {music: [[с, по], …], speech: [[с, по], …], sec: {music, speech, other}} в секундах ролика. Бросает ошибку, если компонента нет. */
  AV.soundKinds = async function (file, dur, start, end, opt) {
    opt = opt || {};
    var signal = opt.signal;
    if (end - start > MAX_MUSIC) throw new Error('Ролик длиннее 40 минут: музыку не ищу.');
    var wasmJs = await fetch('vendor/mediapipe/wasm/audio_wasm_internal.js', { cache: 'no-store' }).then(function (r) { return r.ok; }, function () { return false; });
    if (!wasmJs) throw new Error('Нет компонента ' + MUSIC_COMP + ' (движок). Скачайте его на вкладке «Компоненты».');
    var model = new Uint8Array(await getBuf('vendor/mediapipe/yamnet.tflite', 'модель', MUSIC_COMP));
    var audio = await AV.mono16(file, dur, start, end, signal);
    var mod, clf;
    try {
      mod = await import(abs('vendor/mediapipe/audio_bundle.mjs'));
      var fs_ = await mod.FilesetResolver.forAudioTasks(abs('vendor/mediapipe/wasm'));
      clf = await mod.AudioClassifier.createFromOptions(fs_, { baseOptions: { modelAssetBuffer: model }, maxResults: 8 });
    } catch (e) { throw new Error('Не запустился определитель звуков' + (e && e.message ? ' (' + e.message + ')' : '') + '. Проверьте компонент ' + MUSIC_COMP + '.'); }
    var music = [], speech = [], mus = 0, spe = 0, oth = 0, STEP = 0.975, CH = 60 * SR, idx = 0;
    try {
      for (var off = 0; off < audio.length; off += CH) {
        if (signal && signal.aborted) throw new Error('abort');
        var res = clf.classify(audio.subarray(off, Math.min(audio.length, off + CH)), SR);
        for (var i = 0; i < res.length; i++, idx++) {
          var cats = (res[i].classifications[0] && res[i].classifications[0].categories) || [], m = 0, sp = 0;
          cats.forEach(function (c) { if (MUSIC_NAMES[c.categoryName]) m = Math.max(m, c.score); else if (c.categoryName === 'Speech') sp = Math.max(sp, c.score); });
          var s0 = start + idx * STEP, e0 = Math.min(end, s0 + STEP);
          if (m >= 0.5) { music.push([s0, e0]); mus += e0 - s0; }
          else if (sp >= 0.5) { speech.push([s0, e0]); spe += e0 - s0; }
          else oth += e0 - s0;
        }
        if (opt.onProgress) opt.onProgress(Math.min(1, (off + CH) / audio.length));
        await new Promise(function (r) { setTimeout(r, 0); });
      }
    } finally { try { clf.close(); } catch (e) { /* ничего */ } }
    return { music: AV.mergeIv(music, 1.1), speech: AV.mergeIv(speech, 1.1), sec: { music: mus, speech: spe, other: oth } };
  };

  /* ---------- говорящие ---------- */
  var sw = null, swSeq = 0, swWaits = new Map();
  AV.stopSpeakers = function () { if (sw) { sw.terminate(); sw = null; } swWaits.forEach(function (k) { k.rej(new Error('abort')); }); swWaits.clear(); };
  /* [{start, end, spk}] в секундах ролика; spk — номер по порядку первого появления (0, 1, …). num — сколько говорящих (0 — определить самому). */
  AV.detectSpeakers = async function (file, dur, start, end, opt) {
    opt = opt || {};
    var signal = opt.signal;
    if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
    if (end - start > MAX_SPK) throw new Error('Ролик длиннее 15 минут: говорящих не определяю, обрежьте фрагмент.');
    var wasm = await getBuf('vendor/sherpa/sherpa-glue.wasm', 'движок', SPK_COMP);
    var seg = await getBuf('vendor/sherpa/seg.int8.onnx', 'модель пауз между голосами', SPK_COMP);
    var emb = await getBuf('vendor/sherpa/campplus.onnx', 'модель голоса', SPK_COMP);
    var audio = await AV.mono16(file, dur, start, end, signal);
    if (signal && signal.aborted) throw new Error('abort');
    AV.stopSpeakers();
    var w = new Worker('js/speakers-worker.js'); sw = w;
    w.onmessage = function (e) { var k = swWaits.get(e.data.id); if (!k) return; swWaits.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error)); };
    w.onerror = function (e) { e.preventDefault(); swWaits.forEach(function (k) { k.rej(new Error('Не запустилось определение говорящих' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); swWaits.clear(); };
    var onAbort = function () { AV.stopSpeakers(); };
    if (signal) signal.addEventListener('abort', onAbort);
    try {
      var r = await new Promise(function (res, rej) {
        var id = ++swSeq; swWaits.set(id, { res: res, rej: rej });
        w.postMessage({ id: id, wasm: wasm, seg: seg, emb: emb, audio: audio, num: opt.num > 0 ? opt.num : -1 }, [wasm, seg, emb, audio.buffer]);
      });
      var order = {}, n = 0, out = [];
      r.segs.sort(function (a, b) { return a.start - b.start; }).forEach(function (s) {
        if (!(s.speaker in order)) order[s.speaker] = n++;
        out.push({ start: start + s.start, end: start + s.end, spk: order[s.speaker] });
      });
      return { segs: out, count: n, ms: r.ms };
    } finally { if (signal) signal.removeEventListener('abort', onAbort); AV.stopSpeakers(); }
  };
  /* каждой подписи — говорящий, который дольше всех звучит на её отрезке; без пересечений берём ближайшего по времени */
  AV.assignSpeakers = function (caps, segs) {
    var n = 0;
    caps.forEach(function (c) {
      var best = -1, bo = 0, near = -1, nd = 1e9;
      segs.forEach(function (s) {
        var o = Math.min(c.end, s.end) - Math.max(c.start, s.start);
        if (o > bo) { bo = o; best = s.spk; }
        var d = Math.max(0, Math.max(c.start - s.end, s.start - c.end));
        if (d < nd) { nd = d; near = s.spk; }
      });
      var v = best >= 0 ? best : near;
      if (v >= 0) { c.spk = v; n++; } else delete c.spk;
    });
    return n;
  };
  AV.SPK_COLORS = ['#ffd54a', '#4fc3f7', '#81c784', '#ff8a80', '#ce93d8', '#ffb74d'];
})();
