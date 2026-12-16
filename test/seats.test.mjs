import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Viewers } from '../server/seats.mjs';

test('several screens at one conversation: each leaves alone, the last one is said (16-12)', () => {
    const viewers = new Viewers();
    assert.equal(viewers.join('demo', 'phone'), true, 'the first');
    assert.equal(viewers.join('demo', 'tablet'), false);
    assert.deepEqual(viewers.of('demo'), ['phone', 'tablet']);
    assert.equal(viewers.leave('demo', 'phone'), false, 'the tablet is still there');
    assert.deepEqual(viewers.of('demo'), ['tablet']);
    assert.equal(viewers.leave('demo', 'phone'), false, 'leaving twice is nothing');
    assert.equal(viewers.leave('demo', 'tablet'), true, 'the last');
    assert.equal(viewers.count('demo'), 0);
    assert.equal(viewers.join('other', 'phone'), true, 'conversations do not share screens');
});
