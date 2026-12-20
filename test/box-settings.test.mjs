/* THE VOICE BOX'S SETTINGS (#683, 20-12): what is kept per box -- its voice and pace, its volume and its night volume, its
   wake word, its language, the devices its AI may cast to -- what is sent to the box, and who may change what.
   Voice: per box (a box moved to another conversation keeps it). Volume: one, and a softer one by night. The AI sets the
   volume only when asked at the box. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Boxes, handleBoxes, voiceboxConnector, VOLUME_DEFAULT, isNight } from '../server/boxes.mjs';
import { voiceSpec, VOICE_CHOICES } from '../server/speech.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = [];
    send(data) { this.sent.push(typeof data === 'string' ? JSON.parse(data) : { bytes: data.length }); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
}
const tick = () => new Promise((r) => setImmediate(r));
const NOON = Date.parse('2026-12-20T12:00:00Z'); const MIDNIGHT = Date.parse('2026-12-20T23:30:00Z');

function make(over = {}) {
    const spoken = []; const heard = []; const said = []; const clock = { now: NOON };
    const boxes = new Boxes({
        file: new MemoryFile([]), exists: (c) => ['kitchen-help', 'papa'].includes(c), now: () => clock.now, origin: () => 'https://clav.example.com',
        hear: async (wav, lang, how) => { heard.push({ lang, how }); return 'allume la lumière'; },
        say: async (c, text) => { said.push({ c, text }); },
        speak: async (text, how) => { spoken.push({ text, how }); return Buffer.alloc(1600, 1); },
        ...over,
    });
    return { boxes, spoken, heard, said, clock };
}
function online(boxes, name = 'Salon', conversation = 'kitchen-help', firmware = '0.1.54') {
    const b = boxes.pair({ code: boxes.code(conversation, name, 'UTC').code, firmware });
    const s = new FakeSocket();
    boxes.accept(s, boxes.byKey(b.key));
    s.box({ t: 'hello', firmware, volume: 60, muted: false, model: 'builtin', cutoff: 0.94 });
    return { id: b.id, s };
}
const ack = (s, ok = true, detail) => { const m = s.sent.at(-1); s.box({ t: 'ack', id: m.id, ok, ...(detail ? { detail } : {}) }); return m; };

/* ---------- VOICE: per box ---------- */
test('the voice and the pace are kept per box, with a default, refused when unknown', () => {
    const { boxes } = make();
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'A').code });
    const b = boxes.pair({ code: boxes.code('papa', 'B').code });
    assert.deepEqual([boxes.all()[0].voice, boxes.all()[0].pace], ['calm-f', 'normal']);
    boxes.setVoice(a.id, { voice: 'calm-m', pace: 'slow' });
    const list = boxes.all();
    assert.deepEqual([list[0].voice, list[0].pace], ['calm-m', 'slow']);
    assert.deepEqual([list[1].voice, list[1].pace], ['calm-f', 'normal'], 'the other box keeps its own');
    assert.throws(() => boxes.setVoice(a.id, { voice: 'robot' }), { status: 400 });
    assert.throws(() => boxes.setVoice(a.id, { pace: 'fast' }), { status: 400 });
    assert.throws(() => boxes.setVoice('00000000-0000-4000-8000-000000000000', { voice: 'calm-f' }), { status: 404 });
    boxes.setVoice(a.id, { pace: 'normal' });
    assert.deepEqual([boxes.all()[0].voice, boxes.all()[0].pace], ['calm-m', 'normal'], 'one part alone changes only that part');
    void b;
});

test('a box moved to another conversation keeps its voice', () => {
    const { boxes } = make();
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'A').code });
    boxes.setVoice(a.id, { voice: 'clear-f', pace: 'slow' });
    boxes.move(a.id, 'papa');
    assert.deepEqual([boxes.all()[0].voice, boxes.all()[0].pace, boxes.all()[0].conversation], ['clear-f', 'slow', 'papa']);
});

