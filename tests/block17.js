/* Тест v2.27.0: node tests/block17.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Анимация наклеек, картинка в картинке, голос, обложка. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
fs.mkdirSync(outDir, { recursive: true });
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8799, async () => {
  const b = await chromium.launch(Object.assign(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {}, { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }));
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU', permissions: ['microphone'] });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.27.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    const dur = f => +cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
    const psnr = (x, y) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', x, '-i', y, '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /average:([\d.]+|inf)/.exec(o); return m ? (m[1] === 'inf' ? 99 : +m[1]) : 0; };
    const png = (f, tm, n) => { const p = path.join(outDir, 'k17_' + n + '.png'); cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(tm), '-i', f, '-frames:v', '1', p]); return p; };
    const load = async () => {
      await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
      await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    };
    const exportOne = async (name) => {
      await tab('export'); await pg.fill('#targetMb', '');
      const n0 = await pg.evaluate(() => window.AVApp.results().length);
      await pg.click('#saveBtn'); await pg.waitForFunction(k => window.AVApp.results().length === k + 1, n0, { timeout: 180000 }); await pg.waitForTimeout(400);
      const href = await pg.evaluate(() => document.querySelectorAll('#resultList a')[0].href);
      const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href);
      const f = path.join(outDir, name); fs.writeFileSync(f, Buffer.from(buf)); return f;
    };
    await load(); await tab('video');
    // анимация наклейки: «появление» маленькая в начале, полная позже
    const an = await pg.evaluate(() => {
      const draw = (anim, t, extra) => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 200, 200);
        AV.drawMarks(x, 200, 200, [Object.assign({ type: 'arrow', x: 0.3, y: 0.5, s: 0.3, w: 0.05, h: 0.05, shape: 'rect', rot: 0, color: '#ff0000', start: 0, end: 5, anim }, extra || {})], t, 'over');
        const d = x.getImageData(0, 0, 200, 200).data; let n = 0, sx = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 100) { n++; sx += (i / 4) % 200; } return { n, cx: n ? sx / n : 0 }; };
      return { none: draw('none', 1), popA: draw('pop', 0.02), popB: draw('pop', 1), m0: draw('move', 0.01, { x2: 0.7, y2: 0.5 }), m1: draw('move', 4.9, { x2: 0.7, y2: 0.5 }) };
    });
    console.log('  ' + JSON.stringify(an));
    ok(an.none.n > 200 && an.popA.n < an.popB.n * 0.5, 'появление: сначала мелко (' + an.popA.n + '), потом полный размер (' + an.popB.n + ')');
    ok(an.m1.cx > an.m0.cx + 40, 'движение: центр сдвинулся ' + an.m0.cx.toFixed(0) + ' → ' + an.m1.cx.toFixed(0));
    // интерфейс анимации в карточке меток
    await tab('wm').catch(() => {});
    // картинка в картинке: красное фото в правом нижнем углу
    await tab('video');
    const red = cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=120x120', '-frames:v', '1', path.join(outDir, 'red.png')]);
    await pg.setInputFiles('#pipFile', path.join(outDir, 'red.png')); await pg.waitForFunction(() => !document.getElementById('pipOpts').hidden, null, { timeout: 15000 });
    await pg.evaluate(() => { set('pipPos', 'br'); set('pipSize', 30); set('pipStart', 0); set('pipRound', false); set('mute', true); });
    await tab('export'); await pg.click('[data-group="format"] [data-val="webm"]');
    const fp = await exportOne('pip17.webm');
    const px = (f, tm, xr, yr) => { const o = cp.spawnSync('sh', ['-c', `ffmpeg -v error -ss ${tm} -i ${f} -frames:v 1 -vf "crop=iw*0.08:ih*0.04:iw*${xr}:ih*${yr},scale=1:1,format=rgb24" -f rawvideo - | od -An -tu1 -v`], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean).map(Number); return o; };
    const br = px(fp, 1, 0.85, 0.9), tl = px(fp, 1, 0.05, 0.05);
    console.log('  правый нижний ' + br + ', левый верхний ' + tl);
    ok(br[0] > 180 && br[1] < 90 && br[2] < 90, 'картинка в картинке красная в правом нижнем углу');
    ok(!(tl[0] > 180 && tl[1] < 90 && tl[2] < 90), 'в левом верхнем углу её нет');
    // видео в углу, секунда появления 1
    await tab('video');
    await pg.setInputFiles('#pipFile', path.join(fx, 'a.webm')); await pg.waitForFunction(() => window.AVApp && !document.getElementById('pipStatus').textContent.startsWith('Ничего') && /a\.webm/.test(document.getElementById('pipStatus').textContent), null, { timeout: 15000 });
    await pg.evaluate(() => { set('pipStart', 1); set('pipPos', 'tl'); });
    await tab('export'); const fv = await exportOne('pipv17.webm');
    const ref = await (async () => { await tab('video'); await pg.click('#pipClear'); return exportOne('nopip17.webm'); })();
    ok(psnr(png(fv, 0.5, 'v1'), png(ref, 0.5, 'r1')) > 35, 'до секунды появления кадр без второго видео');
    ok(psnr(png(fv, 2, 'v2'), png(ref, 2, 'r2')) < 30, 'после неё второе видео в кадре');
    // обложка
    await tab('video');
    await pg.evaluate(() => { document.getElementById('video').currentTime = 1; }); await pg.waitForTimeout(500);
    await pg.click('#coverTake'); await pg.waitForFunction(() => !document.getElementById('coverClear').hidden, null, { timeout: 10000 });
    ok(true, 'обложка взята');
    await pg.evaluate(() => set('coverFirst', true));
    await tab('export'); await pg.click('[data-group="format"] [data-val="mp4"]');
    const fm = await exportOne('cover17.mp4');
    const streams = cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type:stream_disposition=attached_pic', '-of', 'csv=p=0', fm], { encoding: 'utf8' }).stdout;
    console.log('  потоки: ' + streams.replace(/\n/g, ' | '));
    ok(/mjpeg|png/.test(streams), 'в MP4 есть обложка (attached pic)');
    ok(Math.abs(dur(fm) - 3) < 0.3, 'длина с обложкой прежняя ' + dur(fm).toFixed(2));
    const cf = psnr(png(fm, 0.05, 'c1'), png(fm, 1.0, 'c2')); const nf = psnr(png(fm, 0.05, 'c1'), png(fm, 0.5, 'c3'));
    console.log('  первый кадр к кадру 1 с: ' + cf.toFixed(1) + ' дБ, к кадру 0,5 с: ' + nf.toFixed(1));
    ok(cf > nf + 3, 'первыми кадрами стоит выбранный кадр');
    // голос с микрофона (поддельный микрофон Chromium)
    await load(); await tab('video');
    await pg.click('#voiceRec'); await pg.waitForTimeout(1800); await pg.click('#voiceRec');
    await pg.waitForFunction(() => !document.getElementById('voiceClear').hidden, null, { timeout: 15000 });
    ok(/Записано/.test(await pg.textContent('#voiceStatus')), 'голос записан: ' + (await pg.textContent('#voiceStatus')));
    await pg.evaluate(() => { set('mute', true); });
    await tab('export'); await pg.click('[data-group="format"] [data-val="webm"]');
    const fa = await exportOne('voice17.webm');
    const hasA = cp.spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', fa], { encoding: 'utf8' }).stdout.trim();
    ok(hasA.length > 0 && Math.abs(dur(fa) - 3) < 0.4, 'в результате есть звук с голосом, длина ' + dur(fa).toFixed(2));
    const vo = cp.spawnSync('ffmpeg', ['-v', 'info', '-ss', '0.2', '-t', '1', '-i', fa, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const mv = /max_volume: (-?[\d.]+) dB/.exec(vo);
    ok(mv && +mv[1] > -50, 'голос слышен: максимум ' + (mv && mv[1]) + ' дБ');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
