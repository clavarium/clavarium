/* ONE AT A TIME WITH THE VM MANAGER (#661): the rebuild of the ready-made
   machine and the making of a conversation's machine never run together.
   Seen on a fresh install (the double-click trial, 19-12): the first rebuild
   came five minutes after the start, while the first conversation was being
   made, and the VM manager crashed. Here the real Shelf and the real
   Conversations share one played host program that takes its time, and
   records whether a shelf command ever ran while a conversation's did. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Conversations } from '../server/conversations.mjs';
import { Shelf } from '../server/shelf.mjs';
import { Store } from '../server/store.mjs';
import { Vms } from '../server/vm.mjs';
import { readTools } from '../server/tools.mjs';

const TOOLS = readTools(JSON.stringify([
    { id: 'tool', label: 'Tool', command: ['tool'], memoryMb: 1024, install: [['sudo', 'install-tool']] },
]));
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-turns-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = [];
    const states = new Map();
    const shelves = new Set();
    /* Whose commands that change machines are under way now, and every time both were. Looks (room, list,
       states, info, size) and the work folders (not the VM manager's) are left out. */
    const running = { shelf: 0, vm: 0, look: 0 };
    const overlaps = [];
    const run = async (argv) => {
        const who = argv[0] === 'work' || ['room', 'list', 'states', 'info', 'size'].includes(argv[1]) ? 'look' : argv[0] === 'shelf' ? 'shelf' : 'vm';
        calls.push(argv.join(' '));
        running[who] += 1;
        if (running.shelf > 0 && running.vm > 0) overlaps.push(argv.join(' '));
        try {
            await pause(5);
            if (running.shelf > 0 && running.vm > 0) overlaps.push(argv.join(' '));
            const [, verb, name] = argv;
            if (argv[0] === 'shelf') {
                if (verb === 'room') return { code: 0, stdout: 'free 50000\n', stderr: '' };
                if (verb === 'launch') shelves.add(name);
                if (verb === 'delete') shelves.delete(name);
                if (verb === 'size') return { code: 0, stdout: 'size 4300\n', stderr: '' };
                if (verb === 'list') return { code: 0, stdout: [...shelves].join('\n'), stderr: '' };
                return { code: 0, stdout: '', stderr: '' };
            }
            if (argv[0] === 'work') return { code: 0, stdout: '', stderr: '' };
            if (verb === 'launch' || verb === 'start') states.set(name, 'Running');
            if (verb === 'clone') states.set(argv[3], 'Stopped');
            if (verb === 'delete') states.delete(name);
            if (verb === 'states') return { code: 0, stdout: JSON.stringify({ list: [...states].map(([n, state]) => ({ name: n, state })) }), stderr: '' };
            if (verb === 'info') return states.has(name) ? { code: 0, stdout: JSON.stringify({ info: { [name]: { state: states.get(name) } } }), stderr: '' } : { code: 2, stdout: '', stderr: 'does not exist' };
            return { code: 0, stdout: '', stderr: '' };
        } finally { running[who] -= 1; }
    };
    const shelf = new Shelf({ store: new Store(join(dir, 'shelf.json')), run, tools: TOOLS });
    const all = new Conversations({ store: new Store(join(dir, 'conversations.json')), vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS });
    all.shelf = shelf;
    return { calls, overlaps, shelf, all };
}

/* THE REPRODUCTION (#661), written before the fix and red on it: the two orders seen, judged only by what the VM
   manager is asked -- never a shelf command while a conversation's machine is being made, and the conversation
   made in the end. */
test('#661 reproduction: a rebuild and the making of a conversation never drive the VM manager at once', async (t) => {
    for (const first of ['rebuild', 'conversation']) {
        const b = bench(t);
        if (first === 'rebuild') { await b.shelf.rebuild(); b.all.create({ name: 'demo', tool: 'tool' }); } else { b.all.create({ name: 'demo', tool: 'tool' }); await pause(1); await b.shelf.rebuild(); }
        const built = b.all.built;
        await Promise.all([b.shelf.job, built]);
        assert.deepEqual(b.overlaps, [], `${first} first: commands run while the other side's were under way`);
        assert.equal(b.all.list()[0].phase, 'ready', `${first} first: the conversation is made`);
        assert.ok(b.shelf.about().current, `${first} first: the ready-made machine is made`);
    }
});

