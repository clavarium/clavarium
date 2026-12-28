/* A MEMBER'S VOICE BOXES (13-12): what the handler answers a member on every box route its page uses -- the list,
   each action of a box's card, its wake word's counts, its move -- compared with an administrator's answer on a box
   of the same state. Its own box: the same answer; another's box: refused; nothing of another's box in a list. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';
const T0 = '2026-11-01T10:00:00.000Z';
/* Two boxes, both offline, in the same state: the kid's (made its own below) and one it was never given. */
const MINE = 'cccccccc-dddd-4eee-8fff-000000000001'; const OTHER = 'cccccccc-dddd-4eee-8fff-000000000002';

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-boxes-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    writeFileSync(join(dir, 'boxes.json'), JSON.stringify([
        { id: MINE, name: 'Kitchen', conversation: null, keyHash: '0'.repeat(64), createdAt: T0 },
        { id: OTHER, name: 'Office', conversation: 'work', keyHash: '1'.repeat(64), createdAt: T0 }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const give = (who, conversation, chat) => as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat } });
    assert.equal((await as(OWNER, `/api/assets/box/${MINE}/owner`, { method: 'PUT', body: { owner: KID } })).status, 200);
    return { dir, as, give };
}
const answer = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });

test('the list: its own box only, as the administrator\'s list shows it, never the key; another member sees none', async (t) => {
    const b = await bench(t);
    const mine = await answer(await b.as(KID, '/api/boxes'));
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.map((x) => [x.id, x.mine]), [[MINE, true]]);
    const admin = (await answer(await b.as(OWNER, '/api/boxes'))).body;
    assert.deepEqual(admin.map((x) => x.id).sort(), [MINE, OTHER]);
    /* The same fields as the administrator's line, its own mark added. */
    const { mine: mark, ...seen } = mine.body[0];
    assert.equal(mark, true);
    assert.deepEqual(seen, admin.find((x) => x.id === MINE));
    const text = JSON.stringify(mine.body);
    assert.ok(!text.includes(OTHER) && !text.includes('Office') && !text.includes('keyHash'), 'nothing of the other box, never its key');
    assert.deepEqual((await answer(await b.as(AUNT, '/api/boxes'))).body, []);
});

test('each action of its box\'s card: the administrator\'s answer on a box alike; refused on another\'s box, and to another member on its own', async (t) => {
    const b = await bench(t);
    /* An offline box: what is kept answers 200, what needs the box answers its 409 -- the same for both. */
    const ACTIONS = [['rename', { name: 'Hall' }], ['place', { place: 'Home' }], ['zone', { zone: 'Europe/Paris', lang: 'fr' }], ['volume', { level: 40 }],
        ['test-result', {}], ['wake-mode', { mode: 'learn' }], ['wake-erase', {}], ['test-sound', {}], ['test-mic', {}], ['wifi-scan', {}],
        ['wifi-known', {}], ['journal', { refresh: true }], ['wifi-add', { ssid: 'later', password: 'secret-word' }], ['wifi-forget', { ssid: 'old' }], ['wifi-join', { ssid: 'new', password: 'secret-word' }], ['alert', { text: 'hello' }], ['reboot', {}],
        /* The box's settings (#683): its voice, night volume, who sets the volume, language, wake word, devices it may cast to. */
        ['voice', { voice: 'calm-m', pace: 'slow' }], ['night', { on: true, from: '22:00', to: '07:00', level: 30 }], ['volume-by', { mode: 'any' }],
        ['language', { lang: 'en', follow: false }], ['test-voice', {}], ['word', { word: 'alexa' }], ['cast-device', { device: 'tv', on: true }]];
    for (const [what, body] of ACTIONS) {
        const kid = await answer(await b.as(KID, `/api/boxes/${MINE}/${what}`, { body }));
        const admin = await answer(await b.as(OWNER, `/api/boxes/${OTHER}/${what}`, { body }));
        assert.notEqual(kid.status, 403, `${what}: ${JSON.stringify(kid.body)}`);
        assert.equal(kid.status, admin.status, `${what}: as the administrator`);
        assert.deepEqual(Object.keys(kid.body ?? {}).sort(), Object.keys(admin.body ?? {}).sort(), `${what}: the same answer`);
        assert.equal((await b.as(KID, `/api/boxes/${OTHER}/${what}`, { body })).status, 403, `${what}: not its box`);
        assert.equal((await b.as(AUNT, `/api/boxes/${MINE}/${what}`, { body })).status, 403, `${what}: another member`);
    }
    /* What it changed is kept, as the administrator reads it. */
    const kept = (await answer(await b.as(OWNER, '/api/boxes'))).body.find((x) => x.id === MINE);
    assert.deepEqual([kept.voice, kept.pace, kept.volumeBy, kept.follow, kept.night?.level], ['calm-m', 'slow', 'any', false, 30], 'its settings are kept as the administrator reads them');
    assert.equal(kept.name, 'Hall'); assert.equal(kept.place, 'Home'); assert.equal(kept.zone, 'Europe/Paris'); assert.equal(kept.volume, 40);
    /* Withdrawn by its owner: gone for everyone; refused before on another's. */
    assert.equal((await b.as(KID, `/api/boxes/${OTHER}/revoke`, { body: {} })).status, 403);
    assert.equal((await b.as(KID, `/api/boxes/${MINE}/revoke`, { body: {} })).status, 200);
    assert.deepEqual((await answer(await b.as(OWNER, '/api/boxes'))).body.map((x) => x.id), [OTHER]);
});

