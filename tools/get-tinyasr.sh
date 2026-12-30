#!/bin/sh
# Скачивает файлы TinyASR (Telegram, Apache-2.0) в vendor/tinyasr.  Запуск из папки сайта: sh tools/get-tinyasr.sh
# Модели большие (~35 МБ каждая), поэтому в архив обновления они не входят. Каждый файл сверяется с SHA-256 из vendor/SHA256SUMS:
# целый файл остаётся, битый или недокачанный скачивается заново (можно запускать повторно сколько угодно раз).
set -e
cd "$(dirname "$0")/.."
B=https://raw.githubusercontent.com/dkaraush/tinyasr/main
mkdir -p vendor/tinyasr
bad=0
for f in models/en-ru-uk.tzf.gz models/tg.tzf.gz models/tinylid.bin.gz models/silero_vad.onnx.gz web/tinyasr.wasm web/tinyasr-relaxed.wasm LICENSE; do
  n=$(basename "$f"); p="vendor/tinyasr/$n"
  want=$(grep " vendor/tinyasr/$n\$" vendor/SHA256SUMS | cut -d' ' -f1)
  have=""; [ -s "$p" ] && have=$(sha256sum "$p" | cut -d' ' -f1)
  if [ -n "$have" ] && [ "$have" = "$want" ]; then echo "$n: уже есть, подходит"; continue; fi
  [ -n "$have" ] && echo "$n: файл битый или недокачан, качаю заново"
  echo "скачиваю $n"
  rm -f "$p.part"
  if curl -fL --retry 3 --retry-delay 2 -o "$p.part" "$B/$f"; then mv "$p.part" "$p"; else rm -f "$p.part"; echo "НЕ СКАЧАЛОСЬ: $n"; bad=1; continue; fi
  have=$(sha256sum "$p" | cut -d' ' -f1)
  if [ "$have" != "$want" ]; then echo "НЕ СОВПАЛА СУММА: $n (проверьте интернет и запустите ещё раз)"; rm -f "$p"; bad=1; fi
done
[ "$bad" = 0 ] && echo "Готово: все файлы целые." || { echo "Есть ошибки: запустите скрипт ещё раз."; exit 1; }
