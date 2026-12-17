/* A machine's state, as the VM manager says it: every machine in one question, shared;
   gone only when it lists every machine and not this one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vms, VmUnknown, STATES_FRESH_MS, WAIT_FRESH_MS, peekOutput } from '../server/vm.mjs';
import { judge } from '../server/health.mjs';

const list = (states) => ({ code: 0, stdout: JSON.stringify({ list: Object.entries(states).map(([name, state]) => ({ name, state })) }), stderr: '' });

test('its state; undefined only when the VM manager lists the others and not it', async () => {
    const vms = new Vms(async () => list({ 'clv-demo': 'Running', 'clv-other': 'Suspended' }), ['vmm']);
    assert.equal(await vms.state('demo'), 'Running');
    assert.equal(await vms.state('other'), 'Suspended');
    assert.equal(await vms.state('gone'), undefined);
});

test('one question for every caller: asked together, asked once; asked again after a change', async () => {
    const asked = []; let clock = 0;
    const vms = new Vms(async (argv) => { asked.push(argv.slice(0, 2).join(' ')); await new Promise((r) => setTimeout(r, 20)); return list({ 'clv-a': 'Running', 'clv-b': 'Running' }); }, ['vmm'], { now: () => clock });
    assert.deepEqual(await Promise.all(['a', 'b', 'a', 'b'].map((n) => vms.state(n))), ['Running', 'Running', 'Running', 'Running']);
    assert.deepEqual(asked, ['vm states'], 'four callers, one question');
    await vms.state('a');
    assert.equal(asked.length, 1, 'still fresh');
    clock += 5000; await vms.state('a');
    assert.equal(asked.length, 1, 'a few seconds old: still the shared answer');
    await vms.state('a', { within: WAIT_FRESH_MS });
    assert.equal(asked.length, 2, 'a wait that looks again every few seconds asks again');
    clock += STATES_FRESH_MS; await vms.state('a');
    assert.equal(asked.length, 3, 'asked again once old');
    await vms.run(['vm', 'start', 'clv-a']); await vms.state('a');
    assert.deepEqual(asked.slice(-2), ['vm start', 'vm states'], 'a change makes it asked again');
});

test('a VM manager that does not answer says nothing of the machine: never "no longer exists"', async () => {
    for (const r of [{ code: 1, stdout: '', stderr: 'cannot connect to the multipass socket' }, { code: 124, stdout: '', stderr: '' }, { code: 0, stdout: 'not json', stderr: '' }]) {
        await assert.rejects(new Vms(async () => r, ['vmm']).state('demo'), (e) => e instanceof VmUnknown && e.status === 503 && e.retry === true);
    }
    const said = judge({ state: 'Unknown' });
    assert.equal(said.problems[0].level, 'info');
    assert.doesNotMatch(said.problems[0].text, /no longer exists/);
});

test('asked fresh when an owner acts: never a machine deleted a moment ago taken for one that runs', async () => {
    let states = { 'clv-a': 'Running' }; let asked = 0;
    const vms = new Vms(async () => { asked += 1; return list(states); }, ['vmm'], { now: () => 0 });
    assert.equal(await vms.state('a'), 'Running');
    states = {};
    assert.equal(await vms.state('a'), 'Running', 'the shared answer, a few seconds old');
    assert.equal(await vms.state('a', { fresh: true }), undefined);
    assert.equal(asked, 2);
});

/* 17-11: the shared answer serves 15 s now; one asked while a machine changed must not outlive the change. */
test('an answer asked while a machine started is neither kept nor joined after the start', async () => {
    let states = { 'clv-a': 'Starting' }; const asked = [];
    let release; const held = new Promise((r) => { release = r; });
    const vms = new Vms(async (argv) => {
        asked.push(argv[1]);
        if (argv[1] === 'states') { const now = list(states); if (asked.filter((x) => x === 'states').length === 1) await held; return now; }
        states = { 'clv-a': 'Running' };
        return { code: 0, stdout: '', stderr: '' };
    }, ['vmm'], { now: () => 0 });
    assert.equal(STATES_FRESH_MS, 15_000);
    const early = vms.state('a');
    await new Promise((r) => setImmediate(r));
    await vms.run(['vm', 'start', 'clv-a']);
    assert.equal(await vms.state('a'), 'Running', 'not joined to the question asked before the start');
    release();
    assert.equal(await early, 'Starting', 'the early caller gets its own answer');
    assert.equal(await vms.state('a'), 'Running', 'and that old answer was not kept');
});

test('17-12: an answer of 0 that is not JSON: what it said is logged, one line, bounded, secrets masked', async () => {
    const lines = [];
    const long = Array.from({ length: 40 }, (_, i) => 'aZ7q'[i % 4]).join('');
    const out = `list failed:\n\u001b[31mtoken=${'pa' + 'ss42'} ${long}\tend "quoted" back\\slash\u0000${'x '.repeat(200)}`;
    const vms = new Vms(async () => ({ code: 0, stdout: out, stderr: 'warn: socket\r\n' }), ['vmm'], { log: (l) => lines.push(l) });
    await assert.rejects(vms.states(), (e) => e instanceof VmUnknown && /could not be read/.test(e.message));
    assert.equal(lines.length, 1);
    const [line] = lines;
    assert.doesNotMatch(line, /[\u0000-\u001f\u007f]/, 'no control character: one line');
    assert.ok(!line.includes('pass42') && !line.includes(long), 'no secret');
    assert.match(line, /^vm states: the VM manager answered 0 but not JSON \(\d+ bytes out, 14 bytes err\): out "list failed:\\n\\x1b\[31mtoken=\[masked\] \[masked\]\\tend \\"quoted\\" back\\\\slash\\x00(x )+x?" err "warn: socket\\r\\n"$/);
    assert.ok(line.length < 600, 'bounded');
    /* A good answer logs nothing. */
    const quiet = []; const ok = new Vms(async () => list({ 'clv-demo': 'Running' }), ['vmm'], { log: (l) => quiet.push(l) });
    assert.equal(await ok.state('demo'), 'Running');
    assert.deepEqual(quiet, []);
});

test('17-12: peekOutput: the first 200 bytes, never a split character', () => {
    assert.equal(Buffer.byteLength(peekOutput('é'.repeat(300))), 200);
    assert.equal(peekOutput('a '.repeat(99) + 'xé'), `${'a '.repeat(99)}x`, 'a character cut in two is left out');
    assert.equal(peekOutput(undefined), '');
    assert.equal(peekOutput('\u2028'), '\\u2028');
});
