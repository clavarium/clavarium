/* "MÉSANGE" STARTS DICTATION (web/wake-core.js): the box's own rule (the mean of the last 5 outputs over 0.94),
   when the page listens (option, sight, dictation), that the option off loads nothing, and the detector itself --
   the box's front end and model in WebAssembly (web/wake/) -- on two clips, one saying the word. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Decision, wakeState, toPcm16, detector, WakeListener, CUTOFF, WINDOW, START_MUTE, AGAIN_MUTE, WAKE_NAME, END_WORDS, END_SILENCE_MS, endWordsOf, endPhrases, Clip, CLIP_SAMPLES, CLIP_MS, START_MS, LONGEST_MS, dingSamples } from '../web/wake-core.js';

const file = (path) => new URL(path, import.meta.url);

test('the rule is the box\'s: the mean of the last 5 over 0.94 (239 of 255, firmware 0.1.44 on), once per word', () => {
    assert.equal(CUTOFF, 239); assert.equal(WINDOW, 5);
    const d = new Decision({ mute: 0 });
    for (let i = 0; i < 5; i++) assert.equal(d.hear(239), false, 'exactly at the bar is not over it');
    /* What woke the page at 0.90 -- a TV at 0.91-0.93 -- no longer does. */
    const tv = new Decision({ mute: 0 });
    assert.equal([235, 235, 235, 235, 235, 235].some((v) => tv.hear(v)), false, 'a mean of 0.92: under the box\'s cutoff');
    const e = new Decision({ mute: 0 });
    assert.deepEqual([255, 255, 255, 255].map((v) => e.hear(v)), [false, false, false, false], 'the mean of 5, not one high output');
    assert.equal(e.hear(200), true, '255 * 4 + 200 > 229 * 5');
    /* Heard: not again for the same word. */
    for (let i = 0; i < AGAIN_MUTE; i++) assert.equal(e.hear(255), false);
    let again = false; for (let i = 0; i < 5; i++) again = e.hear(255) || again;
    assert.equal(again, true, 'a word after that is heard');
    const f = new Decision({ mute: 0 });
    assert.deepEqual([255, 255, 0, 255, 255, 255, 255, 255].map((v) => f.hear(v)), [false, false, false, false, false, false, false, true], 'one low output among the 5 holds it under');
});

test('nothing is heard in the first second, nor right after a reset', () => {
    const d = new Decision();
    let heard = false; for (let i = 0; i < START_MUTE; i++) heard = d.hear(255) || heard;
    assert.equal(heard, false);
    assert.equal(d.hear(255), true);
    d.reset(); assert.equal(d.hear(255), false);
});

test('the page listens only with the option on, in sight, and no dictation running or just asked for', () => {
    assert.equal(wakeState({}), 'off');
    assert.equal(wakeState({ on: false, visible: true }), 'off');
    assert.equal(wakeState({ on: true, visible: true }), 'listen');
    assert.equal(wakeState({ on: true, visible: false }), 'pause');
    assert.equal(wakeState({ on: true, visible: true, dictating: true }), 'pause');
    assert.equal(wakeState({ on: true, visible: true, woken: true }), 'pause');
});

test('samples become 16-bit as the box\'s front end takes them', () => {
    assert.deepEqual([...toPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]))], [0, 32767, -32768, 32767, -32768, 16383]);
});

/* A listener with fake parts: what was loaded, what microphone is open, and a word heard on demand. */
function fake({ refuse = false, broken = false, started = true } = {}) {
    const seen = { loads: 0, opens: 0, closes: 0, wakes: 0, fails: [], feed: null, out: 0 };
    const listener = new WakeListener({
        load: async () => { seen.loads++; if (broken) throw new Error('no wasm'); return { reset() {}, feed: (pcm) => new Array(Math.max(1, Math.floor(pcm.length / 480))).fill(seen.out) }; },
        open: async (onSamples) => { seen.opens++; if (refuse) throw new Error('NotAllowedError'); seen.feed = onSamples; return () => { seen.closes++; seen.feed = null; }; },
        onWake: () => { seen.wakes++; if (started) listener.set({ dictating: true }); return started; },
        onFail: (kind) => seen.fails.push(kind),
    });
    /* One second and a half of the word, in blocks of 512: past the first second's mute. */
    seen.say = () => { seen.out = 255; for (let i = 0; i < 60 && seen.feed; i++) seen.feed(new Float32Array(512)); seen.out = 0; };
    return { listener, seen };
}

