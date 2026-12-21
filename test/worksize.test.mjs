/* THE SIZE OF A KEPT WORK FOLDER (#509): read, grown, made smaller only with its machine stopped, kept with the
   conversation (its disk made again at that size), and counted in a member's disk room beyond the host's own size. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Conversations, WORK_MB, WORK_MIN_MB, WORK_MAX_MB } from '../server/conversations.mjs';
import { Store } from '../server/store.mjs';
import { Vms } from '../server/vm.mjs';
import { readTools } from '../server/tools.mjs';
import { startHome } from '../server/main.mjs';
import { MEMBER_ROUTES } from '../server/access.mjs';

const TOOLS = readTools(JSON.stringify([{ id: 'tool', label: 'Tool', command: ['tool'], memoryMb: 1024, install: [] }]));

function bench(t, { size = 10240, used = 900, host = 50000, mounted = true, state = 'Running', resize } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-work509-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = []; const now = { size, state };
    const run = async (argv) => {
        calls.push(argv.join(' '));
        if (argv[0] === 'work' && argv[1] === 'size') return { code: 0, stdout: `size ${now.size} used ${used} host ${host} mounted ${mounted ? 'yes' : 'no'}\n`, stderr: '' };
        if (argv[0] === 'work' && argv[1] === 'resize') {
            const r = resize?.(argv); if (r) return r;
            now.size = Number(argv[3]); return { code: 0, stdout: `${argv[2]}: its work folder now has ${argv[3]} MB\n`, stderr: '' };
        }
        if (argv[0] === 'vm' && argv[1] === 'info') return { code: 0, stdout: JSON.stringify({ info: { [argv[2]]: { state: now.state } } }), stderr: '' };
        if (argv[0] === 'vm' && argv[1] === 'states') return { code: 0, stdout: JSON.stringify({ list: [{ name: 'clv-demo', state: now.state }] }), stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
    };
    const store = new Store(join(dir, 'conversations.json'));
    store.put({ name: 'demo', tool: 'tool', memoryMb: 1024, phase: 'ready', work: 'kept' });
    const all = new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    return { all, calls, store, now };
}

test('its size read: what it has, what it holds, the room on the host, the bounds', async (t) => {
    const b = bench(t);
    const s = await b.all.workSize('demo');
    assert.deepEqual({ sizeMb: s.sizeMb, usedMb: s.usedMb, hostMb: s.hostMb, minMb: s.minMb, maxMb: s.maxMb, running: s.running }, { sizeMb: 10240, usedMb: 900, hostMb: 50000, minMb: WORK_MIN_MB, maxMb: WORK_MAX_MB, running: true });
    assert.ok(b.calls.includes('work size demo'));
    /* Its work on its machine's own disk: no kept folder to size. */
    b.store.patch('demo', { work: 'disk' });
    await assert.rejects(b.all.workSize('demo'), (e) => e.status === 409 && /disk of its machine/.test(e.message));
});

test('grown: at once, even running; kept with the conversation; its disk made again at that size', async (t) => {
    const b = bench(t);
    const s = await b.all.resizeWork('demo', 20480);
    assert.ok(b.calls.includes('work resize demo 20480'));
    assert.equal(s.sizeMb, 20480);
    assert.equal(b.store.get('demo').workMb, 20480);
    b.calls.length = 0;
    await b.all.ensureWork();
    assert.deepEqual(b.calls.filter((c) => c.startsWith('work make')), ['work make demo 20480']);
});

test('made smaller: refused while its machine runs, nothing asked of the host; done once it is stopped', async (t) => {
    const b = bench(t, { state: 'Running' });
    await assert.rejects(b.all.resizeWork('demo', 4096), (e) => e.status === 409 && /stop the conversation first/i.test(e.message));
    assert.ok(!b.calls.some((c) => c.startsWith('work resize')));
    b.now.state = 'Suspended';
    await assert.rejects(b.all.resizeWork('demo', 4096), (e) => e.status === 409 && /stop the conversation first/i.test(e.message));
    b.now.state = 'Stopped';
    const s = await b.all.resizeWork('demo', 4096);
    assert.ok(b.calls.includes('work resize demo 4096'));
    assert.equal(s.sizeMb, 4096); assert.equal(b.store.get('demo').workMb, 4096);
});

test("the host's refusal is said as it is, and nothing is kept", async (t) => {
    const b = bench(t, { state: 'Stopped', resize: () => ({ code: 78, stdout: '', stderr: 'REFUSED: it holds 3000 MB: its work folder cannot be made smaller than 3364 MB\n' }) });
    await assert.rejects(b.all.resizeWork('demo', 2048), (e) => e.status === 409 && e.message === 'Not changed: it holds 3000 MB: its work folder cannot be made smaller than 3364 MB.');
    assert.equal(b.store.get('demo').workMb, undefined);
});

