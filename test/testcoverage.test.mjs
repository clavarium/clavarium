/* THE COMPUTED MAP OF THE TESTS (card #736): what each test really loads is recorded by every run, and the selector
   reads it against the changes since the last green commit. Mini git repositories and made-up maps, nothing real. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import {
    MAP_FILE, GREEN_FILE, MAX_AGE_COMMITS, coveredSources, mergeMap, stableJson, readMap, mapState, blobOf, staleTests,
    categoriesOf, recordRun, runTests, functionKeys,
} from '../tools/test-coverage.mjs';
import { plan } from '../tools/test-select.mjs';
import { renderMapFromCoverage } from '../tools/test-map.mjs';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const put = (root, f, text = `// ${f}\n`) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };

const MANIFEST = {
    unitSeconds: 10,
    shared: ['deploy/**', 'tools/test-select.mjs', 'tools/test-manifest.json'],
    wide: ['web/app.js'],
    static: ['web/**'],
    ignored: ['**/*.md', 'docs/**', 'tools/test-coverage-map.json', 'tools/last-green', 'TESTS-MAP.md'],
    always: ['test/smoke.test.mjs'],
    features: { boitier: 'Boîtier vocal', minuteurs: 'Minuteurs', web: 'Page web', divers: 'Divers' },
    domains: [['server/box*.mjs', 'boitier'], ['server/timers.mjs', 'minuteurs'], ['web/timers.js', 'minuteurs'], ['web/app.js', 'web'], ['web/style.css', 'web']],
    fallback: {
        categories: { boitier: { feature: 'Boîtier vocal', title: 't', paths: ['server/box*.mjs'] }, minuteurs: { feature: 'Minuteurs', title: 't', paths: ['server/timers.mjs'] } },
        tests: { 'test/smoke.test.mjs': ['boitier', 'always'], 'test/box.test.mjs': ['boitier', 'always'], 'test/timers.test.mjs': ['minuteurs', 'always'], 'e2e/timers.e2e.mjs': ['minuteurs', 'touch', 60] },
    },
};

/* A repository with sources, tests, a manifest, and a map made of what we say each test loads. */
function repo({ map = true, green = true, mapCommitOld = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'cov-'));
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'a@b.c'); git(root, 'config', 'user.name', 'x');
    for (const f of ['server/boxes.mjs', 'server/timers.mjs', 'server/util.mjs', 'web/app.js', 'web/style.css', 'web/timers.js', 'docs/a.md', 'deploy/x.sh', 'README.md']) put(root, f);
    for (const f of ['test/smoke.test.mjs', 'test/box.test.mjs', 'test/timers.test.mjs', 'e2e/timers.e2e.mjs', 'e2e/box.e2e.mjs']) put(root, f);
    put(root, 'tools/test-manifest.json', JSON.stringify(MANIFEST));
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'first');
    const first = git(root, 'rev-parse', 'HEAD');
    if (map) {
        const tests = {
            'test/smoke.test.mjs': ['server/util.mjs'],
            'test/box.test.mjs': ['server/boxes.mjs', 'server/util.mjs'],
            'test/timers.test.mjs': ['server/timers.mjs', 'server/util.mjs'],
            'e2e/timers.e2e.mjs': ['server/timers.mjs', 'server/util.mjs', 'web/app.js', 'web/style.css'],
            'e2e/box.e2e.mjs': ['server/boxes.mjs', 'server/util.mjs', 'web/app.js', 'web/style.css'],
        };
        const blobs = Object.fromEntries(Object.keys(tests).map((t) => [t, blobOf(root, t)]));
        put(root, MAP_FILE, stableJson({ commit: mapCommitOld ? first : first, date: '2026-12-23', tests, blobs, seconds: { 'e2e/box.e2e.mjs': 30, 'e2e/timers.e2e.mjs': 60 } }));
        if (green) put(root, GREEN_FILE, `${first}\n`);
        git(root, 'add', '-A'); git(root, 'commit', '-qm', 'map');
    }
    return root;
}
const commit = (root, msg = 'c') => { git(root, 'add', '-A'); git(root, 'commit', '-qm', msg); };
const names = (r) => r.tests.slice().sort();