test('what a box says is made in its own voice and pace; the sound test too', async () => {
    const { boxes, spoken } = make();
    const a = online(boxes, 'A');
    boxes.setVoice(a.id, { voice: 'calm-m', pace: 'slow' });
    await tick();
    spoken.length = 0;
    await boxes.testSound(a.id);
    assert.deepEqual(spoken.at(-1).how, { voice: 'calm-m', pace: 'slow' });
    await boxes.agentSaid('kitchen-help', 'Bonjour.', [a.id]);
    assert.deepEqual(spoken.at(-1).how, { voice: 'calm-m', pace: 'slow' });
    const b = online(boxes, 'B', 'papa');
    await boxes.testSound(b.id);
    assert.deepEqual(spoken.at(-1).how, { voice: 'calm-f', pace: 'normal' }, 'another box, its own voice');
});

test('a voice changed is said once by the box in the new voice; « Try » says it without keeping it', async () => {
    const { boxes, spoken } = make();
    const a = online(boxes);
    spoken.length = 0;
    boxes.setVoice(a.id, { voice: 'clear-f' });
    await tick(); await tick();
    assert.equal(spoken.length, 1, 'one short sentence');
    assert.equal(spoken[0].how.voice, 'clear-f');
    assert.ok(spoken[0].text.length < 60);
    assert.ok(a.s.sent.some((m) => m.t === 'speak.start'), 'played on the box');
    spoken.length = 0;
    await boxes.tryVoice(a.id, { voice: 'calm-m', pace: 'slow' });
    assert.deepEqual(spoken[0].how, { voice: 'calm-m', pace: 'slow' });
    assert.equal(boxes.all()[0].voice, 'clear-f', 'not kept');
    await assert.rejects(boxes.tryVoice(a.id, { voice: 'robot' }), { status: 400 });
    const off = boxes.pair({ code: boxes.code('papa', 'Off').code });
    await assert.rejects(boxes.tryVoice(off.id, { voice: 'calm-f' }), { status: 409 });
    assert.doesNotThrow(() => boxes.setVoice(off.id, { voice: 'calm-m' }), 'offline: kept, nothing said');
});

test('the voices offered: each makes a plan for an engine; slower is slower', () => {
    assert.deepEqual(VOICE_CHOICES.map((v) => v.id), ['calm-f', 'clear-f', 'calm-m']);
    const normal = voiceSpec('calm-f', 'normal'); const slow = voiceSpec('calm-f', 'slow');
    assert.ok(slow.tempo < normal.tempo && slow.eleven < normal.eleven && slow.piper < normal.piper);
    assert.equal(voiceSpec('calm-f', 'normal').pocket, true);
    assert.equal(voiceSpec('calm-m', 'normal').pocket, false, 'a man is not asked of the default (French woman) voice');
    assert.notEqual(voiceSpec('calm-m').sid, voiceSpec('clear-f').sid);
    assert.deepEqual(voiceSpec('nobody'), voiceSpec('calm-f'), 'unknown: the default');
});

/* ---------- VOLUME and the night ---------- */
test('the night volume: kept per box, in the box\'s hours, validated', () => {
    const { boxes, clock } = make();
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'A', 'Europe/Paris').code });
    assert.equal(boxes.all()[0].night, null, 'none by default');
    boxes.setNight(a.id, { on: true, from: '22:00', to: '07:30', level: 30 });
    assert.deepEqual(boxes.all()[0].night, { on: true, from: '22:00', to: '07:30', level: 30 });
    assert.throws(() => boxes.setNight(a.id, { on: true, from: '25:00', to: '07:00', level: 30 }), { status: 400 });
    assert.throws(() => boxes.setNight(a.id, { on: true, from: '22:00', to: '07:00', level: 120 }), { status: 400 });
    assert.throws(() => boxes.setNight(a.id, { on: true, from: '22:00', to: '22:00', level: 30 }), { status: 400 });
    boxes.setNight(a.id, { on: false });
    assert.equal(boxes.all()[0].night.on, false); assert.equal(boxes.all()[0].night.level, 30, 'its hours and level stay when turned off');
    /* Paris is UTC+1 in December: 23:30 UTC is 00:30 there, inside; noon is outside. */
    const night = { on: true, from: '22:00', to: '07:30', level: 30 };
    assert.equal(isNight(night, 'Europe/Paris', Date.parse('2026-12-20T23:30:00Z')), true);
    assert.equal(isNight(night, 'Europe/Paris', Date.parse('2026-12-20T12:00:00Z')), false);
    assert.equal(isNight(night, 'Europe/Paris', Date.parse('2026-12-20T06:29:00Z')), true, '07:29 there');
    assert.equal(isNight(night, 'Europe/Paris', Date.parse('2026-12-20T06:30:00Z')), false, '07:30 there');
    assert.equal(isNight({ ...night, on: false }, 'Europe/Paris', Date.parse('2026-12-20T23:30:00Z')), false);
    assert.equal(isNight({ on: true, from: '09:00', to: '17:00', level: 10 }, 'UTC', NOON), true, 'a window that does not cross midnight');
    void clock;
});

