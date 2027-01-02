/* Тест v2.32.0: node tests/block34.js <папка-сайта> <папка-фикстур> <папка-результатов>
   Пакетный режим («применить к остальным»), таблица размеров, проверка устройства.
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
}).listen(8791, async () => {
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
  const wd = path.join(outDir, 'b34'); fs.mkdirSync(wd, { recursive: true });
  try {
    await pg.goto('http://localhost:8791/index.html'); await pg.waitForSelector('#uploadBtn');
    const add = (names) => pg.setInputFiles('#fileInput', names.map(n => path.join(fx, n)));
    // ---------- применить ко всем ----------
    await add(['a.webm']);
    await pg.waitForFunction(() => AVApp.Q().length === 1, null, { timeout: 60000 });
    ok(await pg.evaluate(() => document.querySelector('#applyAll').hidden), 'с одним видео панель «Применить к остальным» скрыта');
    await add(['b.webm', 'in.webm']);
    await pg.waitForFunction(() => AVApp.Q().length === 3, null, { timeout: 60000 });
    ok(await pg.evaluate(() => !document.querySelector('#applyAll').hidden), 'с тремя видео панель видна');
    const before = await pg.evaluate(() => AVApp.Q().map(q => ({ dur: q.dur, rot: q.rot })));
    await pg.evaluate(() => {
      const q = AVApp.Q()[0];
      q.rot = 90; q.fh = true; q.start = 0.5; q.end = Math.min(q.dur, 1.6);
      q.vol = [{ start: 0.2, end: 1, gain: 0.5 }, { start: q.dur + 5, end: q.dur + 9, gain: 2 }];
      q.marks = [{ type: 'text', text: 'Привет', start: 0, end: q.dur + 50 }];
      AVApp.select(0, true);
    });
    await pg.evaluate(() => { document.querySelector('#applyAll').open = true; ['aaRot', 'aaTrim', 'aaVol', 'aaMarks'].forEach(id => { document.getElementById(id).checked = true; }); document.getElementById('aaSpd').checked = false; });
    await pg.evaluate(() => document.querySelector('#aaRun').click());
    const after = await pg.evaluate(() => AVApp.Q().map(q => ({ rot: q.rot, fh: q.fh, start: q.start, end: q.end, dur: q.dur, vol: q.vol, marks: q.marks, spd: q.spd })));
    ok(after[1].rot === 90 && after[1].fh === true && after[2].rot === 90, 'поворот и отражение скопированы на остальные');
    ok(Math.abs(after[1].start - 0.5) < 0.01 && after[1].end <= after[1].dur + 0.001 && after[1].end - after[1].start >= 0.3, 'обрезка скопирована и вписана в длину видео: ' + after[1].start + '–' + after[1].end + ' из ' + after[1].dur.toFixed(2));
    ok(after[1].vol && after[1].vol.length === 1 && after[1].vol[0].gain === 0.5, 'громкость: кусок за концом видео отброшен, первый скопирован');
    ok(after[1].marks && after[1].marks.length === 1 && after[1].marks[0].end <= after[1].dur + 0.001, 'надпись скопирована, конец обрезан по длине видео');
    ok(!after[1].spd || after[1].spd.length === 0, 'скорость не копировалась (галочка снята)');
    const src0 = await pg.evaluate(() => AVApp.Q()[0].marks[0].end);
    ok(src0 > 40, 'у исходного видео надпись не изменилась');
    ok(await pg.evaluate(() => AVApp.Q()[1].marks[0] !== AVApp.Q()[0].marks[0]), 'копии не делят объекты с исходным (правка одного не трогает другие)');
    await pg.evaluate(() => { document.getElementById('aaRot').checked = false; document.getElementById('aaTrim').checked = false; document.getElementById('aaVol').checked = false; document.getElementById('aaMarks').checked = false; document.getElementById('aaRun').click(); });
    ok(/Отметьте/.test(await pg.evaluate(() => document.body.innerText)), 'без галочек сказано «Отметьте, что копировать»');
    // ---------- таблица размеров ----------
    await pg.evaluate(() => document.querySelector('[data-tab="export"]') && document.querySelector('[data-tab="export"]').click && 0);
    await pick('format', 'mp4').catch(() => {});
    await sw('target', 0);
    await pg.waitForTimeout(300);
    const tb = await pg.evaluate(() => { const b = document.querySelector('#estBox'); const rows = [...document.querySelectorAll('#estGrid .est-row')].map(r => [...r.children].map(c => c.textContent)); return { hidden: b.hidden, rows }; });
    ok(!tb.hidden && tb.rows.length >= 2, 'таблица размеров показана: ' + JSON.stringify(tb.rows[1]));
    const num = (t) => { const m = /~([\d.,]+)\s*(КБ|МБ|ГБ|KB|MB|GB)/.exec(t); if (!m) return 0; return parseFloat(m[1].replace(',', '.')) * ({ 'КБ': 1, KB: 1, 'МБ': 1024, MB: 1024, 'ГБ': 1048576, GB: 1048576 }[m[2]]); };
    const r1 = tb.rows[1].slice(1).map(num);
    ok(r1[0] > 0 && r1[0] <= r1[1] && r1[1] <= r1[2], 'чем выше качество, тем больше размер: ' + tb.rows[1].slice(1).join(' < '));
    ok(await pg.evaluate(() => !!document.querySelector('#estGrid .on')), 'подсвечен текущий выбор');
    await sw('target', 5); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => document.querySelector('#estBox').hidden), 'при заданном лимите размера таблица скрыта');
    await sw('target', 0); await pick('format', 'gif').catch(() => {}); await pg.waitForTimeout(300);
    ok(await pg.evaluate(() => document.querySelector('#estBox').hidden), 'для GIF таблица скрыта');
    await pick('format', 'mp4').catch(() => {});
    // ---------- проверка устройства ----------
    await pg.evaluate(() => { document.querySelector('[data-tab="about"]') && 0; });
    await pg.evaluate(() => document.querySelector('#compatBtn').click());
    await pg.waitForFunction(() => document.querySelectorAll('#compatList li').length >= 10, null, { timeout: 30000 });
    const cr = await pg.evaluate(() => ({ n: document.querySelectorAll('#compatList li').length, sum: document.querySelector('#compatSum').textContent, txt: AV.compatText(AV.compatRowsForTest || []) , h264: [...document.querySelectorAll('#compatList li')].filter(li => /Сохранение H\.264, Full HD/.test(li.textContent)).map(li => li.className)[0] }));
    ok(cr.n >= 12, 'отчёт: строк ' + cr.n);
    ok(cr.h264 === 'compat-ok', 'Full HD H.264 отмечено как «работает» (' + cr.h264 + ')');
    ok(cr.sum.length > 10 && !/Проверяю/.test(cr.sum), 'есть итог: ' + cr.sum.slice(0, 90));
    await pg.evaluate(() => document.querySelector('#compatCopy').click()); await pg.waitForTimeout(300);
    ok(/Отчёт скопирован|Не удалось скопировать/.test(await pg.evaluate(() => document.body.innerText)), 'кнопка «Скопировать отчёт» отвечает');
    const txt = await pg.evaluate(async () => AV.compatText(await AV.compatReport()));
    ok(/Aspect Studio Video v2\.32\.0/.test(txt) && /Сохранение H\.264, Full HD/.test(txt), 'текст отчёта содержит версию и строки');
    ok(errs.length === 0, 'на странице нет ошибок' + (errs.length ? ': ' + errs.join('; ') : ''));
  } catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await b.close(); srv.close(); console.log(fails ? 'FAILED ' + fails : 'ALL OK'); process.exit(fails ? 1 : 0);
});
