#!/bin/sh
# Скачивает модели перевода субтитров (Mozilla Firefox Translations, лицензия MPL-2.0) в vendor/translate.
# Берёт их из npm-пакетов @langle/mt-* (registry.npmjs.org), склеивает части и сверяет SHA-256 из vendor/SHA256SUMS.
# Запуск из папки сайта: sh tools/get-translate.sh   (нужны curl, tar, sha256sum). Целые файлы не трогает, битые качает заново.
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/translate
R=https://registry.npmjs.org/@langle
bad=0
fetch_pair() {   # код пары (enru), пакет (mt-en-ru), версия
  code=$1; pkg=$2; ver=$3; allok=1
  for n in model.bin lex.bin vocab.spm; do
    p="vendor/translate/$code.$n"
    want=$(grep " vendor/translate/$code.$n\$" vendor/SHA256SUMS | cut -d' ' -f1)
    have=""; [ -s "$p" ] && have=$(sha256sum "$p" | cut -d' ' -f1)
    [ -n "$have" ] && [ "$have" = "$want" ] || allok=0
  done
  if [ "$allok" = 1 ]; then echo "$code: уже есть, подходит"; return 0; fi
  echo "скачиваю $pkg"
  t=$(mktemp -d)
  if ! curl -fL --retry 3 --retry-delay 2 -o "$t/p.tgz" "$R/$pkg/-/$pkg-$ver.tgz"; then echo "НЕ СКАЧАЛОСЬ: $pkg"; rm -rf "$t"; bad=1; return 0; fi
  tar xzf "$t/p.tgz" -C "$t"
  cat $(ls "$t"/package/model.*.bin.* | sort -t. -k5 -n) > "vendor/translate/$code.model.bin"
  cp "$t"/package/lex.*.bin "vendor/translate/$code.lex.bin"
  cp "$t"/package/vocab.*.spm "vendor/translate/$code.vocab.spm"
  rm -rf "$t"
  if ! grep " vendor/translate/$code\." vendor/SHA256SUMS | sha256sum -c - >/dev/null 2>&1; then
    echo "НЕ СОВПАЛА СУММА: $code (запустите ещё раз)"; rm -f vendor/translate/$code.model.bin vendor/translate/$code.lex.bin vendor/translate/$code.vocab.spm; bad=1
  fi
}
fetch_pair enru mt-en-ru 2026.1125.0
fetch_pair ruen mt-ru-en 2026.1207.0
fetch_pair enuk mt-en-uk 2026.1206.0
if grep ' vendor/translate/bergamot' vendor/SHA256SUMS | sha256sum -c - >/dev/null 2>&1; then :; else echo "Файлы движка bergamot.mjs / bergamot.wasm не совпали с суммами: они входят в архив обновления."; bad=1; fi
[ "$bad" = 0 ] && echo "Готово: все файлы целые." || { echo "Есть ошибки: запустите скрипт ещё раз."; exit 1; }