test('at its connection a box is given the volume of the hour; the clock moves it at dusk and dawn', async () => {
    const { boxes, clock } = make();
    clock.now = MIDNIGHT;
    const a = boxes.pair({ code: boxes.code('kitchen-help', 'A', 'UTC').code });
    boxes.setNight(a.id, { on: true, from: '22:00', to: '07:00', level: 25 });
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(a.key));
    s.box({ t: 'hello', firmware: '0.1.54', volume: 60, muted: false });
    assert.equal(s.sent.find((m) => m.t === 'volume').level, 25, 'at night: the soft one');
    assert.equal(boxes.all()[0].volumeNow, 25);
    assert.equal(boxes.all()[0].volume, VOLUME_DEFAULT, 'its day volume is untouched');
    /* The next morning. */
    clock.now = Date.parse('2026-12-21T07:01:00Z');
    const tick1 = boxes.volumeTick();
    const asked = s.sent.at(-1); assert.equal(asked.t, 'volume'); assert.equal(asked.level, VOLUME_DEFAULT);
    s.box({ t: 'ack', id: asked.id, ok: true });
    await tick1;
    const n = s.sent.length;
    await boxes.volumeTick();
    assert.equal(s.sent.length, n, 'nothing more while nothing changes');
    clock.now = Date.parse('2026-12-21T22:00:00Z');
    const t2 = boxes.volumeTick();
    assert.equal(s.sent.at(-1).level, 25); s.box({ t: 'ack', id: s.sent.at(-1).id, ok: true }); await t2;
    /* Turned off during the night: the day volume comes back at once. */
    boxes.setNight(a.id, { on: false });
    await tick();
    const back = s.sent.at(-1); assert.equal(back.t, 'volume'); assert.equal(back.level, VOLUME_DEFAULT);
});

test('the day slider changes the day volume only; a request with no period changes the volume of the hour', async () => {
    const { boxes, clock } = make();
    clock.now = MIDNIGHT;
    const a = online(boxes, 'A');
    boxes.setNight(a.id, { on: true, from: '22:00', to: '07:00', level: 25 });
    await tick(); assert.equal(a.s.sent.at(-1).level, 25, 'dusk: the soft one is given'); ack(a.s); await tick();
    const day = boxes.setVolume(a.id, 70, { period: 'day' });
    const m = a.s.sent.at(-1);
    assert.equal(m.level, 25, 'the box is not touched: it is night');
    await day;
    assert.equal(boxes.all()[0].volume, 70);
    const now = boxes.setVolume(a.id, 35);
    assert.equal(a.s.sent.at(-1).level, 35); ack(a.s); await now;
    assert.equal(boxes.all()[0].night.level, 35, 'at night, « louder » is the night volume');
    assert.equal(boxes.all()[0].volume, 70);
});

/* ---------- THE AI AND THE VOLUME: only when asked at the box ---------- */
test('the AI sets the volume only when it was asked at the box (by default); never by itself', async () => {
    const { boxes, clock } = make();
    const a = online(boxes);
    const target = { config: { box: a.id } };
    const run = (level = 50) => voiceboxConnector(boxes).run('voicebox.volume', target, { level });
    assert.equal(boxes.all()[0].volumeBy, 'box', 'the default');
    await assert.rejects(run(), { status: 403 }, 'nobody asked at the box');
    /* Someone speaks to the box: the AI may answer « louder » for a few minutes. */
    a.s.box({ t: 'listen.start', reason: 'button' });
    for (let i = 0; i < 40; i++) a.s.emit('message', Buffer.alloc(640), true);
    a.s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick(); await tick();
    const p = run(50); await tick(); ack(a.s); assert.match((await p).text, /Volume set to 50/);
    clock.now += 10 * 60_000;
    await assert.rejects(run(), { status: 403 }, 'a long while after: no longer');
});

