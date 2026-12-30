/* Тест v2.21.0: node tests/block16.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Цвет, реверс, переходы при склейке. */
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
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.21.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    await tab('video'); await pg.waitForTimeout(300);
    // цвет на холсте
    const cg = await pg.evaluate(() => {
      const mk = () => { const c = document.createElement('canvas'); c.width = 40; c.height = 40; const x = c.getContext('2d'); x.fillStyle = '#c86432'; x.fillRect(0, 0, 40, 40); return x; };
      const px = x => Array.from(x.getImageData(5, 5, 1, 1).data.slice(0, 3));
      const out = { base: px(mk()) };
      let x = mk(); AV.colorGrade(x, 40, 40, { b: 0, c: 0, s: 0, w: 0, f: 'bw' }); out.bw = px(x);
      x = mk(); AV.colorGrade(x, 40, 40, { b: 30, c: 0, s: 0, w: 0, f: 'none' }); out.bright = px(x);
      x = mk(); AV.colorGrade(x, 40, 40, { b: 0, c: 0, s: 0, w: 30, f: 'none' }); out.warm = px(x);
      x = mk(); AV.colorGrade(x, 40, 40, { b: 0, c: 0, s: 0, w: 0, f: 'sepia' }); out.sepia = px(x);
      out.has = [AV.hasGrade(null), AV.hasGrade({ b: 0, c: 0, s: 0, w: 0, f: 'none' }), AV.hasGrade({ b: 1, c: 0, s: 0, w: 0, f: 'none' })];
      return out;
    });
    ok(Math.max(...cg.bw) - Math.min(...cg.bw) < 12, 'чёрно-белый: цвет ушёл ' + cg.bw);
    ok(cg.bright[0] > cg.base[0] + 40, 'яркость поднимает: ' + cg.base + ' → ' + cg.bright);
    ok(cg.warm[0] > cg.base[0] && cg.warm[2] < cg.base[2], 'тепло: красного больше, синего меньше');
    ok(cg.sepia[0] > cg.sepia[2] + 20, 'сепия коричневатая ' + cg.sepia);
    ok(!cg.has[0] && !cg.has[1] && cg.has[2], 'hasGrade различает нулевые настройки');
    // интерфейс цвета: превью меняется
    const chroma = () => pg.evaluate(() => { const c = document.getElementById('preview'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let s = 0, n = 0; for (let i = 0; i < d.length; i += 160) { s += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]); n++; } return s / n; });
    const c0 = await chroma();
    await pg.click('#colorCard [data-group="colFilter"] [data-val="bw"]'); await pg.waitForTimeout(500);
    const c1 = await chroma();
    ok(c0 > 40 && c1 < c0 * 0.35, 'фильтр «Чёрно-белый» убирает цвет в превью: ' + c0.toFixed(0) + ' → ' + c1.toFixed(0));
    await pg.click('#colReset'); await pg.waitForTimeout(400);
    ok(Math.abs(await chroma() - c0) < 3, 'сброс возвращает цвет');
    // реверс
    await pg.click('#revBtn'); await pg.waitForTimeout(200);
    ok(await pg.evaluate(() => window.AVApp.Q()[0].rev === true), 'реверс включился');
    await pg.evaluate(() => set('mute', false)); await tab('export'); await pg.fill('#targetMb', ''); await pg.click('[data-group="format"] [data-val="webm"]');
    const exportOne = async (name) => {
      const n0 = await pg.evaluate(() => window.AVApp.results().length);
      await pg.click('#saveBtn'); await pg.waitForFunction(k => window.AVApp.results().length === k + 1, n0, { timeout: 180000 }); await pg.waitForTimeout(400);
      const href = await pg.evaluate(() => document.querySelectorAll('#resultList a')[0].href);
      const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href);
      const f = path.join(outDir, name); fs.writeFileSync(f, Buffer.from(buf)); return f;
    };
    const fr = await exportOne('rev16.webm');
    const dur = f => +cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
    ok(Math.abs(dur(fr) - 3) < 0.3, 'длина с реверсом прежняя: ' + dur(fr).toFixed(2));
    const png = (f, tm, n) => { const p = path.join(outDir, 'k16_' + n + '.png'); cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(tm), '-i', f, '-frames:v', '1', p]); return p; };
    const psnr = (x, y) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', x, '-i', y, '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /average:([\d.]+|inf)/.exec(o); return m ? (m[1] === 'inf' ? 99 : +m[1]) : 0; };
    await pg.evaluate(() => { window.AVApp.Q()[0].rev = false; });
    const ff = await exportOne('fwd16.webm');
    const same = psnr(png(fr, 0.2, 'o1'), png(ff, 2.8, 's1')), opp = psnr(png(fr, 0.2, 'o2'), png(ff, 0.2, 's2'));
    console.log('  сходство начала реверса с концом прямого ' + same.toFixed(1) + ' дБ, с началом ' + opp.toFixed(1) + ' дБ');
    ok(same > opp + 4, 'результат идёт с конца исходника');
    // звук реверса: у ролика громкость растёт, после реверса должна падать
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'ramp.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await tab('video'); await pg.click('#revBtn'); await pg.evaluate(() => { set('mute', false); set('norm', false); });
    await tab('export'); await pg.fill('#targetMb', ''); await pg.click('[data-group="format"] [data-val="webm"]');
    const fa = await exportOne('ramp16.webm');
    const volA = (ss, tt) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-ss', String(ss), '-t', String(tt), '-i', fa, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /mean_volume: (-?[\d.]+) dB/.exec(o); return m ? +m[1] : -99; };
    const vStart = volA(0.1, 0.6), vEnd = volA(2.3, 0.6);
    ok(vStart > vEnd + 8, 'звук идёт задом наперёд: начало ' + vStart + ' дБ, конец ' + vEnd + ' дБ');
    await tab('video');
    // длинный фрагмент отклоняется
    await tab('video');
    await pg.evaluate(() => { const i = window.AVApp.Q()[0]; i.rev = false; i.dur = 100; i.end = 100; });
    await pg.click('#revBtn'); await pg.waitForTimeout(200);
    ok(await pg.evaluate(() => window.AVApp.Q()[0].rev !== true), 'реверс для 100 секунд не включается');
    // переходы: склейка двух роликов
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForFunction(() => window.AVApp.Q().length === 2, null, { timeout: 30000 }); await pg.waitForTimeout(1200);
    await pg.evaluate(() => { set('concat', true); set('transition', 'dip'); set('transDur', 0.6); set('mute', false); });
    await tab('export'); await pg.fill('#targetMb', ''); await pg.click('[data-group="format"] [data-val="webm"]');
    const n0 = await pg.evaluate(() => window.AVApp.results().length);
    await pg.click('#saveAllBtn'); await pg.waitForFunction(k => window.AVApp.results().length > k, n0, { timeout: 180000 }); await pg.waitForTimeout(600);
    const href = await pg.evaluate(() => document.querySelectorAll('#resultList a')[0].href);
    const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href);
    const fc = path.join(outDir, 'trans16.webm'); fs.writeFileSync(fc, Buffer.from(buf));
    ok(Math.abs(dur(fc) - 6) < 0.5, 'длина склейки прежняя: ' + dur(fc).toFixed(2));
    const luma = (tm) => { const o = cp.spawnSync('sh', ['-c', `ffmpeg -v error -ss ${tm} -i ${fc} -frames:v 1 -vf scale=16:16,format=gray -f rawvideo - | od -An -tu1 -v`], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean).map(Number); return o.reduce((a, b) => a + b, 0) / Math.max(1, o.length); };
    const lMid = luma(1.5), lJoin = luma(2.95), lStart = luma(3.05);
    console.log('  яркость: середина ' + lMid.toFixed(0) + ', перед стыком ' + lJoin.toFixed(0) + ', после стыка ' + lStart.toFixed(0));
    ok(lJoin < lMid * 0.45 && lStart < lMid * 0.45, 'на стыке картинка уходит в чёрное');
    const vol = (ss, t) => { const o = cp.spawnSync('ffmpeg', ['-v', 'info', '-ss', String(ss), '-t', String(t), '-i', fc, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; const m = /mean_volume: (-?[\d.]+) dB/.exec(o); return m ? +m[1] : -99; };
    const vMid = vol(1, 1), vJoin = vol(2.97, 0.06);
    ok(vJoin < vMid - 12, 'звук на стыке затихает: ' + vMid + ' → ' + vJoin);
    // проект хранит реверс и цвет
    const dl = pg.waitForEvent('download', { timeout: 20000 });
    await pg.evaluate(() => { window.AVApp.Q()[0].rev = true; set('colFilter', 'sepia'); }); await tab('export');
    await pg.click('#projSave'); const d = await dl; const pf = path.join(outDir, 'p4.avproj'); await d.saveAs(pf);
    const pj = JSON.parse(fs.readFileSync(pf, 'utf8'));
    ok(pj.items[0].rev === true && pj.settings.colFilter === 'sepia' && pj.settings.transition === 'dip', 'в проекте: реверс, фильтр, переход');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
