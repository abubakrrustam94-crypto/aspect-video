#!/bin/sh
# Скачивает большие файлы озвучки в vendor/piper: данные espeak-ng и движок нейросети (из npm-пакетов) и голос Piper (с Hugging Face).
# Малые файлы движка лежат в архиве обновления. Каждый файл сверяется с SHA-256 из vendor/SHA256SUMS, битые качаются заново.
# Запуск из папки сайта: sh tools/get-piper.sh   (нужны curl, tar, sha256sum)
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/piper
bad=0
want() { grep " vendor/piper/$1\$" vendor/SHA256SUMS | cut -d' ' -f1; }
good() { [ -s "vendor/piper/$1" ] && [ "$(sha256sum "vendor/piper/$1" | cut -d' ' -f1)" = "$(want "$1")" ]; }
from_npm() {   # файл, пакет (в адресе), имя архива, путь внутри архива
  f=$1
  if good "$f"; then echo "$f: уже есть, подходит"; return 0; fi
  echo "скачиваю $3"
  t=$(mktemp -d)
  if curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" "https://registry.npmjs.org/$2/-/$3.tgz" && tar xzf "$t/p.tgz" -C "$t" "$4"; then cp "$t/$4" "vendor/piper/$f"; else echo "НЕ СКАЧАЛОСЬ: $f"; bad=1; fi
  rm -rf "$t"
  good "$f" || { echo "НЕ СОВПАЛА СУММА: $f"; rm -f "vendor/piper/$f"; bad=1; }
}
from_url() {   # файл, адрес
  f=$1
  if good "$f"; then echo "$f: уже есть, подходит"; return 0; fi
  echo "скачиваю $f"
  rm -f "vendor/piper/$f.part"
  if curl -fL --retry 3 --retry-delay 2 -o "vendor/piper/$f.part" "$2"; then mv "vendor/piper/$f.part" "vendor/piper/$f"; else rm -f "vendor/piper/$f.part"; echo "НЕ СКАЧАЛОСЬ: $f"; bad=1; return 0; fi
  good "$f" || { echo "НЕ СОВПАЛА СУММА: $f"; rm -f "vendor/piper/$f"; bad=1; }
}
from_npm piper_phonemize.data @diffusionstudio/piper-wasm piper-wasm-1.0.0 package/build/piper_phonemize.data
from_npm ort-wasm-simd-threaded.wasm onnxruntime-web onnxruntime-web-1.20.1 package/dist/ort-wasm-simd-threaded.wasm
V=https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium
from_url en_US-lessac-medium.onnx $V/en_US-lessac-medium.onnx
from_url en_US-lessac-medium.onnx.json $V/en_US-lessac-medium.onnx.json
for f in piper_phonemize.js piper_phonemize.wasm ort.wasm.min.mjs ort-wasm-simd-threaded.mjs; do good "$f" || { echo "Файл $f не совпал с суммой: он входит в архив обновления."; bad=1; }; done
[ "$bad" = 0 ] && echo "Готово: все файлы целые." || { echo "Есть ошибки: запустите скрипт ещё раз."; exit 1; }
