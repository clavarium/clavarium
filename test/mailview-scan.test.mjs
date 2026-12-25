/* The scans of server/mailview.mjs (the text of a mail from the mail account) give what the regular
   expressions they replaced gave (25-12): every small string over a small alphabet, then random ones. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripTags, trimLineEnds, looksHtml, attachmentOfText, textOfHtml } from '../server/mailview.mjs';

function every(alphabet, max, check) { let n = 0; const walk = (s) => { check(s); n++; if (s.length < max) for (const c of alphabet) walk(s + c); }; walk(''); return n; }
function randoms(tokens, count, maxTokens, check, seed) {
    let x = seed >>> 0; const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
    for (let n = 0; n < count; n++) { let s = ''; const k = Math.floor(rnd() * maxTokens); for (let i = 0; i < k; i++) s += tokens[Math.floor(rnd() * tokens.length)]; check(s); }
    return count;
}
const same = (a, b, s) => assert.deepEqual(a, b, `differs on ${JSON.stringify(s)}`);

test('tags taken away, blanks before a line end, a text that looks like HTML: as before', () => {
    let n = every(['<', '>', 'a', ' ', '\n'], 7, (s) => same(stripTags(s), s.replace(/<[^>]*>/g, ''), s));
    n += every([' ', '\t', '\n', 'a', '\r'], 7, (s) => same(trimLineEnds(s), s.replace(/[ \t]+\n/g, '\n'), s));
    const OLD = (s) => /<\s*(html|body|div|table|p|br|span|img|a)\b[^>]*>/i.test(s);
    n += every(['<', '>', 'a', 'p', ' ', 'B', '_', '\n'], 6, (s) => same(looksHtml(s), OLD(s), s));
    n += randoms(['<', '>', 'a', 'A', 'br', 'P', 'span', 'abbr', 'img', 'div', ' ', '\n', ' ', '1', '/', 'html', 'Body'], 300000, 14, (s) => same(looksHtml(s), OLD(s), s), 5);
    console.log(`  ${n} strings`);
});

test('an attachment line of the mail text: as before', () => {
    const OLD = (l) => { const m = /^\s*(?:- )?(.*?) \(([^,()]*), ~?(\d+) KB\)\s*$/.exec(l); return m ? [m[1], m[2], m[3]] : null; };
    const NEW = (l) => { const r = attachmentOfText(l); return r ? [r.name, r.type, r.size / 1024] : null; };

    let n = 0;
    const check = (s) => { const o = OLD(s); const w = NEW(s); if (o === null) assert.equal(w, null, JSON.stringify(s)); else if (w === null) assert.equal(o[0].replace(/[\s\u0000-\u001f\u007f]/g, ''), '', `lost ${JSON.stringify(s)}`); else { assert.equal(w[2], Number(o[2]), JSON.stringify(s)); assert.equal(w[0], o[0].replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300), JSON.stringify(s)); } n++; };
    every([' ', '(', ')', ',', 'a', '-', '~', '1', 'K', 'B', '\t'], 5, check);
    randoms([' ', ' (', 'a', 'b.pdf', ', ', 'image/png', '~', '12', ' KB)', '- ', '\t', ' ', ')', '('], 300000, 14, check, 6);
    console.log(`  ${n} strings`);
});

test('HTML made text: the words come out as before', () => {
    assert.equal(textOfHtml('<p>Hello  <b>you</b>   \n  <a href="x">link</a> &amp; more<br>next<!-- c --></p>'), 'Hello you\nlink & more\nnext');
});

test('the "id: ..." that ends a contact note: as before', async () => {
    const { withoutIdLine } = await import('../server/contactview.mjs');
    let n = 0;
    const check = (s) => { same(withoutIdLine(s), s.replace(/\n*id: \S+$/, ''), s); n++; };
    every(['i', 'd', ':', ' ', '\n', 'a', '\t', '\u00a0'], 7, check);
    randoms(['id: ', 'id:', ' ', '\n', 'x', 'id: 7', '\r', 'i', 'd', '\u2028'], 200000, 10, check, 8);
    console.log(`  ${n} strings`);
});

test('comments and script/style blocks taken out of HTML: as before', async () => {
    const { dropComments, dropRawBlocks } = await import('../server/mailview.mjs');
    let n = 0;
    const comments = (s) => { same(dropComments(s), s.replace(/<!--[\s\S]*?-->/g, ''), s); n++; };
    every(['<', '!', '-', '>', 'a', ' '], 9, comments);
    randoms(['<!--', '-->', '<!-->', '--', '>', '<', 'a', '\n', '!'], 200000, 12, comments, 21);
    const OLD = (s) => s.replace(/<\s*(script|style|head|title|template|svg|object|iframe)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
    const blocks = (s) => { same(dropRawBlocks(s), OLD(s), s); n++; };
    every(['<', '>', '/', ' ', 'script', 'STYLE', 'a', 'svg'], 6, blocks);
    every(['<', '>', '/', ' ', 's', 'h', 'e', 'a', 'd', '\n'], 6, blocks);
    randoms(['<', '>', '/', ' ', '\n', 'script', 'Script', 'style', 'head', 'header', 'title', 'template', 'svg', 'object', 'iframe', 'scripts', 'x', ' ', '</', '<script', '</script>', '</style>', '<style>'], 400000, 14, blocks, 22);
    console.log(`  ${n} strings`);
});
