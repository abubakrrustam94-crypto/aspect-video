// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — автосубтитры (Whisper tiny или TinyASR, на устройстве).
   AV.transcribe(file, dur, start, end, opt) → [{ text, start, end }] во времени исходного ролика.
   Звук читается потоком, переводится в 16 кГц моно и режется на куски до 30 с по самым тихим местам (так слова не рвутся пополам). */
(function () {
  var AV = (window.AV = window.AV || {});
  var MAX_SEC = 20 * 60, TR = 16000, worker = null, ready = null, seq = 0, waits = new Map();

  function call(msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++seq; waits.set(id, { res: res, rej: rej });
      worker.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  }
  function startWorker() {
    if (ready) return ready;
    ready = (async function () {
      if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
      worker = new Worker('js/whisper-worker.js', { type: 'module' });
      worker.onmessage = function (e) { var w = waits.get(e.data.id); if (!w) return; waits.delete(e.data.id); e.data.ok ? w.res(e.data) : w.rej(new Error(e.data.error)); };
      worker.onerror = function (e) {
        e.preventDefault();
        var why = (e && e.message) ? ' (' + e.message + ')' : '';
        waits.forEach(function (w) { w.rej(new Error('Не запустилось распознавание речи' + why + '.')); }); waits.clear();
      };
      await call({ type: 'init' });
    })();
    ready.catch(function () { if (worker) worker.terminate(); worker = null; ready = null; waits.clear(); });
    return ready;
  }
  AV.stopWhisper = function () { if (worker) { worker.terminate(); worker = null; ready = null; waits.forEach(function (w) { w.rej(new Error('abort')); }); waits.clear(); } };

  /* звук отрезка → Float32Array 16 кГц моно (усреднение по окну вместо выбрасывания отсчётов) */
  async function readMono(au, start, end, signal) {
    var sr = au.sr, ratio = sr / TR, total = Math.max(1, Math.floor((end - start) * TR)), out = new Float32Array(total), acc = 0, cnt = 0, o = 0, rd = au.open(start), s0 = Math.floor(start * sr), s1 = Math.floor(end * sr), blk;
    try {
      while (o < total && (blk = await rd.next())) {
        if (signal && signal.aborted) throw new Error('abort');
        var n = blk.ch[0].length, from = Math.max(0, s0 - blk.pos), to = Math.min(n, s1 - blk.pos);
        for (var i = from; i < to; i++) {
          var v = 0; for (var c = 0; c < blk.ch.length; c++) v += blk.ch[c][i];
          acc += v / blk.ch.length; cnt++;
          var target = Math.floor((blk.pos + i + 1 - s0) / ratio);   // номер выходного отсчёта, который закрывается этим входным
          if (target > o) { if (o < total) out[o] = acc / cnt; o++; acc = 0; cnt = 0; }
        }
        if (blk.pos >= s1) break;
      }
    } finally { rd.close(); }
    return out.subarray(0, Math.min(total, Math.max(o, 1)));
  }
  /* границы кусков: около 28 с, но режем в самом тихом окне 100 мс за последние 4 с */
  function splitPoints(a) {
    var cuts = [0], MAXC = 28 * TR, win = TR / 10, pos = 0;
    while (a.length - pos > MAXC + 2 * TR) {
      var from = pos + MAXC - 4 * TR, best = 1e9, at = pos + MAXC;
      for (var p = from; p + win <= pos + MAXC; p += win) {
        var e = 0; for (var i = p; i < p + win; i++) e += a[i] * a[i];
        if (e < best) { best = e; at = p + win / 2; }
      }
      pos = Math.round(at); cuts.push(pos);
    }
    cuts.push(a.length);
    return cuts;
  }
  function rms(a, s, e) { var t = 0; for (var i = s; i < e; i++) t += a[i] * a[i]; return Math.sqrt(t / Math.max(1, e - s)); }
  /* длинную фразу делим на строки по 60 знаков, время — по длине текста */
  function pieces(text, s, e) {
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) return [];
    var words = text.split(' '), lines = [], cur = '';
    words.forEach(function (w) { if (cur && (cur + ' ' + w).length > 60) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; });
    if (cur) lines.push(cur);
    var tot = lines.reduce(function (n, l) { return n + l.length; }, 0), t = s, res = [];
    lines.forEach(function (l) { var d = (e - s) * l.length / tot; res.push({ text: l, start: t, end: t + d }); t += d; });
    return res;
  }


  /* ---------- TinyASR (Telegram) ---------- */
  var TINY_MODELS = { ru: 'en-ru-uk', en: 'en-ru-uk', uk: 'en-ru-uk', tg: 'tg' };
  var tw = null, twKey = '', twSeq = 0, twWaits = new Map(), twProg = null;
  AV.stopTiny = function () { if (tw) { tw.terminate(); tw = null; twKey = ''; twWaits.forEach(function (w) { w.rej(new Error('abort')); }); twWaits.clear(); } };
  function tcall(msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++twSeq; twWaits.set(id, { res: res, rej: rej });
      tw.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  }
  async function getBuf(path, what, comp) {
    var r, msg = 'Нет компонента ' + (comp || 'TinyASR') + ' (' + what + '). Скачайте его на вкладке «Компоненты».';
    try { r = await fetch(path, { cache: 'no-store' }); } catch (e) { throw new Error(msg); }
    if (!r.ok) throw new Error(msg);
    return r.arrayBuffer();
  }
  async function startTiny(model) {
    if (tw && twKey === model) return;
    AV.stopTiny();
    if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
    var relaxed = null;
    try { relaxed = await getBuf('vendor/tinyasr/tinyasr-relaxed.wasm', 'движок'); if (!WebAssembly.validate(relaxed)) relaxed = null; } catch (e) { relaxed = null; }
    var wasm = relaxed || await getBuf('vendor/tinyasr/tinyasr.wasm', 'движок');
    var vad = await getBuf('vendor/tinyasr/silero_vad.onnx.gz', 'детектор речи');
    var buf = await getBuf('vendor/tinyasr/' + model + '.tzf.gz', 'модель ' + model);
    var w = new Worker('js/tinyasr-worker.js'); tw = w; twKey = model;
    w.onmessage = function (e) {
      if (e.data.progress !== undefined) { if (twProg) twProg(e.data.progress); return; }
      var k = twWaits.get(e.data.id); if (!k) return; twWaits.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error));
    };
    w.onerror = function (e) { e.preventDefault(); twWaits.forEach(function (k) { k.rej(new Error('Не запустилось распознавание TinyASR' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); twWaits.clear(); };
    try { await tcall({ type: 'init', wasm: wasm, vad: vad, model: buf }, [wasm, vad, buf]); } catch (err) { AV.stopTiny(); throw err; }
  }
  /* ---------- определение языка и речи (tinylid + Silero VAD из компонента «Язык и речь») ---------- */
  var lw = null, lwSeq = 0, lwWaits = new Map(), lwReady = null;
  var LID_COMP = '«Язык и речь»';
  AV.stopLid = function () { if (lw) { lw.terminate(); lw = null; } lwReady = null; lwWaits.forEach(function (k) { k.rej(new Error('abort')); }); lwWaits.clear(); };
  function lcall(msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++lwSeq; lwWaits.set(id, { res: res, rej: rej });
      lw.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  }
  function startLid() {
    if (lwReady) return lwReady;
    lwReady = (async function () {
      if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
      var relaxed = null;
      try { relaxed = await getBuf('vendor/tinyasr/tinyasr-relaxed.wasm', 'движок', LID_COMP); if (!WebAssembly.validate(relaxed)) relaxed = null; } catch (e) { relaxed = null; }
      var wasm = relaxed || await getBuf('vendor/tinyasr/tinyasr.wasm', 'движок', LID_COMP);
      var vad = await getBuf('vendor/tinyasr/silero_vad.onnx.gz', 'детектор речи', LID_COMP);
      var lid = await getBuf('vendor/tinyasr/tinylid.bin.gz', 'модель языка', LID_COMP);
      var w = new Worker('js/tinyasr-worker.js'); lw = w;
      w.onmessage = function (e) {
        if (e.data.progress !== undefined) return;
        var k = lwWaits.get(e.data.id); if (!k) return; lwWaits.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error));
      };
      w.onerror = function (e) { e.preventDefault(); lwWaits.forEach(function (k) { k.rej(new Error('Не запустилось определение речи' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); lwWaits.clear(); };
      await lcall({ type: 'lid-init', wasm: wasm, vad: vad, lid: lid }, [wasm, vad, lid]);
    })();
    lwReady.catch(function () { AV.stopLid(); });
    return lwReady;
  }
  /* язык речи среди candidates ("ru,en,uk,tg"): {lang, p}; lang '' — речи нет */
  AV.detectLang = async function (audio, cands) {
    await startLid();
    var a = audio.slice(0, TR * 60);
    var r = await lcall({ type: 'lang', audio: a, cands: cands }, [a.buffer]);
    return { lang: r.lang, p: r.p };
  };
  /* куски речи в видео по детектору Silero: [[с, по], …] в секундах ролика. Бросает ошибку, если компонента нет (вызывающий вернётся к поиску по громкости). */
  AV.vadIntervals = async function (file, dur, start, end, opt) {
    opt = opt || {};
    var minSil = opt.minSilence == null ? 0.7 : opt.minSilence, signal = opt.signal;
    if (end - start > MAX_SEC * 2) throw new Error('Ролик длиннее 40 минут: детектор речи не используется.');
    await startLid();
    var au = await AV.openAudio(file, dur, {});
    if (!au || !au.open) throw new Error((au && au.reason) || 'В видео нет звука или его не удалось прочитать.');
    var audio = await readMono(au, start, end, signal);
    if (signal && signal.aborted) throw new Error('abort');
    var WIN = Math.round(TR * 0.4), HOP = Math.round(TR * 0.2);
    var r = await lcall({ type: 'speech', audio: audio, win: WIN, hop: HOP }, [audio.buffer]);
    var f = r.flags, iv = [], i;
    for (i = 0; i < f.length; i++) {
      if (!f[i]) continue;
      var s = start + i * HOP / TR, e = start + (i * HOP + WIN) / TR, last = iv[iv.length - 1];
      if (last && s - last[1] < minSil) last[1] = Math.max(last[1], e); else iv.push([s, e]);
    }
    return iv.map(function (x) { return [Math.max(start, x[0]), Math.min(end, x[1])]; });
  };

  /* звук отрезка видео → Float32Array 16 кГц моно (для «Музыка и речь» и «Говорящие» в js/speakers.js) */
  AV.mono16 = async function (file, dur, start, end, signal) {
    var au = await AV.openAudio(file, dur, {});
    if (!au || !au.open) throw new Error((au && au.reason) || 'В видео нет звука или его не удалось прочитать.');
    return readMono(au, start, end, signal);
  };

  /* ---------- перевод подписей (Bergamot + модели Firefox Translations, компоненты «Перевод …») ---------- */
  var TR_MODELS = { 'en>ru': ['enru'], 'ru>en': ['ruen'], 'en>uk': ['enuk'], 'ru>uk': ['ruen', 'enuk'] };      // ru>uk идёт через английский
  var TR_NAMES = { enru: 'Перевод: английский → русский', ruen: 'Перевод: русский → английский', enuk: 'Перевод: английский → украинский' };
  var trw = null, trSeq = 0, trWaits = new Map(), trReady = null, trLoaded = {};
  AV.stopTranslate = function () { if (trw) { trw.terminate(); trw = null; } trReady = null; trLoaded = {}; trWaits.forEach(function (k) { k.rej(new Error('abort')); }); trWaits.clear(); };
  function trcall(msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++trSeq; trWaits.set(id, { res: res, rej: rej });
      trw.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  }
  AV.translateKeys = function (from, to) { return TR_MODELS[from + '>' + to] || null; };
  /* язык подписей по буквам: украинские і, ї, є, ґ; иначе кириллица — русский, латиница — английский; '' если непонятно */
  AV.guessLang = function (texts) {
    var s = texts.join(' '), cyr = (s.match(/[А-Яа-яЁёІіЇїЄєҐґ]/g) || []).length, lat = (s.match(/[A-Za-z]/g) || []).length;
    if (cyr + lat < 3) return '';
    if (lat > cyr) return 'en';
    return (s.match(/[ІіЇїЄєҐґ]/g) || []).length ? 'uk' : 'ru';
  };
  function startTranslate() {
    if (trReady) return trReady;
    trReady = (async function () {
      if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
      var wasm = await getBuf('vendor/translate/bergamot.wasm', 'движок перевода', '«Перевод»');
      trw = new Worker('js/translate-worker.js', { type: 'module' });
      trw.onmessage = function (e) { var k = trWaits.get(e.data.id); if (!k) return; trWaits.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error)); };
      trw.onerror = function (e) { e.preventDefault(); trWaits.forEach(function (k) { k.rej(new Error('Не запустился перевод' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); trWaits.clear(); };
      await trcall({ type: 'init', wasm: wasm }, [wasm]);
    })();
    trReady.catch(function () { AV.stopTranslate(); });
    return trReady;
  }
  async function loadTrModel(key) {
    if (trLoaded[key]) return;
    var c = '«' + TR_NAMES[key] + '»';
    var model = await getBuf('vendor/translate/' + key + '.model.bin', 'модель', c);
    var lex = await getBuf('vendor/translate/' + key + '.lex.bin', 'словарь слов', c);
    var vocab = await getBuf('vendor/translate/' + key + '.vocab.spm', 'словарь', c);
    await trcall({ type: 'load', key: key, model: model, lex: lex, vocab: vocab }, [model, lex, vocab]);
    trLoaded[key] = true;
  }
  /* переводит список строк с языка from на to (ru, en, uk); пустые строки остаются пустыми */
  AV.translateTexts = async function (texts, from, to, opt) {
    opt = opt || {};
    var keys = AV.translateKeys(from, to), signal = opt.signal, prog = opt.onProgress || function () {};
    if (!keys) throw new Error('Такой пары языков нет. Есть: английский ↔ русский, английский → украинский, русский → украинский.');
    if (signal) signal.addEventListener('abort', AV.stopTranslate);
    prog(0, 'Загружаю движок перевода…');
    await startTranslate();
    for (var i = 0; i < keys.length; i++) { prog(0.02 + 0.06 * i, 'Загружаю модель…'); await loadTrModel(keys[i]); if (signal && signal.aborted) throw new Error('abort'); }
    var out = texts.slice(), idx = [];
    texts.forEach(function (t, j) { if (/\S/.test(t)) idx.push(j); });
    var BATCH = 12, done = 0;
    for (var o = 0; o < idx.length; o += BATCH) {
      if (signal && signal.aborted) throw new Error('abort');
      var part = idx.slice(o, o + BATCH);
      var r = await trcall({ type: 'translate', keys: keys, texts: part.map(function (j) { return texts[j]; }) });
      part.forEach(function (j, n) { out[j] = r.out[n]; });
      done += part.length; prog(0.1 + 0.9 * done / idx.length, 'Перевожу: ' + done + ' из ' + idx.length);
    }
    prog(1, 'Готово');
    return out;
  };

  /* слова с временем → подписи: новая строка на паузе, конце предложения, длине больше 42 знаков или длительности больше 4,5 с */
  function wordsToCaps(words, base) {
    var out = [], cur = null;
    function flush() { if (cur && cur.text.trim()) out.push({ text: cur.text.trim(), start: cur.start, end: Math.max(cur.end, cur.start + 0.5) }); cur = null; }
    words.forEach(function (w) {
      var t = String(w.text == null ? w.word : w.text || ''), s = base + (+w.start || 0), e = base + (+w.end || (+w.start || 0) + 0.3);
      if (/^\s*$/.test(t) || /^\n+$/.test(t)) { flush(); return; }
      if (cur && (s - cur.end > 0.8 || (cur.text + ' ' + t).length > 42 || e - cur.start > 4.5)) flush();
      if (!cur) cur = { text: t, start: s, end: e }; else { cur.text += (/^[,.;:!?…»)]/.test(t) ? '' : ' ') + t; cur.end = e; }
      if (/[.?!…]$/.test(t)) flush();
    });
    flush();
    return out;
  }
  async function transcribeTiny(file, dur, start, end, opt) {
    var signal = opt.signal, prog = opt.onProgress || function () {};
    var lang = opt.lang || '', model = lang && TINY_MODELS[lang];
    if (lang && !model) throw new Error('TinyASR понимает русский, английский, украинский и таджикский. Для другого языка выберите Whisper.');
    if (end - start > MAX_SEC) throw new Error('Распознаю не больше 20 минут за раз. Выбери фрагмент короче (начало и конец у видео).');
    if (signal) signal.addEventListener('abort', function () { AV.stopTiny(); AV.stopLid(); });
    prog(0, 'Читаю звук…');
    var au = await AV.openAudio(file, dur, {});
    if (!au || !au.open) throw new Error((au && au.reason) || 'В видео нет звука или его не удалось прочитать.');
    var audio = await readMono(au, start, end, signal);
    if (signal && signal.aborted) throw new Error('abort');
    if (!lang) {                                       // «Определить сам»: язык по первой минуте речи (компонент «Язык и речь»), без него русский
      prog(0.02, 'Определяю язык…');
      var why = '';
      try {
        var d = await AV.detectLang(audio, 'ru,en,uk,tg');
        if (d.lang && TINY_MODELS[d.lang]) lang = d.lang; else why = 'речь не найдена';
      } catch (err) {
        if (signal && signal.aborted) throw new Error('abort');
        why = (err && err.message) || 'ошибка';
      } finally { AV.stopLid(); }
      if (!lang) lang = 'ru';
      model = TINY_MODELS[lang];
      if (opt.onLang) opt.onLang(lang, why);
    }
    prog(0.03, 'Загружаю модель TinyASR…');
    await startTiny(model);
    if (signal && signal.aborted) throw new Error('abort');
    twProg = function (f) { prog(0.08 + 0.9 * f, 'Распознаю: ' + Math.round(f * audio.length / TR) + ' с из ' + Math.round(audio.length / TR)); };
    var r;
    try { r = await tcall({ type: 'run', audio: audio, lang: lang }, [audio.buffer]); } finally { twProg = null; }
    prog(1, 'Готово');
    return wordsToCaps(r.words || [], start).filter(function (c) { return c.text && /[\p{L}\p{N}]/u.test(c.text); });
  }

  /* русское распознавание: Vosk small на sherpa-onnx (компонент «Русский: Vosk») */
  var vw = null, vSeq = 0, vWait = new Map(), vProg = null;
  AV.stopVosk = function () { if (vw) { vw.terminate(); vw = null; } vWait.forEach(function (k) { k.rej(new Error('abort')); }); vWait.clear(); };
  async function transcribeVosk(file, dur, start, end, opt) {
    var signal = opt.signal, prog = opt.onProgress || function () {}, C = '«Русский: Vosk»';
    if (opt.lang && opt.lang !== 'ru') throw new Error('Эта модель понимает только русский. Выберите язык «Русский» или другую модель.');
    if (end - start > MAX_SEC) throw new Error('Распознаю не больше 20 минут за раз. Выбери фрагмент короче (начало и конец у видео).');
    if (signal) signal.addEventListener('abort', AV.stopVosk);
    prog(0, 'Читаю звук…');
    var au = await AV.openAudio(file, dur, {});
    if (!au || !au.open) throw new Error((au && au.reason) || 'В видео нет звука или его не удалось прочитать.');
    var audio = await readMono(au, start, end, signal);
    if (signal && signal.aborted) throw new Error('abort');
    prog(0.03, 'Загружаю модель…');
    var wasm = await getBuf('vendor/vosk/sherpa-glue.wasm', 'движок', C), enc = await getBuf('vendor/vosk/encoder.int8.onnx', 'модель', C),
        dec = await getBuf('vendor/vosk/decoder.onnx', 'модель', C), join = await getBuf('vendor/vosk/joiner.int8.onnx', 'модель', C), tok = await getBuf('vendor/vosk/tokens.txt', 'словарь', C);
    if (signal && signal.aborted) throw new Error('abort');
    AV.stopVosk();
    if (typeof Worker === 'undefined') throw new Error('В этом браузере нет фоновых потоков.');
    var w = new Worker('js/vosk-worker.js'); vw = w;
    w.onmessage = function (e) {
      var k = vWait.get(e.data.id); if (!k) return;
      if (e.data.progress !== undefined) { vProg && vProg(e.data.progress); return; }
      vWait.delete(e.data.id); e.data.ok ? k.res(e.data) : k.rej(new Error(e.data.error));
    };
    w.onerror = function (e) { e.preventDefault(); vWait.forEach(function (k) { k.rej(new Error('Не запустилось распознавание' + (e && e.message ? ' (' + e.message + ')' : '') + '.')); }); vWait.clear(); };
    vProg = function (f) { prog(0.08 + 0.9 * f, 'Распознаю: ' + Math.round(f * audio.length / TR) + ' с из ' + Math.round(audio.length / TR)); };
    var r;
    try {
      r = await new Promise(function (res, rej) { var id = ++vSeq; vWait.set(id, { res: res, rej: rej }); w.postMessage({ id: id, wasm: wasm, enc: enc, dec: dec, join: join, tokens: tok, audio: audio }, [wasm, enc, dec, join, tok, audio.buffer]); });
    } finally { vProg = null; AV.stopVosk(); }
    prog(1, 'Готово');
    var caps = wordsToCaps(r.words || [], start).reduce(function (o, c) {      // одинокое слово в конце не отрываем от предыдущей подписи
      var l = o[o.length - 1];
      if (l && c.text.indexOf(' ') < 0 && c.start - l.end < 0.5 && (l.text + ' ' + c.text).length <= 60) { l.text += ' ' + c.text; l.end = c.end; } else o.push(c);
      return o;
    }, []);
    return caps.map(function (c) { c.text = c.text.charAt(0).toUpperCase() + c.text.slice(1); return c; }).filter(function (c) { return /[\p{L}\p{N}]/u.test(c.text); });
  }

  AV.transcribe = async function (file, dur, start, end, opt) {
    opt = opt || {};
    if (opt.engine === 'vosk') return transcribeVosk(file, dur, start, end, opt);
    if (opt.engine === 'tiny') return transcribeTiny(file, dur, start, end, opt);
    var signal = opt.signal, prog = opt.onProgress || function () {};
    if (end - start > MAX_SEC) throw new Error('Распознаю не больше 20 минут за раз. Выбери фрагмент короче (начало и конец у видео).');
    if (signal) signal.addEventListener('abort', AV.stopWhisper);
    prog(0, 'Читаю звук…');
    var au = await AV.openAudio(file, dur, {});
    if (!au || !au.open) throw new Error((au && au.reason) || 'В видео нет звука или его не удалось прочитать.');
    var audio = await readMono(au, start, end, signal);
    if (signal && signal.aborted) throw new Error('abort');
    prog(0.02, 'Загружаю модель…');
    await startWorker();
    var cuts = splitPoints(audio), out = [], i;
    for (i = 0; i + 1 < cuts.length; i++) {
      if (signal && signal.aborted) throw new Error('abort');
      var a0 = cuts[i], a1 = cuts[i + 1], piece = audio.slice(a0, a1);
      prog(0.05 + 0.93 * (i / (cuts.length - 1)), 'Распознаю: ' + Math.round(a1 / TR) + ' с из ' + Math.round(audio.length / TR));
      if (a1 - a0 < TR * 0.4 || rms(piece, 0, piece.length) < 0.003) continue;      // тишина: Whisper на ней придумывает текст
      var r = await call({ type: 'run', audio: piece, lang: opt.lang || '' }, [piece.buffer]);
      r.chunks.forEach(function (c) {
        var s = start + a0 / TR + Math.max(0, c.s || 0), e = start + a0 / TR + Math.max(c.e || 0, (c.s || 0) + 0.5);
        e = Math.min(e, start + a1 / TR);
        pieces(c.text, s, Math.max(e, s + 0.5)).forEach(function (p) { out.push(p); });
      });
    }
    prog(1, 'Готово');
    return out.filter(function (c) { return c.text && /[\p{L}\p{N}]/u.test(c.text); });
  };
})();
