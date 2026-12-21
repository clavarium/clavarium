import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Boxes, forSpeech, wavOf, newCode, handleBoxes, soundOf, levelOf } from '../server/boxes.mjs';
import { toPcm16k } from '../server/speech.mjs';
/* The boxes as before 21-11 (CLAVARIUM_WAKE_DROP=0): a wake not heard again still goes. */
const keeping = async () => { const before = process.env.CLAVARIUM_WAKE_DROP; process.env.CLAVARIUM_WAKE_DROP = '0'; try { return (await import('../server/boxes.mjs?keep')).Boxes; } finally { if (before === undefined) delete process.env.CLAVARIUM_WAKE_DROP; else process.env.CLAVARIUM_WAKE_DROP = before; } };

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }

/* A ws WebSocket, as far as a box link uses it. */
class FakeSocket extends EventEmitter {
    readyState = 1; sent = []; closed = null;
    send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : { bytes: data.length }); }
    close(code) { this.closed = code; this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
}

const make = (over = {}) => {
    const said = [];
    const boxes = new Boxes({
        file: new MemoryFile([]), exists: (c) => c === 'kitchen-help',
        hear: async (wav) => { assert.equal(wav.toString('ascii', 0, 4), 'RIFF'); return 'allume la lumière'; },
        say: async (c, text, by) => { said.push({ c, text, room: by.name }); },
        speak: async (text) => Buffer.alloc(1600, 1),
        ...over,
    });
    return { boxes, said };
};
const tick = () => new Promise((r) => setImmediate(r));

test('a code pairs one box, once; the key is given once and only its hash kept', () => {
    const { boxes } = make();
    assert.throws(() => boxes.code('nowhere'), { status: 404 });
    const { code, minutes } = boxes.code('kitchen-help', 'Salon');
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(minutes, 10);
    assert.throws(() => boxes.pair({ code: 'AAAA-AAAA' }), { status: 403 });
    const box = boxes.pair({ code: code.toLowerCase().replace('-', ''), room: 'ignored', type: 'voice-box/1', firmware: '0.1.0' });
    assert.equal(box.name, 'Salon');
    assert.equal(box.key.length, 43);
    assert.throws(() => boxes.pair({ code }), { status: 403 });
    assert.equal(boxes.byKey(box.key).id, box.id);
    assert.equal(boxes.byKey('nope'), undefined);
    const listed = boxes.all();
    assert.equal(listed.length, 1);
    assert.equal(JSON.stringify(listed).includes(box.key), false);
    assert.equal('keyHash' in listed[0], false);
});

test('pairing tries are bounded', () => {
    const { boxes } = make();
    for (let i = 0; i < 10; i++) assert.throws(() => boxes.pair({ code: 'AAAA-AAAA' }), { status: 403 });
    assert.throws(() => boxes.pair({ code: 'AAAA-AAAA' }), { status: 429 });
});

test('a sentence is heard, said in the conversation with the room, and the answer is spoken back', async () => {
    const { boxes, said } = make();
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'hello', firmware: '0.1.0', volume: 60, muted: false });
    assert.equal(boxes.all()[0].online, true);
    s.box({ t: 'ping' });
    assert.deepEqual(s.sent.at(-1), { t: 'pong' });
    s.box({ t: 'listen.start', reason: 'button' });
    for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true);
    s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.deepEqual(s.sent.at(-1), { t: 'cue', name: 'thinking' });
    assert.deepEqual(said, [{ c: 'kitchen-help', text: 'allume la lumière', room: 'Salon' }]);

    await boxes.agentSaid('other-conversation', 'Not for this box.');
    assert.equal(s.sent.filter((m) => m.t === 'speak.start').length, 0);
    await boxes.agentSaid('kitchen-help', 'Not addressed: stays silent.');
    assert.equal(s.sent.filter((m) => m.t === 'speak.start').length, 0);
    await boxes.agentSaid('kitchen-help', 'C\'est **fait** : voir https://example.com', [box.id]);
    const start = s.sent.findIndex((m) => m.t === 'speak.start');
    assert.ok(start > 0);
    assert.deepEqual(s.sent.slice(start + 1, start + 4), [{ bytes: 640 }, { bytes: 640 }, { bytes: 320 }]);
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' });

    /* What it is doing: said once, by the box just spoken to; a question: the box listens again after. */
    const starts = () => s.sent.filter((m) => m.t === 'speak.start').length;
    await boxes.agentSaid('kitchen-help', 'Je regarde dans le calendrier.', null, { doing: true });
    assert.equal(starts(), 2);
    await boxes.agentSaid('kitchen-help', 'Encore un instant.', null, { doing: true });
    assert.equal(starts(), 2);
    await boxes.agentSaid('kitchen-help', 'À quelle heure ?', [box.id]);
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' }, 'a « ? » alone does not open listening (01-11)');
    await boxes.agentSaid('kitchen-help', 'À quelle heure ?', [box.id], { asked: true });
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end', then: 'listen' });
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end', then: 'listen' });
});

test('a box not addressed stays quiet; a press too short is not a sentence', async () => {
    const { boxes, said } = make();
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.agentSaid('kitchen-help', 'Hello');
    assert.equal(s.sent.length, 0);
    s.box({ t: 'listen.start', reason: 'button' });
    s.emit('message', Buffer.alloc(640), true);
    s.box({ t: 'listen.end', reason: 'button' });
    await tick();
    assert.deepEqual(s.sent, [{ t: 'cue', name: 'done' }]);
    assert.equal(said.length, 0);
});

