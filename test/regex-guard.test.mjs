/* THE GUARD AGAINST A REGULAR EXPRESSION THAT BACKS UP (25-12). A regular expression that tries again
   from every start (quadratic) or in nested ways (cubic) hangs the server or the page when what it reads
   was written by a stranger: a mail, a header, a link, a style. This test
     1. reads each watched file, finds every regular-expression literal in it, and fails when one is not in
        the list below (a new expression: read it, add it with a note on what it reads, and this test then
        runs it on hostile text);
     2. runs every listed expression, with the g flag so every start is tried, on long hostile inputs (blanks,
        tabs, "<", "url(", "(", quotes, "&", backslashes, "=", ")", "@import", unclosed pieces of every kind)
        in a vm with a time limit, and fails when one takes 200 ms or more (or is stopped at 3 s).
   An expression that is slow on such input must be replaced by a scan along the text (web/mail-view.js
   shows how), not excused here: `bounded` below is only for an expression applied to a short, cut piece. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const WATCHED = [
    'web/mail-view.js',
    'server/mailview.mjs', 'server/mailbox.mjs', 'server/mailref.mjs', 'server/imap.mjs',
    'server/linewords.mjs', 'server/files.mjs', 'server/contactview.mjs',
];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/* Every regular-expression literal of a source: [source, flags]. A light reading (strings, templates,
   comments and classes are skipped), enough for this code; a literal it misses is a test of its own below. */
export function literals(src) {
    const found = []; const n = src.length;
    const REGEX_AFTER = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
    /* Code from i; with `nested`, up to the "}" that closes a ${ of a template. Returns where it stopped. */
    function code(start, nested) {
        let i = start; let prev = ''; let depth = 0;
        while (i < n) {
            const c = src[i];
            if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
            if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
            if (c === '"' || c === "'") { for (i++; i < n && src[i] !== c; i++) if (src[i] === '\\') i++; i++; prev = 'x'; continue; }
            if (c === '`') { i = template(i + 1); prev = 'x'; continue; }
            if (nested && c === '{') depth++;
            if (nested && c === '}') { if (depth === 0) return i; depth--; }
            if (c === '/') {
                const word = /([A-Za-z]+)\s*$/.exec(src.slice(Math.max(0, i - 12), i));
                if (REGEX_AFTER.has(prev) || (word && ['return', 'typeof', 'case', 'in', 'of'].includes(word[1]))) {
                    let k = i + 1; let inClass = false;
                    for (; k < n; k++) {
                        if (src[k] === '\\') { k++; continue; }
                        if (src[k] === '\n') break;
                        if (src[k] === '[') inClass = true; else if (src[k] === ']') inClass = false; else if (src[k] === '/' && !inClass) break;
                    }
                    if (src[k] === '/') { let f = k + 1; while (/[a-z]/.test(src[f] ?? '')) f++; found.push([src.slice(i + 1, k), src.slice(k + 1, f)]); i = f; prev = 'x'; continue; }
                }
            }
            if (!/\s/.test(c)) prev = c;
            i++;
        }
        return i;
    }
    /* A template from just after its opening backtick; returns just after its closing one. */
    function template(i) {
        while (i < n) {
            if (src[i] === '\\') i += 2;
            else if (src[i] === '`') return i + 1;
            else if (src[i] === '$' && src[i + 1] === '{') i = code(i + 2, true) + 1;
            else i++;
        }
        return n;
    }
    code(0, false);
    return found;
}

/* Long hostile texts: the shapes that make an expression try again and again. */
const SIZE = 60000;
const HOSTILE = (() => {
    const unit = (s, size) => s.repeat(Math.ceil(size / s.length)).slice(0, size);
    const pieces = [' ', '\t', '<', '>', 'url(', 'url( ', 'url("', "url('a", '(', ')', '( ', '"', "'", '&', '&#', '&amp', '\\', '=', ';', '@import ', '\r\n', '\n', '<a ', '</', '<!--', '-->', '<style', 'a', 'a ', ' a', '=?utf-8?Q?', '--b', '%', '.', ',', ':', '/', '*', '_', '[', ']', '{', '}', '#', '`', '-', '+', '@', 'http://', '0', ' \t'];
    const out = pieces.map((p) => unit(p, SIZE));
    for (const a of pieces) { out.push(unit(`x${a}`, SIZE)); out.push(`${unit(a, SIZE)}x`); out.push(`${a}${unit(' ', SIZE)}${a}`); out.push(`${unit(a, SIZE / 2)}${unit(' ', SIZE / 2)}x`); }
    return [...new Set(out)];
})();

