/* THE VOICE BOX IN ONE STEP (23-12, card #735): one sheet that changes state. Its pure parts here: what the writing
   says (the gauge), what went wrong (five cases, one button each), the default name, the cable reopened without a
   click, the words (French and English, one short line each) -- and the pairing as it is today (the code carries the
   conversation of departure and the name, never asked again). The page's own run is e2e/box-one.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Boxes } from '../server/boxes.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';
import { easeView, VERIFY_AT, DOTS, DOT_AT, flashLine, gaugeFills, errorKind, nextName, ERRORS, STATES, SEGMENTS, WAIT, reviewImage, sha256Hex, REFUSALS, IMAGE_MODEL } from '../web/boxone.js';
import { fullImage, FULL_SIZE } from './fixtures/box-image.mjs';
import { reopenCable } from '../web/boxcable.js';

test('the writing says its step in four segments: connection, writing, restart, search', () => {
    assert.deepEqual(SEGMENTS, ['connect', 'write', 'restart', 'search']);
    assert.deepEqual(flashLine('@connect'), { seg: 0, pct: 0 });
    assert.deepEqual(flashLine('@flash 46'), { seg: 1, pct: 46 });
    assert.deepEqual(flashLine('@restart'), { seg: 2, pct: 0 });
    assert.equal(flashLine('Choose the box in the list.'), null, 'a line that is not ours');
    assert.deepEqual(gaugeFills({ seg: 1, pct: 46 }), [100, 46, 0, 0]);
    assert.deepEqual(gaugeFills({ seg: 3, pct: 20 }), [100, 100, 100, 20]);
    assert.deepEqual(gaugeFills({ seg: 0, pct: 0 }), [0, 0, 0, 0]);
});

test('six errors, one phrase and one button each; the restart is never one', () => {
    assert.deepEqual(Object.keys(ERRORS).sort(), ['join', 'notfound', 'online', 'password', 'wifi', 'write']);
    assert.equal(errorKind(new Error('no device was chosen'), 'install'), 'notfound');
    assert.equal(errorKind(Object.assign(new Error('x'), { name: 'NotFoundError' }), 'install'), 'notfound');
    assert.equal(errorKind(new Error('the box did not answer'), 'wifi'), 'notfound');
    assert.equal(errorKind(new Error('Failed to write: lost connection'), 'install'), 'write');
    assert.equal(errorKind(new Error('whatever happened'), 'install'), 'write');
    assert.equal(errorKind(Object.assign(new Error('the box refused (connect)'), { why: 'connect' }), 'wifi'), 'password');
    assert.equal(errorKind(Object.assign(new Error('nothing'), { why: 'silent-join' }), 'wifi'), 'join', 'a join nothing answered: its own words (password, 2.4 GHz, distance), not only the password');
    assert.equal(errorKind(Object.assign(new Error('the box refused (pairing)'), { why: 'pairing' }), 'wifi'), 'online');
    assert.equal(errorKind(Object.assign(new Error('no network'), { kind: 'wifi' }), 'wifi'), 'wifi');
    assert.equal(errorKind(Object.assign(new Error('late'), { kind: 'online' }), 'join'), 'online');
    for (const [kind, e] of Object.entries(ERRORS)) assert.ok(e.retry, `${kind} has its button`);
    assert.ok(!('restart' in ERRORS), 'a restart is no error');
    assert.ok(WAIT.pairMs >= 120_000, 'nothing is an error before two minutes');
    assert.deepEqual(STATES, ['ready', 'check', 'review', 'refused', 'run', 'name', 'known', 'wifi', 'join', 'done', 'err', 'ios', 'ios-page']);
});

test('the default name: one box, then the next number', () => {
    assert.equal(nextName([], 'Box'), 'Box');
    assert.equal(nextName(['Box'], 'Box'), 'Box 2');
    assert.equal(nextName(['Box', 'Box 2', 'Kitchen'], 'Box'), 'Box 3');
});

test('the cable is reopened after the writing without a click when the browser kept the port', async () => {
    const port = { opened: 0, async open() { this.opened++; }, readable: {}, writable: {} };
    const nav = { serial: { getPorts: async () => [port], requestPort: async () => { throw new Error('a click was needed'); } } };
    assert.equal(await reopenCable(nav), port);
    assert.equal(port.opened, 1);
    const none = { serial: { getPorts: async () => [], requestPort: async () => { throw new Error('a click was needed'); } } };
    assert.equal(await reopenCable(none), null, 'no kept port: nothing opened, the page asks for a click');
    assert.equal(await reopenCable({}), null, 'no cable here (iPhone)');
});

test('a Wi-Fi scan is waited for at least as long as the box may take (its budget is 20 s), never 8 s', () => {
    assert.ok(WAIT.tryMs >= 20_000, `tryMs ${WAIT.tryMs}`);
});

test('the words: French and English, one short line each, none outside the word system', () => {
    const source = readFileSync(new URL('../web/boxone.js', import.meta.url), 'utf8');
    const said = [...source.matchAll(/\bsay\('(bo-[a-z0-9-]+)', '((?:[^'\\]|\\.)*)'/g)];
    assert.ok(said.length >= 30, `${said.length} words`);
    for (const [, key, en] of said) {
        const fr = SETTINGS_WORDS_FR[key];
        assert.ok(fr, `${key} has its French`);
        assert.ok(fr.length <= 72 && !fr.includes('\n'), `${key}: ${fr}`);
        assert.ok(en.length <= 80, `${key}: ${en}`);
        assert.deepEqual([...fr.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key);
    }
    const keys = new Set(said.map((m) => m[1]));
    for (const k of Object.keys(ERRORS)) for (const part of ['title', 'line', 'button']) assert.ok(keys.has(`bo-err-${k}-${part}`), `${k} ${part}`);
});

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
const memory = (v) => new MemoryFile(v);
test('the pairing code carries the conversation of departure and the name: the box is never asked them again', () => {
    const boxes = new Boxes({ file: memory([]), exists: (name) => name === 'home', hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), origin: () => 'https://c.example.org' });
    const { code } = boxes.code('home', 'Box salon', 'Europe/Paris');
    /* The box pairs as the cable gave it: its room empty (0xC0 with no room), nothing else said. */
    const paired = boxes.pair({ code, room: '', firmware: '0.1.60' });
    assert.equal(paired.name, 'Box salon', 'the name made with the code');
    const mine = boxes.all().find((b) => b.id === paired.id);
    assert.equal(mine.conversation, 'home', 'the conversation of departure');
    assert.throws(() => boxes.code('nowhere', 'x'), /No such conversation/);
});

