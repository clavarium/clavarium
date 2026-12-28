#!/usr/bin/env node
/* THE COMPUTED MAP OF THE TESTS (card #736). Every test run records which files of the repository each test really
 * loads, in tools/test-coverage-map.json: { commit, date, tests: { <test file>: [<source files>] }, blobs, seconds }.
 * The selector (tools/test-select.mjs) reads it against what changed since the last green commit (tools/last-green).
 *
 * How a test is observed: node --test of the one file, NODE_V8_COVERAGE in its environment (inherited by the server,
 * the stand-in programs and every process it starts: a source counts when a function of it ran, or when it is only
 * data), plus tools/coverage-preload.mjs (node --import) noting the files read: the pages served to the browser.
 * The browser itself is not measured: a served page counts as loaded.
 *
 * `npm run test:map`: the whole suite with the collection (the night: 02:30), then the map and, only if all passed
 * on a clean tree, last-green. `--only a,b`: those tests only (a partial update, last-green stays). Every run through
 * the selector (--run: npm run test:change, test:release) updates the lines of the tests it ran, never the others. */
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const MAP_FILE = 'tools/test-coverage-map.json';
export const GREEN_FILE = 'tools/last-green';
/* A map whose green commit is further behind than this is not trusted: the manual classification serves. */
export const MAX_AGE_COMMITS = 150;
export const BASELINE_FILE = 'tools/test-coverage-baseline.json';
const PRELOAD = join(HERE, 'coverage-preload.mjs');
const PROBE = 'tools/coverage-baseline.mjs';