test('« any »: also from the conversation; « never »: not even at the box', async () => {
    const { boxes } = make();
    const a = online(boxes);
    const target = { config: { box: a.id } };
    const run = () => voiceboxConnector(boxes).run('voicebox.volume', target, { level: 40 });
    boxes.setVolumeBy(a.id, 'any');
    const p = run(); await tick(); ack(a.s); await p;
    boxes.setVolumeBy(a.id, 'never');
    a.s.box({ t: 'listen.start', reason: 'button' });
    for (let i = 0; i < 40; i++) a.s.emit('message', Buffer.alloc(640), true);
    a.s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick(); await tick();
    await assert.rejects(run(), { status: 403 });
    assert.throws(() => boxes.setVolumeBy(a.id, 'sometimes'), { status: 400 });
    /* The person's own slider is not the AI's: it always works. */
    const mine = boxes.setVolume(a.id, 20); ack(a.s); await mine;
    assert.equal(boxes.all()[0].volume, 20);
});

/* ---------- WAKE WORD per box ---------- */
test('a wake word for one box: its model is given to the box, its cutoff set, it says the word once', async () => {
    const { boxes, spoken } = make();
    const a = online(boxes, 'A', 'kitchen-help', '0.1.54');
    assert.equal(boxes.all()[0].word, 'mesange');
    const asking = boxes.setWord(a.id, 'okay_nabu');
    const m = a.s.sent.at(-1);
    assert.equal(m.t, 'wake.model'); assert.equal(m.id.length > 10, true);
    assert.match(m.url, /^https:\/\/clav\.example\.com\/c\/api\/box\/firmware\/[\w-]+\.bin$/);
    assert.ok(m.size > 1000 && m.size <= 512 * 1024);
    assert.ok(Number.isInteger(m.crc32) && m.crc32 > 0);
    assert.ok(m.version.length >= 1 && m.version.length <= 31);
    const token = /firmware\/([\w-]+)\.bin/.exec(m.url)[1];
    assert.equal(boxes.image(token).length, m.size, 'the model is served to the box');
    a.s.box({ t: 'ack', id: m.id, ok: true });
    await asking;
    assert.equal(boxes.all()[0].word, 'okay_nabu');
    assert.equal(boxes.image(token), undefined, 'and only for the time of the transfer');
    /* It restarts and says hello again: its cutoff is the word's, and it says the word once. */
    spoken.length = 0;
    a.s.sent.length = 0;
    a.s.box({ t: 'hello', firmware: '0.1.54', volume: 80, muted: false, model: 'okay_nabu-1', cutoff: 0.94 });
    const cut = a.s.sent.find((x) => x.t === 'wake.cutoff'); assert.equal(cut.value, 0.97);
    a.s.box({ t: 'ack', id: cut.id, ok: true });
    await tick(); await tick();
    assert.ok(spoken.some((s) => /Okay Nabu/.test(s.text)), 'the box says the new word once');
    a.s.sent.length = 0; spoken.length = 0;
    a.s.box({ t: 'hello', firmware: '0.1.54', volume: 80, muted: false, model: 'okay_nabu-1', cutoff: 0.97 });
    await tick();
    assert.equal(a.s.sent.some((x) => x.t === 'wake.cutoff'), false); assert.equal(spoken.length, 0, 'nothing more at the next hellos');
    /* Back to the one built in. */
    const back = boxes.setWord(a.id, 'mesange');
    const b = a.s.sent.at(-1); assert.deepEqual([b.t, b.builtin], ['wake.model', true]);
    a.s.box({ t: 'ack', id: b.id, ok: true });
    await back;
    a.s.sent.length = 0;
    a.s.box({ t: 'hello', firmware: '0.1.54', volume: 80, muted: false, model: 'builtin', cutoff: 0.97 });
    assert.equal(a.s.sent.find((x) => x.t === 'wake.cutoff').value, 0.94);
    assert.equal(boxes.all()[0].word, 'mesange');
});

