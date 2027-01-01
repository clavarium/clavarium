/* The size a screen says (touch `view`, pages.mjs) and what the AI reads of it (page_list area, page_describe places): bounds and types,
   signed-in screens only, memory only and gone with the session, ceilings, a short rounded list, and nothing of another conversation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pages } from '../server/pages.mjs';
import { VIEW_LIMITS, checkView } from '../server/pagetemplates.mjs';
import { toolResult } from '../server/pagetools.mjs';

function bench(access = 'account', template = 'focus', on = ['one', 'two']) {
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ now: () => clock.t, authOf: () => 'me' });
    const made = pages.create({ template, access });
    const page = made.page;
    for (const c of on) pages.attach(page.id, c, { share: true });
    const open = () => pages.open(page.id, { request: {}, code: made.code }).session;
    const area = (c = 'one') => pages.listFor(c)[0].frame.area;
    return { clock, pages, page, open, area, tick: (ms) => { clock.t += ms; pages.tick(); } };
}
const view = (extra = {}) => ({ kind: 'view', tab: 'f1', w: 1234, h: 678, scale: 120, ...extra });

test('bounds, types and unknown fields: refused, never cut, never kept', () => {
    const b = bench(); const s = b.open();
    const bad = [{ w: 239 }, { w: 8001 }, { h: 0 }, { w: 1000.5 }, { w: '1000' }, { w: null }, { w: NaN }, { w: Infinity }, { h: [800] }, { scale: 49 }, { scale: 301 }, { scale: '100' }, { extra: 1 }, { tab: 'nope' }, { tab: 5 }, { w: undefined }];
    for (const x of bad) { assert.equal(b.pages.screenEvent(b.page.id, view(x), s).status, 'refused', JSON.stringify(x)); b.tick(1500); }
    assert.equal(checkView({ kind: 'view', tab: 'f1', w: VIEW_LIMITS.min, h: VIEW_LIMITS.max, scale: VIEW_LIMITS.scaleMin }).ok, true, 'the bounds are included');
    assert.equal(b.area(), undefined, 'nothing refused was kept');
    assert.equal(b.pages.screenEvent(b.page.id, view(), s).status, 'shown');
});

test('absent is not zero: no report, no area key; a view without a scale is refused', () => {
    const b = bench(); const s = b.open();
    assert.equal('area' in b.pages.listFor('one')[0].frame, false);
    assert.equal(b.pages.screenEvent(b.page.id, { kind: 'view', tab: 'f1', w: 800, h: 600 }, s).status, 'refused');
    assert.equal(b.area(), undefined);
});

test('rounded to 100 px and 10 %, with an age, and no identity', () => {
    const b = bench(); const s = b.open();
    b.pages.screenEvent(b.page.id, view({ w: 1249, h: 651, scale: 124 }), s);
    b.tick(7000);
    assert.deepEqual(b.area(), [{ w: 1200, h: 700, scale: 120, age_s: 10 }]);
});

test('only a signed-in screen counts: a public screen and a code screen change nothing', () => {
    const pub = bench('none', 'full', ['one']);
    assert.equal(pub.pages.screenEvent(pub.page.id, view()).status, 'refused');
    assert.equal(pub.area(), undefined);
    const code = bench('code', 'full', ['one']); const s = code.open();
    assert.equal(code.pages.screenEvent(code.page.id, view(), s).reason, 'not counted');
    assert.equal(code.area(), undefined);
});

test('one entry per screen and frame, replaced in place; another page\'s or frame\'s size never shows', () => {
    const b = bench(); const s = b.open();
    b.pages.screenEvent(b.page.id, view({ w: 900 }), s); b.tick(1100);
    b.pages.screenEvent(b.page.id, view({ w: 1500 }), s);
    assert.deepEqual(b.area().map((a) => a.w), [1500]);
    b.pages.screenEvent(b.page.id, view({ tab: 'f2', w: 400 }), s);
    assert.deepEqual(b.area('one').map((a) => a.w), [1500]);
    assert.deepEqual(b.area('two').map((a) => a.w), [400]);
});

test('a lost session takes its size with it: revoked, expired', () => {
    const b = bench(); const s = b.open();
    b.pages.screenEvent(b.page.id, view(), s);
    assert.equal(b.area().length, 1);
    b.pages.revoke(b.page.id);
    assert.equal(b.area(), undefined);
    const s1 = b.open(); b.pages.screenEvent(b.page.id, view(), s1);
    b.tick(VIEW_LIMITS.keepMs + 1);
    assert.equal(b.area(), undefined, 'an old size is forgotten');
    const s2 = b.open(); b.pages.screenEvent(b.page.id, view(), s2);
    b.tick(VIEW_LIMITS.keepMs + 1);
    assert.equal(b.area(), undefined);
});

test('ceilings: one view a second per entry, a number of writes per page, entries per page', () => {
    const b = bench('account', 'boxes', ['one']); const s = b.open();
    assert.equal(b.pages.screenEvent(b.page.id, view(), s).status, 'shown');
    assert.equal(b.pages.screenEvent(b.page.id, view({ w: 500 }), s).status, 'limited');
    assert.equal(b.area()[0].w, 1200, 'the limited one was not kept');
    b.tick(VIEW_LIMITS.everyMs + 1);
    assert.equal(b.pages.screenEvent(b.page.id, view({ w: 500 }), s).status, 'shown');
    /* many screens at once: the page takes a number of writes in a window, then says limited; later it takes again */
    const w = bench('account', 'boxes', ['one']); const codes = [];
    for (let i = 0; i < VIEW_LIMITS.perWindow + 5; i++) codes.push(w.pages.screenEvent(w.page.id, view(), w.open()).status);
    assert.equal(codes.filter((x) => x === 'shown').length, VIEW_LIMITS.perWindow);
    assert.equal(codes.at(-1), 'limited');
    w.tick(VIEW_LIMITS.windowMs + 1);
    assert.equal(w.pages.screenEvent(w.page.id, view(), w.open()).status, 'shown');
    assert.equal(w.area().length, VIEW_LIMITS.listMax, 'and the list stays at 4 however many screens');
});

