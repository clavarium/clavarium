/* The sizes a touch screen saw while a field was written in: one line of numbers in the journal, at most one each 10 s (02-12). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleSeenSize } from '../server/seen-size.mjs';

const ask = (body, { method = 'POST', origin = true } = {}) => Object.assign(Readable.from([Buffer.from(body)]), { method, headers: origin ? { origin: 'x' } : {} });
const answer = () => { const r = { code: 0, writeHead(c) { r.code = c; return r; }, end() { return r; } }; return r; };

test('numbers only, one line, then quiet for 10 s; a foreign page refused', async () => {
    const lines = []; let t = 100_000;
    const opts = { originOk: (h) => Boolean(h.origin), headers: {}, log: (l) => lines.push(l), now: () => t };
    let r = answer(); await handleSeenSize(ask(JSON.stringify({ inner: 900, vvH: 610.5, kbdH: 290, ua: 'drop me', bad: 'x' })), r, opts);
    assert.equal(r.code, 204);
    assert.deepEqual(lines, ['seen-size inner=900 vvH=610.5 kbdH=290']);
    r = answer(); await handleSeenSize(ask('{"inner":1}'), r, opts); assert.equal(lines.length, 1, 'quiet within 10 s');
    t += 10_000; r = answer(); await handleSeenSize(ask('{"inner":"<script>"}'), r, opts); assert.deepEqual(lines.at(-1), 'seen-size ', 'nothing but numbers');
    r = answer(); await handleSeenSize(ask('{}', { origin: false }), r, opts); assert.equal(r.code, 403);
    r = answer(); await handleSeenSize(ask('x'.repeat(3000)), r, opts); assert.equal(r.code, 413);
});
