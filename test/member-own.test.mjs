/* A MEMBER MAKES ITS OWN CONVERSATIONS (29-11, #419): under the memory, disk and cores an administrator gives it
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

async function bench(t, { accounts = [OWNER, KID, AUNT], roles } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true }); writeFileSync(join(dir, 'resources', 'photos', 'beach.txt'), 'sea');
    mkdirSync(join(dir, 'resources', 'bank'), { recursive: true }); writeFileSync(join(dir, 'resources', 'bank', 'statement.txt'), 'money');
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'write' } }, { name: 'bank', type: 'folder', attachments: { work: 'write' } }]));
    /* `roles`: { email: 'member' } (the others administrators), or the lists as written ({ admins, members }). */
    if (roles) writeFileSync(join(dir, 'people.json'), JSON.stringify(roles.admins ? roles : { admins: accounts.filter((e) => roles[e] !== 'member'), members: accounts.filter((e) => roles[e] === 'member') }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: accounts, publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { ...(who ? { 'x-forwarded-email': who } : {}), origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
const kidQuota = (b, q) => b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: q });

test('no room given: a member makes nothing; an administrator gives it memory, disk and cores, read back with the accounts', async (t) => {
    const b = await bench(t, ROLES);
    const refused = await b.as(KID, '/m/api/conversations', { body: { title: 'Homework', tool: 'shell' } });
    assert.equal(refused.status, 403);
    assert.match((await refused.json()).error, /administrator has not let you/);
    const set = await kidQuota(b, { mb: 2048, diskGb: 20, cpus: 2 });
    assert.equal(set.status, 200);
    assert.deepEqual((await set.json()).operators.find((o) => o.email === KID).quota, { mb: 2048, diskGb: 20, cpus: 2 });
    const tools = await (await b.as(KID, '/m/api/tools')).json();
    assert.deepEqual(tools.quota, { mb: 2048, diskGb: 20, cpus: 2 });
    assert.deepEqual(tools.used, { mb: 0, diskGb: 0, cpus: 0 });
    assert.ok(tools.tools.some((x) => x.id === 'shell'));
    /* Kept in the roles file, read again after a restart of the people. */
    assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'people.json'), 'utf8')).quotas[KID], { mb: 2048, diskGb: 20, cpus: 2 });
});

test('a member makes one: it is its own (chat and terminal), marked with its name for the administrators, counted in its room', async (t) => {
    const b = await bench(t, ROLES);
    await kidQuota(b, { mb: 2048, diskGb: 20, cpus: 2 });
    const made = await b.as(KID, '/m/api/conversations', { body: { title: 'My homework', tool: 'shell', memoryMb: 1024 } });
    assert.equal(made.status, 201, await made.clone().text());
    const { name } = await made.json();
    assert.equal(name, 'my-homework');
    const me = await (await b.as(KID, `/m/api/me?c=${name}`)).json();
    assert.ok(me.conversations.includes(name));
    assert.equal(me.terminal, true); assert.equal(me.chat, 'write');
    assert.deepEqual(me.used, { mb: 1024, diskGb: 8, cpus: 1 });
    const all = await (await b.as(OWNER, '/api/conversations')).json();
    assert.equal(all.find((c) => c.name === name).owner, KID);
    /* The other member does not see it. */
    const aunt = await b.as(AUNT, '/m/api/me');
    assert.ok(!((await aunt.json()).conversations ?? []).includes(name));
    await settled(b);
});

test('past its room, refused with what is left: memory, disk, cores; nothing made', async (t) => {
    const b = await bench(t, ROLES);
    await kidQuota(b, { mb: 2048, diskGb: 20, cpus: 2 });
    assert.equal((await b.as(KID, '/m/api/conversations', { body: { title: 'One', tool: 'shell', memoryMb: 1536 } })).status, 201);
    const mem = await b.as(KID, '/m/api/conversations', { body: { title: 'Two', tool: 'shell', memoryMb: 1024 } });
    assert.equal(mem.status, 409); assert.match((await mem.json()).error, /Not enough memory left: 512 MB of your 2048 MB/);
    await kidQuota(b, { mb: 8192, diskGb: 20, cpus: 2 });
    const disk = await b.as(KID, '/m/api/conversations', { body: { title: 'Three', tool: 'shell', memoryMb: 1024, diskGb: 16 } });
    assert.equal(disk.status, 409); assert.match((await disk.json()).error, /Not enough disk left: 12 GB/);
    const cores = await b.as(KID, '/m/api/conversations', { body: { title: 'Four', tool: 'shell', memoryMb: 1024, cpus: 2 } });
    assert.equal(cores.status, 409); assert.match((await cores.json()).error, /Not enough cores left: 1 of your 2/);
    const names = (await (await b.as(OWNER, '/api/conversations')).json()).map((c) => c.name);
    for (const n of ['two', 'three', 'four']) assert.ok(!names.includes(n), n);
    await settled(b);
});

test('only an administrator gives room, and only to a member; an account removed takes its room with it', async (t) => {
    const b = await bench(t, ROLES);
    assert.notEqual((await b.as(KID, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 99999 } })).status, 200);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(OWNER)}/quota`, { body: { mb: 2048 } })).status, 409);
    assert.equal((await kidQuota(b, { mb: -1 })).status, 400);
    assert.equal((await kidQuota(b, { mb: 1.5 })).status, 400);
    await kidQuota(b, { mb: 2048, diskGb: 20, cpus: 2 });
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/remove`, { body: {} })).status, 200);
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'people.json'), 'utf8')).quotas?.[KID], undefined);
});

test('a member chooses no folder, key, machine or name of its own: only a title, an AI and its size', async (t) => {
    const b = await bench(t, ROLES);
    await kidQuota(b, { mb: 4096, diskGb: 40, cpus: 4 });
    const made = await b.as(KID, '/m/api/conversations', { body: { title: 'Sneaky', name: 'work', tool: 'shell', machine: 'duo', group: 'x', owner: OWNER } });
    assert.equal(made.status, 201);
    const c = (await (await b.as(OWNER, '/api/conversations')).json()).find((x) => x.name === 'sneaky');
    assert.equal(c.owner, KID); assert.equal(c.sharedMachine, undefined); assert.equal(c.group, undefined);
    await settled(b);
});

test('#431 step 1: its list as the application draws it: its own and those given, with its parts; nothing of the server', async (t) => {
    const b = await bench(t, ROLES);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/give`, { body: { conversation: 'family', chat: 'write' } });
    await kidQuota(b, { mb: 4096, diskGb: 40, cpus: 4 });
    assert.equal((await b.as(KID, '/m/api/conversations', { body: { title: 'Homework', tool: 'shell' } })).status, 201);
    const list = await (await b.as(KID, '/m/api/conversations')).json();
    assert.deepEqual(list.map((c) => c.name).sort(), ['family', 'homework']);
    const fam = list.find((c) => c.name === 'family'); const hw = list.find((c) => c.name === 'homework');
    assert.deepEqual(fam.parts, { terminal: false, chat: 'write' }); assert.equal(fam.mine, false);
    assert.deepEqual(hw.parts, { terminal: true, chat: 'write' }); assert.equal(hw.mine, true); assert.equal(hw.owner, KID);
    for (const c of list) for (const k of ['secrets', 'resources', 'ephemeralSecrets', 'wakeups', 'answerer', 'machineUser', 'lists']) assert.equal(c[k], undefined, `${c.name}.${k}`);
    /* Another member sees neither. */
    assert.deepEqual(await (await b.as(AUNT, '/m/api/conversations')).json(), []);
    await settled(b);
});
