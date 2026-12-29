/* The wait a page asks for ("wait up to N ms") is a duration given from outside: it is always between 0 and a ceiling (alerts 2 and 3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { waitOf, CHECK_WAIT_MS, SENDING_WAIT_MS } from '../server/gitkeeper.mjs';

test('waitOf: not a number is the ceiling, below zero is zero, above the ceiling is the ceiling, between is kept', () => {
    assert.equal(waitOf(undefined, 20_000), 20_000);
    assert.equal(waitOf('5', 20_000), 20_000);
    assert.equal(waitOf(NaN, 20_000), 20_000);
    assert.equal(waitOf(Infinity, 20_000), 20_000);
    assert.equal(waitOf(-5, 20_000), 0);
    assert.equal(waitOf(0, 20_000), 0);
    assert.equal(waitOf(1500, 20_000), 1500);
    assert.equal(waitOf(20_000, 20_000), 20_000);
    assert.equal(waitOf(10 ** 12, 20_000), 20_000);
    assert.ok(CHECK_WAIT_MS > 0 && SENDING_WAIT_MS > 0);
});

test('both timers of the keeper take their duration from waitOf', () => {
    const src = readFileSync(new URL('../server/gitkeeper.mjs', import.meta.url), 'utf8');
    assert.match(src, /const ms = waitOf\(wait, CHECK_WAIT_MS\)/);
    assert.match(src, /const ms = waitOf\(body\?\.wait, SENDING_WAIT_MS\)/);
});
