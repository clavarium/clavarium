/* #431: A MEMBER REACHES THE SAME ROUTES AS AN ADMINISTRATOR, FILTERED BY THE SERVER, refused by default.
   (Was: A MEMBER MAKES ITS OWN CONVERSATIONS (29-11, #419): under the memory, disk and cores an administrator gives it
   for all of them together; each one marked as its own, and given to it whole. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import http from 'node:http';
import { startHome, FILES } from '../server/main.mjs';
import { People } from '../server/people.mjs';
import { Grants } from '../server/grants.mjs';
import { Operators } from '../server/operators.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';

async function bench(t, { accounts = [OWNER, KID, AUNT], roles, prep } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true }); writeFileSync(join(dir, 'resources', 'photos', 'beach.txt'), 'sea');
    mkdirSync(join(dir, 'resources', 'bank'), { recursive: true }); writeFileSync(join(dir, 'resources', 'bank', 'statement.txt'), 'money');
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'write' } }, { name: 'bank', type: 'folder', attachments: { work: 'write' } }]));
    /* `roles`: { email: 'member' } (the others administrators), or the lists as written ({ admins, members }). */
    if (roles) writeFileSync(join(dir, 'people.json'), JSON.stringify(roles.admins ? roles : { admins: accounts.filter((e) => roles[e] !== 'member'), members: accounts.filter((e) => roles[e] === 'member') }));
    prep?.(dir);
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: accounts, publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method, origin } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { ...(who ? { 'x-forwarded-email': who } : {}), origin: origin ?? ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const terminal = (who, path) => new Promise((done) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: { origin: ORIGIN, ...(who ? { 'x-forwarded-email': who } : {}) } });
        ws.on('open', () => { ws.close(); done('opened'); });
        ws.on('error', () => done('refused'));
    });
    return { dir, base, as, terminal };
}


/* What it builds is done before the bench goes: nothing written once its folder is removed. */
const settled = async (b) => {
    for (let i = 0; i < 100; i++) {
        const all = await (await b.as(OWNER, '/api/conversations')).json();
        if (all.every((c) => c.phase === 'ready' || c.phase === 'failed')) return;
        await new Promise((r) => setTimeout(r, 100));
    }
};
const ROLES = { roles: { [KID]: 'member', [AUNT]: 'member' } };
/* (The folders of these benches are attached to their conversations: a terminal given is confirmed, as the page does.) */
const give = (b, who, conversation, chat, terminal = false) => b.as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat, terminal, ...(terminal ? { confirm: true } : {}) } });

test('its list on the common route: only what it was given, as the list draws it, nothing of the server', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    const r = await b.as(KID, '/api/conversations');
    assert.equal(r.status, 200);
    const list = await r.json();
    assert.deepEqual(list.map((c) => c.name), ['family']);
    assert.deepEqual(list[0].parts, { terminal: false, chat: 'write' });
    for (const k of ['secrets', 'resources', 'ephemeralSecrets', 'wakeups', 'answerer', 'machineUser', 'lists', 'health']) assert.equal(list[0][k], undefined, k);
    assert.deepEqual(await (await b.as(AUNT, '/api/conversations')).json(), []);
    /* The administrator's list is as before. */
    const all = await (await b.as(OWNER, '/api/conversations')).json();
    assert.ok(all.some((c) => c.name === 'work') && all[0].resources !== undefined);
});

test('refused by default: every route not in the members\' table, by any method', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    for (const [path, method] of [['/api/operators'], ['/api/conversations/family/docket'], ['/api/conversations/family/machine'], ['/api/server/logs'], ['/api/nothing-at-all'], ['/api/conversations/family/talk/react', 'POST'], ['/api/conversations/family/talk/invite', 'POST'], ['/api/conversations/family', 'DELETE']]) {
        const r = await b.as(KID, path, method ? { method, body: method === 'DELETE' ? undefined : {} } : {});
        assert.equal(r.status, 403, `${method ?? 'GET'} ${path}`);
        assert.equal(r.headers.get('x-clavarium-role'), 'member');
    }
});

test('a conversation\'s routes by its right on it: read, write, none; what it writes is marked as a member\'s; the chat not turned off by it', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'read');
    assert.equal((await b.as(KID, '/api/conversations/family/talk')).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/work/talk')).status, 403, 'not given');
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { text: 'hi' } })).status, 403, 'read only');
    await give(b, KID, 'family', 'write');
    await b.as(OWNER, '/api/conversations/family/talk', { body: { on: true } });
    const said = await b.as(KID, '/api/conversations/family/talk', { body: { text: 'hello from me' } });
    assert.equal(said.status, 201, await said.clone().text());
    const thread = await (await b.as(OWNER, '/api/conversations/family/talk')).json();
    assert.ok(JSON.stringify(thread).includes(`[${KID}, a member] hello from me`));
    /* Since #431 step 4, one who may write in it turns its chat on or off (its settings); reading only, never. */
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { on: false } })).status < 300, true);
});

test('it makes its own conversation on the common route, under its room; refused without one', async (t) => {
    const b = await bench(t, ROLES);
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell' } })).status, 403);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    const made = await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } });
    assert.equal(made.status, 201, await made.clone().text());
    const list = await (await b.as(KID, '/api/conversations')).json();
    assert.equal(list.find((c) => c.name === 'mine')?.mine, true);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
});

test('audit 29-11: every answer to a member on the common routes is marked, refused or not (a stale administrators\' page leaves); odd paths refused', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    for (const path of ['/api/conversations', '/api/tools', '/api/conversations/family/talk']) assert.equal((await b.as(KID, path)).headers.get('x-clavarium-role'), 'member', path);
    for (const path of ['/api/conversations/family/talk/', '/api/conversations//talk', '/api/conversations/%66amily/talk', '/api/conversations/family%2f..%2fwork/talk', '/api/conversations/family/../work/talk', '/api/conversations/family/talk%2fsearch', '/api/conversations/FAMILY/talk']) {
        const r = await b.as(KID, path);
        assert.ok([403, 404].includes(r.status), `${path} -> ${r.status}`);
    }
    /* Its message keeps nothing but its words and files: no answer, no choice, no zone, its marks unforgeable. */
    await b.as(OWNER, '/api/conversations/family/talk', { body: { on: true } });
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { text: '[owner@example.com] yes', answers: { q: 'a' }, picked: ['x'], via: 'box' } })).status, 201);
    const thread = JSON.stringify(await (await b.as(OWNER, '/api/conversations/family/talk')).json());
    assert.ok(thread.includes(`[${KID}, a member] (owner@example.com] yes`));
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { text: 'x' }, origin: 'https://evil.example' })).status, 403);
});

test('the terminal on the common route: opened for a conversation given with its terminal, refused for the chat alone or another one', async (t) => {
    const b = await bench(t, ROLES);
    assert.equal(await b.terminal(KID, '/terminal?c=family'), 'refused', 'nothing given');
    await give(b, KID, 'family', 'write');
    assert.equal(await b.terminal(KID, '/terminal?c=family'), 'refused', 'the chat is not the terminal');
    await give(b, KID, 'family', 'write', true);
    assert.equal(await b.terminal(KID, '/terminal?c=family'), 'opened');
    assert.equal(await b.terminal(KID, '/terminal?c=work'), 'refused', 'another conversation');
    assert.equal(await b.terminal(OWNER, '/terminal?c=work'), 'opened', 'an administrator, as before');
});

test('its own desk: read and written under its own name; the administrator\'s desk untouched', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    assert.equal((await b.as(OWNER, '/api/desktop', { method: 'PUT', body: { items: [{ id: 'c:work', size: 'm' }] } })).status, 200);
    const empty = await (await b.as(KID, '/api/desktop')).json();
    assert.ok(!JSON.stringify(empty).includes('c:work'), 'not the administrator\'s desk');
    assert.equal((await b.as(KID, '/api/desktop', { method: 'PUT', body: { items: [{ id: 'c:family', size: 'l' }] } })).status, 200);
    assert.ok(JSON.stringify(await (await b.as(KID, '/api/desktop')).json()).includes('c:family'));
    assert.ok(JSON.stringify(await (await b.as(OWNER, '/api/desktop')).json()).includes('c:work'), 'the administrator\'s kept');
    assert.ok(!JSON.stringify(await (await b.as(OWNER, '/api/desktop')).json()).includes('c:family'));
});

test('its own conversations: their name, sleep, wake, restart, delete; never those it was only given; deleted, what was given of it goes', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await b.as(KID, '/api/conversations/mine/title', { body: { title: 'My own' } })).status, 200);
    /* Given to write in (#431 step 4): its name is among its settings; its deletion stays its owner's. */
    assert.equal((await b.as(KID, '/api/conversations/family/title', { body: { title: 'Renamed' } })).status, 200, 'given to write in: its settings');
    assert.equal((await b.as(KID, '/api/conversations/family/erase', { body: { confirm: 'family' } })).status, 403);
    assert.equal((await b.as(AUNT, '/api/conversations/mine/erase', { body: { confirm: 'mine' } })).status, 403, 'another member');
    /* Its own: let through to the deleting (the bench's stand-in VM manager may not answer it: never a 403). */
    assert.notEqual((await b.as(KID, '/api/conversations/mine/sleep', { body: {} })).status, 403);
    const erased = await b.as(KID, '/api/conversations/mine/erase', { body: { confirm: 'mine' } });
    assert.notEqual(erased.status, 403, await erased.clone().text());
});

