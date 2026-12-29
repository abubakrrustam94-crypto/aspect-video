// SPDX-License-Identifier: GPL-3.0-or-later
/* Воркер распознавания речи TinyASR (Telegram, GPL-3.0-or-later), WebAssembly на устройстве, один поток.
   Компонент «TinyASR»: файлы лежат в vendor/tinyasr. Классический воркер: new Worker('js/tinyasr-worker.js').
   Сообщения: {type:'init', wasm, vad, model} → {ok}; {type:'run', audio: Float32Array 16 кГц, lang} → {ok, words:[{text,start,end}]}.
   Работа с памятью и вызовы библиотеки повторяют демо-страницу проекта tinyasr (web/index.html). */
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
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') { await init(m); self.postMessage({ id: m.id, ok: true }); }
    else if (m.type === 'run') { self.postMessage({ id: m.id, ok: true, words: run(m.audio, m.lang) }); }
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};
