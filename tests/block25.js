/* Тест v2.23.0: node tests/block25.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Озвучка текста голосом Piper на устройстве: компонент, голос, подписи, обратная проверка распознаванием. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json', '.gz': 'application/gzip', '.svg': 'image/svg+xml' };
fs.mkdirSync(outDir, { recursive: true });
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8799, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); localStorage.setItem('aspect-video-seen', '2.23.0'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  try {
    await pg.goto('http://localhost:8799/index.html'); await pg.waitForSelector('#uploadBtn');
    await pg.setInputFiles('#fileInput', path.join(fx, 'speech.webm')); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(1200);
    await tab('components'); await pg.waitForSelector('#compList .comp-card');
    const names = await pg.evaluate(() => Array.from(document.querySelectorAll('#compList .comp-card .comp-name, #compList .comp-card b')).map(b => b.textContent).filter(s => !/%$/.test(s)));
    ok(names.length === 10 && /^Озвучка: /.test(names[names.length - 1]), 'в списке десятый компонент «Озвучка»: ' + names[names.length - 1]);
    // сам голос: английская фраза, длительность и громкость
    const phrase = 'Hey everyone! Today we will talk about the aspect ratio of your video.';
    const sp = await pg.evaluate(async (ph) => {
      const o = {}; try { const x = await AV.speak(ph, 'en_US-lessac-medium', {}); o.sec = x.pcm.length / x.rate; let e = 0; for (const v of x.pcm) e += v * v; o.rms = Math.sqrt(e / x.pcm.length); o.wav = Array.from(new Uint8Array(await AV.pcmToWav(x.pcm, x.rate).arrayBuffer())); } catch (e) { o.err = e.message; }
      AV.stopTts(); return o;
    }, phrase);
    ok(!sp.err && sp.sec > 3 && sp.sec < 9 && sp.rms > 0.01, 'голос произнёс фразу: ' + (sp.err || sp.sec.toFixed(1) + ' с, громкость ' + sp.rms.toFixed(3)));
    // обратная проверка: распознаём то, что получилось
    if (sp.wav) {
      const wav = path.join(outDir, 'tts-en.wav'), vid = path.join(outDir, 'tts-en.webm'); fs.writeFileSync(wav, Buffer.from(sp.wav));
      cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=7', '-i', wav, '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', vid]);
      await pg.setInputFiles('#fileInput', vid); await pg.waitForFunction(() => window.AVApp.Q().length >= 2, null, { timeout: 30000 }); await pg.waitForTimeout(800);
      const asr = await pg.evaluate(async () => { const it = window.AVApp.Q()[1]; try { return (await AV.transcribe(it.file, it.dur, 0, it.dur, { engine: 'tiny', lang: 'en' })).map(c => c.text).join(' ').toLowerCase(); } catch (e) { return 'ERR ' + e.message; } });
      console.log('  распознано: ' + asr);
      ok(['everyone', 'today', 'talk', 'aspect', 'ratio', 'video'].filter(w => asr.includes(w)).length >= 4, 'распознавание узнаёт сказанное голосом слова фразы');
      await pg.evaluate(() => window.AVApp.select(0));
    }
    // кнопки: текст
    await tab('video'); await pg.waitForSelector('#ttsGo');
    await pg.fill('#ttsText', 'This is a short test of the voice over.'); await pg.click('#ttsGo');
    await pg.waitForFunction(() => /Озвучка готова/.test(document.getElementById('toast').textContent), null, { timeout: 120000 });
    ok(/Записано/.test(await pg.textContent('#voiceStatus')), 'озвучка стала голосом поверх видео: ' + (await pg.textContent('#voiceStatus')));
    ok(await pg.evaluate(() => document.querySelector('#progress').hidden), 'индикатор прогресса скрыт');
    // подписи: каждая в своё время
    await pg.evaluate(() => { const it = window.AVApp.Q()[0]; it.caps = [{ text: 'First line.', start: 0.5, end: 2 }, { text: 'Second line comes later.', start: 5, end: 7 }]; });
    await pg.click('#voiceClear'); await pg.click('#ttsCaps');
    await pg.waitForFunction(() => /Записано/.test(document.getElementById('voiceStatus').textContent), null, { timeout: 120000 });
    const st = await pg.textContent('#voiceStatus'); const m = /Записано 0:0?(\d+)\.(\d)/.exec(st);
    ok(m && +m[1] >= 4 && +m[1] <= 9, 'озвучка подписей собрана с паузой между ними (вторая подпись на 5-й секунде): ' + st);
    // пустой текст и нет подписей
    await pg.fill('#ttsText', ''); await pg.click('#ttsGo'); ok(/Введите текст/.test(await pg.textContent('#toast')), 'пустой текст: понятное сообщение');
    // нет файла голоса
    await ctx.route('**/vendor/piper/en_US-lessac-medium.onnx.json', rt => rt.fulfill({ status: 404, body: '' }));
    const miss = await pg.evaluate(async () => { try { await AV.speak('Hello', 'en_US-lessac-medium', {}); return 'нет ошибки'; } catch (e) { return e.message; } finally { AV.stopTts(); } });
    ok(/Озвучка: английский \(Lessac\)/.test(miss) && /Компоненты/.test(miss), 'без голоса сообщение называет компонент: ' + miss);
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
