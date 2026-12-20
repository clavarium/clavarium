/* SHOWN ON A TV (16-12, a prototype: firmware 0.1.53, cast.find / cast.show): the box's answers matched to what
   waits for them; a simulated box answering cast.found and cast.done; the one-item address -- random, its item only,
   CAST_MINUTES, then its first fetch opens CAST_AGAIN_MS and it is gone; anything else 404; never handed back. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Boxes, handleBoxes, voiceboxConnector, castKind, castTypeOf, CAST_PATH, CAST_MINUTES, CAST_AGAIN_MS } from '../server/boxes.mjs';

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
/* As found: with its protocol and kind (19-12). */
const TV_FOUND = { ...TV, protocol: 'googlecast', kind: 'screen' };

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
    assert.deepEqual(await boxes.castFind(box.id), { devices: [TV_FOUND] });
    const shown = await boxes.castShow(box.id, { device: 'tv-1', bytes: PNG, type: 'image/png' });
    assert.deepEqual(shown, { ok: true, device: 'tv-1', fingerprint: 'ab'.repeat(32), type: 'image/png' });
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
    /* (Its answer also says each device with the choice made for it, for the page's Access tab: #683.) */
    const found = await call(`/api/boxes/${box.id}/cast/find`, {});
    assert.deepEqual([found.status, found.out.devices], [200, [TV_FOUND]]);
    assert.deepEqual(found.out.list.map((d) => [d.id, d.on]), [[TV_FOUND.id, true]]);
    const asked = [];
    const castFile = async (c, p) => { asked.push([c, p]); return { bytes: PNG, type: 'image/png' }; };
    const shown = await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1', conversation: 'test-room', path: 'out/plan.png' }, castFile);
    assert.equal(shown.status, 200); assert.deepEqual(asked, [['test-room', 'out/plan.png']]);
    assert.ok(!JSON.stringify(shown.out).includes(tokenOf(socket)));
    const given = await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1', image: PNG.toString('base64'), type: 'image/png' });
    assert.equal(given.status, 200);
    assert.equal((await call(`/api/boxes/${box.id}/cast/show`, { device: 'tv-1' })).status, 400);
});

/* WHAT AN AI CASTS TO (19-12): every device that answers Google Cast, each with its protocol and its kind by its model
   name -- a screen, a speaker, a group -- else unknown. */
test('a device\'s kind by its Cast model: screens, speakers, groups, else unknown', () => {
    const kinds = Object.fromEntries([
        'Chromecast', 'Chromecast Ultra', 'Google TV Streamer', 'BRAVIA 4K VH2', 'SHIELD Android TV', 'Google Nest Hub', 'Google Nest Hub Max', 'Philips TV',
        'Google Home', 'Google Home Mini', 'Google Nest Mini', 'Nest Audio', 'Google Home Max', 'Chromecast Audio', 'JBL Link 20', 'Google Cast Group', '', 'Thing 3000',
    ].map((m) => [m, castKind(m)]));
    assert.deepEqual(kinds, {
        Chromecast: 'screen', 'Chromecast Ultra': 'screen', 'Google TV Streamer': 'screen', 'BRAVIA 4K VH2': 'screen', 'SHIELD Android TV': 'screen', 'Google Nest Hub': 'screen', 'Google Nest Hub Max': 'screen', 'Philips TV': 'screen',
        'Google Home': 'speaker', 'Google Home Mini': 'speaker', 'Google Nest Mini': 'speaker', 'Nest Audio': 'speaker', 'Google Home Max': 'speaker', 'Chromecast Audio': 'speaker', 'JBL Link 20': 'speaker',
        'Google Cast Group': 'group', '': 'unknown', 'Thing 3000': 'unknown',
    });
    assert.equal(castKind('', 'TV du salon'), 'screen', 'no model: a name that says it');
});

test('the type of what is cast: given whole, else by its first bytes, else by the address, else the kind\'s usual one', () => {
    const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypisom'), Buffer.alloc(20)]);
    const M4A = Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypM4A '), Buffer.alloc(20)]);
    assert.equal(castTypeOf({ type: 'image/webp', bytes: PNG }), 'image/webp');
    assert.equal(castTypeOf({ bytes: PNG }), 'image/png');
    assert.equal(castTypeOf({ bytes: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)]) }), 'image/jpeg');
    assert.equal(castTypeOf({ bytes: MP4 }), 'video/mp4');
    assert.equal(castTypeOf({ bytes: MP4, type: 'audio' }), 'audio/mp4');
    assert.equal(castTypeOf({ bytes: M4A }), 'audio/mp4');
    assert.equal(castTypeOf({ bytes: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20)]) }), 'audio/mpeg');
    assert.equal(castTypeOf({ url: 'https://example.org/a/photo.JPG?x=1' }), 'image/jpeg');
    assert.equal(castTypeOf({ url: 'https://example.org/live', type: 'audio' }), 'audio/mpeg');
    assert.equal(castTypeOf({ url: 'https://example.org/a.mp3', type: 'video' }), 'video/mp4', 'the kind said wins over an ending of another kind');
    assert.equal(castTypeOf({ bytes: Buffer.from('<html>hello world</html>') }), '');
});

