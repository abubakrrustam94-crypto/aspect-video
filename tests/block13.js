/* Тест v2.14.1: воспроизведение. node tests/block13.js <папка-сайта> <папка-фикстур>
   Кадры превью должны меняться при игре, даже если браузер не присылает кадры (requestVideoFrameCallback молчит). */
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const [root, fx] = process.argv.slice(2);
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' };
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const srv = http.createServer((q, r) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); }); }).listen(8795, async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); const errs = [];
  async function run(name, init) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 900 } });
    await ctx.addInitScript(() => { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.14.1'); });
    if (init) await ctx.addInitScript(init);
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto('http://localhost:8795/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'motion.mp4')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    const snap = () => pg.evaluate(() => { const c = document.getElementById('preview'); return c.toDataURL().length + ':' + c.toDataURL().slice(-60); });
    const set = new Set([await snap()]);
    await pg.click('#play');
    for (let i = 0; i < 8; i++) { await pg.waitForTimeout(250); set.add(await snap()); }
    const t = await pg.evaluate(() => document.getElementById('video').currentTime);
    ok(t > 0.5, name + ': время идёт (' + t.toFixed(2) + ')');
    ok(set.size >= 4, name + ': кадр меняется при игре (разных кадров ' + set.size + ')');
    await pg.click('#play'); await ctx.close();
  }
  await run('обычно');
  await run('кадры не приходят', () => { HTMLVideoElement.prototype.requestVideoFrameCallback = function () { return 0; }; });
  await run('обработчик кадров падает', () => { const o = HTMLVideoElement.prototype.requestVideoFrameCallback; HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) { return o.call(this, (n, m) => { cb(n, m); throw new Error('тестовая ошибка'); }); }; });
  ok(errs.filter(e => !/тестовая ошибка/.test(e)).length === 0, 'нет посторонних ошибок ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
