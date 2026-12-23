/* A VOICE BOX'S PROGRAM UPDATE (#708): two modes per box -- automatic (the default: Clavarium offers the program it has, as
   soon as it can, never in a conversation) and dev mode (an AI installs a version it chooses; refused otherwise). The box's
   word on its program (`firmware_state`, `rollback`, the `firmware` message) is kept; the offer carries `size`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Boxes, handleBoxes, voiceboxConnector } from '../server/boxes.mjs';
import { compareVersions, imageVersion, programReader } from '../server/boxprogram.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';
import { readFileSync } from 'node:fs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = [];
    send(data) { if (typeof data === 'string') this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
    otas() { return this.sent.filter((m) => m.t === 'ota'); }
}
const image = (version = '0.1.55') => { const b = Buffer.alloc(4096, 7); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const clock = { t: 1_000_000 };
const make = (over = {}) => {
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16),
        origin: () => 'https://clavarium.example.org', now: () => clock.t, program: () => ({ bytes: image(), version: '0.1.55', size: 4096 }), ...over });
    return boxes;
};
const connect = async (boxes, hello = {}, name = 'Salon') => {
    const b = boxes.pair({ code: boxes.code('home', name).code, firmware: '0.1.54' });
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(b.key));
    s.box({ t: 'hello', firmware: '0.1.54', firmware_state: 'valid', volume: 50, muted: false, ...hello });
    await new Promise((r) => setImmediate(r));
    return { b, s };
};
const quiet = () => { clock.t += 60_000; };
const call = async (boxes, path, body = {}) => {
    const request = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: path, headers: {} });
    let status; let out = '';
    await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(x) { out = x; } }, boxes, () => true);
    return { status, body: JSON.parse(out) };
};

test('versions compare as the firmware numbers them, an image says its own', () => {
    assert.equal(compareVersions('0.1.55', '0.1.54'), 1);
    assert.equal(compareVersions('0.1.54', '0.1.54-next.6'), 1, 'a release is later than its next');
    assert.equal(compareVersions('0.1.54-next.7', '0.1.54-next.6'), 1);
    assert.equal(compareVersions('0.1.54-next.10', '0.1.54-next.9'), 1, 'numbers, not letters');
    assert.equal(compareVersions('0.1.54', '0.1.54'), 0);
    assert.equal(imageVersion(image('0.1.55-next.2')), '0.1.55-next.2');
    assert.equal(imageVersion(Buffer.alloc(200)), '');
});

test('the program folder: a fake folder read, its version from the image or version.txt, nothing invented', () => {
    const dir = mkdtempSync(join(tmpdir(), 'box-prog-'));
    try {
        const read = programReader(dir);
        assert.equal(read(), null, 'no file: no program');
        writeFileSync(join(dir, 'gambeli.bin'), image('0.1.56'));
        const p = read();
        assert.equal(p.version, '0.1.56'); assert.equal(p.size, 4096); assert.match(p.sha256, /^[0-9a-f]{64}$/);
        writeFileSync(join(dir, 'gambeli.bin'), Buffer.alloc(3000, 1));
        assert.equal(programReader(dir)(), null, 'not an app image');
        const bare = Buffer.alloc(3000, 1); bare[0] = 0xe9; writeFileSync(join(dir, 'gambeli.bin'), bare);
        assert.equal(programReader(dir)(), null, 'no version said anywhere');
        writeFileSync(join(dir, 'version.txt'), '0.1.57\n');
        assert.equal(programReader(dir)().version, '0.1.57');
        assert.equal(programReader(join(dir, 'nowhere'))(), null);
        assert.equal(programReader('')(), null);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the mode: automatic by default, dev on the owner\'s word, kept, nothing else accepted', async () => {
    const boxes = make({ program: () => null });
    const { b } = await connect(boxes);
    assert.equal(boxes.all()[0].updateMode, 'auto');
    assert.equal((await call(boxes, `/api/boxes/${b.id}/update-mode`, { mode: 'dev' })).status, 200);
    assert.equal(boxes.all()[0].updateMode, 'dev');
    assert.equal((await call(boxes, `/api/boxes/${b.id}/update-mode`, { mode: 'yolo' })).status, 400);
    assert.equal(boxes.all()[0].updateMode, 'dev');
    assert.equal((await call(boxes, `/api/boxes/${b.id}/update-mode`, { mode: 'auto' })).status, 200);
    assert.equal(boxes.all()[0].updateMode, 'auto');
});

test('its AI installs a version only in dev mode; the offer says the size', async () => {
    const boxes = make({ program: () => null });
    const { b, s } = await connect(boxes);
    const run = voiceboxConnector(boxes); const t = { config: { box: b.id } };
    const img = image('0.1.60').toString('base64');
    await assert.rejects(run.run('voicebox.update', t, { image: img }), (e) => e.status === 403 && /Dev mode/.test(e.message));
    assert.equal(s.otas().length, 0, 'nothing sent');
    boxes.setUpdateMode(b.id, 'dev');
    const going = run.run('voicebox.update', t, { image: img, version: '0.1.60' });
    const ota = s.otas()[0];
    assert.equal(ota.size, 4096, 'its size, for the box to check');
    s.box({ t: 'ack', id: ota.id, ok: true });
    assert.match((await going).text, /Installed/);
});

test('what the box says of its program is kept: on trial, valid, gone back (and why, once)', async () => {
    const boxes = make({ program: () => null });
    const { b, s } = await connect(boxes, { firmware: '0.1.54', firmware_state: 'trial' });
    assert.equal(boxes.all()[0].firmwareState, 'trial');
    s.box({ t: 'firmware', version: '0.1.54', state: 'valid' });
    assert.equal(boxes.all()[0].firmwareState, 'valid');
    const s2 = new FakeSocket(); boxes.accept(s2, boxes.byKey(b.key));
    s2.box({ t: 'hello', firmware: '0.1.53', firmware_state: 'valid', rollback: '0.1.54: 3 minutes without Clavarium' });
    const one = boxes.all()[0];
    assert.equal(one.rollback.version, '0.1.54'); assert.match(one.rollback.why, /3 minutes/); assert.equal(one.firmware, '0.1.53');
    const s3 = new FakeSocket(); boxes.accept(s3, boxes.byKey(b.key));
    s3.box({ t: 'hello', firmware: '0.1.53', firmware_state: 'valid' });
    assert.equal(boxes.all()[0].rollback.version, '0.1.54', 'said once by the box, kept here while it is still on that program');
    const s4 = new FakeSocket(); boxes.accept(s4, boxes.byKey(b.key));
    s4.box({ t: 'hello', firmware: '0.1.55', firmware_state: 'valid' });
    assert.equal(boxes.all()[0].rollback, null, 'another program: the old news goes');
    const old = make({ program: () => null }); const o = await connect(old, { firmware: '0.1.50', firmware_state: undefined }, 'Old');
    assert.equal(old.all()[0].firmwareState, null, 'an older program says nothing');
    void o;
});

test('automatic: offered at its hello when the program Clavarium has is newer, with size and sha256', async () => {
    const boxes = make();
    const { s } = await connect(boxes);
    const ota = s.otas()[0];
    assert.ok(ota, 'offered'); assert.equal(ota.size, 4096); assert.match(ota.sha256, /^[0-9a-f]{64}$/);
    assert.ok(ota.url.startsWith('https://clavarium.example.org/c/api/box/firmware/'));
    s.box({ t: 'ack', id: ota.id, ok: true });
});

test('back to automatic from dev mode: offered at once if it is due', async () => {
    let have = null;
    const boxes = make({ program: () => have });
    const { b, s } = await connect(boxes);
    boxes.setUpdateMode(b.id, 'dev');
    have = { bytes: image(), version: '0.1.55', size: 4096 };
    quiet(); boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 0, 'dev mode: nothing');
    boxes.setUpdateMode(b.id, 'auto'); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 1, 'automatic again: offered');
    s.box({ t: 'ack', id: s.otas()[0].id, ok: true });
});

test('automatic: not when the box is as new, on trial, in dev mode, or without a program', async () => {
    for (const [why, hello, over, dev] of [
        ['as new', { firmware: '0.1.55' }, {}], ['newer', { firmware: '0.1.56' }, {}], ['on trial', { firmware_state: 'trial' }, {}],
        ['no program', {}, { program: () => null }], ['dev mode', {}, {}, true]]) {
        let have = null; const boxes = make({ program: () => have }); const { b, s } = await connect(boxes, hello);
        if (dev) boxes.setUpdateMode(b.id, 'dev');
        have = over.program ? over.program() : { bytes: image(), version: '0.1.55', size: 4096 };
        quiet(); boxes.offerAuto(); await new Promise((r) => setImmediate(r));
        assert.equal(s.otas().length, 0, why);
    }
});

test('automatic: never in a conversation, offered once it is quiet', async () => {
    let have = null;
    const boxes = make({ program: () => have });
    const { s } = await connect(boxes);
    have = { bytes: image(), version: '0.1.55', size: 4096 };
    s.box({ t: 'listen.start', reason: 'wake' });
    boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 0, 'listening');
    s.box({ t: 'listen.end', reason: 'nobody' });
    boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 0, 'it has just listened: not quiet yet');
    quiet(); boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 1, 'quiet: offered');
    s.box({ t: 'ack', id: s.otas()[0].id, ok: false, detail: 'busy: a conversation is going on' });
});

test('automatic: one offer in ten minutes, three refusals and it stops, V gone back is never offered again', async () => {
    let have = null;
    const boxes = make({ program: () => have });
    const { s } = await connect(boxes);
    have = { bytes: image(), version: '0.1.55', size: 4096 };
    quiet(); boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 1);
    s.box({ t: 'ack', id: s.otas()[0].id, ok: false, detail: 'busy: recording' });
    await new Promise((r) => setImmediate(r));
    clock.t += 5 * 60_000; boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 1, 'ten minutes not passed');
    clock.t += 6 * 60_000; boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 2, 'ten minutes passed');
    s.box({ t: 'ack', id: s.otas()[1].id, ok: false, detail: 'busy: recording' });
    await new Promise((r) => setImmediate(r));
    clock.t += 11 * 60_000; boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 3);
    s.box({ t: 'ack', id: s.otas()[2].id, ok: false, detail: 'busy: recording' });
    await new Promise((r) => setImmediate(r));
    clock.t += 11 * 60_000; boxes.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(s.otas().length, 3, 'no endless tries');

    const again = make(); const c = await connect(again, { firmware: '0.1.54', rollback: '0.1.55: crashed' }, 'Back');
    quiet(); again.offerAuto(); await new Promise((r) => setImmediate(r));
    assert.equal(c.s.otas().length, 0, 'it went back from 0.1.55: not offered 0.1.55 again');
});

test('the words: French, one short line each, asked for by the page', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    for (const k of ['bu-mode', 'bu-mode-is', 'bu-mode-dev-is', 'bu-auto', 'bu-dev', 'bu-dev-warn', 'bu-trial', 'bu-valid', 'bu-back']) {
        assert.ok(k in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR[k].length <= 48, k);
        assert.ok(app.includes(`'${k}'`), `${k} is asked for by the page`);
    }
    assert.equal(SETTINGS_WORDS_FR['bu-dev-warn'], 'Mode dev : une IA peut installer son programme');
});

test('automatic: the program it was given and the source it came from are kept on its card, while it stays on that version', async () => {
    const boxes = make({ program: () => ({ bytes: image('0.1.55'), version: '0.1.55', size: 4096, name: 'Gambeli', source: 'gambeli' }) });
    const { b, s } = await connect(boxes);
    const ota = s.otas()[0]; s.box({ t: 'ack', id: ota.id, ok: true });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(boxes.all().find((x) => x.id === b.id).programFrom, { name: 'Gambeli', version: '0.1.55' });
    const plain = make({ program: () => ({ bytes: image('0.1.55'), version: '0.1.55', size: 4096 }) });
    const c = await connect(plain); c.s.box({ t: 'ack', id: c.s.otas()[0].id, ok: true }); await new Promise((r) => setImmediate(r));
    assert.equal(plain.all().find((x) => x.id === c.b.id).programFrom ?? null, null, 'a program with no name says nothing');
});