test('a wake word: refused for an unknown word, an older program, a box offline; the box\'s refusal leaves the word as it was', async () => {
    const { boxes } = make();
    const old = online(boxes, 'Old', 'kitchen-help', '0.1.48');
    await assert.rejects(boxes.setWord(old.id, 'alexa'), { status: 409 });
    const a = online(boxes, 'A', 'papa', '0.1.55');
    await assert.rejects(boxes.setWord(a.id, 'jarvis-2'), { status: 400 });
    const asking = boxes.setWord(a.id, 'alexa');
    ack(a.s, false, 'model does not fit');
    await assert.rejects(asking, { status: 502 });
    assert.equal(boxes.all().find((b) => b.id === a.id).word, 'mesange');
    const off = boxes.pair({ code: boxes.code('papa', 'Off').code, firmware: '0.1.55' });
    await assert.rejects(boxes.setWord(off.id, 'alexa'), { status: 409 });
});

test('a box set to another word: its clip is read for that word, not for « Mésange »', async () => {
    const { wakeHeardFor } = await import('../server/wakecheck.mjs');
    assert.equal(wakeHeardFor('alexa', 'Alexa'), true);
    assert.equal(wakeHeardFor('alexa', 'Mésange'), false);
    assert.equal(wakeHeardFor('mesange', 'Mésange'), true);
});

/* ---------- LANGUAGE ---------- */
test('the language and « follows the spoken language »: kept per box; off, the sentence is heard in its language only', async () => {
    const { boxes, heard } = make();
    const a = online(boxes);
    assert.equal(boxes.all()[0].follow, true, 'on by default');
    boxes.setLanguage(a.id, { lang: 'fr', follow: false });
    assert.deepEqual([boxes.all()[0].lang, boxes.all()[0].follow], ['fr', false]);
    assert.throws(() => boxes.setLanguage(a.id, { lang: 'xx-not a tag' }), { status: 400 });
    a.s.box({ t: 'listen.start', reason: 'button' });
    for (let i = 0; i < 40; i++) a.s.emit('message', Buffer.alloc(640), true);
    a.s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick(); await tick();
    assert.deepEqual(heard.at(-1), { lang: 'fr', how: { only: true } });
    boxes.setLanguage(a.id, { follow: true });
    assert.equal(boxes.all()[0].lang, 'fr', 'a part alone changes only that part');
    a.s.box({ t: 'listen.start', reason: 'button' });
    for (let i = 0; i < 40; i++) a.s.emit('message', Buffer.alloc(640), true);
    a.s.box({ t: 'listen.end', reason: 'silence' });
    await tick(); await tick(); await tick();
    assert.equal(heard.at(-1).how?.only, undefined);
});

