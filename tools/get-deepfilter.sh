#!/bin/sh
# Скачивает большой файл качественного шумоподавления vendor/deepfilter/df_bg.wasm (DeepFilterNet3, MIT или Apache-2.0) из npm-пакета
# @lofcz/deepfilternet-web и сверяет SHA-256 из vendor/SHA256SUMS. Малый файл index.js лежит в архиве обновления.
# Запуск из папки сайта: sh tools/get-deepfilter.sh   (нужны curl, tar, sha256sum). Целый файл не трогает, битый качает заново.
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/deepfilter
f=vendor/deepfilter/df_bg.wasm
want=$(grep " $f\$" vendor/SHA256SUMS | cut -d' ' -f1)
have=""; [ -s "$f" ] && have=$(sha256sum "$f" | cut -d' ' -f1)
if [ -n "$have" ] && [ "$have" = "$want" ]; then echo "df_bg.wasm: уже есть, подходит"; else
  echo "скачиваю deepfilternet-web"
  t=$(mktemp -d)
  if curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" https://registry.npmjs.org/@lofcz/deepfilternet-web/-/deepfilternet-web-0.1.0.tgz && tar xzf "$t/p.tgz" -C "$t" package/dist/df_bg.wasm; then cp "$t/package/dist/df_bg.wasm" "$f"; else echo "НЕ СКАЧАЛОСЬ: df_bg.wasm"; rm -rf "$t"; exit 1; fi
  rm -rf "$t"
fi
if [ "$(sha256sum "$f" | cut -d' ' -f1)" != "$want" ]; then echo "НЕ СОВПАЛА СУММА: df_bg.wasm (запустите ещё раз)"; rm -f "$f"; exit 1; fi
grep ' vendor/deepfilter/' vendor/SHA256SUMS | grep -v df_bg | sha256sum -c - >/dev/null 2>&1 || { echo "Малые файлы vendor/deepfilter не совпали с суммами: они входят в архив обновления."; exit 1; }
echo "Готово: все файлы целые."
