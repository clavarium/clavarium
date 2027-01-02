/* THE TWO MODES OF A FRAME (fit, scroll) and THE SCREEN THAT UPDATES ITSELF (the build the server serves, the reload guard).
   What needs a browser (no bar appears, the scroll stays, the screen reloads) is in e2e/page-modes.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '../web/page/page-core.js';
import { Pages } from '../server/pages.mjs';
import { TEMPLATE_IDS, checkSend, describeTemplate } from '../server/pagetemplates.mjs';
import { handlePage } from '../server/pagehttp.mjs';
import { toolResult } from '../server/pagetools.mjs';

const THEME = { bg: '#fff', text: '#111', style: 'sober' };

test('mode: every template takes fit or scroll, nothing else, and says it in page_describe', () => {
    for (const id of TEMPLATE_IDS) {
        assert.equal(checkSend(id, { html: 'a', mode: 'scroll' }).clean.mode, 'scroll');
        assert.equal(checkSend(id, { html: 'a', mode: 'fit' }).clean.mode, 'fit');
        assert.equal(checkSend(id, { html: 'a', mode: 'wide' }).ok, false);
        assert.equal(checkSend(id, { html: 'a' }).clean.mode, undefined, 'left out: the frame keeps the one it had');
        const f = describeTemplate(id).send.fields.find((x) => x.name === 'mode');
        assert.deepEqual([f.values, f.default, f.required], [['fit', 'scroll'], 'fit', false]);
        assert.match(f.about, /fit.*no scroll/i);
        assert.match(f.about, /scroll.*position/i);
    }
});

test('mode: kept by the frame, sent in the state, listed for the AI; a send without it keeps it', () => {
    const pages = new Pages({ file: '', exists: () => true });
    const { page } = pages.create({ title: 'M', template: 'full', style: 'sober', access: 'none', share: true });
    pages.attach(page.id, 'one', { share: true });
    const { session } = pages.open(page.id, { request: {} });
    const frame = () => pages.state(page.id, session).page.frames[0];
    assert.equal(frame().mode, undefined, 'never said: the screen reads it as fit');
    assert.equal(toolResult(pages, 'one', 'page_send', { html: '<p>a</p>', mode: 'scroll' }).status, 'shown');
    assert.equal(frame().mode, 'scroll');
    assert.equal(toolResult(pages, 'one', 'page_list').pages[0].frame.mode, 'scroll');
    assert.equal(toolResult(pages, 'one', 'page_send', { html: '<p>b</p>', mode: 'wide' }).status, 'refused');
});

test('mode: a change of mode alone is a visible change (the screen redraws)', () => {
    const t = { n: 1e12 };
    const pages = new Pages({ file: '', exists: () => true, now: () => t.n });
    const { page } = pages.create({ title: 'M2', template: 'full', style: 'sober', access: 'none', share: true });
    pages.attach(page.id, 'one', { share: true });
    const { session } = pages.open(page.id, { request: {} });
    pages.send('one', { html: '<p>a</p>' });
    const rev = pages.state(page.id, session).rev;
    t.n += 3000;
    pages.send('one', { html: '<p>a</p>', mode: 'scroll' });
    assert.ok(pages.state(page.id, session).rev > rev);
});

test('the frame document: fit has no scrollbar and a fitting script, scroll has a steady thin bar and keeps its place', () => {
    const fit = core.buildSrcdoc('<p>x</p>', THEME, { mode: 'fit' });
    const scroll = core.buildSrcdoc('<p>x</p>', THEME, { mode: 'scroll', scroll: 120 });
    const none = core.buildSrcdoc('<p>x</p>', THEME);
    assert.equal(none, core.buildSrcdoc('<p>x</p>', THEME, { mode: 'fit' }), 'no mode: fit');
    assert.ok(fit.includes('html{overflow:hidden}') && fit.includes('html[data-fit-scroll]{overflow-y:auto;scrollbar-gutter:stable'), 'fit never cuts in silence: its fallback is the same steady bar');
    assert.ok(!scroll.includes('data-fit-scroll'));
    assert.ok(scroll.includes('scrollbar-gutter:stable') && scroll.includes('scrollbar-width:thin') && !scroll.includes('overflow:hidden'));
    assert.ok(fit.includes(core.FIT_JS) && !scroll.includes(core.FIT_JS));
    assert.ok(scroll.includes(core.SCROLL_JS) && fit.includes(core.SCROLL_JS), 'both keep and report their place');
    assert.ok(core.FIT_JS.includes('data-fit-scroll'));
    assert.ok(scroll.includes('var RESTORE=120;'));
    for (const bad of [-5, NaN, Infinity, '1;alert(1)', null, {}, 1e12]) assert.ok(core.buildSrcdoc('', THEME, { mode: 'scroll', scroll: bad }).includes('var RESTORE=0;'), `restore ${String(bad)}`);
    for (const doc of [fit, scroll]) {
        assert.ok(doc.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${core.FRAME_CSP}">`));
        assert.equal(doc.split('<script>').length, 2, 'still one script tag');
    }
    for (const js of [core.FIT_JS, core.SCROLL_JS]) for (const bad of ['innerHTML', 'eval(', 'fetch', 'XMLHttp', 'WebSocket', 'localStorage', 'document.write', 'location', '</script']) assert.ok(!js.includes(bad), bad);
    assert.equal(core.pickMode('scroll'), 'scroll');
    for (const odd of [undefined, 'x', 5, '__proto__']) assert.equal(core.pickMode(odd), 'fit');
});

test('the frame says where it is scrolled, and only that, as a plain number', () => {
    const ok = (d) => core.acceptFrameMessage(d, true);
    assert.deepEqual(ok({ scroll: 240 }), { kind: 'scroll', top: 240 });
    assert.deepEqual(ok({ scroll: 12.6 }), { kind: 'scroll', top: 13 });
    for (const bad of [{ scroll: -1 }, { scroll: NaN }, { scroll: '5' }, { scroll: 1e9 }, { scroll: [1] }, { scroll: 1, signal: ['info', 'x'] }]) assert.equal(ok(bad), null, JSON.stringify(bad));
    assert.equal(core.acceptFrameMessage({ scroll: 5 }, false), null);
});

test('the update: the server serves its build, in the shell and in every state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-build-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title></title></head><body>x</body></html>');
    writeFileSync(join(dir, 'page.js'), 'a');
    const pages = new Pages({ file: '', exists: () => true, build: '0.4.1-abc' });
    const { page } = pages.create({ title: 'B', template: 'full', style: 'sober', access: 'none', share: true });
    assert.equal(pages.state(page.id, pages.open(page.id, { request: {} }).session).build, '0.4.1-abc');
    const shell = async (opts, of = pages, id = page.id) => {
        let out = '';
        const res = { writeHead(s, h) { this.h = h; return this; }, end(b) { out = b; } };
        await handlePage({ method: 'GET', url: `/c/page/${id}`, headers: {} }, res, of, { dir, ...opts });
        return { html: out, headers: res.h };
    };
    const a = await shell({ build: 'v1' });
    assert.match(a.html, /<meta name="clavarium-build" content="v1">/);
    assert.equal(a.headers['cache-control'], 'no-cache', 'a reload takes the new shell');
    const bare = new Pages({ file: '', exists: () => true });
    const id2 = bare.create({ title: 'B2', template: 'full', style: 'sober', access: 'none', share: true }).page.id;
    const own = async () => /content="([^"]+)"/.exec((await shell({}, bare, id2)).html.match(/<meta name="clavarium-build"[^>]*>/)[0])[1];
    const h1 = await own();
    writeFileSync(join(dir, 'page.js'), 'b');
    assert.notEqual(await own(), h1, 'without a given build, the files themselves make one (a new template is a new build)');
});

test('readState carries the build, as plain short text', () => {
    assert.equal(core.readState({ rev: 1, build: '0.4.1-x1', page: {} }).build, '0.4.1-x1');
    assert.equal(core.readState({ rev: 1, page: {} }).build, '');
    assert.equal(core.readState({ rev: 1, build: { a: 1 }, page: {} }).build, '');
    assert.ok(core.readState({ rev: 1, build: 'x'.repeat(500), page: {} }).build.length <= 64);
});

test('shouldReload: only when the build changed, once per build, never with a press on the wire', () => {
    const r = (o) => core.shouldReload({ shell: 'a', live: 'b', reloadedFor: '', pending: 0, ...o });
    assert.equal(r({}), true);
    assert.equal(r({ live: 'a' }), false, 'same build: nothing');
    assert.equal(r({ live: '' }), false, 'a server that says nothing');
    assert.equal(r({ shell: '' }), false, 'a shell that knows nothing (the static copies)');
    assert.equal(r({ reloadedFor: 'b' }), false, 'already reloaded for this build: no loop, even if the shell still looks old');
    assert.equal(r({ reloadedFor: 'z' }), true, 'a newer build after that one is a new change');
    assert.equal(r({ pending: 1 }), false, 'a press waiting for its answer');
});

test('a press on the wire is counted as pending', () => {
    const p = core.pressTracker();
    assert.equal(p.pending(), 0);
    p.add(1, 'f', 'stop', 1000);
    assert.equal(p.pending(), 1);
    p.ack(1, true, 1100);
    assert.equal(p.pending(), 0, 'the server has it: the reload may come, the wait is given back by the state');
});

/* ---------- the scale: the person's own setting on their own screen ---------- */
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('scale: steps of 10 % from 70 to 200, 100 by default, a stored word that is not one is 100', () => {
    assert.deepEqual([core.SCALE.min, core.SCALE.max, core.SCALE.step, core.SCALE.def], [70, 200, 10, 100]);
    assert.equal(core.stepScale(100, 1), 110);
    assert.equal(core.stepScale(100, -1), 90);
    assert.equal(core.stepScale(200, 1), 200, 'no more than 200');
    assert.equal(core.stepScale(70, -1), 70, 'no less than 70');
    assert.equal(core.stepScale(105, 1), 110, 'always on a step');
    assert.equal(core.scaleOf('150'), 150);
    for (const odd of [null, undefined, '', 'x', '5', '999', '-3', '1e3', NaN, {}, '125']) assert.equal(core.scaleOf(odd), 100, String(odd));
    assert.equal(core.scaleOf(120), 120);
});