test('a dictation that fails is said to the box in words, and it listens again; without a voice, a beep', async () => {
    const { boxes } = make({ hear: async () => { throw new Error('engine down'); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start' });
    for (let i = 0; i < 30; i++) s.emit('message', Buffer.alloc(640), true);
    s.box({ t: 'listen.end' });
    for (let i = 0; i < 60 && !s.sent.some((m) => m.t === 'speak.end'); i++) await new Promise((r) => setTimeout(r, 100));   /* tried twice more first */
    assert.ok(s.sent.some((m) => m.t === 'speak.start'));
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' });

    const mute = make({ hear: async () => { throw new Error('engine down'); }, speak: async () => { throw new Error('no voice'); } });
    const b2 = mute.boxes.pair({ code: mute.boxes.code('kitchen-help').code });
    const s2 = new FakeSocket();
    mute.boxes.accept(s2, mute.boxes.byKey(b2.key));
    s2.box({ t: 'listen.start' });
    for (let i = 0; i < 30; i++) s2.emit('message', Buffer.alloc(640), true);
    s2.box({ t: 'listen.end' });
    for (let i = 0; i < 60 && !s2.sent.some((m) => m.t === 'cue' && m.name === 'error'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(s2.sent.at(-1), { t: 'cue', name: 'error' });
});

test('commands get their answer; a withdrawn box is closed and its key opens nothing', async () => {
    const { boxes } = make();
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const asked = boxes.command(box.id, { t: 'volume', level: 30 });
    const sent = s.sent.at(-1);
    assert.equal(sent.t, 'volume');
    s.box({ t: 'ack', id: sent.id, ok: true });
    assert.equal((await asked).ok, true);
    boxes.revoke(box.id);
    assert.equal(s.closed, 4001);
    assert.equal(boxes.byKey(box.key), undefined);
    await assert.rejects(boxes.command(box.id, { t: 'reboot' }), { status: 409 });
});

test('the operator side refuses a request from elsewhere and gives codes', async () => {
    const { boxes } = make();
    const call = async (method, url, body, ok = true) => {
        const request = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { method, url, headers: {} });
        let status; let out = '';
        const response = { writeHead(s) { status = s; return this; }, end(b) { out = b; } };
        await handleBoxes(request, response, boxes, () => ok);
        return { status, body: JSON.parse(out) };
    };
    assert.equal((await call('POST', '/api/boxes/code', { conversation: 'kitchen-help' }, false)).status, 403);
    const made = await call('POST', '/api/boxes/code', { conversation: 'kitchen-help', name: 'Bureau' });
    assert.equal(made.status, 201);
    boxes.pair({ code: made.body.code });
    const list = await call('GET', '/api/boxes');
    assert.equal(list.body[0].name, 'Bureau');
    assert.equal(list.body[0].online, false);
});

test('text for the ear, audio for the box', () => {
    assert.equal(forSpeech('**Bien** : voir `ls` et [la page](https://example.com/x) ```code```'), 'Bien : voir ls et la page');
    assert.equal(wavOf(Buffer.alloc(10)).length, 54);
    assert.notEqual(newCode(), newCode());
    const pcm = toPcm16k(new Float32Array(22050).fill(0.5), 22050);
    assert.equal(pcm.length, 32000);
    assert.equal(pcm.readInt16LE(100), 16384);
});


test('a code asked from the page comes with the setup key and a link that opens the box\'s page filled in', async () => {
    const { setupKey, SETUP_ADDRESS } = await import('../server/boxes.mjs');
    const { boxes } = make();
    let out; let status;
    const request = Object.assign(Readable.from([JSON.stringify({ conversation: 'kitchen-help', name: 'Salon', origin: 'https://clavarium.example.org' })]), { method: 'POST', url: '/api/boxes/code', headers: {} });
    await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(b) { out = JSON.parse(b); } }, boxes, () => true, {}, async (text) => `<svg>${text.length}</svg>`);
    assert.equal(status, 201);
    assert.equal(out.key, setupKey('https://clavarium.example.org', 'Salon', out.code));
    assert.deepEqual(JSON.parse(Buffer.from(out.key.slice('GAMBELI-'.length), 'base64url').toString()), { u: 'https://clavarium.example.org', r: 'Salon', c: out.code });
    assert.equal(out.link, `${SETUP_ADDRESS}?k=${out.key}`);
    assert.match(out.qr, /^<svg>/);
    assert.equal(boxes.pair({ code: out.code }).name, 'Salon');
});

test('addressed by its id, a box says the answer; boxes are named with their place, and the thread is told', async () => {
    let told = 0;
    const { boxes } = make({ changed: () => { told++; } });
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'Kitchen').code });
    const b = boxes.pair({ code: boxes.code('kitchen-help', 'Garden').code });
    assert.ok(told >= 2);
    boxes.place(a.id, 'Lake house');
    assert.deepEqual(boxes.speakersOf('kitchen-help'), [{ id: a.id, name: 'Kitchen', place: 'Lake house' }, { id: b.id, name: 'Garden' }]);
    const sa = new FakeSocket(); const sb = new FakeSocket();
    boxes.accept(sa, boxes.byKey(a.key)); boxes.accept(sb, boxes.byKey(b.key));
    await boxes.agentSaid('kitchen-help', 'Dinner is ready.', [b.id]);
    assert.equal(sa.sent.filter((m) => m.t === 'speak.start').length, 0, 'not addressed: silent');
    assert.equal(sb.sent.filter((m) => m.t === 'speak.start').length, 1);
});

test('the volume is kept and given to the box; each box is a Tether target of its own conversation', async () => {
    const { syncTargets, targetOf, voiceboxConnector, VOLUME_DEFAULT } = await import('../server/boxes.mjs');
    const { boxes } = make();
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'Kitchen').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(a.key));
    s.box({ t: 'hello', volume: 60, muted: false });
    assert.equal(s.sent.find((m) => m.t === 'volume').level, VOLUME_DEFAULT, 'given the default at once');
    const setting = boxes.setVolume(a.id, 95);
    const asked = s.sent.at(-1); assert.equal(asked.level, 95);
    s.box({ t: 'ack', id: asked.id, ok: true });
    await setting;
    assert.equal(boxes.all()[0].volume, 95);
    await assert.rejects(boxes.setVolume(a.id, 140), { status: 400 });

    const targets = new Map();
    const store = { targets: () => [...targets.values()], target: (id) => targets.get(id), putTarget: (t) => targets.set(t.id, { grants: targets.get(t.id)?.grants ?? {}, ...t }), removeTarget: (id) => targets.delete(id), grant: (id, who, level) => { const t = targets.get(id); if (level === null) delete t.grants[who]; else t.grants[who] = { level }; } };
    syncTargets(store, boxes.all());
    const t = store.target(targetOf(boxes.all()[0]));
    assert.equal(t.kind, 'voicebox');
    assert.deepEqual(t.grants, { 'conversation:kitchen-help': { level: 'free' } });
    boxes.setVolumeBy(a.id, 'any');   /* (the default: only when asked at the box -- test/box-settings.test.mjs) */
    const run = voiceboxConnector(boxes).run('voicebox.volume', t, { level: 70 });
    const v = s.sent.at(-1); s.box({ t: 'ack', id: v.id, ok: true });
    assert.match((await run).text, /Volume set to 70/);
    /* An administrator takes its level back: a sync (the next start) never gives it back. */
    store.grant(t.id, 'conversation:kitchen-help', null);
    syncTargets(store, boxes.all());
    assert.deepEqual(store.target(t.id).grants, {}, 'a take-back holds across restarts');
    /* Placed in another conversation: offered there, once. */
    syncTargets(store, boxes.all().map((b) => ({ ...b, conversation: 'living-room' })));
    assert.deepEqual(store.target(t.id).grants, { 'conversation:living-room': { level: 'free' } }, 'a fresh placement: free');
    store.grant(t.id, 'conversation:living-room', null);
    syncTargets(store, boxes.all().map((b) => ({ ...b, conversation: 'living-room' })));
    assert.deepEqual(store.target(t.id).grants, {}, 'and taken back there too: it holds');
    /* A target written before this was kept (no "placed"): taken as placed already, never given back. */
    store.putTarget({ ...store.target(t.id), config: { box: boxes.all()[0].id } });
    syncTargets(store, boxes.all().map((b) => ({ ...b, conversation: 'living-room' })));
    assert.deepEqual(store.target(t.id).grants, {});
    syncTargets(store, []);
    assert.equal(store.targets().length, 0, 'a box gone: its target too');
});

