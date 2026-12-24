/* THE PRE-PUSH HOOK RUNS ONLY THE E2E A CHANGE NEEDS (24-12, its owner's ask). The e2e are the heavy part (GitHub,
   publish.yml, never runs them); the unit tests take about 4 minutes and stay whole everywhere. So a push to `next`
   runs the quick guards, every unit test (npm test), then only the e2e the selector computes (tools/test-select.mjs on
   the map); a push to `beta`, `main`, a new branch or any other ref runs the whole `npm run check`, as before. No map, a selector in doubt, that cannot decide or stops: the whole suite (units
   included), never nothing. A change of words alone stays as it was (the shapes only).
   The real hook runs here, in a small repository of its own: its tools copied, `npm` a stand-in that writes down what
   it was asked (so the whole suite shows as one line "run check"), and real `node --test` files that note they ran. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZERO = '0'.repeat(40);
const COPIED = ['hooks/pre-push', 'hooks/guard.sh', 'tools/check-ai-names.mjs', 'tools/check-shapes.mjs', 'tools/prepush-select.mjs', 'tools/test-select.mjs', 'tools/test-coverage.mjs'];
const MANIFEST = {
    shared: ['tools/test-select.mjs', 'tools/prepush-select.mjs', 'tools/test-manifest.json', 'tools/test-coverage.mjs', 'hooks/**'],
    wide: [], static: [], always: [], serial: {}, domains: [], features: {},
    ignored: ['**/*.md', 'tools/test-coverage-map.json', 'tools/last-green', '.gitignore'],
};
/* A test file that writes its name down when it runs (and fails when asked to). */
const unit = (name) => `import { test } from 'node:test';\nimport { appendFileSync } from 'node:fs';\n`
    + `test('${name}', () => { appendFileSync(process.env.MARKS, '${name}\\n'); if (process.env.FAIL === '${name}') throw new Error('asked to fail'); });\n`;
const skippedE2e = `import { test } from 'node:test';\nimport { appendFileSync } from 'node:fs';\n`
    + `test('x', { skip: process.env.BROWSER ? false : 'no browser' }, () => { appendFileSync(process.env.MARKS, 'x\\n'); if (process.env.FAIL === 'x') throw new Error('asked to fail'); });\n`
    + `test('pictures', { skip: 'CLAVARIUM_SHOTS is not set' }, () => {});\n`;

function bench(t, { map = true, manifest = JSON.stringify(MANIFEST) } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-prepush-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const repo = join(dir, 'repo');
    const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
    mkdirSync(repo);
    for (const d of ['hooks', 'tools', 'server', 'test', 'e2e', 'node_modules']) mkdirSync(join(repo, d));
    for (const f of COPIED) copyFileSync(join(ROOT, f), join(repo, f));
    for (const f of ['hooks/pre-push', 'hooks/guard.sh']) chmodSync(join(repo, f), 0o755);
    const bin = join(dir, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "npm $*" >> "$NPM_LOG"\nexit 0\n'); chmodSync(join(bin, 'npm'), 0o755);
    writeFileSync(join(dir, 'guard.sh'), '#!/bin/sh\nexit 0\n'); chmodSync(join(dir, 'guard.sh'), 0o755);
    writeFileSync(join(repo, 'tools/test-manifest.json'), manifest);
    writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(repo, 'README.md'), 'words\n');
    writeFileSync(join(repo, 'server/a.mjs'), 'export const a = 1;\n');
    writeFileSync(join(repo, 'server/b.mjs'), 'export const b = 1;\n');
    writeFileSync(join(repo, 'test/a.test.mjs'), unit('a'));
    writeFileSync(join(repo, 'test/b.test.mjs'), unit('b'));
    writeFileSync(join(repo, 'e2e/x.e2e.mjs'), skippedE2e);
    g('init', '-q', '-b', 'next');
    g('config', 'user.name', 'tester'); g('config', 'user.email', '1+tester@users.noreply.github.com');
    g('config', 'clavarium.guard', join(dir, 'guard.sh')); g('config', 'commit.gpgsign', 'false');
    g('add', '-A'); g('commit', '-q', '-m', 'start');
    if (map) {
        const blob = (f) => g('hash-object', f);
        writeFileSync(join(repo, 'tools/test-coverage-map.json'), JSON.stringify({
            tests: { 'test/a.test.mjs': ['server/a.mjs'], 'test/b.test.mjs': ['server/b.mjs'], 'e2e/x.e2e.mjs': ['server/b.mjs'] },
            blobs: { 'test/a.test.mjs': blob('test/a.test.mjs'), 'test/b.test.mjs': blob('test/b.test.mjs'), 'e2e/x.e2e.mjs': blob('e2e/x.e2e.mjs') },
            seconds: {},
        }));
        g('add', '-A'); g('commit', '-q', '-m', 'the map');
    }
    const base = g('rev-parse', 'HEAD');
    const change = (file, text) => { writeFileSync(join(repo, file), text); g('add', '-A'); g('commit', '-q', '-m', `change ${file}`); return g('rev-parse', 'HEAD'); };
    const push = (target, remote, local, env = {}) => {
        const log = join(dir, `npm-${Math.random().toString(36).slice(2)}`);
        const marks = join(dir, `marks-${Math.random().toString(36).slice(2)}`);
        const e = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NPM_LOG: log, MARKS: marks, ...env };
        delete e.NODE_TEST_CONTEXT; delete e.CLAVARIUM_E2E_PLAYWRIGHT; delete e.CLAVARIUM_GUARD;
        const r = spawnSync('bash', ['hooks/pre-push', 'origin', 'https://example.com/r.git'], { cwd: repo, env: e, encoding: 'utf8', input: `refs/heads/x ${local} refs/heads/${target} ${remote}\n` });
        const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);
        return { code: r.status, out: `${r.stdout}${r.stderr}`, npm: lines(log), marks: lines(marks).sort() };
    };
    return { repo, base, change, push };
}
const WHOLE = 'npm run check --silent';

