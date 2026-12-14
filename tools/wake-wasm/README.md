# Wake word in the page

The voice box's wake-word path, compiled to WebAssembly for the web page: its micro-frontend and TensorFlow Lite Micro, as in clavarium-gambeli `main/mww.cc`. It takes raw 16 kHz int16 PCM and gives model outputs (0-255). The rule (the mean of 5 over 0.90) is in `web/wake-core.js`.

- `mww_wasm.cc`: the C++ side.
- `build.sh`: writes `web/wake/mww.js` and `web/wake/mww.wasm` (emsdk 4.0.10; the variables are at its top).
- `web/wake/wake.tflite`: the "Mésange" model, copied from the gambeli repo (`main/wake.tflite`). Copy it again when it changes there.
- `test/fixtures/wake/`: two synthetic clips (Piper TTS, raw 16 kHz int16): one says the word, one does not.