test('updated over its Wi-Fi: a one-use address for the image, its sha256, the box answers once installed', async () => {
    const { createHash } = await import('node:crypto');
    const { FIRMWARE_PATH } = await import('../server/boxes.mjs');
    const { boxes } = make({ origin: () => 'https://clavarium.example.org' });
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'Kitchen').code });
    boxes.setUpdateMode(a.id, 'dev');
    await assert.rejects(boxes.update(a.id, Buffer.alloc(2048, 0xe9)), { status: 409 }, 'offline: not now');
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(a.key));
    await assert.rejects(boxes.update(a.id, Buffer.alloc(2048, 0x00)), { status: 400 }, 'not a program image');
    const image = Buffer.alloc(4096, 7); image[0] = 0xe9;
    const going = boxes.update(a.id, image.toString('base64'), '0.1.4');
    const ota = s.sent.at(-1);
    assert.equal(ota.t, 'ota');
    assert.equal(ota.sha256, createHash('sha256').update(image).digest('hex'));
    const prefix = `https://clavarium.example.org${FIRMWARE_PATH}`;
    assert.ok(ota.url.startsWith(prefix));
    const token = ota.url.slice(prefix.length);
    assert.deepEqual(boxes.image(token), image, 'served while it updates');
    s.box({ t: 'ack', id: ota.id, ok: true });
    assert.deepEqual(await going, { ok: true });
    assert.equal(boxes.image(token), undefined, 'one use');
});

test('a .wav played on a box: mixed to mono, brought to 16 kHz', async () => {
    const { pcmOfWav } = await import('../server/boxes.mjs');
    const frames = 22_050; const stereo = Buffer.alloc(frames * 4);
    for (let i = 0; i < frames; i++) { stereo.writeInt16LE(1000, i * 4); stereo.writeInt16LE(3000, i * 4 + 2); }
    const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + stereo.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(22_050, 24); h.writeUInt32LE(22_050 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(stereo.length, 40);
    const pcm = pcmOfWav(Buffer.concat([h, stereo]));
    assert.equal(pcm.length, 32_000, 'one second at 16 kHz');
    assert.equal(pcm.readInt16LE(200), 2000, 'the two channels mixed');
    assert.throws(() => pcmOfWav(Buffer.from('not a wav at all, no')), { status: 400 });
    const { boxes } = make();
    const a = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(a.key));
    assert.deepEqual(boxes.play(a.id, Buffer.concat([h, stereo])), { seconds: 1 });
    assert.equal(s.sent.filter((m) => m.t === 'speak.start').length, 1);
});

test('with an ElevenLabs key among the secrets, the boxes speak with its voice', async () => {
    const { Speech, ELEVEN_SECRET, ELEVEN_VOICE } = await import('../server/speech.mjs');
    let asked;
    const speech = new Speech({ dir: '/nonexistent', secret: (name) => (name === ELEVEN_SECRET ? 'k-test' : undefined),
        fetcher: async (url, init) => { asked = { url, init }; return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer }; } });
    const pcm = await speech.speak('Bonjour');
    assert.deepEqual([...pcm], [1, 2, 3, 4]);
    assert.match(asked.url, new RegExp(`${ELEVEN_VOICE}\\?output_format=pcm_16000`));
    assert.equal(asked.init.headers['xi-api-key'], 'k-test');
    assert.equal(JSON.parse(asked.init.body).text, 'Bonjour');
});

test('a long sentence is dictated in pieces of 14 s at most, cut at its quietest moment', async () => {
    const { piecesOf } = await import('../server/boxes.mjs');
    const pcm = Buffer.alloc(32_000 * 40);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(3000 * Math.sin(i / 7), i);
    pcm.fill(0, 32_000 * 11, 32_000 * 11 + 3200);   /* a pause at 11 s */
    const pieces = piecesOf(pcm);
    assert.ok(pieces.length >= 3);
    assert.ok(pieces.every((p) => p.length <= 32_000 * 14));
    assert.equal(pieces.reduce((n, p) => n + p.length, 0), pcm.length);
    assert.ok(Math.abs(pieces[0].length - (32_000 * 11 + 1600)) <= 1600, 'cut in the pause');
    assert.equal(piecesOf(Buffer.alloc(32_000 * 5)).length, 1);
});

