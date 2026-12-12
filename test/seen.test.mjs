/* #507: THE MESSAGE BOX UNDER A TABLET'S KEYBOARD (web/seen.js). The sizes are those the operator's Samsung tablet told
   (Chrome, 880 x 1408 CSS px, split keyboard with a row of tools; the journal's seen-size lines, 11-12): the true height
   seen over its keyboard is 964; Chrome said at times 1012 (its row of tools left out), and at times 1408 -- "no keyboard"
   -- while the keyboard was on the screen, the box then under it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = {};
vm.runInNewContext(readFileSync(new URL('../web/seen.js', import.meta.url), 'utf8'), box);
const { step } = box.clavariumSeen;
const BOX = { id: 'message box' }; const OTHER = { id: 'search' };
/* The tablet's lines, as told: inner, vvH, lines. */
const TOLD = [[1360, 964, 1], [1408, 1012, 1], [1360, 964, 1], [1360, 964, 5], [1408, 1012, 4], [1408, 1012, 5], [1408, 1408, 8], [1408, 1408, 9]];
const run = (samples) => { let st = null; return samples.map((s) => { const r = step(st, s); st = r.state; return r.keep; }); };
const writingIn = (field, [inner, vvH]) => ({ field, writing: true, width: 880, inner, vvH });

test('the tablet\'s sequence: once its keyboard was seen at 964, neither 1012 nor a full 1408 is believed while the box is written in', () => {
    const keep = run(TOLD.map((t) => writingIn(BOX, t)));
    assert.deepEqual(keep, [0, 964, 0, 0, 964, 964, 964, 964]);
});

test('the very first word: a full height before any keyboard is believed (nothing to keep yet)', () => {
    assert.deepEqual(run([writingIn(BOX, [1408, 1408]), writingIn(BOX, [1408, 1012])]), [0, 0]);
});

test('the box left (another field, or none): what was seen is let go; a bigger keyboard is followed at once', () => {
    const keep = run([writingIn(BOX, [1360, 964]), writingIn(BOX, [1408, 1408]), { field: null, writing: false, width: 880, inner: 1408, vvH: 1408 },
        writingIn(OTHER, [1408, 1408]), writingIn(OTHER, [1408, 700]), writingIn(OTHER, [1408, 964])]);
    assert.deepEqual(keep, [0, 964, 0, 0, 0, 700]);
});

test('turned: measured again (the tablet on its side: 832 tall, 477 seen over the keyboard)', () => {
    const keep = run([writingIn(BOX, [1360, 964]), { field: BOX, writing: true, width: 1408, inner: 832, vvH: 477 }, { field: BOX, writing: true, width: 1408, inner: 832, vvH: 832 }]);
    assert.deepEqual(keep, [0, 0, 477]);
});

test('a phone whose browser follows its keyboard (the page resized): nothing kept that the browser did not say; the terminal never concerned', () => {
    /* A page resized by its keyboard (inner follows): 844 then 500, then the keyboard put away by the system -- for the
       terminal (writing false here: app.js hands it so) the full height comes back. */
    assert.deepEqual(run([{ field: BOX, writing: true, width: 390, inner: 844, vvH: 844 }, { field: BOX, writing: true, width: 390, inner: 500, vvH: 500 },
        { field: BOX, writing: true, width: 390, inner: 844, vvH: 844 }]), [0, 0, 0], 'its keyboard put away by the system, the box still focused: the full page back');
    assert.deepEqual(run([{ field: null, writing: false, width: 390, inner: 844, vvH: 500 }, { field: null, writing: false, width: 390, inner: 844, vvH: 844 }]), [0, 0]);
    /* A row of suggestions alone (some 40 px) is no keyboard: nothing kept from it. */
    assert.deepEqual(run([writingIn(BOX, [1408, 1368]), writingIn(BOX, [1408, 1408])]), [0, 0]);
});

/* #523 (12-12, the same tablet): the keyboard put away by its own ↓ key, the box still focused -- the full height said
   then is true. Held to 964 it left a blank under the box. */
test('folded by its own key: a full height that holds a second, untyped, is believed; a key typed then brings the keyboard height back', () => {
    const at = (t, [inner, vvH], typedAt = 0) => ({ ...writingIn(BOX, [inner, vvH]), now: t, typedAt });
    assert.deepEqual(run([at(1000, [1360, 964], 900), at(5000, [1408, 1408], 900), at(5500, [1408, 1408], 900), at(6050, [1408, 1408], 900)]),
        [0, 964, 964, 0], 'held for less than a second: not believed; after it: the whole page back');
    assert.deepEqual(run([at(1000, [1360, 964], 900), at(5000, [1408, 1408], 900), at(6050, [1408, 1408], 900), at(7000, [1408, 1408], 6900)]),
        [0, 964, 0, 964], 'a key typed while believed folded: the keyboard was there, its height kept again');
    assert.deepEqual(run([at(1000, [1360, 964], 900), at(5000, [1408, 1408], 900), at(5600, [1408, 1408], 5500), at(6100, [1408, 1408], 5500)]),
        [0, 964, 964, 964], 'typed while the full height was said: the #507 lie, not believed');
    assert.deepEqual(run([at(1000, [1360, 964], 900), at(5000, [1408, 1408], 900), at(6050, [1408, 1408], 900), at(8000, [1360, 964], 900)]),
        [0, 964, 0, 0], 'the box tapped again: the keyboard comes back, followed at once');
});
