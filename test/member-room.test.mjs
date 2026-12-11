/* A MEMBER'S ROOM COUNTS ITS WHOLE WORK FOLDERS (#509, the owner's choice): each kept work folder at its full size, in
   the disk it was given. Already past it (a room lowered, or this rule new): it keeps working -- opened, used, made
   smaller -- but grows nothing and makes nothing until it is back under; said to it and to its administrator. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';
import { growOver, overRoom, roomRefusal } from '../server/people.mjs';

const Q = { mb: 4096, diskGb: 20, cpus: 2 };

test('growOver: within the room, as roomOver; past it, nothing grows, anything may shrink', () => {
    /* A new one (was nothing): the room left. */
    assert.equal(growOver(Q, { mb: 0, diskGb: 0, cpus: 0 }, { mb: 0, diskGb: 0, cpus: 0 }, { mb: 1024, diskGb: 18, cpus: 1 }), null);
    assert.equal(growOver(Q, { mb: 0, diskGb: 18, cpus: 1 }, { mb: 0, diskGb: 0, cpus: 0 }, { mb: 1024, diskGb: 18, cpus: 1 }).k, 'diskGb');
    /* Past its disk (30 of 20): its memory made smaller passes; its memory made larger does not, though memory has room. */
    const others = { mb: 1024, diskGb: 12, cpus: 1 }; const was = { mb: 1024, diskGb: 18, cpus: 1 };
    assert.equal(growOver(Q, others, was, { ...was, mb: 512 }), null);
    assert.equal(growOver(Q, others, was, was), null, 'the same: nothing grows');
    const grown = growOver(Q, others, was, { ...was, mb: 2048 });
    assert.equal(grown.past, true); assert.equal(grown.k, 'diskGb');
    assert.match(roomRefusal(grown), /^You are past your room: 30 GB of disk used of your 20 GB\. Nothing can grow until you are back under it/);
    /* No room at all: only smaller. */
    assert.deepEqual(growOver({ mb: 0, diskGb: 0, cpus: 0 }, others, was, { ...was, mb: 512 }), null);
    assert.equal(growOver({ mb: 0, diskGb: 0, cpus: 0 }, others, was, { ...was, mb: 2048 }).none, true);
    /* What is past, for the pages. */
    assert.deepEqual(overRoom(Q, { mb: 1024, diskGb: 30, cpus: 3 }), [{ k: 'diskGb', what: 'disk', unit: 'GB', used: 30, of: 20 }, { k: 'cpus', what: 'cores', unit: '', used: 3, of: 2 }]);
    assert.deepEqual(overRoom(Q, { mb: 1024, diskGb: 20, cpus: 2 }), []);
    assert.deepEqual(overRoom({ mb: 0, diskGb: 0, cpus: 0 }, { mb: 1024, diskGb: 30, cpus: 3 }), []);
});

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const ORIGIN = 'https://clav.example.com';
async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-room509-'));
    const fake = join(dir, 'fake-host.mjs');
    writeFileSync(fake, `import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
const [area, verb, name, mb] = process.argv.slice(2); const D = ${JSON.stringify(dir)}; const f = D + '/size-' + name;
const size = existsSync(f) ? Number(readFileSync(f, 'utf8')) : 10240;
const state = existsSync(D + '/stopped') ? 'Stopped' : 'Running';
if (area === 'work' && verb === 'size') { console.log('size ' + size + ' used 700 host 90000 mounted yes'); process.exit(0); }
if (area === 'work' && verb === 'resize') { writeFileSync(f, mb); process.exit(0); }
if (area === 'vm' && (verb === 'launch' || verb === 'clone')) writeFileSync(D + '/made-' + (verb === 'clone' ? mb : name), '');
if (area === 'vm' && verb === 'states') { console.log(JSON.stringify({ list: readdirSync(D).filter((x) => x.startsWith('made-')).map((x) => ({ name: x.slice(5), state })) })); process.exit(0); }
if (area === 'vm' && verb === 'info') { console.log(JSON.stringify({ info: { [name]: { state } } })); process.exit(0); }
process.exit(0);
`);
    writeFileSync(join(dir, 'conversations.json'), '[]');
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const server = await startHome({ port: 0, host: [process.execPath, fake], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = async (who, path, body, method) => { const r = await fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
    const settled = async () => { for (let i = 0; i < 100; i++) { const all = (await as(OWNER, '/api/conversations')).body; if (all.every((c) => c.phase === 'ready' || c.phase === 'failed')) return; await new Promise((r) => setTimeout(r, 100)); } };
    return { dir, as, settled };
}

test('a new one counts its machine and its whole work folder; past the room it keeps working, grows nothing, said', async (t) => {
    const b = await bench(t);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { mb: 4096, diskGb: 20, cpus: 2 })).status, 200);
    const tools = (await b.as(KID, '/m/api/tools')).body;
    assert.equal(tools.workGb, 10, 'the size every new kept work folder takes');
    const made = await b.as(KID, '/m/api/conversations', { title: 'Homework', tool: 'shell', memoryMb: 1024 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const { name } = made.body;
    await b.settled();
    assert.deepEqual((await b.as(KID, `/m/api/me?c=${name}`)).body.used, { mb: 1024, diskGb: 18, cpus: 1 });
    /* A second: 18 more GB do not fit in the 2 left. */
    const second = await b.as(KID, '/m/api/conversations', { title: 'More', tool: 'shell', memoryMb: 1024 });
    assert.equal(second.status, 409); assert.match(second.body.error, /Not enough disk left/);
    /* Its room lowered under what it has: still there, still its own, said to it and to the administrator. */
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { mb: 4096, diskGb: 10, cpus: 2 })).status, 200);
    const me = (await b.as(KID, `/m/api/me?c=${name}`)).body;
    assert.ok(me.conversations.includes(name));
    assert.deepEqual(me.over, [{ k: 'diskGb', what: 'disk', unit: 'GB', used: 18, of: 10 }]);
    const ops = (await b.as(OWNER, '/api/operators')).body.operators.find((o) => o.email === KID);
    assert.deepEqual(ops.used, { mb: 1024, diskGb: 18, cpus: 1 });
    assert.deepEqual(ops.over, [{ k: 'diskGb', what: 'disk', unit: 'GB', used: 18, of: 10 }]);
    /* Nothing grows: its work folder, its machine's memory; nothing new is made. */
    const grow = await b.as(KID, `/api/conversations/${name}/work-size`, { sizeMb: 11264 });
    assert.equal(grow.status, 409); assert.match(grow.body.error, /past your room: 18 GB of disk used of your 10 GB/);
    const mem = await b.as(KID, `/api/conversations/${name}/machine`, { memoryMb: 2048 });
    assert.equal(mem.status, 409); assert.match(mem.body.error, /past your room/);
    assert.equal((await b.as(KID, '/m/api/conversations', { title: 'Third', tool: 'shell' })).status, 409);
    /* Smaller: always (its work folder, with its machine stopped). */
    writeFileSync(join(b.dir, 'stopped'), '');
    const smaller = await b.as(KID, `/api/conversations/${name}/work-size`, { sizeMb: 2048 });
    assert.equal(smaller.status, 200, JSON.stringify(smaller.body));
    assert.deepEqual((await b.as(KID, `/m/api/me?c=${name}`)).body.used, { mb: 1024, diskGb: 10, cpus: 1 });
    assert.deepEqual((await b.as(KID, `/m/api/me?c=${name}`)).body.over, []);
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'conversations.json'), 'utf8')).find((c) => c.name === name).workMb, 2048);
});

test('given to a member: its whole work folder counts in that member\'s room', async (t) => {
    const b = await bench(t);
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { mb: 4096, diskGb: 15, cpus: 2 })).status, 200);
    const made = await b.as(OWNER, '/api/conversations', { name: 'gift', tool: 'shell' });
    assert.ok(made.status < 300, JSON.stringify(made.body));
    await b.settled();
    /* 8 GB of machine and 10 GB of work folder: past 15. */
    const given = await b.as(OWNER, '/api/assets/conversation/gift/owner', { owner: KID }, 'PUT');
    assert.equal(given.status, 409, JSON.stringify(given.body));
    assert.match(given.body.error, /Not enough disk left/);
});