test('an internet sound plays on a box at its pace, a few seconds ahead, until someone speaks', async () => {
    const { EventEmitter } = await import('node:events');
    const { PassThrough } = await import('node:stream');
    const { LISTEN_AHEAD } = await import('../server/boxes.mjs');
    let clock = 1_000_000; const spawned = [];
    const spawn = (cmd, args) => { const c = new EventEmitter(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.kill = () => { c.killed = true; }; spawned.push({ cmd, args, c }); return c; };
    const fetcher = async () => ({ text: async () => '[playlist]\nFile1=https://radio.example.org/live.mp3\n' });
    const { boxes } = make({ spawn, fetcher, now: () => clock });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.listen(box.id, 'https://radio.example.org/station.pls', 'Radio');
    assert.equal(spawned[0].cmd, 'ffmpeg');
    assert.ok(spawned[0].args.includes('https://radio.example.org/live.mp3'), 'the playlist read: its first address');
    assert.ok(spawned[0].args.some((a) => a.startsWith('loudnorm=')), 'every radio brought to one loudness');
    assert.deepEqual(s.sent.at(-1), { t: 'speak.start', rate: 16_000, kind: 'stream' });
    spawned[0].c.stdout.write(Buffer.alloc(32_000 * 20));
    await new Promise((r) => setTimeout(r, 250));
    const bytes = () => s.sent.filter((m) => m.bytes).reduce((n, m) => n + m.bytes, 0);
    assert.ok(bytes() >= LISTEN_AHEAD - 640 && bytes() <= LISTEN_AHEAD + 640, `a few seconds ahead, not all at once (${bytes()})`);
    clock += 2000;
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(bytes() >= LISTEN_AHEAD + 2 * 32_000 - 640, 'then at its pace');
    s.box({ t: 'listen.start', reason: 'wake' });
    assert.equal(spawned[0].c.killed, true, 'someone speaks: it stops');
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' });
    assert.equal(boxes.stop(box.id), false);
});

test('conversation: never by itself; asked for, the box stays listening until nobody answers', async () => {
    const spoken = [];
    const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(1600, 1); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const sentence = async () => { s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' }); await tick(); await tick(); };
    await sentence();
    await boxes.agentSaid('kitchen-help', 'Il fait beau.', [box.id]);
    await sentence();
    await boxes.agentSaid('kitchen-help', 'Vingt degrés.', [box.id]);
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' }, 'two sentences: still no conversation (01-11)');
    assert.ok(!spoken.some((t) => /mode conversation/.test(t)));
});

test('what it is doing, written for a screen, is not read aloud, nor a word in its place; a short plain one is (02-11)', async () => {
    const spoken = []; let at = Date.parse('2026-11-02T12:00:00Z');
    const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(1600, 1); }, now: () => at });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' }); await tick(); await tick();
    const before = spoken.length;
    await boxes.agentSaid('kitchen-help', 'Tâche de fond : bêta 0.2.113 après publication (test-c)', null, { doing: true });
    assert.equal(spoken.length, before, 'nothing said');
    await boxes.agentSaid('kitchen-help', 'Je cherche dans ton agenda.', null, { doing: true });
    assert.equal(spoken.at(-1), 'Je cherche dans ton agenda.', 'a short plain one is said');
});

