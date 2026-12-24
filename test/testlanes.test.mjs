/* PARALLEL LANES for the e2e of a selection (card #736): the scheduler with a made-up memory and made-up tests. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lanesFor, runLanes, exitCodeOf, START_MB, STOP_MB, memAvailableMb } from '../tools/test-lanes.mjs';

const GB = 1024;
const fakeClock = () => { let now = 0; return { now: () => now, sleep: async (ms) => { now += ms; await new Promise((r) => setImmediate(r)); } }; };
/* A test that lasts `ms` of fake time and records how many run at once. */
function world({ mem = () => 8 * GB } = {}) {
    const clock = fakeClock();
    const w = { running: 0, peak: 0, started: [], clock, mem, soloAt: [] };
    w.run = async (t) => {
        w.running++; w.peak = Math.max(w.peak, w.running); w.started.push(t);
        if (w.running === 1) w.soloAt.push(t);
        await clock.sleep(10_000);
        w.running--;
        return { test: t, status: t.includes('red') ? 1 : 0, sources: [], seconds: 10 };
    };
    return w;
}
const opts = (w, more = {}) => ({ run: w.run, mem: w.mem, sleep: w.clock.sleep, now: w.clock.now, settleMs: 0, pollMs: 1000, ...more });

test('how many lanes: the memory available over 1,6 GB, at most 3, at least 1', () => {
    assert.equal(lanesFor(900), 1);
    assert.equal(lanesFor(1.6 * GB - 1), 1);
    assert.equal(lanesFor(3.3 * GB), 2);
    assert.equal(lanesFor(4.9 * GB), 3);
    assert.equal(lanesFor(40 * GB), 3);
    assert.equal(lanesFor(0), 1);
    assert.equal(START_MB, 1.3 * GB);
    assert.equal(STOP_MB, 0.8 * GB);
});

test('three lanes: at most three at once, all of them run, the results come back in the order given', async () => {
    const w = world();
    const tests = ['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/c.e2e.mjs', 'e2e/d.e2e.mjs', 'e2e/e.e2e.mjs', 'e2e/f.e2e.mjs', 'e2e/red.e2e.mjs'];
    const out = await runLanes(tests, opts(w, { lanes: 3 }));
    assert.equal(w.peak, 3);
    assert.deepEqual(out.results.map((r) => r.test), tests);
    assert.equal(out.aborted, null);
    assert.deepEqual(out.results.map((r) => r.status), [0, 0, 0, 0, 0, 0, 1]);
    assert.equal(exitCodeOf(out), 1, 'one failure: not zero, as in a serial run');
});

test('one lane is a serial run', async () => {
    const w = world();
    const out = await runLanes(['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs'], opts(w, { lanes: 1 }));
    assert.equal(w.peak, 1);
    assert.equal(exitCodeOf(out), 0);
});

test('before each start the memory is looked at again: below 1,3 GB the next test waits and does not start', async () => {
    let free = 8 * GB;
    const w = world({ mem: () => free });
    const run = w.run;
    w.run = async (t) => { if (t !== 'e2e/a.e2e.mjs') return run(t); free = 1.0 * GB; const r = await run(t); free = 8 * GB; return r; };
    /* a starts, memory drops under 1,3 GB: b waits (it is above 0,8 GB: no stop); a ends, memory comes back: b starts. */
    const out = await runLanes(['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs'], opts(w, { lanes: 2, waitLimitMs: 600_000 }));
    assert.equal(w.peak, 1, 'b did not start beside a');
    assert.deepEqual(out.results.map((r) => r.test), ['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs']);
    assert.equal(out.aborted, null);
});

test('below 0,8 GB nothing new starts, what runs is left to end, the rest is said not run, and the code is not zero', async () => {
    let free = 8 * GB;
    const w = world({ mem: () => free });
    const run = w.run;
    w.run = async (t) => { if (t === 'e2e/b.e2e.mjs') free = 0.5 * GB; return run(t); };
    const out = await runLanes(['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/c.e2e.mjs', 'e2e/d.e2e.mjs'], opts(w, { lanes: 2 }));
    assert.match(out.aborted, /memory/);
    assert.deepEqual(w.started, ['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs'], 'c and d never started');
    assert.deepEqual(out.results.map((r) => r.test), ['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs'], 'a and b were left to finish');
    assert.deepEqual(out.notRun, ['e2e/c.e2e.mjs', 'e2e/d.e2e.mjs']);
    assert.equal(exitCodeOf(out), 1);
});

test('the memory never comes back and nothing runs: it stops after the wait limit, no endless wait', async () => {
    const w = world({ mem: () => 1.0 * GB });
    const out = await runLanes(['e2e/a.e2e.mjs'], opts(w, { lanes: 1, waitLimitMs: 30_000 }));
    assert.match(out.aborted, /1\.0 GB|waited/);
    assert.deepEqual(out.notRun, ['e2e/a.e2e.mjs']);
    assert.equal(w.started.length, 0);
});

test('a test listed serial-only runs alone, after the others, with the reason', async () => {
    const w = world();
    const out = await runLanes(['e2e/a.e2e.mjs', 'e2e/solo.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/c.e2e.mjs'], opts(w, { lanes: 3, serial: { 'e2e/solo.e2e.mjs': 'measures time' } }));
    assert.equal(w.started.at(-1), 'e2e/solo.e2e.mjs');
    assert.ok(w.soloAt.includes('e2e/solo.e2e.mjs'), 'nothing beside it');
    assert.deepEqual(out.results.map((r) => r.test), ['e2e/a.e2e.mjs', 'e2e/solo.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/c.e2e.mjs']);
});

test('the lowest memory seen while running is reported', async () => {
    let free = 6 * GB;
    const w = world({ mem: () => free });
    const run = w.run;
    w.run = async (t) => { free -= 1 * GB; const r = await run(t); free += 1 * GB; return r; };
    const out = await runLanes(['e2e/a.e2e.mjs', 'e2e/b.e2e.mjs', 'e2e/c.e2e.mjs'], opts(w, { lanes: 3 }));
    assert.ok(out.lowestMb <= 6 * GB && out.lowestMb >= 3 * GB, String(out.lowestMb));
});

test('reading /proc/meminfo: MemAvailable in MB', () => {
    assert.equal(memAvailableMb(() => 'MemTotal:  8000000 kB\nMemAvailable:    2097152 kB\nBuffers: 1 kB\n'), 2048);
});
