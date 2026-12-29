/* Тест v2.19.1: node tests/block19.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Скорость отрисовки и фон по краям. */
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
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.19.1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    const r = await pg.evaluate(() => {
      const W = 540, H = 960, src = document.createElement('canvas'); src.width = 320; src.height = 240;
      const sx = src.getContext('2d'); sx.fillStyle = '#e02020'; sx.fillRect(0, 0, 320, 240);
      const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { alpha: false });
      const out = {};
      for (const mode of ['blur', 'mirror', 'smart']) {
        x.fillStyle = '#00ff00'; x.fillRect(0, 0, W, H);
        AV.drawFrame(x, W, H, src, 320, 240, { mode });
        const L = AV.layout, px = (xx, yy) => Array.from(x.getImageData(xx, yy, 1, 1).data.slice(0, 3));
        const yTop = Math.floor(L.y), yBot = Math.ceil(L.y + L.dh) - 1;
        // ни одного нетронутого (зелёного) пикселя по колонке через центр: фон и кадр сошлись без щели
        let gaps = 0; for (let yy = 0; yy < H; yy++) { const p = px(W >> 1, yy); if (p[1] > 200 && p[0] < 60) gaps++; }
        out[mode] = { gaps, edgeTop: px(W >> 1, yTop - 1), inTop: px(W >> 1, yTop + 2) };
      }
      // скорость: один кадр 1080×1920 с размытым фоном, считая сброс очереди рисования
      const big = document.createElement('canvas'); big.width = 1080; big.height = 1920; const bx = big.getContext('2d', { alpha: false });
      const t = performance.now(); for (let i = 0; i < 8; i++) { AV.drawFrame(bx, 1080, 1920, src, 320, 240, { mode: 'blur' }); bx.getImageData(0, 0, 1, 1); }
      out.ms = (performance.now() - t) / 8;
      return out;
    });
    console.log('  ' + JSON.stringify(r));
    for (const m of ['blur', 'mirror', 'smart']) ok(r[m].gaps === 0, m + ': без непрорисованных пикселей (' + r[m].gaps + ')');
    ok(r.blur.inTop[0] > 150 && r.blur.edgeTop[0] > 40, 'размытый фон у края кадра подхватил цвет кадра: ' + r.blur.edgeTop);
    ok(r.ms < 40, 'кадр 1080×1920 с размытым фоном: ' + r.ms.toFixed(1) + ' мс (раньше около 60 без ускорения)');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
