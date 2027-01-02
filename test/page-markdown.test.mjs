/* THE MARKDOWN MINI-ENGINE (web/page/markdown.js): text in, a tree of data out. Nothing here touches a DOM; the browser side is
   e2e/page-markdown.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownParser } from '../web/page/markdown.js';
import { ENGINE_JS } from '../web/page/components.js';

const parse = markdownParser();
const KINDS = new Set(['x', 'b', 'i', 'c', 'u', 'br', 'p', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'q', 'pre', 'hr']);
const walk = (ns, f, d = 0) => ns.forEach((n) => { f(n, d); walk(n.k, f, d + 1); });
const all = (src) => { const a = []; walk(parse(src), (n) => a.push(n)); return a; };
const kinds = (src) => all(src).map((n) => n.t);
const texts = (src) => all(src).filter((n) => n.t === 'x' || n.t === 'c' || n.t === 'u' || n.t === 'pre').map((n) => n.s).join('|');
const depth = (src, kind) => { let m = 0; walk(parse(src), (n, d) => { if (n.t === kind) m = Math.max(m, d); }); return m; };
const count = (src) => all(src).length;

test('each construction makes its node', () => {
    assert.deepEqual(kinds('plain'), ['p', 'x']);
    assert.deepEqual(kinds('a **b** c'), ['p', 'x', 'b', 'x', 'x']);
    assert.deepEqual(kinds('a *b* c'), ['p', 'x', 'i', 'x', 'x']);
    assert.deepEqual(kinds('a `b` c'), ['p', 'x', 'c', 'x']);
    assert.deepEqual(kinds('# T\n## U\n### V'), ['h1', 'x', 'h2', 'x', 'h3', 'x']);
    assert.deepEqual(kinds('#### four'), ['h3', 'x'], 'deeper titles stay the smallest');
    assert.deepEqual(kinds('- a\n- b'), ['ul', 'li', 'x', 'li', 'x']);
    assert.deepEqual(kinds('1. a\n2. b'), ['ol', 'li', 'x', 'li', 'x']);
    assert.equal(parse('3. a\n4. b')[0].s, '3', 'a numbered list keeps its first number');
    assert.deepEqual(kinds('> q'), ['q', 'p', 'x']);
    assert.deepEqual(kinds('a\n\n---\n\nb'), ['p', 'x', 'hr', 'p', 'x']);
    assert.deepEqual(kinds('one\ntwo'), ['p', 'x', 'br', 'x'], 'a line break stays a line break');
    assert.deepEqual(kinds('one\n\ntwo'), ['p', 'x', 'p', 'x']);
    assert.deepEqual(kinds('```\nx < y\n```'), ['pre']);
    assert.equal(texts('```\nx < y\n  z\n```'), 'x < y\n  z');
    assert.deepEqual(kinds('**a *b* c**'), ['p', 'b', 'x', 'i', 'x', 'x']);
    assert.deepEqual(kinds('* a\n* b'), ['ul', 'li', 'x', 'li', 'x']);
    assert.deepEqual(kinds('- a\n  more of a\n- b'), ['ul', 'li', 'x', 'br', 'x', 'li', 'x']);
    assert.deepEqual(kinds(''), []);
    assert.deepEqual(parse(undefined), []);
    assert.deepEqual(parse(42), []);
});

test('a marker with no partner is plain text, a star in a sum is not italic', () => {
    assert.equal(texts('2 * 3 * 4'), '2 * 3 * 4');
    assert.equal(texts('a **b'), 'a **b');
    assert.equal(texts('a `b'), 'a `b');
    assert.equal(texts('[x](y'), '[x](y');
    assert.equal(texts('\\*not\\*'), '*not*');
});

test('no raw HTML: angle brackets and entities are text, and every node is one of the closed kinds', () => {
    for (const src of ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '&lt;b&gt; &amp; &#60;i&#62;', '**<b>x</b>**', '`<script>`', '> <iframe src=x>', '- <style>*{}</style>', '# <svg onload=x>']) {
        const a = all(src);
        for (const n of a) { assert.ok(KINDS.has(n.t), `${src}: ${n.t}`); assert.deepEqual(Object.keys(n).sort(), ['k', 's', 't'], 'a node carries no attribute'); }
    }
    assert.equal(texts('<script>alert(1)</script>'), '<script>alert(1)</script>');
    assert.equal(texts('&lt;b&gt; &amp;'), '&lt;b&gt; &amp;', 'entities are not decoded');
    assert.equal(texts('`<script>`'), '<script>');
});

test('a link is shown as text with its address in brackets, never as a link', () => {
    assert.deepEqual(all('see [the docs](https://example.com/a) now').map((n) => [n.t, n.s]).filter(([t]) => t !== 'p'), [['x', 'see '], ['x', 'the docs'], ['u', ' (https://example.com/a)'], ['x', ' now']]);
    for (const src of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html,<script>1</script>)', '[](javascript:alert(1))', '![img](http://evil.example/p.png)', '[a [b](c)](d)', '<http://auto.example>', '[x]( javascript:alert(1) )']) {
        for (const n of all(src)) assert.ok(KINDS.has(n.t) && !('href' in n) && !('src' in n), src);
    }
    assert.equal(texts('[x](javascript:alert(1))'), 'x| (javascript:alert(1)|)', 'shown as text, and nothing is a link');
    assert.equal(texts('![pic](http://e.example/p.png)'), 'pic| (http://e.example/p.png)', 'an image is its words and its address');
    assert.ok(all('[x](' + 'a'.repeat(500) + ')').find((n) => n.t === 'u').s.length < 90, 'a long address is cut');
    assert.equal(texts('[x](a b c)'), 'x| (abc)', 'no space inside an address');
});

test('control, invisible and direction signs are gone, stacked accents cut', () => {
    assert.equal(texts('a\u0000b\u202ec\u200bd'), 'a b c d');
    assert.equal(texts('e' + '\u0301'.repeat(50)), 'e\u0301\u0301');
    assert.equal(texts('a\tb'), 'a b');
    assert.equal(texts('a\r\nb\rc'), 'a|b|c');
});

test('text indented as it sits in a page keeps its shape', () => {
    assert.deepEqual(kinds('    # T\n\n    - a\n    - b\n'), ['h1', 'x', 'ul', 'li', 'x', 'li', 'x']);
});

test('lists: nesting to three levels, a kind change, a gap', () => {
    assert.equal(depth('- a\n  - b\n    - c', 'ul'), 4, 'three levels: ul > li > ul > li > ul');
    const deep = '- a\n  - b\n    - c\n      - d\n        - e\n          - f';
    assert.equal(depth(deep, 'ul'), 4, 'never deeper than three');
    assert.equal(all(deep).filter((n) => n.t === 'li').length, 6, 'and no item is lost');
    assert.deepEqual(kinds('- a\n1. b'), ['ul', 'li', 'x', 'ol', 'li', 'x']);
    assert.deepEqual(kinds('- a\n\n- b'), ['ul', 'li', 'x', 'li', 'x'], 'one blank line keeps the list');
    assert.deepEqual(kinds('- a\n\n\n\ntext'), ['ul', 'li', 'x', 'p', 'x']);
    assert.deepEqual(kinds('- a\n# T'), ['ul', 'li', 'x', 'h1', 'x']);
});

test('quotes: three levels, then plain', () => {
    assert.equal(depth('> > > > > deep', 'q'), 2, 'at most three quotes deep (0, 1, 2)');
    assert.equal(all('> a\n> b').filter((n) => n.t === 'q').length, 1);
});

test('bounds: 8 KB, 200 nodes, and the cut is said', () => {
    const big = 'word '.repeat(5000);
    const t = parse(big);
    assert.ok(all(big).map((n) => n.s).join('').length <= 8200);
    assert.equal(all(big).at(-1).s, '\u2026', 'a long text ends with a dot line');
    const many = Array.from({ length: 2000 }, (_, i) => `- item ${i}`).join('\n');
    assert.ok(count(many) <= 204, `nodes: ${count(many)}`);
    assert.ok(count('**a** '.repeat(1000)) <= 204);
    assert.equal(count('x'.repeat(100)), 2, 'a small text is not cut');
    assert.ok(t.length > 0);
});

test('hostile shapes end fast and stay small: a megabyte of stars, underscores, brackets, backticks, deep nesting', () => {
    const shapes = ['*', '**', '***', '`', '[', '](', '[](', '![', '\\', '>', '> ', '- ', '  - ', '#', '# ', '1. ', '\n', ' ', '_', '*a ', '[a](', '**a*', '`a``', '- **', '> - # *', '\u0301', '\u{1f600}', '|', '---\n', '```\n'];
    for (const s of shapes) {
        const src = s.repeat(Math.ceil(1e6 / s.length));
        const t0 = performance.now();
        const n = count(src);
        const ms = performance.now() - t0;
        assert.ok(ms < 400, `${JSON.stringify(s)}: ${ms.toFixed(0)} ms`);
        assert.ok(n <= 210, `${JSON.stringify(s)}: ${n} nodes`);
    }
    const nest = '**'.repeat(4000) + 'x' + '**'.repeat(4000);
    let t0 = performance.now(); assert.ok(count(nest) <= 210); assert.ok(performance.now() - t0 < 400, 'nested bold');
    const br = '['.repeat(4000) + 'x' + '](y)'.repeat(4000);
    t0 = performance.now(); assert.ok(count(br) <= 210); assert.ok(performance.now() - t0 < 400, 'nested links');
    const q = '> '.repeat(4000) + 'x';
    t0 = performance.now(); assert.ok(count(q) <= 210); assert.ok(performance.now() - t0 < 400, 'nested quotes');
    const li = Array.from({ length: 4000 }, (_, i) => ' '.repeat(i % 60) + '- x').join('\n');
    t0 = performance.now(); assert.ok(count(li) <= 210); assert.ok(performance.now() - t0 < 400, 'ragged lists');
    for (const src of ['*a*'.repeat(2700), '**a**'.repeat(1600), ('*a ').repeat(2700), '[a](b) '.repeat(1200)]) {
        t0 = performance.now(); count(src); assert.ok(performance.now() - t0 < 400);
    }
});

test('the parser rides inside the engine and stays inside its walls', () => {
    assert.ok(ENGINE_JS.includes('function parse(src)'), 'the frame has it');
    assert.equal(ENGINE_JS.split('<script').length, 1);
    const own = markdownParser.toString();
    for (const bad of ['innerHTML', 'document', 'window', 'fetch', 'eval(', 'Function(', 'location', 'href', 'import(']) assert.ok(!own.includes(bad), bad);
    assert.ok(own.split('\n').length < 140, `small (${own.split('\n').length} lines)`);
});
