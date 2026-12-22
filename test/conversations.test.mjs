import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Conversations, Refusal, SESSION } from '../server/conversations.mjs';
import { Store } from '../server/store.mjs';
import { Vms, vmName } from '../server/vm.mjs';
import { readTools, loadTools, resumeOrFresh } from '../server/tools.mjs';

const TOOLS = readTools(JSON.stringify([
    { id: 'tool', label: 'Tool', command: ['tool', '--go'], memoryMb: 1024, install: [['sudo', 'install-tool']] },
    { id: 'again', label: 'Again', command: ['again'], resume: ['again', '--continue'], memoryMb: 1024, install: [] },
    { id: 'bold', label: 'Bold', command: ['bold'], resume: ['bold', '--continue'], rights: { full: ['--every-right', '--settings', '{"a": [1]}'], ask: ['--asks'] }, memoryMb: 1024, install: [] },
]));

/* A VM manager that records every command and answers what the test decides. */
function bench(t, answers = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const calls = [];
    const states = new Map();
    const run = async (argv, options) => {
        /* Every call starts with the area, "vm": it is checked, then left out. */
        /* The area is checked: "vm" is then left out, "work" is kept. */
        assert.ok(argv[0] === 'vm' || argv[0] === 'work', argv.join(' '));
        calls.push(argv[0] === 'vm' ? argv.slice(1).join(' ') : argv.join(' '));
        if (argv[0] === 'work') return answers.work?.(argv, options) ?? { code: 0, stdout: '', stderr: '' };
        const verb = argv[1];
        const override = answers[verb]?.(argv, options);
        if (override) return override;
        const vm = argv[2];
        if (verb === 'launch') states.set(vm, 'Running');
        if (verb === 'clone') states.set(argv[3], 'Stopped');
        if (verb === 'start') states.set(vm, 'Running');
        if (verb === 'stop') states.set(vm, 'Stopped');
        /* The way down (the host program's vm halt / vm hardstop), its steps said as it goes. */
        if (verb === 'halt' || verb === 'hardstop') {
            for (const line of verb === 'halt' ? ['step polite start', 'step polite ok 2s', 'step force skip 0s gone'] : ['step term start', 'step term ok 1s', 'step kill skip 0s gone']) options?.onLine?.(line);
            states.set(vm, 'Stopped');
            for (const line of ['step check start', 'step check ok 0s freed 1.0G']) options?.onLine?.(line);
        }
        if (verb === 'suspend') states.set(vm, 'Suspended');
        if (verb === 'delete') states.delete(vm);
        if (verb === 'states') return { code: 0, stdout: JSON.stringify({ list: [...states].map(([name, state]) => ({ name, state })) }), stderr: '' };
        if (verb === 'info') return states.has(vm) ? { code: 0, stdout: JSON.stringify({ info: { [vm]: { state: states.get(vm) } } }), stderr: '' } : { code: 2, stdout: '', stderr: 'does not exist' };
        return { code: 0, stdout: '', stderr: '' };
    };
    const store = new Store(join(dir, 'conversations.json'));
    const make = (extra = {}) => new Conversations({ store, vms: new Vms(run, ['vmm'], { freshMs: 0 }), tools: TOOLS, ...extra });
    return { calls, states, store, make, dir };
}

test('creating a conversation launches its own VM, makes the work folder, installs the tool, in that order', async (t) => {
    const b = bench(t);
    const all = b.make();
    const made = all.create({ name: 'demo', tool: 'tool' });
    assert.equal(made.phase, 'building');
    await all.built;
    assert.deepEqual(b.calls, [
        /* No machine of that name there before: never built over another's (audit, step 2b). */
        'states',
        'launch clv-demo 1024',
        'exec clv-demo -- sudo -n snap install multipass-sshfs',
        'work make demo',
        `mount clv-demo work demo ${process.getuid()} ${process.getgid()}`,
        'exec clv-demo -- sudo install-tool',
    ]);
    assert.equal(all.list()[0].phase, 'ready');
    assert.equal(all.list()[0].toolLabel, 'Tool');
});

test('a machine is created with the chosen disk and cores: launched with them, and they are kept', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool', diskGb: 16 });
    await all.built;
    assert.ok(b.calls.includes('launch clv-demo 1024 16 1'), `the disk and cores go to the launch: ${b.calls.join(' | ')}`);
    const c = all.list()[0];
    assert.equal(c.diskGb, 16); assert.equal(c.cpus, 1);
    /* Out of bounds is refused before any VM exists (cores are capped at what this host has). */
    for (const bad of [{ name: 'x', tool: 'tool', diskGb: 4 }, { name: 'x', tool: 'tool', diskGb: 999 }, { name: 'x', tool: 'tool', cpus: 0 }, { name: 'x', tool: 'tool', cpus: 9999 }]) assert.throws(() => all.create(bad), Refusal);
});

test('a bad name, an unknown tool, too little memory and a name already taken are refused before any VM exists', async (t) => {
    const b = bench(t);
    const all = b.make();
    for (const bad of [{ name: 'Bad Name', tool: 'tool' }, { name: 'ok', tool: 'nope' }, { name: 'ok', tool: 'tool', memoryMb: 256 }]) {
        assert.throws(() => all.create(bad), Refusal);
    }
    all.create({ name: 'demo', tool: 'tool' });
    assert.throws(() => all.create({ name: 'demo', tool: 'tool' }), /already/);
    await all.built;
    assert.equal(b.calls.filter((c) => c.startsWith('launch')).length, 1);
});

test('a failed install is said in words, with the last line the machine gave', async (t) => {
    const b = bench(t, { exec: (argv) => (argv.includes('install-tool') ? { code: 1, stdout: '', stderr: 'E: first\nE: unable to locate package\n' } : undefined) });
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    const c = all.list()[0];
    assert.equal(c.phase, 'failed');
    assert.match(c.error, /Installing Tool failed at step 1: E: unable to locate package/);
});

test('opening wakes a stopped machine, and the terminal runs the tool alone in tmux, in the VM', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    b.states.set(vmName('demo'), 'Stopped');
    b.calls.length = 0;
    /* Only what is said in words: a step told alone (its progress) is not kept here. */
    const said = [];
    const argv = await all.open('demo', (x) => { if (x) said.push(x); });
    assert.deepEqual(b.calls, ['states', 'start clv-demo', 'exec clv-demo -- test -d /'], 'started, and asked to answer before a terminal is opened into it');
    assert.deepEqual(said, ['Waking the machine...']);
    assert.deepEqual(argv.slice(0, 14), ['vmm', 'vm', 'exec', 'clv-demo', '--', 'tmux', '-L', 'clavarium', 'new-session', '-A', '-s', SESSION, '-c', '/work']);
    assert.deepEqual(argv.slice(14, 16), ['tool', '--go']);
    await assert.rejects(all.open('nope'), /No such conversation/);
});

test('the tool has exited: the machine stops after the delay, unless someone came back', async (t) => {
    const gone = { exec: (argv) => (argv.includes('has-session') ? { code: 1, stdout: '', stderr: 'no session' } : undefined) };
    const b = bench(t, gone);
    const all = b.make({ stopDelayMs: 30 });
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;

    await all.open('demo'); all.left('demo');
    await all.ended('demo');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(b.states.get('clv-demo'), 'Stopped');

    /* Same exit, but the person reopens the conversation within the delay. */
    await all.open('demo');
    all.left('demo');
    await all.ended('demo');
    await all.open('demo');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(b.states.get('clv-demo'), 'Running', 'reopening cancels the stop');
});

