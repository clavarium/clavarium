/* The mail reader (web/mail-view.js) reads what a stranger wrote: whatever its shape, its time stays
   bounded. Each case below is a long input (40 000 to 100 000 characters) that must be read in under
   200 ms; one that takes longer is stopped at 3 s and counted as that. Run in a vm with a time limit,
   so a regular expression that backs up cannot hang the test itself. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../web/mail-view.js', import.meta.url), 'utf8');
const context = vm.createContext({ TextEncoder, TextDecoder, Uint8Array });
vm.runInContext(code, context);
const LIMIT_MS = 200;
const STOP_MS = 3000;

/* Duration of `expression` (run in the vm, `input` in scope); STOP_MS when stopped by the time limit. */
function duration(expression, input) {
    context.input = input;
    const start = performance.now();
    try { vm.runInContext(expression, context, { timeout: STOP_MS }); } catch (e) { if (!/timed out/i.test(String(e.message))) throw e; return STOP_MS; }
    return performance.now() - start;
}
const eml = (text) => new TextEncoder().encode(text.replace(/\n/g, '\r\n'));
const times = [];
const BODY = 'clavariumMail.parse(input)';

const CASES = [
    ['url( then tabs, no closing parenthesis (sanitize)', 'clavariumMail.sanitize(input)', `<div style="background:url(${'\t'.repeat(60000)}">x</div>`],
    ['many url( in a style block (sanitize)', 'clavariumMail.sanitize(input)', `<style>${'url('.repeat(25000)}</style><p>x</p>`],
    ['many url( then spaces, in a style attribute', 'clavariumMail.sanitize(input)', `<p style="${'url( '.repeat(20000)}">x</p>`],
    ['many url(" in a style block', 'clavariumMail.sanitize(input)', `<style>${'url("a '.repeat(15000)}</style>`],
    ['many @import without end', 'clavariumMail.sanitize(input)', `<style>${'@import a '.repeat(10000)}</style>`],
    ['quoted-printable body, long blanks', BODY, eml(`Content-Type: text/plain\nContent-Transfer-Encoding: quoted-printable\n\nx${' '.repeat(80000)}y`)],
    ['quoted-printable header word, long blanks', BODY, eml(`Subject: =?utf-8?Q?${'a'.repeat(10)}${' '.repeat(80000)}x?=\n\nx`)],
    ['multipart line, long blanks', BODY, eml(`Content-Type: multipart/mixed; boundary=b\n\n--b\n\nx\n${' '.repeat(80000)}y\n--b--`)],
    ['address with a long run of blanks', BODY, eml(`From: ann@example.com${' '.repeat(80000)}x\n\nx`)],
    ['address with a comment, many "("', BODY, eml(`From: ann@example.com${' ('.repeat(40000)}\n\nx`)],
    ['address with many "<"', BODY, eml(`From: ${'<'.repeat(100000)}\n\nx`)],
    ['address with many "<a" and a ">" at the end', BODY, eml(`To: ${'<a'.repeat(50000)}>\n\nx`)],
    ['date with a long run of blanks', BODY, eml(`Date: x${' '.repeat(80000)}y\n\nx`)],
    ['date with many "("', BODY, eml(`Date: ${'( '.repeat(40000)}\n\nx`)],
];

for (const [name, expression, input] of CASES) {
    test(`reading stays fast: ${name}`, () => {
        const ms = duration(expression, input);
        times.push(`${name}: ${ms.toFixed(1)} ms`);
        assert.ok(ms < LIMIT_MS, `${name}: ${ms.toFixed(1)} ms (limit ${LIMIT_MS} ms; ${STOP_MS} = stopped)`);
    });
}

test('the durations, for the record', () => {
    console.log(times.join('\n'));
    assert.ok(times.length > 0);
});