test('a conversation asked for during a rebuild waits for its end, says so, then is copied from it and is ready', async (t) => {
    const b = bench(t);
    await b.shelf.rebuild();
    assert.ok(b.shelf.rebuilding());
    const made = b.all.create({ name: 'demo', tool: 'tool' });
    assert.equal(made.phase, 'building', 'taken at once: the request is kept');
    await pause(0);
    const waiting = b.all.list().find((c) => c.name === 'demo');
    assert.equal(waiting.phase, 'building');
    assert.match(waiting.step, /your conversation starts in a moment/);
    assert.equal(waiting.progress.steps[0], 'waiting');
    assert.equal(waiting.progress.at, 0);
    await b.shelf.job;
    const shelfName = b.shelf.about().current && b.calls.find((c) => c.startsWith('shelf launch ')).split(' ')[2];
    assert.ok(shelfName, 'the rebuild ended with a ready-made machine');
    await b.all.built;
    const ready = b.all.list().find((c) => c.name === 'demo');
    assert.equal(ready.phase, 'ready', ready.error);
    assert.equal(ready.readyMade, true, 'copied from the machine it waited for');
    assert.ok(b.calls.includes(`vm clone ${shelfName} clv-demo 1024`));
    assert.ok(!b.calls.some((c) => c.startsWith('vm launch')), 'never the long way');
    assert.ok(b.calls.indexOf('vm states') > b.calls.findLastIndex((c) => c.startsWith('shelf ')), 'nothing of the conversation before the rebuild ended');
    assert.deepEqual(b.overlaps, [], 'the VM manager never had both at once');
});

test('a rebuild decided while a conversation is being made waits for it, then runs (the fresh-install case)', async (t) => {
    const b = bench(t);
    await b.shelf.recover();
    b.all.create({ name: 'first', tool: 'tool' });
    const building = b.all.built;
    await pause(1);
    await b.shelf.rebuild();
    assert.equal(b.shelf.about().building.step, 'Waiting for the conversations being made');
    assert.ok(!b.calls.some((c) => c.startsWith('shelf launch')), 'not launched while the conversation is made');
    await building;
    assert.equal(b.all.list()[0].phase, 'ready');
    await b.shelf.job;
    assert.ok(b.shelf.about().current, 'built after it');
    assert.equal(b.shelf.about().error, null);
    assert.ok(b.calls.findIndex((c) => c.startsWith('shelf launch')) > b.calls.findLastIndex((c) => c.startsWith('vm ') || c.startsWith('work ')));
    assert.deepEqual(b.overlaps, []);
    /* The rebuild over, a new conversation goes at once, copied. */
    b.all.create({ name: 'second', tool: 'tool' });
    await b.all.built;
    assert.equal(b.all.list().find((c) => c.name === 'second').readyMade, true);
});

test('several asked for during a rebuild all wait, then all are made; one archived meanwhile is never made', async (t) => {
    const b = bench(t);
    await b.shelf.rebuild();
    b.all.create({ name: 'one', tool: 'tool' });
    const one = b.all.built;
    b.all.create({ name: 'two', tool: 'tool' });
    const two = b.all.built;
    b.all.create({ name: 'gone', tool: 'tool' });
    const gone = b.all.built;
    await pause(0);
    await b.all.archive('gone').catch(() => {});
    await Promise.all([b.shelf.job, one, two, gone]);
    for (const name of ['one', 'two']) assert.equal(b.all.list().find((c) => c.name === name)?.phase, 'ready', name);
    assert.ok(!b.calls.some((c) => c.includes('clv-gone') && (c.startsWith('vm clone') || c.startsWith('vm launch'))), 'nothing made for the one archived');
    assert.deepEqual(b.overlaps, []);
});

test('a rebuild that fails lets the waiting conversation go the long way', async (t) => {
    const b = bench(t);
    const shelf = new Shelf({ store: new Store(join(mkdtempSync(join(tmpdir(), 'clv-turns-')), 'shelf.json')), tools: TOOLS,
        run: async (argv) => { await pause(5); return argv[1] === 'room' ? { code: 0, stdout: 'free 50000\n', stderr: '' } : argv[1] === 'launch' ? { code: 1, stdout: '', stderr: 'launch failed' } : { code: 0, stdout: '', stderr: '' }; } });
    b.all.shelf = shelf;
    await shelf.rebuild();
    b.all.create({ name: 'demo', tool: 'tool' });
    await shelf.job;
    await b.all.built;
    const c = b.all.list()[0];
    assert.equal(c.phase, 'ready', c.error);
    assert.ok(b.calls.includes('vm launch clv-demo 1024'));
});
