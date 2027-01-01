/* The look and the state of a button, drawn by the screen and never written by the frame (page-core.js, page-frame.js, page.css,
   styles/*.css): a style for every <button> of a frame from the variables of the style, a state from the moment of the press
   (sent, late, done, refused) seen on every screen of the page, and a soft change when a frame is replaced. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../web/page/page-core.js';

const css = (name) => readFileSync(new URL(`../web/page/${name}`, import.meta.url), 'utf8');
const T = 1_000_000;

test('the tracker: sent when the server says so, late after 30 seconds, done when the frame changes, and never pressed twice meanwhile', () => {
    const t = core.pressTracker();
    assert.equal(t.view('f1', T), '');
    t.add(1, 'f1', 'stop', T);
    assert.equal(t.view('f1', T), 'wire', 'from the press: sending');
    assert.equal(t.busy('f1', 'stop', T), true);
    assert.equal(t.busy('f1', 'other', T), false, 'another button is free');
    assert.equal(t.busy('f2', 'stop', T), false, 'another frame is free');
    assert.deepEqual(t.ack(1, true, T + 50), { frame: 'f1', id: 'stop' });
    assert.equal(t.ack(1, true, T + 60), null, 'once');
    assert.equal(t.view('f1', T + 50), 'sent');
    assert.equal(t.busy('f1', 'stop', T + 50), true, 'not repeatable while nothing came back');
    assert.deepEqual(t.expire(T + core.WAIT_LATE_MS - 1), []);
    assert.deepEqual(t.expire(T + 50 + core.WAIT_LATE_MS), [{ frame: 'f1', id: 'stop', state: 'late' }]);
    assert.deepEqual(t.expire(T + 60 + core.WAIT_LATE_MS), [], 'said once');
    assert.equal(t.view('f1', T + 60 + core.WAIT_LATE_MS), 'late');
    assert.equal(t.busy('f1', 'stop', T + 60 + core.WAIT_LATE_MS), false, 'late: the button is given back');
    assert.deepEqual(t.changed('f1', T + 40_000), [{ frame: 'f1', id: 'stop' }]);
    assert.equal(t.view('f1', T + 40_000), 'done');
    assert.equal(t.view('f1', T + 40_000 + core.DONE_SHOW_MS), '', 'done is shown a moment, then nothing');
    assert.equal(t.busy('f1', 'stop', T + 40_000), false, 'nothing is waiting any more');
});

test('the tracker: a refusal or no word at all is "refused" for a moment, and a change with nothing waiting says nothing', () => {
    const t = core.pressTracker();
    t.add(1, 'f1', 'a', T);
    assert.deepEqual(t.ack(1, false, T + 10), { frame: 'f1', id: 'a' });
    assert.equal(t.view('f1', T + 10), 'refused');
    assert.equal(t.busy('f1', 'a', T + 10), false);
    assert.equal(t.view('f1', T + 10 + core.REFUSED_SHOW_MS), '');
    t.add(2, 'f1', 'b', T);
    assert.deepEqual(t.expire(T + core.PRESS_ACK_MS), [{ frame: 'f1', id: 'b', state: 'refused' }]);
    assert.equal(t.view('f1', T + core.PRESS_ACK_MS), 'refused');
    assert.deepEqual(core.pressTracker().changed('f1', T), []);
    for (let i = 0; i < 80; i++) t.add(100 + i, 'f1', `x${i}`, T);
    assert.equal(t.busy('f1', 'x0', T), false, 'the oldest goes first: never grows without end');
    assert.equal(t.busy('f1', 'x79', T), true);
});

test('the tracker: what the server says of the frame\'s buttons (another screen pressed) is waiting, late, then done here too', () => {
    const t = core.pressTracker();
    t.remote('f1', [{ id: 'stop', since: T }], [], T);
    assert.equal(t.view('f1', T + 1000), 'sent', 'a screen that did not press sees it');
    assert.equal(t.busy('f1', 'stop', T + 1000), true);
    assert.equal(t.view('f1', T + core.WAIT_LATE_MS), 'late');
    assert.equal(t.busy('f1', 'stop', T + core.WAIT_LATE_MS), false);
    assert.equal(t.view('f1', T + core.WAIT_KEEP_MS), '', 'kept no longer');
    t.remote('f1', [], [{ id: 'stop', at: T + 5000 }], T + 5000);
    assert.equal(t.view('f1', T + 5500), 'done');
    assert.equal(t.view('f1', T + 5000 + core.DONE_SHOW_MS), '');
    /* a done that the server says settles what this screen still held as sent */
    const mine = core.pressTracker();
    mine.add(1, 'f1', 'stop', T); mine.ack(1, true, T + 10);
    mine.remote('f1', [], [{ id: 'stop', at: T + 2000 }], T + 2000);
    assert.equal(mine.view('f1', T + 2100), 'done');
    assert.deepEqual(mine.expire(T + 60_000), [], 'nothing left to say late');
    /* the answer can come a moment before this screen's own ack: still done, not "late" for five minutes */
    const quick = core.pressTracker();
    quick.add(1, 'f1', 'stop', T); quick.ack(1, true, T + 30);
    quick.remote('f1', [], [{ id: 'stop', at: T + 10 }], T + 30);
    assert.deepEqual(quick.expire(T + 60_000), [], 'the press was answered before its ack arrived');
    /* a done from the last round does not end a press that came after it */
    const again = core.pressTracker();
    again.add(1, 'f1', 'stop', T + 2000); again.ack(1, true, T + 2000);
    again.remote('f1', [], [{ id: 'stop', at: T }], T + 2000);
    assert.equal(again.view('f1', T + 2100), 'sent');
    /* times from far in the future are not believed */
    const future = core.pressTracker();
    future.remote('f1', [{ id: 'a', since: T + 3_600_000 }], [{ id: 'a', at: T + 3_600_000 }], T);
    assert.equal(future.view('f1', T + 10 * 60_000), '');
    /* junk from a server is not believed: only short ids and whole numbers */
    const junk = core.pressTracker();
    junk.remote('f1', [{ id: '<b>', since: T }, { id: 'ok', since: 'now' }, null, 7], [{ id: 'x y', at: T }], T);
    assert.equal(junk.view('f1', T), '');
    assert.equal(core.readState({ t: 'state', rev: 1, page: { frames: [] } }).page.frames.length, 0);
});

