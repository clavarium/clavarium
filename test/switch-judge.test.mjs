/* THE JUDGE OF THE SWITCH SPEED (e2e/switch-speed.e2e.mjs, 29-12): a switch is fast and nothing else is wrong; one slow
   frame from a loaded machine (103 ms among 24-53 ms, the night run of 29-12) is not a slower switch, a really slower one is. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeSwitches } from '../e2e/switch-judge.mjs';

const runs = (...ms) => ms.map((x, i) => ({ name: ['beta', 'gamma', 'alpha'][i % 3], ms: x, blank: 0, wrong: 0 }));
const NORMAL = [44, 24, 51, 26, 53, 43, 27, 27];

test('the night of 29-12: one 103 ms switch among 24-53 ms ones is a loaded machine, not a slow switch', () => {
    assert.equal(judgeSwitches(runs(44, 24, 51, 103, 26, 53, 43, 27, 27)), '');
});
test('an isolated peak of 130 ms, or 250 ms, among quick ones is still the machine', () => {
    assert.equal(judgeSwitches(runs(...NORMAL, 130)), '');
    assert.equal(judgeSwitches(runs(250, ...NORMAL)), '');
});
test('a simulated load of three lanes: every switch a little slower, still fast', () => {
    assert.equal(judgeSwitches(runs(60, 45, 70, 50, 66, 58, 47, 52, 61)), '');
});
test('control: a really slower switch fails (every one at 150 ms, the far server\'s answer)', () => {
    assert.match(judgeSwitches(runs(...Array(9).fill(150))), /median/);
});
test('control: a third of the switches at 150 ms fails; a very long one (over 300 ms) fails alone', () => {
    assert.notEqual(judgeSwitches(runs(150, 40, 41, 150, 42, 43, 150, 44, 45)), '');
    assert.match(judgeSwitches(runs(...NORMAL, 320)), /percentile|peak/);
});
test('control: a slightly slow median (every switch near 90 ms) fails: fast means fast', () => {
    assert.match(judgeSwitches(runs(...Array(9).fill(90))), /median/);
});
