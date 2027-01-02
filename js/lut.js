// SPDX-License-Identifier: GPL-3.0-or-later
/* Цветовые «луки»: трёхмерные таблицы цвета (3D LUT). Готовые стили считаются формулами (чужих таблиц нет), свою таблицу можно загрузить из файла .cube.
   Таблица: Uint8ClampedArray n³×3, порядок как в .cube (красный меняется быстрее всего). */
(function () {
  'use strict';
  var N = 33, cache = {}, custom = null;
  function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function lum(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  function sm(a, b, x) { var t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function curve(x, k) { return clamp(0.5 + (x - 0.5) * k); }
  /* r, g, b в 0..1 → массив [r, g, b] */
  var LOOKS = {
    teal: function (r, g, b) { var l = lum(r, g, b), sh = 1 - sm(0.2, 0.7, l), hi = sm(0.35, 0.9, l); r = r + hi * 0.09 - sh * 0.07; g = g + sh * 0.03 - hi * 0.01; b = b + sh * 0.11 - hi * 0.08; return [curve(r, 1.12), curve(g, 1.1), curve(b, 1.1)]; },
    film: function (r, g, b) { var l = lum(r, g, b); r = 0.05 + r * 0.92 + sm(0.4, 1, l) * 0.03; g = 0.04 + g * 0.9 + (1 - sm(0, 0.5, l)) * 0.015; b = 0.05 + b * 0.84 - sm(0.5, 1, l) * 0.02; return [clamp(curve(r, 1.05)), clamp(curve(g, 1.04)), clamp(curve(b, 1.02))]; },
    gold: function (r, g, b) { var l = lum(r, g, b), hi = sm(0.3, 1, l); return [clamp(r * 1.08 + hi * 0.05), clamp(g * 1.02 + hi * 0.015), clamp(b * 0.82)]; },
    night: function (r, g, b) { var l = lum(r, g, b); r = r * 0.82; g = g * 0.92 + 0.01; b = b * 1.05 + 0.04 * (1 - l); return [curve(r, 1.08), curve(g, 1.06), curve(clamp(b), 1.04)]; },
    matte: function (r, g, b) { return [0.08 + r * 0.82, 0.08 + g * 0.82, 0.09 + b * 0.8]; },
    noir: function (r, g, b) { var l = curve(lum(r, g, b), 1.35); return [l, l, l]; },
    cross: function (r, g, b) { function f(x, a) { return clamp(x + a * Math.sin(x * Math.PI * 2 - 1.2) * 0.12); } return [curve(f(r, 1), 1.18), curve(f(g, -0.2), 1.05), curve(clamp(b * 0.78 + 0.1), 1.0)]; }
  };
  AV.LOOKS = [['teal', 'Кино'], ['film', 'Плёнка'], ['gold', 'Золотой час'], ['night', 'Ночь'], ['matte', 'Матовый'], ['noir', 'Контрастный ч/б'], ['cross', 'Кросс-процесс']];
  function bake(fn) {
    var t = new Uint8ClampedArray(N * N * N * 3), i = 0, r, g, b, o;
    for (b = 0; b < N; b++) for (g = 0; g < N; g++) for (r = 0; r < N; r++) { o = fn(r / (N - 1), g / (N - 1), b / (N - 1)); t[i++] = Math.round(o[0] * 255); t[i++] = Math.round(o[1] * 255); t[i++] = Math.round(o[2] * 255); }
    return { n: N, t: t };
  }
  AV.lutGet = function (id) {
    if (id === 'custom') return custom;
    if (!LOOKS[id]) return null;
    return cache[id] || (cache[id] = bake(LOOKS[id]));
  };
  AV.lutHasCustom = function () { return !!custom; };
  AV.lutClearCustom = function () { custom = null; };
  /* Текст .cube → таблица. Понимает LUT_3D_SIZE и диапазон DOMAIN_MIN/MAX; одномерные таблицы не берём. */
  AV.lutParseCube = function (text) {
    var n = 0, mn = 0, mx = 1, vals = [], lines = String(text).split(/\r?\n/), i, m;
    for (i = 0; i < lines.length; i++) {
      var ln = lines[i].trim(); if (!ln || ln[0] === '#') continue;
      if ((m = /^LUT_3D_SIZE\s+(\d+)/i.exec(ln))) { n = +m[1]; continue; }
      if (/^LUT_1D_SIZE/i.test(ln)) throw new Error('Это одномерная таблица (1D). Нужна трёхмерная (LUT_3D_SIZE).');
      if ((m = /^DOMAIN_MIN\s+(\S+)/i.exec(ln))) { mn = +m[1]; continue; }
      if ((m = /^DOMAIN_MAX\s+(\S+)/i.exec(ln))) { mx = +m[1]; continue; }
      if (/^[A-Za-z_]/.test(ln)) continue;
      var p = ln.split(/\s+/); if (p.length >= 3) vals.push(+p[0], +p[1], +p[2]);
    }
    if (n < 2 || n > 65) throw new Error('В файле нет трёхмерной таблицы подходящего размера (от 2 до 65).');
    if (vals.length < n * n * n * 3) throw new Error('В файле не хватает данных таблицы.');
    var t = new Uint8ClampedArray(n * n * n * 3), k, sc = 255 / (mx - mn || 1);
    for (k = 0; k < t.length; k++) { var v = vals[k]; if (!isFinite(v)) throw new Error('В таблице есть нечисловые значения.'); t[k] = Math.round((v - mn) * sc); }
    return { n: n, t: t };
  };
  AV.lutSetCustom = function (lut) { custom = lut; };
  var IDX = null, FR = null, lastN = 0;
  /* Накладывает таблицу на пиксели d (RGBA, Uint8ClampedArray); amt — сила 0..100. Трилинейная интерполяция в целых числах. */
  AV.lutApply = function (d, lut, amt) {
    if (!lut || !(amt > 0)) return;
    var n = lut.n, t = lut.t, nn = n * n, len = d.length, i, v;
    if (lastN !== n || !IDX) {
      IDX = new Int32Array(256); FR = new Int32Array(256); lastN = n;
      for (v = 0; v < 256; v++) { var x = v * (n - 1) / 255, f = Math.min(n - 2, Math.floor(x)); IDX[v] = f; FR[v] = Math.round((x - f) * 256); }
    }
    var a = Math.round(Math.min(100, amt) * 2.56), full = a >= 256;
    for (i = 0; i < len; i += 4) {
      var R = d[i], G = d[i + 1], B = d[i + 2], r0 = IDX[R], g0 = IDX[G], b0 = IDX[B], fr = FR[R], fg = FR[G], fb = FR[B], fr1 = 256 - fr, fg1 = 256 - fg, fb1 = 256 - fb;
      var o0 = (b0 * nn + g0 * n + r0) * 3, o1 = o0 + 3, o2 = o0 + n * 3, o3 = o2 + 3, o4 = o0 + nn * 3, o5 = o4 + 3, o6 = o4 + n * 3, o7 = o6 + 3;
      var c00 = t[o0] * fr1 + t[o1] * fr, c10 = t[o2] * fr1 + t[o3] * fr, c01 = t[o4] * fr1 + t[o5] * fr, c11 = t[o6] * fr1 + t[o7] * fr;
      var out = (((c00 * fg1 + c10 * fg) >> 8) * fb1 + ((c01 * fg1 + c11 * fg) >> 8) * fb) >> 16;
      d[i] = full ? out : R + (((out - R) * a) >> 8);
      c00 = t[o0 + 1] * fr1 + t[o1 + 1] * fr; c10 = t[o2 + 1] * fr1 + t[o3 + 1] * fr; c01 = t[o4 + 1] * fr1 + t[o5 + 1] * fr; c11 = t[o6 + 1] * fr1 + t[o7 + 1] * fr;
      out = (((c00 * fg1 + c10 * fg) >> 8) * fb1 + ((c01 * fg1 + c11 * fg) >> 8) * fb) >> 16;
      d[i + 1] = full ? out : G + (((out - G) * a) >> 8);
      c00 = t[o0 + 2] * fr1 + t[o1 + 2] * fr; c10 = t[o2 + 2] * fr1 + t[o3 + 2] * fr; c01 = t[o4 + 2] * fr1 + t[o5 + 2] * fr; c11 = t[o6 + 2] * fr1 + t[o7 + 2] * fr;
      out = (((c00 * fg1 + c10 * fg) >> 8) * fb1 + ((c01 * fg1 + c11 * fg) >> 8) * fb) >> 16;
      d[i + 2] = full ? out : B + (((out - B) * a) >> 8);
    }
  };
})();
