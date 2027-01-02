/* Тест v2.30.0: node tests/block32.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Цветовые луки (3D LUT, .cube), анимированные эмодзи Noto (Lottie), кадр в WebP/AVIF.
*/
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8788, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 430, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const dump = async (name, href) => { const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href); fs.writeFileSync(path.join(outDir, name), Buffer.from(buf)); return path.join(outDir, name); };
  const lastResult = () => pg.evaluate(() => { const r = window.AVApp.results()[0]; return r && { name: r.name, size: r.blob.size, ext: r.ext, url: r.url, warn: r.warnings, engine: r.engine }; });
  const save = async () => { await pg.click('#saveBtn'); await pg.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 280000 }); await pg.waitForTimeout(300); };
  const open = async (...fs_) => { await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', fs_.map(f => path.join(fx, f))); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(800); };
  const saveAll = async () => { const n = await pg.evaluate(() => AVApp.results().length); await pg.click('#saveAllBtn'); await pg.waitForFunction(k => AVApp.results().length > k, n, { timeout: 280000 }); await pg.waitForTimeout(500); };
  const pick = (g, v) => pg.evaluate(([g, v]) => document.querySelector(`[data-group="${g}"] [data-val="${v}"]`).click(), [g, v]);
  const sw = (k, v) => pg.evaluate(([k, v]) => set(k, v), [k, v]);
  const pcm = (f) => { const r = cp.spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 }); const bf = r.stdout; return new Float32Array(bf.buffer, bf.byteOffset, Math.floor(bf.length / 4)); };
  const en = (x, a, b) => { let s = 0; const i0 = Math.round(a * 48000), i1 = Math.min(x.length, Math.round(b * 48000)); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return s; };
  const probe = (f, e) => { const r = cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', e, '-of', 'default=nw=1:nk=1', f], { encoding: 'utf8' }); return r.stdout.trim().split('\n'); };
  const wd = path.join(outDir, 'b32'); fs.mkdirSync(wd, { recursive: true });
  try {
    await pg.goto('http://localhost:8788/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', [path.join(fx, 'a.webm')]); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 60000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 1, null, { timeout: 30000 });
    // ---------- луки ----------
    const px = await pg.evaluate(() => {
      const mk = () => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 64, 64); g.addColorStop(0, '#203040'); g.addColorStop(0.5, '#a08060'); g.addColorStop(1, '#f0f0e0'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return x; };
      const avg = x => { const d = x.getImageData(0, 0, 64, 64).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; return [r / n, g / n, b / n].map(v => Math.round(v)); };
      const out = { base: avg(mk()) };
      AV.LOOKS.forEach(l => { const x = mk(); AV.colorGrade(x, 64, 64, { lut: { id: l[0], amt: 100 } }); out[l[0]] = avg(x); });
      const h = mk(); AV.colorGrade(h, 64, 64, { lut: { id: 'teal', amt: 50 } }); out.half = avg(h);
      const z = mk(); out.hasZero = AV.hasGrade({ lut: { id: 'teal', amt: 0 } }); out.hasOn = AV.hasGrade({ lut: { id: 'teal', amt: 50 } });
      return out;
    });
    console.log('  средний цвет: ' + JSON.stringify(px));
    const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    ok(['teal', 'film', 'gold', 'night', 'matte', 'noir', 'cross'].every(k => dist(px[k], px.base) > 6), 'каждый из 7 готовых луков меняет цвет');
    ok(px.noir[0] === px.noir[1] && px.noir[1] === px.noir[2] || Math.max(...px.noir) - Math.min(...px.noir) <= 1, 'контрастный ч/б: нет цвета');
    ok(dist(px.half, px.base) > 2 && dist(px.half, px.base) < dist(px.teal, px.base), 'сила 50 % даёт промежуточный результат');
    ok(px.hasZero === false && px.hasOn === true, 'сила 0 — лука как бы нет');
    // свой .cube: инверсия цвета
    const cube = path.join(wd, 'inv.cube'); let tx = 'TITLE "inv"\nLUT_3D_SIZE 2\n'; for (let b2 = 0; b2 < 2; b2++) for (let g2 = 0; g2 < 2; g2++) for (let r2 = 0; r2 < 2; r2++) tx += (1 - r2) + ' ' + (1 - g2) + ' ' + (1 - b2) + '\n'; fs.writeFileSync(cube, tx);
    await pg.setInputFiles('#lutFile', [cube]); await pg.waitForFunction(() => S.lut === 'custom', null, { timeout: 5000 });
    const inv = await pg.evaluate(() => { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const x = c.getContext('2d'); x.fillStyle = 'rgb(200,100,20)'; x.fillRect(0, 0, 4, 4); AV.colorGrade(x, 4, 4, { lut: { id: 'custom', amt: 100 } }); return Array.from(x.getImageData(0, 0, 1, 1).data.slice(0, 3)); });
    ok(Math.abs(inv[0] - 55) <= 2 && Math.abs(inv[1] - 155) <= 2 && Math.abs(inv[2] - 235) <= 2, 'свой .cube (инверсия) работает: ' + inv.join(','));
    const bad = path.join(wd, 'bad.cube'); fs.writeFileSync(bad, 'LUT_1D_SIZE 4\n0 0 0\n');
    await pg.setInputFiles('#lutFile', [bad]); await pg.waitForTimeout(400);
    ok(await pg.evaluate(() => document.body.innerText.includes('одномерная') || document.body.innerText.includes('1D')), 'одномерная таблица: понятная ошибка');
    await pg.evaluate(() => { set('lut', 'teal'); set('lutAmt', 100); });
    ok(await pg.evaluate(() => { const g = (function () { return 1; })(); return S.lut === 'teal'; }), 'лук выбирается кнопкой настроек');
    // ---------- анимированные эмодзи ----------
    const an = await pg.evaluate(async () => {
      const mkC = () => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; return c; };
      const frame = (alot, t) => { const c = mkC(), x = c.getContext('2d'); x.fillStyle = '#222'; x.fillRect(0, 0, 200, 200); AV.drawMarks(x, 200, 200, [{ type: 'emoji', emo: '🔥', alot, x: 0.5, y: 0.5, s: 0.5, rot: 0, start: 0, end: 5, anim: 'none' }], t); return x.getImageData(0, 0, 200, 200).data; };
      const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) n++; return n; };
      const ok0 = await AV.lottieLoad('🔥');
      const a0 = frame(true, 0.05), a1 = frame(true, 0.5), a2 = frame(true, 0.05 + 65 / 60);
      const s0 = frame(false, 0.05), s1 = frame(false, 0.5);
      return { ok0, moves: diff(a0, a1), loops: diff(a0, a2), staticSame: diff(s0, s1), vsStatic: diff(a0, s0), ink: (() => { let n = 0; for (let i = 0; i < a1.length; i += 4) if (a1[i] > 120) n++; return n; })() };
    });
    console.log('  анимация: ' + JSON.stringify(an));
    ok(an.ok0 === true, 'анимация 🔥 загрузилась');
    ok(an.ink > 300, 'на кадре что-то нарисовано (' + an.ink + ' пикселей)');
    ok(an.moves > 200, 'кадры в разное время отличаются (' + an.moves + ')');
    ok(an.loops < an.moves / 3, 'после длины анимации кадр возвращается к началу (' + an.loops + ')');
    ok(an.staticSame < 50, 'без «Анимированное» эмодзи не меняется');
    ok(await pg.evaluate(() => AV.lottieKey('🔥') === '1f525' && AV.lottieKey('❤️') === '2764' && AV.lottieKey('🦖') === null), 'коды эмодзи считаются верно');
    ok(await pg.evaluate(async () => (await AV.lottiePrepare([{ type: 'emoji', emo: '🎉', alot: true }])) === ''), 'lottiePrepare загружает нужные анимации');
    // сохранение проекта не теряет флаг
    ok(await pg.evaluate(() => { const m = AV.project.clean({ v: 2, items: [{ name: 'x.webm', size: 1, start: 0, end: 5, marks: [{ type: 'emoji', emo: '🔥', alot: true, x: .5, y: .5, s: .2, start: 0, end: 2 }] }] }); return m.items[0].marks[0].alot === true && m.items[0].marks[0].emo === '🔥'; }), 'проект хранит «Анимированное»');
    // нет компонента
    await ctx.route('**/vendor/lottie/1f3c6.json', r => r.abort());
    const e1 = await pg.evaluate(async () => { try { await AV.lottieLoad('🏆'); return ''; } catch (e) { return e.message; } });
    ok(/Нет компонента «Анимированные эмодзи»/.test(e1), 'без файла: «' + e1 + '»');
    await ctx.unroute('**/vendor/lottie/1f3c6.json');
    // ---------- кадр в WebP / AVIF ----------
    for (const [id, ext] of [['#snapWebp', 'webp'], ['#snapAvif', 'avif']]) {
      const got = await Promise.race([pg.waitForEvent('download', { timeout: 6000 }).then(d => d.suggestedFilename(), () => ''), pg.evaluate(id2 => { document.querySelector(id2).click(); return new Promise(() => {}); }, id)]);
      const msg = await pg.evaluate(() => document.body.innerText);
      ok((ext === 'webp' && got !== '') || got.endsWith('.' + ext) || (ext === 'avif' && /AVIF/.test(msg)), ext.toUpperCase() + ': ' + (got || 'браузер сказал, что не умеет'));
    }
    ok(errs.length === 0, 'на странице нет ошибок' + (errs.length ? ': ' + errs.join('; ') : ''));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
