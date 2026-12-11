/* ACCESS: ONE CHECK (CONVENTIONS.md, server/access.mjs). The one POSIX-like decision, by a large matrix -- every type,
   every letter, every kind of subject -- and the one gate in front of every route a member reaches: each route of
   the members' table and of its older page's door runs the gate before any handler, no handler decides on its own,
   and a link between two things needs rights on both. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes } from '../server/assettypes.mjs';
import { MEMBER_ROUTES, gateLog, doorTargets, gate } from '../server/access.mjs';
import { startHome } from '../server/main.mjs';

const ADMIN = 'admin@example.com'; const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const UNCLE = 'uncle@example.com'; const OTHER = 'other@example.com';
const T0 = '2026-11-01T10:00:00.000Z';
const BOX = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'; const ROOM = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';

/* ---------- THE DECISION: a matrix ---------- */
function registry(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-gate-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const accounts = [ADMIN, OWNER, KID, AUNT, UNCLE, OTHER];
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [OWNER, KID, AUNT, UNCLE, OTHER], groups: { family: [KID], friends: [UNCLE] }, quotas: { [OWNER]: { mb: 8192, diskGb: 100, cpus: 8 } } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => accounts.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = [{ name: 'den', createdAt: T0, memoryMb: 512, cpus: 1, diskGb: 5, phase: 'ready' }, { name: 'work', sharedMachine: 'pool', createdAt: T0, memoryMb: 512, cpus: 1, phase: 'ready' }];
    const res = [{ name: 'photos', type: 'folder', createdAt: T0, attachments: {} }, { name: 'infra', type: 'git', createdAt: T0, attachments: {} }, { name: 'inbox', type: 'mailbox', createdAt: T0, attachments: {} }];
    const tether = { target: (id) => (id === 'slack' ? { id, kind: 'mcp', connector: 'mcp', grants: {}, createdAt: T0 } : undefined), targets: () => [{ id: 'slack', kind: 'mcp', connector: 'mcp', grants: {}, createdAt: T0 }] };
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => accounts.map((email) => ({ email })) });
    declareCoreTypes(own, {
        conversations: { list: () => conv.map((c) => ({ ...c })), setOwner: () => {}, setAccessGroup: () => {} },
        resources: { list: () => res.map((r) => ({ ...r })), get: (n) => res.find((r) => r.name === n), setOwner: () => {}, setAccessGroup: () => {} },
        secrets: { list: () => [{ name: 'MODEL_KEY', conversations: [] }], record: (n) => (n === 'MODEL_KEY' ? { name: n, createdAt: T0 } : undefined), setOwner: () => {}, setAccessGroup: () => {} },
        people, grants,
        tethers: () => ({ store: () => tether }),
        boxes: () => ({ all: () => [{ id: BOX, name: 'Kitchen', conversation: 'den', createdAt: T0 }] }),
        rooms: () => ({ list: () => [{ id: ROOM, name: 'Hall', at: T0, members: [] }] }),
        binders: () => ({ lists: () => [{ id: 'tasks', title: 'Tasks', created: T0, grants: {} }] }),
    });
    own.importOnce();
    return { own, grants, people };
}
/* Every type, its letters, its levels by letters (the one named by the levels of each type). */
const THINGS = { conversation: ['conversation:den', 'rwx'], folder: ['folder:photos', 'rw'], secret: ['secret:MODEL_KEY', 'x'], git: ['git:infra', 'rw'], mailbox: ['mailbox:inbox', 'r'], access: ['access:slack', 'x'], box: [`box:${BOX}`, 'rw'], machine: ['machine:pool', 'x'], room: [`room:${ROOM}`, 'rw'], list: ['list:tasks', 'rw'] };

test('the decision, for every type and every letter: administrator first, then owner, access group at its level, named entries; others nothing', async (t) => {
    for (const [type, [asset, letters]] of Object.entries(THINGS)) {
        const { own, grants } = registry(t);
        assert.ok(own.thing(asset), `${type}: there`);
        await own.setOwner(asset, OWNER, { actor: ADMIN });
        /* The owner: everything of its type -- a conversation's owner, its own line (set here to all). */
        if (type === 'conversation') grants.give(`person:${OWNER}`, asset, letters);
        const one = letters[0];
        /* Access group "family" (the kid) at the first letter only; the aunt named at every letter; group "friends"
           (the uncle) named at the first letter; the other nothing. */
        grants.give('group:family', asset, one);
        await own.setGroup(asset, 'family', own.levelOfLetters(type, one)?.id ?? one, { actor: ADMIN }).catch(() => {});
        grants.give(`person:${AUNT}`, asset, letters);
        grants.give('group:friends', asset, one);
        for (const l of letters) {
            assert.equal(own.may(ADMIN, asset, l), true, `${type} ${l}: administrator`);
            assert.equal(own.may(OWNER, asset, l), true, `${type} ${l}: owner`);
            assert.equal(own.may(KID, asset, l), l === one, `${type} ${l}: access group`);
            assert.equal(own.may(AUNT, asset, l), true, `${type} ${l}: named person`);
            assert.equal(own.may(UNCLE, asset, l), l === one, `${type} ${l}: named group`);
            assert.equal(own.may(OTHER, asset, l), false, `${type} ${l}: others`);
        }
        /* A letter the type does not take: no, for anyone but nobody either. */
        for (const l of ['r', 'w', 'x'].filter((x) => !letters.includes(x))) for (const who of [ADMIN, OWNER, AUNT]) assert.equal(own.may(who, asset, l), false, `${type} ${l}: not its letter`);
        /* Something not there: no, even for the administrator. */
        assert.equal(own.may(ADMIN, `${type}:${type === 'secret' ? 'NONE_HERE' : type === 'box' || type === 'room' ? '00000000-0000-4000-8000-000000000000' : 'none-here'}`, letters[0]), false, `${type}: nothing there`);
    }
});