test('the tool ended for lack of memory: why is kept on the conversation and told, before its machine stops', async (t) => {
    const report = 'oom [Fri Oct 30 06:50:01 2026] Out of memory: Killed process 4242 (opencode) total-vm:9000kB\nmemory 1961\nlogfile ~/.local/share/opencode/log/x.log\nlog ERROR boom\n';
    const gone = { exec: (argv) => (argv.includes('has-session') ? { code: 1, stdout: '', stderr: 'no session' } : argv.includes('bash') && argv.includes('report') ? { code: 0, stdout: report, stderr: '' } : undefined) };
    const b = bench(t, gone);
    const all = b.make({ stopDelayMs: 30 });
    const told = [];
    all.onToolExit = (name, r) => told.push([name, r]);
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.open('demo'); all.left('demo');
    await all.ended('demo');
    const kept = all.list().find((c) => c.name === 'demo').lastExit;
    assert.deepEqual(kept.oom, ['[Fri Oct 30 06:50:01 2026] Out of memory: Killed process 4242 (opencode) total-vm:9000kB']);
    assert.equal(kept.memoryMb, 1961);
    assert.deepEqual(kept.log, ['ERROR boom']);
    assert.equal(told.length, 1);
    assert.equal(told[0][0], 'demo');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(b.states.get('clv-demo'), 'Stopped', 'and its machine stops as before');
});

test('a link that merely broke stops nothing: the session is still there, the tool keeps working', async (t) => {
    const b = bench(t);
    const all = b.make({ stopDelayMs: 20 });
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.open('demo'); all.left('demo');
    await all.ended('demo');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(b.states.get('clv-demo'), 'Running');
    assert.equal(b.calls.some((c) => c.startsWith('stop')), false);
});

test('a sleep that was asked for is remembered until the conversation is opened on purpose', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.sleep('demo');
    assert.equal(all.list()[0].asleep, true);
    assert.equal(b.make().list()[0].asleep, true, 'and it survives a restart of the server');
    await all.open('demo');
    assert.equal(all.list()[0].asleep, false);
});

test('Sleep suspends; archive deletes the machine and forgets the conversation', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.sleep('demo');
    assert.equal(b.states.get('clv-demo'), 'Suspended');
    await all.archive('demo');
    assert.equal(b.states.has('clv-demo'), false);
    assert.deepEqual(all.list(), []);
    assert.ok(b.calls.includes('delete clv-demo'));
});

test('a build cut short by a restart is marked failed, with what to do', async (t) => {
    const b = bench(t, { launch: () => new Promise(() => {}) });
    b.make().create({ name: 'demo', tool: 'tool' });
    const after = b.make().list()[0];
    assert.equal(after.phase, 'failed');
    assert.match(after.error, /restarted/);
});

test('building again: for a machine that is gone or a build that failed; a working machine is refused', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await assert.rejects(all.rebuild('demo'), /has its machine/);
    await assert.rejects(all.rebuild('nope'), /No such conversation/);
    /* The machine disappears behind the server's back. */
    b.states.delete('clv-demo');
    await assert.rejects(all.open('demo'), (e) => e.status === 410);
    b.calls.length = 0;
    const again = await all.rebuild('demo');
    assert.equal(again.phase, 'building');
    await assert.rejects(all.rebuild('demo'), /still being built/, 'asked twice, built once');
    await all.built;
    assert.equal(b.calls.filter((c) => c.startsWith('launch')).length, 1);
    assert.ok(!b.calls.some((c) => c.startsWith('delete')), 'nothing to clear away');
    assert.equal(all.list()[0].phase, 'ready');
});

test('building again after a failed build clears away what the failure left', async (t) => {
    let fail = true;
    const b = bench(t, { exec: (argv) => (fail && argv.includes('install-tool') ? { code: 1, stdout: '', stderr: 'no network' } : undefined) });
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.equal(all.list()[0].phase, 'failed');
    fail = false; b.calls.length = 0;
    await all.rebuild('demo');
    await all.built;
    assert.deepEqual(b.calls.slice(0, 2), ['states', 'delete clv-demo']);
    assert.equal(all.list()[0].phase, 'ready');
    assert.equal(all.list()[0].error, undefined);
});

test('where the tool works: kept by the server unless asked otherwise; put aside, not erased, when archived', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'kept', tool: 'tool' });
    await all.built;
    assert.equal(all.list().find((c) => c.name === 'kept').work, 'kept');
    b.calls.length = 0;
    all.create({ name: 'fast', tool: 'tool', workOnDisk: true });
    await all.built;
    assert.equal(all.list().find((c) => c.name === 'fast').work, 'disk');
    assert.ok(b.calls.includes('exec clv-fast -- sudo -n mkdir -p /work'));
    assert.ok(!b.calls.some((c) => c.startsWith('work ') || c.includes(' work ')), 'nothing of it is kept here');
    b.calls.length = 0;
    await all.archive('fast');
    assert.ok(!b.calls.some((c) => c.startsWith('work ')));
    await all.archive('kept');
    assert.equal(b.calls.at(-1), 'work aside kept');
});

test('a work folder that cannot be shown in the machine fails the build, and says so', async (t) => {
    const b = bench(t, { mount: () => ({ code: 2, stdout: '', stderr: 'mount failed: no sshfs' }) });
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.match(all.list()[0].error, /work folder could not be shown.*no sshfs/);
});

/* A machine with a work folder, for the moves: answers what a move asks. */
function moving(t, { size = 40, links = '', vmFree = 5000, room = 'disk 9000 host 20000', failCopy = false } = {}) {
    const b = bench(t, {
        exec: (argv) => {
            const cmd = argv.slice(argv.indexOf('--') + 1).join(' ');
            if (cmd.startsWith('sudo -n du ')) return { code: 0, stdout: `${size}\t/work\n`, stderr: '' };
            if (cmd.startsWith('sudo -n find ')) return { code: 0, stdout: links, stderr: '' };
            if (cmd.startsWith('sudo -n df ')) return { code: 0, stdout: ` Avail\n ${vmFree}\n`, stderr: '' };
            if (failCopy && cmd.startsWith('sudo -n cp ')) return { code: 1, stdout: '', stderr: 'cp: error writing: Input/output error' };
            return undefined;
        },
        work: (argv) => (argv[1] === 'room' ? { code: 0, stdout: `${room}\n`, stderr: '' } : undefined),
    });
    return b;
}
const inVm = (calls) => calls.filter((c) => c.startsWith('exec ')).map((c) => c.replace('exec clv-demo -- sudo -n ', '').replace('exec clv-demo -- ', ''));

test('moving the work to a kept folder: checked, the tool stopped, copied, the tool started again', async (t) => {
    const b = moving(t);
    const started = [];
    const all = b.make(); all.ready = (name) => started.push(name);
    all.create({ name: 'demo', tool: 'tool', workOnDisk: true });
    await all.built;
    b.calls.length = 0; started.length = 0;
    const answer = await all.moveWork('demo', 'kept');
    assert.equal(answer.phase, 'moving');
    await assert.rejects(all.open('demo'), /moving its work folder/);
    await all.moved;
    assert.deepEqual(inVm(b.calls), [
        'du -sm /work', 'find /work -type l ( -lname /* -o -lname *..* ) -print -quit', 'tmux -L clavarium kill-server',
        'mv -T /work /work.before-move', 'cp -r --no-dereference --preserve=mode,timestamps /work.before-move/. /work/', 'rm -rf /work.before-move',
    ]);
    assert.ok(b.calls.indexOf('work room demo') < b.calls.findIndex((c) => c.includes('kill-server')), 'room is known before the tool is stopped');
    const c = all.list()[0];
    assert.deepEqual([c.phase, c.work], ['ready', 'kept']);
    assert.match(c.moved, /now kept here/);
    assert.deepEqual(started, ['demo']);
    await assert.rejects(all.moveWork('demo', 'kept'), /already kept/);
});

