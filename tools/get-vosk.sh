#!/bin/sh
# Скачивает два больших файла компонента «Русский: Vosk»: движок vendor/vosk/sherpa-glue.wasm (sherpa-onnx, Apache-2.0, из npm-пакета sherpa-onnx)
# и модель vendor/vosk/encoder.int8.onnx (Vosk small streaming ru, Apache-2.0, из релиза sherpa-onnx на GitHub). Сверяет SHA-256 из vendor/SHA256SUMS.
# Запуск из папки сайта: sh tools/get-vosk.sh   (нужны curl, tar, bzip2, sha256sum).
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/vosk
ok() { want=$(grep " $1\$" vendor/SHA256SUMS | cut -d' ' -f1); [ -s "$1" ] && [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$want" ]; }
f=vendor/vosk/sherpa-glue.wasm
if ok $f; then echo "sherpa-glue.wasm: уже есть, подходит"; else
  echo "скачиваю sherpa-onnx"
  t=$(mktemp -d)
  if curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" https://registry.npmjs.org/sherpa-onnx/-/sherpa-onnx-2.0.4.tgz && tar xzf "$t/p.tgz" -C "$t" package/sherpa-onnx-wasm-nodejs.wasm; then cp "$t/package/sherpa-onnx-wasm-nodejs.wasm" $f; else echo "НЕ СКАЧАЛОСЬ: sherpa-glue.wasm"; rm -rf "$t"; exit 1; fi
  rm -rf "$t"
fi
ok $f || { echo "НЕ СОВПАЛА СУММА: sherpa-glue.wasm (запустите ещё раз)"; rm -f $f; exit 1; }
f=vendor/vosk/encoder.int8.onnx
if ok $f; then echo "encoder.int8.onnx: уже есть, подходит"; else
  echo "скачиваю модель Vosk"
  t=$(mktemp -d); d=sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16
  if curl -fL --retry 3 --retry-delay 2 -o "$t/m.tar.bz2" https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$d.tar.bz2 && tar xjf "$t/m.tar.bz2" -C "$t" $d/encoder.int8.onnx; then cp "$t/$d/encoder.int8.onnx" $f; else echo "НЕ СКАЧАЛОСЬ: encoder.int8.onnx"; rm -rf "$t"; exit 1; fi
  rm -rf "$t"
fi
ok $f || { echo "НЕ СОВПАЛА СУММА: encoder.int8.onnx (запустите ещё раз)"; rm -f $f; exit 1; }
grep ' vendor/vosk/' vendor/SHA256SUMS | grep -v -e sherpa-glue.wasm -e encoder.int8.onnx | sha256sum -c - >/dev/null 2>&1 || { echo "Малые файлы vendor/vosk не совпали с суммами: они входят в архив обновления."; exit 1; }
echo "Готово: все файлы целые."