test('its wake word\'s counts: the administrator\'s answer; refused on another\'s box; the trainer and the collect stay an administrator\'s', async (t) => {
    const b = await bench(t);
    const kid = await answer(await b.as(KID, `/api/boxes/${MINE}/wake`));
    assert.equal(kid.status, 200, JSON.stringify(kid.body));
    assert.deepEqual(kid.body, (await answer(await b.as(OWNER, `/api/boxes/${MINE}/wake`))).body);
    assert.equal((await b.as(KID, `/api/boxes/${OTHER}/wake`)).status, 403);
    assert.equal((await b.as(AUNT, `/api/boxes/${MINE}/wake`)).status, 403);
    for (const what of ['wake-improve', 'collect']) assert.equal((await b.as(KID, `/api/boxes/${MINE}/${what}`, { body: {} })).status, 403, what);
    assert.equal((await b.as(KID, `/api/boxes/${MINE}/collect`)).status, 403);
    assert.equal((await b.as(KID, '/api/boxes/code', { body: { conversation: 'family' } })).status, 403, 'pairing: an administrator\'s');
});

test('its box moved: to a conversation it may write in, as the administrator moves it; never to one it may only read, nor another\'s box', async (t) => {
    const b = await bench(t);
    const move = (who, id, conversation) => b.as(who, `/api/boxes/${id}/move`, { body: { conversation } });
    await b.give(KID, 'family', 'read');
    assert.equal((await move(KID, MINE, 'family')).status, 403, 'read only');
    assert.equal((await move(KID, MINE, 'work')).status, 403, 'not given');
    await b.give(KID, 'family', 'write');
    const moved = await answer(await move(KID, MINE, 'family'));
    assert.deepEqual(moved, { status: 200, body: { ok: true } });
    assert.equal((await answer(await b.as(OWNER, '/api/boxes'))).body.find((x) => x.id === MINE).conversation, 'family');
    assert.equal((await answer(await b.as(KID, '/api/boxes'))).body[0].conversation, 'family', 'shown, it may read it');
    assert.equal((await move(KID, OTHER, 'family')).status, 403, 'not its box');
    assert.equal((await move(AUNT, MINE, 'family')).status, 403, 'another member');
    /* A conversation not there: the handler's 404, as for the administrator (the gate does not find it either). */
    assert.equal((await move(OWNER, OTHER, 'nowhere')).status, 404);
});

