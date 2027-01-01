// SPDX-License-Identifier: GPL-3.0-or-later
/* Определение говорящих (sherpa-onnx в wasm): сегментация pyannote + голосовая модель CAM++ + кластеризация. Работает в фоне. */
'use strict';
var loaded = false;
onmessage = async function (e) {
  var d = e.data;
  try {
    if (!loaded) { importScripts('../vendor/sherpa/path-shim.js', '../vendor/sherpa/sherpa-glue.js', '../vendor/sherpa/diarization.js'); loaded = true; }
    var M = await Module({ wasmBinary: new Uint8Array(d.wasm) });
    M.FS.writeFile('/seg.onnx', new Uint8Array(d.seg)); M.FS.writeFile('/emb.onnx', new Uint8Array(d.emb));
    var t0 = Date.now();
    var sd = SherpaDiar.createOfflineSpeakerDiarization(M, {
      segmentation: { pyannote: { model: '/seg.onnx', windowShiftRatio: 0.1 }, numThreads: 1, debug: 0 },
      embedding: { model: '/emb.onnx', numThreads: 1, debug: 0 },
      clustering: { numClusters: d.num, threshold: 0.5 }, minDurationOn: 0.3, minDurationOff: 0.5
    });
    var segs = sd.process(d.audio);
    try { sd.free(); } catch (_) { /* ничего */ }
    postMessage({ id: d.id, ok: true, segs: segs.map(function (s) { return { start: s.start, end: s.end, speaker: s.speaker }; }), ms: Date.now() - t0 });
  } catch (err) { postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) }); }
};
