#!/usr/bin/env node
/* WHICH TESTS FOR THIS CHANGE (card #736). The manifest (tools/test-manifest.json) gives every test file a category
 * (its domain) and a level:
 *   always  every change: the unit tests and a few smoke scenarios (with the static checks, npm run check:*);
 *   touch   replayed when the change touches a path of its category;
 *   release a production release, the night, a stable: everything, these included.
 * Usage: node tools/test-select.mjs [--base REF] [--head REF] [--level always|touch|release] [--cat a,b] [--important] [--list]
 *        [--run] [--files a,b]
 * The change is `git diff` against the base (default origin/next, else next, else HEAD~1), the working tree and the
 * new files included; in doubt (a source without category, a shared file, deploy/, the selector or the manifest,
 * package.json beyond its version, web/app.js by over 200 lines or beside over 3 screens, over 40 files, --important)
 * everything runs and one line says why; --head REF compares REF alone (a past commit). No test is ever skipped: a test only waits for
 * the level that asks for it. */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LEVELS = ['always', 'touch', 'release'];
const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const MANIFEST_PATH = join(HERE, 'test-manifest.json');

export function loadManifest(path = MANIFEST_PATH) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

/* A glob as a regular expression: ** crosses folders, * does not; a folder name alone (ending with /) is all in it. */
export function globToRegExp(glob) {
    let g = glob.endsWith('/') ? `${glob}**` : glob;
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

export function pathMatches(globs, file) {
    return globs.some((g) => globToRegExp(g).test(file));
}

/* The test files that exist: the ones npm test and npm run test:e2e run. */
export function discoverTests(root = ROOT) {
    const out = [];
    for (const [dir, suffix] of [['test', '.test.mjs'], ['e2e', '.e2e.mjs']]) {
        if (!existsSync(join(root, dir))) continue;
        for (const f of readdirSync(join(root, dir))) if (f.endsWith(suffix)) out.push(`${dir}/${f}`);
    }
    return out.sort();
}

export const kindOf = (file) => (file.startsWith('e2e/') ? 'e2e' : 'unit');

/* What is wrong with the classification: a list of sentences, empty when all is well. `sources` are the tracked files
 * the category paths must reach (omit it to skip that check). */
export function classificationErrors(manifest, tests, sources) {
    const errors = [];
    const cats = manifest.categories || {};
    const classified = manifest.tests || {};
    for (const t of tests) {
        if (!classified[t]) errors.push(`${t}: not classified in tools/test-manifest.json (give it a category and a level)`);
    }
    for (const [t, v] of Object.entries(classified)) {
        if (!tests.includes(t)) errors.push(`${t}: in the manifest but no such test file (remove it)`);
        const [cat, level] = Array.isArray(v) ? v : [];
        if (!cats[cat]) errors.push(`${t}: category "${cat}" does not exist`);
        if (!LEVELS.includes(level)) errors.push(`${t}: level "${level}" is none of ${LEVELS.join(', ')}`);
    }
    for (const [name, c] of Object.entries(cats)) {
        if (!c.feature) errors.push(`category ${name}: no feature (a short French name)`);
        if (!Array.isArray(c.paths) || c.paths.length === 0) errors.push(`category ${name}: no source path`);
        else if (sources) {
            for (const g of c.paths) {
                if (!sources.some((s) => pathMatches([g], s))) errors.push(`category ${name}: path ${g} matches no file`);
            }
        }
    }
    return errors;
}

/* The categories a change touches, the files that touched them, and the changed files no category knows. */
export function touchedCategories(manifest, changed) {
    const touched = {};
    for (const [name, c] of Object.entries(manifest.categories || {})) {
        const hit = changed.filter((f) => pathMatches(c.paths || [], f));
        if (hit.length) touched[name] = hit;
    }
    return touched;
}

/* The tests to run. level: always -> always alone; touch -> always + the touched categories; release -> all.
 * extra: categories asked by hand. A changed test file is always run; a changed helper of e2e/ runs every e2e. */
export const BIG_DIFF = 40;
export const BIG_APP_LINES = 200;
export const MAX_BLOCKS = 3;
const GENERIC = ['web', 'noyau', 'site', 'recette'];

/* Why we doubt (then everything runs), or null. facts: { depsChanged, appLines } read by the command from git. */
export function doubtReason(manifest, changed, touched, { extra = [], important = false, facts = {} } = {}) {
    if (important) return '--important was asked';
    if (changed.length > BIG_DIFF) return `${changed.length} files changed (more than ${BIG_DIFF})`;
    const shared = changed.find((f) => pathMatches(manifest.shared || [], f));
    if (shared) return `${shared} is shared (deploy, selector, manifest, lock file)`;
    if (facts.depsChanged && changed.some((f) => /^package(-lock)?\.json$/.test(f))) return 'package.json changed beyond its version';
    const orphan = changed.find((f) => isSource(f) && !manifest.tests?.[f] && !Object.values(touched).some((l) => l.includes(f)));
    if (orphan) return `${orphan} belongs to no category`;
    if (changed.some((f) => (manifest.wide || []).includes(f))) {
        if ((facts.appLines || 0) > BIG_APP_LINES) return `web/app.js changed by ${facts.appLines} lines (more than ${BIG_APP_LINES})`;
        const blocks = new Set([...Object.keys(touched), ...extra].filter((c) => !GENERIC.includes(c)));
        if (blocks.size > MAX_BLOCKS) return `${blocks.size} screens or blocks touched beside a shared web file (more than ${MAX_BLOCKS})`;
    }
    return null;
}

export function select(manifest, changed, opts = {}) {
    const r = selectCore(manifest, changed, opts);
    const level = opts.level || 'touch';
    const doubt = level === 'touch' ? doubtReason(manifest, changed, r.touched, opts) : null;
    if (!doubt) return { ...r, doubt: null };
    const all = selectCore(manifest, changed, { ...opts, level: 'release' });
    return { ...r, tests: all.tests, why: all.why, doubt };
}

function selectCore(manifest, changed, { level = 'touch', extra = [] } = {}) {
    const entries = Object.entries(manifest.tests || {});
    const pick = new Set();
    const why = {};
    const add = (t, reason) => { pick.add(t); (why[t] ??= []).push(reason); };
    for (const [t, [cat, lvl]] of entries) {
        if (level === 'release') { add(t, 'release'); continue; }
        if (lvl === 'always') add(t, 'always');
    }
    const touched = touchedCategories(manifest, changed);
    const notes = [];
    if (level === 'touch') {
        for (const [t, [cat, lvl]] of entries) {
            if (lvl === 'touch' && (touched[cat] || extra.includes(cat))) add(t, `touch ${cat}`);
        }
        for (const f of changed) {
            if (manifest.tests?.[f]) add(f, 'changed itself');
            else if (f.startsWith('e2e/') && !f.endsWith('.e2e.mjs')) {
                notes.push(`${f}: a helper of the e2e scenarios, all of them run`);
                for (const [t] of entries) if (kindOf(t) === 'e2e') add(t, `helper ${f}`);
            }
        }
    }
    const wide = manifest.wide || [];
    const wideHit = changed.filter((f) => wide.includes(f));
    for (const f of wideHit) notes.push(`${f}: shared by every screen, only the general ones run; add the screens you changed with --cat NAME`);
    const known = Object.values(touched).flat();
    const unknown = changed.filter((f) => !known.includes(f) && !manifest.tests?.[f] && isSource(f));
    return { tests: [...pick].sort(), why, touched, unknown, notes };
}

/* Source that tests care about: code and configuration, not documentation or the site. */
export function isSource(f) {
    return /^(server|web|relay|deploy|hooks|config|tools|acceptance)\//.test(f) ;
}

export function seconds(manifest, tests) {
    let unit = 0;
    let e2e = 0;
    for (const t of tests) {
        const v = manifest.tests[t];
        if (kindOf(t) === 'e2e') e2e += v[2] || 0;
    }
    if (tests.some((t) => kindOf(t) === 'unit')) unit = manifest.unitSeconds || 0;
    return { unit, e2e };
}

export function gitLines(args, cwd = ROOT) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
}