test('moving the work to the disk of the machine, and what was kept is put aside', async (t) => {
    const b = moving(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    b.calls.length = 0;
    await all.moveWork('demo', 'disk');
    await all.moved;
    assert.deepEqual(inVm(b.calls), [
        'du -sm /work', 'df -m --output=avail /', 'tmux -L clavarium kill-server',
        'rm -rf /work.moving', 'mkdir /work.moving', 'cp -r --no-dereference --preserve=mode,timestamps /work/. /work.moving/', 'chown -R ubuntu:ubuntu /work.moving',
        'rmdir /work', 'mv -T /work.moving /work',
    ]);
    assert.ok(b.calls.includes('unwork clv-demo'));
    assert.equal(b.calls.at(-1), 'work aside demo');
    assert.equal(all.list()[0].work, 'disk');
});

test('a move is refused, with nothing touched, unless a gigabyte stays free', async (t) => {
    const cases = [
        [{ size: 8500 }, 'kept', /it holds 8500 MB and its kept folder has 9000 MB/],
        [{ size: 100, room: 'disk 9000 host 900' }, 'kept', /the server has 900 MB left/],
        [{ links: '/work/node_modules/.bin/tool\n' }, 'kept', /links that point upwards or outside \(the first: \/work\/node_modules\/.bin\/tool\)/],
    ];
    for (const [options, to, message] of cases) {
        const b = moving(t, options);
        const all = b.make();
        all.create({ name: 'demo', tool: 'tool', workOnDisk: true });
        await all.built;
        b.calls.length = 0;
        await assert.rejects(all.moveWork('demo', to), message);
        assert.ok(!b.calls.some((c) => c.includes('kill-server') || c.includes(' mv ') || c.includes(' cp ')), 'the tool goes on, its files are where they were');
        assert.deepEqual([all.list()[0].phase, all.list()[0].work], ['ready', 'disk']);
    }
    const b = moving(t, { size: 4500, vmFree: 5000 });
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await assert.rejects(all.moveWork('demo', 'disk'), /4500 MB and the disk of its machine has 5000 MB left/);
    await assert.rejects(all.moveWork('demo', 'elsewhere'), /"kept" or to "disk"/);
    await assert.rejects(all.moveWork('nope', 'disk'), /No such conversation/);
});

test('a copy that fails is undone: the work is where it was, and the tool is started again', async (t) => {
    const b = moving(t, { failCopy: true });
    const started = [];
    const all = b.make(); all.ready = (name) => started.push(name);
    all.create({ name: 'demo', tool: 'tool', workOnDisk: true });
    await all.built;
    b.calls.length = 0; started.length = 0;
    await all.moveWork('demo', 'kept');
    await all.moved;
    const c = all.list()[0];
    assert.deepEqual([c.phase, c.work], ['ready', 'disk']);
    assert.match(c.moved, /Not moved: the copy failed \(cp: error writing: Input\/output error\)\. Its work is where it was\./);
    assert.deepEqual(inVm(b.calls).slice(-2), ['rmdir /work', 'mv -T /work.before-move /work']);
    assert.equal(b.calls.at(-1), 'work aside demo');
    assert.deepEqual(started, ['demo']);
});

test('a file of the machine\'s own disk is read for whoever asked to see it: under /work only, a plain path, a modest size', async (t) => {
    const content = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x10]);
    let kind = 'regular file'; let size = content.length;
    const b = bench(t, { exec: (argv) => {
        const cmd = argv.slice(argv.indexOf('--') + 1);
        if (cmd[0] === 'stat') return { code: 0, stdout: `${kind} ${size}\n`, stderr: '' };
        if (cmd[0] === 'base64') return { code: 0, stdout: content.toString('base64'), stderr: '' };
        return undefined;
    } });
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool', workOnDisk: true });
    await all.built;
    b.calls.length = 0;
    const file = await all.machineFile('demo', '/work/out/summary.pdf');
    assert.equal(file.name, 'summary.pdf');
    assert.deepEqual(file.bytes, content, 'raw bytes arrive whole');
    assert.deepEqual(b.calls, ['states', 'exec clv-demo -- stat -L -c %F %s -- /work/out/summary.pdf', 'exec clv-demo -- base64 -w 0 -- /work/out/summary.pdf']);
    assert.ok(!b.calls.some((c) => c.includes('sudo')), 'never as root');
    for (const path of ['/etc/shadow', '/work/../etc/shadow', '/work', '/work/', 'work/x', '/work/a b', '/work/x;id', '/work/$(id)', '/workx/y', '/work/./x', '/root/.ssh/id_ed25519', '']) {
        await assert.rejects(all.machineFile('demo', path), /Only a file under \/work/, path);
    }
    kind = 'directory'; await assert.rejects(all.machineFile('demo', '/work/out'), /not a file/);
    kind = 'regular file'; size = 50 * 1024 * 1024; await assert.rejects(all.machineFile('demo', '/work/big.iso'), /too large .*50 MB/);
    await assert.rejects(all.machineFile('nope', '/work/x'), /No such conversation/);
});

/* THE READY-MADE MACHINE: copied when there is one for the tool, the long
   way otherwise or when the copy goes wrong. */
const SHELF = 'clvshelf-20261014-120000';
test('with a ready-made machine, the build copies it, starts it, and passes the steps already done', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.shelf = { pick: (tool) => (tool.id === 'tool' ? SHELF : undefined) };
    const steps = [];
    const original = b.store.patch.bind(b.store);
    b.store.patch = (name, changes) => { if (changes.step) steps.push(changes.step); return original(name, changes); };
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.deepEqual(b.calls, [
        'states',
        `clone ${SHELF} clv-demo 1024`,
        'start clv-demo',
        'exec clv-demo -- cloud-init status --wait',
        'work make demo',
        `mount clv-demo work demo ${process.getuid()} ${process.getgid()}`,
        'exec clv-demo -- which tool',
    ]);
    assert.deepEqual(steps, ['Preparing the machine', 'Installing Tool (already on the machine)']);
    const c = all.list()[0];
    assert.equal(c.phase, 'ready');
    assert.equal(c.readyMade, true);
});

test('a copy that cannot be made or started is removed, and the machine is built the long way', async (t) => {
    for (const broken of ['clone', 'start']) {
        const b = bench(t, { [broken]: () => ({ code: 1, stdout: '', stderr: 'unknown command' }) });
        const all = b.make();
        all.shelf = { pick: () => SHELF };
        all.create({ name: 'demo', tool: 'tool' });
        await all.built;
        const launched = b.calls.indexOf('launch clv-demo 1024');
        assert.ok(launched > 0, `${broken}: launched after the failed copy`);
        if (broken === 'start') assert.ok(b.calls.slice(0, launched).includes('delete clv-demo'), 'the half-made copy is removed first');
        assert.ok(b.calls.includes('exec clv-demo -- sudo -n snap install multipass-sshfs'));
        assert.ok(b.calls.includes('exec clv-demo -- sudo install-tool'));
        assert.equal(all.list()[0].phase, 'ready');
        assert.equal(all.list()[0].readyMade, undefined);
    }
});

test('a copy whose tool is missing after all installs it the usual way', async (t) => {
    const b = bench(t, { exec: (argv) => (argv.includes('which') ? { code: 1, stdout: '', stderr: '' } : undefined) });
    const all = b.make();
    all.shelf = { pick: () => SHELF };
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.ok(b.calls.includes('exec clv-demo -- sudo install-tool'));
    assert.ok(!b.calls.some((c) => c.startsWith('launch')));
    assert.equal(all.list()[0].phase, 'ready');
});

test('without a ready-made machine, the build is exactly what it was', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.shelf = { pick: () => undefined };
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.deepEqual(b.calls.slice(0, 2), ['states', 'launch clv-demo 1024']);
    assert.ok(!b.calls.some((c) => c.startsWith('clone') || c.includes('cloud-init') || c.includes('which')));
});