/* ---------- ACCESS: casting, device by device ---------- */
test('the AI casts only to the devices its owner said yes to; a new device arrives on « no »', async () => {
    const found = [{ id: 'tv', name: 'TV du salon', model: 'Chromecast', ip: 'tv.local', port: 8009 }, { id: 'kitchen', name: 'Enceinte cuisine', model: 'Nest Mini', ip: 'tv2.local', port: 8009 }];
    const { boxes } = make();
    const a = online(boxes, 'A', 'kitchen-help', '0.1.53');
    const finding = boxes.castFind(a.id);
    const f = a.s.sent.at(-1); assert.equal(f.t, 'cast.find');
    a.s.box({ t: 'cast.found', id: f.id, devices: found });
    const r = await finding;
    assert.equal(r.devices.length, 2);
    /* Before anyone chose: as before, all allowed (nothing is taken away). */
    assert.deepEqual(boxes.castDevices(a.id).map((d) => [d.id, d.on]), [['tv', true], ['kitchen', true]]);
    boxes.setCastDevice(a.id, 'kitchen', false);
    assert.deepEqual(boxes.castDevices(a.id).map((d) => [d.id, d.on]), [['tv', true], ['kitchen', false]]);
    assert.equal(boxes.castDevices(a.id)[0].kind, 'screen'); assert.equal(boxes.castDevices(a.id)[1].kind, 'speaker');
    /* A device found later: no. */
    const again = boxes.castFind(a.id);
    const g = a.s.sent.at(-1);
    a.s.box({ t: 'cast.found', id: g.id, devices: [...found, { id: 'bed', name: 'TV de la chambre', model: 'Google TV', ip: 'bed.local', port: 8009 }] });
    await again;
    assert.deepEqual(boxes.castDevices(a.id).map((d) => [d.id, d.on]), [['tv', true], ['kitchen', false], ['bed', false]]);
    assert.throws(() => boxes.setCastDevice(a.id, 'nobody', true), { status: 404 });
    /* The AI's own tools. */
    const target = { config: { box: a.id } };
    const connector = voiceboxConnector(boxes, { mayCast: () => true });
    await assert.rejects(connector.run('voicebox.cast', target, { device: 'kitchen', image: 'AAAA', type: 'image/png' }), { status: 403 });
    const list = await (async () => { const p = connector.run('voicebox.cast-find', target); const h = a.s.sent.at(-1); a.s.box({ t: 'cast.found', id: h.id, devices: found }); return p; })();
    assert.match(list.text, /TV du salon/); assert.doesNotMatch(list.text, /Enceinte cuisine/, 'only what it may use');
    const one = connector.run('voicebox.cast', target, { device: 'tv', image: Buffer.from('x'.repeat(2000)).toString('base64'), type: 'image/png' });
    await tick(); const sh = a.s.sent.at(-1); assert.equal(sh.t, 'cast.show');
    a.s.box({ t: 'cast.done', id: sh.id }); await one;
});

/* ---------- THE ROUTES ---------- */
function route(boxes, { castRight = null } = {}) {
    return async (path, body) => {
        const request = Object.assign(Readable(JSON.stringify(body ?? {})), { method: 'POST', url: path, headers: {} });
        let status; let out = '';
        const response = { writeHead(s) { status = s; return this; }, end(t) { out = t; } };
        const handled = await handleBoxes(request, response, boxes, () => true, {}, null, null, castRight);
        return { handled, status, body: out ? JSON.parse(out) : null };
    };
}
import { Readable as R } from 'node:stream';
function Readable(text) { return R.from([text]); }

test('the routes: voice, try, night, volume-by, word, language, cast-device', async () => {
    const { boxes } = make();
    const a = online(boxes, 'A', 'kitchen-help', '0.1.54');
    const post = route(boxes);
    const base = `/api/boxes/${a.id}`;
    assert.equal((await post(`${base}/voice`, { voice: 'calm-m', pace: 'slow' })).status, 200);
    assert.equal(boxes.all()[0].voice, 'calm-m');
    assert.equal((await post(`${base}/voice`, { voice: 'robot' })).status, 400);
    assert.equal((await post(`${base}/test-voice`, { voice: 'clear-f' })).status, 200);
    assert.equal((await post(`${base}/night`, { on: true, from: '21:30', to: '07:00', level: 30 })).status, 200);
    assert.equal((await post(`${base}/night`, { on: true, from: 'x', to: '07:00', level: 30 })).status, 400);
    assert.equal((await post(`${base}/volume-by`, { mode: 'any' })).status, 200);
    assert.equal(boxes.all()[0].volumeBy, 'any');
    assert.equal((await post(`${base}/language`, { lang: 'en', follow: false })).status, 200);
    assert.equal(boxes.all()[0].lang, 'en');
    assert.equal((await post(`${base}/cast-device`, { device: 'zzz', on: true })).status, 404);
    const w = post(`${base}/word`, { word: 'alexa' });
    await tick(); await tick();
    const m = a.s.sent.at(-1); assert.equal(m.t, 'wake.model'); a.s.box({ t: 'ack', id: m.id, ok: true });
    await tick(); const c = a.s.sent.at(-1); a.s.box({ t: 'ack', id: c.id, ok: true });
    assert.equal((await w).status, 200);
    const list = await route(boxes)('/api/boxes', {});
    void list;
});
