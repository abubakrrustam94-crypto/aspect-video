// SPDX-License-Identifier: GPL-3.0-or-later
/* Воркер озвучки, часть 1: текст → фонемы (piper-phonemize на основе espeak-ng, WebAssembly, на устройстве).
   Файлы в vendor/piper (компонент «Озвучка»): piper_phonemize.js, .wasm, .data. Классический воркер.
   Сообщения: {type:'init', wasm, data} → {ok}; {type:'phonemize', text, voice:'ru'} → {ok, phonemes:[…]} */
'use strict';
importScripts('../vendor/piper/piper_phonemize.js');
let M = null, sink = null;
async function init(m) {
  const wasmUrl = URL.createObjectURL(new Blob([m.wasm], { type: 'application/wasm' })), dataUrl = URL.createObjectURL(new Blob([m.data]));
  M = await createPiperPhonemize({
    print: (l) => { if (sink) { sink(l); sink = null; } },
    printErr: () => { /* предупреждения espeak не нужны */ },
    locateFile: (f) => (f.endsWith('.wasm') ? wasmUrl : f.endsWith('.data') ? dataUrl : f)
  });
}
function phonemize(text, voice) {
  return new Promise((res, rej) => {
    sink = (l) => { try { res(JSON.parse(l).phonemes || []); } catch (e) { rej(new Error('Не удалось разобрать фонемы.')); } };
    try { M.callMain(['-l', voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']); }
    catch (e) { if (sink) { sink = null; rej(e); } }
    setTimeout(() => { if (sink) { sink = null; rej(new Error('Фонемы не получены.')); } }, 20000);
  });
}
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') { await init(m); self.postMessage({ id: m.id, ok: true }); }
    else if (m.type === 'phonemize') { self.postMessage({ id: m.id, ok: true, phonemes: await phonemize(m.text, m.voice) }); }
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};