test('a machine the VM manager is starting already is waited for, not started again; one that runs but does not answer yet is said, to be tried again', async (t) => {
    const b = bench(t, { exec: (argv) => (argv.slice(-3).join(' ') === 'test -d /' && b.silent ? { code: 255, stdout: '', stderr: 'ssh: connect' } : undefined) });
    const all = b.make({ pollMs: 10, startingMs: 2000, answerMs: 60 });
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    b.states.set(vmName('demo'), 'Starting');
    setTimeout(() => b.states.set(vmName('demo'), 'Running'), 80);
    b.calls.length = 0;
    const said = [];
    await all.open('demo', (x) => { if (x) said.push(x); });
    assert.deepEqual(said, ['Its machine is starting...']);
    assert.equal(b.calls.filter((c) => c.startsWith('start')).length, 0, 'not started a second time');
    assert.ok(b.calls.filter((c) => /^(info|states)\b/.test(c)).length >= 2, 'its state was asked until it ran');
    /* Started now, but its system is not up yet: refused, and the page is told it may try again. */
    b.states.set(vmName('demo'), 'Stopped');
    b.silent = true;
    const refused = await all.open('demo').catch((e) => e);
    assert.equal(refused.status, 504); assert.equal(refused.retry, true);
    assert.match(refused.message, /runs but does not answer yet/);
    b.silent = false;
    /* Still starting after the time it is given: the same. */
    b.states.set(vmName('demo'), 'Starting');
    const still = await b.make({ pollMs: 10, startingMs: 50 }).open('demo').catch((e) => e);
    assert.deepEqual([still.status, still.retry], [504, true]);
});