test('what a test loads: the files of the repository it ran, not node_modules, not itself; a function that ran, or a file with nothing but its top', () => {
    const root = '/r';
    const fn = (name, count) => ({ functionName: name, ranges: [{ startOffset: 0, endOffset: 5, count }] });
    const dir = mkdtempSync(join(tmpdir(), 'covdir-'));
    writeFileSync(join(dir, 'coverage-1.json'), JSON.stringify({ result: [
        { url: 'file:///r/server/ran.mjs', functions: [fn('', 1), fn('f', 3)] },
        { url: 'file:///r/server/only-imported.mjs', functions: [fn('', 1), fn('g', 0)] },
        { url: 'file:///r/server/data.mjs', functions: [fn('', 1)] },
        { url: 'file:///r/node_modules/x/index.js', functions: [fn('', 1), fn('h', 1)] },
        { url: 'file:///r/test/mine.test.mjs', functions: [fn('', 1), fn('t', 1)] },
        { url: 'file:///r/e2e/bench.mjs', functions: [fn('', 1), fn('b', 1)] },
        { url: 'node:internal/x', functions: [fn('', 1), fn('i', 1)] },
        { url: 'file:///elsewhere/y.mjs', functions: [fn('', 1), fn('i', 1)] },
    ] }));
    writeFileSync(join(dir, 'reads-9.json'), JSON.stringify(['/r/web/app.js', '/r/web/style.css', '/r/node_modules/z.js', '/tmp/q', '/r/test/mine.test.mjs']));
    assert.deepEqual(coveredSources({ dir, root, self: 'test/mine.test.mjs' }), ['e2e/bench.mjs', 'server/data.mjs', 'server/ran.mjs', 'web/app.js', 'web/style.css']);
    rmSync(dir, { recursive: true });
});

test('the map is written the same way every time: sorted keys, sorted sources, one test merged without touching the others', () => {
    const map = { commit: 'abc', date: 'd', tests: { 'test/b.test.mjs': ['x'], 'test/a.test.mjs': ['y'] }, blobs: { 'test/b.test.mjs': '1', 'test/a.test.mjs': '2' }, seconds: {} };
    const merged = mergeMap(map, [{ test: 'test/c.test.mjs', sources: ['z', 'a', 'z'], blob: '3', seconds: 4 }, { test: 'test/b.test.mjs', sources: ['q'], blob: '9', seconds: 1 }]);
    assert.deepEqual(Object.keys(merged.tests), ['test/a.test.mjs', 'test/b.test.mjs', 'test/c.test.mjs']);
    assert.deepEqual(merged.tests['test/c.test.mjs'], ['a', 'z']);
    assert.deepEqual(merged.tests['test/a.test.mjs'], ['y'], 'another line is left alone');
    assert.deepEqual(merged.tests['test/b.test.mjs'], ['q']);
    assert.equal(merged.blobs['test/b.test.mjs'], '9');
    assert.equal(merged.commit, 'abc', 'a partial update does not move the green commit');
    assert.equal(stableJson(merged), stableJson(JSON.parse(stableJson(merged))));
    assert.equal(map.tests['test/b.test.mjs'][0], 'x', 'the old map is not changed');
});

test('selector: a source changed since the last green commit runs the tests that load it, and the always ones', () => {
    const root = repo();
    put(root, 'server/boxes.mjs', '// changed\n'); commit(root);
    const r = plan(root);
    assert.equal(r.mode, 'map');
    assert.deepEqual(names(r), ['e2e/box.e2e.mjs', 'test/box.test.mjs', 'test/smoke.test.mjs']);
    assert.equal(r.doubt, null);
    rmSync(root, { recursive: true });
});

test('selector: the working tree counts too (a file not committed yet, a new file)', () => {
    const root = repo();
    put(root, 'server/timers.mjs', '// edited\n');
    assert.deepEqual(names(plan(root)), ['e2e/timers.e2e.mjs', 'test/smoke.test.mjs', 'test/timers.test.mjs']);
    rmSync(root, { recursive: true });
});

test('selector: the base is the last green commit, not the last commit', () => {
    const root = repo();
    put(root, 'server/boxes.mjs', '// one\n'); commit(root, 'one');
    put(root, 'server/timers.mjs', '// two\n'); commit(root, 'two');
    assert.deepEqual(names(plan(root)).filter((t) => t.startsWith('e2e/')), ['e2e/box.e2e.mjs', 'e2e/timers.e2e.mjs']);
    rmSync(root, { recursive: true });
});