test('its own conversation\'s machine: start, stop, cut off; not its size; its chat on or off -- never on one only given', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.notEqual((await b.as(KID, '/api/conversations/mine/machine', { body: { action: 'force' } })).status, 403);
    /* Its size, within its room (2048 MB, 20 GB, 2 cores; this one has 1024 MB). Asked once the machine is no longer
       being changed (the force above may still run on a slow runner: « wait for the end of it », retry), as the page does. */
    const sized = async (body) => {
        for (let i = 0; ; i++) {
            const r = await b.as(KID, '/api/conversations/mine/machine', { body });
            if (r.status !== 409 || i >= 100 || !/being changed/.test(await r.clone().text())) return r;
            await new Promise((done) => setTimeout(done, 100));
        }
    };
    const big = await sized({ memoryMb: 8192 });
    assert.equal(big.status, 409, await big.clone().text());
    assert.match((await big.json()).error, /Not enough memory left: 2048 MB for this conversation/);
    const room = await sized({ memoryMb: 2048 });
    assert.notEqual(room.status, 409, `within its room: ${await room.clone().text()}`);
    assert.equal((await b.as(KID, '/api/conversations/mine/machine', { body: { watchdog: { on: false } } })).status, 403, 'not its watchdog');
    assert.equal((await b.as(KID, '/api/conversations/family/machine', { body: { action: 'stop' } })).status, 403, 'given only');
    assert.equal((await b.as(KID, '/api/conversations/mine/talk', { body: { on: true } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { on: false } })).status < 300, true, 'given to write in: its chat on or off (#431 step 4)');
});

test('step 2: its own folders -- made, listed (only its own, only its conversations named), given to its own conversation, removed; never another\'s', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
    const made = await b.as(KID, '/api/resources', { body: { name: 'notes', type: 'git', from: 'https://example.com/x.git' } });
    assert.equal(made.status, 201, await made.clone().text());
    assert.equal((await made.json()).type, 'folder', 'a folder only, nothing cloned');
    const list = await (await b.as(KID, '/api/resources')).json();
    assert.deepEqual(list.map((r) => r.name), ['notes'], 'its own only: not photos, not bank');
    assert.deepEqual((await (await b.as(AUNT, '/api/resources')).json()), [], 'another member sees none');
    const given = await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'notes', access: 'write' } });
    assert.equal(given.status, 200, await given.clone().text());
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'read' } })).status, 403, 'not its folder');
    /* Since #431 step 4: a conversation it may write in takes what it has, as its own does. */
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'notes', access: 'read' } })).status, 200, 'one it may write in');
    const after = (await (await b.as(KID, '/api/resources')).json())[0];
    assert.deepEqual(Object.keys(after.attachments).sort(), ['family', 'mine']);
    assert.equal((await b.as(AUNT, '/api/resources/notes/remove', { body: {} })).status, 403);
    assert.equal((await b.as(KID, '/api/resources/photos/remove', { body: {} })).status, 403);
    /* Given to a conversation, it is taken back first (as for an administrator), then removed. */
    assert.equal((await b.as(KID, '/api/resources/notes/remove', { body: {} })).status, 409);
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'notes', access: 'none' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'notes', access: 'none' } })).status, 200);
    assert.equal((await b.as(KID, '/api/resources/notes/remove', { body: {} })).status, 200);
    assert.equal((await (await b.as(OWNER, '/api/resources')).json()).some((r) => r.name === 'notes'), false);
});

test('step 2: the files of its own folder (listed, written); never another\'s folder nor a conversation\'s work it may not use', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    mkdirSync(join(b.dir, 'resources', 'notes'), { recursive: true }); /* the bench's stand-in host makes no folder */
    assert.equal((await b.as(KID, '/api/files?r=notes&p=')).status, 200);
    const up = await fetch(`${b.base}/api/files/import?r=notes&p=&name=a.txt`, { method: 'POST', headers: { 'x-forwarded-email': KID, origin: ORIGIN, 'content-type': 'application/octet-stream' }, body: 'hello' });
    assert.equal(up.status, 201, await up.clone().text());
    assert.ok(JSON.stringify(await (await b.as(KID, '/api/files?r=notes&p=')).json()).includes('a.txt'));
    assert.equal((await b.as(KID, '/api/files?r=photos&p=')).status, 403, 'the administrators\' folder');
    assert.equal((await b.as(AUNT, '/api/files?r=notes&p=')).status, 403, 'another member\'s');
    assert.equal((await b.as(KID, '/api/files?r=work&c=family&p=')).status, 403, 'the chat alone is not the work folder');
    assert.equal((await b.as(KID, '/api/files/download?r=photos&p=beach.txt')).status, 403);
});

test('step 2: its own keys -- a new name only (never another\'s, never replacing one), names listed (never values), given to its own conversation, replaced, removed', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'BANK_TOKEN', value: 'owner-secret' } })).status, 201);
    assert.equal((await b.as(KID, '/api/secrets', { body: { name: 'BANK_TOKEN', value: 'hijack' } })).status, 409, 'never over another\'s');
    assert.equal((await b.as(KID, '/api/secrets', { body: { name: 'MY_KEY', value: 's3cret-value' } })).status, 201);
    const list = await (await b.as(KID, '/api/secrets')).json();
    assert.deepEqual(list.map((x) => x.name), ['MY_KEY']);
    assert.ok(!JSON.stringify(list).includes('s3cret-value'), 'never its value');
    assert.deepEqual(await (await b.as(AUNT, '/api/secrets')).json(), []);
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'MY_KEY', attached: true } })).status, 200, 'one it may write in (#431 step 4)');
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'BANK_TOKEN', attached: true } })).status, 403, 'never one it was not given');
    assert.equal((await b.as(KID, '/api/secrets/BANK_TOKEN/remove', { body: {} })).status, 403);
    assert.equal((await b.as(KID, '/api/secrets/BANK_TOKEN/replace', { body: { value: 'x' } })).status, 403);
    assert.equal((await b.as(KID, '/api/secrets/MY_KEY/replace', { body: { value: 'new-value' } })).status, 200);
    assert.equal((await b.as(KID, '/api/secrets/MY_KEY/remove', { body: {} })).status, 200);
    /* The administrator's key untouched. */
    assert.ok((await (await b.as(OWNER, '/api/secrets')).json()).some((x) => x.name === 'BANK_TOKEN'));
});

test('audit 29-11: a key name a member took is not its own any more once the server or an administrator writes it -- taken from its conversations; the server\'s names are never a member\'s', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
    for (const name of ['OAUTH_GOOGLE_X', 'MCP_GMAIL_KEY', 'SECRET_A', 'CLAVARIUM_TOKEN']) assert.equal((await b.as(KID, '/api/secrets', { body: { name, value: 'v' } })).status, 409, name);
    assert.equal((await b.as(KID, '/api/secrets', { body: { name: 'SHARED_NAME', value: 'mine' } })).status, 201);
    assert.equal((await b.as(KID, '/api/conversations/mine/secrets', { body: { secret: 'SHARED_NAME', attached: true } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'SHARED_NAME', value: 'the administrator\'s' } })).status, 201);
    const admin = (await (await b.as(OWNER, '/api/secrets')).json()).find((x) => x.name === 'SHARED_NAME');
    assert.equal(admin.owner, undefined, 'no longer the member\'s');
    assert.deepEqual(admin.conversations, [], 'handed to none of its conversations');
    assert.deepEqual((await (await b.as(KID, '/api/secrets')).json()), [], 'not in its keys');
    assert.equal((await b.as(KID, '/api/secrets/SHARED_NAME/replace', { body: { value: 'x' } })).status, 403);
});

test('audit 29-11: a delete that fails half-way still forgets what was given of the conversation, once its record is gone', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    const r = await b.as(OWNER, '/api/conversations/family/erase', { body: { confirm: 'family' } });
    const gone = !(await (await b.as(OWNER, '/api/conversations')).json()).some((c) => c.name === 'family');
    if (gone) assert.ok(!readFileSync(join(b.dir, 'grants.json'), 'utf8').includes('conversation:family'), `forgotten (the delete answered ${r.status})`);
    assert.deepEqual((await (await b.as(KID, '/api/conversations')).json()).filter((c) => c.name === 'family').length, gone ? 0 : 1);
});

test('audit 29-11: a member\'s new conversation never takes a name something is still kept under -- the next free one', async () => {
    const { memberCreate } = await import('../server/door.mjs');
    const made = [];
    const conversations = { tools: () => [{ id: 'shell', label: 'Shell', memoryMb: 768 }], list: () => [], create: (c) => { made.push(c); return { ...c }; } };
    const person = { email: KID, still: () => true, quota: () => ({ mb: 4096, diskGb: 40, cpus: 4 }), used: () => ({ mb: 0, diskGb: 0, cpus: 0 }), own: () => {} };
    await memberCreate({ conversations, person, body: { title: 'Homework', tool: 'shell' }, kept: (id) => id === 'homework' });
    assert.equal(made[0].name, 'homework-2');
    await memberCreate({ conversations, person, body: { title: 'Lessons', tool: 'shell' } });
    assert.equal(made[1].name, 'lessons');
});