test('its tool takes up its last session when it starts -- never at its first start on a disk, and not when the owner chose to start fresh', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'again' });
    await all.built;
    const tool = async () => { const argv = await all.open('demo'); all.left('demo'); return argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')); };
    assert.deepEqual(await tool(), ['again'], 'its first start: no session to take up');
    assert.deepEqual(await tool(), resumeOrFresh(['again', '--continue'], ['again']));
    assert.equal(all.list()[0].resumes, true);
    assert.deepEqual(all.tools().map((x) => [x.id, x.resumes]), [['tool', false], ['again', true], ['bold', true]]);
    all.setResume('demo', false);
    assert.equal(all.get('demo').resume, false);
    assert.deepEqual(await tool(), ['again'], 'started fresh, as the owner chose');
    all.setResume('demo', true);
    assert.equal(all.get('demo').resume, undefined, 'the default is not written');
    assert.deepEqual(await tool(), resumeOrFresh(['again', '--continue'], ['again']));
    assert.throws(() => all.setResume('demo', 'yes'), /true/);
    assert.throws(() => all.setResume('nobody', true), /No such conversation/);
    /* Built again: a new disk, no session on it. */
    b.states.delete(vmName('demo'));
    await all.rebuild('demo'); await all.built;
    assert.deepEqual(await tool(), ['again']);
    /* A tool without a way to take up its session always starts the same way. */
    all.create({ name: 'plain', tool: 'tool' });
    await all.built;
    for (let i = 0; i < 2; i++) { const argv = await all.open('plain'); all.left('plain'); assert.deepEqual(argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')), ['tool', '--go']); }
    assert.throws(() => readTools(JSON.stringify([{ id: 'x', label: 'X', command: ['x'], resume: 'x --continue', memoryMb: 1024, install: [] }])), /resume must be an argument vector/);
});

test('every right in its own machine by default, at EVERY start of its tool (first, resume, fresh, after a rebuild); "Ask before acting" from its next start', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    const tool = async () => { const argv = await all.open('demo'); all.left('demo'); return argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')); };
    const FULL = ['--every-right', '--settings', '{"a": [1]}'];
    assert.deepEqual(await tool(), ['bold', ...FULL], 'its first start');
    assert.deepEqual(await tool(), resumeOrFresh(['bold', '--continue', ...FULL], ['bold', ...FULL]), 'a resume: the tool does not keep it from its last session');
    assert.equal(all.list()[0].rights, true);
    assert.equal(all.list()[0].askFirst, undefined, 'the default is not written');
    assert.deepEqual(all.tools().map((x) => [x.id, x.rights]), [['tool', false], ['again', false], ['bold', true]]);
    all.setResume('demo', false);
    assert.deepEqual(await tool(), ['bold', ...FULL], 'started fresh');
    all.setResume('demo', true);
    all.setAskFirst('demo', true);
    assert.equal(all.get('demo').askFirst, true);
    assert.deepEqual(await tool(), resumeOrFresh(['bold', '--continue', '--asks'], ['bold', '--asks']));
    all.setAskFirst('demo', false);
    assert.equal(all.get('demo').askFirst, undefined);
    assert.deepEqual(await tool(), resumeOrFresh(['bold', '--continue', ...FULL], ['bold', ...FULL]));
    assert.throws(() => all.setAskFirst('demo', 'yes'), /true/);
    assert.throws(() => all.setAskFirst('nobody', true), /No such conversation/);
    /* Clavarium's tools only (06-12): the default, not written; its own given back is kept. */
    assert.equal(all.get('demo').otherTools, undefined);
    all.setOwnTools('demo', false);
    assert.equal(all.get('demo').otherTools, true);
    all.setOwnTools('demo', true);
    assert.equal(all.get('demo').otherTools, undefined);
    assert.throws(() => all.setOwnTools('demo', 'yes'), /true/);
    /* Built again: a new disk; still every right. */
    b.states.delete(vmName('demo'));
    await all.rebuild('demo'); await all.built;
    assert.deepEqual(await tool(), ['bold', ...FULL]);
    /* A tool without that line starts as it is, whatever is chosen. */
    all.create({ name: 'plain', tool: 'again' });
    await all.built;
    all.setAskFirst('plain', true);
    const plain = await all.open('plain'); all.left('plain');
    assert.deepEqual(plain.slice(plain.indexOf('/work') + 1, plain.indexOf(';')), ['again']);
    for (const rights of [{}, { full: [] }, { full: 'x --yolo' }, { full: ['--yolo', ';'] }, { full: ['--yolo'], ask: [''] }, 'yolo']) {
        assert.throws(() => readTools(JSON.stringify([{ id: 'x', label: 'X', command: ['x'], rights, memoryMb: 1024, install: [] }])), /rights needs "full"/);
    }
});

test("a tool with a tidy: its launcher is told how long its own working log is kept (retention.mjs)", async (t) => {
    const b = bench(t);
    const tools = readTools(JSON.stringify([{ id: 'bold', label: 'Bold', command: ['bold'], launch: 'bold.sh', tidy: 'bold-tidy.sh', memoryMb: 1024, install: [] }]));
    const all = b.make({ tools });
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    const tool = async () => { const argv = await all.open('demo'); all.left('demo'); return argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')); };
    assert.deepEqual(await tool(), ['env', 'CLAVARIUM_START=fresh', 'CLAVARIUM_HISTORY_ARCHIVE_DAYS=7', 'CLAVARIUM_HISTORY_DELETE_DAYS=91', 'sh', '/tools/launch/bold.sh', 'full', 'bold']);
    all.setHistory('demo', { archive: 'never', keep: '1y' });
    assert.deepEqual((await tool()).slice(0, 4), ['env', 'CLAVARIUM_START=fresh', 'CLAVARIUM_HISTORY_ARCHIVE_DAYS=0', 'CLAVARIUM_HISTORY_DELETE_DAYS=365']);
});

test('a tool with a launcher starts through it, told the rights chosen; its launcher missing and not repaired, it does not start at all', async (t) => {
    const b = bench(t);
    const tools = readTools(JSON.stringify([{ id: 'bold', label: 'Bold', command: ['bold'], launch: 'bold.sh', rights: { full: ['--every-right'], ask: ['--asks'] }, memoryMb: 1024, install: [] }]));
    let why = '';
    const asked = [];
    const all = b.make({ tools });
    all.launcherReady = async (name, file) => { asked.push(`${name} ${file}`); return why; };
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    const tool = async () => { const argv = await all.open('demo'); all.left('demo'); return argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')); };
    assert.deepEqual(await tool(), ['env', 'CLAVARIUM_START=fresh', 'sh', '/tools/launch/bold.sh', 'full', 'bold', '--every-right']);
    all.setAskFirst('demo', true);
    assert.deepEqual(await tool(), ['env', 'CLAVARIUM_START=fresh', 'sh', '/tools/launch/bold.sh', 'ask', 'bold', '--asks']);
    assert.deepEqual(asked, ['demo bold.sh', 'demo bold.sh'], 'looked at before each start');
    /* Not there, and /tools could not be put back: refused, said, nothing half started. */
    why = '/tools could not be put in place: mount failed';
    await assert.rejects(all.open('demo'), (error) => error.status === 503 && /cannot start: \/tools could not be put in place: mount failed/.test(error.message));
});

test('the MODE of each start is all the core says to a launcher (18-12): resume or fresh, the command always plain -- how its tool resumes is the launcher\'s; a fresh start asked is for that start only', async (t) => {
    const b = bench(t);
    const tools = readTools(JSON.stringify([
        { id: 'bold', label: 'Bold', instructions: '.bold/RULES.md', command: ['bold'], launch: 'bold.sh', resume: true, rights: { full: ['--every-right'], ask: ['--asks'] }, memoryMb: 1024, install: [] },
        { id: 'again', label: 'Again', instructions: '.again/RULES.md', command: ['again'], resume: ['again', '--continue'], memoryMb: 1024, install: [] }]));
    const all = b.make({ tools });
    all.launcherReady = async () => '';
    all.create({ name: 'demo', tool: 'bold' });
    all.create({ name: 'old', tool: 'again' });
    await all.built;
    const tool = async (name) => { const argv = await all.open(name); all.left(name); return argv.slice(argv.indexOf('/work') + 1, argv.indexOf(';')); };
    const LAUNCH = ['sh', '/tools/launch/bold.sh', 'full', 'bold', '--every-right'];
    assert.deepEqual(await tool('demo'), ['env', 'CLAVARIUM_START=fresh', ...LAUNCH], 'its first start: nothing to take up');
    assert.deepEqual(await tool('demo'), ['env', 'CLAVARIUM_START=resume', ...LAUNCH], 'then its last session, the launcher\'s way: no resume words in the core');
    /* Its AI (or its owner) asks a fresh start: that one start only, the owner's choice untouched. */
    assert.equal(await all.restartTool('demo', { fresh: true }), true);
    assert.equal(all.get('demo').freshNext, true);
    assert.deepEqual(await tool('demo'), ['env', 'CLAVARIUM_START=fresh', ...LAUNCH], 'a new session');
    assert.equal(all.get('demo').freshNext, undefined, 'used once');
    assert.equal(all.get('demo').resume, undefined, 'the owner\'s choice stays');
    assert.deepEqual(await tool('demo'), ['env', 'CLAVARIUM_START=resume', ...LAUNCH], 'the next start takes up its session again');
    /* Its own tools given back: said beside the mode. */
    all.setOwnTools('demo', false);
    assert.deepEqual(await tool('demo'), ['env', 'CLAVARIUM_START=resume', 'CLAVARIUM_OTHER_TOOLS=1', ...LAUNCH]);
    /* A tool without a launcher: its own resume command, still; a fresh start asked is its plain command. */
    await tool('old');
    assert.deepEqual(await tool('old'), resumeOrFresh(['again', '--continue'], ['again']));
    await all.restartTool('old', { fresh: true });
    assert.deepEqual(await tool('old'), ['again']);
    assert.deepEqual(await tool('old'), resumeOrFresh(['again', '--continue'], ['again']));
    /* A machine that does not run: nothing asked, nothing kept for later. */
    b.states.set(vmName('old'), 'Stopped');
    assert.equal(await all.restartTool('old', { fresh: true }), false);
    assert.equal(all.get('old').freshNext, undefined);
    /* `resume: true` says only that it can: it needs a launcher that knows how. */
    assert.throws(() => readTools(JSON.stringify([{ id: 'x', label: 'X', command: ['x'], resume: true, memoryMb: 1024, install: [] }])), /resume true needs a launcher/);
    /* Every tool of this server that resumes does it through its launcher, which says how. */
    for (const t2 of loadTools().filter((x) => x.resume)) {
        assert.equal(t2.resume, true, t2.id);
        assert.match(readFileSync(new URL(`../config/launch/${t2.launch}`, import.meta.url), 'utf8'), /^resume_words='[^']+'$/m, `${t2.launch} says its resume words`);
    }
});

test('its owner\'s fresh start (18-12): refused where it cannot be done -- a tool with no session to leave, a machine that does not run; done through the server\'s restart, said', async (t) => {
    const b = bench(t);
    const tools = readTools(JSON.stringify([
        { id: 'bold', label: 'Bold', instructions: '.bold/RULES.md', command: ['bold'], launch: 'bold.sh', resume: true, memoryMb: 1024, install: [] },
        { id: 'tool', label: 'Tool', command: ['tool'], memoryMb: 1024, install: [] }]));
    const all = b.make({ tools });
    all.launcherReady = async () => '';
    all.create({ name: 'demo', tool: 'bold' });
    all.create({ name: 'plain', tool: 'tool' });
    await all.built;
    const asked = [];
    all.freshStart = async (name) => { asked.push(name); return all.restartTool(name, { fresh: true }); };
    assert.deepEqual(await all.startFresh('demo'), { done: true });
    assert.deepEqual(asked, ['demo']);
    assert.equal(all.get('demo').freshNext, true);
    await assert.rejects(all.startFresh('plain'), (e) => e.status === 409 && /always starts a new session/.test(e.message));
    b.states.set(vmName('demo'), 'Stopped');
    await assert.rejects(all.startFresh('demo'), (e) => e.status === 409 && /not running/.test(e.message));
    await assert.rejects(all.startFresh('nobody'), (e) => e.status === 404);
    /* Its weekly suggestion: on by default, not written; off kept. */
    assert.equal(all.get('demo').weeklyFresh, undefined);
    all.setWeeklyFresh('demo', false);
    assert.equal(all.get('demo').weeklyFresh, false);
    assert.equal(all.list().find((c) => c.name === 'demo').weeklyFresh, false, 'the page reads it');
    all.setWeeklyFresh('demo', true);
    assert.equal(all.get('demo').weeklyFresh, undefined);
    assert.throws(() => all.setWeeklyFresh('demo', 'yes'), /true/);
});

test('a terminal that does not come is repaired: its channel closed, its tmux kept when it answers, made again when it does not; refused when that cannot help', async (t) => {
    let session = 0; let answers = true;
    const b = bench(t, { exec: (argv) => (argv.includes('list-panes') ? { code: session, stdout: '', stderr: '' } : argv.slice(-3).join(' ') === 'test -d /' && !answers ? { code: 255, stdout: '', stderr: 'timed out' } : undefined) });
    const all = b.make();
    const dropped = [];
    all.drop = (name) => dropped.push(name);
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    b.calls.length = 0;
    assert.deepEqual(await all.repairTerminal('demo'), { session: 'kept' }, 'the tool goes on');
    assert.deepEqual(dropped, ['demo']);
    assert.equal(b.calls.some((c) => c.includes('kill-server')), false);
    session = 1;
    assert.deepEqual(await all.repairTerminal('demo'), { session: 'renewed' });
    assert.ok(b.calls.includes('exec clv-demo -- tmux -L clavarium kill-server'));
    answers = false;
    await assert.rejects(all.repairTerminal('demo'), /does not answer: its terminal cannot be repaired from here/);
    b.states.set(vmName('demo'), 'Stopped');
    await assert.rejects(all.repairTerminal('demo'), /not running \(Stopped\)/);
    await assert.rejects(all.repairTerminal('nobody'), /No such conversation/);
});

test('a tool that asks to be restarted: only its tool, its machine never stopped; a machine that does not run is left as it is', async (t) => {
    const b = bench(t);
    const all = b.make();
    const dropped = []; const readied = [];
    all.drop = (name) => dropped.push(name);
    all.ready = (name) => readied.push(name);
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    readied.length = 0; b.calls.length = 0;
    assert.equal(await all.restartTool('demo'), true);
    assert.ok(b.calls.includes('exec clv-demo -- tmux -L clavarium kill-server'), 'its tmux ended');
    assert.equal(b.calls.some((c) => /^(stop|start|kill) /.test(c)), false, 'its machine not stopped nor started');
    assert.deepEqual(dropped, ['demo']); assert.deepEqual(readied, ['demo'], 'the tool started again');
    b.states.set(vmName('demo'), 'Stopped'); b.calls.length = 0;
    assert.equal(await all.restartTool('demo'), false);
    assert.equal(b.calls.some((c) => c.includes('kill-server') || c.startsWith('start ')), false);
    await assert.rejects(all.restartTool('nobody'), /No such conversation/);
});

test('a restart, a new size or a machine built again is told, in words for its chat, with whether the tool runs again', async (t) => {
    const b = bench(t);
    const all = b.make();
    const told = [];
    all.renewed = (name, text, running) => told.push([name, text, running]);
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.deepEqual(told, [], 'a first build is no restart');
    await all.restart('demo'); await all.restarted;
    assert.deepEqual(told.at(-1), ['demo', { k: 'line-settled-ok', t: 'Restarted: the tool started again.' }, true]);
    await all.resize('demo', { memoryMb: 2048 }); await all.resized;
    assert.deepEqual(told.at(-1), ['demo', { k: 'line-settled-size', v: { size: '1024 MB of memory, 1 core, 8 GB of disk' }, t: 'Restarted with 1024 MB of memory, 1 core, 8 GB of disk: tool started again.' }, true]);
    b.states.delete(vmName('demo'));
    await all.rebuild('demo'); await all.built;
    assert.equal(told.at(-1)[1].k, 'line-rebuilt');
    assert.equal(told.at(-1)[2], true);
});

test('the server\'s reserve is asked before a machine is created, started, woken or grown; refused, nothing is touched', async (t) => {
    const b = bench(t);
    const all = b.make();
    const asked = [];
    let refuse = false;
    all.room = async (ask) => { asked.push(ask); if (refuse) throw new Refusal(409, 'Not enough room.'); };
    await all.admit({ name: 'demo', tool: 'tool' });
    assert.deepEqual(asked, [{ kind: 'create', memoryMb: 1024 }]);
    await all.admit({ name: 'Bad name', tool: 'tool' });
    await all.admit({ name: 'other', tool: 'nope' });
    assert.equal(asked.length, 1, 'what create refuses anyway is not asked');
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.admit({ name: 'demo', tool: 'tool' });
    assert.equal(asked.length, 1, 'a name already taken: create says so');
    /* Woken: asked, with its memory. Refused: not started, said. */
    b.states.set('clv-demo', 'Suspended');
    refuse = true;
    const before = b.calls.length;
    await assert.rejects(all.open('demo'), /Not enough room/);
    assert.deepEqual(asked.at(-1), { kind: 'start', name: 'demo', memoryMb: 1024 });
    assert.ok(!b.calls.slice(before).some((c) => c.startsWith('start')), 'not started');
    refuse = false;
    await all.open('demo');
    all.left('demo');
    /* Restarted while stopped: asked; while running: not (it gives back what it takes). */
    b.states.set('clv-demo', 'Stopped');
    refuse = true;
    await assert.rejects(all.restart('demo'), /Not enough room/);
    assert.equal(all.get('demo').phase, 'ready', 'given back as it was');
    b.states.set('clv-demo', 'Running');
    const n = asked.length;
    await all.restart('demo');
    await all.restarted;
    assert.equal(asked.length, n);
    /* Grown: what it grows by. */
    await assert.rejects(all.resize('demo', { memoryMb: 3072, diskGb: 20 }), /Not enough room/);
    assert.deepEqual(asked.at(-1), { kind: 'grow', name: 'demo', memoryMb: 2048, diskMb: 12 * 1024 });
    assert.equal(all.get('demo').phase, 'ready');
    assert.equal(all.get('demo').memoryMb, 1024);
});

/* WHERE A START IS, TOLD STEP BY STEP (progress): every step a page is shown,
   in the order it is shown, for a restart (its last session taken up, or a
   new one), a build, and a wake -- from what the VM manager says and what
   this server does, never from what the tool prints. */
function stepping(t) {
    let b;
    const slow = (to, during) => (argv) => { b.states.set(argv[2], during); return new Promise((r) => { setTimeout(() => { b.states.set(argv[2], to); r({ code: 0, stdout: '', stderr: '' }); }, 60); }); };
    b = bench(t, { halt: slow('Stopped', 'Stopping'), start: slow('Running', 'Starting'),
        exec: (argv) => (argv.includes('has-session') && b.noSession ? { code: 1, stdout: '', stderr: 'no session' } : argv.slice(-3).join(' ') === 'test -d /' && b.silent ? { code: 255, stdout: '', stderr: 'ssh: connect' } : undefined) });
    const all = b.make({ pollMs: 10 });
    /* Each step as the page would see it: its name, and where it is. */
    const seen = [];
    const patch = b.store.patch.bind(b.store);
    b.store.patch = (name, changes) => {
        const done = patch(name, changes);
        const p = done?.progress;
        const now = p ? `${p.kind}:${p.steps[p.at]}` : 'over';
        if (seen.at(-1) !== now) seen.push(now);
        return done;
    };
    const mountedFor = [];
    all.mounted = async (name, again) => { mountedFor.push(again ? 'again' : 'looked'); };
    return { b, all, seen, mountedFor };
}
const quiet = (seen) => seen.filter((x, i) => !(x === 'over' && i === 0));

test('a restart is told step by step: it stops, starts, answers, its folders are ready, the tool starts, then takes up its last session', async (t) => {
    const { b, all, seen, mountedFor } = stepping(t);
    all.create({ name: 'demo', tool: 'again' });
    await all.built;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    seen.length = 0; mountedFor.length = 0;
    await all.restart('demo');
    assert.deepEqual(all.get('demo').progress.steps, ['stopping', 'starting', 'answering', 'folders', 'tool', 'resume']);
    await all.restarted;
    assert.equal(all.get('demo').phase, 'ready');
    /* Ready, but the page still waits: the tool is not there yet. */
    assert.equal(all.get('demo').progress.steps[all.get('demo').progress.at], 'answering');
    await all.open('demo');
    assert.equal(all.get('demo').progress.steps[all.get('demo').progress.at], 'resume', 'its command, given: it takes up its last session');
    all.attached('demo'); all.left('demo');
    assert.deepEqual(quiet(seen), ['restart:stopping', 'restart:starting', 'restart:answering', 'restart:folders', 'restart:tool', 'restart:resume', 'over']);
    assert.deepEqual(mountedFor, ['again'], 'its folders mounted again before its tool starts');
    assert.equal(all.get('demo').progress, undefined);
    /* Started fresh, as its owner chose: the last step says so. */
    all.setResume('demo', false);
    await all.restart('demo');
    assert.deepEqual(all.get('demo').progress.steps.slice(-2), ['tool', 'fresh']);
    await all.restarted; await all.open('demo'); all.attached('demo'); all.left('demo');
    /* A tool that cannot resume: five steps, the tool's start the last. */
    all.create({ name: 'plain', tool: 'tool' });
    await all.built;
    await all.open('plain'); all.attached('plain'); all.left('plain');
    await all.restart('plain');
    assert.deepEqual(all.get('plain').progress.steps, ['stopping', 'starting', 'answering', 'folders', 'tool']);
    await all.restarted;
});

test('a build is told in five steps, with no session to take up; a wake in its own, and a machine woken from sleep keeps its tool as it was', async (t) => {
    const { b, all, seen } = stepping(t);
    all.create({ name: 'built', tool: 'tool' });
    assert.deepEqual(all.get('built').progress.steps, ['starting', 'preparing', 'installing', 'folders', 'tool']);
    await all.built;
    await all.open('built'); all.attached('built'); all.left('built');
    assert.deepEqual(quiet(seen), ['build:starting', 'build:preparing', 'build:installing', 'build:folders', 'build:tool', 'over']);
    /* A tool that can resume is not said to at its first start either: a new disk holds no session. */
    all.create({ name: 'demo', tool: 'again' });
    assert.deepEqual(all.get('demo').progress.steps.at(-1), 'tool');
    await all.built;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    /* Stopped (its tool exited): woken by an opening, its tool started again on its last session. */
    b.states.set(vmName('demo'), 'Stopped');
    seen.length = 0;
    const told = [];
    await all.open('demo', (text, progress) => told.push(progress?.steps[progress.at]));
    all.attached('demo'); all.left('demo');
    assert.deepEqual(quiet(seen), ['wake:starting', 'wake:answering', 'wake:folders', 'wake:tool', 'wake:resume', 'over']);
    assert.deepEqual(told, ['starting', 'answering', 'folders', 'tool', 'resume'], 'each step told to the screen that opens');
    /* Asleep, its tmux session still there: it wakes, and its tool is there as it was. */
    b.states.set(vmName('demo'), 'Suspended');
    seen.length = 0;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.deepEqual(quiet(seen), ['wake:waking', 'wake:answering', 'wake:folders', 'wake:back', 'over']);
    /* Asleep, but its tool had gone: started again, as after a stop. */
    b.noSession = true;
    b.states.set(vmName('demo'), 'Suspended');
    seen.length = 0;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.deepEqual(quiet(seen), ['wake:waking', 'wake:answering', 'wake:folders', 'wake:tool', 'wake:resume', 'over']);
});

test('"No earlier session" is said only when it is known: a disk this server built and whose tool it never started', async (t) => {
    const { all } = stepping(t);
    all.create({ name: 'demo', tool: 'again' });
    await all.built;
    /* Its terminal never opened (nobody came, and the server did not keep it): no session can be on that disk. */
    await all.restart('demo');
    assert.deepEqual(all.get('demo').progress.steps.at(-1), 'first');
    await all.restarted; await all.open('demo'); all.attached('demo'); all.left('demo');
    await all.restart('demo');
    assert.deepEqual(all.get('demo').progress.steps.at(-1), 'resume');
    await all.restarted; await all.open('demo'); all.attached('demo'); all.left('demo');
    /* A record from before this was kept: what the tool finds is not known, only that it starts a new one. */
    const { all: older, b: ob } = stepping(t);
    ob.store.put({ name: 'old', tool: 'again', memoryMb: 1024, work: 'kept', phase: 'ready', fixed: 1 });
    ob.states.set(vmName('old'), 'Running');
    await older.restart('old');
    assert.deepEqual(older.get('old').progress.steps.at(-1), 'fresh');
    await older.restarted;
});

test('a start that fails ends its steps; a server restarted meanwhile forgets them; nothing told names the VM manager or an address', async (t) => {
    const { b, all } = stepping(t);
    all.create({ name: 'demo', tool: 'again' });
    await all.built;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    /* Every step of a restart and of a wake, as given to the page. */
    const told = [];
    await all.restart('demo');
    told.push(JSON.stringify(all.list()[0]));
    await all.restarted;
    await all.open('demo', (text, progress) => told.push(JSON.stringify({ text, progress })));
    all.left('demo');
    told.push(JSON.stringify(all.list()[0]));
    for (const said of told) {
        assert.doesNotMatch(said, /multipass/i);
        assert.doesNotMatch(said, /\b\d{1,3}(\.\d{1,3}){3}\b/);
    }
    /* Its tool's screen never drawn: the server restarted meanwhile; the page must not wait for it. */
    assert.ok(all.get('demo').progress);
    b.make();
    assert.equal(b.store.get('demo').progress, undefined);
    /* A machine that does not answer after its start: the steps end, the page opens the terminal and says why. */
    b.states.set(vmName('demo'), 'Stopped');
    b.silent = true;
    const slowly = b.make({ pollMs: 10, answerMs: 40 });
    await assert.rejects(slowly.open('demo'), /does not answer yet/);
    assert.equal(b.store.get('demo').progress, undefined);
});

test('a free name: the identifier drawn from it at creation and fixed; the name changed at any time; hidden from the list and shown again', async (t) => {
    const b = bench(t);
    const all = b.make();
    const made = all.create({ title: 'Location voiture', tool: 'bold' });
    await all.built;
    assert.deepEqual([made.name, made.title], ['location-voiture', 'Location voiture']);
    const twin = all.create({ title: 'Location voiture', tool: 'bold' });
    await all.built;
    assert.equal(twin.name, 'location-voiture-2', 'taken: a number');
    assert.throws(() => all.create({ title: `evil${String.fromCodePoint(0x202e)}txt`, tool: 'bold' }), /invisible or direction/);
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    assert.equal(all.get('demo').title, undefined, 'made from an identifier: read by it, nothing written');
    all.setTitle('demo', 'Demo 🚗');
    assert.equal(all.get('demo').title, 'Demo 🚗');
    all.setTitle('demo', 'demo');
    assert.equal(all.get('demo').title, undefined, 'its identifier again: nothing kept');
    assert.throws(() => all.setTitle('demo', ' x'), /space/);
    assert.throws(() => all.setTitle('nobody', 'x'), /No such/);
    all.setHidden('demo', true);
    assert.equal(all.list().find((c) => c.name === 'demo').hidden, true);
    all.setHidden('demo', false);
    assert.equal(all.get('demo').hidden, undefined);
    assert.throws(() => all.setHidden('demo', 'yes'), /true/);
});

test('the binder beside its chat: automatic by default, one chosen by id, or none; kept on the conversation for every device (#48)', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    assert.equal(all.list()[0].tasksBinder, undefined, 'nothing chosen: the automatic choice');
    all.setTasksBinder('demo', 'lots-2');
    assert.equal(all.list()[0].tasksBinder, 'lots-2', 'a binder, by its id, seen in the list every page reads');
    all.setTasksBinder('demo', '-');
    assert.equal(all.get('demo').tasksBinder, '-', 'none');
    all.setTasksBinder('demo', '');
    assert.equal(all.get('demo').tasksBinder, undefined, 'back to automatic');
    assert.throws(() => all.setTasksBinder('demo', 'Lots 2'), /binder's id/);
    assert.throws(() => all.setTasksBinder('demo', 7), /binder's id/);
    assert.throws(() => all.setTasksBinder('nobody', ''), /No such conversation/);
});

test('its name in the chat, and whether what is dictated into its terminal is marked: the neutral word and the mark by default, never a mark for a tool that is no AI', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'demo', tool: 'bold' });
    await all.built;
    assert.equal(all.list()[0].chatName, undefined, 'no name: the dictionary gives a neutral one');
    all.setChatName('demo', '  Arthur <b>  ');
    assert.equal(all.get('demo').chatName, 'Arthur b', 'one plain line');
    all.setChatName('demo', '');
    assert.equal(all.get('demo').chatName, undefined);
    assert.throws(() => all.setChatName('demo', 'x'.repeat(41)), /40 characters/);
    assert.throws(() => all.setChatName('demo', 3), /Give a name/);
    const ai = all.list()[0].ai;
    assert.equal(all.list()[0].voiceMark, ai, 'marked by default where its tool is an AI');
    all.setVoiceMark('demo', false);
    assert.equal(all.get('demo').voiceMark, false); assert.equal(all.list()[0].voiceMark, false);
    all.setVoiceMark('demo', true);
    assert.equal(all.get('demo').voiceMark, undefined, 'the default is not written');
    assert.throws(() => all.setVoiceMark('demo', 'yes'), /true/);
});

test('a resume that finds no session of its own ("No conversation found") starts the tool fresh, in the same terminal; a tool that ran and was quit stays quit', async () => {
    const { spawnSync } = await import('node:child_process');
    const run = (argv) => spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' });
    /* The resume says so and stops at once: a new session, with the same rights (quotes and all). */
    const none = run(resumeOrFresh(['sh', '-c', 'echo No conversation found; exit 1'], ['printf', '%s|', 'fresh', '{"a": [1]}', "it's"]));
    assert.equal(none.status, 0);
    assert.match(none.stdout, /No conversation found\n\nNo session to take up here: a new one starts\.\nfresh\|\{"a": \[1\]\}\|it's\|/);
    /* It resumed and was quit normally: nothing more. */
    const quit = run(resumeOrFresh(['sh', '-c', 'echo resumed; exit 0'], ['echo', 'fresh']));
    assert.equal(quit.stdout, 'resumed\n'); assert.equal(quit.status, 0);
    /* No bare ";" for tmux to take as its own. */
    assert.ok(!resumeOrFresh(['a'], ['b']).includes(';'));
});

test('deleted for good: its machine and its work erased, nothing put aside (01-11)', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'gone', tool: 'tool' });
    await all.built;
    b.calls.length = 0;
    await all.erase('gone');
    assert.ok(b.calls.includes('delete clv-gone'), b.calls.join(' | '));
    assert.equal(b.calls.at(-1), 'work erase gone');
    assert.ok(!b.calls.some((c) => c.startsWith('work aside')));
    assert.equal(all.list().length, 0);
    await assert.rejects(all.erase('gone'), { status: 404 });
});

