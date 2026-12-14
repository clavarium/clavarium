/* A MEMBER IN A ROOM, ITS DICTATION, ITS FILES (13-12): what the handler answers a member on the room routes its
   page uses -- the list, the thread, a message, a file attached -- on dictation (GET/POST /api/voice), and on a
   folder's files, compared with an administrator's answer; refused where it has no right; nothing of another
   room, conversation or folder in what it is told. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-rooms-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true }); writeFileSync(join(dir, 'resources', 'photos', 'beach.txt'), 'sea');
    mkdirSync(join(dir, 'resources', 'bank'), { recursive: true }); writeFileSync(join(dir, 'resources', 'bank', 'statement.txt'), 'money');
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: {} }, { name: 'bank', type: 'folder', attachments: { work: 'write' } }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method, type = 'application/json' } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': type }, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body });
    const give = (who, conversation, chat) => as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat } });
    const room = async (name, conversations) => (await as(OWNER, '/api/rooms', { body: { name, conversations, host: conversations[0] } })).json();
    const share = (type, id, who, level) => as(OWNER, `/api/assets/${type}/${id}/access`, { method: 'PUT', body: { subject: `person:${who}`, level } });
    return { as, give, room, share };
}

test('the rooms it may read: listed as the administrator\'s, its own post right said; never another room', async (t) => {
    const b = await bench(t);
    const hall = await b.room('Hall', ['family']); const office = await b.room('Office', ['work']);
    assert.equal((await b.share('room', hall.id, KID, 'read')).status, 200);
    const mine = await (await b.as(KID, '/api/rooms')).json();
    assert.deepEqual(mine.map((r) => [r.id, r.mayPost]), [[hall.id, false]]);
    const admin = (await (await b.as(OWNER, '/api/rooms')).json()).find((r) => r.id === hall.id);
    assert.equal(mine[0].name, admin.name);
    assert.ok(!JSON.stringify(mine).includes(office.id) && !JSON.stringify(mine).includes('Office'));
    assert.deepEqual(await (await b.as(AUNT, '/api/rooms')).json(), []);
});

test('its thread: the administrator\'s messages, read; written in where it may post (to a host it may write in), the same 201', async (t) => {
    const b = await bench(t);
    const hall = await b.room('Hall', ['family']); const office = await b.room('Office', ['work']);
    assert.equal((await b.as(OWNER, `/api/rooms/${hall.id}/talk`, { body: { text: 'dinner at eight' } })).status, 201);
    await b.share('room', hall.id, KID, 'read');
    const read = await b.as(KID, `/api/rooms/${hall.id}/talk`);
    assert.equal(read.status, 200);
    const said = (x) => x.messages.map((m) => m.text);
    assert.deepEqual(said(await read.json()), said(await (await b.as(OWNER, `/api/rooms/${hall.id}/talk`)).json()));
    assert.equal((await b.as(KID, `/api/rooms/${office.id}/talk`)).status, 403, 'another room');
    assert.equal((await b.as(KID, `/api/rooms/${hall.id}/talk`, { body: { text: 'yes' } })).status, 403, 'read only');
    await b.share('room', hall.id, KID, 'post');
    assert.equal((await b.as(KID, `/api/rooms/${hall.id}/talk`, { body: { text: 'yes' } })).status, 403, 'its host, a conversation it may not write in');
    await b.give(KID, 'family', 'write');
    const posted = await b.as(KID, `/api/rooms/${hall.id}/talk`, { body: { text: 'yes' } });
    assert.equal(posted.status, 201, await posted.clone().text());
    assert.ok(said(await (await b.as(OWNER, `/api/rooms/${hall.id}/talk`)).json()).some((x) => String(x).includes('yes')), 'the administrator reads it');
});

test('a file attached in its room: the same bytes as the administrator\'s; refused in another room and to another member', async (t) => {
    const b = await bench(t);
    const hall = await b.room('Hall', ['family']); const office = await b.room('Office', ['work']);
    /* (Kept as /room/attached/<id>/<name>; opened by <id>/<name>, as its thread's chip does.) */
    const file = (who, id, p) => b.as(who, `/api/rooms/${id}/file?p=${encodeURIComponent(p)}`);
    const upload = async (id, name, text) => { const r = await (await b.as(OWNER, `/api/rooms/${id}/talk/file?name=${name}`, { body: text, type: 'application/octet-stream' })).json(); return { ...r, path: String(r.path ?? '').replace(/^\/room\/attached\//, '') }; };
    const menu = await upload(hall.id, 'menu.txt', 'soup'); const plan = await upload(office.id, 'plan.txt', 'secret plan');
    assert.ok(menu.path && plan.path, JSON.stringify(menu));
    assert.equal((await file(OWNER, hall.id, menu.path)).status, 200, 'the administrator opens it');
    await b.share('room', hall.id, KID, 'read');
    const mine = await file(KID, hall.id, menu.path);
    assert.equal(mine.status, 200);
    assert.equal(await mine.text(), await (await file(OWNER, hall.id, menu.path)).text());
    assert.equal((await file(KID, office.id, plan.path)).status, 403, 'another room');
    assert.equal((await file(AUNT, hall.id, menu.path)).status, 403, 'another member');
    /* Another room's file through its own room's address: not found there, as for the administrator. */
    const across = await file(KID, hall.id, plan.path);
    assert.equal(across.status, (await file(OWNER, hall.id, plan.path)).status);
    assert.notEqual(across.status, 200);
    /* Attaching a file in a room stays an administrator's (its page offers it to them only). */
    await b.share('room', hall.id, KID, 'post');
    assert.equal((await b.as(KID, `/api/rooms/${hall.id}/talk/file?name=x.txt`, { body: 'x', type: 'application/octet-stream' })).status, 403);
});

test('what an AI of its room showed there: opened by one who reads the room, as its page offers it; refused to one who does not', async (t) => {
    const b = await bench(t);
    const hall = await b.room('Hall', ['family']);
    await b.share('room', hall.id, KID, 'read');
    const o = encodeURIComponent('ai:x:work:none.png');
    const r = await b.as(KID, `/api/rooms/${hall.id}/shown?o=${o}`);
    /* Nothing shown under that name: the administrator's answer (not found), never a refusal of the route. */
    assert.equal(r.status, (await b.as(OWNER, `/api/rooms/${hall.id}/shown?o=${o}`)).status, await r.clone().text());
    /* A room it was not given: refused, before anything is looked for. */
    const other = await b.room('Study', ['family']);
    assert.equal((await b.as(KID, `/api/rooms/${other.id}/shown?o=${o}`)).status, 403);
});

test('dictation: whether it is there, the administrator\'s answer; a phrase where it may write, answered as the administrator\'s; refused elsewhere', async (t) => {
    const b = await bench(t);
    const there = await b.as(KID, '/api/voice');
    assert.equal(there.status, 200);
    assert.deepEqual(await there.json(), await (await b.as(OWNER, '/api/voice')).json());
    /* A tiny WAV: whatever this server's dictation makes of it, a member's answer is the administrator's. */
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.alloc(24), Buffer.from('data'), Buffer.alloc(4)]);
    const phrase = (who, q) => b.as(who, `/api/voice${q}`, { body: wav, type: 'audio/wav' });
    assert.equal((await phrase(KID, '?c=family')).status, 403, 'not given');
    await b.give(KID, 'family', 'read');
    assert.equal((await phrase(KID, '?c=family')).status, 403, 'read only');
    await b.give(KID, 'family', 'write');
    const kid = await phrase(KID, '?c=family');
    const admin = await phrase(OWNER, '?c=family');
    assert.notEqual(kid.status, 403, await kid.clone().text());
    assert.equal(kid.status, admin.status);
    assert.deepEqual(await kid.json(), await admin.json());
    assert.equal((await phrase(KID, '?c=work')).status, 403, 'another conversation');
    assert.equal((await phrase(KID, '')).status, 403, 'none named');
    /* In a room: where it may post. */
    const hall = await b.room('Hall', ['family']);
    await b.share('room', hall.id, KID, 'read');
    assert.equal((await phrase(KID, `?room=${hall.id}`)).status, 403, 'read only');
    await b.share('room', hall.id, KID, 'post');
    assert.equal((await phrase(KID, `?room=${hall.id}`)).status, admin.status);
});

