/* TEST LEVELS (card #736): every test file is classified (category + level), and the selector says which to run
   for a change. A test must never be forgotten. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp, pathMatches, classificationErrors, select, touchedCategories, seconds, discoverTests, loadManifest, kindOf } from '../tools/test-select.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const M = {
    unitSeconds: 100,
    wide: ['web/app.js'],
    categories: {
        box: { feature: 'Boîtier', paths: ['server/box*.mjs', 'web/wake/**'] },
        chat: { feature: 'Chat', paths: ['server/converse.mjs'] },
        web: { feature: 'Web', paths: ['web/app.js', 'web/style.css'] },
    },
    tests: {
        'test/box.test.mjs': ['box', 'always'],
        'test/chat.test.mjs': ['chat', 'always'],
        'e2e/smoke.e2e.mjs': ['web', 'always', 10],
        'e2e/box-a.e2e.mjs': ['box', 'touch', 30],
        'e2e/chat-a.e2e.mjs': ['chat', 'touch', 20],
        'e2e/box-long.e2e.mjs': ['box', 'release', 60],
    },
};
const TESTS = Object.keys(M.tests);

test('a glob: * stays in its folder, ** crosses, a folder name takes all inside', () => {
    assert.equal(globToRegExp('server/box*.mjs').test('server/boxes.mjs'), true);
    assert.equal(globToRegExp('server/box*.mjs').test('server/x/boxes.mjs'), false);
    assert.equal(globToRegExp('web/wake/**').test('web/wake/a/b.js'), true);
    assert.equal(globToRegExp('docs/').test('docs/x/y.html'), true);
    assert.equal(globToRegExp('a.b').test('axb'), false);
    assert.equal(pathMatches(['x/*.js', 'y/'], 'y/z'), true);
});

test('all well classified: no problem', () => {
    assert.deepEqual(classificationErrors(M, TESTS, ['server/boxes.mjs', 'web/wake/a.js', 'server/converse.mjs', 'web/app.js', 'web/style.css']), []);
});

test('a test not classified is an error that names it', () => {
    const errors = classificationErrors(M, [...TESTS, 'e2e/forgotten.e2e.mjs']);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e\/forgotten\.e2e\.mjs.*not classified/);
});

test('a manifest line without a file, an unknown category, an unknown level: each an error', () => {
    assert.match(classificationErrors(M, TESTS.slice(1)).join('\n'), /test\/box\.test\.mjs.*no such test file/);
    const bad = { ...M, tests: { ...M.tests, 'test/box.test.mjs': ['nowhere', 'always'], 'test/chat.test.mjs': ['chat', 'sometimes'] } };
    const text = classificationErrors(bad, TESTS).join('\n');
    assert.match(text, /category "nowhere" does not exist/);
    assert.match(text, /level "sometimes"/);
});

test('a category without path, or whose paths match no file, is an error', () => {
    const none = { ...M, categories: { ...M.categories, empty: { paths: [] } } };
    assert.match(classificationErrors(none, TESTS).join('\n'), /category empty: no source path/);
    const text = classificationErrors(M, TESTS, ['server/boxes.mjs', 'web/app.js', 'web/style.css']).join('\n');
    assert.match(text, /category box: path web\/wake\/\*\* matches no file/);
    assert.match(text, /category chat: path server\/converse\.mjs matches no file/);
});

test('nothing changed: the always tests alone', () => {
    const r = select(M, []);
    assert.deepEqual(r.tests, ['e2e/smoke.e2e.mjs', 'test/box.test.mjs', 'test/chat.test.mjs']);
});

test('a touched component adds the touch tests of its category only, never the release ones', () => {
    const r = select(M, ['server/boxes.mjs']);
    assert.deepEqual(r.tests, ['e2e/box-a.e2e.mjs', 'e2e/smoke.e2e.mjs', 'test/box.test.mjs', 'test/chat.test.mjs']);
    assert.deepEqual(Object.keys(r.touched), ['box']);
    assert.ok(!r.tests.includes('e2e/box-long.e2e.mjs'));
});

test('release: everything, whatever changed', () => {
    assert.deepEqual(select(M, [], { level: 'release' }).tests, [...TESTS].sort());
});

test('level always ignores the diff', () => {
    assert.equal(select(M, ['server/boxes.mjs'], { level: 'always' }).tests.length, 3);
});

test('a category asked by hand, a changed test file, a changed e2e helper', () => {
    assert.ok(select(M, [], { extra: ['chat'] }).tests.includes('e2e/chat-a.e2e.mjs'));
    assert.ok(select(M, ['e2e/chat-a.e2e.mjs']).tests.includes('e2e/chat-a.e2e.mjs'));
    const h = select(M, ['e2e/bench.mjs']);
    assert.ok(h.tests.includes('e2e/chat-a.e2e.mjs') && h.tests.includes('e2e/box-long.e2e.mjs'));
    assert.match(h.notes.join(' '), /helper/);
});

test('a shared file alone: only the general scenarios, and it says so; documents change nothing', () => {
    const r = select(M, ['web/app.js', 'README.md']);
    assert.equal(r.doubt, null);
    assert.match(r.notes.join(' '), /web\/app\.js.*--cat/);
    assert.deepEqual(r.tests, ['e2e/smoke.e2e.mjs', 'test/box.test.mjs', 'test/chat.test.mjs']);
    assert.deepEqual(Object.keys(touchedCategories(M, ['web/style.css'])), ['web']);
});

const ALL = [...TESTS].sort();
const D = { ...M, shared: ['deploy/**', 'tools/test-*.mjs', 'tools/test-manifest.json', ] };

test('doubt: a source no category knows runs everything, and says why in one line', () => {
    const r = select(D, ['server/orphan.mjs']);
    assert.deepEqual(r.tests, ALL);
    assert.match(r.doubt, /server\/orphan\.mjs.*no category/);
});

test('doubt: deploy, the selector, the manifest, run everything', () => {
    for (const f of ['deploy/updater.mjs', 'tools/test-select.mjs', 'tools/test-manifest.json']) {
        const r = select(D, [f]);
        assert.deepEqual(r.tests, ALL, f);
        assert.match(r.doubt, /shared/, f);
    }
});

test('doubt: package.json runs everything only when more than its version changed', () => {
    assert.deepEqual(select(D, ['package.json'], { facts: { depsChanged: false } }).tests.length, 3);
    const r = select(D, ['package.json'], { facts: { depsChanged: true } });
    assert.deepEqual(r.tests, ALL);
    assert.match(r.doubt, /package\.json/);
});

test('doubt: --important, or more than 40 changed files, runs everything', () => {
    assert.match(select(D, ['README.md'], { important: true }).doubt, /--important/);
    assert.deepEqual(select(D, ['README.md'], { important: true }).tests, ALL);
    const many = Array.from({ length: 41 }, (_, i) => `docs/p${i}.html`);
    assert.match(select(D, many).doubt, /41 files/);
    assert.equal(select(D, many.slice(1)).doubt, null);
});

test('doubt: web/app.js with more than 200 lines, or beside more than 3 domains, runs everything', () => {
    assert.equal(select(D, ['web/app.js'], { facts: { appLines: 200 } }).doubt, null);
    const r = select(D, ['web/app.js'], { facts: { appLines: 201 } });
    assert.match(r.doubt, /201 lines/);
    assert.deepEqual(r.tests, ALL);
    const wide = { ...D, categories: { ...D.categories, a: { feature: 'A', paths: ['server/a.mjs'] }, b: { feature: 'B', paths: ['server/b.mjs'] } } };
    assert.equal(select(wide, ['web/app.js', 'server/boxes.mjs', 'server/converse.mjs', 'server/a.mjs']).doubt, null);
    assert.match(select(wide, ['web/app.js', 'server/boxes.mjs', 'server/converse.mjs', 'server/a.mjs', 'server/b.mjs']).doubt, /4 screens or blocks/);
});

test('the level always never doubts', () => {
    assert.equal(select(D, ['server/orphan.mjs'], { level: 'always' }).doubt, null);
});

test('the minutes: the e2e seconds of the list, the unit seconds once', () => {
    assert.deepEqual(seconds(M, select(M, ['server/boxes.mjs']).tests), { unit: 100, e2e: 40 });
    assert.deepEqual(seconds(M, ['e2e/box-a.e2e.mjs']), { unit: 0, e2e: 30 });
});

test('the real repository: every test file is classified, every category reaches a file', () => {
    const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
    assert.deepEqual(classificationErrors(loadManifest(), discoverTests(ROOT), sources), []);
});

test('the real manifest: smoke scenarios are few, the unit tests are all always, nothing is dropped', () => {
    const m = loadManifest();
    const all = Object.entries(m.tests);
    for (const [t, [, level]] of all) if (kindOf(t) === 'unit') assert.equal(level, 'always', t);
    const smoke = all.filter(([t, [, l]]) => kindOf(t) === 'e2e' && l === 'always');
    assert.ok(smoke.length >= 3 && smoke.length <= 10, `${smoke.length} smoke scenarios`);
    const run = select(m, [], { level: 'release' }).tests;
    assert.deepEqual(run, discoverTests(ROOT));
});

test('the selector command: lists files for a given change, and refuses an unknown option', () => {
    const out = execFileSync('node', ['tools/test-select.mjs', '--files', 'server/timers.mjs', '--list'], { cwd: ROOT, encoding: 'utf8' });
    assert.match(out, /e2e\/timers\.e2e\.mjs/);
    assert.match(out, /test\/timers\.test\.mjs/);
    assert.throws(() => execFileSync('node', ['tools/test-select.mjs', '--nope'], { cwd: ROOT, stdio: 'pipe' }));
});

/* THE READABLE MAP (tools/test-map.mjs): generated from the manifest, never written by hand. */
import { renderMap } from '../tools/test-map.mjs';
import { readFileSync } from 'node:fs';