/* A glob as a regular expression: ** crosses folders, * does not; a folder name alone (ending with /) is all in it. */
export function globToRegExp(glob) {
    const g = glob.endsWith('/') ? `${glob}**` : glob;
    let re = '';
    for (let i = 0; i < g.length; i++) {
        const c = g[i];
        if (c === '*' && g[i + 1] === '*') { re += '.*'; i++; if (g[i + 1] === '/') i++; }
        else if (c === '*') re += '[^/]*';
        else if (c === '?') re += '[^/]';
        else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${re}$`);
}
export const pathMatches = (globs, file) => globs.some((g) => globToRegExp(g).test(file));
export const kindOf = (file) => (file.startsWith('e2e/') ? 'e2e' : 'unit');

const git = (root, args, input) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, input, stdio: ['pipe', 'pipe', 'ignore'] }).trim();

/* ---- the files ---- */

/* The dumps of one run: the scripts V8 saw (by repository path, with their functions) and the files the programs read. */
function scan({ dir, root }) {
    const rel = (abs) => {
        const r = relative(root, abs).split(sep).join('/');
        return !r || r.startsWith('..') || r.split('/').includes('node_modules') ? null : r;
    };
    const scripts = new Map();
    const reads = new Set();
    for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        let data;
        try { data = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
        if (Array.isArray(data)) { for (const p of data) { const r = rel(p); if (r) reads.add(r); } continue; }
        for (const script of data.result || []) {
            if (!script.url?.startsWith('file://')) continue;
            const r = rel(fileURLToPath(script.url));
            if (r) scripts.set(r, [...(scripts.get(r) || []), ...(script.functions || [])]);
        }
    }
    return { scripts, reads };
}

/* The functions that ran, as "file:name:offset" ("file::top" for the file itself), and the files read. */
export function functionKeys({ dir, root }) {
    const { scripts, reads } = scan({ dir, root });
    const functions = [];
    for (const [file, fns] of scripts) {
        fns.forEach((fn, i) => { if ((fn.ranges?.[0]?.count || 0) > 0) functions.push(i === 0 ? `${file}::top` : `${file}:${fn.functionName}:${fn.ranges[0].startOffset}`); });
    }
    return { functions: [...new Set(functions)].sort(), reads: [...reads].sort() };
}

/* What one run of one test loaded: the repository files of its dumps and read logs, `self` left out. A source counts when
 * a function of it ran, or it is only data and ran; with a `baseline` (what every e2e does by starting) only what goes
 * beyond it counts. */
export function coveredSources({ dir, root, self, baseline = null }) {
    const { scripts, reads } = scan({ dir, root });
    const known = baseline ? { functions: new Set(baseline.functions), reads: new Set(baseline.reads) } : null;
    const out = new Set();
    for (const [file, fns] of scripts) {
        if (file === self) continue;
        const ran = (fn) => (fn.ranges?.[0]?.count || 0) > 0;
        /* The first function is the file itself: imported alone is not used; data (nothing else) counts if it ran. */
        const used = fns.length <= 1
            ? fns.length === 1 && ran(fns[0]) && !known?.functions.has(`${file}::top`)
            : fns.slice(1).some((fn) => ran(fn) && !known?.functions.has(`${file}:${fn.functionName}:${fn.ranges[0].startOffset}`));
        if (used) out.add(file);
    }
    /* A file read by a program (a page served, a fixture) counts; a script V8 saw is read by the module loader: only its functions decide. */
    for (const r of reads) if (r !== self && !scripts.has(r) && !known?.reads.has(r)) out.add(r);
    return [...out].sort();
}

/* Sorted keys everywhere, a test's sources on one line: the same map gives the same text, and a small diff. */
export function stableJson(value) {
    const ser = (v, indent) => {
        if (Array.isArray(v)) return JSON.stringify(v);
        if (v && typeof v === 'object') {
            const keys = Object.keys(v).sort();
            if (!keys.length) return '{}';
            return `{\n${keys.map((k) => `${indent}  ${JSON.stringify(k)}: ${ser(v[k], `${indent}  `)}`).join(',\n')}\n${indent}}`;
        }
        return JSON.stringify(v);
    };
    return `${ser(value, '')}\n`;
}

export function readMap(root = ROOT) {
    try { return JSON.parse(readFileSync(join(root, MAP_FILE), 'utf8')); } catch { return null; }
}
export function writeMap(root, map) { writeFileSync(join(root, MAP_FILE), stableJson(map)); }

/* The map with the lines of `results` replaced ({ test, sources, blob, seconds }); the other lines and the green commit stay. */
export function mergeMap(map, results) {
    const out = { ...map, tests: { ...map.tests }, blobs: { ...(map.blobs || {}) }, seconds: { ...(map.seconds || {}) } };
    for (const r of results) {
        out.tests[r.test] = [...new Set(r.sources)].sort();
        if (r.blob) out.blobs[r.test] = r.blob;
        if (r.seconds !== undefined) out.seconds[r.test] = r.seconds;
    }
    for (const k of ['tests', 'blobs', 'seconds']) out[k] = Object.fromEntries(Object.entries(out[k]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return out;
}

/* The git hash of each file as it is now (the working tree), one call. */
export function blobsOf(root, files) {
    const present = files.filter((f) => existsSync(join(root, f)));
    if (!present.length) return {};
    try {
        const lines = git(root, ['hash-object', '--stdin-paths'], `${present.join('\n')}\n`).split('\n');
        return Object.fromEntries(present.map((f, i) => [f, lines[i]]));
    } catch { return {}; }
}
export const blobOf = (root, file) => blobsOf(root, [file])[file] || null;

/* The tests the map cannot vouch for: no line yet, or the test file changed since its line was recorded. */
export function staleTests(root, map, tests) {
    const now = blobsOf(root, tests);
    return tests.filter((t) => !map?.tests?.[t] || !map.blobs?.[t] || map.blobs[t] !== now[t]);
}

/* Is the map to be trusted: there, and its green commit not too far behind. */
export function mapState(root, map) {
    if (!map) return { usable: false, reason: `no map yet (${MAP_FILE}): npm run test:map makes it` };
    if (!map.commit) return { usable: true, age: null };
    let age;
    try { age = Number(git(root, ['rev-list', '--count', `${map.commit}..HEAD`])); } catch { return { usable: false, reason: `the commit of the map (${String(map.commit).slice(0, 7)}) is unknown here` }; }
    if (age > MAX_AGE_COMMITS) return { usable: false, reason: `the map is older than ${MAX_AGE_COMMITS} commits (${age})` };
    return { usable: true, age };
}

export function lastGreen(root) {
    try {
        const sha = readFileSync(join(root, GREEN_FILE), 'utf8').trim();
        git(root, ['cat-file', '-e', `${sha}^{commit}`]);
        return sha;
    } catch { return null; }
}

/* ---- what a test is about ---- */

export function domainOf(manifest, file) {
    for (const [glob, cat] of manifest.domains || []) if (pathMatches([glob], file)) return cat;
    return null;
}

/* The category of each test: the domain most of its own sources belong to. A file most tests of the same kind load
 * (the server's core, the page) says nothing about one test and is set aside; if nothing is left, all count. */
export function categoriesOf(manifest, map) {
    const entries = Object.entries(map?.tests || {});
    const total = { unit: 0, e2e: 0 };
    const count = { unit: new Map(), e2e: new Map() };
    for (const [t, files] of entries) {
        const k = kindOf(t);
        total[k]++;
        for (const f of files) count[k].set(f, (count[k].get(f) || 0) + 1);
    }
    const out = {};
    for (const [t, files] of entries) {
        const k = kindOf(t);
        const rare = files.filter((f) => count[k].get(f) / total[k] <= 0.5);
        const tally = (list) => {
            const n = {};
            for (const f of list) { const c = domainOf(manifest, f); if (c) n[c] = (n[c] || 0) + 1; }
            return Object.entries(n).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
        };
        out[t] = tally(rare) || tally(files) || 'divers';
    }
    return out;
}

/* ---- running and recording ---- */

function tracked(root) {
    try { return new Set(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']).split('\n').filter(Boolean)); } catch { return null; }
}

/* The baseline: what the probe (an e2e that only starts the server and opens the page) runs. Every e2e does the same
 * by starting, so it says nothing about one test: it is set aside, and a test is tied to the sources it uses beyond it. */
export function readBaseline(root = ROOT) {
    try { const b = JSON.parse(readFileSync(join(root, BASELINE_FILE), 'utf8')); return { functions: b.functions || [], reads: b.reads || [] }; } catch { return null; }
}
export function writeBaseline(root, baseline) {
    const list = (a) => `[\n${a.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]`;
    writeFileSync(join(root, BASELINE_FILE), `{\n  "functions": ${list(baseline.functions)},\n  "reads": ${list(baseline.reads)}\n}\n`);
}
/* Runs the probe and writes the baseline (about ten seconds). Returns false if the probe did not pass. */
export function collectBaseline(root = ROOT, env = {}) {
    const o = observed(PROBE, { root, env, baseline: null });
    const dir = o.env.NODE_V8_COVERAGE;
    const r = spawnSync(process.execPath, o.args, { cwd: root, stdio: 'inherit', env: o.env });
    const keys = functionKeys({ dir, root });
    rmSync(dir, { recursive: true, force: true });
    if (r.status !== 0 || !keys.functions.some((k) => k.startsWith('server/main.mjs:'))) return false; /* skipped, or failed: no baseline */
    writeBaseline(root, keys);
    return true;
}

/* How to run one test file observed: the command line, its environment, and `finish(status)` giving the result
 * { test, status, sources, seconds } once it ended (and removing the dumps). */
export function observed(test, { root = ROOT, env = {}, known = tracked(root), baseline = null } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-cov-'));
    const started = Date.now();
    const inherited = { ...process.env };
    delete inherited.NODE_TEST_CONTEXT; /* started from inside a test (the unit tests of this file): not a nested run */
    return {
        args: ['--test', ...(kindOf(test) === 'e2e' ? ['--test-concurrency=1'] : []), test],
        env: { ...inherited, ...env, NODE_V8_COVERAGE: dir, CLAVARIUM_READ_LOG: dir, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import ${pathToFileURL(PRELOAD).href}`.trim() },
        finish(status) {
            let sources = coveredSources({ dir, root, self: test, baseline: kindOf(test) === 'e2e' ? baseline : null });
            if (known) sources = sources.filter((f) => known.has(f));
            rmSync(dir, { recursive: true, force: true });
            return { test, status: status ?? 1, sources, seconds: Math.round((Date.now() - started) / 1000) };
        },
    };
}

