/* A button pressed on one screen is "waiting" on every screen of the page, until the conversation changes the frame (done) or
   a while has passed (late). The screens are told the frame's waiting button ids and the time, never the touch's text; a screen
   that may not press (public, read only) starts nothing. Server side: pages.mjs, pagetemplates.mjs (TOUCH_LIMITS). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pages } from '../server/pages.mjs';
import { TOUCH_LIMITS } from '../server/pagetemplates.mjs';
import * as core from '../web/page/page-core.js';

const T0 = 1_800_000_000_000;
const press = (id = 'stop', text = 'secret words of the touch') => ({ kind: 'press', tab: 'f1', id, text });
function bench(options = {}) {
    const clock = { t: T0 };
    const pages = new Pages({ now: () => clock.t, authOf: () => 'me', wake: () => true, ...options });
    const { page } = pages.create({ template: 'full', access: 'account' });
    pages.attach(page.id, 'one');
    const a = pages.open(page.id, { request: {} }).session;
    const b = pages.open(page.id, { request: {} }).session;
    const seenByB = [];
    pages.subscribe(page.id, (m) => seenByB.push(m), b);
    const frameOf = (session) => pages.state(page.id, session).page.frames[0];
    return { clock, pages, page, a, b, seenByB, frameOf };
}

test('the limits are the screen\'s: the same late and keep times in the server and in the page', () => {
    assert.equal(core.WAIT_LATE_MS, TOUCH_LIMITS.waitLateMs);
    assert.equal(core.WAIT_KEEP_MS, TOUCH_LIMITS.waitKeepMs);
    assert.equal(core.DONE_SHOW_MS <= TOUCH_LIMITS.doneKeepMs, true);
});

test('a press on screen A is waiting on screen B at once: the id and the time, never the text', () => {
    const { pages, page, a, b, seenByB, frameOf, clock } = bench();
    assert.deepEqual(frameOf(b).wait ?? [], []);
    assert.equal(pages.screenEvent(page.id, press(), a).status, 'shown');
    assert.deepEqual(frameOf(b).wait, [{ id: 'stop', since: clock.t }]);
    const pushed = seenByB.filter((m) => m.t === 'state').at(-1);
    assert.deepEqual(pushed.page.frames[0].wait, [{ id: 'stop', since: clock.t }], 'B was pushed the state, it did not have to ask');
    assert.ok(!JSON.stringify(seenByB).includes('secret words'), 'the touch\'s text does not travel');
    assert.ok(!JSON.stringify(pages.state(page.id, b)).includes('secret words'));
});

test('the same button is not pressed twice while it waits, on any screen; another button is', () => {
    const { pages, page, a, b } = bench();
    pages.screenEvent(page.id, press('stop'), a);
    const again = pages.screenEvent(page.id, press('stop'), b);
    assert.equal(again.status, 'limited');
    assert.match(again.reason, /waiting/);
    assert.equal(pages.events('one', page.id, 0).events.filter((e) => e.kind === 'press').length, 1, 'the AI was told once');
    assert.equal(pages.screenEvent(page.id, press('other'), b).status, 'shown');
});

test('the conversation changing the frame ends the wait: done on every screen; the same html does not', () => {
    const { pages, page, a, b, frameOf, seenByB, clock } = bench();
    pages.screenEvent(page.id, press(), a);
    clock.t += 3000;
    const html = '<p>first</p>';
    pages.send('one', { page: page.id, html });
    assert.deepEqual(frameOf(b).wait ?? [], [], 'the first content is a change: the wait is over');
    assert.deepEqual(frameOf(b).done, [{ id: 'stop', at: clock.t }]);
    assert.deepEqual(seenByB.filter((m) => m.t === 'state').at(-1).page.frames[0].done, [{ id: 'stop', at: clock.t }]);
    clock.t += TOUCH_LIMITS.doneKeepMs;
    pages.screenEvent(page.id, press(), a);
    clock.t += 3000;
    pages.send('one', { page: page.id, html });
    assert.equal(frameOf(b).wait.length, 1, 'the same content is no answer');
    assert.equal(frameOf(b).done, undefined, 'the last done ages out of the state');
});

test('after the late time the button may be pressed again; after the keep time nothing is said', () => {
    const { pages, page, a, b, frameOf, clock } = bench();
    pages.screenEvent(page.id, press(), a);
    clock.t += TOUCH_LIMITS.waitLateMs - 1;
    assert.equal(pages.screenEvent(page.id, press(), b).status, 'limited');
    clock.t += 1;
    assert.equal(pages.screenEvent(page.id, press(), b).status, 'shown', 'late: it is given back');
    assert.equal(frameOf(a).wait.length, 1, 'one entry per button, the new time');
    assert.equal(frameOf(a).wait[0].since, clock.t);
    clock.t += TOUCH_LIMITS.waitKeepMs;
    assert.equal(frameOf(a).wait, undefined, 'kept no longer');
});

test('a screen that may not press starts nothing on the others: public, read only, a frame it cannot see', () => {
    const open = bench();
    const { page: pub } = open.pages.create({ template: 'full', access: 'none' });
    open.pages.attach(pub.id, 'two', { share: true });
    assert.equal(open.pages.screenEvent(pub.id, { kind: 'press', tab: 'f1', id: 'stop' }, undefined).status, 'refused');
    assert.equal(open.pages.state(pub.id).page.frames[0].wait, undefined, 'a public screen cannot start a wait');
    const writes = new Set();
    const m = bench({ authOf: () => ({ email: 'kid@example.com' }), mayRead: () => true, mayOpen: () => true, mayWrite: (who, c) => writes.has(c) });
    assert.equal(m.pages.screenEvent(m.page.id, press(), m.a).status, 'refused', 'a member who only reads');
    assert.equal(m.frameOf(m.b).wait, undefined, 'nobody else sees a wait');
    assert.equal(m.pages.screenEvent(m.page.id, { kind: 'press', tab: 'f1', id: 'x y' }, m.a).status, 'refused');
    assert.equal(m.pages.screenEvent(m.page.id, { kind: 'press', tab: 'f9', id: 'x' }, m.a).status, 'refused');
    assert.equal(m.frameOf(m.b).wait, undefined, 'a refused touch leaves no trace');
});

test('no more than a few waiting buttons per frame, and a removed frame forgets its waits', () => {
    const { pages, page, a, frameOf, clock } = bench();
    for (let i = 0; i < TOUCH_LIMITS.waitsPerFrame + 3; i++) { clock.t += 1; pages.screenEvent(page.id, press(`b${i}`), a); }
    assert.ok(frameOf(a).wait.length <= TOUCH_LIMITS.waitsPerFrame);
    pages.detach(page.id, 'one');
    pages.attach(page.id, 'one');
    assert.equal(frameOf(a).wait, undefined);
});
