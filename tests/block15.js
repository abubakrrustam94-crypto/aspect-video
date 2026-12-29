/* Тест v2.20.0: полный экран. node tests/block15.js <папка-сайта> <папка-фикстур> */
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const [root, fx] = process.argv.slice(2);
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' };
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const srv = http.createServer((q, r) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); }); }).listen(8797, async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); const errs = [];
  for (const mode of ['системный', 'запасной (без Fullscreen API)']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
    await ctx.addInitScript(() => { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.20.0'); });
    if (mode !== 'системный') await ctx.addInitScript(() => { Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; });
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto('http://localhost:8797/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    const st = () => pg.evaluate(() => { const p = document.getElementById('player'), r = p.getBoundingClientRect(), c = document.getElementById('preview').getBoundingClientRect(); return { fs: document.fullscreenElement === p || p.classList.contains('pfs'), w: Math.round(r.width), h: Math.round(r.height), ch: Math.round(c.height), cw: Math.round(c.width), label: document.querySelector('#fsBtn use').getAttribute('href') }; });
    const before = await st(); ok(!before.fs && before.label === '#i-fs', mode + ': сначала обычный вид');
    await pg.click('#fsBtn'); await pg.waitForTimeout(600);
    const on = await st();
    ok(on.fs && on.h >= 780 && on.w >= 380, mode + ': блок плеера на весь экран ' + on.w + '×' + on.h);
    ok(on.ch > before.ch, mode + ': картинка стала больше (' + before.ch + ' → ' + on.ch + ')');
    ok(on.label === '#i-fs-exit', mode + ': подпись кнопки сменилась');
    ok(await pg.isVisible('#play') && await pg.isVisible('#seek'), mode + ': кнопка «Играть» и ползунок на месте');
    await pg.click('#play'); await pg.waitForTimeout(700);
    ok(await pg.evaluate(() => !document.getElementById('video').paused), mode + ': в полном экране видео играет');
    await pg.click('#play');
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(500);
    let off = await st();
    if (off.fs) { await pg.click('#fsBtn'); await pg.waitForTimeout(500); off = await st(); }
    ok(!off.fs && off.label === '#i-fs', mode + ': выход работает');
    await pg.focus('#play'); await pg.keyboard.press('f'); await pg.waitForTimeout(500);
    ok((await st()).fs, mode + ': клавиша F включает полный экран');
    await pg.keyboard.press('f'); await pg.waitForTimeout(500);
    ok(!(await st()).fs, mode + ': клавиша F выключает');
    await ctx.close();
  }
  /* телефон: панель управления должна стоять сразу под картинкой, не пересекаться с ней и не уходить к нижнему краю (там системные подсказки) */
  for (const vp of [{ width: 360, height: 780 }, { width: 780, height: 360 }]) {
    const ctx = await b.newContext({ viewport: vp });
    await ctx.addInitScript(() => { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.20.0'); });
    const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto('http://localhost:8797/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'a.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1500);
    await pg.click('#fsBtn'); await pg.waitForTimeout(700);
    const m = await pg.evaluate(() => { const r = id => { const q = document.querySelector(id).getBoundingClientRect(); return { t: q.top, b: q.bottom, l: q.left, r: q.right }; }; return { cv: r('#preview'), tr: r('.transport'), h: innerHeight }; });
    const name = vp.width + '×' + vp.height;
    ok(m.tr.t >= m.cv.b - 0.5, name + ': панель не перекрывает картинку (картинка до ' + Math.round(m.cv.b) + ', панель с ' + Math.round(m.tr.t) + ')');
    ok(m.tr.t - m.cv.b < 40, name + ': панель сразу под картинкой');
    ok(m.tr.b <= m.h * 0.87 || vp.height < vp.width, name + ': панель выше нижней зоны жестов (' + Math.round(m.tr.b) + ' из ' + m.h + ')');
    ok(m.tr.b <= m.h && m.cv.t >= 0, name + ': всё помещается на экране');
    await ctx.close();
  }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
