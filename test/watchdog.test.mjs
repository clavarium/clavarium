/* THE WATCHDOG OF A MACHINE (server/watchdog.mjs, 09-11): mute or full for its delay, forced off then
   started, once; its AI told in its chat, its owner alerted; never before the delay, never a loop,
   never while it starts, never when its owner turned it off. Then the same through the real lock of
   its machine (conversations.mjs, machineAction) and the route that sets it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Watchdog, lookOf, delayWords, AGAIN_MS } from '../server/watchdog.mjs';
import { Conversations, FIXES, WATCHDOG_DELAY_MIN } from '../server/conversations.mjs';
import { Store } from '../server/store.mjs';
import { Vms } from '../server/vm.mjs';
import { readTools } from '../server/tools.mjs';
import { handleApi } from '../server/api.mjs';

const MUTE = { state: 'Running', answering: false };
const FULL = { state: 'Running', answering: true, memory: { totalMb: 8192, availableMb: 100 } };
const WELL = { state: 'Running', answering: true, memory: { totalMb: 8192, availableMb: 4000 } };
const BOOTING = { state: 'Starting', busy: true };

function bench(t, { setting = { on: true, delayMin: 60 }, act, actedAt } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-dog-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let clock = Date.parse('2026-11-09T02:00:00Z');
    const acted = []; const told = []; const alerts = [];
    const conversations = { get: (name) => (name === 'demo' ? { name } : undefined), watchdog: () => setting };
    const dog = new Watchdog({ conversations, store: new Store(join(dir, 'watchdog.json')), now: () => clock,
        act: act ?? (async (name) => { acted.push(name); return { ok: true, said: 'Started in 20 s.' }; }), ...(actedAt ? { actedAt } : {}),
        tell: (name, text, started) => told.push({ name, text, started }), alert: (p) => alerts.push(p) });
    return { dog, acted, told, alerts, setting, later: (min) => { clock += min * 60_000; } };
}

test('a look is mute, full, well, or nothing to judge (not running, starting)', () => {
    assert.equal(lookOf(MUTE), 'mute');
    assert.equal(lookOf(FULL), 'full');
    assert.equal(lookOf(WELL), 'well');
    assert.equal(lookOf(BOOTING), null);
    assert.equal(lookOf({ state: 'Stopped' }), null);
    assert.equal(lookOf({ ...FULL, memory: { totalMb: 8192, availableMb: 420 } }), 'well', '5 % free is not full');
    assert.deepEqual([delayWords(30), delayWords(60), delayWords(120), delayWords(90)], ['30 min', '1 h', '2 h', '1 h 30']);
    assert.equal(WATCHDOG_DELAY_MIN, 15, 'a quarter of an hour by default (#512: an hour frozen was too long)');
});

test('mute for its delay: forced off then started, once; its AI told in its chat, its owner alerted; not before', async (t) => {
    const b = bench(t);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
    b.later(59);
    assert.equal(await b.dog.judged('demo', { ...MUTE, memory: FULL.memory }), 'watching', '59 minutes: not yet');
    assert.deepEqual(b.acted, []);
    b.later(1);
    assert.equal(await b.dog.judged('demo', MUTE), 'restarted');
    assert.deepEqual(b.acted, ['demo']);
    assert.equal(b.told.length, 1);
    assert.match(b.told[0].text, /^Your machine did not answer for 1 h: its watchdog forced it off and started it again at \d\d:\d\d\.$/);
    assert.equal(b.told[0].started, true, 'the tool is told to read its chat again');
    assert.equal(b.alerts.length, 1);
    assert.match(b.alerts[0].title, /demo: restarted by its watchdog/);
    assert.match(b.alerts[0].body, /Started in 20 s\./);
    assert.equal(b.dog.of('demo').last.ok, true);
    /* Mute again at once (it boots): nothing; still mute an hour later, too soon: said once, never done again. */
    assert.equal(await b.dog.judged('demo', BOOTING), null);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
    b.later(61);
    assert.equal(await b.dog.judged('demo', MUTE), 'held');
    assert.equal(await b.dog.judged('demo', MUTE), null);
    b.later(61);
    assert.equal(await b.dog.judged('demo', MUTE), null);
    assert.deepEqual(b.acted, ['demo'], 'once: never a loop');
    assert.equal(b.alerts.length, 2);
    assert.match(b.alerts[1].body, /not restarted twice/);
});

