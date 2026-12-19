/* "MÉSANGE" STARTS DICTATION, the pure half: the voice box's own rule (clavarium-gambeli main/mww.cc), and when
   the page listens for the word. The detector itself (the box's front end and model, in WebAssembly) is in
   web/wake/, built by tools/wake-wasm; voice.js gives it the microphone. Nothing is sent anywhere: the word is
   heard in the page, and only the dictation it starts sends what follows. */
/* The word that starts a dictation (the box's model, wake.tflite), and what ENDS one it started: an end word read
   on the transcript (Parley's endOf: the comparison, in any language), or this long a quiet. The end words are a
   setting of the device (Settings > This device > Voice); with none, its page's language says them. */
export const WAKE_NAME = 'Mésange';
/* THE WORD IS CHOSEN FROM A LIST (19-12, #540, the owner): « Mésange » (the box's own model) by default, or a word
   much better known -- the microWakeWord models of ESPHome (github.com/esphome/micro-wake-word-models, models/v2,
   Apache-2.0: web/wake/LICENSE-models), trained on far more voices. Same detector, same rule; each its own cutoff
   (its manifest's, never under Mésange's 0.94 -- raised so for a TV, 16-12). A setting of this device; the voice box
   keeps its own. Measured on synthetic voices (19-12): the English ones say them best; with a French accent, Okay Nabu
   and Alexa are heard, Hey Jarvis and Hey Mycroft hardly. */
export const WAKE_WORDS = Object.freeze([
    { id: 'mesange', name: 'Mésange', model: 'wake.tflite', cutoff: 0.94 },
    { id: 'okay_nabu', name: 'Okay Nabu', model: 'okay_nabu.tflite', cutoff: 0.97 },
    { id: 'alexa', name: 'Alexa', model: 'alexa.tflite', cutoff: 0.94 },   /* its manifest says 0.9: raised to Mésange's 0.94 (a Mésange heard as « Alexa » at 0.925, 19-12) */
    { id: 'hey_jarvis', name: 'Hey Jarvis', model: 'hey_jarvis.tflite', cutoff: 0.97 },
    { id: 'hey_mycroft', name: 'Hey Mycroft', model: 'hey_mycroft.tflite', cutoff: 0.95 },
].map(Object.freeze));
export const WAKE_DEFAULT = 'mesange';
/* The setting -> its word: never set, or a word no longer offered, is the default. */
export const wakeWordOf = (id) => WAKE_WORDS.find((w) => w.id === id) ?? WAKE_WORDS.find((w) => w.id === WAKE_DEFAULT);
/* Its cutoff on the model's scale (0-255), as the box's rule takes it. */
export const cutoffOf = (word) => Math.trunc(wakeWordOf(word?.id ?? word).cutoff * 255);
export const END_SILENCE_MS = 4000;
export const END_WORDS = { fr: 'envoie', en: 'send' };
/* The setting -> the end words: null (never set) is the default given, '' none, else a list by commas. */
export function endWordsOf(setting, fallback = END_WORDS.en) {
    const text = setting === null || setting === undefined ? String(fallback ?? '') : String(setting);
    return text.split(/[,，、;]/u).map((w) => w.trim().replace(/\s+/gu, ' ')).filter(Boolean);
}
/* What ends it, as said: each end word, and the same after the wake word ("Mésange, envoie"). */
export function endPhrases(words, name = WAKE_NAME) {
    return [...words.map((w) => `${name} ${w}`), ...words];
}

/* ONE PROCESS WITH THE VOICE BOX (16-12, after a TV woke the page twice and its text was sent): the same cutoff, the
   word's clip heard again by the server with the box's rule (server/wakecheck.mjs), the box's "I listen" note, the
   box's limits for the sentence. */
