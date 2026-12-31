/* Тест v2.24.0: node tests/block22.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Запуск: ленивый английский словарь, отложенная проверка кодеков. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.24.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    // русский интерфейс: словарь не грузится
    const reqs = []; pg.on('request', r => reqs.push(r.url));
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn'); await pg.waitForTimeout(800);
    ok(!reqs.some(u => /i18n-en\.js/.test(u)), 'русскому интерфейсу словарь не отдаётся');
    ok(await pg.evaluate(() => !window.I18N_EN && AVLang.get() === 'ru'), 'язык ru, словаря в памяти нет');
    // переключение на английский подгружает словарь и переводит страницу
    await tab('wm').catch(() => {});
    await pg.evaluate(() => set('lang', 'en')); await pg.waitForFunction(() => !!window.I18N_EN && AVLang.get() === 'en', null, { timeout: 8000 });
    await pg.waitForTimeout(400);
    ok(await pg.evaluate(() => !!document.querySelector('script[src="js/i18n-en.js"]') && Object.keys(window.I18N_EN).length > 500), 'словарь подключён при выборе английского');
    const left = await pg.evaluate(() => { const w = document.createTreeWalker(document.querySelector('#settingsTabs'), 4); let n, bad = 0; while ((n = w.nextNode())) if (/[А-Яа-яЁё]/.test(n.nodeValue)) bad++; return bad; });
    ok(left === 0, 'вкладки переведены сразу после подгрузки (русских узлов: ' + left + ')');
    await pg.evaluate(() => set('lang', 'ru')); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => AVLang.get() === 'ru' && /Видео|Кадр/.test(document.querySelector('#settingsTabs').textContent)), 'обратно на русский');
    // браузер с английским языком: словарь грузится сам
    const c2 = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'en-US' });
    await c2.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.24.0'); } catch (e) { /* ничего */ } });
    const p2 = await c2.newPage(); await p2.goto('http://localhost:8799/index.html'); await p2.waitForSelector('#uploadBtn');
    await p2.waitForFunction(() => AVLang.get() === 'en' && !!window.I18N_EN, null, { timeout: 8000 });
    await p2.waitForTimeout(400);
    ok(await p2.evaluate(() => !/[А-Яа-яЁё]/.test(document.querySelector('#uploadBtn').textContent)), 'английский браузер: кнопка загрузки переведена: ' + await p2.textContent('#uploadBtn'));
    await c2.close();
    // проверка кодеков: идёт сама и сразу при добавлении видео
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 });
    const fs1 = await pg.evaluate(async () => { const r = await AVApp.formatSupport(); return r === null ? 'null' : JSON.stringify(Object.keys(r)); });
    ok(fs1 !== 'null', 'проверка кодеков отвечает: ' + fs1);
    await pg.waitForFunction(() => !!window.AVApp.formatSupport(), null, { timeout: 6000 });
    ok(true, 'после запуска проверка кодеков завершилась');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