test('a size is a whole number of megabytes within the bounds; the same size changes nothing', async (t) => {
    const b = bench(t);
    for (const bad of [32, WORK_MAX_MB + 1, 1.5, '2048', null, -1]) await assert.rejects(b.all.resizeWork('demo', bad), (e) => e.status === 400, String(bad));
    await assert.rejects(b.all.resizeWork('ghost', 2048), (e) => e.status === 404);
    await b.all.resizeWork('demo', 10240);
    assert.ok(!b.calls.some((c) => c.startsWith('work resize')));
    assert.equal(WORK_MB, 10240);
});

test("a member's room: its kept work folder counts whole, in GB of disk (the owner's choice)", (t) => {
    const b = bench(t);
    assert.equal(b.all.workGb({ work: 'kept' }), 10);
    assert.equal(b.all.workGb({ work: 'kept', workMb: 4096 }), 4);
    assert.equal(b.all.workGb({ work: 'kept', workMb: 30720 }), 30);
    assert.equal(b.all.workGb({ work: 'disk', workMb: 30720 }), 0);
});

/* THROUGH THE API, the one gate: its owner (a member within its room), an administrator free, nobody else. */
const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';
async function apiBench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-work509-api-'));
    /* A host that keeps each work disk's size in a file; a machine said running unless the file "stopped" is there. */
    const fake = join(dir, 'fake-host.mjs');
    writeFileSync(fake, `import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const [area, verb, name, mb] = process.argv.slice(2); const f = ${JSON.stringify(dir)} + '/size-' + name;
const size = existsSync(f) ? Number(readFileSync(f, 'utf8')) : 10240;
if (area === 'work' && verb === 'size') { console.log('size ' + size + ' used 700 host 90000 mounted yes'); process.exit(0); }
if (area === 'work' && verb === 'resize') { writeFileSync(f, mb); process.exit(0); }
const state = existsSync(${JSON.stringify(dir)} + '/stopped') ? 'Stopped' : 'Running';
const D = ${JSON.stringify(dir)};
if (area === 'vm' && (verb === 'launch' || verb === 'clone')) writeFileSync(D + '/made-' + (verb === 'clone' ? mb : name), '');
if (area === 'vm' && verb === 'states') { const made = (await import('node:fs')).readdirSync(D).filter((f) => f.startsWith('made-')).map((f) => f.slice(5)); console.log(JSON.stringify({ list: ['clv-family', ...made].map((n) => ({ name: n, state })) })); process.exit(0); }
if (area === 'vm' && verb === 'info') { console.log(JSON.stringify({ info: { [name]: { state: existsSync(${JSON.stringify(dir)} + '/stopped') ? 'Stopped' : 'Running' } } })); process.exit(0); }
process.exit(0);
`);
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    const server = await startHome({ port: 0, host: [process.execPath, fake], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { dir, as };
}
const settled = async (b) => {
    for (let i = 0; i < 100; i++) {
        const all = await (await b.as(OWNER, '/api/conversations')).json();
        if (all.every((c) => c.phase === 'ready' || c.phase === 'failed')) return;
        await new Promise((r) => setTimeout(r, 100));
    }
};

test('the route is in the member table, its owner only', () => {
    const lines = MEMBER_ROUTES.filter((l) => l[1].test('/api/conversations/demo/work-size'));
    assert.deepEqual(lines.map((l) => l[0]).sort(), ['GET', 'POST']);
    for (const l of lines) assert.deepEqual(l[2](l[1].exec('/api/conversations/demo/work-size'), {}, {}), [{ asset: 'conversation:demo', letter: 'own' }]);
});

test('an administrator reads and changes any; a member its own within its disk room; another member nothing', async (t) => {
    const b = await apiBench(t);
    const read = await b.as(OWNER, '/api/conversations/family/work-size');
    assert.equal(read.status, 200, await read.clone().text());
    assert.equal((await read.json()).sizeMb, 10240);
    const grown = await b.as(OWNER, '/api/conversations/family/work-size', { sizeMb: 409600 });
    assert.equal(grown.status, 400, 'beyond the bounds, even for an administrator');
    const ok = await b.as(OWNER, '/api/conversations/family/work-size', { sizeMb: 51200 });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal((await ok.json()).sizeMb, 51200);
    /* Smaller while it runs: refused, said. */
    const smaller = await b.as(OWNER, '/api/conversations/family/work-size', { sizeMb: 4096 });
    assert.equal(smaller.status, 409); assert.match((await smaller.json()).error, /stop the conversation first/i);

    /* A member: its own conversation, 20 GB of disk room; 18 taken by its machine (8) and its work folder (10). */
    assert.equal((await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { mb: 2048, diskGb: 20, cpus: 2 })).status, 200);
    const made = await b.as(KID, '/api/conversations', { title: 'Homework', tool: 'shell', memoryMb: 1024 });
    assert.equal(made.status, 201, await made.clone().text());
    const { name } = await made.json();
    await settled(b);
    assert.equal((await b.as(KID, `/api/conversations/${name}/work-size`)).status, 200);
    /* 1 GB more fits (8 + 11 <= 20); 3 GB more does not. */
    const grew = await b.as(KID, `/api/conversations/${name}/work-size`, { sizeMb: 11264 }); assert.equal(grew.status, 200, await grew.clone().text());
    const over = await b.as(KID, `/api/conversations/${name}/work-size`, { sizeMb: 13312 });
    assert.equal(over.status, 409); assert.match((await over.json()).error, /Not enough disk left/);
    /* Counted in what it uses: its machine and the GB beyond the host's size. */
    const me = (await (await b.as(OWNER, '/api/operators')).json()).operators.find((o) => o.email === KID);
    assert.equal(me.used.diskGb, 19);
    /* Not its own: refused by the gate, whatever it asks. */
    assert.equal((await b.as(AUNT, `/api/conversations/${name}/work-size`)).status, 403);
    assert.equal((await b.as(AUNT, `/api/conversations/${name}/work-size`, { sizeMb: 10240 })).status, 403);
    assert.equal((await b.as(KID, '/api/conversations/family/work-size', { sizeMb: 20480 })).status, 403);
    /* Smaller once stopped: always allowed to its owner. */
    writeFileSync(join(b.dir, 'stopped'), '');
    const shrunk = await b.as(KID, `/api/conversations/${name}/work-size`, { sizeMb: 2048 }); assert.equal(shrunk.status, 200, await shrunk.clone().text());
    assert.equal(JSON.parse(readFileSync(join(b.dir, 'conversations.json'), 'utf8')).find((c) => c.name === name).workMb, 2048);
});