/* Applied to a short piece only, never to what a stranger sent whole: [file, source] -> longest text it meets. */
const BOUNDED = new Map([
    ['server/mailbox.mjs\n-+$', 40], /* the slug of a subject, cut at 40 characters before this */
]);
const TIME_LIMIT_MS = 200;
const STOP_MS = 3000;

/* The expressions watched, per file: [source, flags]. Each is run on every hostile text above. */
function loadWatched() {
    const seen = new Map();
    for (const path of WATCHED) seen.set(path, literals(read(path)));
    return seen;
}

test('the reader of literals finds the expressions of a sample', () => {
    const sample = "const q = `${s.replace(/[\\\\\"<]/g, '')}`; const a = /x+y/g.test(s); const b = s.replace(/[/]a\\/b/i, 'x'); const c = '/not/'; // /nor this/\nconst d = `${/t/.source}`; const e = 6 / 2 / 1; return /z/;";
    assert.deepEqual(literals(sample).map(([s]) => s), ['[\\\\"<]', 'x+y', '[/]a\\/b', 't', 'z']);
});

test('the list of watched files only grows with a reason: each exists and has expressions', () => {
    for (const [path, found] of loadWatched()) assert.ok(found.length > 0, `${path}: no expression found (a file without any leaves the list)`);
});

/* The longest time (ms) of `source` on the hostile texts, with its text: stops at the first over the limit. */
function slowest(source, flags, cap) {
    let re;
    try { re = new RegExp(source, flags.includes('g') ? flags : `${flags}g`); } catch { return null; }
    const context = vm.createContext({ re });
    let worst = { ms: 0, text: '' };
    for (const full of HOSTILE) {
        const text = cap ? full.slice(0, cap) : full;
        context.text = text; re.lastIndex = 0;
        const start = performance.now(); let ms;
        try { vm.runInContext('text.replace(re, "")', context, { timeout: STOP_MS }); ms = performance.now() - start; } catch (e) { if (!/timed out/i.test(String(e.message))) throw e; ms = STOP_MS; }
        if (ms > worst.ms) worst = { ms, text };
        if (ms >= TIME_LIMIT_MS) break;
    }
    return worst;
}

/* How many expressions each watched file holds now. A different number fails: read the new expression (or
   the one that left), make sure it cannot back up, and put the new number here. */
const COUNTS = { 'web/mail-view.js': 55, 'server/mailview.mjs': 25, 'server/mailbox.mjs': 14, 'server/mailref.mjs': 9, 'server/imap.mjs': 5, 'server/linewords.mjs': 1, 'server/files.mjs': 15, 'server/contactview.mjs': 16 };

test('a new regular expression in a watched file is read before it is kept', () => {
    const now = {};
    for (const [path, found] of loadWatched()) now[path] = found.length;
    assert.deepEqual(now, COUNTS, 'a watched file holds more or fewer regular expressions than listed: read the difference, then update COUNTS in this test');
});

test('the guard itself catches an expression that backs up', () => {
    for (const [source, flags] of [['\\s*\\(([^)]*)\\)\\s*$', ''], ['<[^>]*>', 'g']]) {
        const w = slowest(source, flags);
        assert.ok(w.ms >= TIME_LIMIT_MS, `/${source}/${flags} should be caught (${w.ms.toFixed(0)} ms)`);
    }
});

test('every watched expression runs in bounded time on hostile text', () => {
    const slow = []; const top = []; let ran = 0;
    for (const [path, found] of loadWatched()) {
        for (const [source, flags] of found) {
            const w = slowest(source, flags, BOUNDED.get(`${path}\n${source}`));
            if (!w) continue;
            ran++; top.push([w.ms, `${path} /${source}/`]);
            if (w.ms >= TIME_LIMIT_MS) slow.push(`${path}  /${source}/${flags}  ${w.ms.toFixed(0)} ms on ${JSON.stringify(w.text.slice(0, 12))}... (${w.text.length})`);
        }
    }
    console.log(`  ${ran} expressions, each on ${HOSTILE.length} hostile texts; slowest: ${top.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([ms, w]) => `${ms.toFixed(1)} ms ${w}`).join(' | ')}`);
    assert.deepEqual(slow, [], `regular expressions that back up (limit ${TIME_LIMIT_MS} ms):\n${slow.join('\n')}`);
});
