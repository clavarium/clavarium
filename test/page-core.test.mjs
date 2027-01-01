/* The interactive display's pure part (web/page/page-core.js): layout choice, the frame's srcdoc, the signal rules, the frame message
   check, idle return and the reconnection schedule. The page itself is tried in a browser (tools/page-fake-server.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../web/page/page-core.js';
import { readFileSync } from 'node:fs';

const state = (template, frames) => ({ template, style: 'sober', frames });
const f = (id, extra = {}) => ({ id, name: id, html: '<p>x</p>', emitter: id, ...extra });

test('unknown template and style fall back to the defaults', () => {
    assert.equal(core.pickTemplate('nope'), 'full');
    assert.equal(core.pickTemplate('tabs'), 'tabs');
    assert.equal(core.pickStyle(undefined), 'sober');
    assert.equal(core.pickStyle('cockpit'), 'cockpit');
});

test('full shows the first frame only', () => {
    const l = core.layoutOf(state('full', [f('a'), f('b')]));
    assert.equal(l.main.id, 'a');
    assert.deepEqual(l.tabs, []);
});

test('tabs: the active tab is kept when it exists, else the first; names are cut to 20', () => {
    const page = state('tabs', [f('a', { name: 'A'.repeat(30) }), f('b', { hidden: true }), f('c')]);
    assert.equal(core.layoutOf(page, { active: 'c' }).active, 'c');
    assert.equal(core.layoutOf(page, { active: 'gone' }).active, 'a');
    const l = core.layoutOf(page, {});
    assert.equal(l.tabs[0].name.length, 20);
    assert.equal(l.tabs[1].hidden, true);
});

test('boxes: S, M, L span 1, 2, 3 columns, never more than the columns there are', () => {
    const page = state('boxes', [f('a', { size: 'S' }), f('b', { size: 'M' }), f('c', { size: 'L' }), f('d')]);
    assert.deepEqual(core.layoutOf(page, { width: 2560 }).boxes.map((b) => b.span), [1, 2, 3, 1]);
    const phone = core.layoutOf(page, { width: 390 });
    assert.equal(phone.columns, 1);
    assert.deepEqual(phone.boxes.map((b) => b.span), [1, 1, 1, 1]);
    assert.equal(core.layoutOf(page, { width: 800 }).columns, 2);
    assert.equal(core.layoutOf(page, { width: 1100 }).columns, 3);
});

test('focus: one main frame, the rail holds at most four', () => {
    const frames = [f('m', { zone: 'main' }), ...['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => f(id, { zone: 'rail' }))];
    const l = core.layoutOf(state('focus', frames));
    assert.equal(l.main.id, 'm');
    assert.deepEqual(l.rail.map((x) => x.id), ['r1', 'r2', 'r3', 'r4']);
    const noMain = core.layoutOf(state('focus', [f('x', { zone: 'rail' }), f('y', { zone: 'rail' })]));
    assert.equal(noMain.main.id, 'x');
    assert.deepEqual(noMain.rail.map((x) => x.id), ['y']);
});

test('a page with no frame, or frames without an id, gives an empty layout', () => {
    assert.equal(core.layoutOf(state('tabs', [])).main, null);
    assert.equal(core.layoutOf(state('boxes', [{ html: 'x' }, null])).boxes.length, 0);
    assert.equal(core.layoutOf(null).template, 'full');
});

test('srcdoc starts with the CSP meta, then the theme, then the document', () => {
    const doc = core.buildSrcdoc('<h1>Hi</h1>', { bg: '#112233', text: 'white', accent: 'rgb(1, 2, 3)', font: "'Fira Sans', sans-serif" });
    assert.ok(doc.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${core.FRAME_CSP}">`));
    assert.ok(doc.includes('--bg:#112233'));
    assert.ok(doc.includes("--font:'Fira Sans', sans-serif"));
    assert.ok(doc.indexOf('<style>') < doc.indexOf('<h1>Hi</h1>'));
    assert.ok(core.FRAME_CSP.includes("default-src 'none'") && !core.FRAME_CSP.includes('connect-src'));
});

test('a theme value that could close the rule or the tag is dropped', () => {
    const css = core.themeCss({ bg: '#000;}</style><script>x</script>', text: 'red}', accent: '#abc', calm: 'url(http://x/y)' });
    assert.ok(!css.includes('<') && !css.includes('}x') && !css.includes('url'));
    assert.ok(css.includes('--accent:#abc'));
    assert.ok(!css.includes('--bg') && !css.includes('--text'));
});

test('a non-string document gives an empty body, not a crash', () => {
    assert.ok(core.buildSrcdoc(undefined, {}).includes('Content-Security-Policy'));
});

test('signal text is plain, flat and cut to 80 characters', () => {
    assert.equal(core.cleanText('a'.repeat(200)).length, 80);
    assert.equal(core.cleanText('one\u0000two\n\nthree'), 'one two three');
    assert.equal(core.cleanText(42), '');
    assert.equal(Array.from(core.cleanText('\u{1F600}'.repeat(90))).length, 80);
    assert.equal(core.cleanText('<b>x</b>'), '<b>x</b>');
});

test('levels: three, English names understood, the rest refused', () => {
    assert.equal(core.normalizeLevel('URGENT'), 'urgent');
    assert.equal(core.normalizeLevel('warn'), 'attention');
    assert.equal(core.normalizeLevel('alerte'), null);
    assert.equal(core.normalizeLevel('boom'), null);
    assert.equal(core.normalizeLevel(undefined), null);
});

test('a frame message is taken only from its own window, with exactly {signal:[level,text]}', () => {
    assert.deepEqual(core.acceptFrameMessage({ signal: ['info', 'Timer done'] }, true), { level: 'info', text: 'Timer done' });
    assert.equal(core.acceptFrameMessage({ signal: ['info', 'x'] }, false), null);
    assert.equal(core.acceptFrameMessage({ signal: ['info', 'x'], extra: 1 }, true), null);
    assert.equal(core.acceptFrameMessage({ signal: ['info'] }, true), null);
    assert.equal(core.acceptFrameMessage({ signal: ['bad', 'x'] }, true), null);
    assert.equal(core.acceptFrameMessage({ signal: ['info', ''] }, true), null);
    assert.equal(core.acceptFrameMessage({ signal: ['info', 5] }, true), null);
    assert.equal(core.acceptFrameMessage('signal', true), null);
    assert.equal(core.acceptFrameMessage(null, true), null);
    assert.equal(core.acceptFrameMessage([['info', 'x']], true), null);
    assert.equal(core.acceptFrameMessage({ signal: ['info', 'y'.repeat(300)] }, true).text.length, 80);
});

test('expiry: an end time passed is gone, none means it stays', () => {
    assert.equal(core.expired({ until: 1000 }, 1000), true);
    assert.equal(core.expired({ until: 1001 }, 1000), false);
    assert.equal(core.expired({}, 1e12), false);
    assert.equal(core.expired({ until: new Date(5000).toISOString() }, 6000), true);
    assert.equal(core.toMs('not a date'), null);
});

test('the banner shows the most urgent first, the same thing once, and caps the list', () => {
    const now = 1000;
    const signals = [
        { id: 1, level: 'info', text: 'low', emitter: 'A', until: 5000 },
        { id: 2, level: 'urgent', text: 'fire', emitter: 'B', until: 2000 },
        { id: 3, level: 'urgent', text: 'fire', emitter: 'B', until: 2000 },
        { id: 4, level: 'attention', text: 'old', emitter: 'C', until: 900 },
        { id: 5, level: 'nonsense', text: 'x', emitter: 'D', until: 5000 },
        { id: 6, level: 'attention', text: 'mid', emitter: 'E', until: 5000 },
    ];
    const b = core.bannerOf(signals, now);
    assert.equal(b.top.text, 'fire');
    assert.equal(b.top.emitter, 'B');
    assert.equal(b.more, 2);
    assert.deepEqual(b.list.map((s) => s.text), ['fire', 'mid', 'low']);
    const many = Array.from({ length: 20 }, (_, i) => ({ id: i, level: 'info', text: `t${i}`, emitter: 'A', until: 9000 + i }));
    assert.equal(core.liveSignals(many, now).length, core.SIGNAL_CAP);
    assert.equal(core.bannerOf([], now).top, null);
    assert.equal(core.bannerOf('junk', now).more, 0);
});

test('rate: 3 signals a minute from one frame, the window slides', () => {
    let h = [];
    for (let i = 0; i < 3; i += 1) { const r = core.rateAllow(h, 1000 + i); assert.equal(r.ok, true); h = r.history; }
    assert.equal(core.rateAllow(h, 1010).ok, false);
    assert.equal(core.rateAllow(h, 1000 + 60000).ok, true);
});

test('idle return: only when away from home for long enough', () => {
    assert.equal(core.shouldGoHome(0, core.IDLE_HOME_MS, false), true);
    assert.equal(core.shouldGoHome(0, core.IDLE_HOME_MS - 1, false), false);
    assert.equal(core.shouldGoHome(0, 1e9, true), false);
});

test('reconnection: doubling delay up to 15 s, polling from the third failure', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(core.retryDelay), [1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    assert.equal(core.usePolling(2), false);
    assert.equal(core.usePolling(3), true);
    assert.equal(core.POLL_MS, 3000);
});

test('page id and state shapes', () => {
    assert.equal(core.pageIdOf('/c/page/abc-123'), 'abc-123');
    assert.equal(core.pageIdOf('/c/page/abc/'), 'abc');
    assert.equal(core.pageIdOf('/c/page/'), null);
    assert.equal(core.pageIdOf('/c/page/a/b'), null);
    assert.equal(core.pageIdOf('/other'), null);
    const s = core.readState({ t: 'state', rev: 4, name: 'Lantern', page: { title: 'T', template: 'tabs', frames: [] } });
    assert.equal(s.rev, 4);
    assert.equal(s.name, 'Lantern');
    assert.equal(core.readState({ state: { rev: 1, page: {} } }).rev, 1);
    assert.deepEqual(core.readState({ t: 'closed', reason: 'revoked' }), { closed: 'revoked' });
    assert.match(core.say('closedRevoked'), /new code/i, 'a revoked screen says what to do');
    assert.equal(core.readState(null), null);
    assert.equal(core.readState({ rev: 1 }), null);
    assert.equal(core.readState({ rev: 1, access: 'none', page: {} }).access, 'none');
    assert.equal(core.readState({ rev: 1, access: 'weird', page: {} }).access, null);
});

test('the bar has no decoration without information: no numbered codes, no function name', () => {
    assert.equal(core.codeOf, undefined);
    const html = readFileSync(new URL('../web/page/index.html', import.meta.url), 'utf8');
    for (const gone of ['pg-brand', 'pg-code-a', 'pg-tab-code']) assert.ok(!html.includes(gone), gone);
    assert.equal(core.say('publicShort'), 'Read only');
    assert.equal(core.say('public'), 'Public: read only');
});

test('every word of the page is short', () => {
    for (const [key, text] of Object.entries(core.WORDS)) assert.ok(text.length <= 40, `${key} is long`);
});

test('a frame that stopped the page is remembered by its content: marks left by a page that died are quarantined', () => {
    const h = core.frameHash('<script>while(true){}</script>');
    assert.match(h, /^[0-9a-f]{8}$/);
    assert.equal(core.frameHash('<script>while(true){}</script>'), h, 'same content, same hash');
    assert.notEqual(core.frameHash('<script>while(true){} </script>'), h, 'another content, another hash');
    const now = 100_000;
    const marks = [{ h: 'old', t: now - core.FRAME_DEAD_MS - 1, o: 'x' }, { h: 'fresh', t: now - 1000, o: 'y' }];
    const { dead, keep } = core.splitMarks(marks, now);
    assert.deepEqual(dead, ['old'], 'a mark older than the dead age: its page never cleared it');
    assert.deepEqual(keep.map((m) => m.h), ['fresh'], 'a young mark may be another live screen');
    assert.deepEqual(core.splitMarks('garbage', now), { dead: [], keep: [] });
    assert.ok(core.FRAME_GRACE_MS < core.FRAME_DEAD_MS, 'a live page clears its marks before they can look dead');
});