export function defaultBase(cwd = ROOT) {
    for (const ref of ['origin/next', 'next']) {
        try { execFileSync('git', ['rev-parse', '--verify', '-q', ref], { cwd, stdio: 'ignore' }); return ref; } catch { /* next */ }
    }
    return 'HEAD~1';
}

export function changedFiles({ base, head, cwd = ROOT }) {
    const b = base || defaultBase(cwd);
    if (head) return gitLines(['diff', '--name-only', `${b}...${head}`], cwd);
    const mb = gitLines(['merge-base', b, 'HEAD'], cwd)[0] || b;
    const files = new Set([...gitLines(['diff', '--name-only', mb], cwd), ...gitLines(['ls-files', '--others', '--exclude-standard'], cwd)]);
    return [...files];
}

/* What the file names do not say: the lines of web/app.js changed, and whether package.json changed beyond its version. */
export function changeFacts({ base, head, cwd = ROOT }) {
    const b = base || defaultBase(cwd);
    const range = head ? [`${b}...${head}`] : [gitLines(['merge-base', b, 'HEAD'], cwd)[0] || b];
    const facts = { appLines: 0, depsChanged: false };
    for (const l of gitLines(['diff', '--numstat', ...range, '--', 'web/app.js'], cwd)) {
        const [a, d] = l.split('\t');
        facts.appLines += (Number(a) || 0) + (Number(d) || 0);
    }
    for (const f of ['package.json', 'package-lock.json']) {
        let top = false;
        for (const l of gitLines(['diff', '-U0', ...range, '--', f], cwd)) {
            const h = l.match(/^@@ -(\d+)/);
            if (h) top = Number(h[1]) <= 10;
            else if (/^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l) && !(top && /^[+-]\s*"version"/.test(l))) facts.depsChanged = true;
        }
    }
    return facts;
}