test('reset: a working machine too is deleted with its work, and built anew; refused without reset (01-11)', async (t) => {
    const b = bench(t);
    const all = b.make();
    all.create({ name: 'fresh', tool: 'tool' });
    await all.built;
    await assert.rejects(all.rebuild('fresh'), { status: 409 });
    b.calls.length = 0;
    await all.rebuild('fresh', { reset: true });
    await all.built;
    const erased = b.calls.indexOf('work erase fresh');
    assert.ok(b.calls.indexOf('delete clv-fresh') >= 0 && erased > b.calls.indexOf('delete clv-fresh'), b.calls.join(' | '));
    assert.ok(b.calls.indexOf('work make fresh') > erased, 'its work made anew, empty');
    assert.equal(all.list()[0].phase, 'ready');
});

test('a machine put to sleep and woken by an opening: who woke it is said once; an opening of one awake says nothing (16-11)', async (t) => {
    const { all } = stepping(t);
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    const woken = []; all.woken = (name, by, was) => woken.push(`${name} ${by} ${was}`);
    await all.sleep('demo');
    assert.equal(all.get('demo').asleep, true);
    await all.open('demo', () => {}, 'a page'); all.attached('demo'); all.left('demo');
    assert.deepEqual(woken, ['demo a page asleep']);
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.equal(woken.length, 1);
});

