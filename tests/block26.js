/* Тест v2.24.0: node tests/block26.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Фикстуры: noisy.webm (речь + белый шум), speech.webm (речь), motion.mp4 (H.264 без звука, движение).
   Качественное шумоподавление DeepFilterNet: модуль, сохранение, запасной вариант без компонента. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const [root, fx, outDir] = process.argv.slice(2);
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': mime[path.extname(p)] || 'application/octet-stream' }); r.end(d); });
}).listen(8785, async () => {
  const b = await chromium.launch(process.env.AV_CHROME ? { executablePath: process.env.AV_CHROME } : process.env.AV_CHANNEL ? { channel: process.env.AV_CHANNEL } : {});
  const ctx = await b.newContext({ viewport: { width: 430, height: 900 }, locale: 'ru-RU' });
  await ctx.addInitScript(() => { try { localStorage.setItem('aspect-video-onboarded', '1'); } catch (e) { /* ничего */ } });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  const dump = async (name, href) => { const buf = await pg.evaluate(async h => Array.from(new Uint8Array(await (await fetch(h)).arrayBuffer())), href); fs.writeFileSync(path.join(outDir, name), Buffer.from(buf)); return path.join(outDir, name); };
  const lastResult = () => pg.evaluate(() => { const r = window.AVApp.results()[0]; return r && { name: r.name, size: r.blob.size, ext: r.ext, url: r.url, warn: r.warnings, engine: r.engine }; });
  const save = async () => { await pg.click('#saveBtn'); await pg.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 280000 }); await pg.waitForTimeout(300); };
  const open = async f => { await pg.reload(); await pg.waitForSelector('#uploadBtn'); await pg.setInputFiles('#fileInput', path.join(fx, f)); await pg.waitForSelector('#previewCard:not([hidden])', { timeout: 30000 }); await pg.waitForTimeout(600); };
  const tab = t => pg.click(`#settingsTabs [data-tab="${t}"]`);
  const ff = (args) => cp.spawnSync('ffmpeg', ['-v', 'info', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const rmsOf = (f) => { const r = ff(['-ss', '9', '-t', '3', '-i', f, '-map', '0:a', '-af', 'astats=metadata=0', '-f', 'null', '-']); const m = /Overall[\s\S]*?RMS level dB:\s*(-?[\d.inf]+)/.exec(r.stderr); return m ? parseFloat(m[1]) : NaN; };
  try {
    await pg.goto('http://localhost:8785/index.html'); await pg.waitForSelector('#uploadBtn');
    await open('tone.webm'); await tab('components'); await pg.waitForSelector('#compList .comp-card');
    await pg.waitForFunction(() => document.querySelectorAll('#compList .comp-card').length >= 3);
    const names = await pg.$$eval('#compList .comp-title b', e => e.map(x => x.textContent));
    ok(names.length === 11 && names.some(n => /Шумоподавление: качественное/.test(n)), 'в списке компонент «Шумоподавление: качественное»: ' + names.slice(-1));
    // модуль: шум стал тише, длина та же, звук задержан не больше чем на 60 мс
    const dn = await pg.evaluate(async () => {
      const m = await AV.loadDeepFilter(), d = await AV.makeDeepFilter(m), n = 48000 * 3, x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = (Math.random() * 2 - 1) * 0.05;
      const before = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / n);
      d.process(x.subarray(0, 24000)); d.process(x.subarray(24000));
      const tail = x.subarray(24000), after = Math.sqrt(tail.reduce((s, v) => s + v * v, 0) / tail.length);
      const y = new Float32Array(48000); for (let i = 0; i < y.length; i++) y[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / 48000);
      const d2 = await AV.makeDeepFilter(m), z = y.slice(); d2.process(z); d2.close();
      let first = -1; for (let i = 0; i < z.length; i++) if (Math.abs(z[i]) > 0.05) { first = i; break; }
      d.close(); return { before, after, len: x.length, first };
    });
    ok(dn.after < dn.before * 0.4 && dn.len === 144000, 'шум в чистом виде стал тише: ' + dn.before.toFixed(4) + ' → ' + dn.after.toFixed(4));
    console.log('  звук начинается через ' + dn.first + ' отсчётов (' + (dn.first / 48).toFixed(0) + ' мс)');
    ok(dn.first >= 0 && dn.first < 48 * 150, 'задержка звука небольшая');
    const prepWebm = async () => { await tab('export'); await pg.click('[data-group="format"] [data-val="webm"]'); await tab('video'); };
    await open('noisy.webm'); await prepWebm(); await save();
    const plain = await lastResult(); const fPlain = await dump('noisy_plain26.webm', plain.url);
    await open('noisy.webm'); await prepWebm(); await pg.click('.switch:has([data-key="denoise"])'); await pg.click('.switch:has([data-key="denoiseHq"])'); await save();
    const hq = await lastResult(); const fHq = await dump('noisy_hq.webm', hq.url);
    const dbv = (v) => (isNaN(v) ? -120 : v);   // ffmpeg пишет -inf для полной тишины
    const r1 = dbv(rmsOf(fPlain)), r2 = dbv(rmsOf(fHq));
    console.log('RMS звука: без обработки ' + r1 + ' дБ, DeepFilterNet ' + r2 + ' дБ; движок: ' + hq.engine);
    ok(isFinite(r1) && r2 < r1 - 6, 'в конце ролика (один шум) тише минимум на 6 дБ: ' + (r1 - r2).toFixed(1) + ' дБ');
    ok(/denoise-hq/.test(hq.engine || ''), 'сохранение использовало DeepFilterNet');
    const speechRms = (f) => { const r = ff(['-ss', '0.5', '-t', '6', '-i', f, '-map', '0:a', '-af', 'astats=metadata=0', '-f', 'null', '-']); const m = /Overall[\s\S]*?RMS level dB:\s*(-?[\d.inf]+)/.exec(r.stderr); return m ? parseFloat(m[1]) : NaN; };
    const s2 = speechRms(fHq); console.log('речь после шумоподавления: ' + s2 + ' дБ (до ' + speechRms(fPlain) + ')');
    ok(s2 > -45, 'речь осталась слышна (громче −45 дБ)');
    ok(!(hq.warn || []).some(w => /не включилось/.test(w)), 'предупреждений нет');
    // компонента нет: сохранение не падает, включается обычное шумоподавление и есть предупреждение
    const cdp = await ctx.newCDPSession(pg); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await ctx.route('**/vendor/deepfilter/df_bg.wasm', rt => rt.fulfill({ status: 404, body: '' }));
    await open('noisy.webm'); await prepWebm(); await save();      // настройки уже сохранены с прошлого запуска: шумоподавление и «Качественнее» включены
    const fb = await lastResult(); const fFb = await dump('noisy_fb.webm', fb.url);
    ok((fb.warn || []).some(w => /Качественное шумоподавление не включилось/.test(w) && /Шумоподавление: качественное/.test(w)), 'без компонента предупреждение называет его: ' + (fb.warn || []).join(' | '));
    ok(dbv(rmsOf(fFb)) < r1 - 6 && !/denoise-hq/.test(fb.engine || ''), 'вместо него сработало обычное шумоподавление: ' + (r1 - dbv(rmsOf(fFb))).toFixed(1) + ' дБ');
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  ok(errs.length === 0, 'нет ошибок страницы ' + errs.join(' | '));
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
