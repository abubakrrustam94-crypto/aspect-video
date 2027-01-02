/* Тест v2.30.0: node tests/block31.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Русское распознавание речи: Vosk на sherpa-onnx (компонент «Русский: Vosk»).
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
  const wd = path.join(outDir, 'b31'); fs.mkdirSync(wd, { recursive: true });
  const vid = path.join(wd, 'ru.webm');
  cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=15', '-i', path.join(fx, 'ru-speech.wav'), '-shortest', '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libopus', vid]);
  try {
    await pg.goto('http://localhost:8788/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', [vid]); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 60000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 1, null, { timeout: 30000 });
    ok(await pg.evaluate(() => !!document.querySelector('[data-group="asrEngine"] [data-val="vosk"]')), 'в переключателе модели есть «Русский (Vosk)»');
    await pg.evaluate(() => set('asrEngine', 'vosk'));
    const t0 = Date.now();
    await pg.evaluate(() => document.querySelector('#capAuto').click());
    await pg.waitForFunction(() => AVApp.Q()[0].caps.length > 0 && !document.querySelector('#capAuto').disabled, null, { timeout: 120000 });
    const caps = await pg.evaluate(() => AVApp.Q()[0].caps.map(c => ({ t: c.text, s: +c.start.toFixed(2), e: +c.end.toFixed(2) })));
    console.log('  Vosk: ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с; ' + JSON.stringify(caps));
    const all = caps.map(c => c.t).join(' ').toLowerCase();
    ok(/родион потапыч/.test(all) && /каждый новый вершок/.test(all) && /определил про себя/.test(all), 'фраза распознана верно: «' + all + '»');
    ok(caps[0].t[0] === caps[0].t[0].toUpperCase(), 'подпись начинается с заглавной буквы');
    ok(caps[0].s < 1 && caps[caps.length - 1].e <= 7.3 && caps.every(c => c.e > c.s), 'время подписей в пределах фразы');
    ok(await pg.evaluate(() => AVApp.Q()[0].caps.length === document.querySelectorAll('#capList .cap-row').length), 'подписи видны в списке');
    // другой язык: понятная ошибка
    const e1 = await pg.evaluate(async () => { try { const it = AVApp.Q()[0]; await AV.transcribe(it.file, it.dur, 0, it.dur, { engine: 'vosk', lang: 'en' }); return ''; } catch (e) { return e.message; } });
    ok(/только русский/.test(e1), 'для английского — понятное сообщение: «' + e1 + '»');
    // нет компонента
    await ctx.route('**/vendor/vosk/encoder.int8.onnx', r => r.abort());
    const e2 = await pg.evaluate(async () => { try { const it = AVApp.Q()[0]; await AV.transcribe(it.file, it.dur, 0, it.dur, { engine: 'vosk', lang: 'ru' }); return ''; } catch (e) { return e.message; } });
    ok(/Нет компонента «Русский: Vosk»/.test(e2), 'без модели: «' + e2 + '»');
    await ctx.unroute('**/vendor/vosk/encoder.int8.onnx');
    ok(errs.length === 0, 'на странице нет ошибок' + (errs.length ? ': ' + errs.join('; ') : ''));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
