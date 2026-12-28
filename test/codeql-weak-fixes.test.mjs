/* Four weak CodeQL findings (28-12): prototype keys in json-set, launcher regex length, pasted links, password sampling. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPassword } from '../server/operators.mjs';

const LAUNCH = new URL('../config/launch/', import.meta.url).pathname;

test('json-set: __proto__, constructor and prototype keys are neither followed nor written', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'jset-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
    const r = spawnSync(process.execPath, [join(LAUNCH, 'json-set.mjs'), 'x.json', '{"a":1,"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"prototype":{"p":1}}'], { env: { ...process.env, HOME: dir }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(readFileSync(join(dir, 'x.json'), 'utf8'));
    assert.deepEqual(Object.keys(out), ['a']);
    assert.equal(Object.hasOwn(out, 'constructor'), false);
    assert.equal(Object.hasOwn(out, 'prototype'), false);
    assert.equal(({}).polluted, undefined);
});

test('screen-watch: a pattern longer than 200 signs is no rule', async () => {
    const { rulesOf } = await import('../config/launch/screen-watch.mjs');
    assert.equal(rulesOf([`link:${'a'.repeat(200)}`]).length, 1);
    assert.equal(rulesOf([`link:${'a'.repeat(201)}`]).length, 0);
    assert.equal(rulesOf([`keys:${'a'.repeat(201)}=Enter`]).length, 0);
});

test('pasted links: only http, https, mailto or no scheme; no blank or control sign', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const m = /const safeHref = (.*);\n/.exec(app);
    assert.ok(m, 'safeHref exists');
    const safe = new Function(`return ${m[1]}`)();
    for (const ok of ['https://example.com/a?b=1', 'HTTP://example.com', 'mailto:a@example.com', '/path', '#top', 'page.html', './a/b', '../a', 'a/b:c']) assert.equal(safe(ok), true, ok);
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', 'https://a.com/ b', 'data:text/html,x', 'vbscript:x', 'https://a.com/\u0000', 'file:///etc/passwd', '']) assert.equal(safe(bad), false, JSON.stringify(bad));
    assert.match(app, /tag === 'a'\) \{ const h = c\.getAttribute\('href'\) \?\? ''; return safeHref\(h\)/);
});

test('newPassword: a byte from the biased tail is rejected, never folded in', () => {
    const calls = [];
    const gen = (n) => { calls.push(n); return Buffer.alloc(n, calls.length === 1 ? 255 : 0); };
    const p = newPassword(gen).replace(/-/g, '');
    assert.equal(p.length, 24);
    assert.equal(p, 'a'.repeat(24), 'the 255 bytes (>= 220) are dropped, the zeros give the first sign');
    assert.ok(calls.length >= 2);
    assert.match(newPassword().replace(/-/g, ''), /^[a-km-zA-HJ-NP-Z2-9]{24}$/);
});