test('the limits of the screen are the server\'s', async () => {
    const { TOUCH_LIMITS } = await import('../server/pagetemplates.mjs');
    assert.equal(core.WAITS_MAX, TOUCH_LIMITS.waitsPerFrame);
    assert.ok(core.DONE_SHOW_MS <= TOUCH_LIMITS.doneKeepMs, 'the server keeps a done at least as long as the screen shows it');
});

test('the frame\'s button looks come from the style\'s variables, under a rule the frame can override; 48 px at least', () => {
    for (const v of ['button', 'button-text', 'button-radius', 'button-clip', 'button-border']) assert.ok(core.THEME_VARS.includes(v), v);
    const doc = core.buildSrcdoc('<button>Go</button>', { button: '#f90', 'button-text': '#000', 'button-radius': '1.4em .25em .25em 1.4em', 'button-clip': 'polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em)', 'button-border': '0' });
    assert.match(doc, /--button:#f90/);
    assert.match(doc, /--button-clip:polygon\(/, 'a bevel passes the value check');
    assert.match(doc, /:where\(button\)\{[^}]*min-height:48px[^}]*var\(--button/, 'zero specificity: a frame that styles its own button wins');
    assert.match(doc, /:where\(button\)\{[^}]*min-width:48px/);
    assert.match(doc, /:where\(button\)\{[^}]*font-size:max\(20px/, 'never under 20 px');
    assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf(':where(button)'), 'the policy stays first');
});

test('a button that was pressed shows it with a moving edge, a mark and no animation when the person asked for none', () => {
    const doc = core.buildSrcdoc('', {});
    assert.match(doc, /\[data-press\]\[data-state=sent\]\{[^}]*animation:[^}]*pg-wait/, 'sent: an animation');
    assert.match(doc, /\[data-press\]\[data-state=sent\]::after\{content:" \\2026"/, 'sent: dots, not a check mark (the check is for done, drawn by the page)');
    assert.doesNotMatch(doc, /data-state=(sent|late)\]::after\{content:"[^"]*\\2713/);
    assert.match(doc, /@media \(prefers-reduced-motion: reduce\)\{[^]*data-state=sent\]\{[^}]*background-image:none/, 'no frozen half-sweep when motion is off');
    assert.match(doc, /\[data-press\]\[data-state=late\]/, 'late: its own, discreet look');
    assert.match(doc, /\[data-press\]\[data-state=refused\]\{[^}]*outline/, 'refused: as before');
    assert.match(doc, /@media \(prefers-reduced-motion: reduce\)\{[^}]*animation:none/, 'the frame has its own media rule: the page\'s does not reach in');
    assert.ok(doc.indexOf('pg-wait') > 0 && /@keyframes pg-wait/.test(doc));
});

test('the helper in the frame: sent on the click, not again while sent, told late or refused or idle by the page', () => {
    const h = core.PRESS_HELPER;
    assert.ok(h.length < 1400, 'a few lines, not a library');
    assert.ok(!/fetch|XMLHttp|WebSocket|localStorage|cookie|eval|innerHTML/.test(h));
    /* The helper is run against a tiny document: the states come from the page's word. */
    const attrs = new Map(); const timers = [];
    const button = { getAttribute: (k) => attrs.get(k) ?? (k === 'data-press' ? 'stop' : null), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k) };
    const posted = []; const on = {};
    const parent = { postMessage: (m) => posted.push(m) };
    new Function('addEventListener', 'parent', 'document', 'setTimeout', h)((n, f) => { on[n] = f; }, parent, { querySelectorAll: () => [button] }, (f) => timers.push(f));
    const click = () => on.click({ target: { closest: () => button } });
    click(); click();
    assert.equal(posted.length, 1, 'one press, not two');
    assert.equal(attrs.get('data-state'), 'sent');
    on.message({ source: parent, data: { ack: 'stop', state: 'late' } });
    assert.equal(attrs.get('data-state'), 'late');
    click();
    assert.equal(posted.length, 2, 'late: it may be pressed again');
    on.message({ source: parent, data: { ack: 'stop', state: 'refused' } });
    assert.equal(attrs.get('data-state'), 'refused');
    timers.forEach((f) => f());
    assert.equal(attrs.get('data-state'), undefined, 'the refusal fades by itself');
    on.message({ source: {}, data: { ack: 'stop', state: 'late' } });
    assert.equal(attrs.get('data-state'), undefined, 'a word not from the page is not believed');
});

