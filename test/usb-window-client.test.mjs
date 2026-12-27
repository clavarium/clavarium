/* THE USB WINDOW, PAGE SIDE (27-12): the page says yes only inside the window, only to the cable's verbs, once each. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUsbWindow, leftWord } from '../web/usbwindow.js';

const rig = (answers = {}) => {
    const log = { decided: [] };
    let now = 1_000_000;
    const calls = {
        state: async () => answers.state ?? { active: false },
        start: async (m) => ({ active: true, minutes: m, ...(m === 0 ? { untilStopped: true } : { left: m * 60 }), audit: [] }),
        stop: async () => ({ active: false, audit: [] }),
        decide: async (id) => { log.decided.push(id); if (answers.refuse) throw new Error('refused'); return { active: true, left: 600, audit: [] }; },
    };
    const w = createUsbWindow({ calls, now: () => now });
    return { w, log, wait: (s) => { now += s * 1000; } };
};
const asks = [{ id: 'a', verb: 'device.log' }, { id: 'b', verb: 'device.flash' }, { id: 'c', verb: 'mail.send' }, { id: 'd', verb: 'device.talk' }];

test('outside a window nothing is said yes to: the cards stay for a person', async () => {
    const r = rig();
    assert.deepEqual(await r.w.serve(asks), []);
    assert.deepEqual(r.log.decided, []);
});

test('inside the window each call of the cable is said yes to, once; a mail or anything else never', async () => {
    const r = rig();
    await r.w.start(15);
    assert.deepEqual(await r.w.serve(asks), ['a', 'b', 'd']);
    assert.deepEqual(await r.w.serve(asks), ['a', 'b', 'd'], 'a call still waiting is tried once more, no more than that');
    assert.deepEqual(await r.w.serve(asks), [], 'then left to its card: never endless');
    assert.deepEqual(r.log.decided, ['a', 'b', 'd', 'a', 'b', 'd']);
});

test('after Stop, or once the time ran out, nothing is said yes to', async () => {
    const r = rig();
    await r.w.start(15);
    r.wait(15 * 60 + 1);
    assert.equal(r.w.snapshot().active, false, 'ended by itself, counted down here');
    assert.deepEqual(await r.w.serve(asks), []);
    await r.w.start(60); await r.w.stop();
    assert.deepEqual(await r.w.serve(asks), []);
});

test('the countdown, in words; until stopped has none', async () => {
    const r = rig();
    await r.w.start(15);
    assert.equal(r.w.snapshot().left, 900);
    r.wait(60);
    assert.equal(leftWord(r.w.snapshot().left), '14 min');
    assert.equal(leftWord(45), '1 min', 'the last minute is « 1 min », never a count of seconds');
    assert.equal(leftWord(900), '15 min');
    await r.w.start(0);
    assert.equal(r.w.snapshot().left, null);
    assert.equal(r.w.snapshot().untilStopped, true);
});

test('a refused yes leaves the card where it is (no throw)', async () => {
    const r = rig({ refuse: true });
    await r.w.start(15);
    assert.deepEqual(await r.w.serve([{ id: 'a', verb: 'device.log' }]), []);
});