test('a push to next with a map runs the guards, every unit test and the selected e2e only', (t) => {
    const b = bench(t);
    let head = b.change('server/a.mjs', 'export const a = 2;\n');
    let r = b.push('next', b.base, head);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.marks, [], 'no e2e loads server/a.mjs: none ran');
    assert.ok(!r.npm.includes(WHOLE), `the whole suite did not run: ${r.npm.join(' | ')}`);
    assert.ok(r.npm.includes('npm test --silent'), 'every unit test runs (npm test)');
    assert.ok(!r.npm.some((l) => /test:e2e/.test(l)), 'not every e2e');
    for (const c of ['check:hooks', 'check:shapes', 'check:names', 'check:shell', 'check:tests']) assert.ok(r.npm.some((l) => l.includes(`run ${c}`)), `${c} still runs`);
    assert.match(r.out, /selected/i);
    const before = head;
    head = b.change('server/b.mjs', 'export const b = 2;\n');
    r = b.push('next', before, head, { BROWSER: '1' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.marks, ['x'], 'the e2e that loads server/b.mjs ran (the units are npm test, above)');
    assert.ok(r.npm.includes('npm test --silent'));
});

test('a selected e2e that fails refuses the push', (t) => {
    const b = bench(t);
    const head = b.change('server/b.mjs', 'export const b = 2;\n');
    const r = b.push('next', b.base, head, { BROWSER: '1', FAIL: 'x' });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /REFUSED/);
});

test('a push to beta, to main, to another branch or a new branch runs the whole suite', (t) => {
    const b = bench(t);
    const head = b.change('server/a.mjs', 'export const a = 2;\n');
    for (const [target, remote] of [['beta', b.base], ['main', b.base], ['other', b.base], ['next', ZERO]]) {
        const r = b.push(target, remote, head);
        assert.equal(r.code, 0, r.out);
        assert.ok(r.npm.includes(WHOLE), `${target} ${remote.slice(0, 4)}: the whole suite (${r.npm.join(' | ')})`);
        assert.deepEqual(r.marks, [], 'not the selection');
    }
});

test('without a map, or a selector that stops, a push to next runs the whole suite, never nothing', (t) => {
    let b = bench(t, { map: false });
    let head = b.change('server/a.mjs', 'export const a = 2;\n');
    let r = b.push('next', b.base, head);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.npm.includes(WHOLE), r.out);
    assert.match(r.out, /whole suite/i);
    b = bench(t, { manifest: '{ not json' });
    head = b.change('server/a.mjs', 'export const a = 2;\n');
    r = b.push('next', b.base, head);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.npm.includes(WHOLE), r.out);
});

test('the selector in doubt (a shared file changed) runs the whole suite', (t) => {
    const b = bench(t);
    const head = b.change('hooks/pre-push', `${readFileSync(join(b.repo, 'hooks/pre-push'), 'utf8')}# a comment\n`);
    const r = b.push('next', b.base, head);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.npm.includes(WHOLE), r.out);
});

test('a change of words alone is as before: the shapes, no test, on next as on beta', (t) => {
    const b = bench(t);
    const head = b.change('README.md', 'other words\n');
    for (const target of ['next', 'beta']) {
        const r = b.push(target, b.base, head);
        assert.equal(r.code, 0, r.out);
        assert.deepEqual(r.npm, []);
        assert.deepEqual(r.marks, []);
        assert.match(r.out, /words only/);
    }
});

test('selected e2e all skipped (no browser) are said loudly, and refused when strict; a test that skips itself is not', (t) => {
    const b = bench(t);
    const head = b.change('server/b.mjs', 'export const b = 2;\n');
    let r = b.push('next', b.base, head);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.marks, []);
    assert.match(r.out, /every e2e SKIPPED \(2 of 2\)/);
    r = b.push('next', b.base, head, { CLAVARIUM_PREPUSH_E2E_STRICT: '1' });
    assert.equal(r.code, 1, r.out);
    r = b.push('next', b.base, head, { BROWSER: '1', CLAVARIUM_PREPUSH_E2E_STRICT: '1' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.marks, ['x']);
    assert.doesNotMatch(r.out, /every e2e SKIPPED/);
    assert.match(r.out, /1 of 2 e2e test\(s\) skipped by their own condition/);
});
