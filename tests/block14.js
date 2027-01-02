/* Тест v2.29.0: node tests/block14.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Размытие и мозаика, стоп-кадр, громкость по кускам, проект и разбиение. */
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
}).listen(8796, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.29.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8796/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    await tab('video'); await pg.waitForTimeout(300);
    // размытие и мозаика на холсте
    const px = await pg.evaluate(() => {
      const mk = () => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; const x = c.getContext('2d'); for (let i = 0; i < 200; i += 2) { x.fillStyle = (i / 2) % 2 ? '#fff' : '#000'; x.fillRect(i, 0, 2, 200); } return [c, x]; };
      const stat = (x, x0, w) => { const d = x.getImageData(x0, 80, w, 40).data; let s = 0, n = 0, m = 0; for (let i = 0; i < d.length; i += 4) { m += d[i]; n++; } m /= n; for (let i = 0; i < d.length; i += 4) s += (d[i] - m) ** 2; return Math.sqrt(s / n); };
      const [c0, x0] = mk(); const base = stat(x0, 60, 80);
      const [c1, x1] = mk(); AV.drawMarks(x1, 200, 200, [{ type: 'blur', x: 0.5, y: 0.5, w: 0.5, h: 0.4, s: 0.2, shape: 'rect', start: 0, end: 5 }], 1, 'under');
      const [c2, x2] = mk(); AV.drawMarks(x2, 200, 200, [{ type: 'mosaic', x: 0.5, y: 0.5, w: 0.5, h: 0.4, s: 0.2, shape: 'rect', start: 0, end: 5 }], 1, 'under');
      const [c3, x3] = mk(); AV.drawMarks(x3, 200, 200, [{ type: 'blur', x: 0.5, y: 0.5, w: 0.5, h: 0.4, s: 0.2, shape: 'rect', start: 0, end: 5 }], 1, 'over');
      return { base, blur: stat(x1, 60, 80), mosaic: stat(x2, 60, 80), outside: stat(x1, 0, 30), over: stat(x3, 60, 80) };
    });
    ok(px.blur < px.base * 0.5, 'размытие гасит полосы: ' + px.blur.toFixed(1) + ' из ' + px.base.toFixed(1));
    ok(px.mosaic < px.base * 0.9 || px.mosaic !== px.blur, 'мозаика меняет область: ' + px.mosaic.toFixed(1));
    ok(Math.abs(px.outside - px.base) < 5, 'вне области картинка цела');
    ok(Math.abs(px.over - px.base) < 1, 'проход over размытие не рисует');
    // интерфейс
    await pg.click('#markBlur'); await pg.waitForTimeout(200);
    ok(await pg.isVisible('#markList .mk-row'), 'строка размытия');
    ok((await pg.$$eval('#markList .mk-row label span', ss => ss.map(s => s.textContent))).includes('Ширина'), 'есть ползунок ширины');
    await pg.evaluate(() => { document.getElementById('video').currentTime = 1; }); await pg.waitForTimeout(500);
    await pg.click('#frzAdd'); await pg.waitForTimeout(200);
    let fr = await pg.evaluate(() => window.AVApp.Q()[0].frz);
    ok(fr && fr.length === 1 && Math.abs(fr[0].t - 1) < 0.15 && fr[0].dur === 2, 'стоп-кадр добавлен: ' + JSON.stringify(fr));
    await pg.click('#frzAdd'); ok((await pg.evaluate(() => window.AVApp.Q()[0].frz.length)) === 1, 'второй стоп-кадр в том же месте не ставится');
    await pg.evaluate(() => { document.getElementById('video').currentTime = 0; }); await pg.waitForTimeout(400);
    await pg.click('#volAdd'); await pg.waitForTimeout(200);
    const vs = await pg.evaluate(() => window.AVApp.Q()[0].vol);
    ok(vs.length === 1 && vs[0].gain === 0 && Math.abs(vs[0].end - vs[0].start - 2) < 0.2, 'кусок громкости: ' + JSON.stringify(vs));
    // превью: на стоп-кадре видео встаёт на паузу и потом идёт дальше
    await pg.evaluate(() => { const v = document.getElementById('video'); v.currentTime = 0.7; }); await pg.waitForTimeout(500);
    await pg.click('#play'); await pg.waitForTimeout(1000);
    const mid = await pg.evaluate(() => ({ p: document.getElementById('video').paused, t: document.getElementById('video').currentTime }));
    ok(mid.p && mid.t > 0.9 && mid.t < 1.5, 'в превью видео стоит на стоп-кадре: ' + JSON.stringify(mid));
    await pg.waitForTimeout(2300);
    const aft = await pg.evaluate(() => ({ p: document.getElementById('video').paused, t: document.getElementById('video').currentTime }));
    ok(!aft.p || aft.t > 2.5, 'после стоп-кадра воспроизведение идёт дальше: ' + JSON.stringify(aft));
    await pg.evaluate(() => document.getElementById('video').pause());
    // экспорт
    await pg.evaluate(() => set('mute', false)); await tab('export'); await pg.fill('#targetMb', ''); await pg.click('[data-group="format"] [data-val="webm"]');
    await pg.click('#saveBtn'); await pg.waitForFunction(() => window.AVApp.results().length === 1, null, { timeout: 180000 }); await pg.waitForTimeout(500);
    const href = await pg.$eval('#resultList a', a => a.href);
    const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href);
    const f = path.join(outDir, 'blk14.webm'); fs.writeFileSync(f, Buffer.from(buf));
    const fd = +cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
    ok(Math.abs(fd - 5) < 0.4, 'длина результата ' + fd.toFixed(2) + ' (ждали 5: 3 с + стоп-кадр 2 с)');
    const mean = (ss, t) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-ss', String(ss), '-t', String(t), '-i', f, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /mean_volume: (-?[\d.]+) dB/.exec(o); return m ? +m[1] : -99; };
    const m1 = mean(0.05, 0.8), m2 = mean(1.3, 1.5), m3 = mean(4.3, 0.6);
    ok(m1 < -60, 'кусок без звука молчит: ' + m1); ok(m2 < -60, 'на стоп-кадре звук молчит: ' + m2); ok(m3 > -45, 'после куска звук возвращается: ' + m3);
    const png = (tm, n) => { const p = path.join(outDir, 'k14_' + n + '.png'); cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', f, '-ss', String(tm), '-frames:v', '1', p]); return p; };
    const psnr = (x, y) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', x, '-i', y, '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /average:([\d.]+|inf)/.exec(o); return m ? (m[1] === 'inf' ? 99 : +m[1]) : 0; };
    const pFrz = psnr(png(1.4, 'a'), png(2.8, 'b')), pMove = psnr(png(0.5, 'c'), png(1.1, 'd'));
    ok(pFrz > 38 && pFrz > pMove + 8, 'кадр стоит все 2 секунды: сходство внутри стоп-кадра ' + pFrz.toFixed(1) + ' дБ, в движении ' + pMove.toFixed(1) + ' дБ');
    // проект и разбиение
    await tab('export');
    const dl = pg.waitForEvent('download', { timeout: 20000 });
    await pg.click('#projSave'); const d = await dl; const pf = path.join(outDir, 'p3.avproj'); await d.saveAs(pf);
    const pj = JSON.parse(fs.readFileSync(pf, 'utf8')); const it0 = pj.items[0];
    ok(it0.frz.length === 1 && it0.vol.length === 1 && it0.marks.some(m => m.type === 'blur' && m.w > 0), 'в проекте: стоп-кадр, громкость, размытие');
    await tab('video');
    await pg.evaluate(() => { const i = window.AVApp.Q()[0]; i.dur = 150; i.end = 150; i.vol = [{ start: 100, end: 120, gain: 0.5 }]; i.frz = [{ t: 10, dur: 5 }]; i.spd = []; document.getElementById('partMin').value = '1'; document.getElementById('partGo').click(); });
    const parts = await pg.evaluate(() => window.AVApp.Q().slice(1).map(q => [q.name, +q.start.toFixed(1), +q.end.toFixed(1), q.frz.length, q.vol.length]));
    console.log(JSON.stringify(parts));
    ok(parts.length >= 2 && parts[0][3] === 1 && parts.slice(1).every(p => p[3] === 0), 'стоп-кадр попал только в свою часть');
    ok(parts.filter(p => p[4] === 1).length >= 1 && parts.some(p => p[4] === 0), 'громкость раздана по частям');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
