#!/bin/sh
# Скачивает файлы TinyASR (Telegram, GPL-3.0-or-later) в vendor/tinyasr.  Запуск из папки сайта: sh tools/get-tinyasr.sh
# Модели большие (~35 МБ каждая), поэтому в архив обновления они не входят. После скачивания проверяются SHA-256 из vendor/SHA256SUMS.
set -e
cd "$(dirname "$0")/.."
B=https://raw.githubusercontent.com/dkaraush/tinyasr/main
mkdir -p vendor/tinyasr
for f in models/en-ru-uk.tzf.gz models/tg.tzf.gz models/silero_vad.onnx.gz web/tinyasr.wasm web/tinyasr-relaxed.wasm LICENSE; do
  n=$(basename "$f")
  [ -s "vendor/tinyasr/$n" ] || { echo "скачиваю $n"; curl -fL -o "vendor/tinyasr/$n" "$B/$f"; }
done
grep ' vendor/tinyasr/' vendor/SHA256SUMS | sha256sum -c -