test('selector: a modified file the map does not know, and no exception covers: doubt, everything runs, in one line', () => {
    const root = repo();
    put(root, 'server/orphan.mjs'); commit(root, 'orphan');
    put(root, 'server/orphan.mjs', '// edited\n'); commit(root, 'edit');
    put(root, 'server/util2.mjs'); // new: nobody could load it yet
    const first = plan(root, { files: ['server/orphan.mjs'], base: 'HEAD~1' });
    assert.match(first.doubt, /server\/orphan\.mjs.*not in the map/);
    assert.equal(first.tests.length, 5);
    rmSync(root, { recursive: true });
});

test('selector: a new file is no doubt (no old test could load it); a document, the map itself, the last-green file are exceptions', () => {
    const root = repo();
    put(root, 'server/brand-new.mjs'); put(root, 'docs/b.md'); put(root, 'README.md', 'x'); put(root, MAP_FILE, stableJson({ ...readMap(root), date: 'another day' })); put(root, GREEN_FILE, 'x');
    const r = plan(root);
    assert.equal(r.doubt, null);
    assert.deepEqual(names(r), ['test/smoke.test.mjs']);
    rmSync(root, { recursive: true });
});

test('selector: a test unknown to the map, or changed since it was recorded, runs by itself', () => {
    const root = repo();
    put(root, 'test/new.test.mjs'); put(root, 'test/box.test.mjs', '// edited test\n');
    const r = plan(root);
    assert.ok(r.tests.includes('test/new.test.mjs'), 'unknown');
    assert.ok(r.tests.includes('test/box.test.mjs'), 'changed after it was recorded');
    assert.ok(!r.tests.includes('test/timers.test.mjs'));
    assert.deepEqual(staleTests(root, readMap(root), ['test/new.test.mjs', 'test/box.test.mjs', 'test/timers.test.mjs']), ['test/new.test.mjs', 'test/box.test.mjs']);
    rmSync(root, { recursive: true });
});

test('selector: the old rules of doubt stay (deploy, selector, package.json beyond its version, many files, --important)', () => {
    const root = repo();
    put(root, 'deploy/x.sh', '# e\n');
    assert.match(plan(root).doubt, /deploy\/x\.sh is shared/);
    git(root, 'checkout', '-q', '--', '.');
    assert.equal(plan(root).doubt, null);
    assert.match(plan(root, { important: true }).doubt, /--important/);
    assert.match(plan(root, { files: Array.from({ length: 41 }, (_, i) => `docs/p${i}.md`) }).doubt, /41 files/);
    assert.match(plan(root, { files: ['package.json'], facts: { depsChanged: true } }).doubt, /package\.json/);
    rmSync(root, { recursive: true });
});

test('selector: web/app.js loaded by every browser test selects the general ones only, the screens are asked with --cat', () => {
    const root = repo();
    const map = readMap(root);
    put(root, 'web/app.js', '// edited\n');
    const r = plan(root);
    assert.equal(r.doubt, null);
    assert.deepEqual(names(r), ['test/smoke.test.mjs'], 'no test whose domain is the page: only the always ones');
    assert.match(r.notes.join(' '), /web\/app\.js.*--cat/);
    assert.ok(plan(root, { extra: ['boitier'] }).tests.includes('e2e/box.e2e.mjs'));
    assert.ok(map);
    rmSync(root, { recursive: true });
});

test('selector: no map yet, or a map older than N commits: the manual classification serves, and says so', () => {
    const none = repo({ map: false });
    put(none, 'server/timers.mjs', '// e\n');
    const r = plan(none);
    assert.equal(r.mode, 'fallback');
    assert.match(r.fallbackWhy, /no map/);
    assert.ok(r.tests.includes('e2e/timers.e2e.mjs'));
    assert.ok(r.tests.includes('e2e/box.e2e.mjs'), 'a test the manual classification does not know runs');
    rmSync(none, { recursive: true });
    const old = repo();
    for (let i = 0; i < MAX_AGE_COMMITS + 1; i++) { put(old, 'docs/a.md', `${i}\n`); commit(old, `n${i}`); }
    const s = mapState(old, readMap(old));
    assert.equal(s.usable, false);
    assert.match(s.reason, new RegExp(`older than ${MAX_AGE_COMMITS} commits`));
    assert.equal(plan(old).mode, 'fallback');
    rmSync(old, { recursive: true });
});