test('the option off loads nothing and opens no microphone, in sight or not', async () => {
    const { listener, seen } = fake();
    await listener.set({ visible: true });
    await listener.set({ dictating: true }); await listener.set({ dictating: false });
    await listener.set({ visible: false }); await listener.set({ visible: true });
    assert.deepEqual([seen.loads, seen.opens], [0, 0]);
    assert.equal(listener.listening, false);
});

test('on and in sight it listens; hidden it stops, back in sight it listens again (loaded once)', async () => {
    const { listener, seen } = fake();
    await listener.set({ on: true, visible: false });
    assert.deepEqual([seen.loads, seen.opens], [0, 0], 'out of sight: nothing yet');
    await listener.set({ visible: true });
    assert.equal(listener.listening, true); assert.deepEqual([seen.loads, seen.opens], [1, 1]);
    await listener.set({ visible: false });
    assert.equal(listener.listening, false); assert.equal(seen.closes, 1);
    await listener.set({ visible: true });
    assert.equal(listener.listening, true); assert.deepEqual([seen.loads, seen.opens], [1, 2]);
    await listener.set({ on: false });
    assert.equal(listener.listening, false); assert.equal(seen.closes, 2);
});

test('the word starts a dictation, the microphone pauses meanwhile, and listening resumes after it', async () => {
    const { listener, seen } = fake();
    await listener.set({ on: true, visible: true });
    seen.say();
    assert.equal(seen.wakes, 1, 'heard once');
    assert.equal(listener.listening, false, 'paused while it dictates');
    await listener.running;
    assert.equal(listener.listening, false);
    await listener.set({ dictating: false });
    assert.equal(listener.listening, true, 'back to listening');
    assert.equal(seen.opens, 2);
});

test('a dictation started by hand pauses it too', async () => {
    const { listener } = fake();
    await listener.set({ on: true, visible: true });
    await listener.set({ dictating: true });
    assert.equal(listener.listening, false);
    await listener.set({ dictating: false });
    assert.equal(listener.listening, true);
});

test('heard where no dictation can start: it listens again at once', async () => {
    const { listener, seen } = fake({ started: false });
    await listener.set({ on: true, visible: true });
    seen.say();
    await listener.running;
    assert.equal(seen.wakes, 1); assert.equal(listener.listening, true);
});

test('a refused microphone, or a detector that does not load, turns the option off', async () => {
    const mic = fake({ refuse: true });
    await mic.listener.set({ on: true, visible: true });
    assert.deepEqual(mic.seen.fails, ['mic']); assert.equal(mic.listener.on, false); assert.equal(mic.listener.state, 'off');
    const wasm = fake({ broken: true });
    await wasm.listener.set({ on: true, visible: true });
    assert.deepEqual(wasm.seen.fails, ['load']); assert.equal(wasm.seen.opens, 0, 'no microphone for a detector that is not there');
});

/* The real detector, in Node: the wasm given as bytes (mww.js is built for the web, it fetches it there). */
async function realDetector() {
    const { default: createMww } = await import('../web/wake/mww.js');
    const module = await createMww({ wasmBinary: readFileSync(file('../web/wake/mww.wasm')) });
    return detector(module, new Uint8Array(readFileSync(file('../web/wake/wake.tflite'))));
}
const clip = (name) => new Int16Array(Uint8Array.from(readFileSync(file(`fixtures/wake/${name}`))).buffer);
function heard(engine, pcm) {
    engine.reset(); const d = new Decision({ mute: 0 }); let hit = false; let best = 0; const recent = [];
    for (let at = 0; at + 320 <= pcm.length; at += 320) for (const o of engine.feed(pcm.subarray(at, at + 320))) {
        recent.push(o); if (recent.length > WINDOW) recent.shift();
        best = Math.max(best, recent.reduce((a, b) => a + b, 0) / WINDOW / 255);
        hit = d.hear(o) || hit;
    }
    return { hit, best };
}