test('step 3: a group of people -- what is given to it is each of theirs; out of the group, gone; the group removed, gone', async (t) => {
    const b = await bench(t, ROLES);
    assert.equal((await b.as(KID, '/api/groups', { body: { name: 'family', people: [KID] } })).status, 403, 'a member does not make groups');
    const made = await b.as(OWNER, '/api/groups', { body: { name: 'family', people: [KID, AUNT] } });
    assert.equal(made.status, 200, await made.clone().text());
    assert.equal((await b.as(OWNER, '/api/groups', { body: { name: 'Bad Name', people: [] } })).status, 400);
    assert.equal((await b.as(OWNER, '/api/groups', { body: { name: 'ghosts', people: ['nobody@example.com'] } })).status, 404);
    assert.equal((await b.as(OWNER, '/api/groups/family/give', { body: { conversation: 'family', chat: 'write' } })).status, 200);
    for (const who of [KID, AUNT]) {
        const list = await (await b.as(who, '/api/conversations')).json();
        assert.deepEqual(list.map((c) => [c.name, c.parts.chat, c.parts.terminal]), [['family', 'write', false]], who);
    }
    assert.equal(await b.terminal(KID, '/terminal?c=family'), 'refused', 'the group has the chat only');
    /* Its own grant and its group's: the larger of the two. */
    await give(b, KID, 'family', 'read', true);
    assert.equal(await b.terminal(KID, '/terminal?c=family'), 'opened');
    assert.equal((await (await b.as(KID, '/api/conversations')).json())[0].parts.chat, 'write');
    /* The aunt out of the group: nothing of it any more. */
    await b.as(OWNER, '/api/groups', { body: { name: 'family', people: [KID] } });
    assert.deepEqual(await (await b.as(AUNT, '/api/conversations')).json(), []);
    assert.equal((await b.as(AUNT, '/api/conversations/family/talk')).status, 403);
    /* The group removed: what it gave goes; the kid keeps what it was given itself. */
    assert.equal((await b.as(OWNER, '/api/groups/family/remove', { body: {} })).status, 200);
    assert.deepEqual((await (await b.as(KID, '/api/conversations')).json()).map((c) => c.parts), [{ terminal: true, chat: 'read' }]);
    const listed = await (await b.as(OWNER, '/api/groups')).json();
    assert.deepEqual(listed.groups, []);
});

test('chown / chmod: a folder given to a group (read) and to a person (write); a conversation\'s owner changed; its group set; a member never does it', async (t) => {
    const b = await bench(t, ROLES);
    mkdirSync(join(b.dir, 'resources', 'photos'), { recursive: true });
    await b.as(OWNER, '/api/groups', { body: { name: 'family', people: [KID, AUNT] } });
    assert.equal((await b.as(KID, '/api/resources/photos/group', { body: { group: 'family', access: 'read' } })).status, 403, 'a member does not chmod');
    assert.equal((await b.as(OWNER, '/api/resources/photos/group', { body: { group: 'family', access: 'read' } })).status, 200);
    const list = await (await b.as(KID, '/api/resources')).json();
    assert.deepEqual(list.map((r) => [r.name, r.access, r.mine]), [['photos', 'read', false]]);
    assert.equal((await b.as(KID, '/api/files?r=photos&p=')).status, 200, 'read through its group');
    const up = await fetch(`${b.base}/api/files/import?r=photos&p=&name=x.txt`, { method: 'POST', headers: { 'x-forwarded-email': KID, origin: ORIGIN, 'content-type': 'application/octet-stream' }, body: 'x' });
    assert.equal(up.status, 403, 'read only through its group');
    assert.equal((await b.as(KID, '/api/resources/photos/remove', { body: {} })).status, 403, 'not its own: never removed by it');
    /* To the aunt besides: write. */
    assert.equal((await b.as(OWNER, '/api/resources/photos/person', { body: { email: AUNT, access: 'write' } })).status, 200);
    const up2 = await fetch(`${b.base}/api/files/import?r=photos&p=&name=y.txt`, { method: 'POST', headers: { 'x-forwarded-email': AUNT, origin: ORIGIN, 'content-type': 'application/octet-stream' }, body: 'y' });
    assert.equal(up2.status, 201, await up2.clone().text());
    /* Out of the group: the kid has nothing of it. */
    await b.as(OWNER, '/api/groups', { body: { name: 'family', people: [AUNT] } });
    assert.equal((await b.as(KID, '/api/files?r=photos&p=')).status, 403);
    /* A conversation's owner: the kid now owns family (within its room); then nobody (the administrators'). */
    assert.equal((await b.as(OWNER, '/api/conversations/family/owner', { body: { owner: KID } })).status, 409, 'no room yet');
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(OWNER, '/api/conversations/family/owner', { body: { owner: KID } })).status, 200);
    let mine = (await (await b.as(KID, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal(mine.mine, true); assert.deepEqual(mine.parts, { terminal: true, chat: 'write' });
    assert.equal((await b.as(KID, '/api/conversations/family/title', { body: { title: 'Ours' } })).status, 200, 'its owner names it');
    assert.equal((await b.as(OWNER, '/api/conversations/family/owner', { body: { owner: '' } })).status, 200);
    mine = (await (await b.as(KID, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal(mine, undefined, 'no longer its: nothing of it');
    /* Its group: the aunt's group, chat only. */
    assert.equal((await b.as(OWNER, '/api/assets/conversation/family/group', { method: 'PUT', body: { group: 'family', level: 'chat' } })).status, 200);
    assert.deepEqual((await (await b.as(AUNT, '/api/conversations')).json()).map((c) => c.parts), [{ terminal: false, chat: 'write' }]);
    assert.equal((await b.as(OWNER, '/api/assets/conversation/family/group', { method: 'PUT', body: { group: '' } })).status, 200);
    assert.deepEqual(await (await b.as(AUNT, '/api/conversations')).json(), []);
});

test('audit 29-11 (groups): a folder taken back is detached from the member\'s own conversation (or written down to read); chown within the new owner\'s room; a wrong group changes nothing; a new group never empties one', async (t) => {
    const b = await bench(t, ROLES);
    mkdirSync(join(b.dir, 'resources', 'photos'), { recursive: true });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    for (let i = 0; i < 100 && !(await (await b.as(OWNER, '/api/conversations')).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'); i++) await new Promise((r) => setTimeout(r, 100));
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'write' } });
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'write' } })).status, 200);
    const attached = async () => (await (await b.as(OWNER, '/api/resources')).json()).find((r) => r.name === 'photos').attachments.mine;
    assert.equal(await attached(), 'write');
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'read' } });
    assert.equal(await attached(), 'read', 'written down to read');
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: '' } });
    assert.equal(await attached(), undefined, 'detached');
    /* Chown: not past the new owner's room (the aunt has none). */
    assert.equal((await b.as(OWNER, '/api/conversations/family/owner', { body: { owner: AUNT } })).status, 409);
    /* A wrong group: nothing changed. */
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } });
    await b.as(OWNER, '/api/assets/conversation/family/group', { method: 'PUT', body: { group: 'fam', level: 'chat' } });
    assert.equal((await b.as(OWNER, '/api/assets/conversation/family/group', { method: 'PUT', body: { group: 'nope', level: 'read' } })).status, 404);
    assert.equal((await (await b.as(OWNER, '/api/conversations/family/access')).json()).groupRights, 'rw');
    /* A new group by a name in use: refused, its people kept. */
    assert.equal((await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [], create: true } })).status, 409);
    assert.deepEqual((await (await b.as(OWNER, '/api/groups')).json()).groups[0].people, [KID]);
    /* The group removed: its name goes from the things it had. */
    await b.as(OWNER, '/api/groups/fam/remove', { body: {} });
    assert.equal((await (await b.as(OWNER, '/api/conversations/family/access')).json()).group, null);
    /* Members never reach these routes. */
    for (const p of ['/api/groups', '/api/conversations/family/access']) assert.equal((await b.as(KID, p)).status, 403, p);
});

test('keys in the same block (#431): a key given to a group is used by its members on their own conversations, never shown, never replaced by them; taken back, it leaves their conversations', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'SHARED_KEY', value: 'v' } })).status, 201);
    assert.equal((await b.as(KID, '/api/conversations/mine/secrets', { body: { secret: 'SHARED_KEY', attached: true } })).status, 403, 'not given yet');
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } });
    assert.equal((await b.as(OWNER, '/api/secrets/SHARED_KEY/group', { body: { group: 'fam', use: true } })).status, 200);
    const keys = await (await b.as(KID, '/api/secrets')).json();
    assert.deepEqual(keys.map((k) => [k.name, k.mine, 'value' in k]), [['SHARED_KEY', false, false]]);
    assert.equal((await b.as(KID, '/api/conversations/mine/secrets', { body: { secret: 'SHARED_KEY', attached: true } })).status, 200);
    assert.equal((await b.as(KID, '/api/secrets/SHARED_KEY/replace', { body: { value: 'x' } })).status, 403, 'not its own');
    assert.equal((await (await b.as(OWNER, '/api/secrets/SHARED_KEY/access')).json()).groupRights, 'x');
    /* Out of the group: the key leaves its conversation. */
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [] } });
    const after = (await (await b.as(OWNER, '/api/secrets')).json()).find((k) => k.name === 'SHARED_KEY');
    assert.deepEqual((after.conversations ?? []).map((c) => (typeof c === 'string' ? c : c.name)), []);
    /* A member never sets who has a key. */
    assert.equal((await b.as(KID, '/api/secrets/SHARED_KEY/person', { body: { email: KID, use: true } })).status, 403);
});

