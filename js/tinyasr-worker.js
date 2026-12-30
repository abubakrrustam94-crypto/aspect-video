// SPDX-License-Identifier: GPL-3.0-or-later
/* Воркер распознавания речи TinyASR (Telegram, Apache-2.0), WebAssembly на устройстве, один поток.
   Компонент «TinyASR»: файлы лежат в vendor/tinyasr. Классический воркер: new Worker('js/tinyasr-worker.js').
   Сообщения: {type:'init', wasm, vad, model} → {ok}; {type:'run', audio: Float32Array 16 кГц, lang} → {ok, words:[{text,start,end}]}.
   Работа с памятью и вызовы библиотеки повторяют демо-страницу проекта tinyasr (web/index.html).
   Для определения языка и поиска речи (tinylid + Silero VAD) в том же файле: {type:'lid-init', wasm, vad, lid} → {ok};
   {type:'lang', audio, cands} → {ok, lang, p}; {type:'speech', audio, win, hop} → {ok, flags: Uint8Array} (по одному байту на окно: есть ли в нём речь). */
'use strict';
let x = null, MEM = null, M = 0;
const mem = () => new Uint8Array(MEM.buffer);
function str(p) { if (!p) return null; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }
function put(b) { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; }
function free(a) { x.tinyasr_dealloc(a[0], a[1]); }
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}
async function gunzip(buf) {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function init(m) {
  const now = () => performance.now() / 1000;
  x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports;
  MEM = x.memory;
  const asr = new Uint8Array(await gunzip(m.model)), vad = new Uint8Array(await gunzip(m.vad));
  const a = put(asr), v = put(vad), err = x.tinyasr_alloc(256);
  mem()[err] = 0;
  M = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a); free(v);
  const e = str(err); x.tinyasr_dealloc(err, 256);
  if (!M) throw new Error(e || 'Не удалось загрузить модель TinyASR.');
}
function run(audio, lang) {
  const l = put(new TextEncoder().encode(lang + '\0')), err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const f = x.tinyasr_file_new(M, l[0], 1, err, 512), e = str(err);
  free(l); x.tinyasr_dealloc(err, 512);
  if (!f) throw new Error(e || 'Не удалось начать распознавание.');
  const words = [];
  const drain = () => { for (let r; (r = x.tinyasr_file_next(f));) { const w = JSON.parse(str(r)); for (const k of w) words.push(k); } };
  try {
    for (let off = 0; off < audio.length; off += 80000) {
      const ch = audio.subarray(off, Math.min(off + 80000, audio.length));
      withPcm(ch, p => x.tinyasr_file_push(f, p, ch.length));
      drain();
      self.postMessage({ progress: Math.min(1, x.tinyasr_file_position(f) / Math.max(1, audio.length / 16000)) });
    }
    x.tinyasr_file_finish(f); drain();
  } finally { x.tinyasr_file_free(f); }
  return words;
}
/* ---------- определение языка и поиск речи (tinylid) ---------- */
let L = 0;
async function lidInit(m) {
  const now = () => performance.now() / 1000;
  x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports;
  MEM = x.memory;
  const lid = new Uint8Array(await gunzip(m.lid)), vad = new Uint8Array(await gunzip(m.vad));
  const a = x.tinylid_alloc(lid.length); mem().set(lid, a);
  L = x.tinylid_load(a, lid.length); x.tinylid_dealloc(a, lid.length);
  if (!L) throw new Error('Не удалось загрузить модель определения языка.');
  const v = x.tinylid_alloc(vad.length); mem().set(vad, v);
  const r = x.tinylid_set_vad(L, v, vad.length); x.tinylid_dealloc(v, vad.length);
  if (r !== 0) throw new Error('Не удалось загрузить детектор речи.');
}
function lidLang(audio, cands) {
  const n = Math.min(audio.length, 16000 * 60);
  const ap = x.tinylid_alloc(n * 4), cb = new TextEncoder().encode(cands + '\0'), cp = x.tinylid_alloc(cb.length), lo = x.tinylid_alloc(32), po = x.tinylid_alloc(4);
  try {
    new Float32Array(MEM.buffer, ap, n).set(audio.subarray(0, n)); mem().set(cb, cp); mem()[lo] = 0;
    const r = x.tinylid_detect(L, ap, n, cp, lo, 32, po);
    return { lang: r === 1 ? str(lo) : '', p: r === 1 ? new Float32Array(MEM.buffer, po, 1)[0] : 0 };
  } finally { x.tinylid_dealloc(ap, n * 4); x.tinylid_dealloc(cp, cb.length); x.tinylid_dealloc(lo, 32); x.tinylid_dealloc(po, 4); }
}
/* окна по win отсчётов с шагом hop: 1, если Silero нашёл в окне речь (сама библиотека отдаёт только склеенную речь без времени, поэтому ищем по окнам) */
function lidSpeech(audio, win, hop) {
  const flags = new Uint8Array(Math.max(0, Math.floor((audio.length - win) / hop) + 1));
  const ap = x.tinylid_alloc(win * 4), op = x.tinylid_alloc(win * 4);
  try {
    for (let i = 0; i < flags.length; i++) {
      new Float32Array(MEM.buffer, ap, win).set(audio.subarray(i * hop, i * hop + win));
      flags[i] = Number(x.tinylid_speech(L, ap, win, op)) > 0 ? 1 : 0;
      if (i % 200 === 0) self.postMessage({ progress: i / flags.length });
    }
  } finally { x.tinylid_dealloc(ap, win * 4); x.tinylid_dealloc(op, win * 4); }
  return flags;
}
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') { await init(m); self.postMessage({ id: m.id, ok: true }); }
    else if (m.type === 'lid-init') { await lidInit(m); self.postMessage({ id: m.id, ok: true }); }
    else if (m.type === 'lang') { const r = lidLang(m.audio, m.cands); self.postMessage({ id: m.id, ok: true, lang: r.lang, p: r.p }); }
    else if (m.type === 'speech') { const f = lidSpeech(m.audio, m.win, m.hop); self.postMessage({ id: m.id, ok: true, flags: f }, [f.buffer]); }
    else if (m.type === 'run') { self.postMessage({ id: m.id, ok: true, words: run(m.audio, m.lang) }); }
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};
