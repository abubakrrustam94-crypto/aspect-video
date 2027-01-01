// SPDX-License-Identifier: GPL-3.0-or-later
/* Русское распознавание речи (Vosk small streaming zipformer на движке sherpa-onnx, wasm). Работает в фоне, звук не покидает устройство. */
'use strict';
var loaded = false;
onmessage = async function (e) {
  var d = e.data;
  try {
    if (!loaded) { importScripts('../vendor/vosk/path-shim.js', '../vendor/vosk/sherpa-glue.js', '../vendor/vosk/asr.js'); loaded = true; }
    var M = await Module({ wasmBinary: new Uint8Array(d.wasm) });
    M.FS.writeFile('/enc.onnx', new Uint8Array(d.enc)); M.FS.writeFile('/dec.onnx', new Uint8Array(d.dec)); M.FS.writeFile('/join.onnx', new Uint8Array(d.join)); M.FS.writeFile('/tokens.txt', new Uint8Array(d.tokens));
    var rec = SherpaAsr.createOnlineRecognizer(M, {
      featConfig: { sampleRate: 16000, featDim: 80 },
      modelConfig: { transducer: { encoder: '/enc.onnx', decoder: '/dec.onnx', joiner: '/join.onnx' }, paraformer: { encoder: '', decoder: '' }, zipformer2Ctc: { model: '' }, nemoCtc: { model: '' }, toneCtc: { model: '' },
        tokens: '/tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelType: '', modelingUnit: 'cjkchar', bpeVocab: '' },
      decodingMethod: 'greedy_search', maxActivePaths: 4, enableEndpoint: 0, rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 1.2, rule3MinUtteranceLength: 20,
      hotwordsFile: '', hotwordsScore: 1.5, ctcFstDecoderConfig: { graph: '', maxActive: 3000 }, ruleFsts: '', ruleFars: ''
    });
    var st = rec.createStream(), a = d.audio, step = 8000, last = 0;
    for (var i = 0; i < a.length; i += step) {
      st.acceptWaveform(16000, a.subarray(i, Math.min(a.length, i + step)));
      while (rec.isReady(st)) rec.decode(st);
      if (i - last >= 16000 * 5) { last = i; postMessage({ id: d.id, progress: i / a.length }); }
    }
    st.acceptWaveform(16000, new Float32Array(8000)); st.inputFinished();
    while (rec.isReady(st)) rec.decode(st);
    var r = rec.getResult(st), toks = r.tokens || [], ts = r.timestamps || [], words = [], cur = null;
    toks.forEach(function (t, k) {
      var s = ts[k] || 0;
      if (/^\s/.test(t) || !cur) { if (cur) words.push(cur); cur = { text: t.trim(), start: s, end: s + 0.3 }; }
      else { cur.text += t; cur.end = s + 0.3; }
    });
    if (cur) words.push(cur);
    words.forEach(function (w, k) { var nx = words[k + 1]; if (nx && nx.start < w.end) w.end = Math.max(w.start + 0.1, nx.start); });
    try { st.free(); rec.free(); } catch (_) { /* ничего */ }
    postMessage({ id: d.id, ok: true, words: words.filter(function (w) { return w.text; }) });
  } catch (err) { postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) }); }
};