test('full for its delay: said as memory full; a well look in between starts the count again', async (t) => {
    const b = bench(t, { setting: { on: true, delayMin: 30 } });
    await b.dog.judged('demo', FULL);
    b.later(20);
    assert.equal(await b.dog.judged('demo', WELL), null, 'well: the count starts again');
    b.later(1);
    await b.dog.judged('demo', FULL);
    b.later(29);
    assert.equal(await b.dog.judged('demo', FULL), 'watching');
    b.later(1);
    assert.equal(await b.dog.judged('demo', FULL), 'restarted');
    assert.match(b.told[0].text, /^Your machine's memory stayed full for 30 min: its watchdog forced it off and started it again at \d\d:\d\d\.$/);
    /* Mute after being full: "(memory full)". Seen well since, and hours later: it may act once more. */
    b.later(5); await b.dog.judged('demo', WELL);
    b.later(AGAIN_MS / 60_000);
    await b.dog.judged('demo', FULL); b.later(10); await b.dog.judged('demo', MUTE); b.later(25);
    assert.equal(await b.dog.judged('demo', MUTE), 'restarted');
    assert.match(b.told[1].text, /^Your machine did not answer for 30 min \(memory full\): its watchdog forced it off and started it again/);
    assert.deepEqual(b.acted, ['demo', 'demo']);
});

test('off: nothing, however long; turned on again, the count starts from then', async (t) => {
    const b = bench(t, { setting: { on: false, delayMin: 60 } });
    for (let i = 0; i < 5; i += 1) { assert.equal(await b.dog.judged('demo', MUTE), null); b.later(60); }
    assert.deepEqual([b.acted, b.told, b.alerts], [[], [], []]);
    b.setting.on = true;
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
});

test('it could not be started again: its AI and its owner told so', async (t) => {
    const b = bench(t, { act: async () => ({ ok: false, said: 'Not started: no room.' }) });
    await b.dog.judged('demo', MUTE); b.later(60);
    assert.equal(await b.dog.judged('demo', MUTE), 'failed');
    assert.match(b.told[0].text, /its watchdog forced it off at \d\d:\d\d but it did not start again\. Not started: no room\.$/);
    assert.equal(b.told[0].started, false);
    assert.match(b.alerts[0].title, /could not restart it/);
});

/* THROUGH THE REAL LOCK: the host program a stand-in, its machine forced off (vm hardstop) then started. */
const TOOLS = readTools(JSON.stringify([{ id: 'tool', label: 'Tool', command: ['tool'], memoryMb: 1024, install: [] }]));
function real(t, { hold = null } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-dog-real-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = []; const states = new Map([['clv-demo', 'Running']]);
    const run = async (argv, options = {}) => {
        const [, verb, vm] = argv;
        if (verb === 'states') return { code: 0, stdout: JSON.stringify({ list: [...states].map(([name, state]) => ({ name, state })) }), stderr: '' };
        calls.push(argv.slice(1).join(' '));
        if (hold && verb === hold.verb) await hold.until;
        if (verb === 'hardstop') { for (const l of ['step term start', 'step term ok 1s']) options.onLine?.(l); states.set(vm, 'Stopped'); for (const l of ['step check start', 'step check ok 0s freed 8.0G']) options.onLine?.(l); }
        if (verb === 'start') states.set(vm, 'Running');
        return { code: 0, stdout: '', stderr: '' };
    };
    const store = new Store(join(dir, 'conversations.json'));
    const all = new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    all.machineSaid = () => {}; all.ready = () => {}; all.drop = () => {};
    store.put({ name: 'demo', tool: 'tool', memoryMb: 1024, diskGb: 8, work: 'kept', phase: 'ready', fixed: FIXES });
    let clock = Date.parse('2026-11-09T02:00:00Z');
    const told = [];
    const dog = new Watchdog({ conversations: all, store: new Store(join(dir, 'watchdog.json')), now: () => clock, actedAt: (name) => all.machineActedAt(name),
        act: async (name) => { const f = await all.machineAction(name, 'force', { wait: true }); return f.ok ? all.machineAction(name, 'start', { wait: true }) : f; },
        tell: (name, text) => told.push(text) });
    return { all, store, dog, calls, told, later: (min) => { clock += min * 60_000; } };
}

test('through its machine\'s one lock: forced off then started; its owner\'s setting read from the conversation, set by the route', async (t) => {
    const b = real(t);
    assert.deepEqual(b.all.watchdog('demo'), { on: true, delayMin: 15 }, 'the default');
    await b.dog.judged('demo', MUTE); b.later(60);
    assert.equal(await b.dog.judged('demo', MUTE), 'restarted');
    assert.deepEqual(b.calls, ['hardstop clv-demo', 'start clv-demo']);
    assert.equal(b.store.get('demo').machineReport.kind, 'start');
    assert.equal(b.told.length, 1);
    /* The route: off, then a delay of its own; nothing else changes. */
    const api = async (body) => {
        const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url: '/api/conversations/demo/machine', headers: { 'content-type': 'application/json' } });
        let status; let text = '';
        await handleApi(request, { writeHead: (s) => { status = s; return { end: (x) => { text = x; } }; } }, b.all, {}, undefined, () => true);
        return { status, body: JSON.parse(text) };
    };
    const off = await api({ watchdog: { on: false } });
    assert.deepEqual([off.status, off.body.watchdog], [200, { on: false, delayMin: 15 }]);
    assert.deepEqual(b.store.get('demo').watchdog, { on: false });
    const custom = await api({ watchdog: { on: true, delayMin: 45 } });
    assert.deepEqual(custom.body.watchdog, { on: true, delayMin: 45 });
    assert.equal((await api({ watchdog: { delayMin: 2 } })).status, 400, 'too short');
    assert.equal((await api({ watchdog: { delayMin: 15 } })).body.watchdog.delayMin, 15);
    assert.equal(b.store.get('demo').watchdog, undefined, 'back to the defaults: nothing kept');
});

