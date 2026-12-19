/* A MACHINE THE VM MANAGER STARTED BY ITSELF (conversations.mjs, putBack, 18-12): Multipass starts again, at its own
   start, every machine that ran when it stopped ("clv-x needs starting. Starting now..."). A conversation recorded
   asleep is put back to sleep, one recorded stopped is stopped again, once; one recorded awake is left as it is, and
   so is one this server is acting on. The VM manager is a stand-in that answers as the host program does. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Conversations, FIXES } from '../server/conversations.mjs';
import { Store } from '../server/store.mjs';
import { Vms } from '../server/vm.mjs';
import { readTools } from '../server/tools.mjs';

const TOOLS = readTools(JSON.stringify([{ id: 'tool', label: 'Tool', command: ['tool'], memoryMb: 1024, install: [] }]));

/* `records`: name -> what its record says; `running`: the machines the VM manager started by itself. */
function bench(t, records, running) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-putback-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const states = new Map(); const calls = [];
    const run = async (argv, options = {}) => {
        const [, verb, vm] = argv;
        if (verb === 'states') return { code: 0, stdout: JSON.stringify({ list: [...states].map(([name, state]) => ({ name, state })) }), stderr: '' };
        if (verb === 'exec' || verb === 'info') return { code: 0, stdout: '', stderr: '' };
        calls.push(argv.slice(1).join(' '));
        if (verb === 'halt') { for (const l of ['step polite start', 'step polite ok 2s', 'step force skip 0s gone']) options.onLine?.(l); states.set(vm, 'Stopped'); for (const l of ['step check start', 'step check ok 0s freed 1.0G']) options.onLine?.(l); }
        if (verb === 'suspend') { options.onLine?.('step suspend start'); states.set(vm, 'Suspended'); options.onLine?.('step suspend ok 3s'); }
        if (verb === 'start') states.set(vm, 'Running');
        return { code: 0, stdout: '', stderr: '' };
    };
    const store = new Store(join(dir, 'conversations.json'));
    const all = new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    all.machineSaid = () => {}; all.ready = () => {}; all.drop = () => {};
    const said = [];
    all.putBackSaid = (name, kind, report) => said.push({ name, kind, ok: report.ok });
    for (const [name, rec] of Object.entries(records)) {
        store.put({ name, tool: 'tool', memoryMb: 1024, diskGb: 8, work: 'kept', phase: 'ready', fixed: FIXES, ...rec });
        states.set(`clv-${name}`, running.includes(name) ? 'Running' : rec.asleep ? 'Suspended' : rec.stopped ? 'Stopped' : 'Running');
    }
    return { all, store, states, calls, said };
}

test('started by itself: asleep put back to sleep, stopped stopped again, awake left running; each said once', async (t) => {
    const b = bench(t, { sleeper: { asleep: true }, halted: { stopped: true }, awake: {} }, ['sleeper', 'halted', 'awake']);
    const done = await b.all.putBackAll();
    assert.deepEqual(done, [{ name: 'sleeper', kind: 'sleep' }, { name: 'halted', kind: 'stop' }]);
    assert.equal(b.states.get('clv-sleeper'), 'Suspended');
    assert.equal(b.states.get('clv-halted'), 'Stopped');
    assert.equal(b.states.get('clv-awake'), 'Running', 'a conversation recorded awake is never touched');
    assert.ok(!b.calls.some((c) => c.includes('clv-awake')), 'nothing asked of the awake one');
    assert.equal(b.store.get('sleeper').asleep, true);
    assert.equal(b.store.get('halted').stopped, true);
    assert.deepEqual(b.said, [{ name: 'sleeper', kind: 'sleep', ok: true }, { name: 'halted', kind: 'stop', ok: true }]);
});

test('asleep or stopped as recorded, and so in the VM manager: nothing is done', async (t) => {
    const b = bench(t, { sleeper: { asleep: true }, halted: { stopped: true } }, []);
    assert.deepEqual(await b.all.putBackAll(), []);
    assert.deepEqual(b.calls, []);
    assert.deepEqual(b.said, []);
});

test('once: started by itself again, it is not put back a second time (no loop) until it is opened', async (t) => {
    const b = bench(t, { sleeper: { asleep: true } }, ['sleeper']);
    assert.equal(await b.all.putBack('sleeper'), 'sleep');
    b.states.set('clv-sleeper', 'Running');
    assert.equal(await b.all.putBack('sleeper'), null);
    assert.equal(b.calls.filter((c) => c.startsWith('suspend')).length, 1);
});

test('woken by its owner (opened, or Start): it stays awake, never put back', async (t) => {
    const b = bench(t, { sleeper: { asleep: true }, halted: { stopped: true } }, []);
    const report = await b.all.machineAction('halted', 'start', { wait: true });
    assert.equal(report.ok, true);
    assert.equal(b.store.get('halted').stopped, undefined);
    /* An opening clears its record before its machine starts (open). */
    b.store.patch('sleeper', { asleep: false });
    b.states.set('clv-sleeper', 'Running');
    assert.deepEqual(await b.all.putBackAll(), []);
    assert.equal(b.states.get('clv-halted'), 'Running');
    assert.equal(b.states.get('clv-sleeper'), 'Running');
});

test('not while this server acts on it: its memory reclaimed (outside), a shared machine, one being built', async (t) => {
    const b = bench(t, { sleeper: { asleep: true }, inshared: { asleep: true, sharedMachine: 'box' }, building: { asleep: true, phase: 'building' } }, ['sleeper', 'inshared', 'building']);
    b.all.outside = (name) => name === 'sleeper';
    assert.deepEqual(await b.all.putBackAll(), []);
    assert.deepEqual(b.calls, []);
    b.all.outside = () => false;
    assert.deepEqual(await b.all.putBackAll(), [{ name: 'sleeper', kind: 'sleep' }]);
});

test('a put back that fails is said, and not tried again', async (t) => {
    /* The suspend refused by the host program. */
    const dir = mkdtempSync(join(tmpdir(), 'clv-putback-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = new Store(join(dir, 'conversations.json'));
    const states = new Map([['clv-sleeper', 'Running']]);
    let tries = 0;
    const run = async (argv) => {
        if (argv[1] === 'states') return { code: 0, stdout: JSON.stringify({ list: [...states].map(([name, state]) => ({ name, state })) }), stderr: '' };
        if (argv[1] === 'suspend') { tries += 1; return { code: 1, stdout: '', stderr: 'REFUSED: suspend of clv-sleeper failed' }; }
        return { code: 0, stdout: '', stderr: '' };
    };
    const all = new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    all.machineSaid = () => {}; all.drop = () => {};
    const said = [];
    all.putBackSaid = (name, kind, report) => said.push({ name, kind, ok: report.ok });
    store.put({ name: 'sleeper', tool: 'tool', memoryMb: 1024, diskGb: 8, work: 'kept', phase: 'ready', fixed: FIXES, asleep: true });
    assert.equal(await all.putBack('sleeper'), null);
    assert.equal(await all.putBack('sleeper'), null);
    assert.equal(tries, 1);
    assert.deepEqual(said, [{ name: 'sleeper', kind: 'sleep', ok: false }]);
    assert.equal(store.get('sleeper').asleep, true, 'its record still says asleep');
});