test('a folder shared with it: listed and read as the administrator\'s; written where it may write; another folder never', async (t) => {
    const b = await bench(t);
    await b.share('folder', 'photos', KID, 'read');
    const files = (who, route, r, p = '') => b.as(who, `/api/files${route}?r=${r}&p=${encodeURIComponent(p)}`);
    const list = await files(KID, '', 'photos');
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), await (await files(OWNER, '', 'photos')).json());
    const text = await files(KID, '/download', 'photos', 'beach.txt');
    assert.equal(text.status, 200);
    assert.equal(await text.text(), 'sea');
    for (const route of ['', '/download']) assert.equal((await files(KID, route, 'bank', route ? 'statement.txt' : '')).status, 403, `bank${route}`);
    assert.equal((await files(AUNT, '', 'photos')).status, 403, 'another member');
    const make = (who) => b.as(who, '/api/files/make?r=photos&p=', { body: { name: 'trip' } });
    assert.equal((await make(KID)).status, 403, 'read only');
    await b.share('folder', 'photos', KID, 'write');
    const made = await make(KID);
    assert.notEqual(made.status, 403, await made.clone().text());
    assert.ok(made.status < 300, await made.clone().text());
    assert.ok(JSON.stringify(await (await files(OWNER, '', 'photos')).json()).includes('"trip"'), 'made, as the administrator reads the folder');
});
