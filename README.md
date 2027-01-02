# Aspect Studio Video

Меняет формат видео без обрезки (Reels, Shorts, 4:5, YouTube и другие). Всё работает в браузере: видео никуда не загружается.
Без фреймворков и сборщиков: обычный HTML, CSS и JS. Работает в Termux (`python -m http.server`) и на GitHub Pages.

- Сохранение: WebCodecs (H.264 + AAC) → MP4 через `vendor/mp4-muxer.js`. Запасной режим: MediaRecorder в реальном времени.
- Лица: BlazeFace (`vendor/blazeface`, `vendor/tfjs`, `js/faces-worker.js`).
- Тест: `node tests/smoke.js <сайт> <a.webm> <b.webm> <face.webm> <папка-результатов>` (нужен playwright).
- Тест блока 2: `node tests/block2.js <сайт> <tone.webm> <shaky.webm> <subs.srt> <папка-результатов>` (6 с со звуком и тишиной посередине, дрожащее видео, SRT).
- Тест блока 3: `node tests/block3.js <сайт> <папка-фикстур> <папка-результатов>` (быстрое чтение кадров против перемотки, звук по частям, поворот, moov в конце, 45 минут звука). Фикстуры делаются ffmpeg: tone264.mp4, tonevp9.mp4, tone264rot.mp4 (`-display_rotation 90 -c copy`), tone264end.mp4 (без faststart), long45.mp4.
- Тест продолжения после сбоя: `node tests/resume.js <сайт> <a> <b> <c>`.
- Тест английского интерфейса: `node tests/i18n.js <сайт> <видео>` (ищет оставшийся русский текст). Для axe на английском: `AV_LOCALE=en-US node tests/a11y.js ...`. Остальные тесты запускаются с языком ru-RU.
- Новый русский текст надо добавлять и в `js/i18n-en.js` (ключ — русская строка; составные строки переводятся по частям, пробелы по краям важны).
- При каждом обновлении: поднять версию в `js/core.js` (`APP_VERSION`), в `sw.js` (`VERSION`), добавить запись в `js/changelog-data.js` и `CHANGELOG.md`.

## Безопасность

- В `index.html` задана политика CSP через `<meta>` (GitHub Pages не даёт ставить заголовки). Если добавляешь новый внешний адрес, шрифт или встроенный скрипт, её нужно расширить, иначе браузер заблокирует запрос.
- Хэши библиотек: `vendor/SHA256SUMS`; хэши компонентов: `COMPS[].sha` в `js/extras.js`. После замены библиотеки: `(find vendor -type f ! -name SHA256SUMS | sort | xargs sha256sum > vendor/SHA256SUMS)`, затем скопировать новые хэши в `extras.js` и запустить `node tests/hashes.js <сайт>`.
- На GitHub включи двухфакторную защиту и защиту ветки `main`: взлом репозитория опаснее любой дыры в коде.
- Заголовки HSTS, COOP/COEP, X-Frame-Options и Permissions-Policy на GitHub Pages недоступны (`<meta>` их не принимает); нужен хостинг с файлом `_headers`, например Cloudflare Pages.

## Проверки

`tools/ci.sh` запускает все тесты (версии, хэши, дымовой, английский, блоки 1–5, возобновление, доступность). Нужны node, playwright, ffmpeg и axe-core. Видео для тестов лежат в `tests/fixtures/`, длинный ролик на 45 минут создаётся на месте.

- `tools/ci.sh chrome` — то же, плюс `tests/chrome.js` в установленном Google Chrome (H.264, быстрое чтение H.264, AAC).
- Браузер для отдельного теста: `AV_CHANNEL=chrome` или `AV_CHROME=/путь/к/chrome`. `AV_REQUIRE_AAC=1` считает отсутствие AAC ошибкой.
- На GitHub те же проверки запускает `.github/workflows/test.yml` при каждом push.

## TinyASR (распознавание речи, язык, детектор речи)

