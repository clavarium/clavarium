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

test('screen-watch: a pattern that can run for ever is no rule; the ones in use stay', async () => {
    const { rulesOf } = await import('../config/launch/screen-watch.mjs');
    for (const bad of ['(a+)+$', '(a*)*b', '(\\w+\\s?)*x', '((a|b)+c)+', '(a{2,})+', '(a)\\1', '(?<n>a)\\k<n>']) assert.equal(rulesOf([`link:${bad}`]).length, 0, bad);
    for (const ok of ['https://(claude\\.ai|claude\\.com)/\\S*oauth\\S*', '(update|updated|installed)[^\\n]{0,80}restart', '((^|\\n)[ ]*Paste code)', '(ab){2,3}', '(a|b)+', '[(+*]+', '\\(a+\\)+', 'https?://\\S+']) assert.equal(rulesOf([`link:${ok}`]).length, 1, ok);
    assert.equal(rulesOf(['link:(unclosed']).length, 0, 'a syntax error is no rule');
    assert.ok(rulesOf(['link:https://a\\.b/\\S+'])[0].re.test('see https://a.b/x'));
});

/* The inline marks of web/app.js (mdInline), run as written there: the slice from escHtml to inlineHtml. */
function inlineMarks() {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const from = app.indexOf('    const escHtml = ');
    const to = app.indexOf('    const inlineHtml = ');
    const safe = /    const safeHref = .*;\n/.exec(app)[0];
    const spanOpen = /    const SPAN_OPEN = .*;\n/.exec(app)[0];
    assert.ok(from > 0 && to > from && safe && spanOpen);
    return new Function(`${safe}${spanOpen}${app.slice(from, to)}\nreturn mdInline;`)();
}

test('typed or pasted marks: a link is written only when its address is safe (live mode too)', () => {
    const md = inlineMarks();
    assert.equal(md('[a](https://example.org/x)', true), '<a href="https://example.org/x">a</a>');
    assert.equal(md('[a](mailto:x@example.org)', true), '<a href="mailto:x@example.org">a</a>');
    assert.equal(md('[a](/page#top)', true), '<a href="/page#top">a</a>');
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd']) {
        const out = md(`[a](${bad})`, true);
        assert.doesNotMatch(out, /<a|href/i, bad);
        assert.match(out, /a/);
    }
    assert.equal(md('[a](https://example.org/x)', false), '<u>a</u>', 'not live: the link is only underlined');
});

test('the paste: a script, a style, a frame, a comment and every on...= handler are taken out before the page is read', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const from = app.indexOf('    const HAZARD_ELEMENTS = ');
    const to = app.indexOf('    /* The marks of what is written in a block');
    assert.ok(from > 0 && to > from, 'stripHtmlHazards exists');
    const strip = new Function(`${app.slice(from, to)}\nreturn stripHtmlHazards;`)();
    assert.equal(strip('<p>a<script>x()</script><b onclick="y()">b</b><!-- c --></p>'), '<p>a<b>b</b></p>');
    assert.equal(strip('<p>a<SCRIPT type=x>x()</SCRIPT >b<style>p{}</style><iframe src=x></iframe><img src=x onerror=alert(1)>c</p>'), '<p>ab<img src=x>c</p>');
    assert.equal(strip('<scr<script>x</script>ipt>alert(1)</script>'), '', 'the leftovers of a split tag go too (several passes)');
    assert.equal(strip('<a href="https://a.b/" onmouseover=\'x()\' title=t>l</a>'), '<a href="https://a.b/" title=t>l</a>');
    assert.equal(strip('<meta charset="utf-8"><b>fort</b> <i>doux</i>'), '<b>fort</b> <i>doux</i>');
    assert.equal(strip(undefined), '');
    assert.match(app, /const html = stripHtmlHazards\(event\.clipboardData\?\.getData\('text\/html'\)\)/);
});
