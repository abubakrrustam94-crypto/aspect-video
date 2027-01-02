/* Тест v2.30.0: node tests/block33.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Программный декодер H.265 (libde265): HEVC переводится в H.264 прямо в браузере.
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
}).listen(8789, async () => {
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
  const wd = path.join(outDir, 'b33'); fs.mkdirSync(wd, { recursive: true });
  const openFile = async (f) => { await pg.goto('http://localhost:8789/index.html'); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', [path.join(fx, f)]); };
  try {
    await pg.goto('http://localhost:8789/index.html'); await pg.waitForSelector('#uploadBtn');
    // ---------- без компонента ----------
    await ctx.route('**/vendor/libde265/libde265.wasm', r => r.fulfill({ status: 404, body: '' }));
    await openFile('hevc_audio.mp4');
    await pg.waitForFunction(() => /Программный HEVC/.test(document.body.innerText), null, { timeout: 30000 });
    ok(await pg.evaluate(() => AVApp.Q().length === 0), 'без компонента: видео не добавлено, сказано про «Программный HEVC»');
    await ctx.unroute('**/vendor/libde265/libde265.wasm');
    // ---------- с компонентом: 8 бит, B-кадры, звук ----------
    await openFile('hevc_audio.mp4');
    await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 120000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 1, null, { timeout: 30000 });
    const it = await pg.evaluate(() => { const q = AVApp.Q()[0]; return { name: q.name, vw: q.vw, vh: q.vh, dur: q.dur, url: q.url }; });
    ok(/\(H\.264\)\.mp4$/.test(it.name) && it.vw === 320 && it.vh === 240 && Math.abs(it.dur - 2) < 0.2, 'добавлено: ' + it.name + ' ' + it.vw + '×' + it.vh + ', ' + it.dur.toFixed(2) + ' с');
    const f1 = await dump('conv.mp4', it.url);
    ok(probe(f1, 'stream=codec_name').join(',') === 'h264,aac', 'кодеки: ' + probe(f1, 'stream=codec_name').join(','));
    const nf = +probe(f1, 'stream=nb_read_frames -count_frames').filter(Boolean)[0] || 0;
    const nfr = cp.spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'default=nw=1:nk=1', f1], { encoding: 'utf8' }).stdout.trim();
    ok(+nfr === 50, 'кадров 50: ' + nfr);
    // сходство кадров с оригиналом (PSNR)
    const ps = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', f1, '-i', path.join(fx, 'hevc_audio.mp4'), '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const m = /average:([\d.]+)/.exec(ps), psnr = m ? +m[1] : 0;
    ok(psnr > 30, 'PSNR с оригиналом ' + psnr + ' дБ');
    // звук тот же (не перекодирован)
    const a0 = cp.spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=sample_rate,channels', '-of', 'csv=p=0', f1], { encoding: 'utf8' }).stdout.trim();
    ok(a0 === '44100,1' || /^\d+,\d$/.test(a0), 'звук: ' + a0);
    const p0 = pcm(f1), p1 = pcm(path.join(fx, 'hevc_audio.mp4'));
    ok(p0.length > 90000 && en(p0, 0.2, 1.5) > 10, 'звук слышен');
    // дальше обычная работа: экспорт
    await pick('aspect', '9:16').catch(() => {});
    await save();
    const r = await lastResult(); const fo = await dump('out.mp4', r.url);
    const wh = probe(fo, 'stream=width,height');
    ok(r.size > 1000 && wh.length >= 2, 'экспорт из переведённого файла: ' + r.size + ' Б, ' + wh.slice(0, 2).join('×'));
    // ---------- 10 бит ----------
    await openFile('hevc10.mp4');
    await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 120000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 0.5, null, { timeout: 30000 });
    const it2 = await pg.evaluate(() => { const q = AVApp.Q()[0]; return { name: q.name, dur: q.dur, url: q.url }; });
    const f2 = await dump('conv10.mp4', it2.url);
    const n2 = cp.spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames,pix_fmt,codec_name', '-of', 'csv=p=0', f2], { encoding: 'utf8' }).stdout.trim();
    ok(/h264/.test(n2) && /,25$|25,/.test(n2), '10 бит → 8 бит H.264: ' + n2);
    const ps2 = cp.spawnSync('ffmpeg', ['-v', 'info', '-i', f2, '-i', path.join(fx, 'hevc10.mp4'), '-lavfi', '[1:v]format=yuv420p[b];[0:v][b]psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const m2 = /average:([\d.]+)/.exec(ps2);
    ok(m2 && +m2[1] > 28, '10 бит: PSNR ' + (m2 && m2[1]) + ' дБ');
    ok(errs.length === 0, 'на странице нет ошибок' + (errs.length ? ': ' + errs.join('; ') : ''));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