test('#512: a machine its owner (or its AI) acted on is not claimed by the watchdog: the count starts again from that action, never during it', async (t) => {
    let actedAt = 0;
    const b = bench(t, { actedAt: () => actedAt });
    const at = (min) => Date.parse('2026-11-09T02:00:00Z') + min * 60_000;
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
    b.later(58);
    actedAt = at(58);   /* the owner restarts it from the page at minute 58: still mute after */
    b.later(2);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching', 'the hour counts from the owner\'s action, not from the first mute look');
    assert.deepEqual(b.acted, []);
    assert.deepEqual(b.told, [], 'nothing said as "automatic"');
    b.later(57);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching', '59 min after the owner\'s action: not yet');
    actedAt = Infinity;   /* an action running now (the page's restart, a force): the watchdog keeps off */
    b.later(5);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
    assert.deepEqual(b.acted, []);
    actedAt = at(58);
    b.later(1);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching', 'counted again from the end of that action');
});

test('#512: mute while no other machine of the host answers: the host is the trouble, not this machine -- held, then restarted once the host is well', async (t) => {
    const b = bench(t, { setting: { on: true, delayMin: 15 } });
    assert.equal(await b.dog.judged('other', WELL), null);
    assert.equal(await b.dog.judged('demo', MUTE), 'watching');
    b.later(16);
    assert.equal(await b.dog.judged('other', MUTE), null, 'another machine mute too (not watched here)');
    assert.equal(await b.dog.judged('demo', MUTE), 'host-busy', 'the other machine has not answered for 16 min either');
    assert.deepEqual(b.acted, []);
    b.later(2);
    assert.equal(await b.dog.judged('other', WELL), null);
    assert.equal(await b.dog.judged('demo', MUTE), 'restarted', 'the host answers again: this one alone is stuck');
    assert.match(b.told[0].text, /^Your machine did not answer for 15 min: its watchdog forced it off and started it again at/);
});

test('#512 through the real lock: while its owner\'s action runs on the machine, the watchdog due then does nothing; the action is dated for it', async (t) => {
    let release; const until = new Promise((ok) => { release = ok; });
    const b = real(t, { hold: { verb: 'hardstop', until } });
    assert.equal(b.all.machineActedAt('demo'), 0, 'nothing done yet');
    await b.dog.judged('demo', MUTE); b.later(16);
    const owner = b.all.machineAction('demo', 'force', { wait: true });   /* the owner's "Force off" from the page */
    await new Promise((ok) => { setImmediate(ok); });
    assert.equal(b.all.machineActedAt('demo'), Infinity, 'an action runs');
    assert.equal(await b.dog.judged('demo', MUTE), 'watching', 'due, but its owner is acting: not the watchdog\'s');
    assert.deepEqual(b.calls, ['hardstop clv-demo'], 'one force: the owner\'s');
    assert.deepEqual(b.told, []);
    release(); await owner;
    const at = b.all.machineActedAt('demo');
    assert.ok(at > 0 && at <= Date.now(), 'dated when it ended');
});
