/* SHOWN ON A TV (16-12, a prototype: firmware 0.1.53, cast.find / cast.show): the box's answers matched to what
   waits for them; a simulated box answering cast.found and cast.done; the one-item address -- random, its item only,
   CAST_MINUTES, then its first fetch opens CAST_AGAIN_MS and it is gone; anything else 404; never handed back. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Boxes, handleBoxes, CAST_PATH, CAST_MINUTES, CAST_AGAIN_MS } from '../server/boxes.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
/* A box on its socket: what it is sent, and an answer the test gives to each command (by its `t`). */
class SimulatedBox extends EventEmitter {
    readyState = 1; sent = [];
    constructor(answers = {}) { super(); this.answers = answers; }
    send(data) {
        if (typeof data !== 'string') return;
        const m = JSON.parse(data); this.sent.push(m);
        const answer = this.answers[m.t];
        if (answer) setImmediate(() => this.emit('message', Buffer.from(JSON.stringify({ ...answer(m), id: m.id })), false));
    }
    close() { this.readyState = 3; this.emit('close'); }
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 7)]);
const TV = { id: 'tv-1', name: 'Salon TV', model: 'Chromecast', ip: '127.0.0.1', port: 8009 };

function home(answers, { origin = 'https://clavarium.example.org' } = {}) {
    let clock = Date.parse('2026-12-16T20:00:00Z');
    const logs = [];
    const boxes = new Boxes({ file: new MemoryFile([]), exists: (c) => c === 'test-room', hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(1600), origin: () => origin, now: () => clock, log: (l) => logs.push(l) });
    const box = boxes.pair({ code: boxes.code('test-room', 'Test room').code });
    const socket = new SimulatedBox(answers);
    boxes.accept(socket, boxes.byKey(box.key));
    socket.emit('message', Buffer.from(JSON.stringify({ t: 'hello', firmware: '0.1.53-next.1', volume: 50, muted: false })), false);
    return { boxes, box, socket, logs, advance: (ms) => { clock += ms; } };
}
const tokenOf = (socket) => socket.sent.find((m) => m.t === 'cast.show').url.split(CAST_PATH)[1];
const answering = { 'cast.find': () => ({ t: 'cast.found', devices: [TV] }), 'cast.show': (m) => ({ t: 'cast.done', device: m.device, fingerprint: 'ab'.repeat(32) }) };

test('a simulated box: cast.found and cast.done answer what waits for them; the address goes to the box alone', async () => {
    const { boxes, box, socket, logs } = home(answering);
    assert.deepEqual(await boxes.castFind(box.id), { devices: [TV] });
    const shown = await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' });
    assert.deepEqual(shown, { ok: true, device: 'tv-1', fingerprint: 'ab'.repeat(32) });
    const sent = socket.sent.find((m) => m.t === 'cast.show');
    assert.equal(sent.device, 'tv-1'); assert.equal(sent.type, 'image/png');
    assert.match(sent.url, /^https:\/\/clavarium\.example\.org\/c\/cast\/[A-Za-z0-9_-]{32}$/, '192 random bits');
    const token = tokenOf(socket);
    assert.ok(!JSON.stringify(shown).includes(token), 'never handed back');
    assert.ok(!logs.join('\n').includes(token), 'never in a log');
});

test('cast.failed: refused with why (and the new fingerprint); its address gone at once', async () => {
    const { boxes, box, socket } = home({ 'cast.show': () => ({ t: 'cast.failed', why: 'certificate changed', fingerprint: 'cd'.repeat(32) }), 'cast.find': () => ({ t: 'cast.failed', why: 'busy' }) });
    await assert.rejects(boxes.castFind(box.id), /busy/);
    await assert.rejects(boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' }), (e) => e.status === 502 && /certificate changed/.test(e.message) && e.fingerprint === 'cd'.repeat(32));
    assert.equal(boxes.castItem(tokenOf(socket)), undefined);
});

test('its item alone, for its time: the first fetch opens a short window (the receiver fetches again), then 404', async () => {
    const { boxes, box, socket, advance } = home(answering);
    await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' });
    const token = tokenOf(socket);
    assert.equal(boxes.castItem('not-a-token'), undefined);
    assert.equal(boxes.castItem(`${token}x`), undefined);
    assert.deepEqual(boxes.castItem(token), { bytes: PNG, type: 'image/png' }, 'its first fetch');
    advance(CAST_AGAIN_MS - 1000);
    assert.ok(boxes.castItem(token), 'fetched again within the window (by ranges, a retry)');
    advance(2000);
    assert.equal(boxes.castItem(token), undefined, 'used: gone');
});

test('never fetched: gone after CAST_MINUTES; a new show from the same box takes the place of the last', async () => {
    const { boxes, box, socket, advance } = home(answering);
    await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' });
    const first = tokenOf(socket);
    advance(CAST_MINUTES * 60_000 + 1);
    assert.equal(boxes.castItem(first), undefined, 'expired');
    socket.sent.length = 0;
    await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' });
    const second = tokenOf(socket);
    socket.sent.length = 0;
    await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/jpeg' });
    assert.equal(boxes.castItem(second), undefined, 'the last one replaced');
    assert.ok(boxes.castItem(tokenOf(socket)));
});

test('refused before anything is sent: no TV, a kind not shown, no public https address, not connected', async () => {
    const { boxes, box, socket } = home(answering);
    await assert.rejects(boxes.castShow(box.id, { device: '', bytes: PNG, type: 'image/png' }), { status: 400 });
    await assert.rejects(boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'text/html' }), { status: 400 });
    await assert.rejects(boxes.castShow('00000000-0000-4000-8000-000000000000', { device: 'tv-1', bytes: PNG, type: 'image/png' }), { status: 409 });
    const plain = home(answering, { origin: 'http://127.0.0.1:8080' });
    await assert.rejects(plain.boxes.castShow(plain.box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' }), { status: 409 });
    assert.equal(socket.sent.filter((m) => m.t === 'cast.show').length, 0);
});

test('the routes: find, show from a work folder file (read by castFile) or a picture given', async () => {
    const { boxes, box, socket } = home(answering);
    const call = async (path, body, castFile) => {
        const request = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: path, headers: {} });
        let status; let out;
        await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(b) { out = JSON.parse(b); } }, boxes, () => true, {}, null, castFile);
        return { status, out };
    };
    assert.deepEqual(await call(`/api/boxes/${box.id}/cast/find`, {}), { status: 200, out: { devices: [TV] } });
    const asked = [];
    const castFile = async (c, p) => { asked.push([c, p]); return { bytes: PNG, type: 'image/png' }; };
    const shown = await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1', conversation: 'test-room', path: 'out/plan.png' }, castFile);
    assert.equal(shown.status, 200); assert.deepEqual(asked, [['test-room', 'out/plan.png']]);
    assert.ok(!JSON.stringify(shown.out).includes(tokenOf(socket)));
    const given = await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1', image: PNG.toString('base64'), type: 'image/png' });
    assert.equal(given.status, 200);
    assert.equal((await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1' })).status, 400);
});
