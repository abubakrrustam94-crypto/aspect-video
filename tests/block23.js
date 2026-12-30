/* Тест v2.21.0: node tests/block23.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Компонент «Язык и речь»: автоопределение языка и детектор речи Silero. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.21.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'speech.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await tab('components'); await pg.waitForSelector('#compList .comp-card');
    const names = await pg.evaluate(() => Array.from(document.querySelectorAll('#compList .comp-card .comp-name, #compList .comp-card b')).map(b => b.textContent).filter(s => !/%$/.test(s)));
    ok(names.length === 6 && /Язык и речь/.test(names[names.length - 1]), 'в списке компонентов шестой «Язык и речь»: ' + names.join(' | '));
    // детектор речи: ролик speech.webm — речь 0–1,1 с и 1,6–7,1 с, дальше тишина
    const v = await pg.evaluate(async () => { const it = window.AVApp.Q()[0]; const t0 = performance.now(); const a = await AV.vadIntervals(it.file, it.dur, 0, it.dur, { minSilence: 0.7 }); const b = await AV.vadIntervals(it.file, it.dur, 0, it.dur, { minSilence: 0.3 }); AV.stopLid(); return { a, b, ms: Math.round(performance.now() - t0) }; });
    console.log('  ' + JSON.stringify(v));
    ok(v.a.length === 1 && v.a[0][0] < 0.4 && v.a[0][1] > 6.9 && v.a[0][1] < 7.8, 'Silero: одна речь без тишины в конце (порог 0,7 с)');
    ok(v.b.length === 2 && v.b[0][1] > 0.9 && v.b[0][1] < 1.5 && v.b[1][0] > 1.2 && v.b[1][0] < 1.9, 'Silero: пауза 1,1–1,6 с найдена при пороге 0,3 с');
    // «Обрезать по краям» использует детектор
    await tab('video');
    await pg.evaluate(() => { S.silSpeech = true; set('silSpeech', true); });
    await pg.click('#silEdge');
    await pg.waitForFunction(() => /Убрано по краям/.test(document.querySelector('#silStatus').textContent), null, { timeout: 60000 });
    const e1 = await pg.evaluate(() => { const it = window.AVApp.Q()[0]; return { s: it.start, e: it.end, t: document.getElementById('toast').textContent }; });
    ok(e1.s < 0.4 && e1.e > 6.9 && e1.e < 7.8, 'обрезка по краям: ' + e1.s.toFixed(2) + '–' + e1.e.toFixed(2));
    ok(/Silero/.test(e1.t), 'сообщение говорит про детектор Silero: ' + e1.t);
    await pg.click('#silReset');
    // язык: «Определить сам» берёт язык из tinylid (второй ролик, в нём слышна английская фраза)
    await pg.setInputFiles('#fileInput', path.join(fx, 'noisy.webm')); await pg.waitForFunction(() => window.AVApp.Q().length >= 2, null, { timeout: 30000 }); await pg.waitForTimeout(800);
    const r = await pg.evaluate(async () => { const it = window.AVApp.Q()[1]; let got = null; try { const c = await AV.transcribe(it.file, it.dur, it.start, it.end, { engine: 'tiny', lang: '', onLang: (l, why) => { got = { l, why }; } }); return { got, n: c.length }; } catch (e) { return { got, err: e.message }; } });
    console.log('  ' + JSON.stringify(r));
    ok(r.got && r.got.l === 'en' && !r.got.why, 'язык определён как английский: ' + JSON.stringify(r.got));
    ok(r.n >= 1, 'после определения языка подписи получены: ' + (r.n === undefined ? r.err : r.n));
    // явный язык не вызывает определение
    const r2 = await pg.evaluate(async () => { const it = window.AVApp.Q()[1]; let called = false; try { await AV.transcribe(it.file, it.dur, it.start, it.end, { engine: 'tiny', lang: 'en', onLang: () => { called = true; } }); } catch (e) { return { err: e.message }; } return { called }; });
    ok(r2.called === false, 'при выбранном языке определение не запускается: ' + JSON.stringify(r2));
    // компонента нет на сайте: тишина работает по-старому, подписи берут русский с пояснением
    await ctx.route('**/vendor/tinyasr/tinylid.bin.gz', rt => rt.fulfill({ status: 404, body: '' }));
    await pg.evaluate(() => { const it = window.AVApp.Q()[0]; it.sound = null; });
    await pg.click('#silEdge');
    await pg.waitForFunction(() => /Убрано по краям|Тишины не нашлось/.test(document.querySelector('#silStatus').textContent), null, { timeout: 60000 });
    const e2 = await pg.evaluate(() => { const it = window.AVApp.Q()[0]; return { s: it.start, e: it.end }; });
    ok(e2.e > 6.5 && e2.e < 8.1, 'без компонента обрезка по краям работает по громкости: ' + e2.s.toFixed(2) + '–' + e2.e.toFixed(2));
    await pg.click('#silReset');
    const r3 = await pg.evaluate(async () => { const it = window.AVApp.Q()[1]; let got = null; try { await AV.transcribe(it.file, it.dur, it.start, it.end, { engine: 'tiny', lang: '', onLang: (l, why) => { got = { l, why }; } }); } catch (e) { return { got, err: e.message }; } return { got }; });
    ok(r3.got && r3.got.l === 'ru' && /Нет компонента/.test(r3.got.why || ''), 'без компонента язык не определён, взят русский: ' + JSON.stringify(r3));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