test('the box\'s detector in WebAssembly hears "Mésange", and not a phrase without it', async () => {
    const engine = await realDetector();
    assert.equal(engine.stride, 3);
    const word = heard(engine, clip('mesange.raw'));
    assert.equal(word.hit, true, `best mean ${word.best}`);
    const phrase = heard(engine, clip('phrase.raw'));
    assert.equal(phrase.hit, false, `best mean ${phrase.best}`);
    assert.ok(phrase.best < 0.5, `best mean ${phrase.best}`);
});

test('through the page\'s listener: a second of quiet, then the word, from float blocks of 512', async () => {
    const engine = await realDetector();
    let feed = null; let wakes = 0;
    const listener = new WakeListener({ load: async () => engine, open: async (f) => { feed = f; return () => { feed = null; }; }, onWake: () => { wakes++; return false; } });
    await listener.set({ on: true, visible: true });
    const word = clip('mesange.raw');
    const all = new Float32Array(24_000 + word.length + 8_000);
    for (let i = 0; i < word.length; i++) all[24_000 + i] = word[i] / 32768;
    for (let at = 0; at + 512 <= all.length && feed; at += 512) feed(all.subarray(at, at + 512));
    assert.equal(wakes, 1);
});

test('the page asks for the detector only once it is turned on: never in a static import, never in the page', () => {
    const voice = readFileSync(file('../web/voice.js'), 'utf8');
    assert.doesNotMatch(voice, /^import .*wake\/mww/m);
    assert.match(voice, /await import\('\.\/wake\/mww\.js'\)/);
    for (const page of ['index.html']) assert.doesNotMatch(readFileSync(file(`../web/${page}`), 'utf8'), /mww|wake\.tflite/, page);
    assert.match(readFileSync(file('../web/index.html'), 'utf8'), /<button type="button" id="wake-on" data-switch><\/button>/, 'the kit\'s switch, off at first');
});

test('the server serves the detector, its model, and lets the page compile WebAssembly (and nothing else new)', async () => {
    const { FILES, MAINTENANCE_HEADERS } = await import('../server/main.mjs');
    assert.deepEqual(FILES['/wake/mww.wasm'], ['web/wake/mww.wasm', 'application/wasm']);
    for (const p of ['/wake-core.js', '/wake/mww.js', '/wake/wake.tflite']) assert.ok(FILES[p], p);
    assert.doesNotMatch(MAINTENANCE_HEADERS['content-security-policy'], /wasm-unsafe-eval/, 'the maintenance page keeps its one script');
    assert.doesNotMatch(MAINTENANCE_HEADERS['content-security-policy'], /'unsafe-eval'/);
});

test('what ends a dictation the word started: the setting read as a list, the default by language, none when empty', () => {
    assert.equal(WAKE_NAME, 'Mésange'); assert.equal(END_SILENCE_MS, 4000);
    assert.deepEqual(END_WORDS, { fr: 'envoie', en: 'send' });
    assert.deepEqual(endWordsOf(null, 'envoie'), ['envoie'], 'never set: the page language\'s');
    assert.deepEqual(endWordsOf(null), ['send']);
    assert.deepEqual(endWordsOf(''), [], 'emptied: no end word, the quiet alone sends');
    assert.deepEqual(endWordsOf(' envoie, send ,  go   on ,'), ['envoie', 'send', 'go on']);
    assert.deepEqual(endWordsOf('送信、envía'), ['送信', 'envía']);
    assert.deepEqual(endPhrases(['envoie', 'send']), ['Mésange envoie', 'Mésange send', 'envoie', 'send'], '"Mésange, envoie" too');
});