test('selector: no last-green file: the base is origin/next, else the old one (the commit before)', () => {
    const root = repo({ green: false });
    put(root, 'server/boxes.mjs', '// e\n'); commit(root);
    const r = plan(root);
    assert.equal(r.base, 'HEAD~1');
    assert.ok(r.tests.includes('e2e/box.e2e.mjs'));
    rmSync(root, { recursive: true });
});

test('the category of a test: the domain that dominates what it loads, files loaded by most tests set aside', () => {
    const map = { tests: {
        'e2e/a.e2e.mjs': ['server/main.mjs', 'server/boxes.mjs', 'server/boxcast.mjs', 'web/app.js'],
        'e2e/b.e2e.mjs': ['server/main.mjs', 'server/timers.mjs', 'web/app.js'],
        'e2e/c.e2e.mjs': ['server/main.mjs', 'web/app.js', 'web/style.css'],
        'test/d.test.mjs': ['server/boxes.mjs'],
    } };
    const cats = categoriesOf(MANIFEST, map);
    assert.equal(cats['e2e/a.e2e.mjs'], 'boitier');
    assert.equal(cats['e2e/b.e2e.mjs'], 'minuteurs');
    assert.equal(cats['e2e/c.e2e.mjs'], 'web');
    assert.equal(cats['test/d.test.mjs'], 'boitier');
    assert.equal(categoriesOf(MANIFEST, { tests: { 'test/z.test.mjs': ['nothing/known.mjs'] } })['test/z.test.mjs'], 'divers');
});