/* ONE NAMESPACE FOR CONVERSATIONS AND SHARED MACHINES (audit, step 2b, 10-12): a conversation never takes a shared
   machine's name (its machine would be that one's), and a build never goes over a machine it did not make. */
test('a conversation never takes a shared machine\'s name; a shared machine never a conversation\'s', async (t) => {
    const b = bench(t);
    b.store.put({ name: 'work', tool: 'tool', phase: 'ready', sharedMachine: 'pool', memoryMb: 1024, createdAt: '2026-11-01T00:00:00.000Z' });
    b.store.put({ name: 'leaving', tool: 'tool', phase: 'ready', movingOutOf: { sharedMachine: 'yard', machineMb: 4096, memoryMb: 1024 }, memoryMb: 1024, createdAt: '2026-11-01T00:00:00.000Z' });
    const all = b.make();
    for (const name of ['pool', 'yard']) assert.throws(() => all.create({ name, tool: 'tool' }), /shared machine/, name);
    const made = all.create({ title: 'Pool', tool: 'tool' });
    assert.notEqual(made.name, 'pool', 'drawn from a title: the next free name');
    assert.throws(() => all.create({ name: 'other', tool: 'tool', machine: 'work' }), /name of its own/);
    assert.deepEqual(all.machineNames().sort(), ['pool', 'yard']);
    await all.built;
});

