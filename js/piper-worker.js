// SPDX-License-Identifier: GPL-3.0-or-later
/* Воркер озвучки, часть 2: фонемы → звук (голос Piper, нейросеть ONNX; onnxruntime-web, один поток, на устройстве).
   Файлы в vendor/piper: ort.wasm.min.mjs, ort-wasm-simd-threaded.mjs/.wasm и файл голоса. Модульный воркер.
   Сообщения: {type:'init', wasm} → {ok}; {type:'voice', key, model} → {ok}; {type:'speak', key, ids, scales, sid} → {ok, pcm: Float32Array} */
import * as ort from '../vendor/piper/ort.wasm.min.mjs';
const sessions = new Map();
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; ort.env.wasm.simd = true;
      ort.env.wasm.wasmBinary = m.wasm;
      ort.env.wasm.wasmPaths = { mjs: new URL('../vendor/piper/ort-wasm-simd-threaded.mjs', self.location.href).href };
      self.postMessage({ id: m.id, ok: true });
    } else if (m.type === 'voice') {
      if (!sessions.has(m.key)) sessions.set(m.key, await ort.InferenceSession.create(new Uint8Array(m.model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }));
      self.postMessage({ id: m.id, ok: true });
    } else if (m.type === 'speak') {
      const s = sessions.get(m.key); if (!s) throw new Error('Голос не загружен.');
      const feeds = {
        input: new ort.Tensor('int64', BigInt64Array.from(m.ids, (x) => BigInt(x)), [1, m.ids.length]),
        input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(m.ids.length)]), [1]),
        scales: new ort.Tensor('float32', Float32Array.from(m.scales), [3])
      };
      if (s.inputNames.indexOf('sid') >= 0) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(m.sid || 0)]), [1]);
      const out = await s.run(feeds);
      const pcm = out[s.outputNames[0]].data.slice();
      self.postMessage({ id: m.id, ok: true, pcm }, [pcm.buffer]);
    }
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};