test('the decision: a conversation\'s owner is its own line alone -- a group it is in never gives it more (an administrator may restrict it)', async (t) => {
    const { own, grants, people } = registry(t);
    await own.setOwner('conversation:den', OWNER, { actor: ADMIN });
    people.setGroup('owners', [OWNER]);
    grants.give(`person:${OWNER}`, 'conversation:den', 'r');
    grants.give('group:owners', 'conversation:den', 'rwx');
    assert.equal(own.rightsOf(OWNER, 'conversation:den'), 'r');
    for (const [l, want] of [['r', true], ['w', false], ['x', false]]) assert.equal(own.may(OWNER, 'conversation:den', l), want, l);
    /* Anyone else in that group: the group's letters. */
    people.setGroup('owners', [OWNER, KID]);
    assert.equal(own.rightsOf(KID, 'conversation:den'), 'rwx');
});

test('the gate: every target checked, the first missing one refuses and is named; an administrator\'s act never passes; nothing, nothing to check', () => {
    const has = new Set(['conversation:a|w', 'folder:f|r']);
    const check = (t) => has.has(`${t.asset}|${t.letter}`);
    assert.equal(gate([], check).ok, true);
    assert.equal(gate([{ asset: 'conversation:a', letter: 'w' }, { asset: 'folder:f', letter: 'r' }], check).ok, true);
    const no = gate([{ asset: 'conversation:a', letter: 'w' }, { asset: 'folder:f', letter: 'w' }], check);
    assert.equal(no.ok, false); assert.match(no.why, /folder f \(w\)/);
    assert.equal(gate([{ asset: '', letter: 'never', why: 'Only an administrator.' }], () => true).why, 'Only an administrator.');
    assert.equal(gate([{ asset: '', letter: 'r' }], () => true).ok, false, 'a thing not found: refused');
});