test('its box moved to a room it may post in, as the page offers it (Rooms in its move list)', async (t) => {
    const b = await bench(t);
    await b.give(KID, 'family', 'write');
    const room = await (await b.as(OWNER, '/api/rooms', { body: { name: 'Hall', conversations: ['family'], host: 'family' } })).json();
    assert.equal((await b.as(OWNER, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } })).status, 200);
    /* The administrator moves a box there. */
    assert.equal((await b.as(OWNER, `/api/boxes/${OTHER}/move`, { body: { conversation: `room:${room.id}` } })).status, 200);
    const r = await b.as(KID, `/api/boxes/${MINE}/move`, { body: { conversation: `room:${room.id}` } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await answer(await b.as(OWNER, '/api/boxes'))).body.find((x) => x.id === MINE).conversation, `room:${room.id}`);
});

/* SHOWN ON A TV (16-12, a prototype): an administrator's act only -- a member is refused, even on its own box; a box
   paired and on its socket answers cast.found and cast.done; the TV fetches its one item at /c/cast/<token> (whole,
   then by ranges within its window), and nothing else there; its address never handed back. */
test('a TV (a prototype): administrators only; a box on its socket finds and shows; the TV fetches its one item, nothing else', async (t) => {
    const { default: WebSocket } = await import('ws');
    const { mkdirSync, writeFileSync: write } = await import('node:fs');
    const b = await bench(t);
    for (const what of ['cast/find', 'cast/show']) {
        const kid = await answer(await b.as(KID, `/api/boxes/${MINE}/${what}`, { body: { device: 'tv-1', conversation: 'family', path: 'a.png' } }));
        assert.equal(kid.status, 403, what);
        assert.match(kid.body.error, /administrators/);
    }
    assert.equal((await b.as(OWNER, '/c/cast/anything')).status, 404);
    assert.equal((await b.as(OWNER, '/c/cast/')).status, 404);
    /* A box paired, on its socket, answering the TV commands as firmware 0.1.53 does. */
    const code = (await answer(await b.as(OWNER, '/api/boxes/code', { body: { conversation: 'family', name: 'Test room' } }))).body.code;
    const paired = await answer(await b.as(OWNER, '/c/api/box/pair', { body: { code } }));
    const base = (await b.as(OWNER, '/api/boxes')).url.replace(/\/api\/boxes$/, '');
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/c/api/box/ws`, { headers: { Authorization: `Bearer ${paired.body.key}` } });
    t.after(() => ws.close());
    let shownUrl = '';
    ws.on('message', (d, binary) => {
        if (binary) return;
        const m = JSON.parse(String(d));
        if (m.t === 'cast.find') ws.send(JSON.stringify({ t: 'cast.found', id: m.id, devices: [{ id: 'tv-1', name: 'Salon TV', model: 'Chromecast', ip: '127.0.0.1', port: 8009 }] }));
        if (m.t === 'cast.show') { shownUrl = m.url; ws.send(JSON.stringify({ t: 'cast.done', id: m.id, device: m.device, fingerprint: 'ab'.repeat(32) })); }
    });
    await new Promise((ok, ko) => { ws.on('open', ok); ws.on('error', ko); });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.53-next.1', volume: 50, muted: false }));
    const id = paired.body.id;
    for (let i = 0; i < 50 && !(await answer(await b.as(OWNER, '/api/boxes'))).body.find((x) => x.id === id)?.online; i++) await new Promise((r) => setTimeout(r, 20));
    const found = await answer(await b.as(OWNER, `/api/boxes/${id}/cast/find`, { body: {} }));
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.deepEqual(found.body.devices.map((x) => x.id), ['tv-1']);
    /* A file of its work folder, read as its Files read it (never out of it). */
    const work = join(b.dir, 'work', 'family'); mkdirSync(work, { recursive: true });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(300, 9)]);
    write(join(work, 'plan.png'), png);
    assert.equal((await b.as(OWNER, `/api/boxes/${id}/cast/show`, { body: { device: 'tv-1', conversation: 'family', path: '../work/x.png' } })).status >= 400, true, 'never out of its folder');
    const shown = await answer(await b.as(OWNER, `/api/boxes/${id}/cast/show`, { body: { device: 'tv-1', conversation: 'family', path: 'plan.png' } }));
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.match(shownUrl, /^https:\/\/clav\.example\.com\/c\/cast\/[A-Za-z0-9_-]{32}$/);
    const path = new URL(shownUrl).pathname;
    assert.ok(!JSON.stringify(shown.body).includes(path.split('/').pop()), 'never handed back');
    /* The TV: the whole, then by ranges (its retries), with no sign-on; then gone. */
    const tv = (headers = {}, method = 'GET') => fetch(base + path, { method, headers });
    const whole = await tv();
    assert.equal(whole.status, 200); assert.equal(whole.headers.get('content-type'), 'image/png'); assert.equal(whole.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), png);
    const part = await tv({ range: 'bytes=0-3' });
    assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), `bytes 0-3/${png.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), png.subarray(0, 4));
    assert.equal((await tv({}, 'HEAD')).status, 200);
    assert.equal((await fetch(`${base}${path}x`)).status, 404, 'another token');
    assert.equal((await fetch(`${base}/c/cast/${path.split('/').pop().slice(0, 10)}`)).status, 404);
});

