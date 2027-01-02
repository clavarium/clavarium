/* RED TEST (29-12, "connexion perdue" on the owner's production): ONE probe that fails (the machine slow for a
   moment: swap, an OOM next door, a long check in it) must not turn its chip into "Not answering" / "Its machine
   does not answer. Restarting it usually helps." Today one failed probe does, and the machine is not asked again
   for a minute (QUIET_MS), so the word stays at least that long. Wanted: the look before is kept and said "slow"
   (info), the machine asked again soon; only two failures in a row say "does not answer". */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Health } from '../server/health.mjs';

const GOOD = 'memory 2097152 1048576\ndisk / 300 8000\n';

test('one missed probe between two good ones is not "does not answer"', async () => {
    const script = [{ code: 0, stdout: GOOD, stderr: '' }, { code: 255, stdout: '', stderr: 'timed out' }, { code: 0, stdout: GOOD, stderr: '' }];
    const vms = { state: async () => 'Running', exec: async () => script.shift() ?? { code: 0, stdout: GOOD, stderr: '' } };
    const conversations = { get: () => ({ phase: 'ready', work: 'disk' }) };
    const h = new Health({ vms, conversations, probeMs: 10 });
    assert.equal((await h.check('demo')).answering, true, 'first look: well');
    const missed = await h.check('demo', { asked: true });
    assert.notEqual(missed.answering, false, 'ONE missed probe: not said "does not answer"');
    assert.ok(!missed.problems.some((p) => p.key === 'silent'), 'no "silent" problem on a single miss');
    assert.notEqual(missed.level, 'bad');
});

test('two missed probes in a row are said', async () => {
    const vms = { state: async () => 'Running', exec: async () => ({ code: 255, stdout: '', stderr: 'timed out' }) };
    const conversations = { get: () => ({ phase: 'ready', work: 'disk' }) };
    const h = new Health({ vms, conversations, probeMs: 10 });
    await h.check('demo', { asked: true });
    const second = await h.check('demo', { asked: true });
    assert.equal(second.answering, false);
    assert.equal(second.level, 'bad');
});

test('one missed probe is said "slow", the machine is asked again soon, and a good answer clears it', async () => {
    const script = [{ code: 0, stdout: GOOD, stderr: '' }, { code: 255, stdout: '', stderr: 'timed out' }];
    let asked = 0;
    const vms = { state: async () => 'Running', exec: async () => { asked++; return script.shift() ?? { code: 0, stdout: GOOD, stderr: '' }; } };
    const conversations = { get: () => ({ phase: 'ready', work: 'disk' }) };
    const h = new Health({ vms, conversations, probeMs: 10, slowMs: 40 });
    await h.check('demo');
    const slow = await h.check('demo', { asked: true });
    assert.equal(slow.slow, true, 'said slow');
    assert.ok(slow.problems.some((p) => p.key === 'slow' && p.level === 'info'), 'an info problem, not a warning');
    assert.equal(slow.memory.totalMb, 2048, 'the last good look is kept');
    assert.equal(asked, 2);
    /* A look by the clock inside the short wait asks nothing. */
    await h.check('demo');
    assert.equal(asked, 2, 'not asked again before the short wait is over');
    /* Asked again by itself soon (the clock's own tick is minutes away). */
    for (let i = 0; i < 100 && asked < 3; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(asked, 3, 'asked again after the short wait, by itself');
    for (let i = 0; i < 100 && h.of('demo').slow; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(!h.of('demo').slow, 'a good answer clears "slow"');
    assert.ok(!h.of('demo').problems.some((p) => p.key === 'slow'));
    assert.equal(h.of('demo').answering, true);
});

test('a second miss after "slow" is said, then the machine is left alone as before', async () => {
    let asked = 0;
    const vms = { state: async () => 'Running', exec: async () => { asked++; return asked === 1 ? { code: 0, stdout: GOOD, stderr: '' } : { code: 255, stdout: '', stderr: 'timed out' }; } };
    const conversations = { get: () => ({ phase: 'ready', work: 'disk' }) };
    const h = new Health({ vms, conversations, probeMs: 10, slowMs: 20 });
    await h.check('demo');
    assert.equal((await h.check('demo', { asked: true })).slow, true);
    for (let i = 0; i < 100 && h.of('demo').answering !== false; i++) await new Promise((r) => setTimeout(r, 10));
    const said = h.of('demo');
    assert.equal(said.answering, false);
    assert.ok(said.problems.some((p) => p.key === 'silent'));
    assert.ok(!said.slow && !said.problems.some((p) => p.key === 'slow'), 'no longer "slow": it does not answer');
    const n = asked;
    await h.check('demo');
    assert.equal(asked, n, 'left alone for QUIET_MS after two misses');
});