test('every style draws its buttons: a shape of its own, read from variables, and the page shows the wait outside the frame', () => {
    const base = css('page.css');
    for (const v of ['button', 'button-text', 'button-radius', 'button-clip', 'button-border']) assert.match(base, new RegExp(`--${v}:`), `${v} has a default`);
    for (const style of ['lcars', 'cyan', 'cockpit']) {
        const text = css(`styles/${style}.css`);
        assert.match(text, /--button-radius:/, `${style}: a shape`);
    }
    assert.match(css('styles/lcars.css'), /--button-radius:[^;]*\dem \.\d+em/, 'lcars: a pill with one square end');
    assert.match(css('styles/cockpit.css'), /--button-clip:\s*polygon/, 'cockpit: a bevel');
    for (const state of ['wire', 'sent', 'late', 'done', 'refused']) assert.match(base, new RegExp(`\\.pg-frame\\[data-wait="${state}"\\]`), `the page says ${state} itself`);
    assert.match(base, /\.pg-wait\b/);
    assert.match(base, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(base, /\.pg-iframe[^{]*\{[^}]*animation:[^}]*pg-swap|\.pg-iframe\[data-swap\]/, 'a replaced frame comes in softly');
    /* Colour is never the only sign: every state has its own word. */
    for (const w of ['wait_wire', 'wait_sent', 'wait_late', 'wait_done', 'wait_refused']) assert.ok(core.WORDS[w], w);
});

test('the tabs component the AI may paste: inside the frame\'s CSP and size, sends nothing, switches by itself, buttons are real buttons', async () => {
    const { TABS_COMPONENT, describeTemplate, LIMITS } = await import('../server/pagetemplates.mjs');
    assert.ok(Buffer.byteLength(TABS_COMPONENT) < 2500, 'short, far under the 64 KB of a frame');
    assert.ok(Buffer.byteLength(TABS_COMPONENT) < LIMITS.htmlBytes);
    assert.equal(describeTemplate('tabs', 'X').html.tabsExample, TABS_COMPONENT, 'page_describe hands it over');
    assert.match(describeTemplate('full', 'X').html.tabs, /nothing is sent/);
    assert.doesNotMatch(TABS_COMPONENT, /data-press|postMessage|\bparent\b|fetch|XMLHttp|WebSocket|localStorage|sessionStorage|cookie|eval|import|https?:|src=|href=|url\(|@import|<form|<a /, 'no network, no storage, no touch, no link');
    assert.equal((TABS_COMPONENT.match(/<script>/g) ?? []).length, 1);
    assert.doesNotMatch(TABS_COMPONENT.replace(/<script>[\s\S]*<\/script>/, ''), /\son\w+=/, 'no inline handler attribute');
    assert.match(TABS_COMPONENT, /var\(--accent\)/, 'the colours are the style\'s');
    const doc = core.buildSrcdoc(TABS_COMPONENT, {});
    assert.ok(doc.indexOf('Content-Security-Policy') >= 0 && doc.indexOf('Content-Security-Policy') < doc.indexOf('role="tablist"'), 'the policy still comes first');
    assert.ok(doc.length < core.FRAME_HTML_MAX, 'with the screen\'s own part, still small');
    /* Run its script on a tiny document: a click on a tab shows its pane and hides the others. */
    const script = /<script>([\s\S]*)<\/script>/.exec(TABS_COMPONENT)[1];
    const mk = (id) => { const a = new Map([['data-tab', id]]); return { id, hidden: false, getAttribute: (k) => a.get(k), setAttribute: (k, v) => a.set(k, String(v)), attr: a }; };
    const buttons = ['p1', 'p2', 'p3'].map(mk); const panes = Object.fromEntries(['p1', 'p2', 'p3'].map((id) => [id, { hidden: id !== 'p1' }]));
    let onClick;
    const fake = { querySelector: () => ({ addEventListener: (n, f) => { onClick = f; } }), querySelectorAll: () => ({ forEach: (f) => buttons.forEach(f) }), getElementById: (id) => panes[id] };
    new Function('document', script)(fake);
    onClick({ target: { closest: () => buttons[1] } });
    assert.deepEqual(Object.values(panes).map((p) => p.hidden), [true, false, true]);
    assert.deepEqual(buttons.map((b) => b.attr.get('aria-selected')), ['false', 'true', 'false']);
    onClick({ target: { closest: () => null } });
    assert.deepEqual(Object.values(panes).map((p) => p.hidden), [true, false, true], 'a click elsewhere changes nothing');
});