Движок и модели TinyASR (Telegram, https://github.com/dkaraush/tinyasr) распространяются по лицензии **Apache-2.0**, текст в `vendor/tinyasr/LICENSE`; детектор речи Silero VAD, который идёт вместе с ними, под MIT. Файлы моделей большие и в архив обновления не входят: после распаковки запустите `sh tools/get-tinyasr.sh` (скачает их из репозитория TinyASR и проверит SHA-256; битые файлы скачает заново), затем закоммитьте `vendor/tinyasr`. Из сайта они ставятся на вкладке «Компоненты»: русский/английский/украинский, таджикский и «Язык и речь» (определение языка и точный поиск речи для «Вырезать паузы», около 7,6 МБ).

## Перевод подписей

Движок Bergamot (Mozilla, https://github.com/browsermt/bergamot-translator, сборка из npm-пакета `@anylang/bergamot-wasm`) и модели Firefox Translations (en→ru, ru→en, en→uk) распространяются по лицензии **MPL-2.0**. Движок лежит в `vendor/translate/bergamot.mjs` и `bergamot.wasm`, текст лицензии в `vendor/translate/LICENSE`. Модели (около 35 МБ каждая) в архив обновления не входят: после распаковки запустите `sh tools/get-translate.sh` (скачает их из npm-пакетов `@langle/mt-*`, склеит части и проверит SHA-256), затем закоммитьте `vendor/translate`. Из сайта они ставятся на вкладке «Компоненты».

## Озвучка текста

Голос Piper (https://github.com/rhasspy/piper) читает текст на устройстве. Фонемы даёт сборка piper-phonemize из npm-пакета `@diffusionstudio/piper-wasm` (MIT, внутри espeak-ng под GPL-3.0 или новее), звук считает нейросеть через onnxruntime-web 1.20.1 (MIT). Файлы лежат в `vendor/piper/`, сторонние части и условия данных голоса описаны в `vendor/piper/NOTICE.md`. Малые файлы входят в архив обновления, большие (данные espeak-ng, движок нейросети, голос) скачайте командой `sh tools/get-piper.sh` (проверяет SHA-256), затем закоммитьте `vendor/piper`. Из сайта они ставятся на вкладке «Компоненты».

## Качественное шумоподавление

DeepFilterNet3 (https://github.com/Rikorose/DeepFilterNet, сборка для браузера из npm-пакета `@lofcz/deepfilternet-web` 0.1.0, лицензия MIT или Apache-2.0, тексты в `vendor/deepfilter/`). Модель зашита в `df_bg.wasm` (34 МБ). Малый файл `index.js` входит в архив обновления, большой скачайте командой `sh tools/get-deepfilter.sh` (проверяет SHA-256), затем закоммитьте `vendor/deepfilter`. Из сайта он ставится на вкладке «Компоненты».


## 120 кадров/с и кодек

В «Кадров в секунду» есть 120. Уровень H.264 считается по числу пикселей в секунду (1080p@120 → 5.1), в описание файла он записывается верно. 120 имеет смысл для роликов, снятых на 120 и больше кадров/с; из 30 кадров в секунду сайт не сделает новых, кадры повторятся, и он об этом предупреждает.

Для MP4 можно выбрать кодек: H.264 (везде), H.265 или AV1 (файл примерно на 30 % и 40 % меньше при том же качестве). Они берутся из WebCodecs браузера, ничего скачивать не нужно; кнопки недоступных кодеков неактивны.


## Шрифты подписей и эмодзи

Шесть шрифтов для подписей (Montserrat, Oswald, Playfair Display, Russo One, Pacifico, Caveat), Noto Sans для таджикских букв и Noto Color Emoji для эмодзи. Лицензия всех шрифтов SIL OFL 1.1, тексты лицензий лежат в `vendor/fonts/`, файлы взяты из пакетов `@fontsource/*`. Шрифты подгружаются, когда нужны; компоненты «Шрифты подписей» и «Эмодзи» нужны, чтобы они работали без сети.


## MP3, готовая музыка и звуки

Формат MP3 сохраняет только звук (кодировщик lamejs, LGPL-3.0, лицензия лежит в `vendor/lamejs/`). Готовые дорожки в `vendor/music/` и звуки в `vendor/sounds/` созданы программно скриптом `tools/gen-sounds.py`, лицензия CC0.

## Музыка и говорящие

Компонент «Музыка и речь» (YAMNet через MediaPipe Tasks Audio, Apache-2.0) нужен переключателю «Не вырезать музыку». Компонент «Говорящие» (sherpa-onnx, pyannote-segmentation-3.0 под MIT, 3D-Speaker CAM++ под Apache-2.0) определяет голоса в подписях. Большие файлы: `sh tools/get-mediapipe.sh`, `sh tools/get-sherpa.sh`. Тексты лицензий и пометки об изменениях лежат рядом с файлами (`vendor/mediapipe/`, `vendor/sherpa/`).

## Русское распознавание Vosk

Компонент «Русский: Vosk» (`vendor/vosk/`, Apache-2.0) включается кнопкой «Русский (Vosk)» в подписях. Большие файлы: `sh tools/get-vosk.sh`.

## H.265 без поддержки в браузере

Компонент «Программный HEVC» (libde265, LGPL-3.0, 0,4 МБ): если браузер не показывает H.265, файл один раз переводится в H.264 на устройстве, звук AAC/Opus копируется как есть. Файлы `vendor/libde265/libde265.wasm` и `.mjs` лежат без изменений отдельно от кода приложения, их можно заменить своей сборкой. Патентные отчисления за HEVC лицензией libde265 не покрываются.

## Лицензия

Код сайта распространяется по лицензии **GNU GPL версии 3 или новее** (GPL-3.0-or-later), полный текст в файле `LICENSE`. Это выбор автора: все сторонние части ниже совместимы с GPL-3.0. Исходный код открыт: https://github.com/abubakrrustam94-crypto/aspect-video

Сторонние части и их лицензии (по данным их репозиториев; тексты лежат рядом с файлами, где они есть):

| Часть | Где | Лицензия |
|---|---|---|
| TinyASR (движок, модели распознавания и языка) | `vendor/tinyasr/` | Apache-2.0 (`vendor/tinyasr/LICENSE`) |
| Silero VAD | `vendor/tinyasr/silero_vad.onnx.gz` | MIT |
| DeepFilterNet3 (шумоподавление) | `vendor/deepfilter/` | MIT или Apache-2.0 |
| MediaPipe Tasks Audio, YAMNet (музыка и речь) | `vendor/mediapipe/` | Apache-2.0 (`vendor/mediapipe/LICENSE-Apache-2.0.txt`) |
| sherpa-onnx, CAM++ (говорящие) | `vendor/sherpa/` | Apache-2.0 |
| Vosk small (русская речь), sherpa-onnx | `vendor/vosk/` | Apache-2.0 |
| libde265 (программный декодер H.265) | `vendor/libde265/` | LGPL-3.0 (`vendor/libde265/LICENSE-LGPL-3.0`, `NOTICE`) |
| Animated Noto Emoji | `vendor/lottie/*.json` | CC BY 4.0 (авторство: Animated emoji: Google Noto) |
| lottie-web 5.13.0 | `vendor/lottie/lottie_light_canvas.min.js` | MIT |
| pyannote-segmentation-3.0 | `vendor/sherpa/seg.int8.onnx` | MIT (`vendor/sherpa/LICENSE-pyannote-MIT.txt`) |
| piper-phonemize, onnxruntime-web (озвучка) | `vendor/piper/` | MIT |
| espeak-ng (внутри piper-phonemize) | `vendor/piper/piper_phonemize.*` | GPL-3.0 или новее |
| Голос Piper en_US-lessac-medium | `vendor/piper/en_US-lessac-medium.*` | данные Blizzard 2013, условия в `vendor/piper/NOTICE.md` |
| Bergamot (движок перевода) и модели Firefox Translations | `vendor/translate/` | MPL-2.0 (`vendor/translate/LICENSE`) |
| mp4-muxer, webm-muxer | `vendor/` | MIT |
| gifenc | `vendor/gifenc.js` | MIT |
| mp4box.js | `vendor/mp4box/` | BSD (`vendor/mp4box/LICENSE`) |
| RNNoise (шумоподавление) | `vendor/rnnoise/` | Apache-2.0 (`vendor/rnnoise/LICENSE`) |
| TensorFlow.js, BlazeFace | `vendor/tfjs/`, `vendor/blazeface/` | Apache-2.0 |
| Whisper (скачивается как компонент) | `vendor/whisper/` | лицензия проекта Whisper / используемой сборки |

Если замечаешь неверную атрибуцию, открой issue или напиши мне, поправлю.
