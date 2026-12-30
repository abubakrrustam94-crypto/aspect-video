// SPDX-License-Identifier: GPL-3.0-or-later
/* Воркер перевода субтитров: движок Bergamot (Mozilla, MPL-2.0) в WebAssembly и модели Firefox Translations (MPL-2.0), всё на устройстве.
   Файлы лежат в vendor/translate (компоненты «Перевод …»). Модульный воркер: new Worker('js/translate-worker.js', { type: 'module' }).
   Сообщения: {type:'init', wasm} → {ok}; {type:'load', key, model, lex, vocab} → {ok}; {type:'translate', keys:[ключ] или [ключ1, ключ2] (через английский), texts:[…]} → {ok, out:[…]}. */
import createBergamotModule from '../vendor/translate/bergamot.mjs';
const CONFIG = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;
let B = null, service = null;
const models = new Map();
function mem(buf, align) {
  const m = new B.AlignedMemory(buf.byteLength, align);
  m.getByteArrayView().set(new Int8Array(buf));
  return m;
}
function vec(texts) {
  const input = new B.VectorString(), options = new B.VectorResponseOptions();
  texts.forEach((t) => { input.push_back(t); options.push_back({ alignment: false, html: false, qualityScores: false }); });
  return { input, options };
}
function translate(keys, texts) {
  const ms = keys.map((k) => { const m = models.get(k); if (!m) throw new Error('Модель перевода не загружена: ' + k); return m; });
  const { input, options } = vec(texts);
  let resp = null;
  try {
    resp = ms.length === 2 ? service.translateViaPivoting(ms[0], ms[1], input, options) : service.translate(ms[0], input, options);
    const out = [];
    for (let i = 0; i < texts.length; i++) out.push(resp.get(i).getTranslatedText());
    return out;
  } finally { if (resp) resp.delete(); input.delete(); options.delete(); }
}
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      B = await createBergamotModule({ wasmBinary: m.wasm });
      service = new B.BlockingService({ cacheSize: 0 });
      self.postMessage({ id: m.id, ok: true });
    } else if (m.type === 'load') {
      if (!models.has(m.key)) {
        const vocabs = new B.AlignedMemoryList();
        vocabs.push_back(mem(m.vocab, 64));
        models.set(m.key, new B.TranslationModel(CONFIG, mem(m.model, 256), mem(m.lex, 64), vocabs, null));
      }
      self.postMessage({ id: m.id, ok: true });
    } else if (m.type === 'translate') {
      self.postMessage({ id: m.id, ok: true, out: translate(m.keys, m.texts) });
    }
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};
