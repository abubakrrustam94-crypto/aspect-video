/* Тест v2.28.0: node tests/block27.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Фикстуры: hfr120.mp4 (120 кадров/с, 640×360), motion.mp4 (30 кадров/с).
   120 кадров/с (уровни H.264, предупреждение про частоту исходника) и выбор кодека H.264 / H.265 / AV1. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8786, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 430, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const dump = async (name, href) => { const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href); fs.writeFileSync(path.join(outDir, name), Buffer.from(buf)); return path.join(outDir, name); };
  const lastResult = () => pg.evaluate(() => { const r = window.AVApp.results()[0]; return r && { name: r.name, size: r.blob.size, ext: r.ext, url: r.url, warn: r.warnings, engine: r.engine }; });
  const save = async () => { await pg.click('#saveBtn'); await pg.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 280000 }); await pg.waitForTimeout(300); };
  const open = async f => { await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', path.join(fx, f)); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(600); };
  const pick = (g, v) => pg.evaluate(([g, v]) => document.querySelector(`[data-group="${g}"] [data-val="${v}"]`).click(), [g, v]);
  const probe = (f) => { const r = cp.spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,r_frame_rate,level,width,height,nb_frames', '-of', 'json', f], { encoding: 'utf8' }); try { return JSON.parse(r.stdout).streams[0]; } catch (e) { return {}; } };
  const decodes = (f) => cp.spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.trim() === '';
  try {
    await pg.goto('http://localhost:8786/index.html'); await pg.waitForSelector('#uploadBtn');
    await open('hfr120.mp4');
    // настройки и интерфейс
    const ui = await pg.evaluate(() => ({ fps: [...document.querySelectorAll('[data-group="fps"] [data-val]')].map(x => x.dataset.val), codec: [...document.querySelectorAll('#codecRow [data-val]')].map(x => x.dataset.val) }));
    ok(ui.fps.join() === '24,30,60,120', 'кнопки частоты кадров: ' + ui.fps);
    ok(ui.codec.join() === 'h264,hevc,av1', 'кнопки кодека: ' + ui.codec);
    const cs = await pg.evaluate(async () => AV.codecSupport());
    console.log('  кодеки на этом браузере: ' + JSON.stringify(cs));
    ok(cs.h264 === true, 'H.264 всегда доступен');
    await pick('format', 'gif'); await pg.waitForTimeout(100);
    ok(await pg.$eval('#codecRow', e => e.hidden), 'для GIF выбор кодека скрыт');
    await pick('format', 'mp4'); await pg.waitForTimeout(100);
    ok(!(await pg.$eval('#codecRow', e => e.hidden)), 'для MP4 выбор кодека виден');
    // 120 кадров/с, 1080p: нужен уровень 5.1
    await pick('short', '1080'); await pick('fps', '120'); await pick('codec', 'h264');
    ok(await pg.evaluate(() => S.fps === 120), 'частота 120 принята настройками');
    await save(); const r120 = await lastResult(); const f120 = await dump('r120.mp4', r120.url); const p120 = probe(f120);
    console.log('  результат 120: ' + JSON.stringify(p120) + ' ' + r120.size + ' Б; предупреждения: ' + (r120.warn || []).join(' | '));
    ok(p120.r_frame_rate === '120/1' && p120.codec_name === 'h264', 'MP4 с 120 кадрами/с и H.264');
    ok(+p120.nb_frames >= 238 && +p120.nb_frames <= 242, 'кадров столько, сколько нужно (2 с × 120): ' + p120.nb_frames);
    ok(+p120.level === 51, 'уровень H.264 не ниже 5.1: ' + p120.level);
    ok(decodes(f120), 'файл полностью декодируется');
    // AV1: меньше при том же качестве, открывается
    await pick('fps', '60'); await pick('short', '720'); await save(); const rA = await lastResult(); const fA = await dump('r_h264.mp4', rA.url);
    await pick('codec', 'av1'); await save(); const rB = await lastResult(); const fB = await dump('r_av1.mp4', rB.url); const pB = probe(fB);
    console.log('  H.264: ' + rA.size + ' Б, AV1: ' + rB.size + ' Б, ' + JSON.stringify(pB) + ' движок ' + rB.engine);
    if (cs.av1) {
      ok(pB.codec_name === 'av1' && /av1/.test(rB.engine || ''), 'AV1: кодек в файле и в отчёте');
      ok(rB.size < rA.size, 'AV1 меньше H.264: ' + rB.size + ' < ' + rA.size);
      ok(decodes(fB), 'AV1 декодируется');
    } else ok(pB.codec_name === 'h264' && (rB.warn || []).some(w => /AV1.*не включился/.test(w)), 'AV1 недоступен: обычный H.264 и предупреждение');
    // H.265: если нет — запасной H.264 с предупреждением
    await pg.evaluate(() => set('codec', 'hevc')); await save(); const rC = await lastResult(); const fC = await dump('r_hevc.mp4', rC.url); const pC = probe(fC);
    console.log('  H.265: ' + rC.size + ' Б, ' + JSON.stringify(pC) + ' предупреждения: ' + (rC.warn || []).join(' | '));
    if (cs.hevc) ok(pC.codec_name === 'hevc' && decodes(fC), 'H.265 в файле и декодируется');
    else ok(pC.codec_name === 'h264' && (rC.warn || []).some(w => /H\.265.*не включился/.test(w)) && decodes(fC), 'H.265 недоступен: H.264 и предупреждение, файл целый');
    // предупреждение про частоту исходника
    await pick('codec', 'h264'); await open('motion.mp4'); await pick('fps', '120'); await pg.waitForTimeout(300);
    const w = await pg.$eval('#memWarn', e => e.hidden ? '' : e.textContent);
    ok(/около 30 кадров\/с/.test(w) && /120/.test(w), 'для исходника 30 к/с советует не брать 120: ' + w);
    await open('hfr120.mp4'); await pick('fps', '120'); await pg.waitForTimeout(300);
    ok(!(await pg.$eval('#memWarn', e => !e.hidden && /кадров\/с\. 120/.test(e.textContent))), 'для исходника 120 к/с предупреждения нет');
    // проверка значений из недоверенных мест
    const bad = await pg.evaluate(() => { const o = AV.cleanSettings ? AV.cleanSettings({ fps: 240, codec: 'x' }) : null; return o; });
    if (bad) ok(bad.fps !== 240 && bad.codec !== 'x', 'чужие значения fps/codec отбрасываются');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
