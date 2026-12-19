/* THE WAKE WORD CHOSEN FROM A LIST (19-12, #540): « Mésange » by default, or a better known word (ESPHome's
   microWakeWord models, Apache-2.0). The list and its default, each model there and served, the page's listener
   loading the word chosen (and only it), each word's own cutoff, each real model hearing its own word on a synthetic
   voice (test/fixtures/wake) and not the others', and the server reading the word the page woke on. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { WAKE_WORDS, WAKE_DEFAULT, WAKE_NAME, wakeWordOf, cutoffOf, Decision, CUTOFF, WINDOW, WakeListener, detector, endPhrases } from '../web/wake-core.js';
import { pageVerdict, wakeHeardFor } from '../server/wakecheck.mjs';

const file = (path) => new URL(path, import.meta.url);

test('the words offered: Mésange first and by default, then the well-known ones, each with its model', () => {
    assert.deepEqual(WAKE_WORDS.map((w) => w.id), ['mesange', 'okay_nabu', 'alexa', 'hey_jarvis', 'hey_mycroft']);
    assert.equal(WAKE_DEFAULT, 'mesange');
    assert.equal(WAKE_WORDS[0].name, WAKE_NAME); assert.equal(WAKE_WORDS[0].model, 'wake.tflite', 'the box\'s own model');
    assert.ok(Object.isFrozen(WAKE_WORDS) && WAKE_WORDS.every(Object.isFrozen), 'nobody changes the list');
    for (const w of WAKE_WORDS) {
        const size = statSync(file(`../web/wake/${w.model}`)).size;
        assert.ok(size > 30_000 && size < 80_000, `${w.model}: ${size} bytes, a small model`);
        assert.ok(w.cutoff >= 0.9 && w.cutoff < 1, `${w.id}: ${w.cutoff}`);
    }
    /* Their licence travels with them. */
    assert.match(readFileSync(file('../web/wake/LICENSE-models'), 'utf8'), /Apache License\s+Version 2\.0/);
    assert.match(readFileSync(file('../web/wake/NOTICE-models'), 'utf8'), /Open Home Foundation/);
});

test('the setting read as a word: never set, unknown or gone, it is Mésange', () => {
    assert.equal(wakeWordOf(null).id, 'mesange');
    assert.equal(wakeWordOf(undefined).id, 'mesange');
    assert.equal(wakeWordOf('').id, 'mesange');
    assert.equal(wakeWordOf('ok_google').id, 'mesange');
    assert.equal(wakeWordOf('__proto__').id, 'mesange');
    assert.equal(wakeWordOf('hey_jarvis').name, 'Hey Jarvis');
    assert.equal(wakeWordOf('alexa').model, 'alexa.tflite');
});

test('each word its own cutoff: Mésange keeps the box\'s 0.94, the others their manifest\'s, never under 0.94', () => {
    for (const w of WAKE_WORDS) assert.ok(cutoffOf(w) >= CUTOFF, w.id);
    assert.equal(cutoffOf('mesange'), CUTOFF);
    assert.equal(cutoffOf(wakeWordOf('hey_jarvis')), Math.trunc(0.97 * 255));
    assert.equal(cutoffOf('alexa'), CUTOFF, 'Alexa raised to 0.94: at its 0.9, a « Mésange » woke it');
    /* A mean of 0.95: Mésange hears it, Hey Jarvis (0.97) does not. */
    const mean = (cutoff) => { const d = new Decision({ mute: 0, cutoff }); let hit = false; for (let i = 0; i < WINDOW + 2; i++) hit = d.hear(243) || hit; return hit; };
    assert.equal(mean(cutoffOf('mesange')), true);
    assert.equal(mean(cutoffOf('hey_jarvis')), false);
    assert.equal(new Decision().cutoff, CUTOFF, 'unsaid: the box\'s');
});

test('what ends a dictation names the word chosen ("Hey Jarvis, envoie")', () => {
    assert.deepEqual(endPhrases(['envoie'], wakeWordOf('hey_jarvis').name), ['Hey Jarvis envoie', 'envoie']);
    assert.deepEqual(endPhrases(['send']), ['Mésange send', 'send'], 'unsaid: Mésange');
});

/* A listener with fake parts: what word each load was for, the microphone opened and closed. */
function fake() {
    const seen = { loads: [], opens: 0, closes: 0, out: 0, feed: null };
    const listener = new WakeListener({
        load: async (word) => { seen.loads.push(word.id); return { reset() {}, feed: (pcm) => new Array(Math.max(1, Math.floor(pcm.length / 480))).fill(seen.out) }; },
        open: async (onSamples) => { seen.opens++; seen.feed = onSamples; return () => { seen.closes++; seen.feed = null; }; },
        onWake: () => false,
    });
    return { listener, seen };
}

test('the listener loads the word chosen, only once on; another chosen while listening: the old one closed, the new loaded', async () => {
    const { listener, seen } = fake();
    await listener.set({ word: 'okay_nabu' });
    assert.deepEqual(seen.loads, [], 'off: nothing loaded for a choice');
    await listener.set({ on: true, visible: true });
    assert.deepEqual(seen.loads, ['okay_nabu']); assert.equal(listener.listening, true);
    assert.equal(listener.decision.cutoff, cutoffOf('okay_nabu'));
    await listener.set({ word: 'okay_nabu' });
    assert.deepEqual([seen.loads.length, seen.closes], [1, 0], 'the same word: nothing done');
    await listener.set({ word: 'alexa' });
    assert.deepEqual(seen.loads, ['okay_nabu', 'alexa']);
    assert.equal(seen.closes, 1); assert.equal(listener.listening, true, 'listening again, for the new word');
    assert.equal(listener.decision.cutoff, cutoffOf('alexa'));
    await listener.set({ word: 'nothing-offered' });
    assert.equal(listener.word.id, 'mesange'); assert.equal(listener.decision.cutoff, CUTOFF);
});