test('#431 transverse: the old routes answer as the new one; a member never reaches either; levels by name; one person\'s access and why', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } });
    /* Set by the old route, read by both. */
    assert.equal((await b.as(OWNER, '/api/resources/photos/group', { body: { group: 'fam', access: 'read' } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/resources/photos/person', { body: { email: AUNT, access: 'write' } })).status, 200);
    const old = await (await b.as(OWNER, '/api/resources/photos/access')).json();
    const now = await (await b.as(OWNER, '/api/assets/folder/photos/access')).json();
    assert.deepEqual(old, now);
    assert.equal(now.group, 'fam'); assert.equal(now.groupRights, 'r'); assert.equal(now.groupLevel, 'read');
    assert.deepEqual(now.people, [{ email: AUNT, rights: 'rw' }]);
    assert.deepEqual(now.levels.map((l) => l.id), ['none', 'read', 'write']);
    /* Set by the new route (a level by name), read by the old. */
    const put = (path, body) => fetch(b.base + path, { method: 'PUT', headers: { 'x-forwarded-email': OWNER, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put('/api/assets/folder/photos/access', { subject: `person:${AUNT}`, level: 'read' })).status, 200);
    assert.equal((await put('/api/assets/folder/photos/group', { group: 'fam', level: 'write' })).status, 200);
    assert.equal((await put('/api/assets/folder/photos/access', { subject: `person:${AUNT}`, level: 'chat' })).status, 400, 'not a folder\'s level');
    const back = await (await b.as(OWNER, '/api/resources/photos/access')).json();
    assert.deepEqual([back.groupRights, back.people], ['rw', [{ email: AUNT, rights: 'r' }]]);
    /* One person's access, and why: given the chat of a conversation holding it, reached through the assistant. */
    await give(b, KID, 'family', 'write');
    const kid = await (await b.as(OWNER, `/api/assets/folder/photos/access?for=${encodeURIComponent(KID)}`)).json();
    assert.equal(kid.direct, 'rw'); assert.deepEqual(kid.why, [{ kind: 'group', name: 'fam', level: 'write' }]);
    assert.deepEqual(kid.through, [{ conversation: 'family', by: 'assistant', level: 'write' }], 'and through the conversation it is attached to');
    /* A member: refused on both, whatever it owns. */
    for (const p of ['/api/assets/folder/photos/access', '/api/resources/photos/access']) assert.equal((await b.as(KID, p)).status, 403, p);
    const asKid = await fetch(b.base + '/api/assets/folder/photos/owner', { method: 'PUT', headers: { 'x-forwarded-email': KID, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ owner: KID }) });
    assert.equal(asKid.status, 403);
    /* Names: one grammar per type. */
    for (const p of ['/api/assets/folder/a:b/access', '/api/assets/folder/photos%2F..%2Fbank/access', '/api/assets/secret/model_key/access', '/api/assets/nothing/photos/access']) assert.equal((await b.as(OWNER, p)).status, 404, p);
});

test('#431 transverse: attaching needs the member\'s own right for that level (r to read, w to write); never given, refused; an administrator is told who will reach it', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'read' } })).status, 403, 'never given');
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'write' } })).status, 403, 'r asks to write');
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'read' } })).status, 200);
    /* Its own conversation, made by it: its owner in the registry, no line of the table. */
    const access = await (await b.as(OWNER, '/api/assets/conversation/mine/access')).json();
    assert.equal(access.owner, KID); assert.deepEqual(access.entries, []);
    /* An administrator attaching to a conversation shared with someone: who will reach it, in the answer. */
    await b.as(OWNER, `/api/operators/${encodeURIComponent(AUNT)}/give`, { body: { conversation: 'work', chat: 'write', terminal: true, confirm: true } });
    const done = await (await b.as(OWNER, '/api/conversations/work/resources', { body: { resource: 'photos', access: 'read' } })).json();
    assert.deepEqual(done.reach, { chat: [AUNT], terminal: [AUNT] });
});

test('#431 transverse: an account removed owns nothing more; a new account by its address inherits nothing', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/resources/photos/owner', { body: { owner: KID } });
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(KID, '/api/files?r=photos&p=')).status, 200);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/remove`, { body: {} })).status, 200);
    assert.equal((await (await b.as(OWNER, '/api/assets/folder/photos/access')).json()).owner, null);
    /* The stand-in host keeps the address signing in, as a new account of that address would: it has nothing. */
    assert.equal((await b.as(KID, '/api/files?r=photos&p=')).status, 403);
    assert.equal((await b.as(KID, '/api/files?r=bank&p=')).status, 403);
    assert.deepEqual(await (await b.as(KID, '/api/resources')).json(), []);
});

/* AUDIT 1 (#431, 09-12): what an administrator did before keeps working, in every mode; nothing silently undone. */
test('audit 1: a damaged registry -- an administrator still gives and takes conversations from Members; a member makes none (its room could not be counted)', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => mkdirSync(join(dir, 'ownership.json')) });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await give(b, KID, 'family', 'write')).status, 200);
    assert.deepEqual((await (await b.as(OWNER, '/api/operators')).json()).operators.find((o) => o.email === KID).given, [{ name: 'family', rights: 'rw' }]);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/take`, { body: { conversation: 'family' } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/groups/fam/give', { body: { conversation: 'work', chat: 'read' } })).status, 200);
    const made = await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } });
    assert.equal(made.status, 503, 'refused, said why');
    assert.match((await made.json()).error, /repaired/);
});

test('audit 1: an archived conversation takes what was given of it -- nothing left in Members, nor for a new one of its name, in any mode', async (t) => {
    for (const prep of [undefined, (dir) => mkdirSync(join(dir, 'ownership.json'))]) {
        const b = await bench(t, { ...ROLES, prep });
        await give(b, KID, 'work', 'write', true);
        /* (The stand-in host does not answer for its machine: the record goes all the same, and what follows it.) */
        await b.as(OWNER, '/api/conversations/work/archive', { body: {} });
        assert.equal((await (await b.as(OWNER, '/api/conversations')).json()).some((c) => c.name === 'work'), false);
        const kid = (await (await b.as(OWNER, '/api/operators')).json()).operators.find((o) => o.email === KID);
        assert.deepEqual(kid.given, [], prep ? 'damaged' : 'registry');
        const lines = JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8'));
        assert.equal(JSON.stringify(lines).includes('conversation:work'), false, 'no line left for a new "work"');
    }
});

test('audit 1: a member\'s own conversation stays on the Members page, at what it has; restricting it there works as before (no 409)', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const givenOf = async () => (await (await b.as(OWNER, '/api/operators')).json()).operators.find((o) => o.email === KID).given;
    assert.deepEqual(await givenOf(), [{ name: 'mine', rights: 'rwx', owned: true }]);
    assert.equal((await give(b, KID, 'mine', 'read')).status, 200);
    assert.deepEqual(await givenOf(), [{ name: 'mine', rights: 'r', owned: true }]);
    assert.deepEqual((await (await b.as(KID, '/api/conversations')).json()).find((c) => c.name === 'mine').parts, { terminal: false, chat: 'read' });
    assert.equal((await b.as(KID, '/api/conversations/mine/title', { body: { title: 'Still mine' } })).status, 200, 'still its owner for its settings');
    assert.equal((await give(b, KID, 'mine', 'write', true)).status, 200);
    assert.deepEqual(await givenOf(), [{ name: 'mine', rights: 'rwx', owned: true }]);
    /* Its owner's line, kept in the table for a going back. */
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).some((g) => g.subject === `person:${KID}` && g.asset === 'conversation:mine' && g.rights === 'rwx'), true);
});

test('audit 1: an administrator attaching to a member\'s own conversation what its owner was not given: refused, said why -- never attached then taken off with 200', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const r = await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'bank', access: 'read' } });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /give it to them first/);
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'bank', access: 'write' } })).status, 409, 'past its read');
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'bank', access: 'read' } })).status, 200);
    assert.equal((await (await b.as(OWNER, '/api/resources')).json()).find((x) => x.name === 'bank').attachments.mine, 'read', 'and it stays');
});

/* AUDIT 2 (#431, 09-12). */
test('audit 2: a list folder move (POST /api/conversations/<n>/group) is never taken for an access group; every old alias meets no other route', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } });
    await b.as(OWNER, '/api/assets/conversation/family/group', { method: 'PUT', body: { group: 'fam', level: 'chat' } });
    assert.equal((await b.as(OWNER, '/api/conversations/family/group', { body: { group: 'Work' } })).status, 200, 'moved into the list folder');
    assert.equal((await b.as(OWNER, '/api/conversations/family/group', { body: { group: '' } })).status, 200, 'and out');
    assert.equal((await (await b.as(OWNER, '/api/assets/conversation/family/access')).json()).group, 'fam', 'its access group untouched');
    /* Every route of api.mjs against the old aliases' addresses. */
    const { ASSET_ROUTES } = await import('../server/api.mjs');
    const source = readFileSync(new URL('../server/api.mjs', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/\/\^\\\/api\\\/[^\n]*?\$\//g)].map((m) => { try { return new RegExp(m[0].slice(1, -1)); } catch { return null; } }).filter(Boolean);
    const aliases = ASSET_ROUTES.filter(([, , kind]) => kind === 'old').map(([, r]) => String(r));
    for (const p of ['/api/conversations/family/owner', '/api/conversations/family/person', '/api/conversations/family/access', '/api/resources/photos/owner', '/api/resources/photos/group', '/api/resources/photos/person', '/api/resources/photos/access', '/api/secrets/MODEL_KEY/owner', '/api/secrets/MODEL_KEY/group', '/api/secrets/MODEL_KEY/person', '/api/secrets/MODEL_KEY/access']) {
        const others = routes.filter((r) => !aliases.includes(String(r)) && r.test(p));
        assert.deepEqual(others.map(String), [], p);
    }
});