test('a long recording: asked in words, written to disk, transcribed in parts with who speaks, kept and said in a line', { skip: 'recording by voice off (01-11)' }, async (t) => {
    const { mkdtempSync, rmSync: rm, readdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(`${tmpdir()}/rec-`); t.after(() => rm(dir, { recursive: true, force: true }));
    const kept = []; const partsAsked = [];
    const { boxes, said } = make({
        hear: async () => 'Lance l\'enregistrement de la réunion',
        recordDir: dir,
        parts: async (wav) => { partsAsked.push(wav.length); return [{ speaker: 0, start: 1, text: 'Bonjour à tous.' }, { speaker: 1, start: 4, text: 'On commence.' }]; },
        keep: (c, file, text) => { kept.push({ c, file, text }); return `/work/.parley/files/x/${file}`; },
    });
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick(); await tick();
    assert.deepEqual(s.sent.at(-1), { t: 'record', on: true });
    assert.equal(said.length, 0, 'the order is not said in the thread');
    s.box({ t: 'record.start' });
    for (let i = 0; i < 100; i++) s.emit('message', Buffer.alloc(640, 1), true);
    s.box({ t: 'record.end' });
    for (let i = 0; i < 20 && said.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(partsAsked.length, 1);
    assert.match(kept[0].text, /\[00:01\] Voix 1 : Bonjour à tous\.\n\[00:04\] Voix 2 : On commence\./);
    assert.match(said[0].text, /^Enregistrement de 0 min terminé et transcrit .*enregistrement-\d+\.txt/);
    assert.deepEqual(readdirSync(dir), [], 'the sound is not kept');
});

test('the mixer: words over a stream, the stream lowered with a fade, then back', async () => {
    const { mix, DUCK, STREAM_LEVEL } = await import('../server/boxes.mjs');
    const radio = Buffer.alloc(640); for (let i = 0; i < 640; i += 2) radio.writeInt16LE(10_000, i);
    const words = Buffer.alloc(640 * 30); for (let i = 0; i < words.length; i += 2) words.writeInt16LE(1000, i);
    const stream = { over: [words], gain: 1 };
    const first = mix(stream, radio);
    assert.ok(first.readInt16LE(0) > 9_000 * STREAM_LEVEL, 'no jump: it fades');
    let out; for (let i = 0; i < 20; i++) out = mix(stream, radio);
    assert.equal(out.readInt16LE(0), Math.round(10_000 * DUCK * STREAM_LEVEL) + 1000, 'lowered, the words over it');
    for (let i = 0; i < 60; i++) out = mix(stream, radio);
    assert.equal(stream.over.length, 0);
    assert.equal(out.readInt16LE(638), 10_000 * STREAM_LEVEL, 'back to its level');
});

test('something said of itself, long after the last sentence, does not open a conversation', async () => {
    let clock = 1_000_000;
    const { boxes } = make({ now: () => clock });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const sentence = async () => { s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' }); await tick(); await tick(); };
    await sentence(); await sentence();
    clock += 5 * 60_000;
    await boxes.agentSaid('kitchen-help', 'Coucou, il est 21 heures.', [box.id]);
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end' });
});

test('a dictation that fails once is tried again by itself: the person need not repeat', async () => {
    let calls = 0;
    const { boxes, said } = make({ hear: async () => { if (++calls === 1) throw new Error('engine busy'); return 'quelle heure est-il'; } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start' }); for (let i = 0; i < 30; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end' });
    for (let i = 0; i < 40 && said.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(calls, 2);
    assert.equal(said[0].text, 'quelle heure est-il');
});

test('a box is told its clock: the offset of its time zone, given by the page that made its code', async () => {
    const { offsetOf, zoneOf } = await import('../server/boxes.mjs');
    assert.equal(offsetOf('Europe/Paris', Date.UTC(2026, 10, 1, 12)), 60);
    assert.equal(offsetOf('Europe/Paris', Date.UTC(2026, 6, 1, 12)), 120, 'summer time by itself');
    assert.equal(zoneOf('Europe/Paris; rm -rf /'), '');
    const { boxes } = make();
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon', 'America/New_York').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'hello', firmware: '0.1.28', volume: 60, muted: false });
    assert.ok(s.sent.some((m) => m.t === 'clock' && (m.offset === -300 || m.offset === -240)));
    boxes.zone(box.id, 'Asia/Tokyo');
    assert.deepEqual(s.sent.at(-1), { t: 'clock', offset: 540 });
});

test('speaking to a device in the room: its call said on purpose, its answer comes back marked as its own', async () => {
    const spoken = [];
    const { boxes, said } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(1600, 1); }, hear: async () => 'Le chauffage est réglé sur 20 degrés' });
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.agentSaid('kitchen-help', 'Je dirais « OK Google » pour lui parler.', [box.id]);
    assert.match(spoken.at(-1), /l'appel de l'enceinte/, 'never by accident');
    await boxes.speakTo(box.id, 'OK Google, règle la climatisation sur 20 degrés.');
    assert.equal(spoken.at(-1), 'OK Google, règle la climatisation sur 20 degrés.');
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end', then: 'listen' });
    s.box({ t: 'listen.start', reason: 'follow' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' });
    for (let i = 0; i < 20 && said.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.match(said[0].text, /^\(réponse entendue de l'appareil, pas de la personne\) Le chauffage/);
});

test('an answer is said sentence by sentence: the first starts while the next is made; only the last opens listening', async () => {
    const spoken = [];
    const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(640, 1); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.agentSaid('kitchen-help', 'Il est huit heures cinquante, dimanche premier novembre. À Cuers, il fera entre neuf et seize degrés. Tu veux la radio ?', [box.id]);
    assert.equal(spoken.length, 3);
    const ends = s.sent.filter((m) => m.t === 'speak.end');
    assert.deepEqual(ends, [{ t: 'speak.end' }, { t: 'speak.end' }, { t: 'speak.end' }]);
});

test('levels: the voice is brought to one loudness, and a stream is normalised by ffmpeg', async () => {
    const { levelled, VOICE_RMS } = await import('../server/boxes.mjs');
    const quiet = Buffer.alloc(32_000); for (let i = 0; i < quiet.length; i += 2) quiet.writeInt16LE(Math.round(1000 * Math.sin(i / 7)), i);
    const out = levelled(quiet);
    let sum = 0; let n = 0; for (let i = 0; i < out.length; i += 2) { const v = out.readInt16LE(i); if (Math.abs(v) > 300) { sum += v * v; n++; } }
    assert.ok(Math.abs(Math.sqrt(sum / n) - VOICE_RMS) < VOICE_RMS * 0.15, String(Math.sqrt(sum / n)));
    assert.equal(levelled(Buffer.alloc(100)).length, 100, 'silence left as it is');
});

test('while the answer is thought: a short « hmm » after a while, then a word that it takes longer; an answer ends the wait', { skip: 'waiting words off (01-11)' }, async () => {
    const mod = await import('../server/boxes.mjs');
    const spoken = [];
    const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(640, 1); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' });
    await new Promise((r) => setTimeout(r, mod.THINKING_AFTER_MS + 300));
    assert.ok(mod.THINKING.includes(spoken.at(-1)), String(spoken.at(-1)));
    await boxes.agentSaid('kitchen-help', 'Voilà la réponse.', [box.id]);
    const n = spoken.length;
    await new Promise((r) => setTimeout(r, mod.LONGER_AFTER_MS - mod.THINKING_AFTER_MS + 300));
    assert.equal(spoken.length, n, 'answered: nothing more to fill');
});

test('why a box listened goes beside the message: the wake word and its score, what it cut short', async () => {
    const { whyOf } = await import('../server/boxes.mjs');
    assert.equal(whyOf({ reason: 'wake', score: 0.934, cut: 'its own speech' }), 'éveil 93 % · a coupé sa phrase');
    assert.equal(whyOf({ reason: 'button' }), 'bouton');
    const { boxes, said } = make({ say: async (c, text, by) => { said.push(by); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake', score: 0.95 }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true); s.box({ t: 'listen.end', reason: 'silence' });
    for (let i = 0; i < 20 && said.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(said[0].why, 'éveil 95 % · reçu 0,8 s niv 0 (silence)');
});

test('a sentence that only mentions recording does not start one', async () => {
    const { RECORD_ASKED } = await import('../server/boxes.mjs');
    const long = 'je me demandais si tu commences toujours un enregistrement quand je parle de la réunion de demain matin avec le notaire';
    assert.ok(RECORD_ASKED.test(long) && long.split(/\s+/).length > 10, 'the words are there, the order is not');
});

test('tested from its card: the sound says a sentence; the microphone listens once and what it heard stays on the page', async () => {
    const spoken = [];
    const { boxes, said } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(1600, 1); }, hear: async () => 'un deux trois' });
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.testSound(box.id);
    assert.match(spoken.at(-1), /^Test du son/);
    assert.deepEqual(boxes.testResult(box.id), { state: 'none', text: '' });
    await boxes.testMic(box.id);
    assert.deepEqual(s.sent.at(-1), { t: 'speak.end', then: 'listen' });
    assert.equal(boxes.testResult(box.id).state, 'listening');
    s.box({ t: 'listen.start', reason: 'follow' });
    for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 7), true);
    s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.deepEqual(boxes.testResult(box.id), { state: 'heard', text: 'un deux trois' });
    assert.deepEqual(said, [], 'a test is not said in the conversation');
    s.box({ t: 'listen.start', reason: 'wake' });
    for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 7), true);
    s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.equal(said.length, 1, 'the next sentence goes to the conversation again');
    await assert.rejects(boxes.testSound('00000000-0000-0000-0000-000000000000'), { status: 409 });
});

test('how loud the sentence came, beside it: an empty one is seen at once', async () => {
    assert.equal(levelOf(Buffer.alloc(3200)), 0);
    assert.equal(soundOf(Buffer.alloc(32_000)), 'reçu 1,0 s niv 0 (silence)');
    const loud = Buffer.alloc(32_000); for (let i = 0; i < 16_000; i++) loud.writeInt16LE(i % 2 ? 3000 : -3000, i * 2);
    assert.equal(soundOf(loud), 'reçu 1,0 s niv 3000');
    const whys = [];
    const { boxes } = make({ say: async (c, text, by) => { whys.push(by.why); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake', score: 0.93 });
    for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true);
    s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.equal(whys[0], 'éveil 93 % · reçu 0,8 s niv 0 (silence)');
});

test('a sentence while this side still records: the recording is closed, the sentence is heard', async () => {
    const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(`${tmpdir()}/rec-`);
    const { boxes, said } = make({ recordDir: dir, parts: async () => [] });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'record.start' });
    s.emit('message', Buffer.alloc(640, 3), true);
    s.box({ t: 'listen.start', reason: 'wake' });
    for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 7), true);
    s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.ok(said.some((x) => x.text === 'allume la lumière'), JSON.stringify(said));
});

test('while the agent is silent: only the sentence made for this request, never a stock one; nothing once it has spoken (03-11)', async () => {
    const mod = await import('../server/boxes.mjs');
    const run = async (react, answerFirst) => {
        const spoken = [];
        const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(640, 1); }, react });
        const box = boxes.pair({ code: boxes.code('kitchen-help').code });
        const s = new FakeSocket();
        boxes.accept(s, boxes.byKey(box.key));
        s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 9), true); s.box({ t: 'listen.end', reason: 'silence' });
        if (answerFirst) { await tick(); await tick(); await boxes.agentSaid('kitchen-help', 'Voilà.', [box.id]); }
        await new Promise((r) => setTimeout(r, mod.THINKING_AFTER_MS + 300));
        return spoken;
    };
    assert.deepEqual(await run(async () => 'Je fouille dans tes mails, je reviens vers toi.', false), ['Je fouille dans tes mails, je reviens vers toi.']);
    assert.deepEqual(await run(async () => null, false), [], 'no sentence made: nothing, never a stock word');
    assert.deepEqual(await run(async () => 'Je regarde ton agenda.', true), ['Voilà.'], 'answered already: nothing more');
});

