// SPDX-License-Identifier: GPL-3.0-or-later
/* Анимированные эмодзи Noto (Lottie, компонент «Анимированные эмодзи»). Плеер lottie-web рисует кадр по времени в своём холсте,
   отсюда он копируется в кадр видео, поэтому и превью, и сохранение показывают одно и то же. */
(function () {
  'use strict';
  var DIR = 'vendor/lottie/', SIZE = 384, SET = '😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 🤔 😮 😱 😭 😡 🥺 😴 👍 👎 👏 🙏 💪 👋 ✌️ 🔥 ❤️ 💔 ⭐ ✨ 🎉 🎁 💯 🚀 🌈 🌟 💥 💡 👀 🙈 🎂 🍕 ⚡ 🏆'.split(' ');
  var libP = null, anims = {}, loading = {}, failed = {};
  AV.LOTTIE_EMOJI = SET;
  AV.lottieKey = function (e) { return SET.indexOf(e) >= 0 ? Array.from(e).filter(function (c) { return c.codePointAt(0) !== 0xfe0f; }).map(function (c) { return c.codePointAt(0).toString(16); }).join('_') : null; };
  var MSG = 'Нет компонента «Анимированные эмодзи». Скачайте его на вкладке «Компоненты».';
  function loadLib() {
    if (window.lottie) return Promise.resolve(window.lottie);
    if (libP) return libP;
    libP = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = DIR + 'lottie_light_canvas.min.js';
      s.onload = function () { window.lottie ? res(window.lottie) : rej(new Error(MSG)); };
      s.onerror = function () { rej(new Error(MSG)); };
      document.head.appendChild(s);
    });
    libP.catch(function () { libP = null; });
    return libP;
  }
  /* Загружает анимацию эмодзи; true, если она готова */
  AV.lottieLoad = function (e) {
    var key = AV.lottieKey(e); if (!key) return Promise.resolve(false);
    if (anims[key]) return Promise.resolve(true);
    if (loading[key]) return loading[key];
    loading[key] = (async function () {
      var lt = await loadLib(), r;
      try { r = await fetch(DIR + key + '.json'); } catch (x) { throw new Error(MSG); }
      if (!r.ok) throw new Error(MSG);
      var data = await r.json();
      var box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-9999px;width:' + SIZE + 'px;height:' + SIZE + 'px';
      box.setAttribute('aria-hidden', 'true'); document.body.appendChild(box);      // вне документа у контейнера нет размеров, и плеер ничего не рисует
      var an = lt.loadAnimation({ container: box, renderer: 'canvas', loop: false, autoplay: false, animationData: data, rendererSettings: { clearCanvas: true, preserveAspectRatio: 'xMidYMid meet', dpr: 1 } });
      if (!an.isLoaded) await new Promise(function (res) { an.addEventListener('DOMLoaded', res); setTimeout(res, 1500); });
      try { an.resize(); } catch (x) { /* ничего */ }
      var cv = box.querySelector('canvas');
      if (!cv) throw new Error('Плеер анимации не создал холст.');
      anims[key] = { an: an, cv: cv, fr: data.fr || 30, n: Math.max(1, (data.op || 1) - (data.ip || 0)) };
      return true;
    })().then(function (ok) { delete loading[key]; if (AV.onLottie) AV.onLottie(); return ok; }, function (err) { delete loading[key]; failed[key] = err; throw err; });
    return loading[key];
  };
  /* Для рисования кадра: не ждёт. true — кадр нарисован; false — нужно рисовать обычное эмодзи (и загрузка запущена) */
  AV.lottieDraw = function (ctx, e, t, sz) {
    var key = AV.lottieKey(e); if (!key) return false;
    var a = anims[key];
    if (!a) { if (!loading[key] && !failed[key]) AV.lottieLoad(e).catch(function () { /* вернёмся к обычному эмодзи */ }); return false; }
    var f = (Math.max(0, t) * a.fr) % a.n;
    try { a.an.goToAndStop(f, true); } catch (x) { return false; }
    ctx.drawImage(a.cv, -sz / 2, -sz / 2, sz, sz);
    return true;
  };
  /* Перед сохранением: дождаться всех анимаций, которые понадобятся; вернёт текст ошибки или '' */
  AV.lottiePrepare = async function (marks) {
    var need = {}, err = '';
    (marks || []).forEach(function (m) { if (m.type === 'emoji' && m.alot && AV.lottieKey(m.emo)) need[m.emo] = 1; });
    for (var e in need) { try { await AV.lottieLoad(e); } catch (x) { err = (x && x.message) || MSG; } }
    return err;
  };
})();