/* A FILE THE AI SENDS (card #734, 23-12 22:35): what the page reads of it before the owner's card, and what it refuses. */
test('a whole image: its version read at 0x20000, its size, the model; the sum is sha256', async () => {
    const v = reviewImage(fullImage({ version: '0.1.54-next.6' }));
    assert.deepEqual({ ok: v.ok, version: v.version, size: v.size, model: v.model }, { ok: true, version: '0.1.54-next.6', size: FULL_SIZE, model: IMAGE_MODEL });
    assert.equal(FULL_SIZE, 0x820000, 'up to the settings, never the settings');
    assert.equal(await sha256Hex(Uint8Array.from([97, 98, 99])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('a whole image that says no version is valid, its version unknown (said calmly, not an error)', () => {
    const v = reviewImage(fullImage({ version: '' }));
    assert.equal(v.ok, true); assert.equal(v.version, '');
    const noise = fullImage({ version: '' }); noise.writeUInt32LE(0xabcd5432, 0x20020); noise.write('not a version', 0x20030, 'latin1');
    assert.equal(reviewImage(noise).version, '', 'a description that does not say a version number');
});

test('a file that is no image for this box is refused in one reason, nothing is read further', () => {
    const cases = {
        empty: Buffer.alloc(0),
        text: Buffer.from('#!/bin/sh\necho hello\n'),
        magic: fullImage({ magic: 0x7f }),
        short: fullImage({ size: 0x320000 }),
        app: (() => { const a = Buffer.alloc(1_455_728, 3); a[0] = 0xe9; return a; })(),
        long: fullImage({ size: FULL_SIZE + 0x6000 }),
        chip: fullImage({ chip: 5 }),
        table: fullImage({ table: false }),
        nvs: fullImage({ nvsAt: 0x7f0000 }),
        noapp: fullImage({ appAt: 0x40000 }),
    };
    const want = { empty: 'empty', text: 'magic', magic: 'magic', short: 'short', app: 'short', long: 'long', chip: 'chip', table: 'table', nvs: 'table', noapp: 'table' };
    for (const [name, bytes] of Object.entries(cases)) {
        const v = reviewImage(bytes);
        assert.equal(v.ok, false, name); assert.equal(v.why, want[name], name);
        assert.ok(REFUSALS[v.why] && REFUSALS[v.why].length < 100 && !/\n/.test(REFUSALS[v.why]), `${name}: one readable sentence for the AI`);
    }
    assert.equal(reviewImage(null).why, 'empty'); assert.equal(reviewImage(undefined).why, 'empty');
});

test('the words of the file card: French and English, one short line each', () => {
    const source = readFileSync(new URL('../web/boxone.js', import.meta.url), 'utf8');
    for (const k of ['bo-file-h', 'bo-file-name', 'bo-file-size', 'bo-file-sum', 'bo-file-version', 'bo-file-box', 'bo-file-new', 'bo-file-noversion', 'bo-file-noname', 'bo-file-does', 'bo-file-write', 'bo-file-refuse', 'bo-file-checking', 'bo-file-refused-h', 'bo-file-close', 'bo-st-file', 'bo-st-refused']) {
        assert.ok(source.includes(`'${k}'`), `${k} is said by the sheet`);
        assert.ok(SETTINGS_WORDS_FR[k] && SETTINGS_WORDS_FR[k].length <= 48, `${k} has its French`);
    }
    for (const why of Object.keys(REFUSALS)) assert.ok(SETTINGS_WORDS_FR[`bo-ref-${why}`] && SETTINGS_WORDS_FR[`bo-ref-${why}`].length <= 48, `bo-ref-${why}`);
});

test('the gauge eases toward what was heard, never past it, never back, and moves even for a small step', () => {
    let v = 20;
    const seen = [];
    for (let i = 0; i < 40; i++) { v = easeView(v, 60); seen.push(v); }
    assert.ok(seen.every((x, i) => x <= 60 && (i === 0 || x >= seen[i - 1])), 'monotone, capped');
    assert.equal(seen.at(-1), 60, 'it arrives');
    assert.ok(new Set(seen.map(Math.round)).size > 10, 'many values between, not a jump');
    assert.equal(easeView(50, 40), 40, 'never above what is heard');
    assert.ok(easeView(59.9, 60) > 59.9, 'a last small step still moves');
    assert.ok(VERIFY_AT >= 98 && VERIFY_AT <= 100);
});

test('four points: write, name, Wi-Fi, online; every state of the way is on one of them', () => {
    assert.deepEqual(DOTS, ['write', 'name', 'wifi', 'online']);
    for (const state of STATES.filter((x) => x !== 'err')) if (state !== 'run') assert.ok(state in DOT_AT, `${state} is on a point`);
    assert.ok(DOT_AT.name < DOT_AT.wifi && DOT_AT.wifi < DOT_AT.join, 'the Wi-Fi comes after the name');
});

/* THE PROGRAM ALONE (27-12): a box already installed is given the image up to its wake-word zone, never that zone. */
import { appOnly } from '../web/boxone.js';
test('the program alone: the image up to the box\'s own model zone; no such zone, all of it', () => {
    const whole = fullImage();
    assert.equal(appOnly(whole).length, 0x620000, 'up to the model zone (the wake word is kept)');
    assert.equal(appOnly(whole).length < FULL_SIZE, true);
    assert.equal(whole.subarray(0x20000, 0x20010).equals(appOnly(whole).subarray(0x20000, 0x20010)), true, 'the program is in it');
    const bare = fullImage({ table: false });
    assert.equal(appOnly(bare).length, FULL_SIZE, 'no table: nothing is cut');
});
