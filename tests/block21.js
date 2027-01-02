/* Тест v2.29.0: node tests/block21.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Плавность превью: слияние перерисовок, адаптивный размер, цвет. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.29.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'motion.mp4')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    await tab('video'); await pg.waitForTimeout(300);
    // слияние перерисовок: 100 изменений в один такт, рисунков не больше двух
    const r = await pg.evaluate(async () => {
      let n = 0; const o = AV.renderAt; AV.renderAt = function () { n++; return o.apply(this, arguments); };
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      n = 0; for (let i = 1; i <= 100; i++) set('colBright', i % 50);
      const syncDraws = n;
      await new Promise(r => setTimeout(r, 300));
      const after = n, last = S.colBright; AV.renderAt = o;
      return { syncDraws, after, last };
    });
    console.log('  ' + JSON.stringify(r));
    ok(r.syncDraws === 0, 'внутри такта ничего не рисуется: ' + r.syncDraws);
    ok(r.after >= 1 && r.after <= 2, '100 изменений дали ' + r.after + ' перерисовки');
    // итоговый кадр соответствует последнему значению
    const px = await pg.evaluate(() => { const c = document.getElementById('preview'); return Array.from(c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data.slice(0, 3)); });
    await pg.evaluate(() => set('colBright', 40)); await pg.waitForTimeout(300);
    const px0 = await pg.evaluate(() => { const c = document.getElementById('preview'); return Array.from(c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data.slice(0, 3)); });
    ok(px0.reduce((a, b) => a + b) > px.reduce((a, b) => a + b) + 30, 'кадр перерисован под новое значение: ' + px + ' → ' + px0);
    // подписи и цвет не перестраивают список видео
    const q = await pg.evaluate(async () => { let n = 0; const e = document.getElementById('queue') || document.querySelector('#queueList') || document.body; const m = new MutationObserver(l => { n += l.length; }); m.observe(document.querySelector('#info') || document.body, { childList: true, characterData: true, subtree: true }); for (let i = 0; i < 20; i++) set('colSat', i); await new Promise(r => setTimeout(r, 200)); m.disconnect(); return n; });
    ok(q === 0, 'смена цвета не трогает строку информации: ' + q);
    // адаптивный масштаб
    const ad = await pg.evaluate(() => {
      const out = [AV.previewScale()]; for (let i = 0; i < 60; i++) AV.noteDraw(60, true); out.push(AV.previewScale());
      const back = AV.noteDraw(5, false); out.push(AV.previewScale(), back);
      for (let i = 0; i < 200; i++) AV.noteDraw(60, true); out.push(AV.previewScale());
      AV.noteDraw(5, false);
      return out;
    });
    console.log('  масштаб ' + ad);
    ok(ad[0] === 1 && ad[1] < 1 && ad[1] >= 0.5, 'медленные кадры уменьшают превью: ' + ad[1].toFixed(2));
    ok(ad[2] === 1 && ad[3] === true, 'на паузе размер возвращается и просит перерисовку');
    ok(ad[4] === 0.5, 'меньше половины превью не становится: ' + ad[4]);
    // цвет в целых числах против эталона с дробными
    const cg = await pg.evaluate(() => {
      const ref = (d, g) => { const P = { sepia: { s: 1 } }, p = g.f === 'sepia' ? { sepia: 1 } : {}; const C = g.c * 2.55, k = (259 * (C + 255)) / (255 * (259 - C)), add = g.b * 2.55, sat = Math.max(0, 1 + g.s / 100), w = g.w;
        const cl = v => Math.max(0, Math.min(255, v)); const o = [];
        for (let i = 0; i < d.length; i += 4) { const base = v => k * (v - 128) + 128 + add; let R = cl(base(d[i]) + w * 0.8), G = cl(base(d[i + 1])), B = cl(base(d[i + 2]) - w * 0.8);
          if (sat !== 1) { const L = 0.299 * R + 0.587 * G + 0.114 * B; R = cl(L + (R - L) * sat); G = cl(L + (G - L) * sat); B = cl(L + (B - L) * sat); }
          if (p.sepia) { const r2 = 0.393 * R + 0.769 * G + 0.189 * B, g2 = 0.349 * R + 0.686 * G + 0.168 * B, b2 = 0.272 * R + 0.534 * G + 0.131 * B; R = cl(r2); G = cl(g2); B = cl(b2); }
          o.push(R, G, B); } return o; };
      const res = [];
      for (const g of [{ b: 15, c: 0, s: 0, w: 0, f: 'none' }, { b: -10, c: 25, s: 40, w: 10, f: 'none' }, { b: 0, c: 0, s: -50, w: -20, f: 'none' }, { b: 5, c: 10, s: 20, w: 3, f: 'none' }]) {
        const c = document.createElement('canvas'); c.width = 64; c.height = 48; const x = c.getContext('2d');
        for (let i = 0; i < 64; i++) for (let j = 0; j < 48; j++) { x.fillStyle = 'rgb(' + (i * 4) + ',' + (j * 5) + ',' + ((i * j) % 256) + ')'; x.fillRect(i, j, 1, 1); }
        const before = x.getImageData(0, 0, 64, 48).data, exp = ref(before, g); AV.colorGrade(x, 64, 48, g); const got = x.getImageData(0, 0, 64, 48).data;
        let mx = 0, k = 0; for (let i = 0; i < got.length; i += 4) { for (let ch = 0; ch < 3; ch++) mx = Math.max(mx, Math.abs(got[i + ch] - exp[k++])); }
        res.push(mx);
      }
      return res;
    });
    console.log('  расхождение с эталоном: ' + cg);
    ok(cg.every(v => v <= 3), 'цвет в целых числах совпадает с эталоном (до 3 из 255)');
    const sep = await pg.evaluate(() => { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const x = c.getContext('2d'); x.fillStyle = 'rgb(80,120,200)'; x.fillRect(0, 0, 4, 4); AV.colorGrade(x, 4, 4, { b: 0, c: 0, s: 0, w: 0, f: 'sepia' }); return Array.from(x.getImageData(1, 1, 1, 1).data.slice(0, 3)); });
    ok(sep[0] > sep[2] + 20, 'сепия: красного больше синего ' + sep);
    // полоса миниатюр всё-таки строится
    await pg.waitForTimeout(2500);
    const strip = await pg.evaluate(() => { const c = document.getElementById('strip'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 16) s += Math.abs(d[i] - 34) + Math.abs(d[i + 1] - 34); return s; });
    ok(strip > 1000, 'полоса миниатюр построена (' + strip + ')');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
