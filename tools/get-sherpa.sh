#!/bin/sh
# Скачивает два больших файла компонента «Говорящие»: движок vendor/sherpa/sherpa-glue.wasm (sherpa-onnx, Apache-2.0, из npm-пакета sherpa-onnx)
# и модель голоса vendor/sherpa/campplus.onnx (3D-Speaker CAM++, Apache-2.0, из релизов sherpa-onnx на GitHub). Сверяет SHA-256 из vendor/SHA256SUMS.
# Запуск из папки сайта: sh tools/get-sherpa.sh   (нужны curl, tar, sha256sum).
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/sherpa
ok() { want=$(grep " $1\$" vendor/SHA256SUMS | cut -d' ' -f1); [ -s "$1" ] && [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$want" ]; }
f=vendor/sherpa/sherpa-glue.wasm
if ok $f; then echo "sherpa-glue.wasm: уже есть, подходит"; else
  echo "скачиваю sherpa-onnx"
  t=$(mktemp -d)
  if curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" https://registry.npmjs.org/sherpa-onnx/-/sherpa-onnx-2.0.4.tgz && tar xzf "$t/p.tgz" -C "$t" package/sherpa-onnx-wasm-nodejs.wasm; then cp "$t/package/sherpa-onnx-wasm-nodejs.wasm" $f; else echo "НЕ СКАЧАЛОСЬ: sherpa-glue.wasm"; rm -rf "$t"; exit 1; fi
  rm -rf "$t"
fi
ok $f || { echo "НЕ СОВПАЛА СУММА: sherpa-glue.wasm (запустите ещё раз)"; rm -f $f; exit 1; }
f=vendor/sherpa/campplus.onnx
if ok $f; then echo "campplus.onnx: уже есть, подходит"; else
  echo "скачиваю модель голоса CAM++"
  curl -fL --retry 3 --retry-delay 2 -o "$f.part" https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx || { echo "НЕ СКАЧАЛОСЬ: campplus.onnx"; rm -f "$f.part"; exit 1; }
  mv "$f.part" $f
fi
ok $f || { echo "НЕ СОВПАЛА СУММА: campplus.onnx (запустите ещё раз)"; rm -f $f; exit 1; }
grep ' vendor/sherpa/' vendor/SHA256SUMS | grep -v -e sherpa-glue.wasm -e campplus.onnx | sha256sum -c - >/dev/null 2>&1 || { echo "Малые файлы vendor/sherpa не совпали с суммами: они входят в архив обновления."; exit 1; }
echo "Готово: все файлы целые."
