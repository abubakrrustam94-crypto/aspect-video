/* Тест v2.30.0: node tests/block30.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Музыка и речь (YAMNet) в «Тишине», определение говорящих, цвета подписей по говорящим. */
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
  const wd = path.join(outDir, 'b30'); fs.mkdirSync(wd, { recursive: true });
  const ff = (...a) => { const r = cp.spawnSync('ffmpeg', ['-v', 'error', '-y', ...a]); if (r.status) throw new Error('ffmpeg: ' + r.stderr); };
  const flite = (name, voice, text) => { const f = path.join(wd, name + '.wav'); ff('-f', 'lavfi', '-i', `flite=text='${text}':voice=${voice}`, '-ar', '16000', '-ac', '1', f); return f; };
  const sil = (name, sec) => { const f = path.join(wd, name + '.wav'); ff('-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', String(sec), f); return f; };
  const musicWav = (name, sec) => { const f = path.join(wd, name + '.wav'); ff('-i', path.join(root, 'vendor/music/upbeat.mp3'), '-t', String(sec), '-ar', '16000', '-ac', '1', f); return f; };
  const dur = f => +cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout;
  const build = (name, parts) => {
    const list = path.join(wd, name + '.txt'); fs.writeFileSync(list, parts.map(p => `file '${p}'`).join('\n'));
    const wav = path.join(wd, name + '.all.wav'); ff('-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', wav);
    const out = path.join(wd, name + '.webm'); ff('-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=15', '-i', wav, '-shortest', '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libopus', out); return out;
  };
  try {
    await pg.goto('http://localhost:8788/index.html'); await pg.waitForSelector('#uploadBtn');
    const opts = ['Here is the first speaker talking about the weather today', 'And now the second person answers with a completely different voice'];
    // ---------- музыка и речь ----------
    const sp1 = flite('m1', 'slt', opts[0]), sp2 = flite('m2', 'awb', opts[1]), g1 = sil('g1', 2.5), g2 = sil('g2', 2.5), mu = musicWav('mu', 6);
    const d1 = dur(sp1), dm = dur(mu), t0m = d1 + 2.5, t1m = t0m + dm;
    const mfile = build('mus', [sp1, g1, mu, g2, sp2]);
    await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', [mfile]); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 60000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 1, null, { timeout: 30000 });
    const kinds = await pg.evaluate(async () => { const it = AVApp.Q()[0]; const r = await AV.soundKinds(it.file, it.dur, 0, it.dur, {}); return { music: r.music, speech: r.speech, sec: r.sec, dur: it.dur }; });
    console.log('  YAMNet: музыка ' + JSON.stringify(kinds.music.map(x => x.map(v => +v.toFixed(1)))) + ', речь ' + JSON.stringify(kinds.speech.map(x => x.map(v => +v.toFixed(1)))) + ' (музыка по факту ' + t0m.toFixed(1) + '–' + t1m.toFixed(1) + ')');
    const covered = kinds.music.reduce((n, x) => n + Math.max(0, Math.min(x[1], t1m) - Math.max(x[0], t0m)), 0);
    ok(covered > dm * 0.7, 'музыка найдена: ' + covered.toFixed(1) + ' с из ' + dm.toFixed(1));
    ok(kinds.music.every(x => x[1] > t0m - 1.2 && x[0] < t1m + 1.2), 'музыка не найдена там, где её нет');
    const spCov = kinds.speech.reduce((n, x) => n + Math.max(0, Math.min(x[1], d1) - Math.max(x[0], 0)), 0);
    ok(spCov > d1 * 0.5, 'речь найдена в первой фразе: ' + spCov.toFixed(1) + ' с из ' + d1.toFixed(1));
    // «Не вырезать музыку»: вырезаем паузы, кусок с музыкой должен остаться
    await pg.evaluate(() => { set('silSpeech', true); set('silMusic', true); });
    await pg.evaluate(() => document.querySelector('#silCut').click()); await pg.waitForFunction(() => !document.querySelector('#silCut').disabled, null, { timeout: 120000 });
    const cuts = await pg.evaluate(() => { const it = AVApp.Q()[0]; return { cuts: it.cuts, start: it.start, end: it.end }; });
    console.log('  куски после «Вырезать паузы» с музыкой: ' + JSON.stringify(cuts.cuts && cuts.cuts.map(x => x.map(v => +v.toFixed(1)))));
    const keep = (cuts.cuts || [[cuts.start, cuts.end]]).reduce((n, x) => n + Math.max(0, Math.min(x[1], t1m) - Math.max(x[0], t0m)), 0);
    ok(keep > dm * 0.7, 'с «Не вырезать музыку» музыка осталась: ' + keep.toFixed(1) + ' с из ' + dm.toFixed(1));
    await pg.evaluate(() => document.querySelector('#silReset').click());
    // нет компонента: понятное сообщение
    await ctx.route('**/vendor/mediapipe/yamnet.tflite', r => r.abort());
    const e1 = await pg.evaluate(async () => { try { const it = AVApp.Q()[0]; await AV.soundKinds(it.file, it.dur, 0, it.dur, {}); return ''; } catch (e) { return e.message; } });
    ok(/Нет компонента «Музыка и речь»/.test(e1), 'без модели: «' + e1 + '»');
    await ctx.unroute('**/vendor/mediapipe/yamnet.tflite');
    // ---------- говорящие ----------
    const a1 = flite('s1', 'slt', opts[0]), b1 = flite('s2', 'awb', opts[1]), a2 = flite('s3', 'slt', 'Thank you very much, I agree with that and I would like to add something'), b2 = flite('s4', 'awb', 'Well that is all from me for now, see you tomorrow at the meeting'), gp = sil('gp', 0.4);
    const parts = [a1, gp, b1, gp, a2, gp, b2], durs = [a1, b1, a2, b2].map(dur);
    const sfile = build('spk', parts);
    await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', [sfile]); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 60000 });
    await pg.waitForFunction(() => AVApp.Q()[0] && AVApp.Q()[0].dur > 1, null, { timeout: 30000 });
    let t = 0; const caps = durs.map((d, i) => { const c = { text: 'Фраза ' + (i + 1), start: t + 0.2, end: t + d - 0.2 }; t += d + 0.4; return c; });
    const ts = x => { const ms = Math.round(x * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sx = Math.floor(ms / 1000) % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(sx).padStart(2, '0') + ',' + String(ms % 1000).padStart(3, '0'); };
    const srt = path.join(wd, 'spk.srt'); fs.writeFileSync(srt, caps.map((c, i) => (i + 1) + '\n' + ts(c.start) + ' --> ' + ts(c.end) + '\n' + c.text + '\n').join('\n'));
    await pg.setInputFiles('#capFile', [srt]);
    await pg.waitForFunction(() => AVApp.Q()[0].caps.length === 4, null, { timeout: 10000 });
    const t0 = Date.now();
    await pg.evaluate(() => document.querySelector('#capSpk').click());
    await pg.waitForFunction(() => !document.querySelector('#capSpk').disabled && document.querySelector('#progress').hidden, null, { timeout: 280000 });
    console.log('  говорящие: ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с, ' + (await pg.$eval('#capSpkNote', e => e.textContent)));
    const spk = await pg.evaluate(() => AVApp.Q()[0].caps.map(c => c.spk));
    console.log('  метки: ' + JSON.stringify(spk));
    ok(spk.every(v => typeof v === 'number'), 'все подписи получили говорящего');
    ok(spk[0] === spk[2] && spk[1] === spk[3] && spk[0] !== spk[1], 'голоса разделены: 1 и 3 — один, 2 и 4 — другой');
    ok(await pg.evaluate(() => S.capSpkColor === true), 'цвет по говорящим включился сам');
    ok(await pg.evaluate(() => document.querySelectorAll('#capList .cap-row')[0].style.borderLeftColor !== ''), 'в списке подписей видна метка цвета');
    // сохранение проекта не теряет говорящих
    const kept = await pg.evaluate(() => { const it = AVApp.Q()[0]; const m = AV.project.clean({ v: 2, items: [{ name: 'x.webm', size: 1, start: 0, end: 5, caps: it.caps }] }); return m.items[0].caps.map(c => c.spk); });
    ok(JSON.stringify(kept) === JSON.stringify(spk), 'проект хранит говорящих');
    // рисование: цвет берётся по говорящему
    const px = await pg.evaluate(() => {
      const draw = (spkOn, s) => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 400, 200);
        AV.drawCaptions(x, 400, 200, [{ text: 'HHHH', start: 0, end: 1, spk: s }], { pos: 'mid', size: 12, color: '#ffffff', box: false, look: 'classic', font: 'sans', hi: '#ffd54a', spk: spkOn }, 0.5);
        const d = x.getImageData(0, 0, 400, 200).data; let blue = 0, white = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 2] > 200 && d[i] < 140) blue++; if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) white++; } return { blue, white }; };
      return { off: draw(false, 1), on: draw(true, 1) };
    });
    ok(px.on.blue > 50 && px.off.blue < 5 && px.off.white > 50, 'подпись говорящего 2 рисуется голубым, без режима — белым');
    // сброс
    await pg.evaluate(() => document.querySelector('#capSpkClear').click());
    ok(await pg.evaluate(() => AVApp.Q()[0].caps.every(c => c.spk === undefined)), '«Сбросить» убирает метки');
    // нет компонента
    await ctx.route('**/vendor/sherpa/campplus.onnx', r => r.abort());
    const e2 = await pg.evaluate(async () => { try { const it = AVApp.Q()[0]; await AV.detectSpeakers(it.file, it.dur, 0, it.dur, {}); return ''; } catch (e) { return e.message; } });
    ok(/Нет компонента «Говорящие»/.test(e2), 'без модели: «' + e2 + '»');
    await ctx.unroute('**/vendor/sherpa/campplus.onnx');
    ok(errs.length === 0, 'на странице нет ошибок' + (errs.length ? ': ' + errs.join('; ') : ''));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