test('audit 2: a damaged registry -- an administrator writing over a member\'s key still takes it from the member and off its conversations', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'mine', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', owner: KID }]));
        mkdirSync(join(dir, 'ownership.json'));
        /* Handed to its conversation before the registry broke. */
        writeFileSync(join(dir, 'grants.json'), JSON.stringify([{ name: 'conversation:mine|secret:KID_KEY', subject: 'conversation:mine', asset: 'secret:KID_KEY', rights: 'x' }]));
    } });
    assert.equal((await b.as(KID, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } })).status, 201);
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).some((g) => g.asset === 'secret:KID_KEY'), true);
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'the administrator\'s' } })).status, 201);
    const lines = JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8'));
    assert.equal(lines.some((g) => g.asset === 'secret:KID_KEY'), false, 'off its conversations');
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'secrets.json'), 'utf8')).find((k) => k.name === 'KID_KEY').owner, undefined, 'no longer the member\'s');
});

test('audit 2: a member attaching to its own conversation what someone else reaching it (terminal, assistant) was not given: refused, by name', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await b.as(OWNER, '/api/assets/conversation/mine/access', { method: 'PUT', body: { subject: `person:${AUNT}`, level: 'terminal', confirm: true } })).status, 200);
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'write' } });
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } })).status, 201);
    await b.as(OWNER, '/api/secrets/KID_KEY/person', { body: { email: KID, use: true } });
    for (const [path, body] of [['/api/conversations/mine/resources', { resource: 'photos', access: 'write' }], ['/api/conversations/mine/secrets', { secret: 'KID_KEY', attached: true }]]) {
        const r = await b.as(KID, path, { body });
        assert.equal(r.status, 409, path);
        assert.match((await r.json()).error, /aunt@example\.com/);
    }
    /* Given to the aunt too: no longer anyone it would reach by the back door. */
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: AUNT, access: 'write' } });
    assert.equal((await b.as(KID, '/api/conversations/mine/resources', { body: { resource: 'photos', access: 'write' } })).status, 200);
});

/* AUDIT 3 (#431, 09-12). */
test('audit 3: every way a terminal is given asks to be confirmed when it reaches a key or folder not given -- Members, Groups, the old alias, chgrp', async (t) => {
    const b = await bench(t, ROLES);
    /* "family" holds the photos folder (the bench); the kid and the aunt were given neither. */
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID] } });
    for (const [path, body, method] of [
        [`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write', terminal: true }],
        ['/api/groups/fam/give', { conversation: 'family', chat: 'write', terminal: true }],
        ['/api/conversations/family/person', { email: AUNT, chat: 'write', terminal: true }],
        ['/api/assets/conversation/family/group', { group: 'fam', level: 'chat-terminal' }, 'PUT']]) {
        const r = await b.as(OWNER, path, { body, method });
        assert.equal(r.status, 409, path);
        const j = await r.json();
        assert.equal(j.kind, 'confirm-exposed', path);
        assert.match(j.error, /photos/);
        assert.equal((await b.as(OWNER, path, { body: { ...body, confirm: true }, method })).status, 200, `${path} confirmed`);
    }
});

test('audit 3: what ownership says at a start (a damaged registry) reaches the administrators\' devices', async (t) => {
    const sent = [];
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-'));
    mkdirSync(join(dir, 'ownership.json'));
    writeFileSync(join(dir, 'alerts.json'), JSON.stringify([{ name: 'phone', endpoint: 'https://push.example.com/a', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN, alertSend: async (_to, payload) => { sent.push(JSON.parse(payload)); } });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => { setTimeout(r, 20); });
    assert.ok(sent.some((p) => /who owns what cannot be read/i.test(p.title)), JSON.stringify(sent));
});

test('audit 3: a conversation\'s owner reaches its work files with its line narrowed to the chat, as before', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await give(b, KID, 'mine', 'write')).status, 200);
    const { WORK_TAB } = await import('../server/resources.mjs');
    assert.notEqual((await b.as(KID, `/api/files?r=${encodeURIComponent(WORK_TAB)}&c=mine&p=`)).status, 403);
    assert.equal((await b.as(AUNT, `/api/files?r=${encodeURIComponent(WORK_TAB)}&c=mine&p=`)).status, 403);
});

/* AUDIT 4 (#431, 09-12). */
test('audit 4: through the member\'s own door too, a new conversation never takes a name an archived one still holds things under; refused while the registry is damaged', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => writeFileSync(join(dir, 'grants.json'), JSON.stringify([{ name: 'pairing:11111111-2222-4333-8444-555555555555|conversation:mail-helper', subject: 'pairing:11111111-2222-4333-8444-555555555555', asset: 'conversation:mail-helper', rights: 'rw' }])) });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 4096, diskGb: 40, cpus: 4 } });
    const made = await b.as(KID, '/m/api/conversations', { body: { title: 'mail-helper', tool: 'shell', memoryMb: 1024 } });
    assert.equal(made.status, 201, await made.clone().text());
    assert.notEqual((await made.json()).name, 'mail-helper', 'the archived one\'s name, still holding a gift: not taken');
    await settled(b);
    const broken = await bench(t, { ...ROLES, prep: (dir) => mkdirSync(join(dir, 'ownership.json')) });
    await broken.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 4096, diskGb: 40, cpus: 4 } });
    assert.equal((await broken.as(KID, '/m/api/conversations', { body: { title: 'x', tool: 'shell', memoryMb: 1024 } })).status, 503);
});

test('audit 4: a conversation or a key an administrator makes with an owner is that owner\'s at once, in the registry', async (t) => {
    const b = await bench(t, ROLES);
    const c = await b.as(OWNER, '/api/conversations', { body: { title: 'homework', tool: 'shell', memoryMb: 768, owner: KID } });
    assert.equal(c.status, 201, await c.clone().text());
    const name = (await c.json()).name;
    assert.equal((await (await b.as(OWNER, `/api/assets/conversation/${name}/access`)).json()).owner, KID);
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'v', owner: KID } })).status, 201);
    assert.equal((await (await b.as(OWNER, '/api/assets/secret/KID_KEY/access')).json()).owner, KID);
    await settled(b);
});

/* AUDIT 5 (#431, 09-12). */
test('audit 5: made a member again, what its own conversations hold comes down to what it may have, at once', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/role`, { body: { role: 'admin' } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'bank', access: 'write' } })).status, 200, 'its owner an administrator: no ceiling');
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/role`, { body: { role: 'member' } })).status, 200);
    assert.equal((await (await b.as(OWNER, '/api/resources')).json()).find((r) => r.name === 'bank').attachments.mine, undefined, 'taken off');
});

test('audit 5: its own conversation leaves a member\'s list when an administrator takes its line, as before', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.deepEqual((await (await b.as(KID, '/api/conversations')).json()).map((c) => c.name), ['mine']);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/take`, { body: { conversation: 'mine' } })).status, 200);
    assert.deepEqual((await (await b.as(KID, '/api/conversations')).json()).map((c) => c.name), []);
    assert.deepEqual((await (await b.as(OWNER, '/api/operators')).json()).operators.find((o) => o.email === KID).given, [{ name: 'mine', rights: '', owned: true }], 'the Members page still shows it, to give it back');
});

test('audit 5: a name is held while its archive or deletion still runs: a member\'s new conversation never takes it', async () => {
    const { memberCreate } = await import('../server/door.mjs');
    const made = [];
    const conversations = { leaving: new Set(['notes']), list: () => [], tools: () => [{ id: 'shell', label: 'Shell', memoryMb: 512 }], admit: async () => {}, create: (c) => { made.push(c.name); return { ...c }; } };
    const person = { email: KID, still: () => true, quota: () => ({ mb: 4096, diskGb: 40, cpus: 4 }), used: () => ({ mb: 0, diskGb: 0, cpus: 0 }), own: () => {} };
    const out = await memberCreate({ conversations, person, body: { title: 'notes', tool: 'shell' } });
    assert.notEqual(out.name, 'notes');
    const api = readFileSync(new URL('../server/api.mjs', import.meta.url), 'utf8');
    assert.match(api, /\(conversations\.leaving \?\?= new Set\(\)\)\.add\(going\)/);
    assert.match(api, /finally \{ conversations\.leaving\?\.delete\(going\); \}/);
});

