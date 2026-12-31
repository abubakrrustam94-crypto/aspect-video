// SPDX-License-Identifier: GPL-3.0-or-later
/* Шрифты подписей и эмодзи (компоненты «Шрифты подписей» и «Эмодзи»). Файлы лежат в vendor/fonts/ (лицензия OFL-1.1).
   Шрифты подгружаются, только когда они нужны: выбран шрифт, в подписи есть буквы, которых нет в основном шрифте сайта (например таджикские ғ ӣ қ ӯ ҳ ҷ),
   или в тексте и наклейках есть эмодзи. Если файла нет, рисуется системным шрифтом: ничего не ломается. */
(function () {
  'use strict';
  var AV = window.AV = window.AV || {};
  var DIR = 'vendor/fonts/';
  var RANGE = {
    cyr: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
    cyrx: 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F',
    lat: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    latx: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
  };
  var SUBFILE = { cyr: 'cyrillic', cyrx: 'cyrillic-ext', lat: 'latin', latx: 'latin-ext' };
  /* семейство → вес, файл, какие части есть */
  var FAM = {
    noto: { name: 'Noto Sans', w: 700, base: 'noto-sans', subs: ['cyr', 'cyrx', 'lat', 'latx'] },
    montserrat: { name: 'Montserrat', w: 700, base: 'montserrat', subs: ['cyr', 'cyrx', 'lat', 'latx'] },
    oswald: { name: 'Oswald', w: 700, base: 'oswald', subs: ['cyr', 'cyrx', 'lat', 'latx'] },
    playfair: { name: 'Playfair Display', w: 700, base: 'playfair-display', subs: ['cyr', 'lat', 'latx'] },
    russo: { name: 'Russo One', w: 400, base: 'russo-one', subs: ['cyr', 'lat', 'latx'] },
    pacifico: { name: 'Pacifico', w: 400, base: 'pacifico', subs: ['cyr', 'cyrx', 'lat', 'latx'] },
    caveat: { name: 'Caveat', w: 700, base: 'caveat', subs: ['cyr', 'cyrx', 'lat', 'latx'] }
  };
  var EMOJI_FILE = 'noto-color-emoji-emoji-400-normal';
  AV.FONT_FAMILIES = FAM;
  AV.EMOJI_FONT = 'AV Emoji';
  function file(k, s) { return DIR + FAM[k].base + '-' + SUBFILE[s] + '-' + FAM[k].w + '-normal.woff2'; }
  /* Полный список файлов компонента «Шрифты подписей» (его же использует вкладка «Компоненты») */
  AV.fontFiles = function () {
    var out = [];
    Object.keys(FAM).forEach(function (k) { FAM[k].subs.forEach(function (s) { out.push(file(k, s)); }); });
    return out;
  };
  AV.emojiFile = function () { return DIR + EMOJI_FILE + '.woff2'; };

  var done = {}, loading = {};
  /* Что нужно подгрузить для этого текста и выбранного шрифта: список { id, url, family, weight, range } */
  function plan(texts, key) {
    var out = [], text = (texts || []).join('\n');
    function fam(k) {
      if (!FAM[k]) return;
      FAM[k].subs.forEach(function (s) { out.push({ id: k + ':' + s, url: file(k, s), family: FAM[k].name, weight: String(FAM[k].w), range: RANGE[s] }); });
    }
    if (FAM[key]) fam(key);
    // буквы вне основного шрифта сайта (таджикские, расширенная латиница): их берёт Noto Sans
    if (/[\u0460-\u052F\u0100-\u024F]/.test(text) || FAM[key]) { if (!FAM[key] || key !== 'noto') fam('noto'); }
    if (/\p{Extended_Pictographic}/u.test(text)) out.push({ id: 'emoji', url: DIR + EMOJI_FILE + '.woff2', family: AV.EMOJI_FONT, weight: '400', range: 'U+0-10FFFF' });
    return out.filter(function (x) { return !done[x.id]; });
  }
  async function loadOne(x) {
    if (done[x.id]) return true;
    if (!loading[x.id]) {
      loading[x.id] = (async function () {
        try {
          var r = await fetch(x.url);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var ff = new FontFace(x.family, await r.arrayBuffer(), { weight: x.weight, unicodeRange: x.range, display: 'block' });
          await ff.load(); document.fonts.add(ff); done[x.id] = true; return true;
        } catch (e) { return false; } finally { delete loading[x.id]; }
      })();
    }
    return loading[x.id];
  }
  /* Ждёт загрузки всех нужных файлов. true, если всё нужное загружено */
  AV.ensureFonts = async function (texts, key) {
    var p = plan(texts, key);
    if (!p.length) return true;
    var res = await Promise.all(p.map(loadOne));
    return res.every(Boolean);
  };
  /* Для рисования кадра: не ждёт. Если что-то не загружено, запускает загрузку и по её окончании зовёт AV.onFonts (перерисовать превью). */
  var tried = {};
  AV.fontNeed = function (texts, key) {
    var p = plan(texts, key).filter(function (x) { return !tried[x.id] || Date.now() - tried[x.id] > 30000; });
    if (!p.length) return;
    p.forEach(function (x) { tried[x.id] = Date.now(); });
    Promise.all(p.map(loadOne)).then(function (r) { if (r.some(Boolean) && AV.onFonts) AV.onFonts(); });
  };
  AV.fontLoaded = function (id) { return !!done[id]; };
})();
