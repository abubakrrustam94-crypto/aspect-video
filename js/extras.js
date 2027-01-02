// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — удобство: наборы настроек, поиск, закрепление и сворачивание карточек,
   цвет акцента, мини-обучение, вкладка «Компоненты». Устроено так же, как в Aspect Studio. */
(function () {
  var AV = window.AV;
  function jget(k, d) { try { var v = JSON.parse(ls.get(k)); return v == null ? d : v; } catch (e) { return d; } }
  var norm = function (s) { return String(s).toLowerCase().replace(/ё/g, 'е'); };

  /* ---------- Закрепление и сворачивание карточек ---------- */
  var pins = new Set(jget(PIN_KEY, [])), folds = new Set(jget(FOLD_KEY, []));
  var cards = $$('#colSettings .card[data-tab]');
  var counters = {};
  cards.forEach(function (c) {
    counters[c.dataset.tab] = (counters[c.dataset.tab] || 0) + 1;
    c.dataset.cid = c.id || (c.dataset.tab + '-' + counters[c.dataset.tab]);
    var title = $('.card-title', c); if (!title) return;
    var name = title.textContent.replace(/\s+/g, ' ').trim();
    var pin = el('button', 'pin-btn'); pin.type = 'button';
    pin.replaceChildren(svgIcon('pin'));
    pin.setAttribute('aria-label', 'Закрепить «' + name + '» на всех вкладках');
    var fold = el('button', 'card-fold'); fold.type = 'button';
    fold.replaceChildren(svgIcon('chev'));
    fold.setAttribute('aria-label', 'Свернуть или развернуть «' + name + '»');
    pin.addEventListener('click', function () {
      if (pins.has(c.dataset.cid)) pins.delete(c.dataset.cid); else pins.add(c.dataset.cid);
      ls.set(PIN_KEY, JSON.stringify(Array.from(pins))); paint(); applyView();
      toast(pins.has(c.dataset.cid) ? 'Закреплено: теперь карточка видна на всех вкладках' : 'Откреплено');
    });
    fold.addEventListener('click', function () {
      if (folds.has(c.dataset.cid)) folds.delete(c.dataset.cid); else folds.add(c.dataset.cid);
      ls.set(FOLD_KEY, JSON.stringify(Array.from(folds))); paint();
    });
    title.append(pin, fold);
  });
  function paint() {
    cards.forEach(function (c) {
      var p = pins.has(c.dataset.cid), f = folds.has(c.dataset.cid);
      c.classList.toggle('folded', f);
      var pb = $('.pin-btn', c), fb = $('.card-fold', c);
      if (pb) pb.setAttribute('aria-pressed', p ? 'true' : 'false');
      if (fb) fb.setAttribute('aria-expanded', f ? 'false' : 'true');
    });
  }
  paint();

  /* ---------- Поиск по настройкам ---------- */
  var search = $('#setSearch');
  function applyView() {
    var tab = window.AVTab || 'frame', q = norm(search.value.trim()), shown = 0;
    cards.forEach(function (c) {
      var vis = q ? norm(c.textContent).indexOf(q) >= 0 : (c.dataset.tab === tab || pins.has(c.dataset.cid));
      c.hidden = !vis; if (vis) shown++;
    });
    $('#setNone').hidden = !(q && !shown);
    $('#setSearchClear').hidden = !q;
    $('#settingsTabs').classList.toggle('searching', !!q);
  }
  search.addEventListener('input', applyView);
  search.addEventListener('keydown', function (e) { if (e.key === 'Escape') { search.value = ''; applyView(); } });
  $('#setSearchClear').addEventListener('click', function () { search.value = ''; applyView(); search.focus(); });
  document.addEventListener('avtab', function () { if (search.value) { search.value = ''; } applyView(); });
  applyView();

  /* ---------- Наборы настроек ---------- */
  var KEEP = ['rw', 'rh', 'mode', 'color', 'speed', 'fadeIn', 'fadeOut', 'mute', 'vol', 'norm', 'short', 'fps', 'quality',
    'nameTpl', 'translit', 'counter', 'wmOn', 'wmType', 'wmText', 'wmColor', 'wmShadow', 'wmOpacity', 'wmSize', 'wmPos', 'wmMargin', 'wmAngle', 'wmWhen', 'wmSec',
    'capPos', 'capSize', 'capColor', 'capBox', 'capLook', 'capFont', 'capHi', 'cropZoom', 'stab', 'format', 'faceMode'];
  var presets = jget(PRESETS_KEY, []);
  if (!Array.isArray(presets)) presets = [];
  function savePresets() { ls.set(PRESETS_KEY, JSON.stringify(presets)); }
  function drawPresets() {
    var box = $('#presetList'); box.replaceChildren();
    presets.forEach(function (p, i) {
      var wrap = el('span', 'preset');
      var b = el('button', 'chip', p.name); b.type = 'button';
      b.addEventListener('click', function () { setMany(p.set); toast('Набор «' + p.name + '» применён'); });
      var x = el('button', 'preset-x', '✕'); x.type = 'button'; x.setAttribute('aria-label', 'Удалить набор «' + p.name + '»');
      x.addEventListener('click', function () { presets.splice(i, 1); savePresets(); drawPresets(); toast('Набор удалён'); });
      wrap.append(b, x); box.appendChild(wrap);
    });
    $('#presetEmpty').hidden = presets.length > 0;
  }
  $('#presetSave').addEventListener('click', function () {
    var inp = $('#presetName'), name = inp.value.trim().slice(0, 30);
    if (!name) { toast('Напиши название набора', true); inp.focus(); return; }
    var set0 = {}; KEEP.forEach(function (k) { set0[k] = S[k]; });
    var at = presets.findIndex(function (p) { return p.name === name; });
    if (at >= 0) presets[at].set = set0;
    else { if (presets.length >= 12) { toast('Можно хранить до 12 наборов. Удали ненужный.', true); return; } presets.push({ name: name, set: set0 }); }
    savePresets(); drawPresets(); inp.value = ''; toast('Набор «' + name + '» сохранён');
  });
  $('#presetName').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#presetSave').click(); });
  drawPresets();

  /* ---------- Тема и акцент ---------- */
  function paintThemeSeg() {
    var m = ls.get(THEME_KEY); m = m === 'light' || m === 'dark' ? m : 'auto';
    $$('#themeSeg button').forEach(function (b) { var on = b.dataset.mode === m; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  }
  $('#themeSeg').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode === 'auto') ls.del(THEME_KEY); else ls.set(THEME_KEY, b.dataset.mode);
    window.applyTheme(); paintThemeSeg();
  });
  document.addEventListener('avtheme', paintThemeSeg);
  paintThemeSeg();

  var ACCENTS = [['violet', 262, 'Фиолетовый'], ['blue', 217, 'Синий'], ['teal', 174, 'Бирюзовый'], ['green', 142, 'Зелёный'], ['orange', 28, 'Оранжевый'], ['pink', 330, 'Розовый']];
  var accentSheet = (function () {   // конструируемая таблица стилей: работает и с жёсткой политикой безопасности
    try { var sh = new CSSStyleSheet(); document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sh]); return { set: function (t) { sh.replaceSync(t || ''); } }; }
    catch (e) { var st = document.head.appendChild(document.createElement('style')); return { set: function (t) { st.textContent = t || ''; } }; }
  })();
  function hslRgb(h, s, l) { s /= 100; l /= 100; var a = s * Math.min(l, 1 - l); var f = function (n) { var k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)].map(function (x) { return x * 255; }); }
  function relLum(c) { var q = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]; }
  function contrast(a, b) { var x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function palette(h) {      // подбираем яркость так, чтобы текст на цвете читался (контраст не ниже 4,5:1) в обеих темах
    var lp = 36; while (lp > 16 && (contrast(hslRgb(h, 70, lp), [255, 255, 255]) < 4.8 || contrast(hslRgb(h, 70, lp), [250, 248, 255]) < 4.8)) lp--;
    var dc = 36, opc = hslRgb(h, 100, 97); while (dc > 18 && contrast(hslRgb(h, 65, dc), opc) < 5) dc--;
    return { lp: lp, dc: dc };
  }
  function applyAccent(id) {
    var a = ACCENTS.filter(function (x) { return x[0] === id; })[0] || ACCENTS[0], h = a[1], pl = palette(h);
    accentSheet.set(a[0] === 'violet' ? '' :
      ':root { --md-sys-color-primary: hsl(' + h + ' 90% 82%); --md-sys-color-on-primary: hsl(' + h + ' 70% 16%); --md-sys-color-primary-container: hsl(' + h + ' 65% ' + pl.dc + '%); --md-sys-color-on-primary-container: hsl(' + h + ' 100% 97%); }\n' +
      '[data-theme="light"] { --md-sys-color-primary: hsl(' + h + ' 70% ' + pl.lp + '%); --md-sys-color-on-primary: #fff; --md-sys-color-primary-container: hsl(' + h + ' 90% 93%); --md-sys-color-on-primary-container: hsl(' + h + ' 70% 18%); }');
    $$('#accentRow .accent-dot').forEach(function (b) { var on = b.dataset.id === a[0]; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    ls.set(ACCENT_KEY, a[0]);
  }
  ACCENTS.forEach(function (a) {
    var b = el('button', 'accent-dot'); b.type = 'button'; b.dataset.id = a[0];
    b.style.background = 'hsl(' + a[1] + ' 70% 52%)'; b.title = a[2]; b.setAttribute('aria-label', 'Акцент: ' + a[2]);
    b.addEventListener('click', function () { applyAccent(a[0]); });
    $('#accentRow').appendChild(b);
  });
  applyAccent(ls.get(ACCENT_KEY) || 'violet');

  /* ---------- Мини-обучение ---------- */
  var STEPS = [
    ['video', 'Добавь видео', 'Нажми на область загрузки или перетащи файлы. Можно сразу несколько: они встанут в очередь.'],
    ['frame', 'Выбери формат', 'Во вкладке «Кадр» укажи пропорции или готовый сценарий (Reels, YouTube и другие). Видео не обрезается: пустые поля заполняются размытием, зеркалом или цветом.'],
    ['video', 'Обрежь и поправь звук', 'Во вкладке «Видео» тяни края полосы, чтобы обрезать. Там же скорость, поворот, подписи, вырезание пауз по речи и поиск сцен.'],
    ['droplet', 'Знак и подписи', 'Во вкладке «Знак» добавь текст или картинку поверх видео. Подписи (в том числе с подсветкой слов) лежат во вкладке «Видео».'],
    ['save', 'Размер и качество', 'Во вкладке «Экспорт» выбери формат, качество и лимит размера в мегабайтах. Кнопка «Проверить» измерит скорость устройства и подскажет настройки.'],
    ['shield', 'Данные файла', 'Вкладка «Данные» показывает, что внутри исходника (дата, устройство, координаты) и что попадёт в результат. Координаты по умолчанию не переносятся.'],
    ['save', 'Сохрани результат', 'Кнопка внизу соберёт видео. Всё работает на твоём устройстве, ничего не отправляется. Несколько готовых видео можно скачать одним архивом.']
  ];
  var step = 0, opener = null;
  function onbRender() {
    var s = STEPS[step], last = step === STEPS.length - 1;
    $('#onbIc').replaceChildren(svgIcon(s[0]));
    $('#onbTitle').textContent = s[1]; $('#onbText').textContent = s[2];
    $('#onbStep').textContent = (step + 1) + ' / ' + STEPS.length;
    $('#onbDots').replaceChildren.apply($('#onbDots'), STEPS.map(function (_, i) { return el('i', i === step ? 'on' : i < step ? 'done' : ''); }));
    $('#onbDots').style.setProperty('--n', STEPS.length);
    $('#onbNext').textContent = last ? 'Понятно' : 'Далее';
    $('#onbSkip').hidden = last; $('#onbBack').hidden = step === 0;
    ['#onbIc', '#onbBody'].forEach(function (q) { var n = $(q); n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; });   // анимация появления на каждом шаге
  }
  function onbOpen() { opener = document.activeElement; step = 0; onbRender(); $('#onboard').hidden = false; $('#onbNext').focus(); }
  function onbClose() { $('#onboard').hidden = true; ls.set(ONB_KEY, '1'); if (opener && opener.focus) opener.focus(); }
  $('#onbBack').addEventListener('click', function () { if (step > 0) { step--; onbRender(); } });
  $('#onbNext').addEventListener('click', function () { if (step >= STEPS.length - 1) onbClose(); else { step++; onbRender(); } });
  $('#onbSkip').addEventListener('click', onbClose);
  $('#helpBtn').addEventListener('click', onbOpen);
  $('#onbBtn').addEventListener('click', onbOpen);
  $('#onboard').addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.stopPropagation(); onbClose(); }
    else if (e.key === 'Tab') {
      var f = $$('button:not([hidden])', $('#onboard')), i = f.indexOf(document.activeElement);
      e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  /* показываем один раз и только новичкам: тем, у кого сайт уже стоял, обучение не навязываем */
  if (!ls.get(ONB_KEY)) { if (!ls.get(SEEN_KEY)) setTimeout(onbOpen, 500); else ls.set(ONB_KEY, '1'); }

  /* ---------- Компоненты ---------- */
  var COMPS = [{
    id: 'faces', icon: 'user', bytes: 1735240, name: 'Поиск лиц', size: '~1,7 МБ',
    desc: 'Нужен для «Следить за лицом» в режиме «Обрезать». Модель BlazeFace, работает на устройстве.',
    files: ['vendor/tfjs/runtime.js', 'vendor/tfjs/tfjs-backend-wasm-simd.wasm', 'vendor/tfjs/tfjs-backend-wasm.wasm', 'vendor/blazeface/blazeface-back.json', 'vendor/blazeface/blazeface-back.bin'],
    sha: {
      'vendor/tfjs/runtime.js': '9e8bf788fe935bea77e4591fd5c0c7499f11e7075d97787df26c1368e3cc5c15',
      'vendor/tfjs/tfjs-backend-wasm-simd.wasm': '77ebb28a6d34f371dbbf2086b7f2de8994acd8ea5a3cf1fa24d2c26c840cac7b',
      'vendor/tfjs/tfjs-backend-wasm.wasm': '70a5d516060464e5269f01c74bac1772d6b8ab6cb612acf16b5cdaf61f78d892',
      'vendor/blazeface/blazeface-back.json': 'a765f7b2a6c1d841ecc0b0686e5f51b141b39b7bcdf2888542dc9d9fc4384a87',
      'vendor/blazeface/blazeface-back.bin': 'dc9a97fdc50bc43216554bdd69aa3e7b9361a519ee7bdd996a2f69a98a6f9b72'
    }
  }, {
    id: 'denoise', icon: 'sparkles', bytes: 124406, name: 'Шумоподавление', size: '~0,1 МБ',
    desc: 'Нужен для «Убрать шум» на вкладке «Видео». Нейросеть RNNoise, работает на устройстве.',
    files: ['vendor/rnnoise/rnnoise.js', 'vendor/rnnoise/rnnoise.wasm'],
    sha: {
      'vendor/rnnoise/rnnoise.js': '83a86f528a0f4d5c61a84be40dac9f15e5d114f24971bd5953f7f21879bc9bdf',
      'vendor/rnnoise/rnnoise.wasm': '677147b9248aedc0a00de79dc090d1ecead37c08c8bb773a790da16109d2c487'
    }
  }, {
    id: 'speech', icon: 'copy', bytes: 60087090, name: 'Распознавание речи', size: '~60 МБ',
    desc: 'Нужен для «Распознать речь» в подписях: автосубтитры. Модель Whisper tiny, работает на устройстве, звук никуда не уходит.',
    files: [
      'vendor/whisper/models/Xenova/whisper-tiny/added_tokens.json',
      'vendor/whisper/models/Xenova/whisper-tiny/config.json',
      'vendor/whisper/models/Xenova/whisper-tiny/generation_config.json',
      'vendor/whisper/models/Xenova/whisper-tiny/merges.txt',
      'vendor/whisper/models/Xenova/whisper-tiny/normalizer.json',
      'vendor/whisper/models/Xenova/whisper-tiny/onnx/decoder_model_merged_quantized.onnx',
      'vendor/whisper/models/Xenova/whisper-tiny/onnx/encoder_model_quantized.onnx',
      'vendor/whisper/models/Xenova/whisper-tiny/preprocessor_config.json',
      'vendor/whisper/models/Xenova/whisper-tiny/processor_config.json',
      'vendor/whisper/models/Xenova/whisper-tiny/special_tokens_map.json',
      'vendor/whisper/models/Xenova/whisper-tiny/tokenizer.json',
      'vendor/whisper/models/Xenova/whisper-tiny/tokenizer_config.json',
      'vendor/whisper/models/Xenova/whisper-tiny/vocab.json',
      'vendor/whisper/ort-wasm-simd-threaded.mjs',
      'vendor/whisper/ort-wasm-simd-threaded.wasm',
      'vendor/whisper/transformers.min.js'
    ],
    sha: {
      'vendor/whisper/models/Xenova/whisper-tiny/added_tokens.json': 'ce949fe720c14311cb6c446e69cfe340dc669d7b006077a6feed6ae571dd7e88',
      'vendor/whisper/models/Xenova/whisper-tiny/config.json': '2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94',
      'vendor/whisper/models/Xenova/whisper-tiny/generation_config.json': '68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c',
      'vendor/whisper/models/Xenova/whisper-tiny/merges.txt': '2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6',
      'vendor/whisper/models/Xenova/whisper-tiny/normalizer.json': 'bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd',
      'vendor/whisper/models/Xenova/whisper-tiny/onnx/decoder_model_merged_quantized.onnx': '6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0',
      'vendor/whisper/models/Xenova/whisper-tiny/onnx/encoder_model_quantized.onnx': 'fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e',
      'vendor/whisper/models/Xenova/whisper-tiny/preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
      'vendor/whisper/models/Xenova/whisper-tiny/processor_config.json': 'c0bf2ef5d6acab18933e7f406f5ca5b641a96e3c072d5fae7dbf786152607f68',
      'vendor/whisper/models/Xenova/whisper-tiny/special_tokens_map.json': 'e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691',
      'vendor/whisper/models/Xenova/whisper-tiny/tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
      'vendor/whisper/models/Xenova/whisper-tiny/tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
      'vendor/whisper/models/Xenova/whisper-tiny/vocab.json': '50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a',
      'vendor/whisper/ort-wasm-simd-threaded.mjs': 'c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f',
      'vendor/whisper/ort-wasm-simd-threaded.wasm': '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3',
      'vendor/whisper/transformers.min.js': '8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb'
    }
  }, {
    id: 'tinyasr-ru', icon: 'copy', bytes: 37104974, name: 'TinyASR: русский, английский, украинский', size: '~36 МБ',
    desc: 'Для «Распознать речь» с моделью TinyASR (Telegram, лицензия Apache-2.0). Быстрая и компактная, работает на устройстве. Один компонент даёт три языка.',
    files: ['vendor/tinyasr/tinyasr.wasm', 'vendor/tinyasr/tinyasr-relaxed.wasm', 'vendor/tinyasr/silero_vad.onnx.gz', 'vendor/tinyasr/en-ru-uk.tzf.gz'],
    sha: {
      'vendor/tinyasr/tinyasr.wasm': 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
      'vendor/tinyasr/tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
      'vendor/tinyasr/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
      'vendor/tinyasr/en-ru-uk.tzf.gz': '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'
    }
  }, {
    id: 'tinyasr-tg', icon: 'copy', bytes: 40446443, name: 'TinyASR: таджикский', size: '~39 МБ',
    desc: 'Таджикская модель TinyASR (понимает и русские и английские вставки). Движок и детектор речи общие с компонентом выше.',
    files: ['vendor/tinyasr/tinyasr.wasm', 'vendor/tinyasr/tinyasr-relaxed.wasm', 'vendor/tinyasr/silero_vad.onnx.gz', 'vendor/tinyasr/tg.tzf.gz'],
    sha: {
      'vendor/tinyasr/tinyasr.wasm': 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
      'vendor/tinyasr/tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
      'vendor/tinyasr/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
      'vendor/tinyasr/tg.tzf.gz': '33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785'
    }
  }, {
    id: 'tinylid', icon: 'activity', bytes: 7582051, name: 'Язык и речь', size: '~7,6 МБ',
    desc: 'Сам определяет язык речи для автосубтитров (русский, английский, украинский, таджикский) и точно находит речь для «Вырезать паузы»: детектор Silero отличает голос от музыки и шума. Лицензии Apache-2.0 и MIT.',
    files: ['vendor/tinyasr/tinyasr.wasm', 'vendor/tinyasr/tinyasr-relaxed.wasm', 'vendor/tinyasr/silero_vad.onnx.gz', 'vendor/tinyasr/tinylid.bin.gz'],
    sha: {
      'vendor/tinyasr/tinyasr.wasm': 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
      'vendor/tinyasr/tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
      'vendor/tinyasr/silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
      'vendor/tinyasr/tinylid.bin.gz': '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79'
    }
  }, {
    id: 'tr-enru', icon: 'copy', bytes: 40500166, name: 'Перевод: английский → русский', size: '~39 МБ',
    desc: 'Переводит подписи с английского на русский. Движок Bergamot и модели Firefox Translations (Mozilla, лицензия MPL-2.0), всё работает на устройстве. Движок общий для всех пар.',
    files: ['vendor/translate/bergamot.mjs', 'vendor/translate/bergamot.wasm', 'vendor/translate/enru.model.bin', 'vendor/translate/enru.lex.bin', 'vendor/translate/enru.vocab.spm'],
    sha: {
      'vendor/translate/bergamot.mjs': '854c412a3aeb2bb1a829e95a6ce76e87efbc20ff58531b800e8f6f4e64696d2a',
      'vendor/translate/bergamot.wasm': '68eda6d8db77adc1ea1bcd0c3efcf42254620f344b350a00179daa24a06b023a',
      'vendor/translate/enru.model.bin': '184cb5cda528eeefc0f75f5d0035d787b71d74af135e3c5608d01ae02ecfb920',
      'vendor/translate/enru.lex.bin': '4d91839726b960e70b6d05c53d0cffd16262832b1c0e1ea99d66f412dcc6a239',
      'vendor/translate/enru.vocab.spm': '56ee63e14e8cb926c394242adc3ed7cc602644c3d33058cff2ce2959d52a6258'
    }
  }, {
    id: 'tr-ruen', icon: 'copy', bytes: 42171450, name: 'Перевод: русский → английский', size: '~41 МБ',
    desc: 'Переводит подписи с русского на английский. Движок Bergamot и модели Firefox Translations (Mozilla, лицензия MPL-2.0), всё работает на устройстве. Движок общий для всех пар.',
    files: ['vendor/translate/bergamot.mjs', 'vendor/translate/bergamot.wasm', 'vendor/translate/ruen.model.bin', 'vendor/translate/ruen.lex.bin', 'vendor/translate/ruen.vocab.spm'],
    sha: {
      'vendor/translate/bergamot.mjs': '854c412a3aeb2bb1a829e95a6ce76e87efbc20ff58531b800e8f6f4e64696d2a',
      'vendor/translate/bergamot.wasm': '68eda6d8db77adc1ea1bcd0c3efcf42254620f344b350a00179daa24a06b023a',
      'vendor/translate/ruen.model.bin': 'aa0efa194b3dbd2da129ba0b8db8ef139126cb0914e57072f62061294746f1e2',
      'vendor/translate/ruen.lex.bin': 'c944e753f298bbdf6506388de7257fb48cbd12c83e2807e2c284fc323771895b',
      'vendor/translate/ruen.vocab.spm': 'de8af5f87e231ee4016cec4bb482e6b584cb1ca34dcb624fc7b8398f25bb35df'
    }
  }, {
    id: 'tr-enuk', icon: 'copy', bytes: 40797612, name: 'Перевод: английский → украинский', size: '~39 МБ',
    desc: 'Переводит подписи с английского на украинский. Вместе с «русский → английский» даёт и перевод с русского на украинский через английский. Движок Bergamot и модели Firefox Translations (Mozilla, лицензия MPL-2.0), всё работает на устройстве. Движок общий для всех пар.',
    files: ['vendor/translate/bergamot.mjs', 'vendor/translate/bergamot.wasm', 'vendor/translate/enuk.model.bin', 'vendor/translate/enuk.lex.bin', 'vendor/translate/enuk.vocab.spm'],
    sha: {
      'vendor/translate/bergamot.mjs': '854c412a3aeb2bb1a829e95a6ce76e87efbc20ff58531b800e8f6f4e64696d2a',
      'vendor/translate/bergamot.wasm': '68eda6d8db77adc1ea1bcd0c3efcf42254620f344b350a00179daa24a06b023a',
      'vendor/translate/enuk.model.bin': 'ed8bb4a811e1c45a259e91052080d25e5c8b4e2df0e59cb1521c04a57855ef97',
      'vendor/translate/enuk.lex.bin': 'dbfd4f8dc95da9c575164f7fc95ef00a2fb5f7d9f51b656559f99eeebdb57c87',
      'vendor/translate/enuk.vocab.spm': '4dd6a91feff71e745395dcc0d52f885848ca0d843d5f70628ca51b3be1b70b45'
    }
  }, {
    id: 'tts-lessac', icon: 'activity', bytes: 93358908, name: 'Озвучка: английский (Lessac)', size: '~89 МБ',
    desc: 'Озвучивает текст и подписи английским голосом Lessac (Piper, нейросеть на устройстве). Движок: piper-phonemize с espeak-ng и onnxruntime-web. Данные голоса: Blizzard 2013, условия в vendor/piper/NOTICE.md.',
    files: ['vendor/piper/piper_phonemize.js', 'vendor/piper/piper_phonemize.wasm', 'vendor/piper/piper_phonemize.data', 'vendor/piper/ort.wasm.min.mjs', 'vendor/piper/ort-wasm-simd-threaded.mjs', 'vendor/piper/ort-wasm-simd-threaded.wasm', 'vendor/piper/en_US-lessac-medium.onnx', 'vendor/piper/en_US-lessac-medium.onnx.json'],
    sha: {
      'vendor/piper/piper_phonemize.js': 'fef0c2fc442d24fdef5c7c7cc37d5da2314407640fe11ab1bfe347c723dff19b',
      'vendor/piper/piper_phonemize.wasm': 'b777cd107a91d2bcc6a1ea46f2c26a662a7407394fe84589198aeaa83dd7a9d6',
      'vendor/piper/piper_phonemize.data': '29f1025eb23a5b5c192cd14a6efbce4509402ff265405072ee6f7d1a09b78f8c',
      'vendor/piper/ort.wasm.min.mjs': 'f53ed4792e758e7232f779d479eb8931b97ff3ab2e3b9a33ee00d1251ffdaad6',
      'vendor/piper/ort-wasm-simd-threaded.mjs': '745eb7c0ce6f18a6aa521971b2877babc7ffb27eecb58ab3bc6e5ef4692672e8',
      'vendor/piper/ort-wasm-simd-threaded.wasm': '207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea',
      'vendor/piper/en_US-lessac-medium.onnx': '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f',
      'vendor/piper/en_US-lessac-medium.onnx.json': 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0'
    }
  }, {
    id: 'denoise-hq', icon: 'sparkles', bytes: 34145101, name: 'Шумоподавление: качественное', size: '~33 МБ',
    desc: 'Нужен для «Качественнее» под «Убрать шум». Нейросеть DeepFilterNet3 (лицензия MIT или Apache-2.0) убирает шум точнее, чем обычное шумоподавление, но сохранение идёт дольше. Работает на устройстве.',
    files: ['vendor/deepfilter/index.js', 'vendor/deepfilter/df_bg.wasm'],
    sha: {
      'vendor/deepfilter/index.js': '23a28763f4ff796672fb7f83493f118966873857dfefd82256f63f0acb35b3b6',
      'vendor/deepfilter/df_bg.wasm': '596034b83a03b546f33daa14b791bcdb59655cb3a07053ac39ddb0ba42c52fa4'
    }
  }, {
    id: 'fonts', icon: 'image', bytes: 525492, name: 'Шрифты подписей', size: '~0.5 МБ',
    desc: 'Montserrat, Oswald, Playfair Display, Russo One, Pacifico, Caveat и Noto Sans (лицензия OFL-1.1). Подписи выглядят одинаково на любом телефоне, а Noto Sans рисует таджикские буквы ғ ӣ қ ӯ ҳ ҷ. Файлы подгружаются, когда нужны; компонент нужен, чтобы они работали без сети.',
    files: ['vendor/fonts/caveat-cyrillic-700-normal.woff2', 'vendor/fonts/caveat-cyrillic-ext-700-normal.woff2', 'vendor/fonts/caveat-latin-700-normal.woff2', 'vendor/fonts/caveat-latin-ext-700-normal.woff2', 'vendor/fonts/montserrat-cyrillic-700-normal.woff2', 'vendor/fonts/montserrat-cyrillic-ext-700-normal.woff2', 'vendor/fonts/montserrat-latin-700-normal.woff2', 'vendor/fonts/montserrat-latin-ext-700-normal.woff2', 'vendor/fonts/noto-sans-cyrillic-700-normal.woff2', 'vendor/fonts/noto-sans-cyrillic-ext-700-normal.woff2', 'vendor/fonts/noto-sans-latin-700-normal.woff2', 'vendor/fonts/noto-sans-latin-ext-700-normal.woff2', 'vendor/fonts/oswald-cyrillic-700-normal.woff2', 'vendor/fonts/oswald-cyrillic-ext-700-normal.woff2', 'vendor/fonts/oswald-latin-700-normal.woff2', 'vendor/fonts/oswald-latin-ext-700-normal.woff2', 'vendor/fonts/pacifico-cyrillic-400-normal.woff2', 'vendor/fonts/pacifico-cyrillic-ext-400-normal.woff2', 'vendor/fonts/pacifico-latin-400-normal.woff2', 'vendor/fonts/pacifico-latin-ext-400-normal.woff2', 'vendor/fonts/playfair-display-cyrillic-700-normal.woff2', 'vendor/fonts/playfair-display-latin-700-normal.woff2', 'vendor/fonts/playfair-display-latin-ext-700-normal.woff2', 'vendor/fonts/russo-one-cyrillic-400-normal.woff2', 'vendor/fonts/russo-one-latin-400-normal.woff2', 'vendor/fonts/russo-one-latin-ext-400-normal.woff2'],
    sha: {
      'vendor/fonts/caveat-cyrillic-700-normal.woff2': '7fe4c13bababc42c129a78f80d9280a8acda8688680f87107cf3ef48e95b1b5c',
      'vendor/fonts/caveat-cyrillic-ext-700-normal.woff2': '801c6c40009e18a77ed73a47a54d34c49457922ee97bff85cf16599a75d59935',
      'vendor/fonts/caveat-latin-700-normal.woff2': '08894f4b9504bd4bc81a723ca7c4dff87afc4112629d236612c652cd00c847bf',
      'vendor/fonts/caveat-latin-ext-700-normal.woff2': 'b5333cd65e4d9545aca9fa9288db225d44559a620667eb43e29881b17f945113',
      'vendor/fonts/montserrat-cyrillic-700-normal.woff2': '077b000a5990a39ee628a717f1126ce699a97f11ac939ccbb3f5411d48e42eeb',
      'vendor/fonts/montserrat-cyrillic-ext-700-normal.woff2': 'b4ae40dc94ce1b105d3b9cdcab5b0164daca0f6b055fa02ca63bdd15958688c1',
      'vendor/fonts/montserrat-latin-700-normal.woff2': '6f44ae0ce53291b47bc21d27027c99148c4d0bf7d49647b2019534bb54039beb',
      'vendor/fonts/montserrat-latin-ext-700-normal.woff2': '3d76e809d20f7aead49da49a3e95db36ae87b8be11a486f39723312aad051338',
      'vendor/fonts/noto-sans-cyrillic-700-normal.woff2': '61e9050d1c1f5c0a19609b5d79398ab92a24018a804dbf2c22cad8df598b6b51',
      'vendor/fonts/noto-sans-cyrillic-ext-700-normal.woff2': '250d4476accca1008ed34bd0d58b3d2d81abddc5251a050f08e6003c66b6b19e',
      'vendor/fonts/noto-sans-latin-700-normal.woff2': '9b1a9a36252c935ad8ceee87e3f5d33f605ba720d663cce1d8fc1f86f2d8c1b5',
      'vendor/fonts/noto-sans-latin-ext-700-normal.woff2': '956e8b2bd6c4f0e0d91df27211ce859708952bbfcaa303550b3d3ba5c8fb9634',
      'vendor/fonts/oswald-cyrillic-700-normal.woff2': 'e1ae4b2c16c494917dbb13a57f40e5fc6c87ca4b272597f1552f854db25bb114',
      'vendor/fonts/oswald-cyrillic-ext-700-normal.woff2': 'aac1960a1eb6ab69306f50e1372ad238b2705f594caf14117edabcba548252bf',
      'vendor/fonts/oswald-latin-700-normal.woff2': 'dc0bbf6674a33993298ae809547f2504eaa8a318070d35cfdd8e10ebc6bcb8af',
      'vendor/fonts/oswald-latin-ext-700-normal.woff2': 'fbd1d6037dd8b6c94bbe93c1c9d32e25b053ccab3c5be236e7e52ac6f03e351a',
      'vendor/fonts/pacifico-cyrillic-400-normal.woff2': '94e9612949ce30e2664ba869331f40df542812435c5419244c0b231ee3f05380',
      'vendor/fonts/pacifico-cyrillic-ext-400-normal.woff2': '9aa3e1bff3c0208402ba5876b993d7854a539465cd48ee3ea0aea33ef643124f',
      'vendor/fonts/pacifico-latin-400-normal.woff2': '6cf14f0b2b9c7d610223883ad0cd50c863c49874b1a3f08c349ad4b291905655',
      'vendor/fonts/pacifico-latin-ext-400-normal.woff2': '55fdba0df73f0395ab486682aaed989c98e03811de2833a672ce5a1e9b43529e',
      'vendor/fonts/playfair-display-cyrillic-700-normal.woff2': '14a118b0bd75324c2d80959cfa10c0e068591d73dcf0fb11f2e778131fc8710d',
      'vendor/fonts/playfair-display-latin-700-normal.woff2': '94e9c7642c4b32e1b7083e7393dc233a882035e3c8d67c50f80ffdc8b95be174',
      'vendor/fonts/playfair-display-latin-ext-700-normal.woff2': '975777be037e837d09f24300f162f05ddb6b5a231f646e5ffb7f9ca058259e0b',
      'vendor/fonts/russo-one-cyrillic-400-normal.woff2': '2ee5dcb991b98f5f8e73bc461085e749cd3c4786c1f3b6b1d34471bad822e9b1',
      'vendor/fonts/russo-one-latin-400-normal.woff2': '7bb4f7c7d8be88c7deb8dd071de95376b7827729a522bd9826d26dd04248ae0a',
      'vendor/fonts/russo-one-latin-ext-400-normal.woff2': 'b79c969a7d66a32a1beea489011dd858ba1a9a31a57f36f5abee691d0b1080f0'
    }
  }, {
    id: 'emoji', icon: 'sparkles', bytes: 1999420, name: 'Эмодзи', size: '~1.9 МБ',
    desc: 'Шрифт Noto Color Emoji (лицензия OFL-1.1). Эмодзи в подписях и наклейках выглядят одинаково на любом телефоне, а не так, как их рисует система. Подгружается, когда в тексте есть эмодзи; компонент нужен для работы без сети.',
    files: ['vendor/fonts/noto-color-emoji-emoji-400-normal.woff2'],
    sha: {
      'vendor/fonts/noto-color-emoji-emoji-400-normal.woff2': '138d4015116a588597948a5e78764c70c5505261b63623f5e90231652e53595b'
    }
  }, {
    id: 'mp3', icon: 'activity', bytes: 156043, name: 'Звук в MP3', size: '~0.15 МБ',
    desc: 'Нужен для формата MP3 («Только звук»). Кодировщик lamejs (лицензия LGPL-3.0). Работает на устройстве.',
    files: ['vendor/lamejs/lame.min.js'],
    sha: {
      'vendor/lamejs/lame.min.js': '15d285e2587b3bdbfd18a68de6ce07cc074f7480a82c3815da2dc1c348ec6df4'
    }
  }, {
    id: 'sounds', icon: 'activity', bytes: 2765775, name: 'Звуки и музыка', size: '~2.6 МБ',
    desc: 'Шесть готовых музыкальных дорожек и пять звуков (переход, наклейка). Сделаны для сайта, без чужих прав (CC0). Подгружаются, когда нужны; компонент нужен для работы без сети.',
    files: ['vendor/music/calm.mp3', 'vendor/music/epic.mp3', 'vendor/music/happy.mp3', 'vendor/music/lofi.mp3', 'vendor/music/mystery.mp3', 'vendor/music/upbeat.mp3', 'vendor/sounds/ding.mp3', 'vendor/sounds/pop.mp3', 'vendor/sounds/shutter.mp3', 'vendor/sounds/swish.mp3', 'vendor/sounds/whoosh.mp3'],
    sha: {
      'vendor/music/calm.mp3': 'cc99f6fd5eed9fbc607350b2c9511aa5356f1dea6780967037eec9753ed8886b',
      'vendor/music/epic.mp3': 'b66d598f692f6b806af181a865ef19325770ca6aaf2c8bd04ae816bb62c33cd1',
      'vendor/music/happy.mp3': '0b820600d0d1fe879ff2bafe5713bac41b0e6a01290eb83bf3dee29406114cb6',
      'vendor/music/lofi.mp3': '7139ebf1079ec7c56087ee7a677448dcd59df3768c530022231f231f4dd08305',
      'vendor/music/mystery.mp3': '2e695ff36440c8b45cc4998d0f8474cef55477ba93e93e1e899028370a3e7732',
      'vendor/music/upbeat.mp3': '886e73d3dbb60db0ce3aae9cf06b50d46ea9509ad0a7ddd489513fbba3327b93',
      'vendor/sounds/ding.mp3': '1058343c3652881dd685d5eee5ec34120f04dcf2095d614fad4998c1e0ea5212',
      'vendor/sounds/pop.mp3': 'cbc0caee4973db9ad5651c0af341f7823f7a5588b28531e64fb2401a695fa0b8',
      'vendor/sounds/shutter.mp3': '885a21eeac0879783a39cca569aabd6a227eeaac7d418edd2753e88095e41bcd',
      'vendor/sounds/swish.mp3': '82ae56eefe73f52f3cf1c21d52501ccb3186ed8807a984991e84baf6945b4f0e',
      'vendor/sounds/whoosh.mp3': '86415d58e4f020734e7152c1f712899db8a192bc3207cec0af4ff35563ab5142'
    }
  }, {
    id: 'yamnet', icon: 'activity', bytes: 28046227, name: 'Музыка и речь', size: '~26.7 МБ',
    desc: 'Находит в ролике музыку и речь (нейросеть YAMNet от Google, лицензия Apache-2.0). Нужен для «Не вырезать музыку» в блоке «Тишина». Работает на устройстве.',
    files: ['vendor/mediapipe/audio_bundle.mjs', 'vendor/mediapipe/wasm/audio_wasm_internal.js', 'vendor/mediapipe/wasm/audio_wasm_internal.wasm', 'vendor/mediapipe/yamnet.tflite'],
    sha: {
      'vendor/mediapipe/audio_bundle.mjs': '89e8706ed169753d0bf3aa21b368ed9ad617aa010b3ed73f6264ae97ecaeda61',
      'vendor/mediapipe/wasm/audio_wasm_internal.js': '5f5b88294e33ebb77780880e04921863fa8b5f0540fc7b4fed2e253a7d54cd03',
      'vendor/mediapipe/wasm/audio_wasm_internal.wasm': 'b5fe7c323bcb6b4d647d1f74e068dd963b8237d76d82ac510a47a2b1889d5a44',
      'vendor/mediapipe/yamnet.tflite': '4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf'
    }
  }, {
    id: 'speakers', icon: 'user', bytes: 47804146, name: 'Говорящие', size: '~45.6 МБ',
    desc: 'Отличает голоса друг от друга и красит подписи по говорящим. Нейросети pyannote (MIT) и CAM++ (Apache-2.0), движок sherpa-onnx (Apache-2.0). Работает на устройстве.',
    files: ['vendor/sherpa/path-shim.js', 'vendor/sherpa/sherpa-glue.js', 'vendor/sherpa/diarization.js', 'vendor/sherpa/sherpa-glue.wasm', 'vendor/sherpa/seg.int8.onnx', 'vendor/sherpa/campplus.onnx'],
    sha: {
      'vendor/sherpa/path-shim.js': 'b7105f9ff7d289b64d4b29006c884119aca2e99fe0756f779b4bfbcdcf502920',
      'vendor/sherpa/sherpa-glue.js': '910f9579457bfbd3cf0a622b5bf69a6806ce90abc3a702af32819a59c9dccc36',
      'vendor/sherpa/diarization.js': '1d77fa7d249b527ba6ba7b7a7fa0aa1eeb081af54e98b7efcbb92e5a2462d43a',
      'vendor/sherpa/sherpa-glue.wasm': '9c3a0caf3091c02b0027c5dfae4253bf9acecee3cd239008a46c0d6afe700b6a',
      'vendor/sherpa/seg.int8.onnx': 'd582f4b4c6b48205de7e0643c57df0df5615a3c176189be3fc461e9d18827b5d',
      'vendor/sherpa/campplus.onnx': '98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5'
    }
  }, {
    id: 'vosk', icon: 'activity', bytes: 45289308, name: 'Русский: Vosk', size: '~43.2 МБ',
    desc: 'Быстрое офлайн-распознавание русской речи для подписей (модель Vosk small, Apache-2.0, движок sherpa-onnx). Включается кнопкой «Русский (Vosk)» в блоке подписей. Только русский язык.',
    files: ['vendor/vosk/path-shim.js', 'vendor/vosk/sherpa-glue.js', 'vendor/vosk/asr.js', 'vendor/vosk/sherpa-glue.wasm', 'vendor/vosk/encoder.int8.onnx', 'vendor/vosk/decoder.onnx', 'vendor/vosk/joiner.int8.onnx', 'vendor/vosk/tokens.txt'],
    sha: {
      'vendor/vosk/path-shim.js': 'b7105f9ff7d289b64d4b29006c884119aca2e99fe0756f779b4bfbcdcf502920',
      'vendor/vosk/sherpa-glue.js': '910f9579457bfbd3cf0a622b5bf69a6806ce90abc3a702af32819a59c9dccc36',
      'vendor/vosk/asr.js': '8f199935c7a5b4ac8e474c3033d8079029a15ea2138f986812e8ad223ff0d33e',
      'vendor/vosk/sherpa-glue.wasm': '9c3a0caf3091c02b0027c5dfae4253bf9acecee3cd239008a46c0d6afe700b6a',
      'vendor/vosk/encoder.int8.onnx': 'e0db705e94ec35d803b1df4f40cda23d064e1142977c80ab288430b109777a9d',
      'vendor/vosk/decoder.onnx': '89b3088a9e20e1ef7f2e85ce1a3478afe6a9c4ac57369cabcc4beb8e95328ea0',
      'vendor/vosk/joiner.int8.onnx': 'b55784b071ab7512eab4c7c44e4f5478284ef33c83562cc6a249b972515a31e5',
      'vendor/vosk/tokens.txt': '93bbbc0bae6b78c0bbb743d4aa9fded3bb5ff3aac5f0200e3a769a5a05e0fdf6'
    }
  }, {
    id: 'lottie', icon: 'image', bytes: 2855034, name: 'Анимированные эмодзи', size: '~2.7 МБ',
    desc: '44 анимированных эмодзи Google Noto (лицензия CC BY 4.0: Animated emoji: Google Noto) и проигрыватель lottie-web (MIT). Включаются переключателем «Анимированное» у наклейки-смайла.',
    files: ['vendor/lottie/lottie_light_canvas.min.js', 'vendor/lottie/1f308.json', 'vendor/lottie/1f31f.json', 'vendor/lottie/1f355.json', 'vendor/lottie/1f381.json', 'vendor/lottie/1f382.json', 'vendor/lottie/1f389.json', 'vendor/lottie/1f3c6.json', 'vendor/lottie/1f440.json', 'vendor/lottie/1f44b.json', 'vendor/lottie/1f44d.json', 'vendor/lottie/1f44e.json', 'vendor/lottie/1f44f.json', 'vendor/lottie/1f494.json', 'vendor/lottie/1f4a1.json', 'vendor/lottie/1f4a5.json', 'vendor/lottie/1f4aa.json', 'vendor/lottie/1f4af.json', 'vendor/lottie/1f525.json', 'vendor/lottie/1f600.json', 'vendor/lottie/1f601.json', 'vendor/lottie/1f602.json', 'vendor/lottie/1f60a.json', 'vendor/lottie/1f60d.json', 'vendor/lottie/1f60e.json', 'vendor/lottie/1f618.json', 'vendor/lottie/1f621.json', 'vendor/lottie/1f62d.json', 'vendor/lottie/1f62e.json', 'vendor/lottie/1f631.json', 'vendor/lottie/1f634.json', 'vendor/lottie/1f648.json', 'vendor/lottie/1f64f.json', 'vendor/lottie/1f680.json', 'vendor/lottie/1f914.json', 'vendor/lottie/1f923.json', 'vendor/lottie/1f929.json', 'vendor/lottie/1f970.json', 'vendor/lottie/1f973.json', 'vendor/lottie/1f97a.json', 'vendor/lottie/26a1.json', 'vendor/lottie/270c.json', 'vendor/lottie/2728.json', 'vendor/lottie/2764.json', 'vendor/lottie/2b50.json'],
    sha: {
      'vendor/lottie/lottie_light_canvas.min.js': '0930bfecb5b5dad59dd9049a139fa957e57f70e0805fc94a311204e524e45e28',
      'vendor/lottie/1f308.json': 'e750f606615ddec792171cbd0f17994e1dd496d9ae794b21d57560a52d713688',
      'vendor/lottie/1f31f.json': '6a2654898edd8c50b76c08600850641eaec8d0098b753f2f5b4829fbd64f62bf',
      'vendor/lottie/1f355.json': '7b5333bee2158c31a93ccf425ce5a7aae54cb86cb60212ad2139cc7e0c4c9afb',
      'vendor/lottie/1f381.json': '7c8172f12a23c3b4c3e65e7064eb35924e5eaee64df2b339ca031de0667bef40',
      'vendor/lottie/1f382.json': '4caa1f1394aee19dab4f993afee1643b5589943d567a6a69f20f1f5b463c961d',
      'vendor/lottie/1f389.json': 'eab1fd7070bffd2965c12a80d2d91cff76683af65019f142acf9a553ee877b5c',
      'vendor/lottie/1f3c6.json': '3270e7b560f539cb92b454e9e1405ccd21d2210f212d96384a7aef488ab09765',
      'vendor/lottie/1f440.json': '0dfcabf677099ebe20efacf98f680cf3aeac6f7b647228acda73917c65e2120f',
      'vendor/lottie/1f44b.json': '11f8511c925e8ee908685b494a1cad1a2ea34f09a82c5c540d8e4805fe236dd6',
      'vendor/lottie/1f44d.json': 'a5803c4978c0760977aa08033ab0abcb5023945a47008261cd405815fc947698',
      'vendor/lottie/1f44e.json': '3c491a560e58a70f20c67f506a1228b9eeb03519f72c7e5050a1f35a8deee9f4',
      'vendor/lottie/1f44f.json': 'fc1d22422ac8ce686e9851ea69410d43dc7d244cc9c3a33cc768ffd2653a79e3',
      'vendor/lottie/1f494.json': 'b0589f638ae4bd20d9aa9119ac93ee4f30fce771fdc898e69d112240efbad618',
      'vendor/lottie/1f4a1.json': 'beccdc9a9a3d50ca382d3dfeecbade2f26af02c63fa2f1637c56b6ec449925de',
      'vendor/lottie/1f4a5.json': '0045d698832e0f485389cab1cc24c0c1cd2b4194accfffca53f31328d8aa0a54',
      'vendor/lottie/1f4aa.json': '92a40376944e3caa1720edcea3d8a51274eabf1d5a48d2a974912c221fe19e80',
      'vendor/lottie/1f4af.json': '8e48b464d7473e94e7b744a1774f4c3b7c7a6892faee8667f9e555ddf5160798',
      'vendor/lottie/1f525.json': '96199d8e8fea7d90196b95b9a9e56b13af43e3817efe037bd9aa1e5215579838',
      'vendor/lottie/1f600.json': 'b93b4e7f34019b29df77a873ea6583f5974008c0add4cac69f8f3b37c07a2426',
      'vendor/lottie/1f601.json': '7da983e240595498bfbac1b41e7d47cd65df2bcee488264b75f962cd4e846975',
      'vendor/lottie/1f602.json': 'ae479405485961c5c233d882bd2b8ddf54c24e7ddb48371e6346b04b6b57edca',
      'vendor/lottie/1f60a.json': '81b63e6a41d25180700660562a0681a0236f70db938b393fc154c7b335b9c1bf',
      'vendor/lottie/1f60d.json': '2351f649844d0211f0935346c6358b7cdd38e7f2fb42164b7ecedbb67f7954aa',
      'vendor/lottie/1f60e.json': '17ca3ea161b36f64e17a55c9f92ff3aa794e3036ce799aa1b55748ed3d72a977',
      'vendor/lottie/1f618.json': '20be88735ef8db8a1da3be4ac59fe5a2c00201f2945435b4a4202613579b5130',
      'vendor/lottie/1f621.json': '7233c926fc3509ed33d6185be3e288beb3af037e8cd9408d1638bf7395f964ac',
      'vendor/lottie/1f62d.json': '9f8b1a18099511d53356d870edd0e042323e0d2b023321ee144821e197f551ec',
      'vendor/lottie/1f62e.json': 'daa0118bbc4f628aaabde5b0c96ebf3980c7aca265700bb0da809cb9f4d0ffbd',
      'vendor/lottie/1f631.json': '159c6e05378b35fdb834c8981893162aad7935c3c7f52db5070caa0f47aca925',
      'vendor/lottie/1f634.json': '1fa14c30659503270104b54a7eefd082d7ebc039fc0bab280a6bd173fba3dcdd',
      'vendor/lottie/1f648.json': '6314f533f379a4c61e16ee2f4079b38322352d802caecc09ad11747227f7869a',
      'vendor/lottie/1f64f.json': '96c6f33baf19eb1e0fdcc2e16cd32bec25797022c66f66203721354491f0fd2f',
      'vendor/lottie/1f680.json': '2b6daf24cee4de340073838a7d97d07c097f2d3919b676d0e4e5fed8a2f23453',
      'vendor/lottie/1f914.json': '46405d972ad78a2fc917fa8e5786b0ebcdfdf644114be3c0941b98cb7e1c47c5',
      'vendor/lottie/1f923.json': 'da5832ec41e5b4b60a2668891bd0670c1495022096839b0b92d943cb85008aea',
      'vendor/lottie/1f929.json': '11faaec0e83c4f3b7c75f773ea33f40a71991b00a0ce97c6d6453c072a619f11',
      'vendor/lottie/1f970.json': 'c9fc242ce2d31e8660a5c6571363369faad508321443a015dac796e7cd133401',
      'vendor/lottie/1f973.json': '6cc02b10d9471287c26b188d5a9b64899da86543fde29b60ed5e5caf69776c3d',
      'vendor/lottie/1f97a.json': '5836f90b9c33b80bcc170699bc7021751dcb5f859e52f7e1aa7a611c495d622e',
      'vendor/lottie/26a1.json': '9a746760dea14bcfe68bfa995a571a63d20805631432cd24d286a122f1ff5a2e',
      'vendor/lottie/270c.json': '59e418cb624d594e8b5b7456bfb120c53408b1a70866259fd22dd5d742730251',
      'vendor/lottie/2728.json': '60b0b7e80faadfadef6972fbf63b707f01b022fe7662573dca0bbf76785863ad',
      'vendor/lottie/2764.json': '7925790edd7ec4a4da6ccb9491c61a2e03705182e7db263f12d8e46a8fcddb79',
      'vendor/lottie/2b50.json': '074dfd63037b9bcd30ad54f0f22fcde6c1bbba2b6611344d4b853fdc9dc8135f'
    }
  }, {
    id: 'hevc', icon: 'image', bytes: 424279, name: 'Программный HEVC', size: '~0.4 МБ',
    desc: 'Открывает видео H.265 (HEVC), которое браузер не умеет показывать: файл один раз переводится в H.264 на этом устройстве (декодер libde265, LGPL-3.0, звук переносится без потерь). Работает медленнее «железного» декодера: минута видео Full HD занимает несколько минут.',
    files: ['vendor/libde265/libde265.wasm', 'vendor/libde265/libde265.mjs', 'vendor/libde265/NOTICE', 'vendor/libde265/LICENSE-LGPL-3.0'],
    sha: {
      'vendor/libde265/libde265.wasm': '440c6bbc60af222e72141583ce583423b0b8dd3fe0b53e823fa2e99988eca5b8',
      'vendor/libde265/libde265.mjs': '3d431114c87569ff71b3a8f434c3a67ba8239fbef18cea80e2f22e5049d7b0ab',
      'vendor/libde265/NOTICE': '2b0d72bb37af8baa136c5d518a82fd928e8a814ea6c0c83a27478188c2452762',
      'vendor/libde265/LICENSE-LGPL-3.0': 'e3a994d82e644b03a792a930f574002658412f62407f5fee083f2555c5f23118'
    }
  }];
  var abs = function (p) { return new URL(p, location.href).href; };
  /* Компоненты лежат в файловой системе сайта (OPFS, папка aspect-video-components), а не в кэше сайта: их не сносит обновление версии.
     Service worker отдаёт их оттуда. Где OPFS нет (старый Safari), остаётся кэш сайта. */
  var COMP_DIR = 'aspect-video-components';
  var HAS_OPFS = !!(navigator.storage && navigator.storage.getDirectory && window.FileSystemFileHandle && FileSystemFileHandle.prototype.createWritable);
  var fname = function (p) { return encodeURIComponent(p); };
  async function cdir(create) { return (await navigator.storage.getDirectory()).getDirectoryHandle(COMP_DIR, { create: !!create }); }
  async function opfsSize(p) { try { return (await (await (await cdir()).getFileHandle(fname(p))).getFile()).size; } catch (e) { return -1; } }
  async function opfsDel(p) { try { await (await cdir()).removeEntry(fname(p)); } catch (e) { /* файла нет */ } }
  async function swCaches() {
    if (!('caches' in window)) return [];
    var keys = (await caches.keys()).filter(function (k) { return /^aspect-video-v\d+/.test(k); }).sort();
    return keys.length ? [await caches.open(keys[keys.length - 1])] : [];
  }
  /* 'ok' | 'part' | 'none' и где лежит: 'opfs' | 'cache' */
  /* комплект полный, если есть все файлы, кроме одного из двух wasm (второй нужен только на части устройств) */
  function compComplete(c, have) {
    var wasm = c.files.filter(function (f) { return /\.wasm$/.test(f); }), rest = c.files.filter(function (f) { return !/\.wasm$/.test(f); });
    return rest.every(function (f) { return have.indexOf(f) >= 0; }) && (!wasm.length || wasm.some(function (f) { return have.indexOf(f) >= 0; }));
  }
  async function compInfo(c) {
    var inO = [], inC = [], i, cs = await swCaches();
    if (HAS_OPFS) for (i = 0; i < c.files.length; i++) if ((await opfsSize(c.files[i])) > 0) inO.push(c.files[i]);
    if (cs.length) for (i = 0; i < c.files.length; i++) if (await cs[0].match(abs(c.files[i]), { ignoreSearch: true })) inC.push(c.files[i]);
    var okO = compComplete(c, inO), okC = compComplete(c, inC), any = inO.length || inC.length;
    return { st: okO || okC ? 'ok' : any ? 'part' : 'none', where: okO || inO.length >= inC.length ? 'opfs' : 'cache' };
  }
  /* Раньше файлы клали в кэш сайта: переносим в OPFS, чтобы они пережили обновление */
  async function migrateComps() {
    if (!HAS_OPFS) return;
    await opfsDel('js/faces-worker.js');          // скрипт воркера теперь всегда берётся из версии сайта
    try {
      var cs = await swCaches(); if (!cs.length) return;
      for (var k = 0; k < COMPS.length; k++) for (var j = 0; j < COMPS[k].files.length; j++) {
        var f = COMPS[k].files[j];
        if ((await opfsSize(f)) > 0) continue;
        var hit = await cs[0].match(abs(f), { ignoreSearch: true });
        if (hit && hit.ok) { await writeOpfs(f, hit); await cs[0].delete(abs(f), { ignoreSearch: true }); }
      }
    } catch (e) { /* перенос необязателен */ }
  }
  async function writeOpfs(p, res, onBytes) {
    var fh = await (await cdir(true)).getFileHandle(fname(p), { create: true }), w = await fh.createWritable(), got = 0;
    try {
      if (res.body && res.body.getReader) { var rd = res.body.getReader(); for (;;) { var r = await rd.read(); if (r.done) break; await w.write(r.value); got += r.value.length; if (onBytes) onBytes(r.value.length); } }
      else { var b = await res.blob(); await w.write(b); got = b.size; }
      if (!got) throw new Error('пустой файл ' + p);
      await w.close();
    } catch (e) { try { await w.abort(); } catch (e2) { /* уже закрыт */ } await opfsDel(p); throw e; }   // кусков не оставляем
    return got;
  }
  /* SHA-256 файла из OPFS: подменённый или битый файл не должен остаться в хранилище */
  async function sha256Of(p) {
    var buf = await (await (await cdir()).getFileHandle(fname(p))).getFile().then(function (f) { return f.arrayBuffer(); });
    var h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h), function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  }
  /* состояние идущих скачиваний: id → { done, total, idx, n, file, t0, last, speed, phase, ctrl } */
  var DL = {}, REF = {};
  var STATUS = { ok: ['Готово', 'ok'], part: ['Не полностью', 'part'], none: ['Не скачано', 'none'], busy: ['Скачивание', 'busy'] };
  function baseName(p) { return p.split('/').pop(); }
  function paintComp(c) {
    var r = REF[c.id], d = DL[c.id]; if (!r) return;
    r.row.classList.toggle('busy', !!d);
    if (!d) return;
    var frac = d.total ? Math.min(0.99, d.done / d.total) : 0, left = d.speed > 1000 ? (d.total - d.done) / d.speed : 0;
    r.bar.style.width = (d.phase === 'check' || d.phase === 'wait' ? Math.max(frac, 0.02) : frac) * 100 + '%';
    r.bar.parentNode.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    r.pct.textContent = Math.round(frac * 100) + '%';
    var line = d.phase === 'check' ? 'Проверяю подлинность: ' + baseName(d.file) : d.phase === 'wait' ? 'Подключаюсь…' : fmtBytes(d.done) + ' из ' + fmtBytes(d.total) + (d.speed > 1000 ? ' · ' + fmtBytes(d.speed) + '/с' : '') + (left > 1 ? ' · осталось ~' + Math.floor(left / 60) + ':' + String(Math.round(left % 60) % 60).padStart(2, '0') : '');
    r.pline.textContent = line;
    r.pfile.textContent = Math.min(d.idx + 1, d.n) + '/' + d.n + ' · ' + baseName(d.file);
  }
  async function drawComps() {
    var box = $('#compList'), mine = (drawComps.seq = (drawComps.seq || 0) + 1), frag = document.createDocumentFragment(), refs = {}, have = 0, tot = 0;
    if (!drawComps.migrated) { drawComps.migrated = true; await migrateComps(); }
    for (var i = 0; i < COMPS.length; i++) {
      var c = COMPS[i], inf = await compInfo(c), st = inf.st, busy = !!DL[c.id];
      if (st === 'ok') have++; tot += c.bytes || 0;
      var row = el('article', 'comp-card ' + (busy ? 'busy' : st));
      var ic = el('div', 'comp-ic'); ic.appendChild(svgIcon(c.icon || 'box'));
      var head = el('div', 'comp-head'), title = el('div', 'comp-title');
      var meta = el('div', 'comp-meta');
      var pill = el('span', 'comp-pill ' + (busy ? 'busy' : st), (busy ? STATUS.busy : STATUS[st])[0]);
      meta.append(el('span', 'comp-size', c.size), pill); title.append(el('b', '', c.name), meta); head.append(ic, title);
      var desc = el('p', 'comp-desc', c.desc);
      var where = el('small', 'comp-where', st === 'ok' ? 'Работает без интернета' + (inf.where === 'opfs' ? ' · хранится в памяти сайта, обновление его не стирает' : '') : st === 'part' ? 'Часть файлов осталась. Скачай заново, чтобы всё работало без интернета.' : 'С интернетом работает и так: файлы подгрузятся при первом использовании.');
      var prog = el('div', 'comp-prog');
      var track = el('div', 'bar'); track.setAttribute('role', 'progressbar'); track.setAttribute('aria-label', 'Скачивание: ' + c.name); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100'); track.setAttribute('aria-valuenow', '0');
      var bar = el('i'); track.appendChild(bar);
      var ptop = el('div', 'comp-ptop'), pline = el('span', 'comp-pline', '…'), pct = el('b', 'mono', '0%'); ptop.append(pline, pct);
      var pfile = el('small', 'comp-pfile', '');
      prog.append(ptop, track, pfile); prog.setAttribute('role', 'status');
      var acts = el('div', 'comp-acts');
      var dl = el('button', 'btn btn-tonal btn-sm', st === 'ok' ? 'Скачать заново' : 'Скачать'); dl.type = 'button';
      var cancel = el('button', 'btn btn-outlined btn-sm', 'Отменить'); cancel.type = 'button';
      var rm = el('button', 'btn btn-outlined btn-sm danger', 'Удалить'); rm.type = 'button'; rm.disabled = st === 'none';
      dl.addEventListener('click', (function (cc) { return function () { downloadComp(cc); }; })(c));
      cancel.addEventListener('click', (function (cc) { return function () { if (DL[cc.id] && DL[cc.id].ctrl) DL[cc.id].ctrl.abort(); }; })(c));
      rm.addEventListener('click', (function (cc) { return async function () { await removeComp(cc); toast('Удалено: ' + cc.name); drawComps(); drawStorage(); }; })(c));
      acts.append(dl, cancel, rm);
      var body = el('div', 'comp-body'); body.append(head, desc, where, prog, acts);
      row.append(body); frag.appendChild(row);
      refs[c.id] = { row: row, bar: bar, pct: pct, pline: pline, pfile: pfile };
    }
    if (mine === drawComps.seq) {                    // поздний старый вызов не затирает свежий
      REF = refs; box.replaceChildren(frag);
      var sum = $('#compSum'); if (sum) sum.textContent = 'Скачано: ' + have + ' из ' + COMPS.length;
      COMPS.forEach(paintComp);
    }
  }
  async function downloadComp(c) {
    if (DL[c.id]) return;
    var d = DL[c.id] = { done: 0, total: c.bytes || 1, idx: 0, n: c.files.length, file: c.files[0], t0: Date.now(), last: Date.now(), speed: 0, phase: 'wait', ctrl: new AbortController() };
    var onBytes = function (n) {
      d.done += n; d.acc = (d.acc || 0) + n; d.phase = 'get'; var now = Date.now(), dt = (now - d.last) / 1000;
      if (dt >= 0.5) { var inst = d.acc / dt; d.speed = d.speed ? d.speed * 0.7 + inst * 0.3 : inst; d.acc = 0; d.last = now; paintComp(c); }
    };
    drawComps();
    try {
      var okList = [], bad = '', fails = [], cs = HAS_OPFS ? [] : await swCaches();
      if (!HAS_OPFS && !cs.length) { toast('Сайт ещё не установлен для офлайна. Открой его по https и подожди минуту.', true); return; }
      for (var i = 0; i < c.files.length; i++) {
        d.idx = i; d.file = c.files[i]; d.phase = 'wait'; paintComp(c);
        try {
          var r = await fetch(abs(c.files[i]), { cache: 'reload', signal: d.ctrl.signal });
          if (!r.ok) { fails.push(baseName(c.files[i]) + ' (' + r.status + ')'); continue; }
          if (HAS_OPFS) {
            var before = d.done;
            await writeOpfs(c.files[i], r, onBytes);
            d.phase = 'check'; paintComp(c);
            if (c.sha && c.sha[c.files[i]] && window.crypto && crypto.subtle && (await sha256Of(c.files[i])) !== c.sha[c.files[i]]) {
              await opfsDel(c.files[i]); bad = c.files[i]; d.done = before; continue;
            }
          } else { await cs[0].put(abs(c.files[i]), r); d.done += 1; }
          okList.push(c.files[i]);
        } catch (e) { if (e && e.name === 'AbortError') throw e; fails.push(baseName(c.files[i]) + ' (' + ((e && e.message) || 'ошибка') + ')'); /* один из wasm может отсутствовать, это не ошибка */ }
      }
      var ok = okList.length;
      if (HAS_OPFS && ok && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e3) { /* браузер решит сам */ } }
      if (bad) { toast('Файл не прошёл проверку подлинности и не сохранён: ' + bad, true); return; }
      var full = compComplete(c, okList);
      var miss = fails.filter(function (f) { return !/\.wasm \(/.test(f) || !okList.some(function (g) { return /\.wasm$/.test(g); }); });
      if (!full && miss.length) logError(new Error('компонент ' + c.id + ': ' + miss.join(', ')), 'компоненты');
      toast(full ? 'Скачано: ' + c.name : 'Скачано не всё' + (miss.length ? ': ' + miss.join(', ') + '.' : '.') + (miss.some(function (f) { return /\(404\)/.test(f); }) ? ' Файла нет на сайте: его надо добавить в папку vendor и обновить сайт.' : ' Проверь соединение и повтори.'), !full, { ms: 9000 });
    } catch (e) {
      if (e && e.name === 'AbortError') toast('Скачивание остановлено: ' + c.name);
      else { logError(e, 'компоненты'); toast('Не получилось скачать: ' + (e && e.message), true); }
    } finally { delete DL[c.id]; drawComps(); drawStorage(); }
  }
  async function removeComp(c) {
    var cs = await swCaches();
    var sweep = async function () {
      for (var j = 0; j < c.files.length; j++) {
        if (HAS_OPFS) await opfsDel(c.files[j]);
        for (var i = 0; i < cs.length; i++) await cs[i].delete(abs(c.files[j]), { ignoreSearch: true });
      }
    };
    await sweep();
    await new Promise(function (r) { setTimeout(r, 700); });   // файл, который грузился в этот момент, мог лечь в хранилище уже после удаления
    await sweep();
  }

  /* ---------- Место на устройстве ---------- */
  async function opfsInfo() {
    if (!AV.hasOpfs()) return null;
    var n = 0, size = 0;
    try {
      var root = await navigator.storage.getDirectory();
      for await (var e of root.values()) { if (e.kind === 'file') { n++; size += (await e.getFile()).size; } }
    } catch (err) { /* нет доступа */ }
    return { n: n, size: size };
  }
  async function drawStorage() {
    var out = $('#storageOut'); out.replaceChildren();
    var add = function (a, b) { var r = el('div', 'sp-row'); r.append(el('span', '', a), el('b', '', b)); out.append(r); };
    try {
      var est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
      if (est) { add('Занято сайтом', fmtBytes(est.usage || 0)); add('Свободно для записи', fmtBytes(Math.max(0, (est.quota || 0) - (est.usage || 0)))); }
      var o = await opfsInfo();
      if (o) add('Временные файлы записи', o.n ? o.n + ' шт., ' + fmtBytes(o.size) : 'нет');
      var cs = await swCaches(), nf = 0;
      if (cs.length) nf = (await cs[0].keys()).length;
      add('Файлов сайта в кэше', cs.length ? String(nf) : 'кэша пока нет');
      if (HAS_OPFS) {
        var cn = 0, cb = 0;
        try { var d = await cdir(); for await (var ent of d.values()) { if (ent.kind === 'file') { cn++; cb += (await ent.getFile()).size; } } } catch (e4) { /* папки ещё нет */ }
        add('Компоненты в памяти сайта', cn ? cn + ' шт., ' + fmtBytes(cb) : 'нет');
      }
    } catch (e) { out.textContent = 'Не удалось получить данные.'; }
  }
  $('#storageRefresh').addEventListener('click', drawStorage);
  $('#tmpClear').addEventListener('click', async function () {
    var inUse = window.AVApp && window.AVApp.results().some(function (r) { return r.streamed; });
    if (inUse && !confirm('Готовые видео из списка перестанут скачиваться. Удалить временные файлы?')) return;
    await AV.cleanOpfs(); toast('Временные файлы удалены'); drawStorage();
  });
  document.addEventListener('avtab', function (e) { if (e.detail === 'components') { drawComps(); drawStorage(); } });
  if (window.AVTab === 'components') { drawComps(); drawStorage(); }
})();