test('a build never goes over a machine of that name it did not make: it fails, and removes nothing', async (t) => {
    const b = bench(t);
    b.states.set(vmName('demo'), 'Running');
    const all = b.make();
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    assert.equal(all.list()[0].phase, 'failed');
    assert.match(all.list()[0].error, /there already/);
    assert.ok(!b.calls.some((c) => c.startsWith('delete') || c.startsWith('launch') || c.startsWith('clone')), b.calls.join('\n'));
    assert.equal(b.states.get(vmName('demo')), 'Running');
});

test('a member\'s new conversation never takes a shared machine\'s name (one namespace)', async () => {
    const { memberCreate } = await import('../server/membercreate.mjs');
    const conversations = { machineNames: () => ['pool'], list: () => [], tools: () => [{ id: 'shell', label: 'Shell', memoryMb: 512 }], admit: async () => {}, create: (c) => ({ ...c }) };
    const person = { email: 'kid@example.com', still: () => true, quota: () => ({ mb: 4096, diskGb: 40, cpus: 4 }), used: () => ({ mb: 0, diskGb: 0, cpus: 0 }), own: () => {} };
    assert.notEqual((await memberCreate({ conversations, person, body: { title: 'pool', tool: 'shell' } })).name, 'pool');
});

/* AUDIT 4 OF STEP 2b (11-12): "movingOutOf" is what moveToOwn writes -- an object naming the machine. */
test('a machine whose only conversation is moving out keeps its name; a conversation of that name never touches it (archive, delete, rebuild, act)', async (t) => {
    const b = bench(t);
    b.store.put({ name: 'leaving', tool: 'tool', phase: 'building', memoryMb: 1024, createdAt: '2026-11-01T00:00:00.000Z', movingOutOf: { sharedMachine: 'pool', machineMb: 4096, machineUser: { uid: 2001, gid: 2001 }, memoryMb: 1024 } });
    const all = b.make();
    assert.deepEqual(all.machineNames(), ['pool']);
    assert.throws(() => all.create({ name: 'pool', tool: 'tool' }), /shared machine/);
    /* A record of that name from before the namespace held: never acts on the shared machine. */
    b.store.put({ name: 'pool', tool: 'tool', phase: 'ready', memoryMb: 1024, createdAt: '2026-10-01T00:00:00.000Z' });
    b.states.set(vmName('pool'), 'Running');
    await assert.rejects(all.machineAction('pool', 'stop'), /shared machine/);
    await assert.rejects(all.rebuild('pool', { reset: true }), /shared machine/);
    await all.archive('pool').catch(() => {});
    assert.ok(!b.calls.some((c) => c.startsWith(`delete ${vmName('pool')}`)), b.calls.join('\n'));
    assert.equal(b.states.get(vmName('pool')), 'Running', 'the shared machine left alone');
});

/* #685 (test-c next.180): after the VM manager was restarted, it had booted orig6-copie again itself; the opening
   found it running and took it as it was -- no folder looked at, nothing prepared as after a start -- so its /work
   was not mounted when its AI ran parley tell for a voice box ("No .parley folder"). A machine started by somebody
   else, or that ran through a cut of the VM manager, is opened as one just started. */
test('a machine the VM manager started itself is opened as one just started: it answers, its folders are looked at, it is prepared as woken (#685)', async (t) => {
    const { b, all, mountedFor } = stepping(t);
    const woken = [];
    all.prepare = async (name, woke) => { woken.push(woke); };
    all.create({ name: 'demo', tool: 'tool' });
    await all.built;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    mountedFor.length = 0; woken.length = 0;
    /* Running as this server left it: taken as it is. */
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.deepEqual([mountedFor, woken], [[], [false]]);
    /* Started by the VM manager behind this server's back (its daemon restarted): waited for, then as after a start. */
    b.states.set(vmName('demo'), 'Starting');
    setTimeout(() => b.states.set(vmName('demo'), 'Running'), 50);
    b.calls.length = 0;
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.deepEqual([mountedFor, woken], [['looked'], [false, true]]);
    assert.ok(b.calls.some((c) => c.endsWith('test -d /')), 'asked whether it answers');
    /* Already running again when opened, after the VM manager came back from a cut: the same, once. */
    mountedFor.length = 0; woken.length = 0;
    all.managerBack();
    await all.open('demo'); all.attached('demo'); all.left('demo');
    await all.open('demo'); all.attached('demo'); all.left('demo');
    assert.deepEqual([mountedFor, woken], [['looked'], [true, false]]);
});
