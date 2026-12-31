/* Тест v2.24.0: node tests/block24.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Перевод подписей на устройстве (Bergamot): компоненты, пары языков, кнопки. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.24.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'speech.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await tab('components'); await pg.waitForSelector('#compList .comp-card');
    const names = await pg.evaluate(() => Array.from(document.querySelectorAll('#compList .comp-card .comp-name, #compList .comp-card b')).map(b => b.textContent).filter(s => !/%$/.test(s)));
    ok(names.length === 11 && names.filter(n => /^Перевод: /.test(n)).length === 3, 'в списке три компонента перевода: ' + names.slice(6).join(' | '));
    // сам перевод всех пар
    const tr = await pg.evaluate(async () => {
      const r = {}; const t0 = performance.now();
      r.enru = await AV.translateTexts(['Thank you for watching.', '', 'Hello world'], 'en', 'ru');
      r.ruen = await AV.translateTexts(['Спасибо за просмотр.'], 'ru', 'en');
      r.enuk = await AV.translateTexts(['Thank you for watching.'], 'en', 'uk');
      r.ruuk = await AV.translateTexts(['Сегодня мы поговорим о соотношении сторон.'], 'ru', 'uk');
      r.ms = Math.round(performance.now() - t0); AV.stopTranslate(); return r;
    });
    console.log('  ' + JSON.stringify(tr));
    ok(/Спасибо/.test(tr.enru[0]) && tr.enru[1] === '' && /[А-Яа-я]/.test(tr.enru[2]), 'английский → русский, пустая строка осталась пустой');
    ok(/thank|thanks/i.test(tr.ruen[0]), 'русский → английский: ' + tr.ruen[0]);
    ok(/Дякую/.test(tr.enuk[0]), 'английский → украинский: ' + tr.enuk[0]);
    ok(/[іїє]/.test(tr.ruuk[0]) && !/ы|э/.test(tr.ruuk[0]), 'русский → украинский через английский: ' + tr.ruuk[0]);
    ok(await pg.evaluate(() => AV.guessLang(['Привет, мир']) === 'ru' && AV.guessLang(['Привіт, світе, їжак']) === 'uk' && AV.guessLang(['Hello world']) === 'en' && AV.guessLang(['1 2']) === ''), 'язык подписей по буквам определяется');
    // кнопки в подписях
    await tab('wm'); await pg.waitForSelector('#capTr');
    await pg.evaluate(() => { const it = window.AVApp.Q()[0]; it.caps = [{ text: 'Thank you for watching.', start: 0.5, end: 2 }, { text: 'See you next time.', start: 2.5, end: 4 }]; });
    await pg.evaluate(() => { const it = window.AVApp.Q()[0]; it.caps = [{ text: 'Thank you for watching.', start: 0.5, end: 2 }, { text: 'See you next time.', start: 2.5, end: 4 }]; });
    await pg.selectOption('#capTrFrom', ''); await pg.selectOption('#capTrTo', 'ru'); await pg.click('#capTr');
    await pg.waitForFunction(() => /Переведено подписей/.test(document.getElementById('toast').textContent), null, { timeout: 120000 });
    const c1 = await pg.evaluate(() => window.AVApp.Q()[0].caps.map(c => ({ t: c.text, o: c.orig })));
    console.log('  ' + JSON.stringify(c1));
    ok(c1.every(c => /[А-Яа-я]/.test(c.t) && /^[A-Za-z]/.test(c.o)), 'подписи переведены, оригинал сохранён (язык определён сам)');
    ok(await pg.evaluate(() => document.querySelector('#progress').hidden), 'индикатор прогресса скрыт после перевода');
    await pg.click('#capTrBack');
    const c2 = await pg.evaluate(() => window.AVApp.Q()[0].caps.map(c => c.text));
    ok(c2[0] === 'Thank you for watching.' && c2[1] === 'See you next time.', 'оригинал возвращён: ' + c2.join(' | '));
    // тот же язык и пара, которой нет
    await pg.selectOption('#capTrFrom', 'en'); await pg.selectOption('#capTrTo', 'en'); await pg.click('#capTr');
    ok(/уже тот/.test(await pg.textContent('#toast')), 'тот же язык: понятное сообщение');
    await pg.selectOption('#capTrFrom', 'uk'); await pg.selectOption('#capTrTo', 'ru'); await pg.click('#capTr');
    ok(/Такой пары нет/.test(await pg.textContent('#toast')), 'пары украинский → русский нет: понятное сообщение');
    // нет файла модели
    await ctx.route('**/vendor/translate/enru.model.bin', rt => rt.fulfill({ status: 404, body: '' }));
    const miss = await pg.evaluate(async () => { try { await AV.translateTexts(['Hello'], 'en', 'ru'); return 'нет ошибки'; } catch (e) { return e.message; } finally { AV.stopTranslate(); } });
    ok(/Перевод: английский → русский/.test(miss) && /Компоненты/.test(miss), 'без модели сообщение называет компонент: ' + miss);
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