test('an address cast as it is (no one-item address made); a speaker is sent a sound only', async () => {
    const SPEAKER = { id: 'nest-1', name: 'Kitchen speaker', model: 'Google Nest Mini', ip: '127.0.0.1', port: 8009 };
    const { boxes, box, socket } = home({ ...answering, 'cast.find': () => ({ t: 'cast.found', devices: [TV, SPEAKER] }) });
    const { devices } = await boxes.castFind(box.id);
    assert.deepEqual(devices.map((d) => [d.id, d.kind, d.protocol]), [['tv-1', 'screen', 'googlecast'], ['nest-1', 'speaker', 'googlecast']]);
    const r = await boxes.castShow(box.id, { device: 'tv-1', url: 'https://example.org/clip.mp4' });
    assert.equal(r.type, 'video/mp4');
    assert.deepEqual(socket.sent.filter((m) => m.t === 'cast.show').map((m) => [m.url, m.type]), [['https://example.org/clip.mp4', 'video/mp4']]);
    await assert.rejects(boxes.castShow(box.id, { device: 'nest-1', bytes: PNG }), (e) => e.status === 400 && /speaker: a sound only/.test(e.message));
    await assert.rejects(boxes.castShow(box.id, { device: 'tv-1', url: 'file:///etc/passwd', type: 'image' }), { status: 400 });
    await assert.rejects(boxes.castShow(box.id, { device: 'tv-1', url: 'https://example.org/page', type: 'text/html' }), { status: 400 });
    await boxes.castShow(box.id, { device: 'nest-1', url: 'https://radio.example.org/live', type: 'audio' });
    assert.deepEqual(socket.sent.filter((m) => m.t === 'cast.show').map((m) => [m.device, m.type]), [['tv-1', 'video/mp4'], ['nest-1', 'audio/mpeg']]);
});

/* Through Tether (voicebox-cast-find, voicebox-cast): only where the box's right to cast was given -- asked at each call,
   refused before anything reaches the box. */
test('the connector: casting refused without its right, nothing sent; with it, the devices said with their kind, a file or an address cast', async () => {
    const { boxes, box, socket } = home(answering);
    let allowed = false; const askedFor = [];
    const c = voiceboxConnector(boxes, { mayCast: (id) => { askedFor.push(id); return allowed; } });
    const t = { config: { box: box.id } };
    await assert.rejects(c.run('voicebox.cast-find', t, {}), (e) => e.status === 403 && /Show and play elsewhere/.test(e.message) && /Access/.test(e.message));
    await assert.rejects(c.run('voicebox.cast', t, { device: 'tv-1', url: 'https://example.org/a.jpg', type: 'image' }), { status: 403 });
    assert.equal(socket.sent.filter((m) => /^cast\./.test(m.t)).length, 0, 'nothing reached the box');
    assert.deepEqual(askedFor, [box.id, box.id]);
    allowed = true;
    const found = await c.run('voicebox.cast-find', t, {});
    assert.match(found.text, /1 found:\n- Salon TV \(id tv-1\): screen, Chromecast, googlecast/);
    assert.match((await c.run('voicebox.cast', t, { device: 'tv-1', image: PNG.toString('base64') })).text, /Cast \(image\/png\)/);
    assert.match((await c.run('voicebox.cast', t, { device: 'tv-1', url: 'https://example.org/a.jpg', type: 'image' })).text, /Cast \(image\/jpeg\)/);
    const shows = socket.sent.filter((m) => m.t === 'cast.show');
    assert.match(shows[0].url, /\/c\/cast\//, 'a file: its one-item address');
    assert.equal(shows[1].url, 'https://example.org/a.jpg', 'an address: as it is');
    /* Its other verbs never ask the right to cast. */
    askedFor.length = 0; allowed = false;
    await c.run('voicebox.stop', t, {});
    assert.deepEqual(askedFor, []);
});
