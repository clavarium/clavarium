/* A VOICE BOX'S WI-FI NETWORKS (#673, 19-12): the networks it knows, each with its state, read from the box and kept
   here so that its page shows them while it is offline; a network added for later (wifi.add) only to a box that
   knows the command (0.1.54), checked here as the box checks it; the network a ninth one would drop, said before. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Boxes, handleBoxes, canAddWifi, wifiProblem, WIFI_KNOWN_MAX } from '../server/boxes.mjs';
import { wifiReplaced, wifiStateWord } from '../web/boxcable.js';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = []; answer = () => null;
    send(data) { const m = typeof data === 'string' ? JSON.parse(data) : null; this.sent.push(m); const a = m && this.answer(m); if (a) setImmediate(() => this.box({ ...a, id: m.id })); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
}
const make = () => new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16) });
const paired = (boxes, firmware = '0.1.54') => { const b = boxes.pair({ code: boxes.code('home', 'Salon').code, firmware }); return b; };
const online = async (boxes, b, firmware = '0.1.54') => {
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(b.key));
    s.box({ t: 'hello', firmware, capabilities: [], rssi: -50, volume: 50, muted: false });
    await new Promise((r) => setImmediate(r));
    return s;
};
const call = async (boxes, path, body = {}) => {
    const request = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: path, headers: {} });
    let status; let out = '';
    await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(b) { out = b; } }, boxes, () => true);
    return { status, body: JSON.parse(out) };
};
const KNOWN = [{ ssid: 'Livebox-7A21', state: 'works' }, { ssid: 'Bureau', state: 'refused' }, { ssid: 'Gite', state: 'untried' }];

test('the networks it knows, with their state, never a password; kept and shown while it is offline', async () => {
    const boxes = make(); const b = paired(boxes);
    const s = await online(boxes, b);
    s.answer = (m) => (m.t === 'wifi.list' ? { t: 'ack', ok: true, networks: KNOWN.map((k) => k.ssid), current: 'Livebox-7A21', known: KNOWN } : null);
    const read = await call(boxes, `/api/boxes/${b.id}/wifi-known`);
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.known, KNOWN);
    assert.equal(read.body.current, 'Livebox-7A21');
    assert.equal(read.body.offline, false);
    assert.ok(read.body.at);
    s.close();
    const kept = await call(boxes, `/api/boxes/${b.id}/wifi-known`);
    assert.equal(kept.status, 200, 'offline: what was read last, not a refusal');
    assert.deepEqual(kept.body.known, KNOWN);
    assert.equal(kept.body.offline, true);
    assert.equal(kept.body.at, read.body.at);
    assert.equal(kept.body.current, '', 'offline: it uses none of them now');
});

test('a box before 0.1.54 says names only: each is a network that worked', async () => {
    const boxes = make(); const b = paired(boxes, '0.1.50');
    const s = await online(boxes, b, '0.1.50');
    s.answer = (m) => (m.t === 'wifi.list' ? { t: 'ack', ok: true, networks: ['A', 'B'], current: 'A' } : null);
    const read = await call(boxes, `/api/boxes/${b.id}/wifi-known`);
    assert.deepEqual(read.body.known, [{ ssid: 'A', state: 'works' }, { ssid: 'B', state: 'works' }]);
});

test('never read and offline: an empty list, said as never read', async () => {
    const boxes = make(); const b = paired(boxes);
    const r = await call(boxes, `/api/boxes/${b.id}/wifi-known`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.known, []);
    assert.equal(r.body.at, null);
    assert.equal(r.body.offline, true);
});

test('wifi.add only to a box of 0.1.54 or later (its next builds too); else « update the box »', () => {
    assert.equal(canAddWifi('0.1.54'), true);
    assert.equal(canAddWifi('0.1.54-next.2'), true);
    assert.equal(canAddWifi('0.1.60'), true);
    assert.equal(canAddWifi('0.2.0'), true);
    assert.equal(canAddWifi('0.1.53'), false);
    assert.equal(canAddWifi('0.1.9'), false);
    assert.equal(canAddWifi(''), false);
    assert.equal(canAddWifi(undefined), false);
});

test('a network added for later: checked as the box checks it, sent, and the one it replaced said', async () => {
    assert.equal(wifiProblem('', 'password1'), 'ssid');
    assert.equal(wifiProblem('x'.repeat(33), 'password1'), 'ssid');
    assert.equal(wifiProblem('Maison', 'short'), 'password');
    assert.equal(wifiProblem('Maison', 'x'.repeat(64)), 'password', '64 characters: hexadecimal only');
    assert.equal(wifiProblem('Maison', 'a'.repeat(64)), '');
    assert.equal(wifiProblem('Maison', ''), '', 'an open network');
    assert.equal(wifiProblem('Maison', 'password1'), '');
    const boxes = make(); const b = paired(boxes);
    const s = await online(boxes, b);
    s.answer = (m) => (m.t === 'wifi.add' ? { t: 'ack', ok: true, replaced: 'Camping' } : m.t === 'wifi.list' ? { t: 'ack', ok: true, networks: ['Papa'], current: '', known: [{ ssid: 'Papa', state: 'untried' }] } : null);
    assert.equal((await call(boxes, `/api/boxes/${b.id}/wifi-add`, { ssid: 'Papa', password: 'short' })).status, 400);
    const r = await call(boxes, `/api/boxes/${b.id}/wifi-add`, { ssid: 'Papa', password: 'motdepasse12' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.replaced, 'Camping');
    assert.deepEqual(r.body.known, [{ ssid: 'Papa', state: 'untried' }], 'the list read again, kept');
    const add = s.sent.find((m) => m?.t === 'wifi.add');
    assert.deepEqual({ ssid: add.ssid, password: add.password }, { ssid: 'Papa', password: 'motdepasse12' });
    assert.equal(JSON.stringify(boxes.all()).includes('motdepasse12'), false, 'the password is kept nowhere here');
});

test('an older box is not sent wifi.add: « update the box »; an offline one: not connected', async () => {
    const boxes = make(); const old = paired(boxes, '0.1.53');
    const s = await online(boxes, old, '0.1.53');
    const r = await call(boxes, `/api/boxes/${old.id}/wifi-add`, { ssid: 'Papa', password: 'motdepasse12' });
    assert.equal(r.status, 409);
    assert.equal(r.body.update, true);
    assert.equal(s.sent.some((m) => m?.t === 'wifi.add'), false);
    assert.equal(boxes.all().find((x) => x.id === old.id).wifiAdd, false);
    const off = paired(boxes, '0.1.54');
    assert.equal((await call(boxes, `/api/boxes/${off.id}/wifi-add`, { ssid: 'Papa', password: 'motdepasse12' })).status, 409);
});

test('the box refuses (the network in use): said, not taken for done', async () => {
    const boxes = make(); const b = paired(boxes);
    const s = await online(boxes, b);
    s.answer = (m) => (m.t === 'wifi.add' ? { t: 'ack', ok: false, detail: 'in use' } : null);
    const r = await call(boxes, `/api/boxes/${b.id}/wifi-add`, { ssid: 'Livebox', password: 'motdepasse12' });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /in use/);
});

test('forgotten: gone from the list kept here too', async () => {
    const boxes = make(); const b = paired(boxes);
    const s = await online(boxes, b);
    s.answer = (m) => (m.t === 'wifi.list' ? { t: 'ack', ok: true, networks: [], current: 'Livebox-7A21', known: KNOWN } : m.t === 'wifi.forget' ? { t: 'ack', ok: true } : null);
    await call(boxes, `/api/boxes/${b.id}/wifi-known`);
    assert.equal((await call(boxes, `/api/boxes/${b.id}/wifi-forget`, { ssid: 'Gite' })).status, 200);
    s.close();
    assert.deepEqual((await call(boxes, `/api/boxes/${b.id}/wifi-known`)).body.known.map((k) => k.ssid), ['Livebox-7A21', 'Bureau']);
});

test('the page says which network a ninth one replaces, as the box chooses it', () => {
    assert.equal(WIFI_KNOWN_MAX, 8);
    const eight = [['Now', 'works'], ['A', 'untried'], ['B', 'works'], ['C', 'refused'], ['D', 'untried'], ['E', 'works'], ['F', 'untried'], ['G', 'untried']].map(([ssid, state]) => ({ ssid, state }));
    assert.equal(wifiReplaced(eight, 'Now', 'New'), 'E', 'the oldest that worked or was refused, not in use');
    assert.equal(wifiReplaced(eight, 'Now', 'B'), '', 'already known: nothing replaced');
    assert.equal(wifiReplaced(eight.slice(0, 7), 'Now', 'New'), '', 'room left');
    const untried = [{ ssid: 'Now', state: 'works' }, ...'ABCDEFG'.split('').map((ssid) => ({ ssid, state: 'untried' }))];
    assert.equal(wifiReplaced(untried, 'Now', 'New'), 'G', 'all others untried: the oldest untried');
    assert.equal(wifiStateWord({ ssid: 'Now', state: 'works' }, 'Now'), 'now');
    assert.equal(wifiStateWord({ ssid: 'A', state: 'untried' }, 'Now'), 'untried');
    assert.equal(wifiStateWord({ ssid: 'C', state: 'refused' }, 'Now'), 'refused');
    assert.equal(wifiStateWord({ ssid: 'B', state: 'works' }, 'Now'), 'works');
});

test('« Programmer le boîtier »: the image this server keeps for a cable flash, said present or not; none, 404', async () => {
    const get = async (boxes, path) => {
        const request = Object.assign(Readable.from([]), { method: 'GET', url: path, headers: {} });
        let status; let out; let type;
        await handleBoxes(request, { writeHead(s, h) { status = s; type = h?.['content-type']; return this; }, end(b) { out = b; } }, boxes, () => true);
        return { status, out, type };
    };
    const none = make();
    assert.deepEqual(JSON.parse((await get(none, '/api/boxes/firmware-about')).out), { present: false, size: 0 });
    assert.equal((await get(none, '/api/boxes/firmware')).status, 404);
    const image = Buffer.alloc(4096, 0xe9);
    const kept = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), flashImage: () => image });
    assert.deepEqual(JSON.parse((await get(kept, '/api/boxes/firmware-about')).out), { present: true, size: 4096 });
    const got = await get(kept, '/api/boxes/firmware');
    assert.equal(got.status, 200);
    assert.equal(got.type, 'application/octet-stream');
    assert.equal(got.out.length, 4096);
});