/* 16-12, ONE PROCESS WITH THE BOX: the word's clip, the box's limits, the box's note. */
test('the clip: the last 1.6 s heard, oldest first, as the box keeps them', () => {
    assert.equal(CLIP_MS, 1600); assert.equal(CLIP_SAMPLES, 25_600);
    const c = new Clip(5);
    c.keep(Int16Array.from([1, 2, 3]));
    assert.deepEqual([...c.take()], [1, 2, 3], 'not full yet: what there is');
    c.keep(Int16Array.from([4, 5, 6, 7]));
    assert.deepEqual([...c.take()], [3, 4, 5, 6, 7], 'full: the last five, in order');
    c.clear(); assert.deepEqual([...c.take()], []);
});

test('the listener gives the word\'s clip to onWake: the last 1.6 s, ending where it was heard', async () => {
    let feed = null; const clips = [];
    let out = 0;
    const listener = new WakeListener({
        load: async () => ({ reset() {}, feed: (pcm) => new Array(Math.max(1, Math.floor(pcm.length / 480))).fill(out) }),
        open: async (f) => { feed = f; return () => { feed = null; }; },
        onWake: (clip) => { clips.push(clip); return false; },
    });
    await listener.set({ on: true, visible: true });
    /* Two seconds of a quiet tone that grows, then the word: the clip is the last 25 600 samples of it. */
    let n = 0;
    for (let i = 0; i < 70 && feed; i++) { const block = new Float32Array(512); for (let j = 0; j < 512; j++) block[j] = ((n++ % 1000) + 1.5) / 32767; feed(block); }
    out = 255;
    for (let i = 0; i < 10 && clips.length === 0 && feed; i++) { const block = new Float32Array(512); for (let j = 0; j < 512; j++) block[j] = ((n++ % 1000) + 1.5) / 32767; feed(block); }
    assert.equal(clips.length, 1);
    const clip = clips[0];
    assert.ok(clip instanceof Int16Array); assert.equal(clip.length, CLIP_SAMPLES);
    assert.equal(clip.at(-1), ((n - 1) % 1000) + 1, 'it ends with the block the word was heard in');
    assert.equal(clip[0], ((n - CLIP_SAMPLES) % 1000) + 1, 'and starts 1.6 s before');
});

test('once woken, the box\'s limits: 8 s for a first word, 2 min at most; its "I listen" note', () => {
    assert.equal(START_MS, 8000); assert.equal(LONGEST_MS, 120_000);
    const ding = dingSamples(16_000);
    assert.equal(ding.length, 2880, '180 ms');
    const peak = Math.max(...ding.map(Math.abs));
    assert.ok(peak > 0.1 && peak <= 0.22, `soft, as the box's (${peak})`);
    assert.ok(Math.abs(ding.at(-1)) < 0.02, 'it fades out');
});

test('the page asks the server to hear the word again, and starts nothing it cannot check', () => {
    const voice = readFileSync(file('../web/voice.js'), 'utf8');
    assert.match(voice, /\/voice\/wake/);
    assert.match(voice, /send: false/, 'no answer is no yes');
    const app = readFileSync(file('../web/app.js'), 'utf8');
    assert.match(app, /startMs: W\.START_MS, maxMs: W\.LONGEST_MS, check: verdict/);
    assert.match(app, /set-wake-refused/);
});

/* 16-12, READ ALOUD: the page reading an answer would hear its own voice -- the word is not listened for meanwhile. */
test('while the page reads aloud, the wake word pauses, and listens again after', async () => {
    assert.equal(wakeState({ on: true, visible: true, speaking: true }), 'pause');
    let opens = 0; let closes = 0;
    const listener = new WakeListener({ load: async () => ({ reset() {}, feed: () => [] }), open: async () => { opens++; return () => { closes++; }; } });
    await listener.set({ on: true, visible: true });
    assert.equal(listener.listening, true);
    await listener.set({ speaking: true });
    assert.equal(listener.listening, false); assert.equal(closes, 1);
    await listener.set({ speaking: false });
    assert.equal(listener.listening, true); assert.equal(opens, 2);
    const voice = readFileSync(file('../web/voice.js'), 'utf8');
    assert.match(voice, /wake\?\.set\(\{ speaking: speakingNow > 0 \}\)/, 'voice.js tells it');
});