test('a word chosen while its model is still loading: the later choice wins', async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const loads = [];
    const listener = new WakeListener({
        load: async (word) => { loads.push(word.id); if (loads.length === 1) await gate; return { reset() {}, feed: () => [], word: word.id }; },
        open: async () => () => {},
    });
    const first = listener.set({ on: true, visible: true, word: 'hey_jarvis' });
    const second = listener.set({ word: 'hey_mycroft' });
    release(); await first; await second; await listener.running;
    assert.deepEqual(loads, ['hey_jarvis', 'hey_mycroft']);
    assert.equal(listener.engine.word, 'hey_mycroft'); assert.equal(listener.listening, true);
});

/* THE REAL MODELS, in the box's detector (WebAssembly): each hears its own word in a synthetic voice (Kokoro, sherpa-onnx,
   16 kHz), and none of the others hears it. */
async function engines() {
    const { default: createMww } = await import('../web/wake/mww.js');
    const out = {};
    for (const w of WAKE_WORDS) {
        const module = await createMww({ wasmBinary: readFileSync(file('../web/wake/mww.wasm')) });
        out[w.id] = detector(module, new Uint8Array(readFileSync(file(`../web/wake/${w.model}`))));
    }
    return out;
}
const clip = (name) => new Int16Array(Uint8Array.from(readFileSync(file(`fixtures/wake/${name}`))).buffer);
function heard(engine, cutoff, pcm) {
    engine.reset(); const d = new Decision({ mute: 0, cutoff }); let hit = false;
    for (let at = 0; at + 320 <= pcm.length; at += 320) for (const o of engine.feed(pcm.subarray(at, at + 320))) hit = d.hear(o) || hit;
    return hit;
}

test('each model hears its own word, and no other model hears it', async () => {
    const all = await engines();
    for (const said of WAKE_WORDS) {
        const name = said.id === 'mesange' ? 'mesange.raw' : `${said.id}.raw`;
        assert.ok(existsSync(file(`fixtures/wake/${name}`)), name);
        const pcm = clip(name);
        for (const w of WAKE_WORDS) assert.equal(heard(all[w.id], cutoffOf(w), pcm), w.id === said.id, `${w.name} on "${said.name}"`);
    }
    /* A phrase without any of them: none. */
    for (const w of WAKE_WORDS) assert.equal(heard(all[w.id], cutoffOf(w), clip('phrase.raw')), false, w.name);
});

test('the server reads the word the page woke on; unsaid or unknown, Mésange\'s rule', () => {
    const cases = {
        hey_jarvis: [['Hey Jarvis.', 'Et Jarvis !', 'Hé, Jarvis.', 'Hey Jarvy.'], ['Mésange.', 'Le service est fini.', 'Hey, ça va ?']],
        /* What Whisper wrote of synthetic voices saying them (19-12), English and French. */
        okay_nabu: [['Okay Nabu.', 'Ok Nabou.', 'Okinabu, what is it?', 'OKNabu', 'Okay, Nobu, what?', 'Aucun abus.', 'Ok, n\'a bu !', 'OK, l\'amu.'], ['Mésange.', 'Okay, on y va.', 'Le nabab.', 'Aucun problème.']],
        alexa: [['Alexa.', 'Alexa ?', 'Alexia.', 'Olexa'], ['Mésange.', 'Alexandre arrive.', 'Une lexie.']],
        hey_mycroft: [['Hey Mycroft.', 'Hey, McCroft.', 'Hey, Macroft.', 'Hey, McRoth.', 'hey mickroff', 'hey mick roft', 'Hey McRav', 'Et Mitroft ?', 'hey mccraft'], ['Mésange.', 'Le micro est coupé.', 'Microsoft Word.', 'Une macro.']],
    };
    for (const [word, [yes, no]] of Object.entries(cases)) {
        for (const t of yes) assert.equal(wakeHeardFor(word, t), true, `${word}: ${t}`);
        for (const t of no) assert.equal(wakeHeardFor(word, t), false, `${word}: ${t}`);
        assert.equal(pageVerdict(yes[0], word).send, true);
        assert.equal(pageVerdict('Le vol aggravé a été ouvert', word).send, false);
    }
    for (const word of [undefined, null, 'mesange', 'ok_google', 'constructor', '__proto__']) {
        assert.equal(pageVerdict('Mes anges.', word).send, true, String(word));
        assert.equal(pageVerdict('Hey Jarvis.', word).send, false, String(word));
    }
});

test('the server serves every model offered, nothing else under /wake/', async () => {
    const { FILES } = await import('../server/main.mjs');
    const served = Object.keys(FILES).filter((p) => p.startsWith('/wake/') && p.endsWith('.tflite')).sort();
    assert.deepEqual(served, WAKE_WORDS.map((w) => `/wake/${w.model}`).sort());
    for (const w of WAKE_WORDS) assert.deepEqual(FILES[`/wake/${w.model}`], [`web/wake/${w.model}`, 'application/octet-stream']);
});
