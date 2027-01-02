// SPDX-License-Identifier: GPL-3.0-or-later
/* Aspect Studio Video — программный декодер H.265 (libde265, LGPL-3.0, WebAssembly). Работает в отдельном потоке.
   Вход: кадры в формате Annex B (со стартовыми кодами). Выход: плоскости Y/U/V по 8 бит, без отступов. */
import Module from '../vendor/libde265/libde265.mjs';
var M = null, D = null;
function pack(img) {
  var cf = img.chromaFormat, bpp = img.getBitsPerPixel(0), out = [], total = 0, c, planes = [];
  var n = cf === 0 ? 1 : 3;
  for (c = 0; c < n; c++) { var p = img.getImagePlane(c); planes.push(p); total += p.width * p.height; }
  var w = planes[0].width, h = planes[0].height;
  var cw = cf === 0 ? w >> 1 : planes[1].width, ch = cf === 0 ? h >> 1 : planes[1].height;
  if (cf === 0) total += 2 * cw * ch;
  var buf = new Uint8Array(total), pos = 0;
  for (c = 0; c < n; c++) {
    var pl = planes[c], y, x, shift = bpp - 8;
    if (bpp <= 8) {
      for (y = 0; y < pl.height; y++) { buf.set(pl.bytes.subarray(y * pl.stride, y * pl.stride + pl.width), pos); pos += pl.width; }
    } else {
      /* у >8 бит длина представления в привязке занижена: берём полный размер строк из памяти модуля */
      var u16 = new Uint16Array(pl.bytes.buffer, pl.bytes.byteOffset, (pl.stride * pl.height) >> 1), st = pl.stride >> 1;
      for (y = 0; y < pl.height; y++) { var row = y * st; for (x = 0; x < pl.width; x++) buf[pos++] = Math.min(255, (u16[row + x] + (shift ? (1 << (shift - 1)) : 0)) >> shift); }
    }
  }
  if (cf === 0) { buf.fill(128, pos); }
  return { buf: buf, w: w, h: h, fmt: cf === 2 ? 'I422' : cf === 3 ? 'I444' : 'I420', mc: img.matrixCoefficients, full: img.isFullRange, bpp: bpp };
}
function drain(pts) {
  var img;
  while ((img = D.getNextPicture())) {
    try {
      var f = pack(img), p = Number(img.pts);
      postMessage({ t: 'frame', pts: isFinite(p) ? p : pts, w: f.w, h: f.h, fmt: f.fmt, mc: f.mc, full: f.full, bpp: f.bpp, data: f.buf.buffer }, [f.buf.buffer]);
    } finally { img.delete(); }
  }
}
function run(pts) {
  var guard = 0;
  for (;;) {
    var r = D.decode();
    drain(pts);
    if (!r.more) break;
    if (r.error && r.error === M.Error.ERROR_WAITING_FOR_INPUT_DATA) break;
    if (++guard > 100000) break;
  }
}
onmessage = async function (e) {
  var m = e.data;
  try {
    if (m.t === 'init') {
      var bin = await (await fetch(new URL('../vendor/libde265/libde265.wasm', import.meta.url))).arrayBuffer();
      M = await Module({ wasmBinary: bin });
      D = new M.Decoder();
      postMessage({ t: 'ready' });
    } else if (m.t === 'push') {
      D.pushData(new Uint8Array(m.data), BigInt(m.pts));
      D.pushEndOfFrame();
      run(m.pts);
      postMessage({ t: 'ack' });
    } else if (m.t === 'flush') {
      D.flushData();
      run(0);
      postMessage({ t: 'done' });
    } else if (m.t === 'close') {
      try { D.delete(); } catch (x) { /* уже закрыт */ }
      close();
    }
  } catch (err) { postMessage({ t: 'err', msg: String(err && err.message || err) }); }
};
