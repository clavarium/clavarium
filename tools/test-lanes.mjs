/* PARALLEL LANES for the e2e of a selection (card #736). The unit tests run one after the other; the e2e run in up to
 * 3 lanes, a test per lane, each one in its own process with its own folder and its own port (bench: mkdtemp, listen(0)).
 * The memory is the rule, read from /proc/meminfo (MemAvailable, which already counts the other jobs of the machine):
 *   lanes = min(3, whole part of MemAvailable / 1,6 GB) measured at the start, at least 1;
 *   before EACH start MemAvailable must be at least 1,3 GB, else the test waits (nothing starts);
 *   below 0,8 GB nothing new starts: what runs is left to end (never killed), the rest is reported not run, the code is not zero;
 *   a wait with nothing running lasts 10 minutes at most.
 * A test of the manifest's `serial` list (with its reason) runs alone, after the lanes.
 * The results are those of a serial run: the same per-test status, the output of each test in one block when it ends,
 * a code not zero as soon as one failed. Beside tools/heavy-run.sh: see TESTS.md. */
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { kindOf, observed, runTests, readBaseline, collectBaseline, ROOT } from './test-coverage.mjs';

const MB = 1024;
export const START_MB = 1.3 * MB;
export const STOP_MB = 0.8 * MB;
export const LANE_MB = 1.6 * MB;
export const MAX_LANES = 3;

export function memAvailableMb(read = () => readFileSync('/proc/meminfo', 'utf8')) {
    const m = /^MemAvailable:\s+(\d+) kB/m.exec(read());
    return m ? Math.floor(Number(m[1]) / 1024) : 0;
}

export const lanesFor = (availableMb) => Math.max(1, Math.min(MAX_LANES, Math.floor(availableMb / LANE_MB)));

export const exitCodeOf = (out) => (out.aborted || out.notRun.length || out.results.some((r) => r.status !== 0) ? 1 : 0);

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The scheduler. run(test) -> result { test, status, ... }. Returns { results (in the order given), notRun, aborted, lowestMb }. */
export async function runLanes(tests, {
    lanes = 1, run, mem = memAvailableMb, sleep = realSleep, now = Date.now, serial = {},
    settleMs = 3000, pollMs = 2000, waitLimitMs = 600_000, sampleMs = 0, onDone,
} = {}) {
    const done = new Map();
    let aborted = null;
    let running = 0;
    let lowest = Infinity;
    let lastStart = -Infinity;
    const seen = () => { const m = mem(); if (m < lowest) lowest = m; return m; };
    const sampler = sampleMs ? setInterval(seen, sampleMs) : null;
    /* One at a time: two lanes never look at the memory together and both start. */
    let chain = Promise.resolve();
    const admit = () => (chain = chain.then(async () => {
        const waitFrom = now();
        for (;;) {
            if (aborted) return false;
            const m = seen();
            if (m < STOP_MB) { aborted = `memory fell to ${m} MB (below ${STOP_MB | 0} MB): nothing new started, what runs was left to end`; return false; }
            if (m >= START_MB && now() - lastStart >= settleMs) { lastStart = now(); return true; }
            if (running === 0 && now() - waitFrom >= waitLimitMs) { aborted = `waited ${Math.round(waitLimitMs / 1000)} s with nothing running: ${(m / MB).toFixed(1)} GB available (needs ${(START_MB / MB).toFixed(1)} GB)`; return false; }
            await sleep(pollMs);
        }
    }));
    const phase = async (list, count) => {
        let next = 0;
        const lane = async () => {
            while (next < list.length) {
                if (!(await admit())) return;
                if (next >= list.length) return;
                const t = list[next++];
                running++;
                let r;
                try { r = await run(t); } catch (e) { r = { test: t, status: 1, sources: [], seconds: 0, error: String(e) }; }
                running--;
                seen();
                done.set(t, r);
                onDone?.(r);
            }
        };
        await Promise.all(Array.from({ length: Math.min(count, list.length) || 0 }, lane));
    };
    try {
        await phase(tests.filter((t) => !serial[t]), lanes);
        if (!aborted) await phase(tests.filter((t) => serial[t]), 1);
    } finally { if (sampler) clearInterval(sampler); }
    return {
        results: tests.filter((t) => done.has(t)).map((t) => done.get(t)),
        notRun: tests.filter((t) => !done.has(t)),
        aborted,
        lowestMb: lowest === Infinity ? null : lowest,
    };
}

/* One e2e file for real: observed, its output kept and printed in one block when it ends. */
function runOneObserved(test, { root, env, baseline }) {
    return new Promise((resolve) => {
        const o = observed(test, { root, env, baseline });
        const chunks = [];
        const child = spawn(process.execPath, o.args, { cwd: root, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (c) => chunks.push(c));
        child.stderr.on('data', (c) => chunks.push(c));
        child.on('close', (code) => { const r = o.finish(code); r.output = Buffer.concat(chunks).toString('utf8'); resolve(r); });
    });
}

/* The selection for real: the unit tests one after the other, then the e2e in lanes. Prints each test's output when it
 * ends; returns the results of the tests that ran (a test not run is said, and the process code says it too). */
export async function runSelected(files, { root = ROOT, env = {}, lanes, serial = {}, refreshBaseline = false, say = (s) => console.log(s) } = {}) {
    const unit = files.filter((f) => kindOf(f) === 'unit');
    const e2e = files.filter((f) => kindOf(f) === 'e2e');
    const results = unit.length ? runTests(unit, { root, env }) : [];
    if (!e2e.length) return results;
    /* The baseline (what every e2e does by starting) is made when it is missing, and again by a complete run. */
    if (refreshBaseline || !readBaseline(root)) say(collectBaseline(root, env) ? 'baseline of the e2e: made' : 'baseline of the e2e: the probe did not pass, the sources of the e2e keep the start-up files');
    const baseline = readBaseline(root);
    const wanted = lanes || Number(process.env.CLAVARIUM_LANES) || lanesFor(memAvailableMb());
    const n = Math.min(wanted, MAX_LANES);
    say(`e2e: ${e2e.length} file(s) in ${n} lane(s) (memory available ${(memAvailableMb() / MB).toFixed(1)} GB; start needs ${(START_MB / MB).toFixed(1)}, stop below ${(STOP_MB / MB).toFixed(1)})`);
    const out = await runLanes(e2e, {
        lanes: n, serial, sampleMs: 1000,
        run: (t) => runOneObserved(t, { root, env, baseline }),
        onDone: (r) => { say(`\n=== ${r.test}: ${r.status === 0 ? 'ok' : `FAILED (${r.status})`}, ${r.seconds} s ===\n${r.output || ''}`); delete r.output; },
    });
    say(`e2e: lowest memory available ${out.lowestMb === null ? '?' : (out.lowestMb / MB).toFixed(2)} GB`);
    if (out.aborted) say(`STOPPED: ${out.aborted}`);
    for (const t of out.notRun) say(`not run: ${t}`);
    results.push(...out.results);
    if (out.aborted || out.notRun.length) process.exitCode = 1;
    return results;
}