test('scale: the frame reads it as a variable and its base size follows it; a wrong value is not written', () => {
    assert.ok(core.themeCss({ scale: 1.5 }).includes('--scale:1.5'));
    assert.ok(core.themeCss({ scale: '1.5' }).includes('--scale:1.5'));
    for (const bad of [0.1, 9, 'x', '1;}body{display:none', null, undefined, NaN]) assert.ok(!core.themeCss({ scale: bad }).includes('--scale'), String(bad));
    const doc = core.buildSrcdoc('<p>x</p>', { scale: 2 });
    assert.match(doc, /--size:calc\(clamp\([^;]*\) \* var\(--scale,1\)\)/);
    assert.deepEqual(core.THEME_VARS.includes('scale'), false, 'the list of the style\'s variables is the style\'s: the scale is the person\'s');
});

test('scale: the page has its buttons in the settings menu of the header, with short words, and the size of the page follows', () => {
    const html = read('web/page/index.html'); const css = read('web/page/page.css');
    assert.match(html, /id="pg-menu"[^]*id="pg-scale"[^]*id="pg-fullscreen"/);
    for (const id of ['pg-scale-down', 'pg-scale-reset', 'pg-scale-up']) assert.match(html, new RegExp(`id="${id}"`));
    assert.match(css, /font-size:\s*calc\(clamp\([^;]*\)\s*\*\s*var\(--scale,\s*1\)\)/);
    assert.match(css, /#pg-scale button[^{]*\{[^}]*min-height:\s*var\(--touch\)/);
    assert.deepEqual([core.say('scaleDown'), core.say('scaleUp'), core.say('scaleReset')], ['Smaller', 'Larger', 'Reset size']);
});

test('scale: page_describe says it is the person\'s, not the AI\'s', () => {
    const rules = describeTemplate('full').html;
    assert.match(rules.scale, /person/i);
    assert.match(rules.scale, /do not set it/i);
});

test('page_send offers mode in its schema and its words (an AI that reads only the tool list must find it)', async () => {
    const { PAGE_TOOLS } = await import('../server/pagetools.mjs');
    const send = PAGE_TOOLS.find((t) => t.name === 'page_send');
    assert.deepEqual(send.inputSchema.properties.mode.enum, ['fit', 'scroll']);
    assert.match(send.description, /mode/);
    assert.match(send.inputSchema.properties.mode.description, /fit.*scroll/i);
});

test('fit never goes under 60 %: text stays readable and targets touchable; the AI is told that what does not fit is cut', () => {
    assert.equal(core.FIT_MIN, 0.6);
    assert.ok(core.FIT_JS.includes('Math.max(0.6,'));
    assert.match(describeTemplate('full').html.modes, /60 %/);
});

test('a tab\'s alert marker is a shape as well as a colour: a circle, a triangle, a square', () => {
    const css = read('web/page/page.css');
    assert.match(css, /#pg-tabs button\[data-signal="attention"\]::after[^}]*clip-path:\s*polygon/);
    assert.match(css, /#pg-tabs button\[data-signal="urgent"\]::after[^}]*border-radius:\s*0/);
    assert.match(css, /#pg-tabs button\[data-signal="info"\]::after[^}]*border-radius:\s*50%|#pg-tabs button\[data-signal\]::after[^}]*border-radius:\s*50%/);
});

test('page_describe says what fit does when it cannot fit, and how the person\'s size meets it', () => {
    const m = describeTemplate('full').html.modes;
    assert.match(m, /scrolls instead of cutting/);
    assert.match(m, /person's own size is the starting size of fit/);
});