/* Runs each test file alone (node --test), watching what it loads: [{ test, status, sources, seconds }]. */
export function runTests(files, { root = ROOT, env = {} } = {}) {
    const known = tracked(root);
    const baseline = readBaseline(root);
    return files.map((test) => {
        const o = observed(test, { root, env, known, baseline });
        const r = spawnSync(process.execPath, o.args, { cwd: root, stdio: 'inherit', env: o.env });
        return o.finish(r.status);
    });
}

const clean = (root) => {
    const own = new Set([MAP_FILE, GREEN_FILE, 'TESTS-MAP.md']);
    return git(root, ['status', '--porcelain', '--untracked-files=no']).split('\n').filter(Boolean).every((l) => own.has(l.trim().replace(/^\S+\s+/, '')));
};

/* The map after a run: the passing tests update their line. `full` (every test ran): the tests that vanished leave the
 * map and, if all passed on a clean tree, the green commit moves: last-green and `commit`. Returns what to tell. */
export function recordRun(root, results, { full = false, now = new Date() } = {}) {
    let map = readMap(root) || { commit: null, date: null, tests: {}, blobs: {}, seconds: {} };
    const passed = results.filter((r) => r.status === 0);
    const blobs = blobsOf(root, passed.map((r) => r.test));
    map = mergeMap(map, passed.map((r) => ({ test: r.test, sources: r.sources, blob: blobs[r.test], seconds: r.seconds })));
    if (full) {
        const ran = new Set(results.map((r) => r.test));
        for (const k of ['tests', 'blobs', 'seconds']) map[k] = Object.fromEntries(Object.entries(map[k]).filter(([t]) => ran.has(t)));
    }
    const failed = results.length - passed.length;
    const files = [MAP_FILE];
    const lines = [];
    if (full && !failed) {
        if (clean(root)) {
            const head = git(root, ['rev-parse', 'HEAD']);
            map.commit = head;
            map.date = now.toISOString().slice(0, 10);
            writeFileSync(join(root, GREEN_FILE), `${head}\n`);
            files.push(GREEN_FILE);
            lines.push(`dernier commit vert : ${head.slice(0, 7)}`);
        } else lines.push('last-green non écrit : arbre sale (des fichiers suivis ne sont pas committés)');
    } else if (full) lines.push(`last-green non écrit : ${failed} échec(s)`);
    writeMap(root, map);
    return { message: `carte mise à jour, à committer : ${files.join(', ')}${lines.length ? `\n${lines.join('\n')}` : ''}`, green: files.includes(GREEN_FILE), failed };
}

function main() {
    const argv = process.argv.slice(2);
    const onlyAt = argv.indexOf('--only');
    const only = onlyAt >= 0 ? argv[onlyAt + 1].split(',').filter(Boolean) : null;
    import('./test-select.mjs').then(async ({ discoverTests }) => {
        const all = discoverTests(ROOT);
        const files = only || all;
        const { runSelected } = await import('./test-lanes.mjs');
        const { loadManifest } = await import('./test-select.mjs');
        const results = await runSelected(files, { root: ROOT, serial: loadManifest().serial || {} });
        const r = recordRun(ROOT, results, { full: !only && files.length === all.length });
        const { writeReadableMap } = await import('./test-map.mjs');
        writeReadableMap(ROOT);
        console.log(r.message);
        process.exit(r.failed ? 1 : 0);
    });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
