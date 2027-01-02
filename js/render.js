// SPDX-License-Identifier: GPL-3.0-or-later
/* Aspect Studio Video — отрисовка кадра: поворот, заполнение полей, водяной знак, затухание.
   Один код рисует и превью, и кадры экспорта, поэтому результат совпадает с тем, что видно на экране. */
(function () {
  'use strict';
  var AV = (window.AV = window.AV || {});
  var MAX_SIDE = 3840;

  AV.PRESETS = [
    { id: '9:16', w: 9, h: 16, hint: 'Reels · TikTok · Shorts' },
    { id: '4:5', w: 4, h: 5, hint: 'Лента Instagram' },
    { id: '1:1', w: 1, h: 1, hint: 'Квадрат' },
    { id: '3:4', w: 3, h: 4, hint: 'Портрет' },
    { id: '16:9', w: 16, h: 9, hint: 'YouTube · ТВ' },
    { id: '4:3', w: 4, h: 3, hint: 'Классика' },
    { id: '21:9', w: 21, h: 9, hint: 'Кинопанорама' }
  ];
  /* Готовые сценарии: формат + размер + частота + качество одним нажатием */
  AV.SCENARIOS = [
    { id: 'reels', name: 'Reels · Shorts · TikTok', set: { rw: 9, rh: 16, short: 1080, fps: 30, quality: 0.12, mode: 'blur' } },
    { id: 'vk', name: 'Клип ВКонтакте', set: { rw: 9, rh: 16, short: 1080, fps: 30, quality: 0.12, mode: 'blur' } },
    { id: 'feed', name: 'Пост 4:5 Instagram', set: { rw: 4, rh: 5, short: 1080, fps: 30, quality: 0.12, mode: 'blur' } },
    { id: 'yt', name: 'YouTube 1080p', set: { rw: 16, rh: 9, short: 1080, fps: 30, quality: 0.2, mode: 'blur' } },
    { id: 'tg', name: 'Telegram, лёгкий файл', set: { rw: 16, rh: 9, short: 720, fps: 30, quality: 0.07, mode: 'blur' } },
    { id: 'old', name: 'Старый телефон 4:3', set: { rw: 4, rh: 3, short: 720, fps: 24, quality: 0.07, mode: 'blur' } }
  ];

  function even(n) {
    var v = Math.round(n / 2) * 2;
    return v < 2 ? 2 : v;
  }

  /* Размер выходного кадра. shortSide = 0 → «Авто»: исходник целиком, без уменьшения. */
  AV.computeSize = function (rw, rh, shortSide, srcW, srcH) {
    var ratio = rw / rh;
    var W, H;
    if (!shortSide) {
      if (srcW / srcH >= ratio) { W = srcW; H = srcW / ratio; } else { H = srcH; W = srcH * ratio; }
    } else if (ratio >= 1) {
      H = shortSide; W = shortSide * ratio;
    } else {
      W = shortSide; H = shortSide / ratio;
    }
    var m = Math.max(W, H);
    if (m > MAX_SIDE) { W = (W * MAX_SIDE) / m; H = (H * MAX_SIDE) / m; }
    return { w: even(W), h: even(H) };
  };
  AV.previewSize = function (W, H, maxLong) {
    var k = Math.min(1, maxLong / Math.max(W, H));
    return { w: even(W * k), h: even(H * k) };
  };

  /* ---------- Поворот и отражение ---------- */
  var orient = null;
  var orientCtx = null;
  /* Возвращает { src, sw, sh }: либо само видео, либо холст с повёрнутым кадром */
  AV.getOriented = function (video, rot, fh, fv) {
    var vw = video.videoWidth || video.width, vh = video.videoHeight || video.height;
    if (!rot && !fh && !fv) return { src: video, sw: vw, sh: vh };
    var swap = rot === 90 || rot === 270;
    var ow = swap ? vh : vw, oh = swap ? vw : vh;
    if (!orient) { orient = document.createElement('canvas'); orientCtx = orient.getContext('2d', { alpha: false }); }
    if (orient.width !== ow || orient.height !== oh) { orient.width = ow; orient.height = oh; }
    orientCtx.save();
    orientCtx.translate(ow / 2, oh / 2);
    orientCtx.scale(fh ? -1 : 1, fv ? -1 : 1);
    orientCtx.rotate((rot * Math.PI) / 180);
    orientCtx.drawImage(video, -vw / 2, -vh / 2, vw, vh);
    orientCtx.restore();
    return { src: orient, sw: ow, sh: oh };
  };
  AV.orientedSize = function (vw, vh, rot) {
    return rot === 90 || rot === 270 ? { w: vh, h: vw } : { w: vw, h: vh };
  };

  /* ---------- Фон ---------- */
  var tiny = null, tinyCtx = null, mid = null, midCtx = null;
  function drawBlurBackground(ctx, W, H, src, sw, sh, x, y, dw, dh) {
    if (!tiny) {
      tiny = document.createElement('canvas'); tinyCtx = tiny.getContext('2d');
      mid = document.createElement('canvas'); midCtx = mid.getContext('2d');
    }
    var tw = 32, th = Math.max(2, Math.round((tw * H) / W));
    tiny.width = tw; tiny.height = th;
    var k = Math.max(tw / sw, th / sh), dw = sw * k, dh = sh * k;
    tinyCtx.imageSmoothingEnabled = true; tinyCtx.imageSmoothingQuality = 'high';
    tinyCtx.drawImage(src, (tw - dw) / 2, (th - dh) / 2, dw, dh);
    mid.width = tw * 6; mid.height = th * 6;
    midCtx.imageSmoothingEnabled = true; midCtx.imageSmoothingQuality = 'low';
    midCtx.drawImage(tiny, 0, 0, mid.width, mid.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';       // фон и так размытый: «high» тут только тормозит (в 10 раз)
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    /* Фон нужен только там, где кадр его не закрывает: рисуем полосы сверху, снизу, слева и справа (с запасом в 1 px под кадр),
       а не весь холст. Это почти вдвое меньше закрашенных пикселей на каждом кадре. */
    var bands = [];
    if (x == null) bands.push([0, 0, W, H]);
    else {
      var x0 = Math.max(0, Math.floor(x) + 1), x1 = Math.min(W, Math.ceil(x + dw) - 1), y0 = Math.max(0, Math.floor(y) + 1), y1 = Math.min(H, Math.ceil(y + dh) - 1);
      if (x1 <= x0 || y1 <= y0) bands.push([0, 0, W, H]);
      else {
        if (y0 > 1) bands.push([0, 0, W, y0]);
        if (y1 < H - 1) bands.push([0, y1, W, H - y1]);
        if (x0 > 1) bands.push([0, y0, x0, y1 - y0]);
        if (x1 < W - 1) bands.push([x1, y0, W - x1, y1 - y0]);
      }
    }
    var kx = mid.width / W, ky = mid.height / H;
    for (var i = 0; i < bands.length; i++) {
      var b = bands[i];
      ctx.drawImage(mid, b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky, b[0], b[1], b[2], b[3]);
      ctx.fillRect(b[0], b[1], b[2], b[3]);
    }
  }
  /* Зеркальное продолжение краёв: за границами кадра рисуются отражённые копии самого видео */
  function drawMirrorBackground(ctx, W, H, src, sw, sh, x, y, dw, dh) {
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = dw / sw >= 0.5 ? 'low' : 'high';
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    var i, cx;
    if (dw < W - 1) {
      for (i = 1; x - i * dw > -dw; i++) {          // слева
        cx = x - i * dw;
        ctx.save();
        if (i % 2) { ctx.translate(cx + dw, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, y, dw, dh); }
        else ctx.drawImage(src, cx, y, dw, dh);
        ctx.restore();
      }
      for (i = 1; x + i * dw < W; i++) {            // справа
        cx = x + i * dw;
        ctx.save();
        if (i % 2) { ctx.translate(cx + dw, 0); ctx.scale(-1, 1); ctx.drawImage(src, 0, y, dw, dh); }
        else ctx.drawImage(src, cx, y, dw, dh);
        ctx.restore();
      }
    }
    if (dh < H - 1) {
      for (i = 1; y - i * dh > -dh; i++) {          // сверху
        var cy = y - i * dh;
        ctx.save();
        if (i % 2) { ctx.translate(0, cy + dh); ctx.scale(1, -1); ctx.drawImage(src, x, 0, dw, dh); }
        else ctx.drawImage(src, x, cy, dw, dh);
        ctx.restore();
      }
      for (i = 1; y + i * dh < H; i++) {            // снизу
        var cy2 = y + i * dh;
        ctx.save();
        if (i % 2) { ctx.translate(0, cy2 + dh); ctx.scale(1, -1); ctx.drawImage(src, x, 0, dw, dh); }
        else ctx.drawImage(src, x, cy2, dw, dh);
        ctx.restore();
      }
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, W, H);
  }

  /* «Умный» фон: поле продолжает цвета самого края кадра (как лёгкая подсветка), а к краю экрана темнеет.
     Берём тонкую полоску у края уменьшенной копии кадра и растягиваем её на поле: без чтения пикселей, поэтому быстро. */
  var smart = null, smartCtx = null;
  function drawSmartBackground(ctx, W, H, src, x, y, dw, dh) {
    if (!smart) { smart = document.createElement('canvas'); smart.width = 32; smart.height = 32; smartCtx = smart.getContext('2d'); }
    smartCtx.imageSmoothingEnabled = true; smartCtx.imageSmoothingQuality = 'high';
    smartCtx.drawImage(src, 0, 0, 32, 32);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    var g;
    if (y > 1) {                                                   // поля сверху и снизу
      ctx.drawImage(smart, 0, 0, 32, 1, 0, 0, W, y + 1);
      ctx.drawImage(smart, 0, 31, 32, 1, 0, y + dh - 1, W, H - y - dh + 1);
      g = ctx.createLinearGradient(0, 0, 0, y); g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, y + 1);
      g = ctx.createLinearGradient(0, H, 0, y + dh); g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, y + dh - 1, W, H - y - dh + 1);
    }
    if (x > 1) {                                                   // поля слева и справа
      ctx.drawImage(smart, 0, 0, 1, 32, 0, 0, x + 1, H);
      ctx.drawImage(smart, 31, 0, 1, 32, x + dw - 1, 0, W - x - dw + 1, H);
      g = ctx.createLinearGradient(0, 0, x, 0); g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, x + 1, H);
      g = ctx.createLinearGradient(W, 0, x + dw, 0); g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(x + dw - 1, 0, W - x - dw + 1, H);
    }
  }

  /* o: { mode: 'blur'|'mirror'|'color'|'smart'|'crop', color, focus: {x,y}|null } */
  /* Кадр видео сначала копируется на маленький холст исходного размера, а уже с него масштабируется на большой холст.
     Масштабировать прямо с элемента <video> заметно медленнее: на каждое обращение браузер заново готовит кадр. */
  var still = null, stillCtx = null;
  AV.stillOf = function (src, sw, sh) {
    if (typeof HTMLVideoElement === 'undefined' || !(src instanceof HTMLVideoElement)) return src;
    if (!still) { still = document.createElement('canvas'); stillCtx = still.getContext('2d', { alpha: false }); }
    if (still.width !== sw || still.height !== sh) { still.width = sw; still.height = sh; }
    stillCtx.drawImage(src, 0, 0, sw, sh);
    return still;
  };
  AV.drawFrame = function (ctx, W, H, src, sw, sh, o) {
    var mode = (o && o.mode) || 'blur';
    if (!sw || !sh) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return; }
    src = AV.stillOf(src, sw, sh);
    var k, dw, dh, x, y;
    if (mode === 'crop') {
      k = Math.max(W / sw, H / sh) * Math.max(1, (o && o.zoom) || 1);
      dw = sw * k; dh = sh * k;
      var fx = o && o.focus ? o.focus.x : 0.5, fy = o && o.focus ? o.focus.y : 0.5;
      x = Math.min(0, Math.max(W - dw, W / 2 - fx * dw));
      y = Math.min(0, Math.max(H - dh, H / 2 - fy * dh));
    } else {
      k = Math.min(W / sw, H / sh);
      dw = sw * k; dh = sh * k;
      x = (W - dw) / 2; y = (H - dh) / 2;
      if (mode === 'color') { ctx.fillStyle = (o && o.color) || '#000000'; ctx.fillRect(0, 0, W, H); }
      else if (mode === 'mirror') drawMirrorBackground(ctx, W, H, src, sw, sh, x, y, dw, dh);
      else if (mode === 'smart') drawSmartBackground(ctx, W, H, src, x, y, dw, dh);
      else drawBlurBackground(ctx, W, H, src, sw, sh, x, y, dw, dh);
    }
    /* «high» нужен, когда кадр уменьшается больше чем вдвое (иначе рябь). При увеличении и небольшом уменьшении хватает обычной
       билинейной выборки: на устройствах без ускорения холста она в 4–10 раз быстрее, а разницы глазом почти нет. */
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = dw / sw >= 0.5 ? 'low' : 'high';
    ctx.drawImage(src, x, y, dw, dh);
    AV.layout = { x: x, y: y, dw: dw, dh: dh, W: W, H: H };   // нужно, чтобы по нажатию на превью понять, какая это точка исходного кадра
  };

  /* ---------- Водяной знак ---------- */
  function isDark(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return false;
    var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b < 110;
  }
  /* wm: { on, type, text, color, shadow, opacity, size, pos, margin, angle, when, sec }, img — готовая картинка знака */
  AV.drawWatermark = function (ctx, W, H, wm, img, t) {
    if (!wm || !wm.on) return;
    if (wm.when === 'first' && t > wm.sec) return;
    var short = Math.min(W, H), px = Math.max(8, short * (wm.size / 100)), m = short * (wm.margin / 100);
    var isImg = wm.type === 'image';
    if (isImg && !(img && img.width)) return;
    if (!isImg && !String(wm.text || '').trim()) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, wm.opacity / 100));
    var tw, th;
    if (isImg) {
      tw = Math.min(W * 0.9, short * (wm.size / 100) * 6); th = tw * (img.height / img.width);
    } else {
      ctx.font = '700 ' + px + 'px "Roboto Flex", system-ui, sans-serif';
      tw = ctx.measureText(wm.text).width; th = px;
      ctx.fillStyle = wm.color;
      if (wm.shadow) {
        ctx.shadowColor = isDark(wm.color) ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.6)';
        ctx.shadowBlur = px * 0.18; ctx.shadowOffsetY = px * 0.04;
      }
      ctx.textBaseline = 'middle';
    }
    var put = function (x, y) {            // x, y — левый верхний угол знака
      if (isImg) ctx.drawImage(img, x, y, tw, th);
      else ctx.fillText(wm.text, x, y + th / 2);
    };
    if (wm.pos === 'tile') {
      var diag = Math.sqrt(W * W + H * H), sx = tw * 1.7, sy = th * 3.2;
      ctx.translate(W / 2, H / 2);
      ctx.rotate((wm.angle * Math.PI) / 180);
      var row = 0;
      for (var yy = -diag / 2; yy < diag / 2; yy += sy, row++) {
        for (var xx = -diag / 2 + (row % 2 ? sx / 2 : 0); xx < diag / 2; xx += sx) put(xx, yy);
      }
    } else {
      var p = wm.pos || 'br', x, y;
      x = p.indexOf('l') >= 0 ? m : p.indexOf('r') >= 0 ? W - m - tw : (W - tw) / 2;
      y = p.indexOf('t') >= 0 ? m : p.indexOf('b') >= 0 ? H - m - th : (H - th) / 2;
      if (p === 'c') { x = (W - tw) / 2; y = (H - th) / 2; }
      put(x, y);
    }
    ctx.restore();
  };

  /* ---------- Кадр целиком ---------- */
  /* r: { rot, fh, fv, mode, color, focusAt(tSrc)->{x,y}|null, wm, wmImg, fadeIn, fadeOut, outDur }
     tSrc — время в исходнике, tOut — время в результате (с учётом скорости). */
  /* ---------- Стабилизация: сдвиг и небольшое увеличение, чтобы спрятать края ---------- */
  var stabCv = null, stabCtx = null;
  AV.stabAt = function (st, t) {
    var tr = st.track, n = tr.length - 1;
    if (!n) return { dx: tr[0].dx, dy: tr[0].dy };
    if (t <= tr[0].t) return { dx: tr[0].dx, dy: tr[0].dy };
    if (t >= tr[n].t) return { dx: tr[n].dx, dy: tr[n].dy };
    var lo = 0, hi = n;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (tr[m].t <= t) lo = m; else hi = m; }
    var a = tr[lo], b = tr[hi], k = (t - a.t) / (b.t - a.t || 1);
    return { dx: a.dx + (b.dx - a.dx) * k, dy: a.dy + (b.dy - a.dy) * k };
  };
  function applyStab(o, d, zoom) {
    if (!stabCv) { stabCv = document.createElement('canvas'); stabCtx = stabCv.getContext('2d', { alpha: false }); }
    if (stabCv.width !== o.sw || stabCv.height !== o.sh) { stabCv.width = o.sw; stabCv.height = o.sh; }
    stabCtx.save();
    stabCtx.translate(o.sw / 2 + d.dx * o.sw, o.sh / 2 + d.dy * o.sh);
    stabCtx.scale(zoom, zoom);
    stabCtx.drawImage(o.src, -o.sw / 2, -o.sh / 2, o.sw, o.sh);
    stabCtx.restore();
    return { src: stabCv, sw: o.sw, sh: o.sh };
  }

  /* ---------- Титры ---------- */
  function wrapLines(ctx, text, maxW) {
    var out = [];
    String(text).split('\n').forEach(function (par) {
      var words = par.split(/\s+/).filter(Boolean), line = '';
      if (!words.length) { out.push(''); return; }
      words.forEach(function (w) {
        var test = line ? line + ' ' + w : w;
        if (line && ctx.measureText(test).width > maxW) { out.push(line); line = w; } else line = test;
      });
      out.push(line);
    });
    return out;
  }
  /* caps: [{text,start,end}] в секундах исходника;
     st: { pos: 'top'|'mid'|'bot', size, color, box, look: 'classic'|'shadow'|'karaoke', font: 'sans'|'serif'|'mono', hi }
     «karaoke»: слово, которое звучит сейчас, подсвечивается. Время слов делится по длине слов внутри подписи (точных меток слов у подписей нет). */
  var EMO = ', "AV Emoji"';
  var FONTS = { sans: '"Roboto Flex", "Noto Sans"' + EMO + ', system-ui, sans-serif', serif: 'Georgia, "Times New Roman", "Noto Sans"' + EMO + ', serif', mono: 'ui-monospace, "Roboto Mono", Menlo, Consolas, "Noto Sans"' + EMO + ', monospace',
    montserrat: '"Montserrat", "Noto Sans"' + EMO + ', sans-serif', oswald: '"Oswald", "Noto Sans"' + EMO + ', sans-serif', playfair: '"Playfair Display", "Noto Sans"' + EMO + ', serif',
    russo: '"Russo One", "Noto Sans"' + EMO + ', sans-serif', pacifico: '"Pacifico", "Noto Sans"' + EMO + ', cursive', caveat: '"Caveat", "Noto Sans"' + EMO + ', cursive' };
  function wordTimes(cues, t) {                         // для каждого слова: подсвечено ли сейчас и уже ли прозвучало
    var out = [];
    cues.forEach(function (c) {
      var ws = String(c.text).split(/\s+/).filter(Boolean), tot = 0, i;
      ws.forEach(function (w) { tot += w.length + 1; });
      var acc = 0, dur = c.end - c.start;
      ws.forEach(function (w, k) {
        var a = c.start + dur * acc / tot; acc += w.length + 1; var b = c.start + dur * acc / tot;
        out.push(t >= a && t < b ? 1 : t >= b ? 2 : 0);
      });
    });
    return out;
  }
  AV.drawCaptions = function (ctx, W, H, caps, st, t) {
    if (!caps || !caps.length) return;
    var texts = [], cues = [];
    for (var i = 0; i < caps.length; i++) if (t >= caps[i].start && t < caps[i].end && String(caps[i].text).trim()) { texts.push(caps[i].text); cues.push(caps[i]); }
    if (!texts.length) return;
    if (st.spk && typeof cues[0].spk === 'number' && AV.SPK_COLORS) st = Object.assign({}, st, { color: AV.SPK_COLORS[cues[0].spk % AV.SPK_COLORS.length] });
    if (AV.fontNeed) AV.fontNeed(texts, st.font);
    var short = Math.min(W, H), px = Math.max(10, short * (st.size / 100)), lh = px * 1.28, look = st.look || 'classic';
    ctx.save();
    ctx.font = '700 ' + px + 'px ' + (FONTS[st.font] || FONTS.sans);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var lines = wrapLines(ctx, texts.join('\n'), W * 0.88), bh = lines.length * lh;
    var top = st.pos === 'top' ? H * 0.08 : st.pos === 'mid' ? (H - bh) / 2 : H * 0.9 - bh;
    if (st.box) {
      var bw = 0; lines.forEach(function (l) { bw = Math.max(bw, ctx.measureText(l).width); });
      var pad = px * 0.35, rx = W / 2 - bw / 2 - pad, ry = top - pad * 0.6, rw = bw + pad * 2, rh = bh + pad * 1.2, rr = px * 0.3;
      ctx.fillStyle = 'rgba(0,0,0,0.62)';
      ctx.beginPath(); ctx.moveTo(rx + rr, ry); ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr); ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
      ctx.arcTo(rx, ry + rh, rx, ry, rr); ctx.arcTo(rx, ry, rx + rw, ry, rr); ctx.closePath(); ctx.fill();
    }
    ctx.lineJoin = 'round';
    var wt = look === 'karaoke' ? wordTimes(cues, t) : null, wi = 0, space = ctx.measureText(' ').width;
    lines.forEach(function (l, i) {
      var y = top + lh * i + lh / 2;
      if (look === 'karaoke' && l) {
        var ws = l.split(' '), total = ctx.measureText(l).width, x = W / 2 - total / 2;
        ctx.textAlign = 'left';
        ws.forEach(function (w) {
          var state = wt[wi++] || 0, ww = ctx.measureText(w).width;
          if (!st.box) { ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = px * 0.14; ctx.strokeText(w, x, y); }
          ctx.fillStyle = state === 1 ? (st.hi || '#ffd54a') : st.color; ctx.globalAlpha = state === 0 ? 0.62 : 1;
          ctx.fillText(w, x, y); ctx.globalAlpha = 1; x += ww + space;
        });
        ctx.textAlign = 'center';
      } else if (look === 'shadow') {
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = px * 0.28; ctx.shadowOffsetY = px * 0.06;
        ctx.fillStyle = st.color; ctx.fillText(l, W / 2, y); ctx.fillText(l, W / 2, y); ctx.restore();
      } else {
        ctx.fillStyle = st.color; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = px * 0.14;
        if (!st.box) ctx.strokeText(l, W / 2, y);
        ctx.fillText(l, W / 2, y);
      }
    });
    ctx.restore();
  };

  /* ---------- Кадр целиком ---------- */
  /* r: { rot, fh, fv, mode, color, focusAt(tSrc)->{x,y}|null, stab: {track, zoom}|null, caps, capStyle, wm, wmImg, fadeIn, fadeOut, outDur }
     tSrc — время в исходнике, tOut — время в результате (с учётом скорости и склейки). */
  /* Наклейки поверх видео: стрелка, рамка, смайл. m = { type, x, y, s, rot, color, emo, start, end }: x, y и s в долях кадра,
     start и end в секундах исходника (как у подписей). */
  AV.MARK_EMOJI = ['😀', '😍', '🔥', '👍', '❤️', '⭐', '😂', '🎉', '😁', '🤣', '😊', '🥰', '😘', '😎', '🤩', '🥳', '🤔', '😮', '😱', '😭', '😡', '🥺', '😴', '👎', '👏', '🙏', '💪', '👋', '✌️', '💔', '✨', '🎁', '💯', '🚀', '🌈', '🌟', '💥', '💡', '👀', '🙈', '🎂', '🍕', '⚡', '🏆'];
  function mkCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  /* Размытие и мозаика: область m (центр x, y; ширина w и высота h в долях кадра; s — сила) уменьшаем и растягиваем обратно
     (размытие с плавным, мозаика с резким увеличением). Без ctx.filter, он есть не везде. */
  function hideArea(ctx, W, H, m) {
    var mn = Math.min(W, H), w = Math.max(8, m.w * W), h = Math.max(8, m.h * H), x = m.x * W - w / 2, y = m.y * H - h / 2;
    var x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), x1 = Math.min(W, Math.ceil(x + w)), y1 = Math.min(H, Math.ceil(y + h)), rw = x1 - x0, rh = y1 - y0;
    if (rw < 2 || rh < 2) return;
    var blk = Math.max(4, m.s * mn * 0.12) * (m.type === 'blur' ? 1.6 : 1), sw = Math.max(1, Math.round(rw / blk)), sh = Math.max(1, Math.round(rh / blk));
    var small = mkCanvas(sw, sh), sc = small.getContext('2d'); sc.imageSmoothingEnabled = true; sc.imageSmoothingQuality = 'high';
    sc.drawImage(ctx.canvas, x0, y0, rw, rh, 0, 0, sw, sh);
    ctx.save(); ctx.beginPath();
    if (m.shape === 'oval') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 6.2832); else ctx.rect(x, y, w, h);
    ctx.clip(); ctx.imageSmoothingEnabled = m.type === 'blur'; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, sw, sh, x0, y0, rw, rh); ctx.restore();
  }
  /* pass: 'under' — только размытие и мозаика (до подписей), 'over' — остальное, без значения — всё подряд */
  AV.drawMarks = function (ctx, W, H, marks, t, pass) {
    var mn = Math.min(W, H);
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i], hide = m.type === 'blur' || m.type === 'mosaic';
      if (t < m.start || t > m.end) continue;
      if ((pass === 'under' && !hide) || (pass === 'over' && hide)) continue;
      /* анимация: появление с пружиной, пульс, качание, движение от точки к точке */
      var kk = Math.min(1, Math.max(0, (t - m.start) / Math.max(0.01, m.end - m.start))), px = m.x, py = m.y, sc = 1, al = 1, wob = 0, an = m.anim || 'none';
      if (m.type === 'blur' || m.type === 'mosaic') { if (an === 'move' && typeof m.x2 === 'number') { var e0 = kk * kk * (3 - 2 * kk); px = m.x + (m.x2 - m.x) * e0; py = m.y + (m.y2 - m.y) * e0; } hideArea(ctx, W, H, Object.assign({}, m, { x: px, y: py })); continue; }
      if (an === 'pop') { var u = Math.min(1, (t - m.start) / 0.35) - 1; sc = Math.max(0, 1 + 2.70158 * u * u * u + 1.70158 * u * u); if (m.end - t < 0.25) al = Math.max(0, (m.end - t) / 0.25); }
      else if (an === 'pulse') sc = 1 + 0.08 * Math.sin(6.2832 * 2 * (t - m.start));
      else if (an === 'shake') wob = 10 * Math.sin(6.2832 * 3 * (t - m.start));
      else if (an === 'move' && typeof m.x2 === 'number') { var e1 = kk * kk * (3 - 2 * kk); px = m.x + (m.x2 - m.x) * e1; py = m.y + (m.y2 - m.y) * e1; }
      ctx.save();
      ctx.globalAlpha = al; ctx.translate(px * W, py * H); ctx.rotate(((m.rot || 0) + wob) * Math.PI / 180); ctx.scale(sc, sc);
      var sz = m.s * mn, lw = Math.max(3, mn * 0.009);
      if (m.type === 'emoji' && m.alot && AV.lottieDraw && AV.lottieDraw(ctx, m.emo, t - m.start, sz * 1.25)) { /* анимированное эмодзи нарисовано */ }
      else if (m.type === 'emoji') {
        if (AV.fontNeed) AV.fontNeed([m.emo], null);
        ctx.font = Math.round(sz) + 'px "AV Emoji","Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(m.emo, 0, 0);
      } else {
        ctx.strokeStyle = m.color; ctx.fillStyle = m.color; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = lw * 1.5;
        if (m.type === 'frame') {
          var w = sz * 1.6, h = sz, r = Math.min(w, h) * 0.12;
          ctx.beginPath(); ctx.moveTo(-w / 2 + r, -h / 2); ctx.lineTo(w / 2 - r, -h / 2); ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
          ctx.lineTo(w / 2, h / 2 - r); ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); ctx.lineTo(-w / 2 + r, h / 2); ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
          ctx.lineTo(-w / 2, -h / 2 + r); ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2); ctx.closePath(); ctx.stroke();
        } else {                                                 // стрелка: остриё в центре метки, хвост слева
          var L = sz * 1.5, hd = sz * 0.45;
          ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(-hd * 0.6, 0); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-hd, -hd * 0.7); ctx.lineTo(-hd, hd * 0.7); ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
    }
  };

  /* Цвет: яркость, контраст, насыщенность, тепло и готовые фильтры. c = { b, c, s, w, f }.
     Считаем сами по пикселям (ctx.filter есть не везде); таблица на канал + одно смешивание с яркостью для насыщенности. */
  var GRADE_PRESETS = { bw: { s: -100, c: 8 }, sepia: { s: -30, c: 5, sepia: 1 }, vivid: { s: 35, c: 12 }, cool: { w: -25, s: -8 }, warm: { w: 22, s: -12, c: 8, b: -3 }, fade: { c: -20, b: 8, s: -22 } };
  AV.hasGrade = function (c) { return !!c && (c.b || c.c || c.s || c.w || (c.f && c.f !== 'none') || (c.lut && c.lut.amt > 0)); };
  AV.colorGrade = function (ctx, W, H, c) {
    var p = GRADE_PRESETS[c.f] || {}, b = (c.b || 0) + (p.b || 0), ct = (c.c || 0) + (p.c || 0), s = (c.s || 0) + (p.s || 0), w = (c.w || 0) + (p.w || 0);
    var C = Math.max(-100, Math.min(100, ct)) * 2.55, k = (259 * (C + 255)) / (255 * (259 - C)), add = b * 2.55, sat = Math.max(0, 1 + s / 100);
    var lr = new Uint8ClampedArray(256), lg = new Uint8ClampedArray(256), lb = new Uint8ClampedArray(256);
    for (var v = 0; v < 256; v++) {
      var base = k * (v - 128) + 128 + add;
      lr[v] = base + w * 0.8; lg[v] = base; lb[v] = base - w * 0.8;
    }
    var img = ctx.getImageData(0, 0, W, H), d = img.data, n = d.length, i, R, G, B, L;
    /* Целочисленная арифметика (доли в 1/256): на телефоне заметно быстрее, чем с дробными числами. Uint8ClampedArray сам обрезает до 0..255. */
    var satI = Math.round(sat * 256), plain = satI === 256 && !p.sepia;
    if (plain) {
      for (i = 0; i < n; i += 4) { d[i] = lr[d[i]]; d[i + 1] = lg[d[i + 1]]; d[i + 2] = lb[d[i + 2]]; }
    } else {
      for (i = 0; i < n; i += 4) {
        R = lr[d[i]]; G = lg[d[i + 1]]; B = lb[d[i + 2]];
        if (satI !== 256) { L = (77 * R + 150 * G + 29 * B) >> 8; R = L + (((R - L) * satI) >> 8); G = L + (((G - L) * satI) >> 8); B = L + (((B - L) * satI) >> 8); if (R < 0) R = 0; if (G < 0) G = 0; if (B < 0) B = 0; if (R > 255) R = 255; if (G > 255) G = 255; if (B > 255) B = 255; }
        if (p.sepia) { d[i] = (100 * R + 197 * G + 48 * B) >> 8; d[i + 1] = (89 * R + 176 * G + 43 * B) >> 8; d[i + 2] = (70 * R + 137 * G + 33 * B) >> 8; }
        else { d[i] = R; d[i + 1] = G; d[i + 2] = B; }
      }
    }
    if (c.lut && AV.lutApply) AV.lutApply(d, AV.lutGet(c.lut.id), c.lut.amt);
    ctx.putImageData(img, 0, 0);
  };
  /* Переход на стыке двух видео: p от 0 (кадр как есть) до 1 (закрыт полностью). out — уходящий кадр, иначе входящий. */
  var tmpTr = null;
  AV.applyTransition = function (ctx, W, H, type, p, out) {
    if (!(p > 0.001)) return;
    var e = p * p * (3 - 2 * p);
    if (type === 'dip' || type === 'flash') { ctx.fillStyle = (type === 'flash' ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + Math.min(1, p).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H); }
    else if (type === 'wipe') { ctx.fillStyle = '#000'; if (out) ctx.fillRect(0, 0, Math.ceil(e * W), H); else ctx.fillRect(Math.floor((1 - e) * W), 0, Math.ceil(e * W) + 1, H); }
    else if (type === 'slide') {
      if (!tmpTr) tmpTr = mkCanvas(W, H);
      if (tmpTr.width !== W || tmpTr.height !== H) { tmpTr.width = W; tmpTr.height = H; }
      var tc = tmpTr.getContext('2d'); tc.drawImage(ctx.canvas, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.drawImage(tmpTr, Math.round(out ? -e * W : e * W), 0);
    }
  };

  /* Громкость по кускам: список { start, end, gain }; вокруг куска плавные 0,12 с, чтобы не щёлкало. Куски перемножаются. */
  AV.volAt = function (vs, t) {
    var f = 1, R = 0.12;
    for (var i = 0; i < vs.length; i++) {
      var q = vs[i], w;
      if (t >= q.start && t <= q.end) w = 1;
      else if (t < q.start && t > q.start - R) w = (t - (q.start - R)) / R;
      else if (t > q.end && t < q.end + R) w = 1 - (t - q.end) / R;
      else continue;
      f *= 1 + (q.gain - 1) * w;
    }
    return f;
  };

  /* Картинка в картинке: pip = { el (видео или картинка), kind, w, h, pos, size, round, show } */
  AV.drawPip = function (ctx, W, H, p) {
    if (!p || !p.show || !p.el || !(p.w > 0)) return;
    var ar = p.w / p.h, w = p.size / 100 * W, h = w / ar;
    if (h > H * 0.5) { h = H * 0.5; w = h * ar; }
    var mg = 0.03 * Math.min(W, H), x = p.pos.charAt(1) === 'l' ? mg : W - w - mg, y = p.pos.charAt(0) === 't' ? mg : H - h - mg, rd = p.round ? Math.min(w, h) * 0.1 : 0;
    ctx.save(); ctx.beginPath();
    if (rd) { ctx.moveTo(x + rd, y); ctx.arcTo(x + w, y, x + w, y + h, rd); ctx.arcTo(x + w, y + h, x, y + h, rd); ctx.arcTo(x, y + h, x, y, rd); ctx.arcTo(x, y, x + w, y, rd); ctx.closePath(); } else ctx.rect(x, y, w, h);
    ctx.clip();
    try { ctx.drawImage(p.el, x, y, w, h); } catch (e) { /* кадр ещё не готов */ }
    ctx.restore();
    ctx.save(); ctx.lineWidth = Math.max(2, W * 0.004); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.beginPath();
    if (rd) { ctx.moveTo(x + rd, y); ctx.arcTo(x + w, y, x + w, y + h, rd); ctx.arcTo(x + w, y + h, x, y + h, rd); ctx.arcTo(x, y + h, x, y, rd); ctx.arcTo(x, y, x + w, y, rd); ctx.closePath(); } else ctx.rect(x, y, w, h);
    ctx.stroke(); ctx.restore();
  };
  /* Перед кадром результата: показывать ли картинку в картинке в этот момент и (для видео) поставить её на нужный кадр. */
  AV.pipSeek = async function (p, tOut) {
    var t = tOut - p.start;
    if (p.kind === 'image') { p.show = t >= 0; return; }
    if (t < 0 || t > p.dur - 0.05) { p.show = false; return; }
    p.show = true;
    if (Math.abs(p.el.currentTime - t) > 0.005) await AV.seekTo(p.el, t);
  };

  AV.renderAt = function (ctx, W, H, video, r, tSrc, tOut) {
    var o = AV.getOriented(video, r.rot, r.fh, r.fv);
    if (r.stab && r.stab.track && r.stab.track.length) o = applyStab(o, AV.stabAt(r.stab, tSrc), r.stab.zoom);
    AV.drawFrame(ctx, W, H, o.src, o.sw, o.sh, {
      mode: r.mode, color: r.color, zoom: r.zoom, focus: r.focusAt ? r.focusAt(tSrc) : null
    });
    if (r.grade) AV.colorGrade(ctx, W, H, r.grade);
    if (r.marks && r.marks.length) AV.drawMarks(ctx, W, H, r.marks, tSrc, 'under');
    if (r.caps && r.caps.length) AV.drawCaptions(ctx, W, H, r.caps, r.capStyle, tSrc);
    if (r.marks && r.marks.length) AV.drawMarks(ctx, W, H, r.marks, tSrc, 'over');
    if (r.pip) AV.drawPip(ctx, W, H, r.pip);
    AV.drawWatermark(ctx, W, H, r.wm, r.wmImg, tOut);
    var a = 0;
    if (r.fadeIn > 0 && tOut < r.fadeIn) a = Math.max(a, 1 - tOut / r.fadeIn);
    if (r.fadeOut > 0 && r.outDur - tOut < r.fadeOut) a = Math.max(a, 1 - Math.max(0, r.outDur - tOut) / r.fadeOut);
    if (a > 0.001) { ctx.fillStyle = 'rgba(0,0,0,' + Math.min(1, a).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H); }
  };

  /* Вызывает cb(mediaTime) на каждый показанный кадр. Возвращает функцию остановки. */
  AV.onVideoFrame = function (video, cb) {
    var stopped = false, lastT = -1;
    if (typeof video.requestVideoFrameCallback === 'function') {
      var step = function (now, meta) {
        if (stopped) return;
        try { cb(meta && typeof meta.mediaTime === 'number' ? meta.mediaTime : video.currentTime); }
        finally { if (!stopped) video.requestVideoFrameCallback(step); }      // ошибка в обработчике не должна обрывать цепочку кадров
      };
      video.requestVideoFrameCallback(step);
    } else {
      var loop = function () {
        if (stopped) return;
        var t = video.currentTime;
        if (t !== lastT) { lastT = t; cb(t); }
        if (!stopped) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    return function () { stopped = true; };
  };

  /* Транслит для имён файлов */
  var TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  AV.translit = function (s) {
    return String(s).replace(/[А-Яа-яЁё]/g, function (c) {
      var low = c.toLowerCase(), t = TR[low] || '';
      return c !== low && t ? t[0].toUpperCase() + t.slice(1) : t;
    });
  };
  /* Имя файла по шаблону: {name} {ratio} {size} {n} {date} */
  AV.makeName = function (tpl, v, translit) {
    var out = String(tpl || '{name}')
      .replace(/\{name\}/g, v.name || 'video')
      .replace(/\{ratio\}/g, v.ratio || '')
      .replace(/\{size\}/g, v.size || '')
      .replace(/\{n\}/g, v.n != null ? String(v.n) : '')
      .replace(/\{date\}/g, v.date || '');
    if (translit) out = AV.translit(out);
    out = out.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, '_').replace(/^\.+/, '').replace(/_+/g, '_').slice(0, 120);
    return out || 'video';
  };
})();