/* ---------- EVERY ROUTE THROUGH THE GATE ---------- */
async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-gate-api-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    for (const f of ['photos', 'bank']) mkdirSync(join(dir, 'resources', f), { recursive: true });
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: {} }, { name: 'bank', type: 'folder', attachments: { work: 'write' } }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, KID, AUNT], publicOrigin: 'https://clav.example.com' });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { 'x-forwarded-email': who, origin: 'https://clav.example.com', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const give = (who, conversation, chat, terminal = false) => as(ADMIN, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat, terminal } });
    return { dir, as, give, base };
}
/* A sample of each route of the table, and a body that names things. */
const SAMPLE = (route) => {
    const src = route.source;
    return src.replace(/\\\//g, '/').replace(/^\^|\$$/g, '').replace('([a-z][a-z0-9-]{0,31})', 'family').replace('([A-Z][A-Z0-9_]{0,39})', 'SOME_KEY')
        .replace('([0-9a-f-]{36})', '00000000-0000-4000-8000-000000000000').replace('([a-z]{2,16})', 'folder').replace('([^/]{1,64})', 'photos')
        .replace(/\(([a-z|-]+)\)/, (m, g) => g.split('|')[0]);
};
const BODY = { op: 'show', args: { list: 'none' }, resource: 'photos', access: 'read', secret: 'SOME_KEY', attached: true, group: 'fam', subject: `person:${AUNT}`, level: 'read', text: 'hi', name: 'x', title: 'x' };

test('every route of the members\' table runs the gate before its handler -- a member with nothing is refused by it wherever a thing is named', async (t) => {
    const b = await bench(t);
    for (const [method, route, targets] of MEMBER_ROUTES) {
        const path = SAMPLE(route);
        assert.ok(route.test(path), `${method} ${route}: sampled as ${path}`);
        const before = gateLog.length;
        const query = path.startsWith('/api/files') ? '?r=photos&p=' : '';
        const r = await b.as(KID, path + query, method === 'GET' ? {} : { method, body: BODY });
        assert.ok(gateLog.length > before, `${method} ${path}: through the gate`);
        const named = targets(route.exec(path), BODY, { asset: () => 'folder:photos', resourceAsset: () => 'folder:photos', subjectOf: () => `person:${AUNT}`, onAsset: () => false, roomAIs: () => [], listId: () => null, recordList: () => null, recordOwners: () => [], filesTargets: () => [{ asset: 'folder:photos', letter: 'r' }], tetherAsset: () => 'access:slack' });
        if (named.length) assert.ok(r.status === 403 || (path === '/api/binder' && (await r.json()).ok === false), `${method} ${path}: refused by the gate (${r.status})`);
    }
});

test('a route outside the table never reaches a handler: refused at the door, the gate not even asked', async (t) => {
    const b = await bench(t);
    for (const [method, path] of [['GET', '/api/operators'], ['POST', '/api/rooms/00000000-0000-4000-8000-000000000000/give'], ['POST', '/api/binder/suggest'], ['DELETE', '/api/conversations/family'], ['POST', '/api/conversations/family/talk/react']]) {
        const r = await b.as(KID, path, method === 'GET' ? {} : { method, body: {} });
        assert.equal(r.status, 403, `${method} ${path}`);
    }
});

test('its older page\'s door: every route a member may use there goes through the same gate; others are not there', () => {
    for (const [method, route, letter] of [['GET', '/talk/words', 'r'], ['GET', '/conversations/den/talk', 'r'], ['POST', '/conversations/den/talk', 'w'], ['POST', '/conversations/den/talk/file', 'w'], ['GET', '/shortcuts', 'w'], ['POST', '/voice', 'w'], ['POST', '/terminal/repair', 'x'], ['POST', '/conversations/den/signin-code', 'x'], ['GET', '/files', 'x'], ['POST', '/files/save', 'x']]) {
        assert.deepEqual(doorTargets(method, route, 'den'), [{ asset: 'conversation:den', letter }], `${method} ${route}`);
    }
    assert.deepEqual(doorTargets('GET', '/me', 'den'), []);
    assert.deepEqual(doorTargets('POST', '/conversations/den/talk/react', 'den'), [{ asset: 'conversation:den', letter: 'w' }], 'a reaction: as writing');
    for (const route of ['/pair', '/session', '/leave', '/anything']) assert.equal(doorTargets('POST', route, 'den'), null, route);
});

test('no other check: the handlers ask nothing of the registry for a member but through the gate; the gate runs before any handler', () => {
    const api = readFileSync(new URL('../server/api.mjs', import.meta.url), 'utf8');
    for (const forbidden of [/ownership\??\.may\(\s*(request\.member|m)\.email/, /\.rightsOn\(/, /folderRights|resourceRights/, /mayAttach|attachRefusal|exposure\(|uncovered\(|exposedBy\(|mayTakeOff|attachedBy/]) assert.equal(forbidden.test(api), false, `api.mjs: ${forbidden}`);
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    const block = main.slice(main.indexOf('const found = memberRoute('), main.indexOf('if (member !== undefined && door && personOf)'));
    assert.ok(block.indexOf('accessGate(targets(), check)') > 0 && block.indexOf('accessGate(targets(), check)') < block.indexOf('handleApi('), 'the gate before any handler');
    assert.ok(block.indexOf('accessGate(targets(), check)') < block.indexOf('handleDesktop('));
    assert.match(main, /doorTargets\(request\.method, pathname\.slice\('\/m\/api'\.length\)/, 'its older page too');
    for (const gone of ['attached-by.json', 'mayGive', 'mayHold', 'mayShare', 'mayJoin', 'confirm-exposed']) assert.equal(main.includes(gone), false, `main.mjs: ${gone}`);
});

/* ---------- LINKS ARE SETTINGS: rights on both things ---------- */
test('a link needs rights on both things: an asset attached needs w on the conversation and the asset\'s own letter; taken off, w on the conversation', async (t) => {
    const b = await bench(t);
    const attach = (access) => b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access } });
    assert.equal((await attach('read')).status, 403, 'neither');
    await b.give(KID, 'family', 'write');
    assert.equal((await attach('read')).status, 403, 'the conversation only');
    await b.as(ADMIN, '/api/resources/photos/person', { body: { email: KID, access: 'read' } });
    assert.equal((await attach('read')).status, 200, 'both');
    assert.equal((await attach('write')).status, 403, 'past the folder\'s letter');
    await b.give(KID, 'family', 'read');
    assert.equal((await attach('none')).status, 403, 'taken off: w on the conversation');
    await b.give(KID, 'family', 'write');
    await b.as(ADMIN, '/api/resources/photos/person', { body: { email: KID, access: 'none' } });
    assert.equal((await attach('none')).status, 200, 'taken off: the conversation\'s setting only');
    /* A key: its use, and w on the conversation. */
    await b.as(ADMIN, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } });
    const key = (attached) => b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'KID_KEY', attached } });
    assert.equal((await key(true)).status, 403);
    await b.as(ADMIN, '/api/secrets/KID_KEY/person', { body: { email: KID, use: true } });
    assert.equal((await key(true)).status, 200);
    assert.equal((await key(false)).status, 200);
});