function parseArgs(argv) {
    const o = { level: 'touch', extra: [], list: false, run: false, files: null, important: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--base') o.base = argv[++i];
        else if (a === '--head') o.head = argv[++i];
        else if (a === '--level') o.level = argv[++i];
        else if (a === '--cat') o.extra = argv[++i].split(',').filter(Boolean);
        else if (a === '--files') o.files = argv[++i].split(',').filter(Boolean);
        else if (a === '--list') o.list = true;
        else if (a === '--important') o.important = true;
        else if (a === '--run') o.run = true;
        else throw new Error(`unknown option ${a}`);
    }
    if (!LEVELS.includes(o.level)) throw new Error(`--level is one of ${LEVELS.join(', ')}`);
    return o;
}

function main() {
    const o = parseArgs(process.argv.slice(2));
    const manifest = loadManifest();
    const errors = classificationErrors(manifest, discoverTests());
    if (errors.length) { console.error(`test manifest: ${errors.length} problem(s), first: ${errors[0]}\n(npm run check:tests says all)`); process.exit(2); }
    const changed = o.level === 'release' ? [] : (o.files || changedFiles(o));
    const facts = o.level === 'touch' && !o.files ? changeFacts(o) : {};
    const r = select(manifest, changed, { ...o, facts });
    const unit = r.tests.filter((t) => kindOf(t) === 'unit');
    const e2e = r.tests.filter((t) => kindOf(t) === 'e2e');
    const s = seconds(manifest, r.tests);
    if (o.list) { console.log(r.tests.join('\n')); }
    else {
        console.log(`level ${o.level}: ${changed.length} changed file(s); categories touched: ${Object.keys(r.touched).join(', ') || 'none'}`);
        console.log(`unit: ${unit.length} file(s), about ${(s.unit / 60).toFixed(1)} min; e2e: ${e2e.length} scenario file(s), about ${(s.e2e / 60).toFixed(1)} min`);
        for (const t of e2e) console.log(`  ${t}  (${r.why[t].join(', ')})`);
        if (r.doubt) console.log(`Doute : tout est lancé, parce que ${r.doubt}.`);
        for (const n of r.notes) console.log(`note: ${n}`);
        for (const f of r.unknown) console.log(`note: ${f} belongs to no category (only the always tests cover it)`);
    }
    if (!o.run) return;
    let code = 0;
    if (unit.length) code = spawnSync('node', ['--test', ...unit], { cwd: ROOT, stdio: 'inherit' }).status || code;
    if (e2e.length) code = spawnSync('node', ['--test', '--test-concurrency=1', ...e2e], { cwd: ROOT, stdio: 'inherit' }).status || code;
    process.exit(code);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