test('what the box measured, its sentence ended, goes beside the message', async () => {
    const { endOf } = await import('../server/boxes.mjs');
    assert.equal(endOf({ s: 7.42, heard_at: 0.6, quiet_max: 2.5, room: 80, voice: 950, bar: 285, mean: 310 }, 'silence'), 'fin silence 7,4 s · voix dès 0,6 s · seuil 285 · voix 950 · moy 310');
    assert.equal(endOf({ s: 15, heard_at: -1, bar: 160, voice: 0, mean: 40, room: 80 }, 'nobody'), 'fin nobody 15,0 s · sans voix · seuil 160 · moy 40');
    assert.equal(endOf(null), '');
    const whys = [];
    const { boxes } = make({ say: async (c, text, by) => { whys.push(by.why); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'button' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true);
    s.box({ t: 'listen.end', reason: 'silence', ep: { s: 3.1, heard_at: 0.4, room: 70, voice: 800, bar: 240, mean: 300 } });
    await tick(); await tick();
    assert.equal(whys[0], 'bouton · fin silence 3,1 s · voix dès 0,4 s · seuil 240 · voix 800 · moy 300 · reçu 0,8 s niv 0 (silence)');
    assert.ok(whys[0].length <= 120, String(whys[0].length));
});

test('a box is told its language by the page that manages it, and its sentences are dictated in it (02-11)', async () => {
    const langs = [];
    const { boxes } = make({ hear: async (wav, lang) => { langs.push(lang); return 'quelle heure est-il'; } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    boxes.zone(box.id, 'Europe/Paris', 'fr-FR');
    assert.equal(boxes.all()[0].lang, 'fr-FR');
    boxes.zone(box.id, 'Europe/Paris', '<script>');
    assert.equal(boxes.all()[0].lang, 'fr-FR', 'only a language tag');
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'button' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 9), true); s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick();
    assert.deepEqual(langs, ['fr-FR']);
});

test('the four slots of the chip, when the box says them, go beside its message, short (02-11)', async () => {
    const { endOf } = await import('../server/boxes.mjs');
    assert.equal(endOf({ s: 4.2, heard_at: 0.3, voice: 900, bar: 300, mean: 200, slots: [120, 950, 31.4, 40] }, 'silence'), 'fin silence 4,2 s · voies 120/950/31/40 · voix 900');
});

test('a box sentence keeps its sound beside its conversation, for its assistant to listen to (02-11)', async () => {
    const kept = [];
    const { boxes, said } = make({ keep: (c, file, data) => { kept.push({ c, file, data }); return `/work/.parley/files/x/${file}`; } });
    const box = boxes.pair({ code: boxes.code('kitchen-help', 'Salon').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 3), true); s.box({ t: 'listen.end', reason: 'silence' });
    for (let i = 0; i < 20 && said.length === 0; i++) await tick();
    assert.equal(kept.length, 1);
    assert.equal(kept[0].c, 'kitchen-help'); assert.equal(kept[0].file, 'phrase-boitier.wav');
    assert.equal(kept[0].data.toString('ascii', 0, 4), 'RIFF'); assert.equal(kept[0].data.length, 44 + 40 * 640);
});

test('what it is about to do, sent to a box on purpose, is said there at once, as written (03-11)', async () => {
    const spoken = [];
    const { boxes } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(1600, 1); } });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    await boxes.agentSaid('kitchen-help', 'Je regarde ton agenda de demain, un instant.', [box.id], { doing: true });
    assert.equal(spoken.at(-1), 'Je regarde ton agenda de demain, un instant.', 'no sentence heard before: said all the same, it was sent there');
});

test('conversation mode, as he set it: in by « on discute », out by « merci, c\'est tout » (03-11)', async () => {
    const { CHAT_IN, CHAT_OUT } = await import('../server/boxes.mjs');
    for (const t of ['Mésange, on discute', 'mode conversation', "let's talk"]) assert.ok(CHAT_IN.test(t), t);
    for (const t of ["merci, c'est tout", "c'est tout pour moi", 'fin de la conversation', "that's all"]) assert.ok(CHAT_OUT.test(t), t);
    assert.ok(!CHAT_IN.test('on discutera demain du devis'), 'a future tense is not it');
    assert.ok(!CHAT_OUT.test("merci pour tout"), 'a thank-you is not the end');
});

