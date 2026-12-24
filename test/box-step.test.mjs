/* What the sheet of a new box does in the browser, told to the journal: one short line a step, never a secret (24-12). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleBoxStep } from '../server/box-step.mjs';

const ask = (body, { method = 'POST', origin = true } = {}) => Object.assign(Readable.from([Buffer.from(body)]), { method, headers: origin ? { origin: 'x' } : {} });
const answer = () => { const r = { code: 0, writeHead(c) { r.code = c; return r; }, end() { return r; } }; return r; };
const opts = (lines) => ({ originOk: (h) => Boolean(h.origin), headers: {}, log: (l) => lines.push(l) });

test('one line: the step, its milliseconds, its result; only the length of a name', async () => {
    const lines = [];
    const r = answer();
    await handleBoxStep(ask(JSON.stringify({ step: 'wifi-send', ms: 1234.6, result: 'ok', ssid: 6, ua: 'drop me' })), r, opts(lines));
    assert.equal(r.code, 204);
    assert.deepEqual(lines, ['box-step wifi-send 1235 ok ssid=6']);
});

test('nothing but short words and numbers gets in; a foreign page, a big body, a bad method are refused', async () => {
    const lines = [];
    let r = answer(); await handleBoxStep(ask(JSON.stringify({ step: 'find', ms: 5, result: 'ok motdepasse12' })), r, opts(lines));
    assert.equal(r.code, 400); assert.deepEqual(lines, []);
    r = answer(); await handleBoxStep(ask(JSON.stringify({ step: 'Maison', ms: 5, result: 'ok' })), r, opts(lines)); assert.equal(r.code, 400);
    r = answer(); await handleBoxStep(ask('{}', { origin: false }), r, opts(lines)); assert.equal(r.code, 403);
    r = answer(); await handleBoxStep(ask('x'.repeat(3000)), r, opts(lines)); assert.equal(r.code, 413);
    r = answer(); await handleBoxStep(ask('{}', { method: 'GET' }), r, opts(lines)); assert.equal(r.code, 405);
    assert.deepEqual(lines, []);
});
