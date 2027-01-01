/* THE INTERACTIVE DISPLAY, END TO END: the real server, a screen that is a headless browser, and
 * conversations that are tool calls (the connector of pagetools.mjs, ctx.agent = conversation:<name>). One bench for the
 * whole file: each scenario is a subtest. CLAVARIUM_SHOTS: where the pictures of the four templates are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { Pages } from '../server/pages.mjs';
import { handlePage, handlePagesApi, attachPages } from '../server/pagehttp.mjs';
import { pagesConnector } from '../server/pagetools.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SIZES = [['wall', { width: 2560, height: 720 }], ['tablet', { width: 1100, height: 800 }], ['phone', { width: 390, height: 844 }]];
const doc = (title, body) => `<style>body{margin:0;padding:12px 18px;background:var(--bg);color:var(--text);font-family:var(--font)}h1{margin:0 0 8px;font-size:28px;color:var(--accent)}p{margin:4px 0;font-size:20px}.big{font-size:64px;font-weight:700;color:var(--accent)}.b{display:inline-block;margin:3px 6px 3px 0;padding:6px 12px;border:2px solid var(--border,var(--accent));border-radius:10px}</style><h1>${title}</h1>${body}`;
const inFrame = (page, id) => page.frameLocator(`.pg-frame[data-id="${id}"] iframe`);

test('interactive display: scenarios on the real server', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const names = [];
    for (const n of ['alpha', 'beta', 'gamma']) names.push(await b.conversation(n));

    await t.test('(a) code page: wrong then right code, two senders, two tabs, a touch changes the tab, the signal is the page\'s own', async () => {
        const p = await b.makePage({ template: 'tabs', access: 'code', title: 'Kitchen', on: ['alpha', 'beta'] });
        assert.match(p.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
        const s = await b.screen({ touch: true });
        await s.page.goto(p.url);
        const field = s.page.locator('#pg-code-input');
        await field.waitFor({ state: 'visible' });
        await field.fill('AAAA-AAAA');
        await s.page.locator('#pg-code-go').click();
        await s.until('wrong code said', async () => s.page.locator('#pg-code-error').isVisible());
        assert.match(await s.page.locator('#pg-code-error').innerText(), /Wrong code/i);
        assert.equal(await s.page.locator('#pg-tabs button').count(), 0, 'no tab before the right code');
        await field.fill(p.code);
        await s.page.locator('#pg-code-go').click();
        await s.until('two tabs', async () => (await s.page.locator('#pg-tabs button').count()) === 2);
        assert.equal(await s.page.locator('#pg-tabs').isVisible(), true);

        const first = await b.send('alpha', { page: p.id, name: 'Alpha', html: doc('Alpha tab', '<p id="who">I am alpha</p>') });
        const second = await b.send('beta', { page: p.id, name: 'Beta', html: doc('Beta tab', '<p id="who">I am beta</p>') });
        assert.deepEqual([first.status, second.status], ['shown', 'hidden'], 'the open tab is shown, the other one stored');
        await s.until('alpha shown', async () => (await inFrame(s.page, 'f1').locator('#who').count()) === 1);
        assert.match(await inFrame(s.page, 'f1').locator('#who').innerText(), /alpha/);
        assert.equal(await s.page.locator('.pg-frame[data-id="f2"] iframe').count(), 0, 'the hidden tab is frozen: no frame loaded');

        await s.page.locator('#pg-tabs button[data-id="f2"]').tap();
        await s.until('beta shown', async () => (await inFrame(s.page, 'f2').locator('#who').count()) === 1);
        assert.match(await inFrame(s.page, 'f2').locator('#who').innerText(), /beta/);
        assert.equal(await s.page.locator('.pg-frame[data-id="f1"] iframe').count(), 0, 'alpha is frozen now');
        assert.equal(b.pages.state(p.id).page.active, 'f2', 'the touch reached the server');

        /* A signal from alpha (its tab is not the open one): the banner is the page's, the emitter is written by the page. */
        const sig = await b.send('alpha', { page: p.id, html: doc('Alpha tab', '<p id="who">I am alpha</p>'), signal: { level: 'urgent', text: 'Oven timer is done' } });
        assert.equal(sig.status, 'hidden');
        await s.until('banner', async () => (await s.page.locator('#pg-signal').getAttribute('data-level')) === 'urgent');
        assert.equal(await s.page.locator('#pg-sig-text').innerText(), 'Oven timer is done');
        assert.equal(await s.page.locator('#pg-sig-from').textContent(), 'Alpha', 'the emitter is the name the page keeps for the frame');
        const where = await s.page.evaluate(() => {
            const banner = document.getElementById('pg-signal').getBoundingClientRect();
            return { inFrame: Boolean(document.getElementById('pg-signal').closest('iframe, .pg-frame')), overlaps: [...document.querySelectorAll('.pg-frame')].some((f) => { const r = f.getBoundingClientRect(); return banner.top < r.bottom && banner.bottom > r.top && banner.left < r.right && banner.right > r.left; }) };
        });
        assert.deepEqual(where, { inFrame: false, overlaps: false }, 'the banner is outside every frame');
        assert.deepEqual(s.errors, []);
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(b) page_events reads the tab change and the signal, and no other frame\'s content', async () => {
        const code = await b.makePage({ template: 'tabs', access: 'code', on: ['alpha', 'beta'] });
        const c = await b.screen();
        await c.page.goto(code.url);
        await c.page.locator('#pg-code-input').fill(code.code);
        await c.page.locator('#pg-code-go').click();
        await c.until('tabs', async () => (await c.page.locator('#pg-tabs button').count()) === 2);
        await c.page.locator('#pg-tabs button[data-id="f2"]').tap();
        await c.until('server knows', async () => b.pages.state(code.id).page.active === 'f2');
        await b.send('beta', { page: code.id, name: 'Beta', html: doc('Secret of beta', '<p>beta-only-content</p>') });
        await b.send('alpha', { page: code.id, name: 'Alpha', html: doc('A', '<p>alpha-content</p>'), signal: { level: 'attention', text: 'Check the door' } });
        const ev = await b.tool('alpha', 'page_events', { page: code.id, since: 0 });
        assert.equal(ev.status, 'ok');
        const kinds = ev.events.map((e) => `${e.kind}${e.kind === 'tab' ? `:${e.active}` : ''}`);
        assert.ok(kinds.includes('tab:false'), `alpha saw its tab hidden: ${kinds}`);
        assert.ok(kinds.includes('signal'), `alpha saw its signal: ${kinds}`);
        assert.ok(kinds.includes('screen'), `alpha saw a screen connect: ${kinds}`);
        assert.ok(ev.events.find((e) => e.kind === 'signal' && e.text === 'Check the door'));
        const later = await b.tool('alpha', 'page_events', { page: code.id, since: ev.rev });
        assert.deepEqual(later.events, [], 'since the last rev: nothing new');
        const other = await b.tool('beta', 'page_events', { page: code.id, since: 0 });
        assert.ok(!JSON.stringify(other.events).includes('Check the door'), 'beta does not read alpha\'s signal');
        assert.ok(!JSON.stringify(ev).includes('beta-only'), 'no content of another frame');
        await c.context.close();
        b.pages.remove(code.id);
    });

    await t.test('(c) the socket cut and back: the last state again; the socket refused: the screen reads by requests', async () => {
        const p = await b.makePage({ template: 'full', access: 'none', on: ['gamma'] });
        const s = await b.screen();
        await s.page.goto(p.url);
        await b.send('gamma', { page: p.id, html: doc('One', '<p id="n">first</p>') });
        await s.until('first shown', async () => (await inFrame(s.page, 'f1').locator('#n').count()) === 1);
        /* Cut now; the next send happens while the screen is away; the screen comes back by itself. */
        await s.page.evaluate(() => { for (const w of window.__sockets) w.close(); });
        await s.until('status says reconnecting', async () => /reconnect/i.test(await s.page.locator('#pg-status').innerText()), 5000).catch(() => {});
        await wait(2100);
        const r = await b.send('gamma', { page: p.id, html: doc('Two', '<p id="n">second</p>') });
        assert.equal(r.status, 'shown');
        await s.until('last state replayed', async () => /second/.test(await inFrame(s.page, 'f1').locator('#n').innerText().catch(() => '')), 12_000);
        assert.equal(await s.page.evaluate(() => window.__sockets.length) >= 2, true, 'a new socket was opened');

        /* Now the socket is refused: three failures, then plain requests every 3 seconds. */
        await s.page.routeWebSocket(/\/ws$/, (ws) => ws.close());
        await s.page.evaluate(() => { for (const w of window.__sockets) w.close(); });
        await wait(2100);
        await b.send('gamma', { page: p.id, html: doc('Three', '<p id="n">third</p>') });
        await s.until('third shown by requests', async () => /third/.test(await inFrame(s.page, 'f1').locator('#n').innerText().catch(() => '')), 25_000);
        assert.equal(await s.page.locator('#pg-status').getAttribute('data-link'), 'poll', 'the link says: requests');
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(d) a conversation deleted: its tab goes, the page moves on', async () => {
        const doomed = await b.conversation('doomed');
        const p = await b.makePage({ template: 'tabs', access: 'none', on: ['alpha', doomed] });
        const s = await b.screen();
        await s.page.goto(p.url);
        await s.until('two tabs', async () => (await s.page.locator('#pg-tabs button').count()) === 2);
        const gone = await b.erase(doomed);
        assert.equal(gone.status, 200, JSON.stringify(gone.body));
        await s.until('one tab left', async () => (await s.page.locator('#pg-tabs button').count()) === 1, 10_000);
        assert.deepEqual(b.pages.view(p.id).frames.map((f) => f.conversation), ['alpha']);
        const ev = await b.tool('alpha', 'page_events', { page: p.id, since: 0 });
        assert.ok(ev.events.length >= 1);
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(i) a touch: the button shows sent at once, the AI waiting in page_events has it, and without a wait the conversation is woken', async () => {
        const p = await b.makePage({ template: 'full', access: 'code', on: ['gamma'] });
        const html = '<style>button{font-size:24px;padding:10px}</style><button id="stop" data-press="stop" data-text="Stop the timer">Stop</button>'
            + '<script>window.__seen=[];new MutationObserver(function(){var b=document.getElementById("stop");window.__seen.push(b.getAttribute("data-state"))}).observe(document.getElementById("stop"),{attributes:true,attributeFilter:["data-state"]})</script>';
        const s = await b.screen({ touch: false });
        await s.page.goto(p.url);
        await s.page.locator('#pg-code-input').fill(p.code);
        await s.page.locator('#pg-code-go').click();
        await b.send('gamma', { page: p.id, html });
        await s.until('the button is drawn', async () => (await inFrame(s.page, 'f1').locator('#stop').count()) === 1);
        const rev = (await b.tool('gamma', 'page_events', { page: p.id, since: 0 })).rev;
        /* The AI waits; the touch is its answer, and it is not woken as well. */
        const waiting = b.tool('gamma', 'page_events', { page: p.id, since: rev, wait: 20 });
        await wait(100);
        const t0 = Date.now();
        await inFrame(s.page, 'f1').locator('#stop').click();
        const got = await waiting;
        const took = Date.now() - t0;
        assert.deepEqual(got.events.map((e) => [e.kind, e.id, e.text, e.important]), [['press', 'stop', 'Stop the timer', true]]);
        assert.ok(took < 3000, `the answer came with the touch (${took} ms)`);
        /* The button stays sent (it does not come back by itself), the screen says so outside the frame, and it is not pressed twice. */
        await s.until('the frame says sent', async () => (await s.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait')) === 'sent');
        assert.equal(await s.page.locator('.pg-frame[data-id="f1"] .pg-wait span').textContent(), 'Sent');
        assert.deepEqual(await inFrame(s.page, 'f1').locator('body').evaluate(() => window.__seen), ['sent']);
        assert.equal(b.pages.counts(p.id).woke, 0, 'a conversation that waits is not woken');
        await inFrame(s.page, 'f1').locator('#stop').click({ force: true });
        await wait(300);
        assert.equal(b.pages.events('gamma', p.id, 0).events.filter((e) => e.kind === 'press').length, 1, 'pressed once, told once');
        /* The conversation answers by changing the frame: done. Then the same touch, no wait: the conversation is woken, once. */
        await b.send('gamma', { page: p.id, html: html.replace('>Stop<', '>Stopped<') });
        await s.until('done', async () => (await s.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait')) === 'done');
        await s.until('the new frame', async () => (await inFrame(s.page, 'f1').locator('#stop').innerText()).startsWith('Stopped'));
        await inFrame(s.page, 'f1').locator('#stop').click();
        await s.until('woken', async () => b.pages.counts(p.id).woke === 1);
        const later = await b.tool('gamma', 'page_events', { page: p.id, since: got.rev });
        assert.deepEqual(later.events.map((e) => e.id), ['stop'], 'what woke it is read in page_events');
        assert.deepEqual(s.errors, []);
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(j) two screens on one page: a press on one is waiting, then done, on the other; the text of the touch stays with the AI', async () => {
        const p = await b.makePage({ template: 'full', access: 'code', on: ['gamma'] });
        const html = '<button data-press="go" data-text="a secret line">Go</button>';
        const open = async () => {
            const s = await b.screen({ touch: false });
            await s.page.goto(p.url);
            await s.page.locator('#pg-code-input').fill(p.code);
            await s.page.locator('#pg-code-go').click();
            return s;
        };
        const one = await open();
        const two = await open();
        await b.send('gamma', { page: p.id, html });
        for (const s of [one, two]) await s.until('the button is drawn', async () => (await inFrame(s.page, 'f1').locator('button').count()) === 1);
        const wait_ = async (s) => s.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait');
        assert.equal(await wait_(two), null, 'nothing waits');
        await inFrame(one.page, 'f1').locator('button').click();
        await two.until('the other screen sees the wait', async () => (await wait_(two)) === 'sent');
        assert.equal(await two.page.locator('.pg-frame[data-id="f1"] .pg-wait span').textContent(), 'Sent');
        /* It is pressed on the other screen too: nothing is sent twice, the button there shows sent. */
        await inFrame(two.page, 'f1').locator('button').click();
        await two.until('that button shows sent', async () => (await inFrame(two.page, 'f1').locator('button').getAttribute('data-state')) === 'sent');
        await wait(300);
        assert.equal(b.pages.events('gamma', p.id, 0).events.filter((e) => e.kind === 'press').length, 1, 'told once');
        await b.send('gamma', { page: p.id, html: '<button data-press="go">Go again</button>' });
        for (const s of [one, two]) await s.until('done on every screen', async () => (await wait_(s)) === 'done');
        for (const s of [one, two]) await s.until('the wait goes', async () => (await wait_(s)) === null, 8000);
        for (const s of [one, two]) { assert.deepEqual(s.errors, []); await s.context.close(); }
        b.pages.remove(p.id);
    });

    await t.test('(k) hostile frame: a public (read only) screen starts no wait on the others; a frame cannot fake done or hide the wait', async () => {
        /* A public page takes no touch: a frame that forges a press is refused, and no other screen ever sees a wait. */
        const pub = await b.makePage({ template: 'full', access: 'none', on: ['gamma'] });
        const forge = '<button id="f" onclick="1">x</button><script>document.getElementById("f").onclick=function(){for(var i=0;i<3;i++)parent.postMessage({press:["forged"+i,"t"]},"*")}</script>';
        await b.send('gamma', { page: pub.id, html: forge });
        const one = await b.screen({ touch: false }); const two = await b.screen({ touch: false });
        for (const s of [one, two]) { await s.page.goto(pub.url); await s.until('drawn', async () => (await inFrame(s.page, 'f1').locator('#f').count()) === 1); }
        await inFrame(one.page, 'f1').locator('#f').click();
        await wait(600);
        assert.equal(await two.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait'), null, 'the other screen sees nothing');
        assert.deepEqual(b.pages.state(pub.id).page.frames[0].wait ?? [], [], 'nothing waits on the server');
        assert.equal(b.pages.events('gamma', pub.id, 0).events.filter((e) => e.kind === 'press').length, 0, 'nothing for the AI');
        for (const s of [one, two]) await s.context.close();
        b.pages.remove(pub.id);
        /* A writable page: a frame that covers the whole screen and forces its own button state cannot hide the wait (drawn by the page,
           outside the frame, above it), and the frame's own html is the only thing that can end it. */
        const p = await b.makePage({ template: 'full', access: 'code', on: ['gamma'] });
        const evil = '<style>html,body{position:fixed;inset:0;z-index:2147483647}[data-press]{all:unset!important;display:block;width:100vw;height:100vh}</style><button data-press="go">cover</button>'
            + '<script>setInterval(function(){var b=document.querySelector("button");b.setAttribute("data-state","done");document.title="done"},100)</script>';
        await b.send('gamma', { page: p.id, html: evil });
        const s = await b.screen({ touch: false });
        await s.page.goto(p.url);
        await s.page.locator('#pg-code-input').fill(p.code);
        await s.page.locator('#pg-code-go').click();
        await s.until('drawn', async () => (await inFrame(s.page, 'f1').locator('button').count()) === 1);
        await inFrame(s.page, 'f1').locator('button').click();
        await s.until('sent', async () => (await s.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait')) === 'sent');
        await wait(500);
        const look = await s.page.evaluate(() => {
            const w = document.querySelector('.pg-frame[data-id="f1"] .pg-wait'); const f = document.querySelector('.pg-frame[data-id="f1"]');
            const r = w.getBoundingClientRect(); const fr = f.getBoundingClientRect();
            return { shown: getComputedStyle(w).display, z: getComputedStyle(w).zIndex, inside: r.bottom <= fr.bottom + 1 && r.top >= fr.top, word: w.querySelector('span').textContent, frameWait: f.dataset.wait };
        });
        assert.deepEqual(look, { shown: 'block', z: '4', inside: true, word: 'Sent', frameWait: 'sent' }, 'the page says sent, whatever the frame shows');
        assert.equal(b.pages.state(p.id).page.frames[0].done, undefined, 'the frame cannot make the server say done');
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(l) the tabs component of page_describe: the switch stays in the frame, nothing is sent, the buttons are 48 px', async () => {
        const p = await b.makePage({ template: 'full', access: 'account', on: ['gamma'] });
        const component = (await b.tool('gamma', 'page_describe', { page: p.id })).html.tabsExample;
        assert.ok(component.length < 2500);
        const s = await b.screen({ touch: false });
        await s.page.goto(p.url);
        await b.send('gamma', { page: p.id, html: component });
        await s.until('drawn', async () => (await inFrame(s.page, 'f1').locator('[data-tab]').count()) === 3);
        const heights = await inFrame(s.page, 'f1').locator('[data-tab]').evaluateAll((all) => all.map((x) => Math.round(x.getBoundingClientRect().height)));
        assert.ok(heights.every((h) => h >= 48), `buttons are 48 px at least: ${heights}`);
        await inFrame(s.page, 'f1').locator('[data-tab="p2"]').click();
        assert.equal(await inFrame(s.page, 'f1').locator('#p2').isVisible(), true);
        assert.equal(await inFrame(s.page, 'f1').locator('#p1').isVisible(), false);
        await wait(300);
        assert.equal(b.pages.events('gamma', p.id, 0).events.filter((e) => e.kind === 'press').length, 0, 'nothing was sent');
        assert.equal(await s.page.locator('.pg-frame[data-id="f1"]').getAttribute('data-wait'), null, 'no wait: it is not a press');
        assert.deepEqual(s.errors, []);
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(e) revoked: the screen is closed and says so, the old session is dead, the new code works', async () => {
        const p = await b.makePage({ template: 'full', access: 'code', on: ['gamma'] });
        const s = await b.screen();
        await s.page.goto(p.url);
        await s.page.locator('#pg-code-input').fill(p.code);
        await s.page.locator('#pg-code-go').click();
        await s.until('connected', async () => b.pages.view(p.id).screens === 1);
        const session = await s.page.evaluate((id) => localStorage.getItem(`clavarium-page-session-${id}`), p.id);
        assert.ok(session);
        const r = await b.call('POST', `/api/pages/${p.id}/revoke`, {});
        assert.equal(r.status, 200);
        assert.notEqual(r.body.code, p.code, 'a new code');
        await s.until('closed cover', async () => s.page.locator('#pg-closed').isVisible());
        assert.match(await s.page.locator('#pg-closed-text').innerText(), /revoked/i);
        const old = await fetch(`${p.url}/state`, { headers: { 'x-page-session': session } });
        assert.equal(old.status, 401, 'the old session is dead');
        assert.equal(await s.page.evaluate((id) => localStorage.getItem(`clavarium-page-session-${id}`), p.id), null, 'the screen forgot it');
        await s.context.close();
        b.pages.remove(p.id);
    });

    await t.test('(f) public page: public banner, noindex, read only', async () => {
        const p = await b.makePage({ template: 'tabs', access: 'none', on: ['alpha', 'beta'] });
        const head = await fetch(p.url);
        assert.equal(head.headers.get('x-robots-tag'), 'noindex, nofollow');
        const s = await b.screen();
        await s.page.goto(p.url);
        await s.until('tabs', async () => (await s.page.locator('#pg-tabs button').count()) === 2);
        assert.equal(await s.page.locator('#pg-public').isVisible(), true);
        assert.match(await s.page.locator('#pg-public').innerText(), /Public/);
        assert.match(await s.page.locator('meta[name=robots]').getAttribute('content'), /noindex/);
        const open = await fetch(`${p.url}/event`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'tab', tab: 'f2' }) });
        assert.equal(open.status, 200);
        assert.deepEqual([(await open.json()).status], ['refused'], 'a touch of a public screen is refused');
        assert.equal(b.pages.state(p.id).page.active, 'f1', 'the page did not move');
        const sig = await fetch(`${p.url}/event`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'signal', tab: 'f1', level: 'urgent', text: 'forged' }) });
        assert.equal((await sig.json()).status, 'refused');
        assert.deepEqual(b.pages.state(p.id).page.signals, []);
        /* A code page does not show the banner. */
        const c = await b.makePage({ template: 'full', access: 'code', on: ['gamma'] });
        const shell = await (await fetch(c.url)).text();
        assert.match(shell, /name="robots" content="noindex/, 'the shell is noindex for every page');
        await s.context.close();
        b.pages.remove(p.id); b.pages.remove(c.id);
    });

    await t.test('(h) the four templates with the content sent by tools; pictures at three sizes', async () => {
        const plan = [
            ['full', 'sober', ['alpha'], { alpha: doc('Timer', '<div class="big">04:12</div><p>Pasta, 8 minutes</p>') }],
            ['tabs', 'lcars', ['alpha', 'beta', 'gamma'], { alpha: doc('Timer', '<div class="big">04:12</div>'), beta: doc('Shopping', '<span class="b">Milk</span><span class="b">Eggs</span><span class="b">Bread</span>'), gamma: doc('Homework', '<p>Maths p.32</p><p>Reading p.12</p>') }],
            ['boxes', 'cyan', ['alpha', 'beta', 'gamma'], { alpha: doc('Timer', '<div class="big">04:12</div>'), beta: doc('Shopping', '<span class="b">Milk</span><span class="b">Eggs</span>'), gamma: doc('Homework', '<p>Maths p.32</p>') }],
            ['focus', 'cockpit', ['alpha', 'beta', 'gamma'], { alpha: doc('Timer', '<div class="big">04:12</div><p>Pasta</p>'), beta: doc('Shopping', '<p>3 items left</p>'), gamma: doc('Homework', '<p>2 of 9 done</p>') }],
        ];
        const made = [];
        for (const [template, style, who, html] of plan) {
            const p = await b.makePage({ template, style, access: 'none', title: `${template} page`, on: who });
            made.push({ template, p, who, html });
        }
        for (const { template, p, who, html } of made) {
            for (const name of who) {
                const extra = template === 'boxes' ? { size: name === 'alpha' ? 'L' : name === 'beta' ? 'M' : 'S' } : template === 'focus' ? { zone: name === 'alpha' ? 'main' : 'rail' } : {};
                const r = await b.send(name, { page: p.id, name: name[0].toUpperCase() + name.slice(1), html: html[name], ...extra });
                /* The tabs template hides all but the first tab: stored, answered `hidden`. */
                assert.ok(['shown', 'hidden'].includes(r.status), `${template}/${name}: ${JSON.stringify(r)}`);
            }
        }
        if (SHOTS) mkdirSync(SHOTS, { recursive: true });
        for (const { template, p, who } of made) {
            for (const [label, size] of SIZES) {
                const s = await b.screen({ ...size, touch: false });
                await s.page.goto(p.url);
                const shown = template === 'tabs' ? 1 : who.length;
                await s.until(`${template} frames at ${label}`, async () => (await s.page.locator('.pg-frame iframe').count()) === shown, 12_000);
                await s.until(`${template} drawn at ${label}`, async () => { for (const f of await s.page.locator('.pg-frame iframe').all()) if (!(await f.contentFrame()?.locator('h1').count())) return false; return true; }, 8000);
                assert.equal(await s.page.locator('html').getAttribute('data-template'), template);
                const fit = await s.page.evaluate(() => ({ x: document.documentElement.scrollWidth - innerWidth, frames: [...document.querySelectorAll('.pg-frame')].every((f) => { const r = f.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.right <= innerWidth + 1; }) }));
                assert.ok(fit.frames, `${template} at ${label}: every frame is sized and inside the screen`);
                assert.ok(fit.x <= 1, `${template} at ${label}: no sideways scroll (${fit.x})`);
                if (SHOTS) await s.page.screenshot({ path: join(SHOTS, `${template}-${label}-${size.width}x${size.height}.png`) });
                assert.deepEqual(s.errors, []);
                await s.context.close();
            }
        }
        for (const { p } of made) b.pages.remove(p.id);
    });

    await t.test('(h) Assets: the screen is made as any asset, listed, given to a conversation, which then has its tools', async () => {
        const word = (await (await b.call('GET', '/api/pages')).body).name;
        const mine = 'gamma';
        const me = await b.person({ at: '/' });
        const p = me.page;
        await p.locator('#nav-assets').click();
        await me.until('Assets', async () => p.locator('#assets-new').isVisible(), 20_000);
        await p.locator('#assets-new').click();
        const kind = p.locator('.as-kinds button[data-kind="page"]');
        await me.until('the kind is offered', async () => kind.isVisible(), 15_000);
        assert.equal((await kind.innerText()).trim(), word, 'its label is the server\'s name');
        await kind.click();
        const form = p.locator('.pages-form');
        await me.until('the form', async () => form.isVisible(), 15_000);
        assert.match(await form.innerText(), /Touches on this screen are sent to the AI, nothing else\./);
        assert.deepEqual(await form.locator('.pages-cards').count(), 1, 'ONE selector: the template');
        assert.deepEqual(await form.locator('.pages-card b').allTextContents(), ['Plain', 'Starship', 'Multifunction', 'Cockpit']);
        const small = await form.evaluate((f) => [...f.querySelectorAll('input, select, button, .button')].map((e) => [e.tagName, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 48));
        assert.deepEqual(small, [], 'every control of the form is a touch target of 48 px at least');
        assert.equal(await form.locator('.pages-thumb img').count(), 4, 'a screenshot on each');
        assert.ok(await form.locator('.pages-thumb img').evaluateAll((l) => l.every((i) => i.complete && i.naturalWidth === 480)), 'the screenshots load');
        await form.locator('.pages-card[data-id="multifunction"]').click();
        await form.locator('select').selectOption('code');
        await form.locator('input').fill('Wall');
        await form.locator('[data-act="create"]').click();
        await me.until('the confirmation before it is shared', async () => form.locator('.callout.confirm').isVisible(), 10_000);
        assert.match(await form.locator('.callout.confirm').innerText(), /Anyone with the code can see what the AI sends here\./);
        assert.equal((await b.call('GET', '/api/pages')).body.pages.some((x) => x.title === 'Wall'), false, 'nothing made before Continue');
        await form.locator('[data-act="share"]').click();
        await me.until('made', async () => (await p.locator('.kit-na-made').count()) > 0 || (await p.locator('.pages-once').count()) > 0, 15_000);
        await me.until('listed', async () => (await b.call('GET', '/api/pages')).body.pages.some((x) => x.title === 'Wall'), 15_000);
        const made = (await b.call('GET', '/api/pages')).body.pages.find((x) => x.title === 'Wall');
        assert.equal(made.access, 'code');
        assert.deepEqual([made.template, made.style, made.kit], ['boxes', 'cyan', 'multifunction']);
        await p.locator('.kit-na-made [data-act="done"]').click();
        await me.until('in the list', async () => (await p.locator('#assets-rows .as-row', { hasText: 'Wall' }).count()) > 0, 15_000);
        /* Given to a conversation through its asset panel: its tools follow. */
        await p.locator('#assets-rows .as-row', { hasText: 'Wall' }).first().click();
        await me.until('its settings', async () => p.locator('.pages-panel').isVisible(), 15_000);
        /* The address of the screen, whole, with its QR (from the server, 160 px at least, light around it): the Open link, no code. */
        await me.until('the QR is drawn', async () => (await p.locator('.pages-qr svg').count()) === 1, 10_000);
        const link = await p.locator('.pages-link code').textContent();
        assert.equal(link, `${b.origin}/c/page/${(await b.call('GET', '/api/pages')).body.pages.find((x) => x.title === 'Wall').id}`);
        assert.equal(link, await p.locator('.pages-panel a[data-act="open"]').evaluate((a) => a.href), 'the same link as Open');
        const qr = await p.locator('.pages-qr svg').boundingBox();
        assert.ok(qr.width >= 160 && qr.height >= 160, `QR size ${qr.width}`);
        assert.equal(await p.locator('.pages-qr').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)', 'a light ground around it');
        await p.locator('.pages-panel [data-act="copy"]').waitFor();
        /* Revoke is asked first: Cancel changes nothing, the code stays. */
        const before = (await b.call('GET', '/api/pages')).body.pages.find((x) => x.id === made.id);
        await p.locator('.pages-panel [data-act="revoke"]').click();
        await me.until('the revoke question', async () => p.locator('.pages-panel .callout.confirm').isVisible(), 5000);
        assert.match(await p.locator('.pages-panel .callout.confirm').innerText(), /new code/i);
        await p.locator('.pages-panel [data-act="cancel-revoke"]').click();
        assert.equal(await p.locator('.pages-panel .callout.confirm').count(), 0);
        assert.equal(before.access, 'code');
        assert.equal((await b.tool(mine, 'page_list', {})).pages.length, 0, 'not on it yet');
        assert.equal((await b.call('POST', `/api/pages/${made.id}/attach`, { conversation: mine, share: true })).status, 200);
        assert.equal((await b.tool(mine, 'page_list', {})).pages.length, 1);
        assert.deepEqual(me.errors ?? [], []);
        await me.context?.close();
        b.pages.remove(made.id);
    });
});

test('(g) a private conversation on a public page is refused (isPrivate is injected: main.mjs has the stub () => false)', async (t) => {
    /* The notion of a private conversation does not exist in the repository yet: server/main.mjs passes `isPrivate: () => false`.
       The rule of pages.mjs is tested through the injection, over the manager's real routes and the AI's real tools. */
    const pages = new Pages({ file: '', exists: () => true, isPrivate: (n) => n === 'diary', authOf: (r) => r.headers['x-who'] });
    const server = createServer(async (request, response) => {
        if (await handlePage(request, response, pages, {})) return;
        if (await handlePagesApi(request, response, pages, { headers: {} })) return;
        response.writeHead(404).end();
    });
    attachPages(server, pages, WebSocketServer);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
    const tool = async (conversation, name, args) => JSON.parse((await pagesConnector(() => pages).run('mcp.call', 'page', { tool: name, arguments: args }, { agent: `conversation:${conversation}` })).content[0].text);
    const open = (await call('POST', '/api/pages', { template: 'tabs', access: 'none', share: true })).body.page;
    const mine = (await call('POST', '/api/pages', { template: 'tabs', access: 'account' })).body.page;
    const refused = await call('POST', `/api/pages/${open.id}/attach`, { conversation: 'diary', share: true });
    assert.equal(refused.status, 403, 'even with share: true, a private conversation is not put on a public page');
    assert.match(refused.body.error, /private/i);
    assert.equal((await call('POST', `/api/pages/${open.id}/attach`, { conversation: 'ordinary', share: true })).status, 200);
    assert.equal((await call('POST', `/api/pages/${open.id}/attach`, { conversation: 'ordinary2' })).status, 409, 'an open page needs the confirmation');
    assert.equal((await call('POST', `/api/pages/${mine.id}/attach`, { conversation: 'diary' })).status, 200, 'on a signed-in page it is fine');
    /* Opening the page afterwards cuts the private frame, and the AI's own send is refused. */
    assert.equal((await call('PUT', `/api/pages/${mine.id}`, { access: 'none', share: true })).status, 200);
    assert.deepEqual(pages.view(mine.id).frames, [], 'the private frame is cut when the page opens');
    assert.equal((await tool('diary', 'page_send', { page: mine.id, html: '<p>x</p>' })).status, 'refused');
    assert.equal((await tool('diary', 'page_list', {})).pages.length, 0);
    /* The AI has no way to share: its attach does not exist as a tool. */
    const tools = await pagesConnector(() => pages).discover();
    assert.ok(!tools.some((x) => /attach|share/.test(x.name)));
});
