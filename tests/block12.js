/* Тест v2.28.0: node tests/block12.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Наклейки и музыка (приглушение, музыка без звука ролика). */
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
}).listen(8793, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.28.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8793/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    await tab('video'); await pg.waitForTimeout(300);
    // рисование наклеек
    const px = await pg.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 200; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 200, 200);
      AV.drawMarks(x, 200, 200, [{ type: 'frame', x: 0.5, y: 0.5, s: 0.5, rot: 0, color: '#ff0000', emo: '😀', start: 0, end: 5 }, { type: 'arrow', x: 0.9, y: 0.1, s: 0.15, rot: 0, color: '#00ff00', emo: '😀', start: 9, end: 10 }], 1);
      const d = x.getImageData(0, 0, 200, 200).data; let red = 0, green = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] < 60) red++; if (d[i + 1] > 200 && d[i] < 60) green++; }
      return { red, green };
    });
    ok(px.red > 200, 'рамка нарисована: ' + px.red);
    ok(px.green === 0, 'наклейка вне времени не рисуется');
    // интерфейс
    await pg.click('#markArrow'); await pg.click('#markEmoji'); await pg.waitForTimeout(300);
    ok((await pg.$$('#markList .mk-row')).length === 2, 'две строки наклеек');
    await pg.evaluate(() => { const r = document.querySelector('#markList .mk-row input[type=range]'); r.value = 0.25; r.dispatchEvent(new Event('input', { bubbles: true })); });
    const mk = await pg.evaluate(() => window.AVApp.Q()[0].marks);
    ok(mk.length === 2 && Math.abs(mk[0].x - 0.25) < 0.001 && mk[1].type === 'emoji', 'ползунок двигает наклейку: ' + JSON.stringify(mk[0]));
    // проект
    await tab('export');
    const dl = pg.waitForEvent('download', { timeout: 20000 });
    await pg.click('#projSave'); const d = await dl; const pf = path.join(outDir, 'p2.avproj'); await d.saveAs(pf);
    const pj = JSON.parse(fs.readFileSync(pf, 'utf8'));
    ok(pj.items[0].marks && pj.items[0].marks.length === 2, 'наклейки в файле проекта');
    // музыка + без звука ролика
    await tab('video');
    await pg.setInputFiles('#musicFile', path.join(fx, 'tone.webm')); await pg.waitForTimeout(1500);
    ok(/Музыка: tone/.test(await pg.textContent('#musicStatus')), 'музыка принята: ' + await pg.textContent('#musicStatus'));
    ok(await pg.isVisible('#musicOpts'), 'настройки музыки показаны');
    await pg.setInputFiles('#musicFile', path.join(fx, 'subs.srt')); await pg.waitForTimeout(800);
    ok(/Музыка: tone/.test(await pg.textContent('#musicStatus')), 'неверный файл не сбрасывает прежнюю музыку: ' + await pg.textContent('#musicStatus'));
    const tr = async (mute, duck) => {
      await pg.evaluate(([m, dk]) => { set('mute', m); set('musicDuck', dk); set('musicVol', 100); }, [mute, duck]);
      await tab('export'); await pg.fill('#targetMb', ''); await pg.click('[data-group="format"] [data-val="webm"]');
      const n0 = await pg.evaluate(() => window.AVApp.results().length);
      await pg.click('#saveBtn'); await pg.waitForFunction(k => window.AVApp.results().length === k + 1, n0, { timeout: 120000 }); await pg.waitForTimeout(400);
      const href = await pg.evaluate(() => { const a = document.querySelectorAll('#resultList a'); return a[0].href; });
      const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href);
      const f = path.join(outDir, 'm' + (mute ? 'M' : 'V') + (duck ? 'D' : 'N') + '.webm'); fs.writeFileSync(f, Buffer.from(buf));
      const vd = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', f, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      const mm = /mean_volume: (-?[\d.]+) dB/.exec(vd), tm = vd.match(/time=(\d+):(\d+):([\d.]+)/g);
      const lt = tm ? tm[tm.length - 1].match(/(\d+):(\d+):([\d.]+)/) : null;
      return { mean: mm ? +mm[1] : -99, dur: lt ? (+lt[1]) * 3600 + (+lt[2]) * 60 + (+lt[3]) : 0 };
    };
    const onlyMusic = await tr(true, false);
    ok(onlyMusic.mean > -50 && Math.abs(onlyMusic.dur - 3) < 0.4, 'только музыка слышна: ' + JSON.stringify(onlyMusic));
    const mixN = await tr(false, false), mixD = await tr(false, true);
    console.log('смесь без приглушения', JSON.stringify(mixN), 'с приглушением', JSON.stringify(mixD));
    ok(mixN.mean > -50 && mixD.mean > -60, 'смесь слышна');
    ok(mixD.mean <= mixN.mean + 0.2, 'с приглушением не громче, чем без');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