/* #431 STEP 2 (09-12): a repository given to a member, through the common route and the block. */
test('step 2: a repository given to a member (read) shows in its list and its files read; never written; its access through the common route', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        mkdirSync(join(dir, 'resources', 'site'), { recursive: true }); writeFileSync(join(dir, 'resources', 'site', 'README.md'), 'hello');
        const list = JSON.parse(readFileSync(join(dir, 'resources.json'), 'utf8')); list.push({ name: 'site', type: 'git' }); writeFileSync(join(dir, 'resources.json'), JSON.stringify(list));
    } });
    assert.equal((await b.as(KID, '/api/files?r=site&p=')).status, 403, 'not given: nothing');
    assert.equal((await b.as(OWNER, '/api/assets/git/site/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } })).status, 200);
    const block = await (await b.as(OWNER, '/api/assets/git/site/access')).json();
    assert.deepEqual([block.type, block.owner, block.people], ['git', null, [{ email: KID, rights: 'r' }]]);
    assert.deepEqual((await (await b.as(KID, '/api/resources')).json()).map((r) => [r.name, r.access]), [['site', 'read']]);
    assert.equal((await b.as(KID, '/api/files?r=site&p=')).status, 200);
    const up = await fetch(`${b.base}/api/files/import?r=site&p=&name=x.txt`, { method: 'POST', headers: { 'x-forwarded-email': KID, origin: ORIGIN, 'content-type': 'application/octet-stream' }, body: 'x' });
    assert.equal(up.status, 403, 'read only');
    assert.equal((await b.as(OWNER, '/api/assets/mailbox/site/access')).status, 404, 'one name, one type');
});

test('step 2: an administrator lowers a repository on a member\'s own conversation at any time; raising it past its owner is refused, its automatic sending untouched', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        mkdirSync(join(dir, 'resources', 'site'), { recursive: true });
        const list = JSON.parse(readFileSync(join(dir, 'resources.json'), 'utf8')); list.push({ name: 'site', type: 'git' }); writeFileSync(join(dir, 'resources.json'), JSON.stringify(list));
    } });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'site', access: 'write' } })).status, 409, 'its owner was not given it');
    await b.as(OWNER, '/api/assets/git/site/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'write' } });
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'site', access: 'write' } })).status, 200);
    /* Taken from the kid: the attachment stays (nothing cut), and lowering it is allowed. */
    await b.as(OWNER, '/api/assets/git/site/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'none' } });
    assert.equal((await (await b.as(OWNER, '/api/resources')).json()).find((r) => r.name === 'site').attachments.mine, 'write');
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'site', access: 'read' } })).status, 200, 'lowered');
    assert.equal((await b.as(OWNER, '/api/conversations/mine/resources', { body: { resource: 'site', access: 'write' } })).status, 409, 'raised again: refused');
});

/* STEP 2, AUDIT 4 (09-12): an address made again never inherits; a repository removed takes its gifts. */
test('step 2 audit 4: an account made again by an address an older release removed owns nothing it owned', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        mkdirSync(join(dir, 'resources', 'site'), { recursive: true });
        const list = JSON.parse(readFileSync(join(dir, 'resources.json'), 'utf8')); list.push({ name: 'site', type: 'git' }); writeFileSync(join(dir, 'resources.json'), JSON.stringify(list));
        /* Left by an older release that removed the account without clearing what it owned. */
        writeFileSync(join(dir, 'ownership.json'), JSON.stringify({ version: 1, imported: ['conversation', 'folder', 'secret', 'git', 'mailbox'], assets: { 'git:site': { owner: 'gone@example.com' } } }));
    } });
    assert.equal((await (await b.as(OWNER, '/api/assets/git/site/access')).json()).owner, 'gone@example.com', 'kept at the start: nothing cleared then');
    await b.as(OWNER, '/api/operators', { body: { email: 'gone@example.com', role: 'member' } });
    assert.equal((await (await b.as(OWNER, '/api/assets/git/site/access')).json()).owner, null);
});

test('step 2 audit 4: a repository removed takes what was given of it, under its own type', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        mkdirSync(join(dir, 'resources', 'site'), { recursive: true });
        const list = JSON.parse(readFileSync(join(dir, 'resources.json'), 'utf8')); list.push({ name: 'site', type: 'git' }); writeFileSync(join(dir, 'resources.json'), JSON.stringify(list));
    } });
    assert.equal((await b.as(OWNER, '/api/assets/git/site/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/assets/git/site/owner', { method: 'PUT', body: { owner: AUNT } })).status, 200);
    const gone = await b.as(OWNER, '/api/resources/site/remove', { body: {} });
    assert.equal(gone.status, 200, await gone.clone().text());
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).some((g) => g.asset === 'git:site'), false);
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'ownership.json'), 'utf8')).assets['git:site'], undefined, 'its owner\'s line goes too');
});

