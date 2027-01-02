// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/* Aspect Studio Video — «Проверить устройство»: что умеет этот браузер (кодеки, 4K и 120 к/с, запись на диск, память),
   и что из этого нужно для работы сайта. Отчёт можно скопировать и показать, когда что-то не открывается. Ничего не отправляется. */
(function () {
  var AV = (window.AV = window.AV || {});
  function enc(cfg) { try { return VideoEncoder.isConfigSupported(cfg).then(function (r) { return !!(r && r.supported); }, function () { return false; }); } catch (e) { return Promise.resolve(false); } }
  function dec(cfg) { try { return VideoDecoder.isConfigSupported(cfg).then(function (r) { return !!(r && r.supported); }, function () { return false; }); } catch (e) { return Promise.resolve(false); } }
  function aenc(cfg) { try { return AudioEncoder.isConfigSupported(cfg).then(function (r) { return !!(r && r.supported); }, function () { return false; }); } catch (e) { return Promise.resolve(false); } }
  function row(name, ok, yes, no, warn) { return { name: name, state: ok ? 'ok' : (warn ? 'warn' : 'no'), note: ok ? yes : no }; }

  AV.compatReport = async function () {
    var out = [], wc = typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined';
    out.push(row('WebCodecs (кодирование видео)', wc, 'доступно', 'нет: сохранить видео нельзя. Нужен Chrome, Edge, Safari 16.4+ или новый Firefox.'));
    if (wc) {
      var r = await Promise.all([
        enc({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 8e6, framerate: 30 }),
        enc({ codec: 'avc1.640033', width: 3840, height: 2160, bitrate: 25e6, framerate: 30 }),
        enc({ codec: 'avc1.640033', width: 1920, height: 1080, bitrate: 20e6, framerate: 120 }),
        enc({ codec: 'hvc1.1.6.L120.B0', width: 1920, height: 1080, bitrate: 6e6, framerate: 30 }),
        enc({ codec: 'av01.0.08M.08', width: 1920, height: 1080, bitrate: 5e6, framerate: 30 }),
        enc({ codec: 'vp09.00.40.08', width: 1920, height: 1080, bitrate: 6e6, framerate: 30 }),
        dec({ codec: 'avc1.640028', codedWidth: 1920, codedHeight: 1080 }),
        dec({ codec: 'hvc1.1.6.L93.B0', codedWidth: 1920, codedHeight: 1080 }),
        dec({ codec: 'av01.0.08M.08', codedWidth: 1920, codedHeight: 1080 }),
        aenc({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 }),
        aenc({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 96000 })
      ]);
      out.push(row('Сохранение H.264, Full HD', r[0], 'сохранение возможно', 'нельзя: в MP4 сохранить не получится'));
      out.push(row('Сохранение H.264, 4K', r[1], 'сохранение возможно', 'нельзя: для 4K уменьшите размер до Full HD', true));
      out.push(row('Сохранение 120 кадров/с', r[2], 'сохранение возможно', 'нельзя: выберите до 60 к/с', true));
      out.push(row('Сохранение H.265 (HEVC)', r[3], 'сохранение возможно, файлы меньше', 'нельзя: используйте H.264', true));
      out.push(row('Сохранение AV1', r[4], 'сохранение возможно, файлы самые маленькие', 'нельзя: используйте H.264', true));
      out.push(row('Сохранение WebM (VP9)', r[5], 'сохранение возможно', 'не поддерживается', true));
      out.push(row('Чтение видео H.264', r[6], 'чтение возможно', 'нет: большинство файлов не откроется'));
      out.push(row('Чтение видео H.265 (HEVC)', r[7], 'чтение возможно', 'нет: такие видео откроются через компонент «Программный HEVC» (вкладка «Компоненты»)', true));
      out.push(row('Чтение видео AV1', r[8], 'чтение возможно', 'нет: такие видео надо перевести в H.264', true));
      out.push(row('Звук AAC (для MP4)', r[9], 'звук доступен', 'нет: звук в MP4 не сохранится', true));
      out.push(row('Звук Opus (для WebM)', r[10], 'звук доступен', 'не поддерживается', true));
    }
    var opfs = !!(navigator.storage && navigator.storage.getDirectory);
    var q = null; try { q = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) { q = null; }
    out.push(row('Запись на диск (OPFS)', opfs, q && q.quota ? 'доступно, места до ' + (q.quota >= 1073741824 ? (q.quota / 1073741824).toFixed(1) + ' ГБ' : Math.round(q.quota / 1048576) + ' МБ') : 'доступно', 'нет: большие файлы собираются в памяти, длинные видео могут не поместиться', true));
    var mem = navigator.deviceMemory;
    out.push(row('Память устройства', !mem || mem >= 4, mem ? 'около ' + mem + ' ГБ' : 'браузер не сообщает объём', 'около ' + mem + ' ГБ: длинное Full HD сохраняйте частями', true));
    out.push({ name: 'Ядра процессора', state: 'ok', note: String(navigator.hardwareConcurrency || 'число ядер неизвестно') });
    out.push(row('Экран не гаснет при сохранении', !!navigator.wakeLock, 'доступно', 'нет: не выключайте экран во время сохранения', true));
    out.push(row('Поделиться файлом', !!(navigator.canShare && navigator.share), 'доступно', 'нет: только «Скачать»', true));
    out.push(row('Сохранение в выбранную папку', !!window.showDirectoryPicker, 'доступно', 'нет: файлы сохраняются в «Загрузки»', true));
    out.push(row('Работа без сети', 'serviceWorker' in navigator && location.protocol !== 'file:', 'включена на этом устройстве', 'нет: откройте сайт по адресу https, не из файла', true));
    var gl = false; try { gl = !!document.createElement('canvas').getContext('webgl2'); } catch (e) { gl = false; }
    out.push(row('Графика WebGL 2', gl, 'доступно', 'нет: часть эффектов будет медленнее', true));
    return out;
  };
  /* Короткий итог одной строкой и текст для копирования */
  AV.compatSummary = function (rows) {
    var no = rows.filter(function (r) { return r.state === 'no'; }), warn = rows.filter(function (r) { return r.state === 'warn'; });
    if (no.length) return 'Есть проблемы: ' + no.map(function (r) { return r.name; }).join(', ') + '.';
    if (warn.length) return 'Всё главное работает. Не поддерживается (не страшно): ' + warn.map(function (r) { return r.name; }).join(', ') + '.';
    return 'Устройство умеет всё, что использует сайт.';
  };
  AV.compatText = function (rows) {
    var mark = { ok: 'да', warn: 'нет', no: 'НЕТ' };
    return 'Aspect Studio Video v' + (typeof APP_VERSION !== 'undefined' ? APP_VERSION : '') + '\n' + navigator.userAgent + '\n\n' + rows.map(function (r) { return mark[r.state] + '  ' + r.name + ': ' + r.note; }).join('\n') + '\n\n' + AV.compatSummary(rows);
  };
})();
