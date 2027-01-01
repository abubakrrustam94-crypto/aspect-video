/* Движок sherpa-onnx собран под Node и в начале просит модуль path. Для браузера подставляем его минимальную часть (posix). */
(function () {
  'use strict';
  function normArr(parts, abs) { var out = []; parts.forEach(function (p) { if (!p || p === '.') return; if (p === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(p); }); return out; }
  var posix = {
    sep: '/',
    isAbsolute: function (p) { return p.charAt(0) === '/'; },
    normalize: function (p) { var abs = p.charAt(0) === '/', tr = p.slice(-1) === '/', r = normArr(p.split('/'), abs).join('/'); if (!r && !abs) r = '.'; if (r && tr) r += '/'; return (abs ? '/' : '') + r; },
    join: function () { var a = Array.prototype.filter.call(arguments, function (x) { return x; }).join('/'); return a ? posix.normalize(a) : '.'; },
    dirname: function (p) { if (!p) return '.'; var i = p.replace(/\/+$/, '').lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i); },
    basename: function (p, ext) { var b = p.replace(/\/+$/, ''); b = b.slice(b.lastIndexOf('/') + 1); if (ext && b.slice(-ext.length) === ext) b = b.slice(0, -ext.length); return b; },
    resolve: function () { var r = ''; for (var i = arguments.length - 1; i >= 0 && r.charAt(0) !== '/'; i--) if (arguments[i]) r = arguments[i] + (r ? '/' + r : ''); return posix.normalize(r.charAt(0) === '/' ? r : '/' + r); }
  };
  posix.posix = posix;
  self.require = function (n) { if (n === 'path') return posix; throw new Error('require(' + n + ') не поддерживается в браузере'); };
})();