/* CASTING, A RIGHT OF ITS OWN (19-12, the owner's word): off for every box until given; given by the box's owner (or an
   administrator) to the conversation it speaks in -- never by one who may only make it speak, never on another's box;
   the box moved, it is gone. */
test('the right to cast: off by default; its owner gives it, one who only makes it speak cannot; gone when the box moves', async (t) => {
    const b = await bench(t);
    const right = (who, id, on) => b.as(who, `/api/boxes/${id}/cast-right`, { body: { on } });
    const castOf = async (id) => (await answer(await b.as(OWNER, '/api/boxes'))).body.find((x) => x.id === id).cast;
    assert.equal(await castOf(OTHER), false, 'an existing box: off');
    assert.equal((await answer(await right(KID, MINE, true))).status, 409, 'in no conversation yet');
    await b.give(KID, 'family', 'write');
    assert.equal((await b.as(KID, `/api/boxes/${MINE}/move`, { body: { conversation: 'family' } })).status, 200);
    assert.equal(await castOf(MINE), false, 'moved in: still off');
    assert.equal((await b.as(OWNER, `/api/assets/box/${MINE}/access`, { method: 'PUT', body: { subject: `person:${AUNT}`, level: 'speak' } })).status, 200);
    assert.equal((await right(AUNT, MINE, true)).status, 403, 'it may make it speak, not give casting');
    assert.equal((await right(KID, OTHER, true)).status, 403, 'not its box');
    assert.deepEqual(await answer(await right(KID, MINE, true)), { status: 200, body: { cast: true } });
    assert.equal(await castOf(MINE), true);
    assert.equal((await answer(await b.as(KID, '/api/boxes'))).body[0].cast, true, 'its owner sees it');
    assert.deepEqual(await answer(await right(KID, MINE, false)), { status: 200, body: { cast: false } }, 'taken back');
    await right(KID, MINE, true);
    assert.equal((await b.as(OWNER, `/api/boxes/${MINE}/move`, { body: { conversation: 'work' } })).status, 200);
    assert.equal(await castOf(MINE), false, 'moved: the right stays with the conversation it was given to -- none for the new one');
    assert.deepEqual(await answer(await right(OWNER, OTHER, true)), { status: 200, body: { cast: true } }, 'an administrator, on its own box');
});
