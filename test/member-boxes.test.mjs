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
        { id: MINE, name: 'Kitchen', conversation: null, keyHash: '00', createdAt: T0 },
        { id: OTHER, name: 'Office', conversation: 'work', keyHash: '11', createdAt: T0 }]));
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
        ['wifi-known', {}], ['wifi-forget', { ssid: 'old' }], ['wifi-join', { ssid: 'new', password: 'secret-word' }], ['alert', { text: 'hello' }], ['reboot', {}]];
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