test('the map: a line to doubt, a section per category with its what, sources, tests, level and minutes', () => {
    const m = { ...M, categories: { box: { feature: 'Boîtier', title: 'Le boîtier vocal', paths: ['server/box*.mjs', 'web/wake/**'] }, chat: { feature: 'Chat', title: 'Le chat', paths: ['server/converse.mjs'] }, web: { feature: 'Web', title: 'La page', paths: ['web/app.js'] } } };
    const text = renderMap(m, ['server/boxes.mjs', 'server/boxsources.mjs', 'server/converse.mjs', 'web/app.js']);
    assert.match(text.split('\n').slice(0, 6).join('\n'), /En cas de doute : `npm run test:release` \(tout, environ 1 h\)/);
    assert.match(text, /## Boîtier/);
    assert.match(text, /Ce que c'est : Le boîtier vocal/);
    assert.match(text, /server\/boxes\.mjs/);
    assert.match(text, /\| `e2e\/box-a\.e2e\.mjs` \| e2e \| touch \| 30 s \|/);
    assert.match(text, /\| `test\/box\.test\.mjs` \| unitaire \| always \|/);
    assert.equal(renderMap(m, ['server/boxes.mjs']), renderMap(m, ['server/boxes.mjs']));
});

test('the map: a category without feature is an error of the classification', () => {
    const m = { ...M, categories: { ...M.categories, box: { paths: ['server/box*.mjs'] } } };
    assert.match(classificationErrors(m, TESTS).join('\n'), /category box: no feature/);
});

test('the real map file is up to date with the manifest (npm run check:tests says how to regenerate)', () => {
    const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
    assert.equal(readFileSync(join(ROOT, 'TESTS-MAP.md'), 'utf8'), renderMap(loadManifest(), sources));
});
