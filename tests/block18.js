/* Тест v2.24.1: node tests/block18.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Полный экран: поворот и панель. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.24.1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    const vis = id => pg.evaluate(i => { const e = document.getElementById(i), r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).display !== 'none'; }, id);
    ok(!(await vis('fsRot')), 'вне полного экрана кнопки ориентации нет');
    await pg.evaluate(() => { screen.orientation.lock = () => Promise.reject(new Error('нет')); });   // как в браузере без блокировки
    for (const vp of [{ width: 360, height: 780 }, { width: 780, height: 360 }]) {
      await pg.setViewportSize(vp); await pg.waitForTimeout(200);
      await pg.click('#fsBtn'); await pg.waitForTimeout(700);
      ok(await vis('fsRot'), vp.width + '×' + vp.height + ': кнопка ориентации видна в полном экране');
      const want = vp.width < vp.height ? 'landscape' : 'portrait';
      for (let i = 0; i < 3; i++) { await pg.click('#fsRot'); await pg.waitForTimeout(500); if (i === 0 && want === 'portrait' || i === 1 && want === 'landscape') break; }
      const st = await pg.evaluate(() => { const p = document.getElementById('player'), r = p.getBoundingClientRect(), t = document.querySelector('.transport').getBoundingClientRect(), c = document.getElementById('preview').getBoundingClientRect(); return { turn: p.classList.contains('fs-turn'), r: [r.x, r.y, r.width, r.height].map(Math.round), tIn: t.left >= -1 && t.right <= innerWidth + 1 && t.top >= -1 && t.bottom <= innerHeight + 1, cIn: c.left >= -1 && c.right <= innerWidth + 1 && c.top >= -1 && c.bottom <= innerHeight + 1, lbl: document.getElementById('fsRotLbl').textContent }; });
      console.log('  ' + vp.width + '×' + vp.height + ' → ' + want + ': ' + JSON.stringify(st));
      const nativeLock = await pg.evaluate(() => !!(screen.orientation && screen.orientation.type));
      ok(st.lbl !== 'Авто', 'подпись режима сменилась: ' + st.lbl);
      ok(st.turn, 'блокировка не дана: блок повернулся сам');
      if (st.turn) ok(st.r[2] === vp.width && st.r[3] === vp.height, 'повёрнутый блок занимает весь экран ' + st.r);
      ok(st.tIn && st.cIn, 'картинка и панель внутри экрана после поворота');
      // возврат в авто и выход
      for (let i = 0; i < 3 && (await pg.textContent('#fsRotLbl')) !== 'Авто'; i++) { await pg.click('#fsRot'); await pg.waitForTimeout(300); }
      ok(!(await pg.evaluate(() => document.getElementById('player').classList.contains('fs-turn'))), 'в режиме «Авто» поворота нет');
      // панель гаснет при воспроизведении
      await pg.click('#play'); await pg.waitForTimeout(3600);
      ok(await pg.evaluate(() => document.getElementById('player').classList.contains('fs-idle')) || await pg.evaluate(() => document.getElementById('video').paused), 'панель гаснет через 3 с при воспроизведении');
      await pg.mouse.click(vp.width / 2, vp.height / 2); await pg.waitForTimeout(200);
      ok(!(await pg.evaluate(() => document.getElementById('player').classList.contains('fs-idle'))), 'касание возвращает панель');
      if (!(await pg.evaluate(() => document.getElementById('video').paused))) await pg.click('#play');
      await pg.click('#fsBtn'); await pg.waitForTimeout(600);
      ok(!(await pg.evaluate(() => document.getElementById('player').classList.contains('fs-turn'))), 'после выхода поворот снят');
    }
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
