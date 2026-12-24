#!/usr/bin/env node
/* WHICH TESTS FOR THIS CHANGE (card #736). The choice is computed, not kept by hand:
 *   the map tools/test-coverage-map.json (what each test really loads, recorded by every run, see test-coverage.mjs);
 *   the base is the last green commit (tools/last-green), else origin/next, else the commit before;
 *   the change is `git diff` from the base, the working tree and the new files included;
 *   the tests: those whose map line holds a changed file, the `always` ones (smoke, in the manifest), the tests the map
 *   does not know or that changed since their line was recorded, and a changed test file itself.
 * In doubt everything runs and one line says why: a changed file the map does not know (and no exception covers),
 * deploy/, the selector or the manifest, package.json beyond its version, web/app.js by over 200 lines or beside over
 * 3 screens, over 40 files, --important. A new file is no doubt: no old test could load it.
 * Without a map (or older than 150 commits) the manual classification of the manifest (`fallback`) serves, and says so.
 * web/app.js, style.css, index.html are loaded by every screen: they select the general e2e only; add screens with --cat.
 * Usage: node tools/test-select.mjs [--base REF] [--head REF] [--level always|touch|release] [--cat a,b] [--important]
 *        [--list] [--run] [--files a,b] [--lanes N]
 * --run runs the tests one file at a time WITH the collection (always) and updates their lines of the map; the unit
 * tests one after the other, the e2e in up to 3 lanes by the memory (tools/test-lanes.mjs; --lanes 1 or CLAVARIUM_LANES=1: serial). */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    globToRegExp, pathMatches, kindOf, readMap, mapState, lastGreen, staleTests, categoriesOf, domainOf, recordRun, MAP_FILE, GREEN_FILE,
} from './test-coverage.mjs';

export { globToRegExp, pathMatches, kindOf };

export const LEVELS = ['always', 'touch', 'release'];
const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const MANIFEST_PATH = join(HERE, 'test-manifest.json');

export function loadManifest(path = MANIFEST_PATH) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

