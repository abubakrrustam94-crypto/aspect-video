/* Тест v2.30.0: node tests/block28.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Шрифты подписей (Noto Sans, Montserrat, Oswald, Playfair, Russo One, Pacifico, Caveat) и шрифт эмодзи: подгрузка, рисование, сохранение, запасной вариант без файлов. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8787, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 430, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const dump = async (name, href) => { const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href); fs.writeFileSync(path.join(outDir, name), Buffer.from(buf)); return path.join(outDir, name); };
  const lastResult = () => pg.evaluate(() => { const r = window.AVApp.results()[0]; return r && { name: r.name, size: r.blob.size, ext: r.ext, url: r.url, warn: r.warnings }; });
  const save = async () => { await pg.click('#saveBtn'); await pg.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 280000 }); await pg.waitForTimeout(300); };
  const open = async f => { await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', path.join(fx, f)); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(600); };
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8787/index.html'); await pg.waitForSelector('#uploadBtn');
    await open('tone.webm'); await tab('components'); await pg.waitForFunction(() => document.querySelectorAll('#compList .comp-card').length >= 3);
    const names = await pg.$$eval('#compList .comp-title b', e => e.map(x => x.textContent));
    ok(names.length === 20 && names.includes('Шрифты подписей') && names.includes('Эмодзи'), 'в списке 15 компонентов, есть «Шрифты подписей» и «Эмодзи»: ' + names.slice(-5));
    // эмодзи: цветные пиксели до и после подгрузки шрифта
    const emo = () => pg.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 120; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 120, 120);
      g.font = '80px "AV Emoji","Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('😀', 60, 60);
      const d = g.getImageData(0, 0, 120, 120).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 140 && d[i + 2] < 110) n++; return n;
    });
    const before = await emo();
    const okEmo = await pg.evaluate(async () => AV.ensureFonts(['привет 😀'], 'sans'));
    const after = await emo();
    console.log('  жёлтых пикселей эмодзи: до ' + before + ', после ' + after);
    ok(okEmo && after > 500, 'шрифт эмодзи подгрузился и рисует цветной смайлик');
    // таджикские буквы
    const tj = await pg.evaluate(async () => { const r = await AV.ensureFonts(['Ғиёс ӣқӯҳҷ'], 'sans'); return { r, loaded: AV.fontLoaded('noto:cyrx'), chk: document.fonts.check('700 20px "Noto Sans"', 'ғӣқӯҳҷ') }; });
    ok(tj.r && tj.loaded && tj.chk, 'Noto Sans подгрузился для таджикских букв');
    // все шрифты: подгружаются и рисуют по-разному
    const fam = await pg.evaluate(async () => {
      const keys = ['sans', 'montserrat', 'oswald', 'playfair', 'russo', 'pacifico', 'caveat'], out = {};
      for (const k of keys) {
        const r = await AV.ensureFonts([], k); const c = document.createElement('canvas'); c.width = 600; c.height = 160; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 600, 160);
        AV.drawCaptions(g, 600, 160, [{ text: 'Привет, Ғиёс! Hello', start: 0, end: 5 }], { pos: 'mid', size: 14, color: '#fff', box: false, look: 'classic', font: k, hi: '#f00' }, 1);
        const d = g.getImageData(0, 0, 600, 160).data; let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i]) | 0; out[k] = { r, h };
      }
      return out;
    });
    const hs = Object.values(fam).map(x => x.h);
    ok(Object.values(fam).every(x => x.r), 'все семейства подгрузились: ' + Object.keys(fam).join(', '));
    ok(new Set(hs).size === hs.length, 'каждый шрифт рисует подпись по-своему');
    // интерфейс: кнопки и выбор шрифта
    await tab('video');
    const btns = await pg.$$eval('[data-group="capFont"] [data-val]', e => e.map(x => x.dataset.val));
    ok(btns.join() === 'sans,serif,mono,montserrat,oswald,playfair,russo,pacifico,caveat', 'кнопки шрифта подписей: ' + btns);
    // сохранение: подпись на таджикском с эмодзи шрифтом Oswald
    await open('tone.webm');
    await pg.evaluate(() => { const it = AVApp.Q()[0]; it.caps = [{ text: 'Ғиёс 😀 ӣқӯ', start: 0, end: it.dur }]; set('capFont', 'oswald'); set('capSize', 10); set('capBox', false); set('capPos', 'mid'); });
    await pg.click('[data-group="format"] [data-val="mp4"]').catch(() => {});
    await save(); const res = await lastResult();
    ok(res && res.size > 1000 && !(res.warn || []).some(w => /шрифт/i.test(w)), 'видео с подписью сохранено: ' + (res && res.size) + ' Б');
    const fl = await pg.evaluate(() => ({ emoji: AV.fontLoaded('emoji'), oswald: AV.fontLoaded('oswald:lat') && AV.fontLoaded('oswald:cyr'), noto: AV.fontLoaded('noto:cyrx') }));
    ok(fl.emoji && fl.oswald && fl.noto, 'перед сохранением подгружены эмодзи, Oswald и Noto Sans: ' + JSON.stringify(fl));
    // файлов шрифта нет: ничего не падает, выбор шрифта показывает пояснение
    const cdp = await ctx.newCDPSession(pg); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await ctx.route('**/vendor/fonts/**', rt => rt.fulfill({ status: 404, body: '' }));
    await open('tone.webm'); await tab('video');
    await pg.evaluate(() => set('capFont', 'sans')); await pg.waitForTimeout(100);
    await pg.evaluate(() => document.querySelector('[data-group="capFont"] [data-val="pacifico"]').click()); await pg.waitForTimeout(800);
    const note = await pg.$eval('#capFontNote', e => e.hidden ? '' : e.textContent);
    ok(/не загрузился/.test(note), 'без файлов шрифта выбор шрифта объясняет, что делать: ' + note.slice(0, 50));
    await save(); const r2 = await lastResult();
    ok(r2 && r2.size > 1000, 'без файлов шрифта видео всё равно сохраняется');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
