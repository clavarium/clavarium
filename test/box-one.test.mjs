/* THE VOICE BOX IN ONE STEP (23-12, card #735): one sheet that changes state. Its pure parts here: what the writing
   says (the gauge), what went wrong (five cases, one button each), the default name, the cable reopened without a
   click, the words (French and English, one short line each) -- and the pairing as it is today (the code carries the
   conversation of departure and the name, never asked again). The page's own run is e2e/box-one.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Boxes } from '../server/boxes.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';
import { flashLine, gaugeFills, errorKind, nextName, ERRORS, STATES, SEGMENTS, WAIT } from '../web/boxone.js';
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

test('five errors, one phrase and one button each; the restart is never one', () => {
    assert.deepEqual(Object.keys(ERRORS).sort(), ['notfound', 'online', 'password', 'wifi', 'write']);
    assert.equal(errorKind(new Error('no device was chosen'), 'install'), 'notfound');
    assert.equal(errorKind(Object.assign(new Error('x'), { name: 'NotFoundError' }), 'install'), 'notfound');
    assert.equal(errorKind(new Error('the box did not answer'), 'wifi'), 'notfound');
    assert.equal(errorKind(new Error('Failed to write: lost connection'), 'install'), 'write');
    assert.equal(errorKind(new Error('whatever happened'), 'install'), 'write');
    assert.equal(errorKind(Object.assign(new Error('the box refused (connect)'), { why: 'connect' }), 'wifi'), 'password');
    assert.equal(errorKind(Object.assign(new Error('nothing'), { why: 'silent-join' }), 'wifi'), 'password');
    assert.equal(errorKind(Object.assign(new Error('the box refused (pairing)'), { why: 'pairing' }), 'wifi'), 'online');
    assert.equal(errorKind(Object.assign(new Error('no network'), { kind: 'wifi' }), 'wifi'), 'wifi');
    assert.equal(errorKind(Object.assign(new Error('late'), { kind: 'online' }), 'join'), 'online');
    for (const [kind, e] of Object.entries(ERRORS)) assert.ok(e.retry, `${kind} has its button`);
    assert.ok(!('restart' in ERRORS), 'a restart is no error');
    assert.ok(WAIT.pairMs >= 120_000, 'nothing is an error before two minutes');
    assert.deepEqual(STATES, ['ready', 'run', 'wifi', 'join', 'done', 'err', 'ios', 'ios-page']);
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

test('the words: French and English, one short line each, none outside the word system', () => {
    const source = readFileSync(new URL('../web/boxone.js', import.meta.url), 'utf8');
    const said = [...source.matchAll(/\bsay\('(bo-[a-z0-9-]+)', '((?:[^'\\]|\\.)*)'/g)];
    assert.ok(said.length >= 30, `${said.length} words`);
    for (const [, key, en] of said) {
        const fr = SETTINGS_WORDS_FR[key];
        assert.ok(fr, `${key} has its French`);
        assert.ok(fr.length <= 48 && !fr.includes('\n'), `${key}: ${fr}`);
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
