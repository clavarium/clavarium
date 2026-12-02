import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusedPins } from '../tools/check-pins.mjs';

const tried = { 'clavarium-parley': '0.17.107-next.2', 'clavarium-folio': '0.1.0', ws: '^8.18.0', 'clavarium-relay': '0.2.0-beta.1' };

test('on next, a tool may be at a version to try', () => {
    assert.deepEqual(refusedPins(tried, 'next'), []);
});

test('on beta and main, only tools at a version for everybody; other packages are not looked at', () => {
    for (const branch of ['beta', 'main']) {
        const refused = refusedPins(tried, branch);
        assert.equal(refused.length, 1);
        assert.match(refused[0], /^clavarium-parley@0\.17\.107-next\.2: on (beta|main)/);
    }
    assert.deepEqual(refusedPins({ 'clavarium-tether': '0.1.0', 'clavarium-binder': '0.1.66' }, 'beta'), []);
    assert.equal(refusedPins({ 'clavarium-docket': '^0.1.2' }, 'main').length, 1);
});