export const WINDOW = 5;                          /* the mean of the last 5 model outputs... */
export const CUTOFF = Math.trunc(0.94 * 255);    /* ...over 0.94 (239 of 255), as the box since 0.1.44: a radio or a TV reached 0.91-0.93 */
/* The last 1.6 s before the word is heard, as the box keeps them (main.c CLIP_SAMPLES): sent to be heard again. */
export const CLIP_MS = 1600;
export const CLIP_SAMPLES = (16_000 * CLIP_MS) / 1000;
/* Once woken: nobody speaking in 8 s, it stops (main.c ep_begin(8)); a sentence never longer than 2 min (endpoint.c). */
export const START_MS = 8000;
export const LONGEST_MS = 120_000;
/* The box's "I listen" (sounds.c SND_DING): a rising note, 880 -> 1320 Hz in 180 ms, a short attack, a fading tail. */
export function dingSamples(rate = 16_000) {
    const n = Math.round((rate * 180) / 1000); const out = new Float32Array(n); let phase = 0;
    for (let i = 0; i < n; i++) {
        const x = i / n; phase += (2 * Math.PI * (880 + 440 * x)) / rate;
        out[i] = 0.22 * (i < 160 ? i / 160 : 1) * Math.exp(-3.5 * x) * Math.sin(phase);
    }
    return out;
}

/* The last CLIP_SAMPLES heard, oldest first: what the word was said in. */
export class Clip {
    constructor(size = CLIP_SAMPLES) { this.ring = new Int16Array(size); this.at = 0; this.full = false; }
    clear() { this.at = 0; this.full = false; }
    keep(pcm) {
        const r = this.ring;
        for (let i = 0; i < pcm.length; i++) { r[this.at++] = pcm[i]; if (this.at === r.length) { this.at = 0; this.full = true; } }
    }
    take() {
        const r = this.ring;
        if (!this.full) return r.slice(0, this.at);
        const out = new Int16Array(r.length); out.set(r.subarray(this.at)); out.set(r.subarray(0, this.at), r.length - this.at);
        return out;
    }
}
export const START_MUTE = WINDOW * 10;           /* nothing heard in its first second (30 ms a call) */
export const RESET_MUTE = WINDOW * 4;            /* after a fresh start */
export const AGAIN_MUTE = WINDOW * 3;            /* not twice for one word */

/* The box's infer(): fed each model output (0-255), true when the word is heard. */
export class Decision {
    constructor({ mute = START_MUTE, cutoff = CUTOFF } = {}) { this.recent = new Array(WINDOW).fill(0); this.last = 0; this.ignore = -mute; this.cutoff = cutoff; }
    reset(mute = RESET_MUTE) { this.recent.fill(0); this.last = 0; this.ignore = -mute; }
    hear(output) {
        this.last = (this.last + 1) % WINDOW;
        this.recent[this.last] = Number.isFinite(output) ? Math.min(255, Math.max(0, output)) : 0;
        if (this.ignore < 0) { this.ignore++; return false; }
        const sum = this.recent.reduce((a, b) => a + b, 0);
        if (sum <= this.cutoff * WINDOW) return false;
        this.recent.fill(0);
        this.ignore = -AGAIN_MUTE;
        return true;
    }
}

/* When the page listens: the option on, the page in sight, no dictation running, none just asked for -- and the page
   not reading aloud (16-12: it would hear its own voice; the box has a second detector for that, the page has not). */
export function wakeState({ on = false, visible = false, dictating = false, woken = false, speaking = false } = {}) {
    if (!on) return 'off';
    return visible && !dictating && !woken && !speaking ? 'listen' : 'pause';
}

/* Samples in [-1, 1] -> 16-bit, what the box's front end takes. */
export function toPcm16(samples) {
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) { const v = Math.max(-1, Math.min(1, samples[i] || 0)); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    return out;
}

/* THE DETECTOR OVER WASM: `module` is what mww.js makes (createMww), `model` the bytes of wake.tflite.
   feed(int16) -> the model outputs (0-255) of that stretch. */