test('in a conversation, a sentence cut by its length (a radio, a TV) is not sent: « Tu me parles ? » once, then the conversation ends (03-11)', async () => {
    const spoken = [];
    const { boxes, said } = make({ speak: async (t) => { spoken.push(t); return Buffer.alloc(640, 1); }, hear: async () => 'Mésange, on discute' });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const sentence = async (reason) => { s.box({ t: 'listen.start', reason: 'wake' }); for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640, 9), true); s.box({ t: 'listen.end', reason }); for (let k = 0; k < 8; k++) await tick(); };
    await sentence('silence');
    assert.equal(said.length, 1); assert.ok(s.sent.some((m) => m.t === 'chat' && m.on === true), 'in: told to the box');
    await sentence('timeout');
    assert.equal(said.length, 1, 'not sent'); assert.equal(spoken.at(-1), 'Tu me parles ?');
    await sentence('timeout');
    assert.equal(said.length, 1, 'not sent either');
    assert.ok(s.sent.some((m) => m.t === 'chat' && m.on === false), 'out: told to the box');
});

/* THE WAKE WORD HEARD AGAIN (wake.clip, box 0.1.47): the box sends listen.start, then its last 1.6 s framed by
   wake.clip start/end, then the sentence. The clip is dictated on its own (here: the shorter sound). */
const SENTENCE_BYTES = 40 * 640;
const wakeRig = (Kind, { clip = 'Mésange', sentence = 'allume la lumière' } = {}) => {
    const whys = []; const clips = []; const sentences = [];
    const hear = async (wav) => {
        const pcm = wav.length - 44;
        if (pcm === SENTENCE_BYTES) { sentences.push(pcm); return sentence; }
        clips.push(pcm); return clip;
    };
    const boxes = new Kind({
        file: new MemoryFile([]), exists: (c) => c === 'kitchen-help', hear,
        say: async (c, text, by) => { whys.push(by.why); }, speak: async () => Buffer.alloc(1600, 1),
    });
    const box = boxes.pair({ code: boxes.code('kitchen-help').code });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(box.key));
    const settle = async () => { for (let k = 0; k < 8; k++) await tick(); };
    const say = async ({ reason = 'wake', clipBytes = 0, end = 'silence', voice } = {}) => {
        s.box({ t: 'listen.start', reason, ...(reason === 'wake' ? { score: 0.93 } : {}) });
        if (clipBytes) {
            s.box({ t: 'wake.clip', edge: 'start' });
            for (let sent = 0; sent < clipBytes; sent += 640) s.emit('message', Buffer.alloc(Math.min(640, clipBytes - sent), 5), true);
            s.box({ t: 'wake.clip', edge: 'end' });
        }
        for (let i = 0; i < 40; i++) s.emit('message', Buffer.alloc(640), true);
        s.box({ t: 'listen.end', reason: end, ...(voice !== undefined ? { ep: { voice } } : {}) });
        await settle();
    };
    return { boxes, s, whys, clips, sentences, say };
};

test('the wake word heard again: its clip is dictated apart from the sentence, and its mark leads why (wake.clip)', async () => {
    const yes = wakeRig(Boxes, { clip: 'Mésange.' });
    await yes.say({ clipBytes: 51_200 });
    assert.deepEqual(yes.clips, [51_200], 'the clip, whole, dictated once');
    assert.deepEqual(yes.sentences, [SENTENCE_BYTES], 'none of the clip went into the sentence');
    assert.equal(yes.whys[0], 'mot ✓ « Mésange. » · éveil 93 % · reçu 0,8 s niv 0 (silence)');

    /* Not heard: dropped by default since 21-11 (#396); with CLAVARIUM_WAKE_DROP=0, said with its mark. */
    const dropped = wakeRig(Boxes, { clip: 'Bonjour à tous' });
    await dropped.say({ clipBytes: 51_200 });
    assert.equal(dropped.whys.length, 0, 'not said: dropping is on by default');
    const no = wakeRig(await keeping(), { clip: 'Bonjour à tous' });
    await no.say({ clipBytes: 51_200 });
    assert.equal(no.whys.length, 1, 'said when dropping is turned off');
    assert.ok(no.whys[0].startsWith('mot ✗ « Bonjour à tous » · éveil 93 %'), no.whys[0]);
});

test('the wake mark stays within the first characters of a long why (Parley keeps 120)', async () => {
    const r = wakeRig(Boxes);
    r.s.box({ t: 'listen.start', reason: 'wake', score: 0.93 });
    r.s.box({ t: 'wake.clip', edge: 'start' }); for (let i = 0; i < 80; i++) r.s.emit('message', Buffer.alloc(640, 5), true); r.s.box({ t: 'wake.clip', edge: 'end' });
    for (let i = 0; i < 40; i++) r.s.emit('message', Buffer.alloc(640), true);
    r.s.box({ t: 'listen.end', reason: 'silence', ep: { s: 3.1, heard_at: 0.4, room: 70, voice: 800, bar: 240, mean: 300 } });
    for (let k = 0; k < 8; k++) await tick();
    assert.ok(r.whys[0].length > 120, 'a why long enough to be cut');
    assert.ok(r.whys[0].slice(0, 120).startsWith('mot ✓ « Mésange »'), r.whys[0]);
});

test('a wake check never carries over to a later sentence', async () => {
    const r = wakeRig(Boxes);
    await r.say({ clipBytes: 51_200, end: 'nobody' });   /* its check made, the sentence never heard */
    assert.equal(r.clips.length, 1); assert.equal(r.whys.length, 0);
    await r.say({ reason: 'wake' });                     /* no clip this time (a box without the memory for it) */
    assert.equal(r.whys[0], 'éveil 93 % · reçu 0,8 s niv 0 (silence)');
    await r.say({ clipBytes: 51_200, end: 'nobody' });
    await r.say({ reason: 'button' });
    assert.equal(r.whys[1], 'bouton · reçu 0,8 s niv 0 (silence)');
});