/* The manual classification (used only without a usable map) in the shape the older functions below read. */
export function legacy(manifest) {
    return { ...manifest, categories: manifest.fallback?.categories || {}, tests: manifest.fallback?.tests || {} };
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

/* The commit a name stands for, or HEAD when this repository does not have it (a fresh clone, a one-commit repository). */
function resolvable(base, cwd) {
    try { execFileSync('git', ['rev-parse', '--verify', '-q', `${base}^{commit}`], { cwd, stdio: 'ignore' }); return base; } catch { return 'HEAD'; }
}

export function changedFiles({ base, head, cwd = ROOT }) {
    const b = resolvable(base || defaultBase(cwd), cwd);
    if (head) return gitLines(['diff', '--name-only', `${b}...${head}`], cwd);
    const mb = gitLines(['merge-base', b, 'HEAD'], cwd)[0] || b;
    const files = new Set([...gitLines(['diff', '--name-only', mb], cwd), ...gitLines(['ls-files', '--others', '--exclude-standard'], cwd)]);
    return [...files];
}

/* What the file names do not say: the lines of web/app.js changed, and whether package.json changed beyond its version. */
export function changeFacts({ base, head, cwd = ROOT }) {
    const b = resolvable(base || defaultBase(cwd), cwd);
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

/* The base of the change: the last green commit, else origin/next, else the commit before. */
export function baseOf(cwd, given) {
    return given || lastGreen(cwd) || defaultBase(cwd);
}

const isTestFile = (f) => /^(test|e2e)\/.*\.(test|e2e)\.mjs$/.test(f);

/* THE CHOICE BY THE MAP. all: the test files that exist. facts: { appLines, depsChanged, existed(file) }. */
export function selectByMap(manifest, map, all, changed, { extra = [], important = false, facts = {}, stale = [], level = 'touch' } = {}) {
    const cats = categoriesOf(manifest, map);
    const wide = manifest.wide || [];
    const ignored = manifest.ignored || [];
    const existed = facts.existed || (() => true);
    const mapped = new Set(Object.values(map.tests || {}).flat());
    const plain = changed.filter((f) => !isTestFile(f) && !pathMatches(ignored, f));
    const notes = [];
    const why = {};
    const pick = new Set();
    const add = (t, reason) => { if (!all.includes(t)) return; pick.add(t); (why[t] ??= []).push(reason); };
    for (const t of manifest.always || []) add(t, 'always');
    for (const t of all) if (!map.tests?.[t]) add(t, 'not in the map yet'); else if (stale.includes(t)) add(t, 'changed since its line was recorded');
    for (const f of changed) if (isTestFile(f)) add(f, 'changed itself');
    const generic = ['web', 'noyau', 'site', 'recette'];
    /* A file the browser loads (web/**) is loaded by every page: its e2e are those of its domain (the general ones for the shared files). */
    const isStatic = (f) => wide.includes(f) || pathMatches(manifest.static || [], f);
    const statics = plain.filter(isStatic);
    for (const [t, files] of Object.entries(map.tests || {})) {
        for (const f of plain) {
            if (!files.includes(f)) continue;
            if (isStatic(f) && kindOf(t) === 'e2e') continue;
            add(t, `loads ${f}`);
        }
        if (kindOf(t) === 'e2e') {
            if (plain.some((f) => wide.includes(f)) && generic.includes(cats[t])) add(t, `general (${cats[t]})`);
            for (const f of statics.filter((x) => !wide.includes(x))) {
                const dom = domainOf(manifest, f);
                if (dom ? cats[t] === dom : generic.includes(cats[t])) add(t, `domain ${dom || 'general'} (${f})`);
            }
        }
        if (extra.includes(cats[t])) add(t, `asked: ${cats[t]}`);
    }
    for (const f of plain.filter((x) => wide.includes(x))) notes.push(`${f}: shared by every screen, only the general ones run; add the screens you changed with --cat NAME`);
    let doubt = null;
    if (level === 'touch') {
        const shared = plain.find((f) => pathMatches(manifest.shared || [], f));
        const unmapped = plain.find((f) => !mapped.has(f) && !isStatic(f) && !(facts.depsChanged === false && /^package(-lock)?\.json$/.test(f)) && existed(f));
        if (important) doubt = '--important was asked';
        else if (changed.length > BIG_DIFF) doubt = `${changed.length} files changed (more than ${BIG_DIFF})`;
        else if (shared) doubt = `${shared} is shared (deploy, selector, manifest, lock file)`;
        else if (facts.depsChanged && changed.some((f) => /^package(-lock)?\.json$/.test(f))) doubt = 'package.json changed beyond its version';
        else if (unmapped) doubt = `${unmapped} is not in the map`;
        else if (plain.some((f) => wide.includes(f))) {
            if ((facts.appLines || 0) > BIG_APP_LINES) doubt = `web/app.js changed by ${facts.appLines} lines (more than ${BIG_APP_LINES})`;
            else {
                const blocks = new Set([...plain.map((f) => domainOf(manifest, f)).filter(Boolean), ...extra].filter((c) => !generic.includes(c)));
                if (blocks.size > MAX_BLOCKS) doubt = `${blocks.size} screens or blocks touched beside a shared web file (more than ${MAX_BLOCKS})`;
            }
        }
    }
    if (doubt) return { tests: [...all].sort(), why: Object.fromEntries(all.map((t) => [t, ['doubt']])), doubt, notes, categories: cats };
    return { tests: [...pick].sort(), why, doubt: null, notes, categories: cats };
}

/* The whole choice for a repository: { mode: map|fallback|release, base, changed, tests, why, doubt, notes, ... }. */
export function plan(root = ROOT, o = {}) {
    const manifest = loadManifest(join(root, 'tools/test-manifest.json'));
    const all = discoverTests(root);
    const level = o.level || 'touch';
    if (level === 'release') return { mode: 'release', base: null, changed: [], tests: all, why: Object.fromEntries(all.map((t) => [t, ['release']])), doubt: null, notes: [], manifest };
    const map = readMap(root);
    const state = mapState(root, map);
    const base = state.usable ? baseOf(root, o.base) : (o.base || defaultBase(root));
    const changed = level === 'always' ? [] : (o.files || changedFiles({ base, head: o.head, cwd: root }));
    const facts = o.facts || (o.files ? {} : changeFacts({ base, head: o.head, cwd: root }));
    if (!state.usable) {
        const lm = legacy(manifest);
        const r = select(lm, changed, { ...o, level, facts });
        const tests = new Set(r.tests.filter((t) => all.includes(t)));
        for (const t of all) if (!lm.tests[t]) { tests.add(t); (r.why[t] ??= []).push('not classified: runs'); }
        return { ...r, mode: 'fallback', fallbackWhy: state.reason, base, changed, tests: [...tests].sort(), manifest, map };
    }
    const resolved = resolvable(base, root);
    const existed = (f) => { try { execFileSync('git', ['cat-file', '-e', `${resolved}:${f}`], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; } };
    const r = selectByMap(manifest, map, all, changed, { ...o, level, facts: { ...facts, existed }, stale: staleTests(root, map, all) });
    return { ...r, mode: 'map', base, changed, manifest, map, age: state.age };
}

/* The minutes: the measured seconds of the map, else the old estimates. */
export function estimate(manifest, map, tests) {
    let e2e = 0;
    for (const t of tests) if (kindOf(t) === 'e2e') e2e += map?.seconds?.[t] ?? manifest.fallback?.tests?.[t]?.[2] ?? 60;
    return { unit: tests.some((t) => kindOf(t) === 'unit') ? (manifest.unitSeconds || 0) : 0, e2e };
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
        else if (a === '--lanes') o.lanes = Number(argv[++i]);
        else throw new Error(`unknown option ${a}`);
    }
    if (!LEVELS.includes(o.level)) throw new Error(`--level is one of ${LEVELS.join(', ')}`);
    return o;
}

async function main() {
    const o = parseArgs(process.argv.slice(2));
    const r = plan(ROOT, o);
    const unit = r.tests.filter((t) => kindOf(t) === 'unit');
    const e2e = r.tests.filter((t) => kindOf(t) === 'e2e');
    const s = estimate(r.manifest, r.map, r.tests);
    if (o.list) { console.log(r.tests.join('\n')); }
    else {
        console.log(r.mode === 'map' ? `Carte calculée, base ${String(r.base).slice(0, 12)}: ${r.changed.length} changed file(s)`
            : r.mode === 'fallback' ? `Secours (classement manuel): ${r.fallbackWhy}; ${r.changed.length} changed file(s)` : 'level release: everything');
        console.log(`unit: ${unit.length} file(s), about ${(s.unit / 60).toFixed(1)} min; e2e: ${e2e.length} scenario file(s), about ${(s.e2e / 60).toFixed(1)} min`);
        for (const t of e2e) console.log(`  ${t}  (${(r.why[t] || []).slice(0, 3).join(', ')})`);
        if (r.doubt) console.log(`Doute : tout est lancé, parce que ${r.doubt}.`);
        for (const n of r.notes || []) console.log(`note: ${n}`);
    }
    if (!o.run) return;
    const all = discoverTests(ROOT);
    const { runSelected } = await import('./test-lanes.mjs');
    const results = await runSelected([...unit, ...e2e], { root: ROOT, serial: r.manifest.serial || {}, lanes: o.lanes, refreshBaseline: r.tests.length === all.length });
    const rec = recordRun(ROOT, results, { full: r.tests.length === all.length });
    const { writeReadableMap } = await import('./test-map.mjs');
    writeReadableMap(ROOT);
    console.log(rec.message);
    process.exit(rec.failed || process.exitCode ? 1 : 0);
}

/* Not awaited at the top level: main() imports test-map.mjs, which imports this file back (a wait on itself, exit 13, 24-12). */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((error) => { console.error(error); process.exit(1); });