test('the readable map is generated from the computed map: a section per feature, the tests, their minutes', () => {
    const map = { commit: 'abcdef123', date: '2026-12-23', tests: { 'e2e/a.e2e.mjs': ['server/boxes.mjs'], 'test/b.test.mjs': ['server/boxes.mjs', 'server/timers.mjs'] }, blobs: {}, seconds: { 'e2e/a.e2e.mjs': 125 } };
    const text = renderMapFromCoverage(MANIFEST, map);
    assert.match(text, /## Boîtier vocal/);
    assert.match(text, /\| `e2e\/a\.e2e\.mjs` \| e2e \|.*2\.1 min/);
    assert.match(text, /server\/boxes\.mjs/);
    assert.match(text, /abcdef1/);
    assert.equal(text, renderMapFromCoverage(MANIFEST, map));
});

test('recording a run: the passing tests update their line; last-green moves only for a complete run at 0 failure on a clean tree', () => {
    const root = repo();
    const head = readFileSync(join(root, GREEN_FILE), 'utf8').trim();
    const ok = (t, s) => ({ test: t, status: 0, sources: s, seconds: 1 });
    // partial run: the line changes, the green commit does not
    let out = recordRun(root, [ok('test/box.test.mjs', ['server/boxes.mjs', 'server/new.mjs']), { test: 'test/timers.test.mjs', status: 1, sources: ['zzz'], seconds: 1 }], { full: false });
    let map = readMap(root);
    assert.deepEqual(map.tests['test/box.test.mjs'], ['server/boxes.mjs', 'server/new.mjs']);
    assert.deepEqual(map.tests['test/timers.test.mjs'], ['server/timers.mjs', 'server/util.mjs'], 'a failing test keeps its old line');
    assert.equal(readFileSync(join(root, GREEN_FILE), 'utf8').trim(), head);
    assert.match(out.message, /carte mise à jour, à committer/);
    // a complete run with a failure: no green
    put(root, 'server/boxes.mjs', '// x\n'); commit(root, 'next');
    const head2 = git(root, 'rev-parse', 'HEAD');
    out = recordRun(root, [{ ...ok('test/box.test.mjs', ['a']), status: 1 }], { full: true });
    assert.equal(readFileSync(join(root, GREEN_FILE), 'utf8').trim(), head, 'a red run moves nothing');
    // a complete green run on a dirty tree: no green
    put(root, 'server/boxes.mjs', '// dirty\n');
    out = recordRun(root, [ok('test/box.test.mjs', ['a'])], { full: true });
    assert.equal(readFileSync(join(root, GREEN_FILE), 'utf8').trim(), head, 'a dirty tree is not a commit');
    assert.match(out.message, /arbre sale|dirty/);
    git(root, 'checkout', '-q', '--', 'server/boxes.mjs');
    // the tracked map and last-green files themselves do not make the tree dirty
    out = recordRun(root, [ok('test/box.test.mjs', ['a'])], { full: true });
    assert.equal(readFileSync(join(root, GREEN_FILE), 'utf8').trim(), head2, out.message + git(root, 'status', '--porcelain'));
    map = readMap(root);
    assert.equal(map.commit, head2);
    rmSync(root, { recursive: true });
});

test('running a test for real: its sources are recorded (a tiny test file, a tiny module)', () => {
    const root = mkdtempSync(join(tmpdir(), 'covrun-'));
    put(root, 'server/mod.mjs', 'export const twice = (n) => n * 2;\n');
    put(root, 'server/unused.mjs', 'export const never = () => 1;\n');
    put(root, 'data/note.txt', 'hello');
    put(root, 'test/a.test.mjs', "import { test } from 'node:test';\nimport { twice } from '../server/mod.mjs';\nimport { readFileSync } from 'node:fs';\nimport '../server/unused.mjs';\ntest('x', () => { if (twice(2) !== 4) throw new Error('no'); readFileSync(new URL('../data/note.txt', import.meta.url)); });\n");
    put(root, 'test/b.test.mjs', "import { test } from 'node:test';\ntest('red', () => { throw new Error('red'); });\n");
    const results = runTests(['test/a.test.mjs', 'test/b.test.mjs'], { root });
    assert.equal(results[0].status, 0);
    assert.deepEqual(results[0].sources, ['data/note.txt', 'server/mod.mjs']);
    assert.notEqual(results[1].status, 0);
    assert.ok(results[0].seconds >= 0);
    assert.ok(!existsSync(join(root, MAP_FILE)));
    rmSync(root, { recursive: true });
});

test('the baseline: what every e2e does by starting (the server, the page) is set aside, what a test does beyond it stays', () => {
    const fn = (name, start, count) => ({ functionName: name, ranges: [{ startOffset: start, endOffset: start + 5, count }] });
    const dump = (dir, scripts) => writeFileSync(join(dir, 'coverage-1.json'), JSON.stringify({ result: scripts.map(([f, fns]) => ({ url: `file:///r/${f}`, functions: [fn('', 0, 1), ...fns] })) }));
    const base = mkdtempSync(join(tmpdir(), 'covb-'));
    dump(base, [['server/main.mjs', [fn('start', 10, 1)]], ['server/timers.mjs', [fn('Timers', 10, 1), fn('ring', 40, 0)]], ['server/data.mjs', []]]);
    writeFileSync(join(base, 'reads-1.json'), JSON.stringify(['/r/web/app.js']));
    const baseline = functionKeys({ dir: base, root: '/r' });
    assert.ok(baseline.functions.includes('server/timers.mjs:Timers:10'));
    assert.ok(!baseline.functions.includes('server/timers.mjs:ring:40'), 'a function that did not run is not in it');
    const one = mkdtempSync(join(tmpdir(), 'covb-'));
    dump(one, [['server/main.mjs', [fn('start', 10, 1)]], ['server/timers.mjs', [fn('Timers', 10, 1), fn('ring', 40, 3)]], ['server/data.mjs', []], ['server/other.mjs', [fn('o', 1, 1)]]]);
    writeFileSync(join(one, 'reads-2.json'), JSON.stringify(['/r/web/app.js', '/r/fixtures/x.json']));
    assert.deepEqual(coveredSources({ dir: one, root: '/r', self: 'e2e/t.e2e.mjs' }), ['fixtures/x.json', 'server/data.mjs', 'server/main.mjs', 'server/other.mjs', 'server/timers.mjs', 'web/app.js']);
    assert.deepEqual(coveredSources({ dir: one, root: '/r', self: 'e2e/t.e2e.mjs', baseline }), ['fixtures/x.json', 'server/other.mjs', 'server/timers.mjs']);
    rmSync(base, { recursive: true }); rmSync(one, { recursive: true });
});

test('selector: a static page file (web/**) loaded by every browser test selects the tests of its domain, not all, and is no doubt', () => {
    const root = repo();
    put(root, 'web/timers.js', '// edited\n');
    const r = plan(root);
    assert.equal(r.doubt, null);
    assert.deepEqual(names(r), ['e2e/timers.e2e.mjs', 'test/smoke.test.mjs']);
    assert.match(r.why['e2e/timers.e2e.mjs'].join(' '), /domain minuteurs/);
    rmSync(root, { recursive: true });
});