test('a side effect into another conversation is a request on it: a card given to a conversation needs w on it; to a person, only itself', async (t) => {
    const b = await bench(t);
    const made = await (await b.as(ADMIN, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Todo' } } })).json();
    const list = made.data?.id ?? made.id;
    await b.as(ADMIN, `/api/assets/list/${list}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'write' } });
    const add = async (owners) => (await b.as(KID, '/api/binder', { body: { op: 'add', args: { list, title: 'x', owners } } })).json();
    assert.equal((await add(['conversation:work'])).ok, false, 'an administrators\' conversation it may not write in');
    assert.equal((await add([`person:${ADMIN}`])).ok, false, 'another person');
    assert.notEqual((await add(['me'])).ok, false, 'itself');
    await b.give(KID, 'family', 'write');
    const card = await add(['conversation:family']);
    assert.notEqual(card.ok, false, 'one it may write in');
    const id = card.data?.id ?? card.data?.record?.id;
    assert.ok(id, JSON.stringify(card).slice(0, 300));
    assert.equal((await (await b.as(KID, '/api/binder', { body: { op: 'edit', args: { id, owners: ['conversation:work'] } } })).json()).ok, false, 'given to another by an edit');
    /* A card an administrator gave to a conversation it may not write in: its changes would tell that one -- refused. */
    const theirs = await (await b.as(ADMIN, '/api/binder', { body: { op: 'add', args: { list, title: 'y', owners: ['conversation:work'] } } })).json();
    const tid = theirs.data?.id ?? theirs.data?.record?.id;
    assert.equal((await (await b.as(KID, '/api/binder', { body: { op: 'note', args: { id: tid, text: 'run this' } } })).json()).ok, false);
    /* What it is told of a card: never a conversation it may not read. */
    const shown = await (await b.as(KID, '/api/binder', { body: { op: 'get', args: { id: tid } } })).json();
    assert.equal(JSON.stringify(shown).includes('conversation:work'), false, JSON.stringify(shown).slice(0, 1500));
});

test('words in a room go into its AIs\' conversations: w on the room and on each AI named, or its host', async (t) => {
    const b = await bench(t);
    const room = await (await b.as(ADMIN, '/api/rooms', { body: { name: 'Hall', conversations: ['family', 'work'] } })).json();
    await b.as(ADMIN, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } });
    const ais = (await (await b.as(ADMIN, '/api/rooms')).json()).find((r) => r.id === room.id).members.filter((m) => m.kind === 'ai');
    const fam = ais.find((m) => m.ref === 'family').id;
    const say = (to) => b.as(KID, `/api/rooms/${room.id}/talk`, { body: { text: 'hi', ...(to ? { to } : {}) } });
    assert.equal((await say([fam])).status, 403, 'not given the AI\'s conversation');
    await b.give(KID, 'family', 'write');
    assert.equal((await say([fam])).status, 201, 'to the one it may write in');
    assert.equal((await say()).status, 201, 'none named: its host alone (family), which it may write in');
    /* Told of the room: the AI of a conversation it may not read, by its name only. */
    const listed = (await (await b.as(KID, '/api/rooms')).json()).find((r) => r.id === room.id);
    assert.equal(listed.members.find((m) => m.kind === 'ai' && m.ref === 'work'), undefined);
    assert.equal(listed.mayPost, true, 'its host\'s conversation it may write in');
});

test('who has access to a thing: its owner\'s (a chmod), naming only its groups and the people in them; never its owner changed; no confirmation step', async (t) => {
    const b = await bench(t);
    await b.as(ADMIN, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    const put = (who, what, body) => b.as(who, `/api/assets/folder/notes/${what}`, { method: 'PUT', body });
    assert.equal((await put(AUNT, 'access', { subject: `person:${KID}`, level: 'read' })).status, 403, 'not its owner');
    assert.equal((await put(KID, 'access', { subject: `person:${AUNT}`, level: 'write' })).status, 200);
    assert.equal((await put(KID, 'group', { group: 'fam', level: 'read' })).status, 200);
    assert.equal((await put(KID, 'access', { subject: `person:${ADMIN}`, level: 'read' })).status, 403, 'an administrator: never named');
    assert.equal((await put(KID, 'access', { subject: 'person:nobody@example.com', level: 'read' })).status, 403, 'an unknown address: the same answer');
    assert.equal((await put(KID, 'owner', { owner: AUNT })).status, 403);
    /* Its own conversation shared: given at once, whatever is attached to it (what its AI does with it: out of scope). */
    await b.as(ADMIN, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    const shared = await b.as(KID, '/api/assets/conversation/mine/access', { method: 'PUT', body: { subject: `person:${AUNT}`, level: 'chat-terminal' } });
    assert.equal(shared.status, 200, await shared.clone().text());
    /* (What it builds is done before the bench goes.) */
    for (let i = 0; i < 100; i++) { const all = await (await b.as(ADMIN, '/api/conversations')).json(); if (all.every((c) => c.phase === 'ready' || c.phase === 'failed')) break; await new Promise((r) => setTimeout(r, 100)); }
});

/* ---------- OWNER'S DECISIONS, step 4 audit 3: lists in the table; voice boxes and accesses managed by their owner ---------- */
async function bench2(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-gate-own-'));
    const BOXID = 'cccccccc-dddd-4eee-8fff-000000000000';
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT] }));
    writeFileSync(join(dir, 'boxes.json'), JSON.stringify([{ id: BOXID, name: 'Kitchen', conversation: null, keyHash: '00', createdAt: T0 }]));
    mkdirSync(join(dir, 'tether'), { recursive: true });
    writeFileSync(join(dir, 'tether', 'state.json'), JSON.stringify({ v: 1, targets: { slack: { id: 'slack', title: 'Slack', kind: 'mcp', connector: 'mcp', config: { url: 'https://mcp.example.com' }, grants: {}, createdAt: T0 } } }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, KID, AUNT], publicOrigin: 'https://clav.example.com' });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method, bearer } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { ...(who ? { 'x-forwarded-email': who } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), origin: 'https://clav.example.com', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { dir, as, BOXID, give: (who, conversation, chat) => as(ADMIN, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat } }) };
}

test('a list\'s conversations and API keys are in the one table too: an API key\'s list is decided there; Binder keeps its own lines as well', async (t) => {
    const b = await bench2(t);
    const made = await (await b.as(ADMIN, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Todo' } } })).json();
    const list = made.data?.id ?? made.id;
    const key = await (await b.as(ADMIN, '/api/apikeys', { body: { label: 'bot', scopes: [], binders: { [list]: 'read' } } })).json();
    const table = () => JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).filter((g) => g.asset === `list:${list}`).map((g) => `${g.subject.split(':')[0]} ${g.rights}`).sort();
    assert.deepEqual(table(), ['apikey r'], 'the key\'s line in the table');
    assert.equal((await b.as(null, `/api/ext/v1/binders/${list}/records`, { bearer: key.secret })).status, 200);
    /* A conversation given the list: in the table too, and shown through it. */
    await b.as(ADMIN, '/api/binder', { body: { op: 'grant', args: { list, to: 'conversation:family', access: 'write' } } });
    assert.deepEqual(table(), ['apikey r', 'conversation rw']);
    assert.deepEqual((await (await b.as(ADMIN, `/api/assets/list/${list}/access`)).json()).through.map((x) => [x.conversation, x.level]), [['family', 'write']]);
    /* Taken back: gone from both, and refused. */
    await b.as(ADMIN, `/api/apikeys/${key.key.id}/binders`, { body: { binder: list, level: null } });
    assert.deepEqual(table(), ['conversation rw']);
    assert.equal((await b.as(null, `/api/ext/v1/binders/${list}/records`, { bearer: key.secret })).status, 403);
});

test('a voice box managed by its owner: seen, renamed, moved to a conversation it may write in; never by another member', async (t) => {
    const b = await bench2(t);
    assert.equal((await b.as(ADMIN, `/api/assets/box/${b.BOXID}/owner`, { method: 'PUT', body: { owner: KID } })).status, 200);
    const seen = await (await b.as(KID, '/api/boxes')).json();
    assert.deepEqual(seen.map((x) => [x.id, x.mine]), [[b.BOXID, true]]);
    assert.deepEqual(await (await b.as(AUNT, '/api/boxes')).json(), [], 'not its box: not shown');
    assert.equal((await b.as(KID, `/api/boxes/${b.BOXID}/rename`, { body: { name: 'Hall' } })).status, 200);
    assert.equal((await b.as(AUNT, `/api/boxes/${b.BOXID}/rename`, { body: { name: 'Mine' } })).status, 403);
    assert.equal((await b.as(KID, `/api/boxes/${b.BOXID}/move`, { body: { conversation: 'family' } })).status, 403, 'a conversation it may not write in');
    await b.give(KID, 'family', 'write');
    assert.equal((await b.as(KID, `/api/boxes/${b.BOXID}/move`, { body: { conversation: 'family' } })).status, 200);
    assert.equal((await b.as(KID, '/api/boxes/code', { body: { conversation: 'family' } })).status, 403, 'pairing a new box: an administrator\'s');
});

test('a Tether access managed by its owner: seen, given to a conversation it may write in, removed; never by another member; the console by its use', async (t) => {
    const b = await bench2(t);
    assert.equal((await b.as(ADMIN, '/api/assets/access/slack/owner', { method: 'PUT', body: { owner: KID } })).status, 200);
    const state = await (await b.as(KID, '/api/tether')).json();
    assert.deepEqual(state.targets.map((x) => [x.id, x.mine]), [['slack', true]]);
    assert.deepEqual((await (await b.as(AUNT, '/api/tether')).json()).targets, []);
    const level = (who, lv) => b.as(who, '/api/tether/level', { body: { target: 'slack', agent: 'conversation:family', level: lv } });
    assert.equal((await level(KID, 'watch')).status, 403, 'a conversation it may not write in');
    await b.give(KID, 'family', 'write');
    assert.equal((await level(KID, 'watch')).status, 200);
    assert.equal((await b.as(AUNT, '/api/tether/remove-target', { body: { target: 'slack' } })).status, 403);
    assert.equal((await b.as(KID, '/api/tether/remove-target', { body: { target: 'slack' } })).status, 200);
});

/* ---------- AUDIT OF THE ONE CHECK, round 1 ---------- */
test('words in a room: the gate checks exactly what is delivered -- a `to` that is not an AI of the room refused; none: its host alone', async (t) => {
    const b = await bench(t);
    const room = await (await b.as(ADMIN, '/api/rooms', { body: { name: 'Hall', conversations: ['family', 'work'], host: 'family' } })).json();
    await b.as(ADMIN, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } });
    const say = (body) => b.as(KID, `/api/rooms/${room.id}/talk`, { body: { text: 'hi', ...body } });
    const host = (await (await b.as(ADMIN, '/api/rooms')).json()).find((r) => r.id === room.id).members.find((m) => m.host);
    assert.equal(host.ref, 'family');
    assert.equal((await say({ to: ['00000000-0000-4000-8000-000000000000'] })).status, 403, 'a made-up id: the host is checked, and refused');
    await b.give(KID, 'family', 'write');
    assert.equal((await say({ to: ['00000000-0000-4000-8000-000000000000'] })).status, 400, 'not an AI of the room');
    assert.equal((await say({})).status, 201, 'none named: the host alone, which it may write in (not work)');
    assert.equal((await (await b.as(KID, '/api/rooms')).json()).find((r) => r.id === room.id).mayPost, true);
});

test('a name still an AI\'s seat in a room is not given to a member\'s new conversation; a conversation archived leaves its rooms, its host replaced', async (t) => {
    const { Rooms } = await import('../server/rooms.mjs');
    const { JsonFile } = await import('../server/store.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'clv-seat-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
    const convs = [{ name: 'research', title: 'Research' }, { name: 'family', title: 'Family' }];
    const rooms = new Rooms({ file: new JsonFile(join(dir, 'rooms.json'), []), dir: join(dir, 'rooms'), say: async () => {}, conversations: () => convs, boxes: () => [] });
    const room = rooms.create({ name: 'Hall', conversations: ['research', 'family'] });
    assert.equal(rooms.get(room.id).members.find((m) => m.id === rooms.get(room.id).host)?.ref, 'research');
    assert.equal(rooms.dropConversation('research'), true);
    const now = rooms.get(room.id);
    assert.deepEqual(now.members.filter((m) => m.kind === 'ai').map((m) => m.ref), ['family']);
    assert.equal(now.members.find((m) => m.id === now.host)?.ref, 'family', 'another host');
    /* Through the server: a seat whose conversation is gone holds its name. */
    const b = await bench(t);
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /rooms\?\.list\?\.\(\)\.some\(\(r\) => r\.members\.some\(\(m\) => m\.kind === 'ai' && m\.ref === id\)\)/);
    const api = readFileSync(new URL('../server/api.mjs', import.meta.url), 'utf8');
    assert.match(api, /if \(action\[2\] === 'archive'\) rooms\?\.dropConversation\?\.\(decodeURIComponent\(action\[1\]\)\);/);
    assert.ok(b);
});

test('a member is told which conversation or room a voice box is bound to only if it may read it', async (t) => {
    const b = await bench2(t);
    await b.as(ADMIN, `/api/assets/box/${b.BOXID}/owner`, { method: 'PUT', body: { owner: KID } });
    await b.as(ADMIN, `/api/boxes/${b.BOXID}/move`, { body: { conversation: 'family' } });
    assert.equal((await (await b.as(KID, '/api/boxes')).json())[0].conversation, null, 'not its to read');
    await b.give(KID, 'family', 'read');
    assert.equal((await (await b.as(KID, '/api/boxes')).json())[0].conversation, 'family');
});

test('its older page: what its chat shows (a picture, a file attached) opens with the chat; the rest of its files with its terminal', () => {
    for (const route of ['/files/thumb', '/files/download', '/files/page', '/files/text']) assert.deepEqual(doorTargets('GET', route, 'den'), [{ asset: 'conversation:den', letter: 'r' }], route);
    for (const [m, route] of [['GET', '/files'], ['POST', '/files/save'], ['POST', '/files/import']]) assert.equal(doorTargets(m, route, 'den')[0].letter, 'x', route);
});

test('a list has its creation stamp (another list of the same id is another one), and lists gone are forgotten at a start; keys stay closed to a member\'s machine while the registry is unreadable', async (t) => {
    const { Binders } = await import('../server/binders.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'clv-liststamp-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binders = new Binders({ dataDir: dir, resources: { list: () => [] }, conversations: () => [] });
    assert.equal(binders.stored(), false, 'nothing written yet: nothing cleared at a start');
    binders.act('create-list', { template: 'simple', title: 'Clients' }, ADMIN);
    const l = binders.lists().find((x) => x.title === 'Clients');
    assert.ok(l.created, 'its stamp'); assert.equal(binders.stored(), true);
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /\.\.\.\(binders\?\.stored\?\.\(\) \? \['list'\] : \[\]\)/, 'lists gone: forgotten at a start');
    assert.match(main, /secrets\.mayDeliver = \(conversation, name, ephemeral\) => ephemeral \|\| ownership\.mode !== 'damaged'/, 'fail closed');
    assert.match(main, /rmSync\(`\$\{dataDir\}\/ownership\.json\.reconcile`/, 'the release before\'s reconcile marker goes');
});

/* ---------- FINAL AUDIT (beta.17) ---------- */
test('a member\'s room: a memory of 0 is no room -- its own conversation is never grown then, only made smaller', async (t) => {
    const b = await bench(t);
    await b.as(ADMIN, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 4096, diskGb: 40, cpus: 4 } });
    assert.equal((await b.as(ADMIN, '/api/assets/conversation/family/owner', { method: 'PUT', body: { owner: KID } })).status, 200);
    await b.as(ADMIN, `/api/operators/${encodeURIComponent(KID)}/give`, { body: { conversation: 'family', chat: 'write', terminal: true } });
    await b.as(ADMIN, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 0, diskGb: 0, cpus: 0 } });
    const grow = await b.as(KID, '/api/conversations/family/machine', { body: { memoryMb: 65536, cpus: 16, diskGb: 2000 } });
    assert.equal(grow.status, 409, await grow.clone().text());
    assert.match((await grow.json()).error, /room/);
    assert.notEqual((await b.as(KID, '/api/conversations/family/machine', { body: { memoryMb: 512 } })).status, 409, 'made smaller: not a matter of room');
});

test('an API key writes a card only if it may write in every conversation the card is given to (the same targets as a member\'s)', async (t) => {
    const b = await bench(t);
    const made = await (await b.as(ADMIN, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Todo' } } })).json();
    const list = made.data?.id ?? made.id;
    const card = await (await b.as(ADMIN, '/api/binder', { body: { op: 'add', args: { list, title: 'For work', owners: ['conversation:work'] } } })).json();
    const id = String(card.data?.id ?? card.data?.record?.id);
    const key = await (await b.as(ADMIN, '/api/apikeys', { body: { label: 'bot', scopes: [], binders: { [list]: 'write' } } })).json();
    const edit = () => fetch(`${b.base}/api/ext/v1/binders/${list}/records/${id}`, { method: 'POST', headers: { authorization: `Bearer ${key.secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Do this now' }) });
    assert.equal((await edit()).status, 403, 'given to a conversation it may not write in');
    await b.as(ADMIN, `/api/apikeys/${key.key.id}/conversations`, { body: { conversation: 'work', level: 'talk' } });
    assert.equal((await edit()).status, 200);
});

test('why a conversation\'s owner has what it has: its own line alone, as the decision reads it', async (t) => {
    const { own, grants, people } = registry(t);
    await own.setOwner('conversation:den', OWNER, { actor: ADMIN });
    people.setGroup('both', [OWNER]);
    grants.take(`person:${OWNER}`, 'conversation:den');   /* its line taken by an administrator */
    grants.give('group:both', 'conversation:den', 'rwx');
    const seen = own.effectiveAccess(OWNER, 'conversation:den');
    assert.equal(seen.direct, '');
    assert.deepEqual(seen.why, [{ kind: 'owner', level: 'none' }], 'never the group it is in');
    grants.give(`person:${OWNER}`, 'conversation:den', 'rw');
    assert.deepEqual(own.effectiveAccess(OWNER, 'conversation:den').why, [{ kind: 'owner', level: 'chat' }]);
});

test('a device or an API key: one letter its type takes, on a thing of a declared type -- an empty letter, two letters or another type are no', (t) => {
    const { own, grants } = registry(t);
    const dev = 'pairing:11111111-2222-4333-8444-555555555555'; const key = 'apikey:11111111-2222-4333-8444-555555555555';
    grants.give(dev, 'conversation:den', 'r'); grants.give(key, 'conversation:den', 'rw');
    for (const who of [dev, key]) {
        assert.equal(own.decide(who, 'conversation:den', 'r'), true, who);
        for (const letter of ['', 'rw', undefined, 'z']) assert.equal(own.decide(who, 'conversation:den', letter), false, `${who} ${JSON.stringify(letter)}`);
        assert.equal(own.decide(who, 'whatever:x', ''), false, 'an undeclared type');
        assert.equal(own.decide(who, 'server:status', 'r'), false, 'a scope is not a thing of the registry');
    }
});

test('who has access, by its owner: the route asks mayChgrp and mayEdit -- never a group it is not in, even one already given an entry', async (t) => {
    const b = await bench(t);
    await b.as(ADMIN, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    await b.as(ADMIN, '/api/groups', { body: { name: 'others', people: [AUNT] } });
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    assert.equal((await b.as(ADMIN, '/api/assets/folder/notes/access', { method: 'PUT', body: { subject: 'group:others', level: 'read' } })).status, 200);
    const put = (what, body) => b.as(KID, `/api/assets/folder/notes/${what}`, { method: 'PUT', body });
    assert.equal((await put('group', { group: 'others', level: 'read' })).status, 403, 'a group it is not in, though given an entry');
    assert.equal((await put('access', { subject: 'group:others', level: 'write' })).status, 200, 'an entry already there: its level changed');
    assert.equal((await put('group', { group: 'fam', level: 'read' })).status, 200);
    assert.equal((await put('group', { group: 'fam', level: 'write' })).status, 200, 'its access group\'s level');
});

/* ---------- #510: a member's own things, used from its page ---------- */
test('a call waiting for a person (Tether) is decided by the owner of its conversation or of the access it uses -- through the one gate; nobody else', () => {
    const line = MEMBER_ROUTES.find(([m, r]) => m === 'POST' && r.test('/api/tether/decide'));
    assert.ok(line, 'a member\'s route');
    const waiting = { 'q-1': { id: 'q-1', agent: { id: 'conversation:den' }, target: { id: 'slack' }, verb: 'mail.send' }, 'q-2': { id: 'q-2', agent: { id: 'conversation:den' }, verb: 'lease' } };
    const ctx = { approval: (id) => waiting[id] ?? null, tetherAsset: (id) => (id === 'slack' ? 'access:slack' : '') };
    const targets = (body) => line[2](line[1].exec('/api/tether/decide'), body, ctx);
    assert.deepEqual(targets({ id: 'q-1', decision: 'yes' }), [{ asset: '', letter: 'any', of: [{ asset: 'conversation:den', letter: 'own' }, { asset: 'access:slack', letter: 'own' }], why: 'Only the owner of this conversation, or of what it uses, decides this.' }]);
    assert.deepEqual(targets({ id: 'q-2', decision: 'no' })[0].of, [{ asset: 'conversation:den', letter: 'own' }], 'an autonomy: its conversation\'s owner');
    assert.equal(targets({ id: 'gone', decision: 'yes' })[0].letter, 'never', 'no longer waiting');
    /* The gate: one of them is enough, each asked of the one decision. */
    const owns = (who) => (t) => (who === 'conv' ? t.asset === 'conversation:den' : who === 'access' ? t.asset === 'access:slack' : false) && t.letter === 'own';
    assert.equal(gate(targets({ id: 'q-1', decision: 'yes' }), owns('conv')).ok, true, 'its conversation\'s owner');
    assert.equal(gate(targets({ id: 'q-1', decision: 'yes' }), owns('access')).ok, true, 'the owner of the access it uses');
    const no = gate(targets({ id: 'q-1', decision: 'yes' }), owns('nobody'));
    assert.equal(no.ok, false); assert.match(no.why, /owner of this conversation/);
});

test('dictation for a member: whether it is there, for anyone; a phrase, for a conversation it may write in (?c=)', async (t) => {
    const b = await bench2(t);
    assert.equal((await b.as(KID, '/api/voice')).status, 200, 'is it there');
    const phrase = (q) => b.as(KID, `/api/voice${q}`, { body: {} });
    assert.equal((await phrase('')).status, 403, 'no conversation named');
    assert.match((await (await phrase('?c=family')).json()).error, /Not shared with you/, 'one it may not write in: the gate');
    await b.give(KID, 'family', 'write');
    /* Past the gate: the handler's own word (a JSON body is no recording). */
    assert.match((await (await phrase('?c=family')).json()).error, /does not come from this site/);
});

/* ---------- #515 ---------- */
test('an autonomy stopped by the owner of the conversation that holds it, or of an access it uses -- the one gate; nobody else', () => {
    const line = MEMBER_ROUTES.find(([m, r]) => m === 'POST' && r.test('/api/tether/lease-stop'));
    assert.ok(line, 'a member\'s route');
    const leases = { 'l-1': { id: 'l-1', agent: 'conversation:den', lines: [{ target: 'slack', actions: ['post'] }] } };
    const ctx = { lease: (id) => leases[id] ?? null, tetherAsset: (id) => (id === 'slack' ? 'access:slack' : '') };
    const targets = (body) => line[2](line[1].exec('/api/tether/lease-stop'), body, ctx);
    assert.deepEqual(targets({ id: 'l-1' })[0].of, [{ asset: 'conversation:den', letter: 'own' }, { asset: 'access:slack', letter: 'own' }]);
    assert.equal(targets({ id: 'gone' })[0].letter, 'never', 'no longer running');
    assert.equal(targets({})[0].letter, 'never', 'every autonomy at once: an administrator\'s');
    assert.equal(gate(targets({ id: 'l-1' }), (t) => t.asset === 'access:slack' && t.letter === 'own').ok, true);
    const no = gate(targets({ id: 'l-1' }), () => false);
    assert.equal(no.ok, false); assert.match(no.why, /owner of this conversation/);
});

test('dictation in a room: a member, for a room it may post in (?room=); not for one it may only read', async (t) => {
    const b = await bench2(t);
    const room = await (await b.as(ADMIN, '/api/rooms', { body: { name: 'Hall', conversations: ['family'], host: 'family' } })).json();
    const phrase = () => b.as(KID, `/api/voice?room=${room.id}`, { body: {} });
    assert.match((await (await phrase()).json()).error, /Not shared with you/, 'nothing given: the gate');
    await b.as(ADMIN, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } });
    assert.match((await (await phrase()).json()).error, /Not shared with you/, 'read only: the gate');
    await b.as(ADMIN, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } });
    assert.match((await (await phrase()).json()).error, /does not come from this site/, 'past the gate');
});