export function detector(module, model) {
    const M = module;
    const at = M._malloc(model.length); M.HEAPU8.set(model, at);
    const stride = M._mww_init(at, model.length);
    if (!(stride > 0)) throw new Error(`The wake word model did not start (${stride}).`);
    let room = 0; let buf = 0;
    return {
        stride,
        reset() { M._mww_reset(); },
        feed(pcm) {
            if (pcm.length > room) { if (buf) M._free(buf); room = pcm.length; buf = M._malloc(room * 2); }
            M.HEAP16.set(pcm, buf >> 1);
            const n = M._mww_feed(buf, pcm.length);
            if (n < 0) throw new Error(`The wake word detector failed (${n}).`);
            const p = M._mww_probs();
            return Array.from(M.HEAPU8.subarray(p, p + n));
        },
    };
}

/* THE PAGE'S LISTENER, its parts given: `load()` -> a detector (wasm and model fetched only then), `open(onSamples)`
   -> a function that closes the microphone, `onWake(clip)` -> true when a dictation was started (`clip`: the last
   1.6 s, Int16Array, the word in it), `onFail(kind, error)`
   ('mic' or 'load'): the option is to be turned off. `set({ on, visible, dictating, word })` as they change; `load(word)`
   gets the word chosen (WAKE_WORDS): another word chosen, its model is loaded in place of the one before. */
export class WakeListener {
    constructor({ load, open, onWake = () => false, onFail = () => {} }) {
        this.load = load; this.open = open; this.onWake = onWake; this.onFail = onFail;
        this.on = false; this.visible = false; this.dictating = false; this.woken = false; this.speaking = false;
        this.word = wakeWordOf(WAKE_DEFAULT);
        this.engine = null; this.close = null; this.decision = new Decision();
        this.running = null; this.again = false; this.clip = new Clip();
    }
    get state() { return wakeState(this); }
    get listening() { return this.close !== null; }
    set(change = {}) {
        for (const k of ['on', 'visible', 'dictating', 'speaking']) if (k in change) this[k] = Boolean(change[k]);
        if ('word' in change) {
            const word = wakeWordOf(change.word?.id ?? change.word);
            if (word.id !== this.word.id) { this.word = word; this.stop(); this.engine = null; }
        }
        if (this.dictating) this.woken = false;
        return this.apply();
    }
    /* One at a time: a change made while the microphone opens is applied once it is open. */
    apply() {
        if (this.running) { this.again = true; return this.running; }
        this.running = (async () => {
            do { this.again = false; await this.step(); } while (this.again);
        })().finally(() => { this.running = null; });
        return this.running;
    }
    async step() {
        if (this.state !== 'listen') { this.stop(); return; }
        if (this.close) return;
        const word = this.word;
        try { if (!this.engine) { const engine = await this.load(word); if (word === this.word) this.engine = engine; } }
        catch (error) { this.on = false; this.onFail('load', error); return; }
        if (this.state !== 'listen' || !this.engine) return;
        let close;
        try { close = await this.open((samples) => this.hear(samples)); }
        catch (error) { this.on = false; this.onFail('mic', error); return; }
        if (this.state !== 'listen' || !this.engine) { try { close(); } catch { /* closed */ } return; }
        this.engine.reset(); this.decision = new Decision({ cutoff: cutoffOf(this.word) }); this.clip.clear();
        this.close = close;
    }
    stop() { const c = this.close; this.close = null; if (c) { try { c(); } catch { /* closed already */ } } }
    /* A block of samples from the microphone, in [-1, 1]. */
    hear(samples) {
        if (!this.close || !this.engine) return false;
        let outputs;
        const pcm = toPcm16(samples);
        this.clip.keep(pcm);
        try { outputs = this.engine.feed(pcm); }
        catch (error) { this.stop(); this.on = false; this.onFail('load', error); return false; }
        for (const o of outputs) {
            if (!this.decision.hear(o)) continue;
            this.woken = true; this.stop();
            let started = false;
            try { started = this.onWake(this.clip.take()) === true; } catch { started = false; }
            if (this.dictating) started = true;
            if (!started) { this.woken = false; void this.apply(); }
            return true;
        }
        return false;
    }
}
