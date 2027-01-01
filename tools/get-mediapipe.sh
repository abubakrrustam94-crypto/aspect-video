#!/bin/sh
# Скачивает движок распознавания звуков vendor/mediapipe/wasm/audio_wasm_internal.wasm (MediaPipe Tasks Audio, Apache-2.0) из npm-пакета
# @mediapipe/tasks-audio и сверяет SHA-256 из vendor/SHA256SUMS. Малые файлы и модель YAMNet лежат в архиве обновления.
# Запуск из папки сайта: sh tools/get-mediapipe.sh   (нужны curl, tar, sha256sum).
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/mediapipe/wasm
f=vendor/mediapipe/wasm/audio_wasm_internal.wasm
want=$(grep " $f\$" vendor/SHA256SUMS | cut -d' ' -f1)
have=""; [ -s "$f" ] && have=$(sha256sum "$f" | cut -d' ' -f1)
if [ -n "$have" ] && [ "$have" = "$want" ]; then echo "audio_wasm_internal.wasm: уже есть, подходит"; else
  echo "скачиваю @mediapipe/tasks-audio"
  t=$(mktemp -d)
  if curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" https://registry.npmjs.org/@mediapipe/tasks-audio/-/tasks-audio-1.5.0.tgz && tar xzf "$t/p.tgz" -C "$t" package/wasm/audio_wasm_internal.wasm; then cp "$t/package/wasm/audio_wasm_internal.wasm" "$f"; else echo "НЕ СКАЧАЛОСЬ: audio_wasm_internal.wasm"; rm -rf "$t"; exit 1; fi
  rm -rf "$t"
fi
if [ "$(sha256sum "$f" | cut -d' ' -f1)" != "$want" ]; then echo "НЕ СОВПАЛА СУММА: audio_wasm_internal.wasm (запустите ещё раз)"; rm -f "$f"; exit 1; fi
grep ' vendor/mediapipe/' vendor/SHA256SUMS | grep -v audio_wasm_internal.wasm | sha256sum -c - >/dev/null 2>&1 || { echo "Малые файлы vendor/mediapipe не совпали с суммами: они входят в архив обновления."; exit 1; }
echo "Готово: все файлы целые."
