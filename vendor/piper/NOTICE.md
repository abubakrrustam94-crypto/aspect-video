# Озвучка (Piper) — сторонние части

- `piper_phonemize.js`, `.wasm`, `.data`: сборка piper-phonemize для WebAssembly из npm-пакета `@diffusionstudio/piper-wasm` 1.0.0 (MIT). Внутри espeak-ng (GPL-3.0 или новее) и его данные: https://github.com/espeak-ng/espeak-ng
- `ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `.wasm`: onnxruntime-web 1.20.1 (Microsoft, MIT): https://github.com/microsoft/onnxruntime
- `en_US-lessac-medium.onnx` и `.json`: голос Piper (https://github.com/rhasspy/piper). Карточка голоса: `MODEL_CARD_lessac`. Данные голоса: Blizzard 2013, Lessac Technologies, условия: https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html. Перед публикацией сайта прочитайте их.
