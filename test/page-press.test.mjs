/* What the screen does with a button of a frame (page-core.js, page-frame.js, pagehttp.mjs): the frame's one word besides a
   signal is press, the button shows "sent" at once (CSS and a few lines inside the frame), the server's ack brings it back,
   and the name the panel shows is the server's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import * as core from '../web/page/page-core.js';
import { Pages, PAGE_NAME } from '../server/pages.mjs';
import * as templates from '../server/pagetemplates.mjs';
import { handlePage, attachPages } from '../server/pagehttp.mjs';

const { TOUCH_LIMITS } = templates;

test('a frame may say press as well as signal: one id, a short plain text, nothing else', () => {
    assert.deepEqual(core.acceptFrameMessage({ press: ['stop', 'Stop it'] }, true), { kind: 'press', id: 'stop', text: 'Stop it' });
    assert.deepEqual(core.acceptFrameMessage({ press: ['stop'] }, true), { kind: 'press', id: 'stop', text: '' });
    assert.equal(core.acceptFrameMessage({ press: ['stop'] }, false), null, 'only from the frame\'s own window');
    for (const bad of [{ press: [] }, { press: ['a b'] }, { press: ['<b>'] }, { press: ['x'.repeat(41)] }, { press: [5] }, { press: 'stop' }, { press: ['a', 'b', 'c'] }, { press: ['a'], signal: ['info', 'x'] }, { press: ['a'], more: 1 }, { press: ['a', 7] }]) {
        assert.equal(core.acceptFrameMessage(bad, true), null, JSON.stringify(bad));
    }
    assert.equal(core.acceptFrameMessage({ press: ['a', 'x'.repeat(200)] }, true).text.length, 80, 'cut here as a signal is: the server refuses what is over');
    assert.deepEqual(core.acceptFrameMessage({ signal: ['info', 'Timer done'] }, true), { level: 'info', text: 'Timer done' }, 'the signal is as it was');
    assert.equal(core.PRESS_ID_MAX, TOUCH_LIMITS.idChars, 'the screen and the server hold the same size');
    assert.equal(core.PRESS_TEXT_MAX, TOUCH_LIMITS.textChars);
});

test('the frame\'s document brings the sent state: CSS and a short script, after the CSP, before the content', () => {
    const doc = core.buildSrcdoc('<button data-press="stop">Stop</button>', { bg: '#000' });
    assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('data-state'), 'the policy stays first');
    assert.match(doc, /\[data-press\]\[data-state=sent\]/);
    assert.match(doc, /<script>[^<]*parent\.postMessage\(\{press:/);
    assert.ok(doc.indexOf('<script>') < doc.indexOf('<button'), 'the helper is before the content');
    assert.ok(core.PRESS_HELPER.length < 1200, 'a few lines, not a library');
    assert.ok(!/fetch|XMLHttp|WebSocket|localStorage|cookie/.test(core.PRESS_HELPER));
    /* The content cannot end the helper's tag: it is a separate element. */
    assert.equal(core.buildSrcdoc('</script><p>x</p>', {}).split('<script>').length, 2);
});

test('a press waits for its ack: settled by the server\'s word, or let go after a while', () => {
    const t = core.pressTracker();
    t.add(1, 'f1', 'stop', 1000);
    t.add(2, 'f2', 'go', 1500);
    assert.deepEqual(t.settle(1), { frame: 'f1', id: 'stop' });
    assert.equal(t.settle(1), null, 'once');
    assert.equal(t.settle(99), null);
    assert.deepEqual(t.expire(1500 + core.PRESS_ACK_MS - 1), []);
    assert.deepEqual(t.expire(1500 + core.PRESS_ACK_MS), [{ frame: 'f2', id: 'go' }]);
    assert.equal(t.size(), 0);
    for (let i = 0; i < 60; i++) t.add(i, 'f1', 'x', 0);
    assert.ok(t.size() <= 50, 'never grows without end');
    assert.deepEqual(core.pressRate([], 0), { ok: true, history: [0] });
    let h = []; let last;
    for (let i = 0; i < core.PRESS_RATE.count + 1; i++) { last = core.pressRate(h, i); h = last.history; }
    assert.equal(last.ok, false);
});

async function transport(t) {
    const pages = new Pages({ exists: () => true, authOf: () => 'me' });
    const server = createServer(async (request, response) => { if (await handlePage(request, response, pages, {})) return; response.writeHead(404).end(); });
    attachPages(server, pages, WebSocketServer);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); pages.close(); });
    return { pages, base: `http://127.0.0.1:${server.address().port}` };
}

test('the socket answers each touch with an ack that carries its number; the fallback answers in its body', async (t) => {
    const { pages, base } = await transport(t);
    const { page } = pages.create({ template: 'full', access: 'account' });
    pages.attach(page.id, 'one');
    const { session } = pages.open(page.id, { request: {} });
    const ws = new WebSocket(`${base.replace('http', 'ws')}/c/page/${page.id}/ws`);
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((ok) => ws.on('open', ok));
    ws.send(JSON.stringify({ t: 'hello', session, rev: 0 }));
    const until = async (test) => { for (let i = 0; i < 100; i++) { const m = got.find(test); if (m) return m; await new Promise((r) => setTimeout(r, 20)); } throw new Error('no message'); };
    await until((m) => m.t === 'state');
    ws.send(JSON.stringify({ t: 'event', kind: 'press', tab: 'f1', id: 'stop', n: 41 }));
    assert.deepEqual(await until((m) => m.t === 'ack' && m.n === 41), { t: 'ack', n: 41, status: 'shown', reason: 'ok' });
    ws.send(JSON.stringify({ t: 'event', kind: 'press', tab: 'f1', id: 'bad id', n: 42 }));
    const refused = await until((m) => m.t === 'ack' && m.n === 42);
    assert.equal(refused.status, 'refused');
    ws.send(JSON.stringify({ t: 'event', kind: 'press', tab: 'f1', id: 'stop' }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(got.filter((m) => m.t === 'ack').length, 2, 'no number, no ack');
    ws.close();
    const viaPost = await fetch(`${base}/c/page/${page.id}/event`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-page-session': session }, body: JSON.stringify({ kind: 'press', tab: 'f1', id: 'go', n: 5 }) });
    assert.equal((await viaPost.json()).status, 'shown');
    assert.equal(pages.counts(page.id).refused, 1);
});

test('the name the panel shows is the server\'s: the settings stand-in has no "Pages" of its own', async (t) => {
    const port = await new Promise((ok) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
    const child = spawn(process.execPath, ['tools/page-fake-server.mjs', '--port', String(port)], { stdio: 'ignore' });
    t.after(() => child.kill());
    let html = '';
    for (let i = 0; i < 50 && !html; i++) { try { html = await (await fetch(`http://127.0.0.1:${port}/settings-demo`)).text(); } catch { await new Promise((r) => setTimeout(r, 100)); } }
    assert.ok(html, 'the stand-in answers');
    const title = />([^<]*)<\/span><span class="chapter-about"/.exec(html)?.[1];
    assert.equal(title, PAGE_NAME);
    assert.equal(PAGE_NAME, 'Interactive display');
});