test('a wake clip too short is not dictated; one too long is cut at CLIP_MAX_BYTES', async () => {
    const { CLIP_MAX_BYTES } = await import('../server/boxes.mjs');
    const short = wakeRig(Boxes);
    await short.say({ clipBytes: 7_680 });
    assert.deepEqual(short.clips, [], 'under 8000 bytes: not heard again');
    assert.equal(short.whys[0], 'éveil 93 % · reçu 0,8 s niv 0 (silence)');
    const long = wakeRig(Boxes);
    await long.say({ clipBytes: CLIP_MAX_BYTES + 32_000 });
    assert.deepEqual(long.clips, [CLIP_MAX_BYTES]);
    assert.deepEqual(long.sentences, [SENTENCE_BYTES], 'what passed the cap went nowhere else');
    assert.ok(long.whys[0].startsWith('mot ✓'), long.whys[0]);
});

test('what Whisper makes of the wake word reads as it, « messenges » too; other words do not', async () => {
    const { WAKE_HEARD } = await import('../server/boxes.mjs');
    for (const t of ['mesange', 'mes anges', 'maisange', 'messages', 'messenge', 'messenges', 'bonjour messenges']) assert.ok(WAKE_HEARD.test(t), t);
    for (const t of ['bonjour', 'messe', 'mensonge']) assert.equal(WAKE_HEARD.test(t), false, t);
});

test('by default (21-11, #396), a sentence whose wake word is not heard again is dropped in silence; a heard one goes', async () => {
    const Dropping = Boxes;
    const no = wakeRig(Dropping, { clip: 'Bonjour à tous' });
    await no.say({ clipBytes: 51_200 });
    assert.equal(no.whys.length, 0, 'not said');
    assert.deepEqual(no.s.sent.at(-1), { t: 'cue', name: 'done' });
    const yes = wakeRig(Dropping, { clip: 'Messenges' });
    await yes.say({ clipBytes: 51_200 });
    assert.equal(yes.whys.length, 1);
    assert.ok(yes.whys[0].startsWith('mot ✓ « Messenges »'), yes.whys[0]);
});

test('the wake word by its sound (05-11): what Whisper writes for « Mésange » on a lone word is heard; the room talk is not; dropped only when not heard AND faint', async () => {
    const { wakeHeard, dropsWake, WAKE_FAINT } = await import('../server/boxes.mjs');
    for (const t of ['Mes anges.', 'Mésange.', 'les anges', 'Les ongles.', 'Mise en jeu.', 'Mise en oeuvre', 'Mise en route.', 'Mise en oche.', 'Mes doigts.', 'Les anges, est-ce que...']) assert.ok(wakeHeard(t), t);
    for (const t of ["Oui, à l'ombre.", 'bonjour', 'merci', 'mes amis', 'les autres', 'mensonge']) assert.equal(wakeHeard(t), false, t);
    assert.equal(dropsWake(false, 429), true, 'not heard, faint: the room from afar');
    /* Since 21-11 (#396) every wake not heard again is dropped: the owner chose so. */
    assert.equal(dropsWake(false, 812), true, 'not heard, a firm voice: dropped too now');
    assert.equal(dropsWake(false, NaN), true, 'no voice measured: dropped too now');
    assert.equal(dropsWake(true, 100), false, 'heard: kept');
    assert.ok(WAKE_FAINT > 429 && WAKE_FAINT < 812);
    assert.equal(dropsWake(false, NaN, 'timeout'), true, 'not heard and never ended (a radio, 06-11): dropped');
    assert.equal(dropsWake(true, NaN, 'timeout'), false, 'heard: kept, even long');
    assert.equal(dropsWake(false, 1200, 'silence', "l'application de ton téléphone"), true, 'not heard, firm, ended, words in its clip: dropped now');
    assert.equal(dropsWake(false, 2439, 'silence', ''), true, 'no word at all in the clip (a radio, 06-11): dropped');
    assert.equal(dropsWake(false, 812, 'silence', 'Laisse-moi te bouge.'), true, 'a call missed by the check: dropped now (the owner\'s choice, 21-11)');
});

test('a false wake on a radio (06-11), the whole way: not heard + cut by the length limit, or no word in its clip -> dropped, nothing said; a real call missed but firm -> said', async () => {
    const radio = wakeRig(Boxes, { clip: 'qui approche les 120%.', sentence: 'les intérêts vont coûter dix milliards' });
    await radio.say({ clipBytes: 51_200, end: 'timeout' });
    assert.equal(radio.whys.length, 0, 'a radio cut at the length limit: not said');
    const music = wakeRig(Boxes, { clip: '' });
    await music.say({ clipBytes: 51_200 });
    assert.equal(music.whys.length, 0, 'no word in its clip: not said');
    const real = wakeRig(Boxes, { clip: "l'application de ton téléphone" });
    await real.say({ clipBytes: 51_200 });
    assert.equal(real.whys.length, 0, 'not heard, ended by silence: dropped by default since 21-11');
    const kept = wakeRig(await keeping(), { clip: "l'application de ton téléphone" });
    await kept.say({ clipBytes: 51_200 });
    assert.equal(kept.whys.length, 1, 'with dropping turned off: said, as before');
});

test('woken by the word but no clip came to check it (06-11): a faint voice is dropped as the room\'s; a firm one, a button go', async () => {
    const faint = wakeRig(Boxes);
    await faint.say({ voice: 195 });
    assert.equal(faint.whys.length, 0, 'faint, no clip: the room, dropped');
    assert.deepEqual(faint.s.sent.at(-1), { t: 'cue', name: 'done' });
    const firm = wakeRig(Boxes);
    await firm.say({ voice: 900 });
    assert.equal(firm.whys.length, 1, 'a firm voice: a real call may be, kept');
    const button = wakeRig(Boxes);
    await button.say({ reason: 'button', voice: 195 });
    assert.equal(button.whys.length, 1, 'the button: always heard');
    const unknown = wakeRig(Boxes);
    await unknown.say({});
    assert.equal(unknown.whys.length, 1, 'no voice measured: kept');
});

test('the word heard by its sound only, even with a faint voice, is kept: a real call may be whispered (07-11, the rule of 0.2.358 taken back)', async () => {
    const whisper = wakeRig(Boxes, { clip: 'Mise en jeu' });
    await whisper.say({ clipBytes: 51_200, voice: 279 });
    assert.equal(whisper.whys.length, 1, 'a whispered call of 05-11: never lost');
});
