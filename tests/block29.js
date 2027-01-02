/* Тест v2.32.0: node tests/block29.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Формат MP3 (только звук), готовая музыка, звуки на переходах и при появлении наклеек. */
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
  try {
    await pg.goto('http://localhost:8788/index.html'); await pg.waitForSelector('#uploadBtn');
    await open('tone.webm');
    // MP3: файл, длительность, декодируется
    await pick('format', 'mp3');
    ok(await pg.evaluate(() => S.format === 'mp3'), 'формат MP3 выбран');
    ok(/Только звук/.test(await pg.$eval('#fmtNote', e => e.textContent)), 'под форматом пояснение про звук');
    await save(); const r1 = await lastResult(); const f1 = await dump('a29.mp3', r1.url);
    const dur1 = +probe(f1, 'format=duration')[0], src = +probe(path.join(fx, 'tone.webm'), 'format=duration')[0];
    console.log('  MP3: ' + r1.size + ' Б, ' + dur1 + ' с (исходник ' + src + ' с), ' + probe(f1, 'stream=codec_name,sample_rate,channels').join('/'));
    ok(r1.ext === 'mp3' && probe(f1, 'stream=codec_name')[0] === 'mp3', 'получился MP3');
    ok(Math.abs(dur1 - src) < 0.2, 'длительность как у ролика');
    const x1 = pcm(f1), xs = pcm(path.join(fx, 'tone.webm'));
    const rmsA = Math.sqrt(en(x1, 0.2, src - 0.2) / ((src - 0.4) * 48000)), rmsB = Math.sqrt(en(xs, 0.2, src - 0.2) / ((src - 0.4) * 48000));
    console.log('  громкость: MP3 ' + rmsA.toFixed(4) + ', исходник ' + rmsB.toFixed(4));
    
    // скорость ×2 вдвое короче
    const wv = (async () => 0)();
    await sw('speed', 2); await save(); const r2 = await lastResult(); const f2 = await dump('b29.mp3', r2.url);
    ok(Math.abs(+probe(f2, 'format=duration')[0] - src / 2) < 0.25, 'скорость ×2: MP3 вдвое короче');
    await sw('speed', 1);
    // готовая музыка
    await pg.evaluate(() => document.querySelector('#musicLib [data-lib="upbeat"]').click());
    await pg.waitForFunction(() => /Бодрая/.test(document.querySelector('#musicStatus').textContent), null, { timeout: 15000 });
    ok(true, 'готовая дорожка «Бодрая» загрузилась: ' + await pg.$eval('#musicStatus', e => e.textContent));
    await sw('musicDuck', false); await save(); const r3 = await lastResult(); const f3 = await dump('c29.mp3', r3.url); const x3 = pcm(f3);
    const dm = new Float32Array(Math.min(x1.length, x3.length)); for (let i = 0; i < dm.length; i++) dm[i] = x3[i] - x1[i];
    ok(en(dm, 0.5, src - 0.5) > en(x1, 0.5, src - 0.5) * 0.005, 'музыка попала в MP3 (звук изменился)');
    await pg.evaluate(() => document.querySelector('#musicClear').click());
    // звуки на наклейках: разница только вокруг секунды появления
    await sw('format', 'webm'); await pick('format', 'webm');
    await pg.evaluate(() => { const it = AVApp.Q()[0]; it.marks = [{ type: 'emoji', x: 0.5, y: 0.5, s: 0.2, w: 0.3, h: 0.2, shape: 'rect', rot: 0, color: '#ffd60a', emo: '😀', start: 1.0, end: 2.5 }]; });
    await save(); const w0 = await lastResult(); const fw0 = await dump('w0.webm', w0.url);
    { const aw = pcm(fw0), rw = Math.sqrt(en(aw, 0.2, src - 0.2) / ((src - 0.4) * 48000)); console.log('  громкость WebM ' + rw.toFixed(4) + ', MP3 ' + rmsA.toFixed(4)); ok(Math.abs(rw - rmsA) / rw < 0.15, 'громкость MP3 такая же, как у обычного сохранения'); }
    await sw('sfxMarks', true); await save(); const w1 = await lastResult(); const fw1 = await dump('w1.webm', w1.url);
    const a0 = pcm(fw0), a1 = pcm(fw1); const dd = new Float32Array(Math.min(a0.length, a1.length)); for (let i = 0; i < dd.length; i++) dd[i] = a1[i] - a0[i];
    const inWin = en(dd, 0.95, 1.4), outWin = en(dd, 2.0, 2.9);
    console.log('  разница звука: у наклейки ' + inWin.toFixed(2) + ', в стороне ' + outWin.toFixed(2));
    ok(inWin > 0.5 && inWin > outWin * 8, 'звук «поп» добавился у наклейки и только там');
    await sw('sfxMarks', false);
    // звуки на переходах при склейке
    await open('tone.webm'); await pg.setInputFiles('#fileInput', path.join(fx, 'noisy.webm')); await pg.waitForFunction(() => AVApp.Q().length === 2, null, { timeout: 20000 }); await pg.waitForTimeout(1200); await pick('format', 'webm');
    await sw('concat', true); await pg.evaluate(() => { set('transition', 'flash'); set('transDur', 0.6); });
    await saveAll(); const t0 = await lastResult(); const ft0 = await dump('t0.webm', t0.url);
    await sw('sfxTrans', true); await saveAll(); const t1 = await lastResult(); const ft1 = await dump('t1.webm', t1.url);
    const b0 = pcm(ft0), b1 = pcm(ft1), dn = new Float32Array(Math.min(b0.length, b1.length)); for (let i = 0; i < dn.length; i++) dn[i] = b1[i] - b0[i];
    const join = +probe(path.join(fx, 'tone.webm'), 'format=duration')[0], jIn = en(dn, join - 0.3, join + 0.5), jOut = en(dn, 0.3, join - 0.8) + en(dn, join + 1.5, join + 3);
    console.log('  склейка: ' + probe(ft0, 'format=duration')[0] + ' с, предупреждения: ' + (t1.warn || []).join(' | ') + ' движок ' + t1.engine);
    console.log('  разница на стыке ' + jIn.toFixed(2) + ', вдали от стыка ' + jOut.toFixed(2));
    ok(jIn > 0.3 && jIn > jOut * 8, 'звук перехода добавился на стыке и только там');
    // без компонента MP3: понятная ошибка, ничего не падает
    const cdp = await ctx.newCDPSession(pg); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await ctx.route('**/vendor/lamejs/**', rt => rt.fulfill({ status: 404, body: '' }));
    await open('tone.webm'); await pick('format', 'mp3');
    const before = await pg.evaluate(() => AVApp.results().length);
    await save(); await pg.waitForTimeout(300);
    const after = await pg.evaluate(() => AVApp.results().length), toastTxt = await pg.evaluate(() => (document.querySelector('#toast, .toast') || {}).textContent || '');
    ok(after === before, 'без кодировщика результат не добавился, страница жива (' + toastTxt.slice(0, 80) + ')');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