/* #431 STEP 2b (10-12): a member's conversation into a shared machine, only once its owner may use it. */
test('step 2b: an administrator moving a member\'s own conversation into a shared machine is refused until its owner is given it', async (t) => {
    const b = await bench(t, { ...ROLES, prep: (dir) => {
        const list = JSON.parse(readFileSync(join(dir, 'conversations.json'), 'utf8'));
        list.find((c) => c.name === 'work').sharedMachine = 'pool';
        writeFileSync(join(dir, 'conversations.json'), JSON.stringify(list));
    } });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const r = await b.as(OWNER, '/api/conversations/mine/into-machine', { body: { machine: 'pool' } });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /give it to them first/);
    const block = await (await b.as(OWNER, '/api/assets/machine/pool/access')).json();
    assert.deepEqual([block.type, block.owner, block.through.map((x) => x.conversation)], ['machine', null, ['work']]);
    assert.equal((await b.as(OWNER, '/api/assets/machine/pool/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'use' } })).status, 200);
    const again = await b.as(OWNER, '/api/conversations/mine/into-machine', { body: { machine: 'pool' } });
    assert.doesNotMatch(again.status < 300 ? '' : (await again.json()).error, /give it to them first/, 'given: no longer refused by the ceiling (the stand-in host may refuse it for its own reasons)');
});

/* #431 STEP 4, part 1 (12-12): a member who may write in a conversation reaches its settings, not its machine. */
test('step 4: one who may write in a conversation changes its settings (name, chat name, chat on/off, health seen); never its machine, size or deletion; reading only: nothing', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await give(b, AUNT, 'family', 'read');
    const kid = (await (await b.as(KID, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal(kid.manage, true); assert.equal(kid.mine, false);
    assert.equal((await (await b.as(AUNT, '/api/conversations')).json()).find((c) => c.name === 'family').manage, false);
    assert.equal((await b.as(KID, '/api/conversations/family/title', { body: { title: 'Ours' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/chat-name', { body: { name: 'Home' } })).status < 300, true);
    assert.equal((await b.as(KID, '/api/conversations/family/talk', { body: { on: true } })).status < 300, true);
    assert.notEqual((await b.as(KID, '/api/conversations/family/health/seen', { body: { key: 'x' } })).status, 403);
    for (const p of ['sleep', 'resume', 'restart', 'erase', 'machine']) assert.equal((await b.as(KID, `/api/conversations/family/${p}`, { body: {} })).status, 403, p);
    for (const p of ['title', 'chat-name', 'health/seen']) assert.equal((await b.as(AUNT, `/api/conversations/family/${p}`, { body: { title: 'x', name: 'x' } })).status, 403, `reading only: ${p}`);
    assert.equal((await b.as(AUNT, '/api/conversations/family/talk', { body: { on: false } })).status, 403);
});

/* #431 STEP 4, part 2: an asset given to a conversation the member manages, as far as it has it. */
test('step 4: a member gives its assets to a conversation it may write in -- folders at its own level, keys it may use; never past them, never on one it only reads, never past another member\'s ceiling', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await give(b, AUNT, 'family', 'read');
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } })).status, 201);
    await b.as(OWNER, '/api/secrets/KID_KEY/person', { body: { email: KID, use: true } });
    /* (Taken off by the administrator first: what it attached, only it or the owner lowers.) */
    assert.equal((await b.as(OWNER, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'none' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'read' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'write' } })).status, 403, 'past its own read');
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'read' } })).status, 403, 'never given');
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'KID_KEY', attached: true } })).status, 200);
    assert.equal((await b.as(AUNT, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'none' } })).status, 403, 'reading only');
    /* Another member's own conversation the kid may write in: never past what its owner (the aunt) may. */
    await b.as(OWNER, `/api/operators/${encodeURIComponent(AUNT)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(AUNT, '/api/conversations', { body: { title: 'Hers', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    await give(b, KID, 'hers', 'write');
    const r = await b.as(KID, '/api/conversations/hers/secrets', { body: { secret: 'KID_KEY', attached: true } });
    assert.equal(r.status, 409); assert.match((await r.json()).error, /give it to them first/);
});

/* #431 STEP 4, part 3: a member manages "Who has access" of what it owns. */
test('step 4: a member owner sets its own asset\'s access group (one of its groups) and the people besides; never its owner, never another\'s asset, never a conversation\'s, never the list of accounts', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    await b.as(OWNER, '/api/groups', { body: { name: 'others', people: [AUNT] } });
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    const block = await b.as(KID, '/api/assets/folder/notes/access');
    assert.equal(block.status, 200);
    const got = await block.json();
    assert.deepEqual([got.owner, got.groups, got.accounts], [KID, ['fam'], [{ email: AUNT, role: 'member' }]], 'its own groups only, the people in them: no list of accounts');
    const put = (who, path, body) => b.as(who, path, { method: 'PUT', body });
    assert.equal((await put(KID, '/api/assets/folder/notes/group', { group: 'fam', level: 'read' })).status, 200);
    assert.equal((await put(KID, '/api/assets/folder/notes/group', { group: 'others', level: 'read' })).status, 403, 'not one of its groups');
    assert.equal((await put(KID, '/api/assets/folder/notes/access', { subject: `person:${AUNT}`, level: 'write' })).status, 200);
    assert.equal((await put(KID, '/api/assets/folder/notes/access', { subject: 'person:nobody@example.com', level: 'read' })).status, 403, 'an account there is');
    assert.equal((await put(KID, '/api/assets/folder/notes/owner', { owner: AUNT })).status, 403, 'never its owner');
    assert.equal((await b.as(KID, `/api/assets/folder/notes/access?for=${encodeURIComponent(AUNT)}`)).status, 403);
    assert.equal((await b.as(AUNT, '/api/assets/folder/notes/access')).status, 403, 'not its owner');
    assert.equal((await b.as(KID, '/api/assets/folder/photos/access')).status, 403, 'not its asset');
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    /* What it set holds: the aunt writes in it (the folder made as the host program would). */
    mkdirSync(join(b.dir, 'resources', 'notes'), { recursive: true });
    const up = await fetch(`${b.base}/api/files/import?r=notes&p=&name=x.txt`, { method: 'POST', headers: { 'x-forwarded-email': AUNT, origin: ORIGIN, 'content-type': 'application/octet-stream' }, body: 'x' });
    assert.equal(up.status, 201, await up.clone().text());
});

/* #431 STEP 4, part 4: rooms and lists. */
test('step 4: a member\'s own conversation brought into a room gives its owner the room; an administrators\' conversation gives nobody anything', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const made = await b.as(OWNER, '/api/rooms', { body: { name: 'Kitchen', conversations: ['family'] } });
    assert.equal(made.status, 201, await made.clone().text());
    const room = await made.json();
    assert.deepEqual((await (await b.as(OWNER, `/api/assets/room/${room.id}/access`)).json()).people, [], 'an administrators\' conversation: nobody given it');
    assert.equal((await b.as(OWNER, `/api/rooms/${room.id}`, { body: { add: { conversations: ['mine'] } } })).status, 200);
    assert.deepEqual((await (await b.as(OWNER, `/api/assets/room/${room.id}/access`)).json()).people, [{ email: KID, rights: 'rw' }], 'its owner given it: read, post');
});

test('step 4: a list deleted, its gifts go', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const made = await (await b.as(OWNER, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Budget' } } })).json();
    const id = made.data?.id ?? made.id;
    assert.equal((await (await b.as(OWNER, '/api/binder', { body: { op: 'grant', args: { list: id, to: 'conversation:mine', access: 'read' } } })).json()).ok, true, 'an administrator: as before');
    await b.as(OWNER, '/api/binder', { body: { op: 'delete-list', args: { list: 'Budget' } } });
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).some((g) => g.asset === `list:${id}`), false, 'deleted by its title: its gifts gone');
});

/* #431 STEP 4, audit 1: who attached what; what a member is shown; the owner's three decisions. */
test('step 4 audit 1: on a conversation it does not own, a member takes off or lowers only what it attached itself or owns; its owner and an administrator, anything', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await b.as(OWNER, '/api/secrets', { body: { name: 'OPS_KEY', value: 'v' } });
    assert.equal((await b.as(OWNER, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: true } })).status, 200);
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: false } })).status, 403, 'the administrator\'s key');
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'none' } })).status, 403, 'attached by the administrator');
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'read' } })).status, 403, 'lowered: the same');
    /* What it attached itself, it takes off. */
    await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } });
    await b.as(OWNER, '/api/secrets/KID_KEY/person', { body: { email: KID, use: true } });
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'KID_KEY', attached: true } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'KID_KEY', attached: false } })).status, 200, 'its own attachment');
    assert.equal((await b.as(OWNER, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: false } })).status, 200, 'the administrator: as before');
});

test('step 4 audit 1: what a member attached to a conversation it does not own goes when it loses the right on it', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await b.as(OWNER, '/api/groups', { body: { name: 'staff', people: [KID] } });
    await b.as(OWNER, '/api/secrets', { body: { name: 'TEAM_KEY', value: 'v' } });
    assert.equal((await b.as(OWNER, '/api/assets/secret/TEAM_KEY/group', { method: 'PUT', body: { group: 'staff', level: 'use' } })).status, 200);
    assert.equal((await b.as(OWNER, '/api/assets/folder/bank/group', { method: 'PUT', body: { group: 'staff', level: 'read' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'TEAM_KEY', attached: true } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'read' } })).status, 200);
    /* The administrator's own attachment of the same folder elsewhere stays. */
    assert.equal((await b.as(OWNER, '/api/groups', { body: { name: 'staff', people: [] } })).status, 200);
    const family = (await (await b.as(OWNER, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal((family.secrets ?? []).includes('TEAM_KEY'), false, 'its key gone');
    assert.equal((family.resources ?? []).some((r) => r.name === 'bank'), false, 'its folder gone');
    const work = (await (await b.as(OWNER, '/api/conversations')).json()).find((c) => c.name === 'work');
    assert.ok(work.resources.some((r) => r.name === 'bank'), 'the administrator\'s attachment kept');
});

test('step 4 audit 1: a member\'s block on its own asset shows only conversations it reaches, and one refusal for an unknown address, an administrator or another group', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    mkdirSync(join(b.dir, 'resources', 'notes'), { recursive: true });
    assert.equal((await b.as(OWNER, '/api/conversations/work/resources', { body: { resource: 'notes', access: 'read' } })).status, 200);
    const got = await (await b.as(KID, '/api/assets/folder/notes/access')).json();
    assert.deepEqual(got.through, [], 'never the administrators\' conversation');
    assert.deepEqual(got.accounts, [{ email: AUNT, role: 'member' }], 'the people of its groups only');
    const put = (subject) => b.as(KID, '/api/assets/folder/notes/access', { method: 'PUT', body: { subject, level: 'read' } });
    const said = [];
    for (const subject of ['person:nobody@example.com', `person:${OWNER}`, 'group:ghosts']) { const r = await put(subject); said.push([r.status, (await r.json()).error]); }
    assert.equal(new Set(said.map((x) => JSON.stringify(x))).size, 1, JSON.stringify(said));
    assert.equal(said[0][0], 403);
    assert.equal((await put(`person:${AUNT}`)).status, 200);
});

test('step 4 audit 1: an access group set by an administrator stays: its owner-member never drops it by changing the level', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'staff', people: [AUNT] } });
    assert.equal((await b.as(KID, '/api/resources', { body: { name: 'notes' } })).status, 201);
    assert.equal((await b.as(OWNER, '/api/assets/folder/notes/group', { method: 'PUT', body: { group: 'staff', level: 'write' } })).status, 200);
    const got = await (await b.as(KID, '/api/assets/folder/notes/access')).json();
    assert.ok(got.groups.includes('staff'), 'shown'); assert.deepEqual(got.ownGroups, []);
    assert.equal((await b.as(KID, '/api/assets/folder/notes/group', { method: 'PUT', body: { group: 'staff', level: 'read' } })).status, 403);
    const after = await (await b.as(OWNER, '/api/assets/folder/notes/access')).json();
    assert.deepEqual([after.group, after.groupLevel], ['staff', 'write']);
});

test('step 4 audit 1: an administrator gives a list to a member\'s conversation as before', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    const made = await (await b.as(OWNER, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title: 'Tasks' } } })).json();
    const id = made.data?.id ?? made.id;
    assert.equal((await (await b.as(OWNER, '/api/binder', { body: { op: 'grant', args: { list: id, to: 'conversation:mine', access: 'write' } } })).json()).ok, true);
});

test('step 4 decision: a member owner shares its own conversation\'s chat with someone of its groups; nobody else', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    assert.equal((await b.as(KID, '/api/assets/conversation/mine/access')).status, 200);
    const put = (body) => b.as(KID, '/api/assets/conversation/mine/access', { method: 'PUT', body });
    const chat = (await (await b.as(OWNER, '/api/assets/conversation/mine/access')).json()).levels.find((l) => l.id !== 'none').id;
    assert.equal((await put({ subject: `person:${AUNT}`, level: chat })).status, 200);
    assert.equal((await put({ subject: `person:${OWNER}`, level: chat })).status, 403);
    assert.equal((await b.as(AUNT, '/api/assets/conversation/mine/access')).status, 403, 'not its owner');
    assert.ok((await (await b.as(AUNT, '/api/conversations')).json()).some((c) => c.name === 'mine'));
});

test('step 4 decision: the rooms and lists screens serve a member what it was given -- read, posted in by its right; nothing else', async (t) => {
    const b = await bench(t, ROLES);
    const room = await (await b.as(OWNER, '/api/rooms', { body: { name: 'Kitchen', conversations: ['family'] } })).json();
    const other = await (await b.as(OWNER, '/api/rooms', { body: { name: 'Office', conversations: ['work'] } })).json();
    assert.equal((await b.as(OWNER, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } })).status, 200);
    assert.deepEqual((await (await b.as(KID, '/api/rooms')).json()).map((r) => r.id), [room.id]);
    assert.equal((await (await b.as(KID, '/api/rooms')).json())[0].mayPost, false, 'reading only: said to the page');
    assert.equal((await b.as(KID, `/api/rooms/${room.id}/talk`)).status, 200);
    assert.equal((await b.as(KID, `/api/rooms/${other.id}/talk`)).status, 403);
    assert.equal((await b.as(KID, `/api/rooms/${room.id}/talk`, { body: { text: 'hi' } })).status, 403, 'reading only');
    assert.equal((await b.as(OWNER, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } })).status, 200);
    assert.equal((await b.as(KID, `/api/rooms/${room.id}/talk`, { body: { text: 'hi' } })).status, 201);
    /* In its own name: a person of the room, never the owner's side. */
    const thread = await (await b.as(OWNER, `/api/rooms/${room.id}/talk`)).json();
    const said = thread.messages.at(-1);
    assert.equal(said.text, 'hi'); assert.equal(said.by?.name, 'kid');
    assert.ok((await (await b.as(OWNER, '/api/rooms')).json()).find((r) => r.id === room.id).members.some((m) => m.kind === 'person' && m.ref === `person:${KID}`));
    assert.equal((await (await b.as(KID, '/api/rooms')).json())[0].mayPost, true);
    assert.equal((await b.as(KID, `/api/rooms/${room.id}`, { body: { name: 'Mine' } })).status, 403, 'never its settings');
    assert.equal((await b.as(KID, '/api/rooms', { body: { name: 'New' } })).status, 403);
    const list = async (title) => { const m = await (await b.as(OWNER, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title } } })).json(); return m.data?.id ?? m.id; };
    const given = await list('Shopping'); const kept = await list('Payroll');
    assert.equal((await b.as(OWNER, `/api/assets/list/${given}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'read' } })).status, 200);
    const lists = await (await b.as(KID, '/api/binder', { body: { op: 'lists', args: {} } })).json();
    assert.deepEqual((lists.data ?? []).map((l) => l.id), [given]);
    assert.equal((await (await b.as(KID, '/api/binder', { body: { op: 'show', args: { list: kept } } })).json()).ok, false);
    assert.notEqual((await (await b.as(KID, '/api/binder', { body: { op: 'show', args: { list: given } } })).json()).ok, false);
    assert.equal((await (await b.as(KID, '/api/binder', { body: { op: 'add', args: { list: given, title: 'milk' } } })).json()).ok, false, 'reading only');
    assert.equal((await (await b.as(KID, '/api/binder', { body: { op: 'delete-list', args: { list: given } } })).json()).ok, false, 'never its settings');
});

