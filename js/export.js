// SPDX-License-Identifier: GPL-3.0-or-later
/* Aspect Studio Video — экспорт.
   1) Основной путь: WebCodecs (H.264 + AAC) → MP4 через mp4-muxer. Быстрее реального времени, кадр в кадр.
      Большие файлы пишутся прямо на диск (OPFS), а не копятся в оперативной памяти.
   2) Запасной путь: MediaRecorder в реальном времени (если WebCodecs/H.264 нет). */
(function () {
  'use strict';
  var AV = (window.AV = window.AV || {});
  var EXPORT_PREFIX = 'aspect-video-export-';
  AV.streamFrom = 120 * 1048576;          // с такого оценочного размера пишем на диск, а не в память

  function abortErr() { var e = new Error('Отменено'); e.aborted = true; return e; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  AV.canWebCodecs = function () {
    return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined' && typeof window.Mp4Muxer !== 'undefined';
  };
  AV.canGif = function () { return !!(window.gifenc && window.gifenc.GIFEncoder); };
  /* Какие форматы реально доступны в этом браузере */
  AV.formatSupport = async function () {
    var res = { mp4: false, webm: false, gif: AV.canGif(), mp3: true };
    res.mp4 = AV.canWebCodecs() && !!(await pickVideoConfig(1280, 720, 30, 4e6, 'mp4'));
    if (typeof VideoEncoder !== 'undefined' && typeof window.WebMMuxer !== 'undefined') res.webm = !!(await pickVideoConfig(1280, 720, 30, 4e6, 'webm'));
    return res;
  };
  /* MP3: кодировщик lamejs (LGPL-3.0), грузится при первом сохранении в MP3 */
  var lamePromise = null;
  AV.loadLame = function () {
    if (window.lamejs && window.lamejs.Mp3Encoder) return Promise.resolve(window.lamejs);
    if (!lamePromise) lamePromise = new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = 'vendor/lamejs/lame.min.js';
      sc.onload = function () {
        try { if (!window.lamejs || !window.lamejs.Mp3Encoder) window.lamejs = window.lamejs && typeof window.lamejs === 'function' ? window.lamejs() : window.lamejs; } catch (e) { /* ниже проверим */ }
        window.lamejs && window.lamejs.Mp3Encoder ? res(window.lamejs) : rej(new Error('Кодировщик MP3 не запустился.'));
      };
      sc.onerror = function () { lamePromise = null; rej(new Error('Нет компонента «Звук в MP3». Скачайте его на вкладке «Компоненты» или подключитесь к сети.')); };
      document.head.appendChild(sc);
    });
    return lamePromise;
  };
  /* Кодировщик с тем же интерфейсом, что у AudioEncoder: encode(AudioData), encodeQueueSize. Результат: finish() → Blob */
  AV.makeMp3Encoder = async function (kbps) {
    var lj = await AV.loadLame(), enc = new lj.Mp3Encoder(2, 48000, kbps || 160), parts = [];
    function i16(f) { var o = new Int16Array(f.length); for (var i = 0; i < f.length; i++) { var v = f[i] < -1 ? -1 : f[i] > 1 ? 1 : f[i]; o[i] = v < 0 ? v * 32768 : v * 32767; } return o; }
    return {
      encodeQueueSize: 0,
      encode: function (ad) {
        var n = ad.numberOfFrames, L = new Float32Array(n), R = new Float32Array(n);
        ad.copyTo(L, { planeIndex: 0, format: 'f32-planar' }); ad.copyTo(R, { planeIndex: 1, format: 'f32-planar' });
        var l = i16(L), r = i16(R);
        for (var p = 0; p < n; p += 1152 * 8) {
          var buf = enc.encodeBuffer(l.subarray(p, p + 1152 * 8), r.subarray(p, p + 1152 * 8));
          if (buf.length) parts.push(new Uint8Array(buf));
        }
      },
      finish: function () { var tail = enc.flush(); if (tail.length) parts.push(new Uint8Array(tail)); return new Blob(parts, { type: 'audio/mpeg' }); }
    };
  };
  AV.hasOpfs = function () {
    return !!(navigator.storage && navigator.storage.getDirectory && typeof FileSystemFileHandle !== 'undefined' &&
      FileSystemFileHandle.prototype && typeof FileSystemFileHandle.prototype.createWritable === 'function');
  };

  /* Убирает недокачанные файлы прошлых экспортов */
  AV.keepNames = AV.keepNames || [];
  /* Сохраняет готовый файл в OPFS, чтобы он пережил перезапуск и не занимал память. null, если не вышло. */
  AV.persistBlob = async function (blob, ext) {
    if (!AV.hasOpfs()) return null;
    try {
      var q = navigator.storage.estimate ? await navigator.storage.estimate() : null;
      if (q && q.quota && q.quota - (q.usage || 0) < blob.size * 1.3 + 50 * 1048576) return null;
      var root = await navigator.storage.getDirectory(), name = EXPORT_PREFIX + Date.now() + '-p.' + ext;
      var fh = await root.getFileHandle(name, { create: true }), w = await fh.createWritable();
      await w.write(blob); await w.close();
      var f = await fh.getFile();
      return { name: name, blob: f.slice(0, f.size, blob.type) };
    } catch (e) { return null; }
  };
  /* Достаёт файл из OPFS по имени (для восстановления готовых видео) */
  AV.readOpfs = async function (name, type) {
    try {
      var root = await navigator.storage.getDirectory(), fh = await root.getFileHandle(name), f = await fh.getFile();
      return f.slice(0, f.size, type);
    } catch (e) { return null; }
  };
  AV.cleanOpfs = async function (keepName) {
    if (!AV.hasOpfs()) return;
    try {
      var root = await navigator.storage.getDirectory();
      var names = [];
      for await (var k of root.keys()) names.push(k);
      for (var i = 0; i < names.length; i++) {
        if (names[i].indexOf(EXPORT_PREFIX) === 0 && names[i] !== keepName && (AV.keepNames || []).indexOf(names[i]) < 0) await root.removeEntry(names[i]).catch(function () {});
      }
    } catch (e) { /* не страшно */ }
  };

  function seekTo(video, t) {
    return new Promise(function (resolve) {
      if (Math.abs(video.currentTime - t) < 0.0005 && video.readyState >= 2) { resolve(); return; }
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', finish);
        clearTimeout(timer);
        resolve();
      };
      var timer = setTimeout(finish, 5000);
      video.addEventListener('seeked', finish);
      video.currentTime = t;
    });
  }
  AV.seekTo = seekTo;
  /* Свежее скрытое видео может отдать чёрный кадр на нулевой секунде: один раз прыгаем рядом и возвращаемся */
  AV.primeVideo = async function (video) {
    var d = isFinite(video.duration) ? video.duration : 0;
    if (d <= 0.2) return;
    await seekTo(video, Math.min(0.1, d / 2));
    await seekTo(video, 0);
  };

  /* Уровни кодеков: [код, наибольший кадр в пикселях, наибольшая скорость в пикселях/с]. Выбираем самый маленький, куда входит видео, и пробуем несколько выше. */
  var LV = {
    avc: [['28', 2097152, 62914560], ['2A', 2228224, 133693440], ['32', 5652480, 150994944], ['33', 9437184, 251658240], ['34', 9437184, 530841600], ['3C', 35651584, 1069547520], ['3D', 35651584, 2139095040], ['3E', 35651584, 4278190080]],
    hevc: [['120', 2228224, 66846720], ['123', 2228224, 133693440], ['150', 8912896, 267386880], ['153', 8912896, 534773760], ['156', 8912896, 1069547520], ['180', 35651584, 1069547520], ['183', 35651584, 2139095040], ['186', 35651584, 4278190080]],
    av1: [['08', 2359296, 70778880], ['09', 2359296, 141557760], ['12', 8912896, 267386880], ['13', 8912896, 534773760], ['14', 8912896, 1069547520], ['16', 35651584, 1069547520], ['17', 35651584, 2139095040], ['18', 35651584, 4278190080]]
  };
  function levelsFor(kind, W, H, fps) {
    var tab = LV[kind], px = W * H, rate = px * fps, first = tab.length - 1, k;
    for (k = 0; k < tab.length; k++) { if (px <= tab[k][1] && rate <= tab[k][2]) { first = k; break; } }
    return tab.slice(first, first + 3).map(function (x) { return x[0]; });
  }
  /* Какие кодеки в MP4 разрешены: 'h264' всегда, 'hevc' и 'av1' — если выбраны и браузер умеет */
  function codecList(W, H, fps, fmt, kind) {
    var area = W * H;
    if (fmt === 'webm') return fps > 60 ? ['vp09.00.51.08', 'vp09.00.52.08', 'vp8'] : [area > 2088960 ? 'vp09.00.51.08' : 'vp09.00.40.08', 'vp8'];
    if (kind === 'hevc') return levelsFor('hevc', W, H, fps).map(function (l) { return 'hvc1.1.6.L' + l + '.B0'; });
    if (kind === 'av1') return levelsFor('av1', W, H, fps).map(function (l) { return 'av01.0.' + l + 'M.08'; });
    if (fps > 60) return levelsFor('avc', W, H, fps).map(function (l) { return 'avc1.6400' + l; });
    return area > 2088960 ? ['avc1.640033', 'avc1.640034', 'avc1.640032'] : ['avc1.64002A', 'avc1.640028', 'avc1.4D0028', 'avc1.42E028'];
  }
  async function pickVideoConfig(W, H, fps, bitrate, fmt, kind) {
    var list = codecList(W, H, fps, fmt, kind), i;
    for (i = 0; i < list.length; i++) {
      var cfg = { codec: list[i], width: W, height: H, bitrate: bitrate, framerate: fps };
      if (fmt !== 'webm' && /^avc1/.test(list[i])) cfg.avc = { format: 'avc' };
      if (/^hvc1/.test(list[i])) cfg.hevc = { format: 'hevc' };
      try {
        var r = await VideoEncoder.isConfigSupported(cfg);
        if (r && r.supported) return r.config || cfg;
      } catch (e) { /* пробуем следующий */ }
    }
    return null;
  }
  /* Программный кодировщик пишет в описание файла уровень ниже нужного (для 120 кадров/с — 4.2 вместо 5.1). Железные декодеры верят этому числу, поэтому поднимаем его до запрошенного. */
  function fixAvcLevel(meta, codec) {
    var d = meta && meta.decoderConfig && meta.decoderConfig.description, need = parseInt(String(codec).slice(-2), 16);
    if (!d || !need || !/^avc1/.test(codec)) return meta;
    var u = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d);
    if (u.length < 12 || u[0] !== 1 || u[3] >= need) return meta;
    u[3] = need;
    if ((u[5] & 31) >= 1 && (u[8] & 31) === 7) u[11] = need;
    return Object.assign({}, meta, { decoderConfig: Object.assign({}, meta.decoderConfig, { description: u }) });
  }
  /* Какие кодеки MP4 доступны на этом устройстве (для переключателя «Кодек») */
  AV.codecSupport = async function () {
    var res = { h264: true, hevc: false, av1: false };
    if (!AV.canWebCodecs()) return res;
    res.hevc = !!(await pickVideoConfig(1280, 720, 30, 4e6, 'mp4', 'hevc'));
    res.av1 = !!(await pickVideoConfig(1280, 720, 30, 4e6, 'mp4', 'av1'));
    return res;
  };

  var ACFG = {
    mp4: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 },
    webm: { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 },
    mp3: { codec: 'mp3', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }
  };
  AV.audioSupport = async function (fmt) {
    if (fmt === 'mp3') return true;                    // MP3 кодирует lamejs, не браузер
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return false;
    try { var r = await AudioEncoder.isConfigSupported(ACFG[fmt || 'mp4']); return !!(r && r.supported); } catch (e) { return false; }
  };

  /* Куда писать: на диск (OPFS), если файл большой, иначе в память */
  async function openTarget(fmt, estBytes) {
    var M = fmt === 'webm' ? WebMMuxer : Mp4Muxer, mime = fmt === 'webm' ? 'video/webm' : 'video/mp4';
    if (estBytes > AV.streamFrom && AV.hasOpfs()) {
      try {
        var q = navigator.storage.estimate ? await navigator.storage.estimate() : null;
        if (q && q.quota && q.quota - (q.usage || 0) < estBytes * 1.3) {
          throw new Error('Не хватает места на устройстве: нужно около ' + fmtBytes(estBytes * 1.3) + ', свободно ' + fmtBytes(q.quota - (q.usage || 0)) + '. Уменьшите размер или битрейт.');
        }
        var root = await navigator.storage.getDirectory();
        var name = EXPORT_PREFIX + Date.now() + '.' + fmt;
        var fh = await root.getFileHandle(name, { create: true });
        var w = await fh.createWritable();
        var chain = Promise.resolve();
        var target = new M.StreamTarget({
          onData: function (data, position) {
            var chunk = data.slice();
            chain = chain.then(function () { return w.write({ type: 'write', data: chunk, position: position }); });
            chain.catch(function () { /* ошибку заберёт finish */ });
          },
          chunked: true,
          chunkSize: 8 * 1048576
        });
        return {
          target: target, stream: true, fastStart: false, name: name,
          finish: async function (secs, udta) {
            await chain; await w.close();
            if (udta && fmt === 'mp4') {                       // название и координаты
              try {
                var f1 = await fh.getFile(), tl = await AV.udtaTail(async function (o, l) { return new Uint8Array(await f1.slice(o, o + l).arrayBuffer()); }, f1.size, udta);
                if (tl) { var w3 = await fh.createWritable({ keepExistingData: true }); await w3.write({ type: 'write', position: tl.off, data: tl.bytes }); await w3.close(); }
              } catch (e6) { /* файл остаётся без названия */ }
            }
            if (secs !== undefined && fmt === 'mp4') {          // дата создания в готовом файле
              try {
                var f0 = await fh.getFile(), w2 = await fh.createWritable({ keepExistingData: true });
                await AV.stampMp4(async function (o, l) { return new Uint8Array(await f0.slice(o, o + l).arrayBuffer()); }, function (o, b) { return w2.write({ type: 'write', position: o, data: b }); }, f0.size, secs);
                await w2.close();
              } catch (e4) { /* дата останется сегодняшней */ }
            }
            var f = await fh.getFile();
            return f.slice(0, f.size, mime);
          },
          abort: async function () {
            try { await chain; } catch (e) { /* уже ошибка */ }
            try { await w.abort(); } catch (e2) { /* ничего */ }
            try { await root.removeEntry(name); } catch (e3) { /* ничего */ }
          }
        };
      } catch (e) {
        if (e && /Не хватает места/.test(e.message)) throw e;
        /* OPFS недоступен: пишем в память */
      }
    }
    var t = new M.ArrayBufferTarget();
    return {
      target: t, stream: false, fastStart: 'in-memory',
      finish: async function (secs, udta) {
        var mem = null;
        if (udta && fmt === 'mp4') { try { mem = AV.addUdta(new Uint8Array(t.buffer), udta); } catch (e7) { mem = null; } }
        if (secs !== undefined && fmt === 'mp4') {
          try { var u = mem || new Uint8Array(t.buffer); await AV.stampMp4(async function (o, l) { return u.subarray(o, o + l); }, async function (o, b) { u.set(b, o); }, u.length, secs); } catch (e5) { /* дата останется сегодняшней */ }
        }
        return new Blob([mem ? mem : t.buffer], { type: mime });
      },
      abort: async function () { /* память освободит сборщик мусора */ }
    };
  }

  /* Экспорт: mp4 (H.264+AAC), webm (VP9/VP8+Opus) или gif.
     o: { format, segs:[{file, start, end, dur, r, load()→Promise<video>}], W, H, fps, bitrate, speed, mute, vol, norm,
          fadeIn, fadeOut, onProgress(frac, text), signal }
     Несколько отрезков склеиваются в один ролик (очередь, вырезанные паузы). Время кадров считается по всему ролику. */
  var liveSrcs = [];
  AV.exportMedia = async function (o) {
    var fmt = o.format || 'mp4', W = o.W, H = o.H, fps = o.fps, speed = o.speed || 1, warnings = [];
    var segs = o.segs, spd = segs.map(function (g) { return g.speed || speed; });   // у каждого куска своя скорость (по умолчанию общая)
    var ns = segs.map(function (g, i) { return Math.max(1, Math.round(((g.end - g.start) / spd[i]) * fps)); });
    var total = ns.reduce(function (a, b) { return a + b; }, 0), outDur = total / fps;
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: fmt === 'gif' });
    function rOf(g) { return Object.assign({}, g.r, { outDur: outDur, fadeIn: o.fadeIn, fadeOut: o.fadeOut, pip: o.pip || null }); }
    var t0 = performance.now();
    function prog(i, text, scale) {
      var frac = i / total, el = (performance.now() - t0) / 1000, eta = frac > 0.02 ? Math.round((el / frac) * (1 - frac)) : null;
      o.onProgress(frac * scale, text + (eta !== null ? ' · ещё ~' + eta + ' с' : ''));
    }
    liveSrcs.forEach(function (x) { try { x.close(); } catch (e) { /* ничего */ } }); liveSrcs = [];
    var vid, srcs = new Map(), engines = {};
    async function frames(g, v) {
      var key = g.file;
      if (!srcs.has(key)) { var fsrc = await AV.frameSource(g.file, v, { fast: o.fast }); srcs.set(key, fsrc); liveSrcs.push(fsrc); }
      return srcs.get(key);
    }
    function closeSrcs() { srcs.forEach(function (x) { engines[x.kind] = 1; x.close(); }); srcs.clear(); }

    if (fmt === 'gif') {
      if (!AV.canGif()) throw new Error('Не загрузился модуль GIF. Обновите страницу.');
      if (total > 900) throw new Error('Для GIF слишком много кадров (' + total + '). Сократите ролик, уменьшите частоту кадров или ускорьте.');
      var gif = window.gifenc.GIFEncoder(), idx = 0;
      try {
      for (var si = 0; si < segs.length; si++) {
        vid = await segs[si].load();
        vid.pause();
        var fsg = await frames(segs[si], vid), rg = rOf(segs[si]);
        for (var k = 0; k < ns[si]; k++) {
          if (o.signal.aborted) throw abortErr();
          var tSrc = Math.min(segs[si].start + (k / fps) * spd[si], Math.max(segs[si].start, segs[si].end - 0.001));
          AV.renderAt(ctx, W, H, await fsg.at(tSrc), rg, tSrc, idx / fps);
          var px = ctx.getImageData(0, 0, W, H).data;
          var pal = window.gifenc.quantize(px, 256, { format: 'rgb444' });
          gif.writeFrame(window.gifenc.applyPalette(px, pal, 'rgb444'), W, H, { palette: pal, delay: Math.round(1000 / fps) });
          idx++;
          if (idx % 2 === 0 || idx === total) prog(idx, 'Кадр ' + idx + ' из ' + total, 0.98);
          if (idx % 8 === 0) await wait(0);
        }
      }
      gif.finish();
      } finally { closeSrcs(); }                       // при отмене или ошибке декодеры тоже закрываются
      return { blob: new Blob([gif.bytes()], { type: 'image/gif' }), ext: 'gif', warnings: warnings, streamed: false, engine: Object.keys(engines).join('+') };
    }

    var kind = fmt === 'mp4' && (o.codec === 'hevc' || o.codec === 'av1') ? o.codec : 'h264', vcfg = null;
    if (fmt === 'mp3') kind = 'none';
    if (kind !== 'h264' && kind !== 'none') {
      vcfg = await pickVideoConfig(W, H, fps, o.bitrate, fmt, kind);
      if (!vcfg) {
        warnings.push((kind === 'hevc' ? 'H.265' : 'AV1') + ' на этом устройстве не включился (кадр ' + W + '×' + H + ', ' + fps + ' кадров/с). Видео сжато обычным H.264.');
        kind = 'h264'; o.bitrate = o.bitrateAvc || o.bitrate;
      } else engines[kind === 'hevc' ? 'h265' : 'av1'] = 1;
    }
    if (!vcfg && fmt !== 'mp3') vcfg = await pickVideoConfig(W, H, fps, o.bitrate, fmt, 'h264');
    if (!vcfg && fmt !== 'mp3') throw new Error(fmt === 'webm' ? 'NO_VP9' : 'NO_H264');
    var M = fmt === 'webm' ? WebMMuxer : Mp4Muxer;

    /* звук: пробуем декодировать файлы; если не вышло ни у одного — без звука */
    var audioOn = false, auCache = new Map();
    async function getAudio(g) {                       // источник звука файла; открываем один раз
      var key = g.file;
      if (!auCache.has(key)) {
        if (auCache.size >= 3) { var oldest = auCache.keys().next().value; auCache.delete(oldest); }   // не держим много распакованных файлов
        auCache.set(key, await AV.openAudio(g.file, g.dur || (g.end - g.start), { stream: o.audioStream }));
      }
      return auCache.get(key);
    }
    if (!o.mute) {
      o.onProgress(0, 'Подготовка звука…');
      if (!(await AV.audioSupport(fmt))) warnings.push('Браузер не умеет кодировать звук для ' + (fmt === 'webm' ? 'WebM (Opus)' : 'MP4 (AAC)') + '. Видео сохранено без звука.');
      else {
        var tried = {}, reasons = [];
        for (var q = 0; q < segs.length && Object.keys(tried).length < 3 && !audioOn; q++) {
          var key = segs[q].file.name + ':' + segs[q].file.size;
          if (tried[key]) continue;
          tried[key] = 1;
          var pr = await getAudio(segs[q]);
          if (pr.open) { audioOn = true; engines['audio-' + pr.kind] = 1; } else reasons.push(pr.reason);
          if (o.signal.aborted) throw abortErr();
        }
        if (!audioOn) warnings.push((reasons[0] || 'Звук не удалось прочитать.') + ' Видео сохранено без звука.');
      }
    }
    if (!audioOn && (o.music || o.voice || o.sfx) && fmt !== 'gif' && await AV.audioSupport(fmt)) {          // только музыка: у ролика нет звука или он выключен
      audioOn = true; engines['audio-music'] = 1;
      warnings = warnings.filter(function (w) { return w.indexOf('Видео сохранено без звука') < 0; });
      if (!o.mute) warnings.push('Звук ролика не прочитался, остались только музыка и голос.');
    }
    var acfg = ACFG[fmt];
    if (audioOn && o.denoise) {
      try {
        if (o.denoiseHq) {                              // DeepFilterNet; если компонента нет или он не запустился, обычный RNNoise
          try { var dfm = await AV.loadDeepFilter(); o.dn = [await AV.makeDeepFilter(dfm), await AV.makeDeepFilter(dfm)]; engines['denoise-hq'] = 1; }
          catch (edf) { if (o.dn) { o.dn.forEach(function (d) { d.close(); }); } o.dn = null; warnings.push('Качественное шумоподавление не включилось: ' + ((edf && edf.message) || 'модуль не загрузился') + ' Использовано обычное.'); }
        }
        if (!o.dn) { var dM = await AV.loadDenoise(); o.dn = [AV.makeDenoiser(dM), AV.makeDenoiser(dM)]; }
      }
      catch (edn) { warnings.push('Шумоподавление не включилось: ' + ((edn && edn.message) || 'модуль не загрузился') + ' Звук сохранён как есть.'); o.dn = null; }
    }
    /* звуки на переходах и при появлении наклеек: ставим на нужные секунды результата */
    if (o.sfx && audioOn) {
      var offs = [], acc0 = 0, ev = [];
      ns.forEach(function (n0) { offs.push(acc0 / fps); acc0 += n0; });
      if (o.sfx.trans) segs.forEach(function (sg, si2) { if (sg.tIn) ev.push({ at: Math.max(0, offs[si2] - o.sfx.trans.lead), buf: o.sfx.trans.buf, gain: o.sfx.trans.vol }); });
      (o.sfx.marks || []).forEach(function (mk) {
        segs.forEach(function (sg, si3) { if (sg.file === mk.file && mk.t >= sg.start && mk.t < sg.end) ev.push({ at: offs[si3] + (mk.t - sg.start) / spd[si3], buf: mk.buf, gain: mk.vol }); });
      });
      o.sfxEv = ev;
      if (ev.length) engines.sfx = 1;
    }
    if (fmt === 'mp3') {
      if (!audioOn) throw new Error(o.mute ? 'Звук выключен, сохранять в MP3 нечего.' : 'В этом видео нет звука, сохранять в MP3 нечего.');
      var m3 = await AV.makeMp3Encoder(acfg.bitrate / 1000), off3 = 0, tot3 = Math.max(1, Math.round(outDur * 48000)), fd = null;
      try {
        for (var s3 = 0; s3 < segs.length; s3++) {
          var g3 = segs[s3], dr3 = o.mute || g3.frz ? null : await getAudio(g3);
          g3.trInD = 0; g3.trOutD = 0;
          fd = await makeSegAudio(m3, function () { return null; }, dr3 && dr3.open ? dr3 : null, g3, ns[s3] / fps, off3, o, outDur, spd[s3], segs);
          for (var u3 = 0; u3 < fd.len; u3 += 96000) {
            await fd.feed(Math.min(fd.len, u3 + 96000));
            o.onProgress(Math.min(0.98, (off3 + Math.min(fd.len, u3 + 96000)) / tot3), 'Кодирую звук в MP3');
          }
          fd.close(); off3 += fd.len; fd = null;
        }
        o.onProgress(0.99, 'Собираю файл…');
        var mb = m3.finish();
        return { blob: mb, ext: 'mp3', warnings: warnings, streamed: false, engine: Object.keys(engines).join('+') + '+mp3' };
      } finally { if (fd) fd.close(); if (o.dn) { o.dn.forEach(function (d) { d.close(); }); o.dn = null; } }
    }
    var est = (o.bitrate + (audioOn ? acfg.bitrate : 0)) * outDur / 8 * 1.05;
    var out = await openTarget(fmt, est);
    var muxOpts = { target: out.target, firstTimestampBehavior: 'offset' };
    if (fmt === 'webm') muxOpts.video = { codec: vcfg.codec === 'vp8' ? 'V_VP8' : 'V_VP9', width: W, height: H, frameRate: fps };
    else { muxOpts.video = { codec: kind === 'hevc' ? 'hevc' : kind === 'av1' ? 'av1' : 'avc', width: W, height: H }; muxOpts.fastStart = out.fastStart; }
    if (audioOn) muxOpts.audio = fmt === 'webm'
      ? { codec: 'A_OPUS', numberOfChannels: 2, sampleRate: 48000 }
      : { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 };
    var muxer = null, venc = null, aenc = null, encErr = null, aerr = null, ok = false;
    try {
      /* всё, что создаёт файл или кодировщики, внутри try: при любой ошибке finally закроет их и удалит недописанный файл с диска */
      muxer = new M.Muxer(muxOpts);
      venc = new VideoEncoder({
        output: function (chunk, meta) { muxer.addVideoChunk(chunk, kind === 'h264' && fmt === 'mp4' ? fixAvcLevel(meta, vcfg.codec) : meta); },
        error: function (e) { encErr = e; }
      });
      venc.configure(vcfg);
      if (audioOn) {
        aenc = new AudioEncoder({
          output: function (chunk, meta) { muxer.addAudioChunk(chunk, meta); },
          error: function (e) { aerr = e; }
        });
        aenc.configure(acfg);
      }
      var keyEvery = Math.max(1, Math.round(fps * 2)), cs = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };
      var fi = 0, sampleOff = 0, feeder = null;
      var slowAny = spd.some(function (x) { return x < 1; });
      var ip = o.smooth && slowAny ? AV.makeInterp(Math.min(1920, Math.max(W, H))) : null, ipUsed = false;
      /* кадр между двумя настоящими: пара кадров k/fps и (k+1)/fps, ближе к краям отдаём настоящий кадр */
      async function smoothFrame(src, ipo, t) {
        var sf = src.fps, k = Math.floor(t * sf + 1e-6), alpha = t * sf - k, ta = k / sf, tb = (k + 1) / sf;
        if (alpha < 0.06 || tb > (g.dur || g.end) - 0.5 / sf) return src.at(t);
        var okp = await ipo.pair(k, function () { return src.at(ta + 1e-4); }, function () { return src.at(tb + 1e-4); });
        if (!okp) return src.at(t);
        ipUsed = true;
        return alpha > 0.94 ? ipo.real(true) : ipo.frame(alpha);
      }
      for (var s2 = 0; s2 < segs.length; s2++) {
        var g = segs[s2], rr = rOf(g);
        vid = await g.load();
        vid.pause();
        var fsv = await frames(g, vid); feeder = null;
        if (ip) ip.reset();
        if (audioOn) {
          var dr = o.mute || g.frz ? null : await getAudio(g);
          feeder = await makeSegAudio(aenc, function () { return aerr; }, dr && dr.open ? dr : null, g, ns[s2] / fps, sampleOff, o, outDur, spd[s2], segs);
        }
        var trN = o.trans ? Math.max(1, Math.round(o.trans.dur * fps)) : 0, nIn = g.tIn ? Math.min(trN, Math.floor(ns[s2] / 2)) : 0, nOut = g.tOut ? Math.min(trN, Math.floor(ns[s2] / 2)) : 0;
        g.trInD = nIn / fps; g.trOutD = nOut / fps;          // звук на стыке затихает так же, как картинка
        for (var i = 0; i < ns[s2]; i++) {
          if (o.signal.aborted) throw abortErr();
          if (encErr) throw encErr;
          var ts = g.rev ? Math.max(g.start, g.end - 0.001 - (i / fps) * spd[s2]) : Math.min(g.start + (i / fps) * spd[s2], Math.max(g.start, g.end - 0.001));
          var img = ip && spd[s2] < 1 && fsv.fps >= 5 ? await smoothFrame(fsv, ip, ts) : await fsv.at(ts);
          if (o.pip) await AV.pipSeek(o.pip, fi / fps + (o.tOff || 0));
          AV.renderAt(ctx, W, H, img, rr, ts, fi / fps + (o.tOff || 0));
          if (o.coverFirst && fi < Math.max(2, Math.round(fps * 0.2))) ctx.drawImage(o.coverFirst, 0, 0, W, H);     // обложка первыми кадрами
          if (nIn && i < nIn) AV.applyTransition(ctx, W, H, o.trans.type, 1 - (i + 0.5) / nIn, false);
          if (nOut && i >= ns[s2] - nOut) AV.applyTransition(ctx, W, H, o.trans.type, (i - (ns[s2] - nOut) + 0.5) / nOut, true);
          var init = { timestamp: Math.round((fi * 1e6) / fps), duration: Math.round(1e6 / fps) }, frame;
          try { frame = new VideoFrame(canvas, Object.assign({ colorSpace: cs }, init)); } catch (e0) { frame = new VideoFrame(canvas, init); }
          venc.encode(frame, { keyFrame: fi % keyEvery === 0 });
          frame.close();
          while (venc.encodeQueueSize > 6) { if (encErr) throw encErr; await wait(4); }
          fi++;
          if (feeder) await feeder.feed(Math.round(((i + 1) / fps) * 48000));
          if (fi % 3 === 0 || fi === total) prog(fi, 'Кадр ' + fi + ' из ' + total + (segs.length > 1 ? ' · часть ' + (s2 + 1) + '/' + segs.length : ''), audioOn ? 0.97 : 0.98);
        }
        if (feeder) { await feeder.feed(feeder.len); sampleOff += feeder.len; }
      }
      await venc.flush();
      if (encErr) throw encErr;
      venc.close();
      if (aenc) { await aenc.flush(); if (aerr) throw aerr; aenc.close(); }
      o.onProgress(0.99, out.stream ? 'Дописываю файл на диск…' : 'Собираю файл…');
      muxer.finalize();
      var stampSecs = o.dateMode === 'none' ? 0 : (o.dateMode !== 'now' && o.srcDate ? Math.floor(o.srcDate / 1000) : undefined);
      var udta = fmt === 'mp4' ? AV.metaUdta(o.metaTitle, o.metaGps, o.cover) : null;
      var blob = await out.finish(stampSecs, udta);
      ok = true;
      closeSrcs();
      if (o.smooth && slowAny && !ipUsed) warnings.push('Плавное замедление не сработало: нужен MP4 или MOV, который читается быстрым способом. Видео сохранено обычным замедлением.');
      return { blob: blob, ext: fmt, warnings: warnings, streamed: out.stream, opfsName: out.name, engine: Object.keys(engines).join('+') };
    } finally {
      closeSrcs();
      if (o.dn) { o.dn.forEach(function (d) { d.close(); }); o.dn = null; }
      if (feeder) feeder.close();                      // звуковой декодер текущего отрезка при ошибке или отмене
      if (!ok) {
        try { if (venc && venc.state !== 'closed') venc.close(); } catch (e4) { /* ничего */ }
        try { if (aenc && aenc.state !== 'closed') aenc.close(); } catch (e5) { /* ничего */ }
        await out.abort();
      }
    }
  };

  /* Громкость по стандарту EBU R128 / ITU-R BS.1770: K-фильтр, блоки по 400 мс, два порога (−70 LUFS и −10 LU от среднего).
     Мерим потоком: push() получает куски звука, result() возвращает LUFS (−Infinity, если звука нет). */
  AV.lufsMeter = function (sr) {
    function biq(b0, b1, b2, a1, a2) { return { b0: b0, b1: b1, b2: b2, a1: a1, a2: a2 }; }
    var K1 = Math.tan(Math.PI * 1681.974450955533 / sr), Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416), Q1 = 0.7071752369554196;
    var d1 = 1 + K1 / Q1 + K1 * K1;
    var sh = biq((Vh + Vb * K1 / Q1 + K1 * K1) / d1, 2 * (K1 * K1 - Vh) / d1, (Vh - Vb * K1 / Q1 + K1 * K1) / d1, 2 * (K1 * K1 - 1) / d1, (1 - K1 / Q1 + K1 * K1) / d1);
    var K2 = Math.tan(Math.PI * 38.13547087602444 / sr), Q2 = 0.5003270373238773, d2 = 1 + K2 / Q2 + K2 * K2;
    var hp = biq(1, -2, 1, 2 * (K2 * K2 - 1) / d2, (1 - K2 / Q2 + K2 * K2) / d2);
    var st = [[0, 0, 0, 0], [0, 0, 0, 0]], subN = Math.max(1, Math.round(sr * 0.1)), acc = 0, cnt = 0, subs = [];
    function run(ci, x) {
      var s = st[ci], y = sh.b0 * x + s[0]; s[0] = sh.b1 * x - sh.a1 * y + s[1]; s[1] = sh.b2 * x - sh.a2 * y;
      var z = hp.b0 * y + s[2]; s[2] = hp.b1 * y - hp.a1 * z + s[3]; s[3] = hp.b2 * y - hp.a2 * z;
      return z;
    }
    return {
      push: function (l, r, from, to) {                // l, r — каналы (r может совпадать с l), берём сэмплы from..to
        for (var i = from; i < to; i++) {
          var a = run(0, l[i]), b = run(1, r[i]);
          acc += a * a + b * b;
          if (++cnt >= subN) { subs.push(acc / cnt); acc = 0; cnt = 0; }
        }
      },
      result: function () {
        if (cnt > subN / 2 || !subs.length) { if (cnt) subs.push(acc / cnt); acc = 0; cnt = 0; }
        var blocks = [], i, j, m;
        if (subs.length < 4) { m = 0; for (i = 0; i < subs.length; i++) m += subs[i]; blocks.push(m / Math.max(1, subs.length)); }
        else for (i = 0; i + 4 <= subs.length; i++) { m = 0; for (j = 0; j < 4; j++) m += subs[i + j]; blocks.push(m / 4); }
        function lu(ms) { return -0.691 + 10 * Math.log10(ms); }
        var abs = blocks.filter(function (v) { return v > 0 && lu(v) > -70; });
        if (!abs.length) return -Infinity;
        var mean = abs.reduce(function (p, v) { return p + v; }, 0) / abs.length, thr = lu(mean) - 10;
        var rel = abs.filter(function (v) { return lu(v) > thr; });
        if (!rel.length) return -Infinity;
        return lu(rel.reduce(function (p, v) { return p + v; }, 0) / rel.length);
      }
    };
  };
  AV.LUFS_TARGET = -14;                                // как у YouTube и большинства соцсетей

  /* Голос с микрофона: накладывается с секунды vo.start результата; звук ролика на это время можно приглушить. */
  function mixVoice(o, data, n, pos) {
    var vo = o.voice, L = vo.l.length, st = Math.round(vo.start * 48000), duck = o.vDuckG == null ? 1 : o.vDuckG, target = 1;
    if (vo.duck) {
      var sum = 0, cnt = 0;
      for (var q = 0; q < n; q += 4) { var ix = pos + q - st; if (ix >= 0 && ix < L) { sum += vo.l[ix] * vo.l[ix]; cnt++; } }
      target = cnt && Math.sqrt(sum / cnt) * vo.vol > 0.01 ? 0.25 : 1;
    }
    for (var k = 0; k < n; k++) {
      if (vo.duck) duck += (target - duck) * (target < duck ? 0.002 : 0.00008);
      var i = pos + k - st, a = data[k] * (vo.duck ? duck : 1), b = data[n + k] * (vo.duck ? duck : 1);
      if (i >= 0 && i < L) { a += vo.l[i] * vo.vol; b += vo.r[i] * vo.vol; }
      data[k] = a > 1 ? 1 : a < -1 ? -1 : a; data[n + k] = b > 1 ? 1 : b < -1 ? -1 : b;
    }
    o.vDuckG = duck;
  }

  /* Музыка поверх голоса. Если включено приглушение, музыка тише там, где слышен голос ролика:
     уровень голоса считаем по блоку, плавно (быстро вниз, медленно вверх) меняем усиление музыки. */
  function mixMusic(o, data, n, pos, outDur) {
    var mu = o.music, L = mu.l.length, duck = o.duckG == null ? 1 : o.duckG, target = 1;
    if (mu.duck) {
      var sum = 0; for (var q = 0; q < n; q += 4) sum += data[q] * data[q];
      var rms = Math.sqrt(sum / Math.ceil(n / 4)); target = rms > 0.012 ? 0.22 : 1;
    }
    for (var k = 0; k < n; k++) {
      var p = pos + k;
      if (mu.duck) duck += (target - duck) * (target < duck ? 0.002 : 0.00006);
      if (p >= L && !mu.loop) continue;
      var i = p % L, tt = p / 48000, g = mu.vol * (mu.duck ? duck : 1);
      if (o.fadeIn > 0 && tt < o.fadeIn) g *= tt / o.fadeIn;
      if (o.fadeOut > 0 && outDur - tt < o.fadeOut) g *= Math.max(0, (outDur - tt) / o.fadeOut);
      var a = data[k] + mu.l[i] * g, b = data[n + k] + mu.r[i] * g;
      data[k] = a > 1 ? 1 : a < -1 ? -1 : a; data[n + k] = b > 1 ? 1 : b < -1 ? -1 : b;
    }
    o.duckG = duck;
  }

  /* Короткие звуки (переход, появление наклейки): складываем с общим звуком в нужных местах результата */
  function mixSfx(o, data, n, pos) {
    for (var e = 0; e < o.sfxEv.length; e++) {
      var ev = o.sfxEv[e], s0 = Math.round(ev.at * 48000), b = ev.buf;
      if (pos + n <= s0 || pos >= s0 + b.length) continue;
      for (var k = Math.max(0, s0 - pos); k < n && pos + k - s0 < b.length; k++) {
        var v = b[pos + k - s0] * ev.gain, a = data[k] + v, c = data[n + k] + v;
        data[k] = a > 1 ? 1 : a < -1 ? -1 : a; data[n + k] = c > 1 ? 1 : c < -1 ? -1 : c;
      }
    }
  }

  /* Звук одного отрезка: вырезаем, меняем скорость, громкость, затухание, приводим к 48 кГц стерео, кодируем кусками.
     au = null → тишина нужной длины. Звук читается подряд небольшими блоками, поэтому длинные ролики не требуют памяти. */
  async function makeSegAudio(aenc, getErr, au, g, segOut, off, o, outDur, speed, allSegs) {
    var SR = 48000, CH = 4096, len = Math.max(1, Math.round(segOut * SR)), gain = Math.max(0, o.vol);
    var sr = au ? au.sr : SR, s0 = Math.max(0, Math.floor(g.start * sr)), s1 = Math.floor(g.end * sr);
    if (au && o.norm) {
      /* Громкость меряем один раз на весь исходный файл по всем его кускам и применяем одно усиление: иначе после вырезов
         тихие и громкие куски одного ролика получили бы разное усиление. Пик ограничивает усиление, чтобы не было перегруза. */
      o.normGain = o.normGain || new Map();
      if (!o.normGain.has(g.file)) {
        var peak = 0, blk, meter = AV.lufsMeter(sr), sibs = (allSegs || [g]).filter(function (x) { return x.file === g.file; });
        for (var si = 0; si < sibs.length; si++) {
          var q0 = Math.max(0, Math.floor(sibs[si].start * sr)), q1 = Math.floor(sibs[si].end * sr), rd = au.open(sibs[si].start);
          try {
            while ((blk = await rd.next())) {
              if (o.signal.aborted) throw abortErr();
              if (blk.pos >= q1) break;
              for (var cc = 0; cc < blk.ch.length; cc++) {
                var d = blk.ch[cc], from = Math.max(0, q0 - blk.pos), to = Math.min(d.length, q1 - blk.pos);
                for (var p = from; p < to; p += 2) { var v = d[p] < 0 ? -d[p] : d[p]; if (v > peak) peak = v; }
              }
              var fl = Math.max(0, q0 - blk.pos), tl = Math.min(blk.ch[0].length, q1 - blk.pos);
              if (tl > fl) meter.push(blk.ch[0], blk.ch[Math.min(1, blk.ch.length - 1)], fl, tl);
            }
          } finally { rd.close(); }
        }
        var lufs = meter.result();
        o.normGain.set(g.file, isFinite(lufs) && peak > 0.001 ? Math.min(10, Math.pow(10, (AV.LUFS_TARGET - lufs) / 20), 0.95 / peak) : 1);
      }
      gain *= o.normGain.get(g.file);
    }
    var reader = au ? au.open(g.start) : null, blocks = [], bi = 0, rend = false;
    if (reader && g.rev) {                               // реверс: читаем отрезок целиком (его длину ограничивает приложение) и переворачиваем
      var RL = new Float32Array(Math.max(1, s1 - s0)), RR = new Float32Array(Math.max(1, s1 - s0)), rb;
      try {
        while ((rb = await reader.next())) {
          if (o.signal.aborted) throw abortErr();
          if (rb.pos >= s1) break;
          for (var rc = 0; rc < 2; rc++) {
            var src = rb.ch[Math.min(rc, rb.ch.length - 1)], dst = rc ? RR : RL;
            for (var rp = Math.max(0, s0 - rb.pos); rp < src.length && rb.pos + rp < s1; rp++) dst[rb.pos + rp - s0] = src[rp];
          }
        }
      } finally { reader.close(); }
      RL.reverse(); RR.reverse();
      var gaveRev = false;
      reader = { next: async function () { if (gaveRev) return null; gaveRev = true; return { pos: s0, ch: [RL, RR] }; }, close: function () { /* ничего */ } };
    }
    async function ensure(upTo) {                      // подгружаем блоки, пока не покроем сэмпл upTo
      while (!rend) {
        var last = blocks[blocks.length - 1];
        if (last && last.pos + last.ch[0].length > upTo) return;
        var b = await reader.next();
        if (!b) { rend = true; return; }
        blocks.push({ pos: b.pos, len: b.ch[0].length, ch: b.ch });
      }
    }
    function get(c, i) {
      for (var k = Math.max(0, bi - 1); k < blocks.length; k++) {
        var b = blocks[k];
        if (i < b.pos) return 0;
        if (i < b.pos + b.len) { bi = k; return b.ch[Math.min(c, b.ch.length - 1)][i - b.pos]; }
      }
      return 0;
    }
    var step = (sr / SR) * speed, done = 0;            // step: сколько входных сэмплов на один выходной
    return {
      len: len,
      close: function () { if (reader) { try { reader.close(); } catch (e) { /* ничего */ } reader = null; } },
      /* кодирует звук до сэмпла upTo этого отрезка (вместе с кадрами, чтобы muxer не копил видео в памяти) */
      feed: async function (upTo) {
        upTo = Math.min(len, upTo);
        while (done < upTo) {
          if (o.signal.aborted) throw abortErr();
          if (getErr()) throw getErr();
          var j0 = done, n = Math.min(CH, len - j0), data = new Float32Array(n * 2);
          if (reader) {
            var posA = s0 + j0 * step;
            while (blocks.length > 2 && blocks[0].pos + blocks[0].len < posA - 4) { blocks.shift(); bi = Math.max(0, bi - 1); }
            await ensure(Math.ceil(s0 + (j0 + n) * step) + 2);
            for (var ch = 0; ch < 2; ch++) {
              var base = ch * n;
              bi = 0;                                  // каждый канал читаем с начала окна
              for (var k = 0; k < n; k++) {
                var j = j0 + k, gg = gain, tt = (off + j) / SR;
                if (o.fadeIn > 0 && tt < o.fadeIn) gg *= tt / o.fadeIn;
                if (o.fadeOut > 0 && outDur - tt < o.fadeOut) gg *= Math.max(0, (outDur - tt) / o.fadeOut);
                var pos = s0 + j * step, i0 = Math.floor(pos), a = get(ch, i0), b = get(ch, i0 + 1);
                if (g.vol && g.vol.length) gg *= AV.volAt(g.vol, pos / sr);
                if (g.trInD > 0 && j / SR < g.trInD) gg *= j / SR / g.trInD;
                if (g.trOutD > 0 && (len - j) / SR < g.trOutD) gg *= Math.max(0, (len - j) / SR / g.trOutD);
                var sv = (a + (b - a) * (pos - i0)) * gg;
                data[base + k] = sv > 1 ? 1 : sv < -1 ? -1 : sv;
              }
            }
          }
          if (o.dn) for (var dc = 0; dc < 2; dc++) o.dn[dc].process(data.subarray(dc * n, (dc + 1) * n));
          if (o.voice) mixVoice(o, data, n, off + j0);
          if (o.music) mixMusic(o, data, n, off + j0, outDur);
          if (o.sfxEv && o.sfxEv.length) mixSfx(o, data, n, off + j0);
          var ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((off + j0) / SR) * 1e6), data: data });
          aenc.encode(ad);
          ad.close();
          done += n;
          while (aenc.encodeQueueSize > 20) await wait(2);
        }
        if (done >= len && reader) { reader.close(); reader = null; }
      }
    };
  }

  /* Запасной путь: запись в реальном времени через MediaRecorder */
  AV.exportRealtime = function (o) {
    return new Promise(function (resolve, reject) {
      if (typeof MediaRecorder === 'undefined') { reject(new Error('Браузер не умеет записывать видео (нет MediaRecorder).')); return; }
      var video = o.video, speed = o.speed || 1;
      var outDur = (o.end - o.start) / speed;
      var r = Object.assign({}, o.r, { outDur: outDur, fadeIn: o.fadeIn, fadeOut: o.fadeOut });
      var canvas = document.createElement('canvas');
      canvas.width = o.W; canvas.height = o.H;
      var ctx = canvas.getContext('2d', { alpha: false });
      var stream = canvas.captureStream(Math.min(o.fps, 60));
      var warnings = ['Записано в реальном времени: громкость и затухание звука не применяются.'];
      if (o.fps > 60) warnings.push('В этом режиме частота кадров не выше 60.');
      if (o.music) warnings.push('Музыка в этом режиме не добавлена.');
      if (o.voice || o.pip) warnings.push('Голос и картинка в картинке в этом режиме не добавлены.');
      var prevRate = video.playbackRate;

      if (!o.mute) {
        try {
          var cs = video.captureStream || video.mozCaptureStream;
          var tr = cs.call(video).getAudioTracks();
          if (tr.length) stream.addTrack(tr[0]); else warnings.push('Звук не удалось захватить.');
        } catch (e) { warnings.push('Звук не удалось захватить — видео без звука.'); }
      }
      var mimes = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      var mime = '';
      for (var i = 0; i < mimes.length; i++) { if (MediaRecorder.isTypeSupported(mimes[i])) { mime = mimes[i]; break; } }
      var rec;
      try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: o.bitrate } : {}); } catch (e2) { reject(e2); return; }
      var parts = [], finished = false, stopFrames = null;

      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) parts.push(ev.data); };
      rec.onerror = function (ev) { cleanup(); reject((ev && ev.error) || new Error('Ошибка записи')); };
      rec.onstop = function () {
        cleanup();
        if (o.signal.aborted) { reject(abortErr()); return; }
        var type = rec.mimeType || mime || 'video/webm';
        resolve({ blob: new Blob(parts, { type: type }), ext: type.indexOf('mp4') !== -1 ? 'mp4' : 'webm', warnings: warnings, streamed: false });
      };
      function cleanup() {
        if (stopFrames) stopFrames();
        video.removeEventListener('ended', stop);
        o.signal.removeEventListener('abort', stop);
        video.pause();
        video.playbackRate = prevRate;
      }
      function stop() {
        if (finished) return;
        finished = true;
        if (rec.state !== 'inactive') rec.stop();
      }
      o.signal.addEventListener('abort', stop);
      video.addEventListener('ended', stop);

      seekTo(video, o.start).then(function () {
        video.playbackRate = speed;
        var draw = function (t) { AV.renderAt(ctx, o.W, o.H, video, r, t, (t - o.start) / speed); };
        draw(o.start);
        stopFrames = AV.onVideoFrame(video, function (t) {
          draw(t);
          var frac = Math.min(1, Math.max(0, (t - o.start) / (o.end - o.start)));
          o.onProgress(frac, 'Запись в реальном времени: ' + Math.round(frac * 100) + '%');
          if (t >= o.end - 0.03) stop();
        });
        rec.start(500);
        video.play().catch(function (e3) { stop(); reject(e3); });
      });
    });
  };
})();