test('the list: 4 screens at most, the most recent first', () => {
    const b = bench('account', 'boxes', ['one']);
    for (let i = 1; i <= 6; i++) { const x = b.open(); b.pages.screenEvent(b.page.id, view({ w: i * 1000 }), x); b.tick(10_000); }
    assert.deepEqual(b.area().map((a) => a.w), [6000, 5000, 4000, 3000]);
    assert.deepEqual(b.area().map((a) => a.age_s), [10, 20, 30, 40]);
});

test('a screen that is sending sizes wakes nobody and writes nothing for the AI', () => {
    const b = bench(); const s = b.open();
    const rev = b.pages.events('one', b.page.id, 0).rev;
    b.pages.screenEvent(b.page.id, view(), s);
    assert.equal(b.pages.events('one', b.page.id, 0).rev, rev);
    assert.equal(b.pages.events('one', b.page.id, 0).refused, 0);
});

test('a zone asked for with page_send zone: free is given, taken is refused in neutral words', () => {
    const b = bench('account', 'focus', ['one', 'two', 'three']);
    b.tick(3000);
    const say = (c, zone) => b.pages.send(c, { html: '<p>x</p>', zone });
    const taken = say('two', 'main');
    assert.equal(taken.status, 'refused');
    assert.equal(taken.reason, 'zone not available');
    assert.ok(!/\b(one|two|three|another|frame)\b/.test(taken.reason));
    assert.equal(say('one', 'rail').reason, 'zone not available', 'the main frame stays while others are shown');
    assert.equal(say('two', 'rail').status, 'shown');
    b.pages.detach(b.page.id, 'one');
    b.tick(3000);
    assert.equal(say('two', 'main').status, 'shown', 'free now');
});

test('page_describe says yes or no for each zone, never who or how many; page_list names no other conversation', async () => {
    const b = bench('account', 'focus', ['one', 'two', 'three']);
    const d = (c) => toolResult(b.pages, c, 'page_describe', { page: b.page.id });
    assert.deepEqual([d('one').places.main, d('one').places.rail], [true, false]);
    assert.deepEqual([d('two').places.main, d('two').places.rail], [false, true]);
    assert.match(d('two').places.about, /not a promise/);
    assert.match(d('two').html.area, /never an authorization/);
    assert.match(d('two').html.area, /rem/);
    const s = b.open();
    b.pages.screenEvent(b.page.id, view({ tab: 'f2' }), s);
    b.pages.screenEvent(b.page.id, view({ tab: 'f3' }), s);
    const mine = JSON.stringify([d('two'), toolResult(b.pages, 'two', 'page_list'), toolResult(b.pages, 'two', 'page_events', { page: b.page.id })]);
    for (const other of ['one', 'three', 'f1', 'f3']) assert.ok(!mine.includes(`"${other}"`), `no ${other}`);
    assert.ok(!mine.includes('Frame 3') && !mine.includes('Frame 1'));
    const full = bench('account', 'full', ['one']);
    assert.equal(toolResult(full.pages, 'one', 'page_describe', { page: full.page.id }).places, undefined, 'only a layout with zones has places');
});