/* #431 STEP 4, audit 2. */
const ownConversation = async (b) => {
    await b.as(OWNER, '/api/groups', { body: { name: 'fam', people: [KID, AUNT] } });
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
};
test('step 4 audit 2: a member shares its own conversation never past its own line, a group of its own included; no confirmation lets it', async (t) => {
    const b = await bench(t, ROLES);
    await ownConversation(b);
    assert.equal((await b.as(OWNER, '/api/assets/conversation/mine/access', { method: 'PUT', body: { subject: `person:${KID}`, level: 'chat' } })).status, 200, 'its terminal kept back');
    const put = (what, body) => b.as(KID, `/api/assets/conversation/mine/${what}`, { method: 'PUT', body });
    assert.equal((await put('access', { subject: 'group:fam', level: 'chat-terminal', confirm: true })).status, 403);
    assert.equal((await put('group', { group: 'fam', level: 'terminal', confirm: true })).status, 403);
    assert.equal((await put('access', { subject: `person:${AUNT}`, level: 'read-terminal', confirm: true })).status, 403);
    assert.equal((await put('access', { subject: `person:${AUNT}`, level: 'chat' })).status, 200, 'within its line');
    assert.equal(ownershipRights(b, KID, 'mine').includes('x'), false);
});
const ownershipRights = (b, who, c) => JSON.parse(readFileSync(join(b.dir, 'grants.json'), 'utf8')).filter((g) => g.asset === `conversation:${c}` && (g.subject === `person:${who}` || g.subject === 'group:fam')).map((g) => g.rights).join('');

test('step 4 audit 2: a member\'s own conversation holding a key: shared by chat or terminal only with those given it, no confirmation past that', async (t) => {
    const b = await bench(t, ROLES);
    await ownConversation(b);
    await b.as(OWNER, '/api/secrets', { body: { name: 'KID_KEY', value: 'v' } });
    await b.as(OWNER, '/api/secrets/KID_KEY/person', { body: { email: KID, use: true } });
    assert.equal((await b.as(KID, '/api/conversations/mine/secrets', { body: { secret: 'KID_KEY', attached: true } })).status, 200);
    const put = (body) => b.as(KID, '/api/assets/conversation/mine/access', { method: 'PUT', body });
    const r = await put({ subject: `person:${AUNT}`, level: 'chat' });
    assert.equal(r.status, 409); assert.match((await r.json()).error, /KID_KEY/);
    assert.equal((await put({ subject: `person:${AUNT}`, level: 'chat-terminal', confirm: true })).status, 409);
    assert.equal((await b.as(KID, '/api/assets/conversation/mine/group', { method: 'PUT', body: { group: 'fam', level: 'read' } })).status, 409);
    await b.as(OWNER, '/api/secrets/KID_KEY/person', { body: { email: AUNT, use: true } });
    assert.equal((await put({ subject: `person:${AUNT}`, level: 'chat' })).status, 200, 'given it: allowed');
});

test('step 4 audit 2: attaching again what the administrator attached makes it no member\'s: never taken off by it, never cut when it loses it; a raise keeps what was there', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await b.as(OWNER, '/api/secrets', { body: { name: 'OPS_KEY', value: 'v' } });
    assert.equal((await b.as(OWNER, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: true } })).status, 200);
    await b.as(OWNER, '/api/secrets/OPS_KEY/person', { body: { email: KID, use: true } });
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'write' } });
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: true } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'write' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/secrets', { body: { secret: 'OPS_KEY', attached: false } })).status, 403);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'photos', access: 'none' } })).status, 403);
    await b.as(OWNER, '/api/secrets/OPS_KEY/person', { body: { email: KID, use: false } });
    await b.as(OWNER, '/api/resources/photos/person', { body: { email: KID, access: 'none' } });
    let family = (await (await b.as(OWNER, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.ok(family.secrets.includes('OPS_KEY'), 'the administrator\'s key kept');
    assert.equal(family.resources.find((r) => r.name === 'photos')?.access, 'write', 'the administrator\'s folder kept');
    /* A raise: what was there before stays. */
    assert.equal((await b.as(OWNER, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'read' } })).status, 200);
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'write' } });
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'write' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'none' } })).status, 403, 'below what was there');
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'none' } });
    family = (await (await b.as(OWNER, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal(family.resources.find((r) => r.name === 'bank')?.access, 'read', 'lowered to what was there, never taken off');
});

test('step 4 audit 2: an administrator\'s change by another way (a room\'s give to all) makes it no member\'s any more', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'read' } });
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'read' } })).status, 200);
    const room = await (await b.as(OWNER, '/api/rooms', { body: { name: 'Kitchen', conversations: ['family'] } })).json();
    assert.equal((await b.as(OWNER, `/api/rooms/${room.id}/give`, { body: { asset: 'folder:bank', rights: 'rw' } })).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/family/resources', { body: { resource: 'bank', access: 'none' } })).status, 403);
    await b.as(OWNER, '/api/resources/bank/person', { body: { email: KID, access: 'none' } });
    const family = (await (await b.as(OWNER, '/api/conversations')).json()).find((c) => c.name === 'family');
    assert.equal(family.resources.find((r) => r.name === 'bank')?.access, 'write');
});

test('step 4 audit 2: a member names a list as the store finds it (archived ones aside), and is never told who else holds it', async (t) => {
    const b = await bench(t, ROLES);
    const make = async (title) => { const m = await (await b.as(OWNER, '/api/binder', { body: { op: 'create-list', args: { template: 'simple', title } } })).json(); return m.data?.id ?? m.id; };
    const old = await make('Paie');
    assert.equal((await b.as(OWNER, `/api/assets/list/${old}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'write' } })).status, 200);
    await b.as(OWNER, '/api/binder', { body: { op: 'grant', args: { list: old, to: 'conversation:work', access: 'read' } } });
    await b.as(OWNER, '/api/binder', { body: { op: 'archive-list', args: { list: old, archived: true } } });
    const fresh = await make('Paie');
    assert.notEqual(fresh, old);
    const kid = async (op, args) => (await b.as(KID, '/api/binder', { body: { op, args } })).json();
    assert.equal((await kid('show', { list: 'Paie' })).ok, false, 'the live one: not its');
    assert.equal((await kid('add', { list: 'PAIE', title: 'x' })).ok, false, 'its title in any case: the live one');
    const shown = await kid('show', { list: old });
    assert.notEqual(shown.ok, false);
    assert.equal(JSON.stringify(shown).includes('grants'), false); assert.equal(JSON.stringify(shown).includes('work'), false);
    const lists = await kid('lists', {});
    assert.equal(JSON.stringify(lists).includes('grants'), false);
});

test('step 4 audit 2: a member reading or writing in a room leaves it unread for the administrator', async (t) => {
    const b = await bench(t, ROLES);
    const room = await (await b.as(OWNER, '/api/rooms', { body: { name: 'Kitchen', conversations: ['family'] } })).json();
    assert.equal((await b.as(OWNER, `/api/assets/room/${room.id}/access`, { method: 'PUT', body: { subject: `person:${KID}`, level: 'post' } })).status, 200);
    assert.equal((await b.as(KID, `/api/rooms/${room.id}/talk`, { body: { text: 'hello' } })).status, 201);
    assert.equal((await b.as(KID, `/api/rooms/${room.id}/talk`)).status, 200);
    const mine = (await (await b.as(OWNER, '/api/rooms')).json()).find((r) => r.id === room.id);
    assert.equal(mine.unread, 1);
});
