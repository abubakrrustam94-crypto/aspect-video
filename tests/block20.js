/* Тест v2.28.0: node tests/block20.js <папка-сайта> <папка-фикстур> <папка-результатов>
   TinyASR: модель в подписях и компоненты. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json', '.gz': 'application/gzip', '.svg': 'image/svg+xml' };
fs.mkdirSync(outDir, { recursive: true });
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8799, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.28.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'noisy.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await tab('components'); await pg.waitForSelector('#compList .comp-card');
    const names = await pg.evaluate(() => Array.from(document.querySelectorAll('#compList .comp-card b')).map(b => b.textContent));
    ok(names.some(n => /TinyASR: рус/.test(n)) && names.some(n => /TinyASR: тадж/.test(n)), 'в списке компонентов два TinyASR: ' + names.join(' | '));
    await tab('wm');
    ok(await pg.evaluate(() => !!document.querySelector('#capEngineRow [data-val="tiny"]')), 'в подписях есть выбор модели');
    await pg.click('#capEngineRow [data-val="tiny"]');
    ok(await pg.evaluate(() => S.asrEngine === 'tiny'), 'выбор TinyASR попал в настройки');
    await pg.selectOption('#capLang', 'en'); await pg.click('#capAuto');
    await pg.waitForFunction(() => document.querySelector('#progress').hidden === false, null, { timeout: 10000 }).catch(() => {});
    await pg.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 120000 });
    const caps = await pg.evaluate(() => window.AVApp.Q()[0].caps.map(c => ({ t: c.text, s: +c.start.toFixed(2), e: +c.end.toFixed(2) })));
    console.log('  ' + JSON.stringify(caps));
    const all = caps.map(c => c.t).join(' ').toLowerCase();
    ok(caps.length >= 2, 'TinyASR дал подписи: ' + caps.length);
    ok(['everyone', 'aspect', 'talk', 'change', 'today'].filter(w => all.includes(w)).length >= 3, 'узнаются слова из фразы: «' + all + '»');
    ok(caps.every(c => c.e > c.s && c.t.length <= 60) && caps.every((c, i) => !i || c.s >= caps[i - 1].s), 'время растёт, строки короткие');
    ok(caps.every(c => c.s >= 0 && c.e <= 9), 'подписи внутри ролика');
    // другой язык и модель: таджикская загружается и работает без ошибки
    const tg = await pg.evaluate(async () => { const it = window.AVApp.Q()[0]; try { const r = await AV.transcribe(it.file, it.dur, it.start, it.end, { engine: 'tiny', lang: 'tg' }); return { n: r.length }; } catch (e) { return { err: e.message }; } });
    ok(tg.n !== undefined, 'таджикская модель запускается: ' + JSON.stringify(tg));
    // установка компонента через вкладку «Компоненты» (скачивание в хранилище сайта, проверка SHA-256), потом распознавание без сети
    await pg.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
    await tab('components');
    const row = pg.locator('#compList .comp-card').nth(3); await row.locator('button:has-text("Скачать")').click();
    await pg.waitForFunction(() => /Скачать заново/.test(document.querySelectorAll('#compList .comp-card')[3].textContent), null, { timeout: 240000 }).catch(() => {});
    ok(/Скачать заново/.test(await row.textContent()), 'компонент TinyASR скачан и проверен');
    await ctx.setOffline(true);
    const off = await pg.evaluate(async () => { try { const r = await fetch('vendor/tinyasr/silero_vad.onnx.gz'); return r.status + ' ' + (await r.arrayBuffer()).byteLength; } catch (e) { return 'ERR ' + e.message; } });
    ok(/^200 1936861$/.test(off), 'офлайн: файлы компонента отдаются из хранилища: ' + off);
    await ctx.setOffline(false);
    // язык вне поддержки
    const bad = await pg.evaluate(async () => { const it = window.AVApp.Q()[0]; try { await AV.transcribe(it.file, it.dur, it.start, it.end, { engine: 'tiny', lang: 'tr' }); return 'нет ошибки'; } catch (e) { return e.message; } });
    ok(/Whisper/.test(bad), 'для турецкого просит Whisper: ' + bad);
    // нет файла модели на сайте: сообщение называет файл и ответ 404
    await ctx.route('**/vendor/tinyasr/tg.tzf.gz', r => r.fulfill({ status: 404, body: '' }));
    await tab('components');
    const row2 = pg.locator('#compList .comp-card').nth(4); await row2.locator('button:has-text("Скачать")').click();
    await pg.waitForFunction(() => /404/.test(document.getElementById('toast').textContent), null, { timeout: 60000 }).catch(() => {});
    const tt = await pg.textContent('#toast');
    ok(/tg\.tzf\.gz \(404\)/.test(tt) && /нет на сайте/.test(tt), 'при 404 сообщение называет файл: ' + tt);
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
