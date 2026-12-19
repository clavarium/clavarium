/* THE FIRST WORDS ARE NEVER EATEN (dictation): the start of a phrase, said right after the mic is tapped, said
   softly ("f", "s", "ch"), or after a short word, reaches the engine. Synthetic audio: a seeded noise shaped
   to a loudness, block by block, fed the way the page feeds it (hearing()). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hearing, BLOCK, BLOCK_MS, PRE_ROLL_MS } from '../web/voice-core.js';

/* A seeded noise: the same "voice" at each run. */
function noise(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; }; }
const blocksOf = (ms) => Math.round(ms / BLOCK_MS);
/* `parts`: [ms, level] or [ms, from, to] (a ramp), or [ms, 0] for the zeros of a mic not yet running.
   Gives the blocks, and the first block of each part, to find them in a phrase. */
function sound(parts, seed = 7) {
    const r = noise(seed); const blocks = []; const starts = [];
    for (const [ms, from, to = from] of parts) {
        const n = blocksOf(ms); starts.push(blocks.length);
        for (let b = 0; b < n; b++) {
            const level = from + (to - from) * (n > 1 ? b / (n - 1) : 1);
            const x = new Float32Array(BLOCK);
            /* white noise of rms ~= level (uniform in [-1, 1] has rms 1/sqrt(3)) */
            for (let i = 0; i < BLOCK; i++) x[i] = r() * level * Math.sqrt(3);
            blocks.push(x);
        }
    }
    return { blocks, starts };
}
function run(blocks) {
    const phrases = []; let starts = 0;
    const h = hearing({ onPhrase: (b) => phrases.push(b), onStart: () => { starts++; } });
    for (const b of blocks) h.feed(b);
    return { phrases, starts, h };
}
const QUIET = 0.003; const VOICE = 0.12;

test('(a) speech begun while the room is still being heard keeps its first block: the mic opens, 250 ms later he speaks', () => {
    const { blocks, starts } = sound([[250, QUIET], [300, 0.004, VOICE], [1500, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[1]]), 'the first block of the word is in the phrase');
});

test('(a) a short answer said entirely during the first second ("oui", 350 ms) is a phrase, not the room', () => {
    const { blocks, starts } = sound([[200, QUIET], [350, VOICE], [1500, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[1]]));
});

test("(a) speech in the first second is a phrase, and the bar stays the room's: the next phrase is heard too", () => {
    const { blocks, starts } = sound([[200, QUIET], [700, VOICE], [800, QUIET], [600, VOICE * 0.5], [1200, QUIET]]);
    const { phrases, h } = run(blocks);
    assert.equal(phrases.length, 2);
    assert.ok(phrases[1].includes(blocks[starts[3]]));
    assert.ok(h.detector.floor < QUIET * 2, String(h.detector.floor));
});

test(`(b) a soft start ("ch..." below the bar for 400 ms, then the vowel) is kept whole: ${PRE_ROLL_MS} ms of pre-roll`, () => {
    /* 2.5 x the room: under the bar of 3 x, as an unvoiced "f", "s", "ch" can be */
    const { blocks, starts } = sound([[2000, QUIET], [400, QUIET * 2.5], [800, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[1]]), 'the first block of the fricative is in the phrase');
    assert.ok(PRE_ROLL_MS >= 480);
});

test('(c) the zeros of a mic warming up are not the room: a noisy room does not become a phrase of its own noise', () => {
    const { blocks } = sound([[400, 0], [4000, 0.02]]);
    assert.equal(run(blocks).phrases.length, 0);
});

test('(c) zeros, then speech at once: its first block is kept', () => {
    const { blocks, starts } = sound([[300, 0], [150, QUIET], [200, 0.004, VOICE], [1000, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[2]]));
});

test('(d) a short first word, a pause, then the sentence: the word is not dropped, it goes with the sentence', () => {
    /* "Bon..." 200 ms (too short to be a phrase alone), 600 ms of pause, then the sentence */
    const { blocks, starts } = sound([[2000, QUIET], [200, VOICE], [600, QUIET], [1500, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[1]]), '"Bon" is in it');
});

test('(d) a lone click long before speech is still nothing, and is not stuck to the next phrase', () => {
    const { blocks, starts } = sound([[2000, QUIET], [96, 0.3], [3000, QUIET], [800, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(!phrases[0].includes(blocks[starts[1]]));
});

test('nothing is lost while waiting: a phrase is consecutive blocks, in order', () => {
    const { blocks } = sound([[250, QUIET], [300, 0.004, VOICE], [1500, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    const at = blocks.indexOf(phrases[0][0]);
    phrases[0].forEach((b, i) => assert.equal(b, blocks[at + i]));
});

test('(d) a click, then speech just after its moment has passed: the speech keeps its full pre-roll', () => {
    const { blocks, starts } = sound([[2000, QUIET], [96, 0.3], [1700, QUIET], [400, QUIET * 2.5], [800, VOICE], [1200, QUIET]]);
    const { phrases } = run(blocks);
    assert.equal(phrases.length, 1);
    assert.ok(phrases[0].includes(blocks[starts[3]]));
});
