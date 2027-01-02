// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — H.265 (HEVC) без поддержки в браузере.
   Если устройство не умеет показывать HEVC, файл один раз переводится в H.264 прямо в браузере:
   кадры читает программный декодер libde265 (WebAssembly, компонент «Программный HEVC»), кодирует обычный VideoEncoder,
   звук (AAC/Opus) копируется без перекодирования. Дальше приложение работает с обычным H.264-файлом. Файл никуда не уходит. */
(function () {
  var AV = (window.AV = window.AV || {});
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* Проверяет, что это MP4/MOV с видео H.265. Возвращает описание дорожки или null. */
  AV.hevcProbe = async function (file) {
    if (!AV.looksLikeMp4(file)) return null;
    try {
      var mp = await AV.openMp4(file), tr = mp.info.videoTracks[0];
      if (!tr || !/^(hvc1|hev1)/i.test(String(tr.codec || ''))) return null;
      return { mp: mp, tr: tr };
    } catch (e) { return null; }
  };
  /* hvcC → длина поля размера + наборы параметров (VPS/SPS/PPS) в виде Annex B */
  function parseHvcc(d) {
    var lenSize = (d[21] & 3) + 1, n = d[22], p = 23, out = [], i, j;
    for (i = 0; i < n; i++) {
      var cnt = (d[p + 1] << 8) | d[p + 2]; p += 3;
      for (j = 0; j < cnt; j++) { var l = (d[p] << 8) | d[p + 1]; p += 2; out.push(d.subarray(p, p + l)); p += l; }
    }
    var tot = 0; out.forEach(function (u) { tot += 4 + u.length; });
    var buf = new Uint8Array(tot), o = 0;
    out.forEach(function (u) { buf.set([0, 0, 0, 1], o); buf.set(u, o + 4); o += 4 + u.length; });
    return { lenSize: lenSize, params: buf };
  }
  function toAnnexB(src, lenSize, params) {
    var out = [], pos = 0, tot = params ? params.length : 0;
    while (pos + lenSize <= src.length) {
      var l = 0, k;
      for (k = 0; k < lenSize; k++) l = l * 256 + src[pos + k];
      pos += lenSize;
      if (l <= 0 || pos + l > src.length) break;
      out.push(src.subarray(pos, pos + l)); pos += l; tot += 4 + l;
    }
    var buf = new Uint8Array(tot), o = 0;
    if (params) { buf.set(params, 0); o = params.length; }
    out.forEach(function (u) { buf.set([0, 0, 0, 1], o); buf.set(u, o + 4); o += 4 + u.length; });
    return buf;
  }
  function matrixName(mc) { return mc === 1 ? 'bt709' : (mc === 5 || mc === 6) ? 'smpte170m' : (mc === 9 || mc === 10) ? 'bt2020-ncl' : 'bt709'; }

  /* Переводит файл в H.264. onProgress(доля, текст). opt.cancel() → true прерывает. Возвращает File. */
  AV.hevcConvert = async function (file, onProgress, opt) {
    opt = opt || {};
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof window.Mp4Muxer === 'undefined') throw new Error('Для перевода нужен современный браузер (WebCodecs).');
    var pr = await AV.hevcProbe(file);
    if (!pr) throw new Error('Это не MP4/MOV с видео H.265.');
    var mp = pr.mp, tr = pr.tr, samples = mp.isf.getTrackSamplesInfo(tr.id);
    if (!samples || samples.length < 1) throw new Error('Кадры не найдены (файл «по частям»?).');
    var entry = mp.isf.getTrackById(tr.id).mdia.minf.stbl.stsd.entries[0], desc = AV.codecDescription(mp.m, entry);
    if (!desc) throw new Error('В файле нет описания H.265.');
    var hv = parseHvcc(desc), N = samples.length, i;
    var minCts = Infinity, maxCts = -Infinity;
    for (i = 0; i < N; i++) { if (samples[i].cts < minCts) minCts = samples[i].cts; if (samples[i].cts > maxCts) maxCts = samples[i].cts; }
    var ts0 = samples[0].timescale, fps = N > 1 && maxCts > minCts ? (N - 1) / ((maxCts - minCts) / ts0) : 30;
    fps = Math.min(120, Math.max(1, fps));
    var mx = tr.matrix ? Array.prototype.slice.call(Object.values(tr.matrix)).map(function (v) { return v / 65536; }) : [1, 0];
    var rot = ((Math.round(Math.atan2(mx[1] || 0, mx[0] === undefined ? 1 : mx[0]) / (Math.PI / 2)) * 90) % 360 + 360) % 360;
    /* Декодер выдаёт кадры в порядке декодирования (k-й кадр = k-й сэмпл файла). Порядок показа восстанавливаем сами:
       у каждого сэмпла считаем место в показе (rank) и отдаём кодировщику кадры строго по этому порядку. */
    var order = new Array(N), rank = new Array(N), idx = [];
    for (i = 0; i < N; i++) { order[i] = Math.round((samples[i].cts - minCts) / samples[i].timescale * 1e6); idx.push(i); }
    idx.sort(function (a, b) { return order[a] - order[b] || a - b; });
    idx.forEach(function (k, r) { rank[k] = r; });
    order.sort(function (a, b) { return a - b; });
    var hold = {}, nextRank = 0;
    var W = tr.video.width & ~1, H = tr.video.height & ~1;

    /* кодировщик: пробуем уровни H.264 от высокого к простому */
    var bitrate = Math.round(Math.min(60e6, Math.max(2e6, W * H * fps * 0.14))), vcfg = null, cand = ['avc1.640033', 'avc1.64002A', 'avc1.4D0033', 'avc1.4D002A', 'avc1.42E033', 'avc1.42E02A'];
    for (i = 0; i < cand.length && !vcfg; i++) {
      var c = { codec: cand[i], width: W, height: H, bitrate: bitrate, framerate: fps, avc: { format: 'avc' } };
      try { var r = await VideoEncoder.isConfigSupported(c); if (r && r.supported) vcfg = r.config || c; } catch (e) { /* дальше */ }
    }
    if (!vcfg) throw new Error('Этот браузер не умеет кодировать H.264 нужного размера.');

    /* звук: копируем AAC/Opus как есть */
    var atr = mp.info.audioTracks[0], asamp = null, aCfg = null, aOpt = null, audioNote = '';
    if (atr) {
      var acodec = String(atr.codec || '');
      var aent = mp.isf.getTrackById(atr.id).mdia.minf.stbl.stsd.entries[0];
      if (/^mp4a/i.test(acodec)) {
        var dd = aent.esds && aent.esds.esd && aent.esds.esd.descs[0] && aent.esds.esd.descs[0].descs[0];
        aCfg = { codec: acodec, sampleRate: atr.audio.sample_rate, numberOfChannels: atr.audio.channel_count };
        if (dd && dd.data && dd.data.length) aCfg.description = new Uint8Array(dd.data);
        aOpt = { codec: 'aac', sampleRate: atr.audio.sample_rate, numberOfChannels: atr.audio.channel_count };
      } else if (/^opus$/i.test(acodec)) {
        aCfg = { codec: 'opus', sampleRate: atr.audio.sample_rate, numberOfChannels: atr.audio.channel_count };
        aOpt = { codec: 'opus', sampleRate: atr.audio.sample_rate, numberOfChannels: atr.audio.channel_count };
      } else audioNote = 'Звук в формате ' + acodec + ' не переносится, его в новом файле не будет.';
      if (aCfg) asamp = mp.isf.getTrackSamplesInfo(atr.id);
    }

    var muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(), fastStart: 'in-memory', firstTimestampBehavior: 'offset',
      video: { codec: 'avc', width: W, height: H, rotation: rot },
      audio: aOpt || undefined
    });
    var worker = new Worker('js/hevc-worker.js', { type: 'module' });
    var encErr = null, enc = null, frames = 0, inflight = 0, doneFlag = false, werr = null, waiters = [], decoded = 0, kf = Math.max(1, Math.round(fps * 2)), lastPts = -1;
    function wake() { var w = waiters; waiters = []; w.forEach(function (f) { f(); }); }
    function waitEvent() { return new Promise(function (r) { waiters.push(r); setTimeout(r, 200); }); }
    function cleanup() { try { worker.postMessage({ t: 'close' }); } catch (e) { /* уже закрыт */ } setTimeout(function () { try { worker.terminate(); } catch (e) { /* уже закрыт */ } }, 300); if (enc && enc.state !== 'closed') { try { enc.close(); } catch (e) { /* уже закрыт */ } } }
    try {
      enc = new VideoEncoder({
        output: function (chunk, meta) { muxer.addVideoChunk(chunk, meta); },
        error: function (e) { encErr = e; }
      });
      enc.configure(vcfg);
      var ready = false;
      var emit = function (m, r) {
        var f = new VideoFrame(m.data, {
          format: m.fmt, codedWidth: m.w, codedHeight: m.h, timestamp: order[r], duration: Math.round(1e6 / fps),
          colorSpace: { matrix: matrixName(m.mc), fullRange: !!m.full, primaries: 'bt709', transfer: 'bt709' },
          visibleRect: { x: 0, y: 0, width: W, height: H }
        });
        enc.encode(f, { keyFrame: frames % kf === 0 }); f.close();
        frames++;
      };
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.t === 'ready') ready = true;
        else if (m.t === 'ack') inflight--;
        else if (m.t === 'done') doneFlag = true;
        else if (m.t === 'err') werr = m.msg;
        else if (m.t === 'frame') {
          try {
            hold[rank[Math.min(decoded, N - 1)]] = m; decoded++;
            while (hold[nextRank]) { emit(hold[nextRank], nextRank); delete hold[nextRank]; nextRank++; }
          } catch (x) { encErr = x; }
        }
        wake();
      };
      worker.onerror = function (e) { werr = (e && e.message) || 'Не запустился декодер H.265'; wake(); };
      worker.postMessage({ t: 'init' });
      var t0 = performance.now();
      while (!ready) { if (werr) throw new Error(werr); if (performance.now() - t0 > 20000) throw new Error('Декодер H.265 не запустился.'); await waitEvent(); }

      /* читаем кадры по порядку и отдаём декодеру */
      var win = null;
      var read = async function (off, size) {
        if (!win || off < win.start || off + size > win.start + win.buf.byteLength) win = { start: off, buf: await file.slice(off, Math.min(file.size, off + Math.max(size, 6 * 1048576))).arrayBuffer() };
        return new Uint8Array(win.buf, off - win.start, size);
      };
      for (i = 0; i < N; i++) {
        if (opt.cancel && opt.cancel()) throw new Error('Отменено.');
        if (werr) throw new Error(werr);
        if (encErr) throw encErr;
        while (inflight >= 3 || enc.encodeQueueSize > 8) { await waitEvent(); if (werr) throw new Error(werr); if (encErr) throw encErr; }
        var s = samples[i], data = await read(s.offset, s.size);
        var ab = toAnnexB(data, hv.lenSize, i === 0 || s.is_sync ? hv.params : null);
        inflight++;
        worker.postMessage({ t: 'push', data: ab.buffer, pts: Math.round((s.cts - minCts) / s.timescale * 1e6) }, [ab.buffer]);
        if (onProgress && (i % 4 === 0)) onProgress(0.9 * (i + 1) / N, 'Перевожу H.265 → H.264 (кадр ' + (i + 1) + ' из ' + N + ')');
      }
      while (inflight > 0) { await waitEvent(); if (werr) throw new Error(werr); }
      worker.postMessage({ t: 'flush' });
      while (!doneFlag) { await waitEvent(); if (werr) throw new Error(werr); if (encErr) throw encErr; }
      Object.keys(hold).map(Number).sort(function (a, b) { return a - b; }).forEach(function (r) { emit(hold[r], r); });  // если часть кадров не вышла, остаток отдаём по порядку
      hold = {};
      await enc.flush();
      if (encErr) throw encErr;
      if (!frames) throw new Error('Декодер H.265 не выдал ни одного кадра.');

      /* звук без перекодирования */
      if (asamp && asamp.length) {
        for (i = 0; i < asamp.length; i++) {
          var a = asamp[i], ad = await read(a.offset, a.size);
          muxer.addAudioChunk(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(a.cts / a.timescale * 1e6), duration: Math.round(a.duration / a.timescale * 1e6), data: ad }),
            i === 0 ? { decoderConfig: aCfg } : undefined);
          if (onProgress && i % 200 === 0) onProgress(0.9 + 0.09 * i / asamp.length, 'Переношу звук');
        }
      }
      muxer.finalize();
      var blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
      var name = (file.name || 'video').replace(/\.[^.]+$/, '') + ' (H.264).mp4';
      var out = new File([blob], name, { type: 'video/mp4', lastModified: file.lastModified });
      out.hevcInfo = { frames: frames, audio: !!(asamp && asamp.length), audioNote: audioNote, w: W, h: H, fps: fps };
      return out;
    } finally { cleanup(); }
  };
})();