/* FULL (#509, the owner's screenshot): a write in /work fails with « Input/output error », the share stays up. Its
   own disk read on this server says it; its agent is told at 90 % and full (its docket), its owner by its health. */
import { judge, workDisk, WORK_LOW_PERCENT } from '../server/health.mjs';
import { HealthDocket, WORK_LEVELS } from '../server/healthdocket.mjs';

test('its own work disk, read here: almost full and full are said with the way out, never as a broken folder', () => {
    /* Its person's level held two looks in a row (TWO LEVELS, 19-12). */
    const at = (availableMb) => { const r = { state: 'Running', answering: true, oomKills: 0, memory: { totalMb: 2048, availableMb: 1500 }, disks: { '/': { availableMb: 4000, sizeMb: 8000 }, '/work': { sizeMb: 10000, availableMb, own: true } } }; return judge(r, { ...r, ...judge(r) }); };
    assert.equal(at(5000).level, 'ok');
    assert.equal(at(1500).level, 'ok', '85 %: its AI only');
    const low = at(200);
    assert.deepEqual(low.problems.map((p) => [p.level, p.key]), [['warn', 'work-low']]);
    assert.match(low.problems[0].text, /98% full: 200 MB left of 10000 MB\. Make it larger \(Machine, Work folder\)/);
    const full = at(3);
    assert.deepEqual(full.problems.map((p) => [p.level, p.key]), [['bad', 'work-full']]);
    assert.match(full.problems[0].text, /full \(10000 MB\): writing in it fails with « Input\/output error »/);
    assert.equal(WORK_LOW_PERCENT, 90);
    /* A real folder: its numbers, from its own file system. */
    const d = workDisk(tmpdir());
    assert.ok(d.own && d.sizeMb > 0 && d.availableMb >= 0 && d.availableMb <= d.sizeMb);
    assert.equal(workDisk('/no/such/folder'), undefined);
});

test('its agent is told at 80 % and when full, once each, naming the size and Input/output error', () => {
    const posted = []; const kept = new Map();
    const hd = new HealthDocket({ store: { get: (n) => kept.get(n), put: (r) => kept.set(r.name, r) }, dockets: { on: () => true, post: (name, e) => { posted.push(e); return e; } } });
    const look = (availableMb) => hd.judged('demo', { state: 'Running', answering: true, disks: { '/work': { sizeMb: 10000, availableMb, own: true } } });
    look(3000); look(1500); look(1400);
    assert.equal(posted.length, 1);
    assert.match(posted[0].text, /^Work folder at 85% \(\/work, 1500 MB left of 10000 MB\): when full, writes there fail with "Input\/output error"/);
    assert.match(posted[0].text, /Clean up first: caches, build outputs, old logs, \/tmp, package caches\. Ask the person for more only on a real need, never for comfort: .* propose a bigger work folder: tether propose settings/);
    look(10);
    assert.equal(posted.length, 2);
    assert.match(posted[1].text, /^Work folder full \(\/work, 100 % used, 10 MB free of 10000 MB\): writes there fail with "Input\/output error" -- it is NOT a broken mount/);
    assert.deepEqual(WORK_LEVELS, [80, 90]);
});
