/* Interactive displays, the transport: a real http server and a real WebSocket on port 0 (pagehttp.mjs over pages.mjs), then the
   same routes inside the server (startHome), off by default. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { Pages, PAGE_NAME } from '../server/pages.mjs';
import { handlePage, handlePagesApi, attachPages, SHELL_CSP, SOCKETS_PER_ADDRESS } from '../server/pagehttp.mjs';
import { startHome } from '../server/main.mjs';

const ORIGIN = 'http://clav.example.com';
async function bench(t, { dir } = {}) {
    const pages = new Pages({ file: '', exists: () => true, authOf: (r) => r.headers['x-who'] });
    const server = createServer(async (request, response) => {
        if (await handlePage(request, response, pages, { headers: { 'x-test': '1' }, dir })) return;
        if (await handlePagesApi(request, response, pages, { headers: {}, originOk: (h) => h.origin === ORIGIN })) return;
        response.writeHead(404).end();
    });
    attachPages(server, pages, WebSocketServer);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(() => { server.closeAllConnections(); server.close(); });
    const call = (method, path, body, headers = {}) => fetch(base + path, { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const socket = (id) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}/c/page/${id}/ws`);
        const got = []; const waits = [];
        ws.on('message', (d) => { const m = JSON.parse(String(d)); got.push(m); for (const w of [...waits]) if (w.test(m)) { waits.splice(waits.indexOf(w), 1); w.ok(m); } });
        const next = (test) => new Promise((ok, no) => { const hit = got.find(test); if (hit) return ok(hit); waits.push({ test, ok }); setTimeout(() => no(new Error('no message')), 3000).unref(); });
        const closed = new Promise((ok) => ws.on('close', (code) => ok(code)));
        const opened = new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no); });
        return { ws, got, next, closed, opened, say: (m) => ws.send(JSON.stringify(m)) };
    };
    return { pages, call, socket, base };
}

test('the shell is the same for all, noindex always, a page that is not there is 404', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    const code = b.pages.create({ template: 'full', access: 'code' });
    const a = await fetch(`${b.base}/c/page/${page.id}`);
    const c = await fetch(`${b.base}/c/page/${code.page.id}`);
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(a.headers.get('content-security-policy'), SHELL_CSP);
    assert.match(await a.text(), /<meta name="robots" content="noindex/, "noindex in the page too");
    assert.match(await c.text(), /name="robots"/, "the shell is noindex for every page");
    assert.equal((await fetch(`${b.base}/c/page/ffff`)).status, 404);
    assert.equal((await fetch(`${b.base}/c/page/${page.id}/state`)).status, 200, 'public: no session needed');
});

test('the shell files come from web/page/, nothing else does', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pageweb-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>S</title></head><body>shell</body></html>');
    writeFileSync(join(dir, 'page.js'), 'export {};');
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const b = await bench(t, { dir });
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    assert.match(await (await fetch(`${b.base}/c/page/${page.id}`)).text(), /shell/);
    const js = await fetch(`${b.base}/c/page/_/page.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
    for (const bad of ['_/..%2Findex.js', '_/.hidden', '_/nothing.js', '_/index.txt']) assert.equal((await fetch(`${b.base}/c/page/${bad}`)).status, 404, bad);
});

test('pairing by code over HTTP: no code, a wrong one, five wrong, then the right one waits', async (t) => {
    const b = await bench(t);
    const { page, code } = b.pages.create({ template: 'full', access: 'code' });
    const open = (c) => b.call('POST', `/c/page/${page.id}/open`, c === undefined ? {} : { code: c });
    const none = await open();
    assert.deepEqual([none.status, (await none.json()).need], [401, 'code']);
    for (let i = 0; i < 5; i++) assert.equal((await open('AAAA-AAAA')).status, 403);
    assert.equal((await open(code)).status, 429);
    assert.equal((await b.call('GET', `/c/page/${page.id}/state`)).status, 401, 'no session, no state');
});

test('a screen opens with the code, reads the state by the fallback and touches by it', async (t) => {
    const b = await bench(t);
    const { page, code } = b.pages.create({ template: 'tabs', access: 'code' });
    b.pages.attach(page.id, 'one', { share: true }); b.pages.attach(page.id, 'two', { share: true });
    const { session } = await (await b.call('POST', `/c/page/${page.id}/open`, { code })).json();
    const h = { 'x-page-session': session };
    const state = await (await b.call('GET', `/c/page/${page.id}/state?since=0`, undefined, h)).json();
    assert.deepEqual([state.t, state.name, state.page.template, state.page.frames.length], ['state', PAGE_NAME, 'tabs', 2]);
    const touched = await (await b.call('POST', `/c/page/${page.id}/event`, { kind: 'tab', tab: 'f2' }, h)).json();
    assert.equal(touched.status, 'shown');
    assert.equal((await (await b.call('GET', `/c/page/${page.id}/state`, undefined, h)).json()).page.active, 'f2');
    assert.equal((await b.call('POST', `/c/page/${page.id}/event`, { kind: 'tab', tab: 'f1' }, { 'x-page-session': 'ps_bad' })).status, 401);
});

test('the socket: hello gives the whole state, changes follow, a reconnection gets the last state again', async (t) => {
    const b = await bench(t);
    const { page, code } = b.pages.create({ template: 'full', access: 'code' });
    b.pages.attach(page.id, 'kitchen', { share: true });
    const { session } = await (await b.call('POST', `/c/page/${page.id}/open`, { code })).json();
    const s = b.socket(page.id); await s.opened;
    t.after(() => s.ws.terminate());
    s.say({ t: 'ping' });
    await s.next((m) => m.t === 'pong');
    s.say({ t: 'hello', session, rev: 0 });
    const first = await s.next((m) => m.t === 'state');
    assert.equal(first.page.frames[0].html, '');
    assert.equal(b.pages.view(page.id).screens, 1);
    b.pages.send('kitchen', { html: '<p>one</p>' });
    const pushed = await s.next((m) => m.t === 'state' && m.page.frames[0].html === '<p>one</p>');
    assert.ok(pushed.rev > first.rev);
    s.ws.close(); await s.closed;
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(b.pages.view(page.id).screens, 0);
    /* back, holding an old rev: the whole last state anyway */
    const again = b.socket(page.id); await again.opened;
    t.after(() => again.ws.terminate());
    again.say({ t: 'hello', session, rev: first.rev });
    const last = await again.next((m) => m.t === 'state');
    assert.equal(last.rev, b.pages.state(page.id).rev, 'the last state, a connection counted as a change');
    assert.ok(last.rev > pushed.rev);
    assert.equal(last.page.frames[0].html, '<p>one</p>');
    /* the screen's touch comes through the socket */
    again.ws.close();
});

test('a socket with a wrong session is closed 4001; a revocation closes it 4003 after telling it', async (t) => {
    const b = await bench(t);
    const { page, code } = b.pages.create({ template: 'full', access: 'code' });
    const bad = b.socket(page.id); await bad.opened;
    bad.say({ t: 'hello', session: 'ps_nope', rev: 0 });
    assert.equal(await bad.closed, 4001);
    const { session } = await (await b.call('POST', `/c/page/${page.id}/open`, { code })).json();
    const ok = b.socket(page.id); await ok.opened;
    ok.say({ t: 'hello', session, rev: 0 });
    await ok.next((m) => m.t === 'state');
    const revoked = await (await b.call('POST', `/api/pages/${page.id}/revoke`, {})).json();
    assert.match(revoked.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await ok.next((m) => m.t === 'closed' && m.reason === 'revoked');
    assert.equal(await ok.closed, 4003);
    assert.equal((await b.call('GET', `/c/page/${page.id}/state`, undefined, { 'x-page-session': session })).status, 401);
});

test('a public page reads on the socket with no session, and its screens cannot touch', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'tabs', access: 'none' });
    b.pages.attach(page.id, 'one', { share: true }); b.pages.attach(page.id, 'two', { share: true });
    const s = b.socket(page.id); await s.opened;
    s.say({ t: 'hello', rev: 0 });
    const st = await s.next((m) => m.t === 'state');
    assert.ok(st.page.frames.every((f) => !f.hidden));
    s.say({ t: 'event', kind: 'tab', tab: 'f2' });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(b.pages.state(page.id).page.active, 'f1');
    s.ws.close();
});

test('the manager: create, attach with the confirmation, update, detach, delete; the origin is checked', async (t) => {
    const b = await bench(t);
    const created = await (await b.call('POST', '/api/pages', { title: 'Wall', template: 'boxes', style: 'cyan', access: 'code', share: true })).json();
    const id = created.page.id;
    assert.match(created.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal((await b.call('POST', '/api/pages', { template: 'wall' })).status, 400);
    assert.equal((await b.call('POST', '/api/pages', { template: 'full' }, { origin: 'http://evil.example.com' })).status, 403);
    assert.equal((await b.call('POST', `/api/pages/${id}/attach`, { conversation: 'kitchen' })).status, 409, 'an open page: the confirmation is asked');
    assert.equal((await b.call('POST', `/api/pages/${id}/attach`, { conversation: 'kitchen', share: true })).status, 200);
    const listed = await (await b.call('GET', '/api/pages')).json();
    assert.deepEqual([listed.pages.length, listed.templates.map((x) => x.id), listed.layouts.map((x) => x.id), listed.styles.length], [1, ['plain', 'starship', 'multifunction', 'cockpit'], ['full', 'tabs', 'boxes', 'focus'], 4]);
    assert.ok(!JSON.stringify(listed).includes(created.code.slice(0, 4) + '-'), 'the code is never listed');
    assert.equal((await (await b.call('PUT', `/api/pages/${id}`, { style: 'lcars', title: 'Hall' })).json()).page.style, 'lcars');
    assert.equal((await b.call('POST', `/api/pages/${id}/detach`, { conversation: 'kitchen' })).status, 200);
    assert.equal((await b.call('DELETE', `/api/pages/${id}`)).status, 200);
    assert.equal((await b.call('GET', `/api/pages/${id}`)).status, 404);
});

test('an account page opens through the manager\'s door, signed in by the gate; over /c/ only when authOf says so', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'account' });
    assert.equal((await b.call('POST', `/c/page/${page.id}/open`, {})).status, 401);
    assert.equal((await b.call('POST', `/c/page/${page.id}/open`, {}, { 'x-who': 'me' })).status, 200);
    const viaGate = await b.call('POST', `/api/pages/${page.id}/open`, {});
    assert.equal(viaGate.status, 200);
    assert.ok((await viaGate.json()).session);
});

test('no switch: the routes answer, the old setting route is gone, an unknown page is 404', async (t) => {
    const b = await bench(t);
    const id = b.pages.create({ template: 'full', access: 'none' }).page.id;
    assert.equal((await fetch(`${b.base}/c/page/${id}`)).status, 200);
    assert.equal((await b.call('GET', '/api/pages')).status, 200);
    assert.equal((await b.call('POST', '/api/pages', { template: 'full' })).status, 200);
    assert.equal((await b.call('PUT', '/api/pages/setting', { enabled: false })).status, 404, 'no switch to turn it off');
    assert.equal((await b.call('GET', '/api/pages')).status, 200);
    assert.equal((await fetch(`${b.base}/c/page/nothing`)).status, 404);
});

test('inside the server: on without a setting; a member sees and changes only the pages it owns or was given', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pages-home-'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'kitchen', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: ['admin@example.com'], members: ['kid@example.com'] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: ['admin@example.com', 'kid@example.com'], publicOrigin: 'https://clav.example.com' });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, method, path, body) => fetch(base + path, { method, headers: { 'x-forwarded-email': who, origin: 'https://clav.example.com', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const admin = 'admin@example.com';
    assert.equal((await as(admin, 'GET', '/api/pages')).status, 200, 'on, nothing to turn on');
    const kid = 'kid@example.com';
    assert.deepEqual((await (await as(kid, 'GET', '/api/pages')).json()).pages, [], 'a member: nothing of anyone else\'s');
    const mine = await (await as(kid, 'POST', '/api/pages', { template: 'full', access: 'account' })).json();
    assert.equal(mine.page.mine, true, 'what a member makes is its own');
    const first = await (await as(admin, 'POST', '/api/pages', { template: 'full', access: 'account' })).json();
    assert.equal((await as(kid, 'PUT', `/api/pages/${first.page.id}`, { title: 'Mine now' })).status, 403, 'not its own: refused by the one gate');
    assert.equal((await as(kid, 'DELETE', `/api/pages/${first.page.id}`)).status, 403);
    assert.deepEqual((await (await as(kid, 'GET', '/api/pages')).json()).pages.map((p) => p.id), [mine.page.id]);
    assert.equal((await as(kid, 'DELETE', `/api/pages/${mine.page.id}`)).status, 200, 'its owner removes it');
    assert.equal((await as(admin, 'DELETE', `/api/pages/${first.page.id}`)).status, 200);
    const made = await (await as(admin, 'POST', '/api/pages', { template: 'full', access: 'none', share: true })).json();
    assert.equal((await as(admin, 'POST', `/api/pages/${made.page.id}/attach`, { conversation: 'kitchen', share: true })).status, 200);
    assert.equal((await as(admin, 'POST', `/api/pages/${made.page.id}/attach`, { conversation: 'nowhere', share: true })).status, 404);
    /* the screen's door has no sign-in: nothing but the page's own right */
    const shell = await fetch(`${base}/c/page/${made.page.id}`);
    assert.equal(shell.status, 200);
    assert.equal(shell.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal((await fetch(`${base}/c/page/${made.page.id}/state`)).status, 200);
    assert.equal((await fetch(`${base}/c/nothing`)).status, 404, 'the rest of /c/ stays closed');
});

test('every stylesheet and script the shell names is served from web/page/ (the style files sit in styles/)', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    const shell = await (await fetch(`${b.base}/c/page/${page.id}`)).text();
    const wanted = [...shell.matchAll(/(?:href|src)="(\/c\/page\/_\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(wanted.length >= 6, `the shell names its files (${wanted.length})`);
    for (const path of wanted) assert.equal((await fetch(b.base + path)).status, 200, path);
    assert.equal((await fetch(`${b.base}/c/page/_/styles/..%2Fpage.js`)).status, 404, 'no way out of the folder');
    assert.equal((await fetch(`${b.base}/c/page/_/styles/..%2Findex.html`)).status, 404);
});

/* ---- review, loop 2 ---- */
test('sockets: idle ones count per address (8), not against the page; a hello is what takes a place', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    const idle = [];
    for (let i = 0; i < SOCKETS_PER_ADDRESS; i++) { const s = b.socket(page.id); await s.opened; idle.push(s); }
    t.after(() => idle.forEach((s) => s.ws.terminate()));
    const ninth = b.socket(page.id); ninth.opened.catch(() => {});
    const refused = await new Promise((ok) => { ninth.ws.on('error', () => ok(true)); ninth.ws.on('open', () => ok(false)); });
    assert.equal(refused, true, 'a ninth socket from the same address is refused before any hello');
    idle[0].ws.terminate(); await idle[0].closed;
    await new Promise((r) => setTimeout(r, 50));
    const again = b.socket(page.id); await again.opened;
    t.after(() => again.ws.terminate());
    again.say({ t: 'hello', rev: 0 });
    await again.next((m) => m.t === 'state');
});

test('a public page: a hello does not send the other screens a state', async (t) => {
    const b = await bench(t);
    const { page } = b.pages.create({ template: 'full', access: 'none' });
    const one = b.socket(page.id); await one.opened;
    t.after(() => one.ws.terminate());
    one.say({ t: 'hello', rev: 0 });
    await one.next((m) => m.t === 'state');
    const two = b.socket(page.id); await two.opened;
    t.after(() => two.ws.terminate());
    two.say({ t: 'hello', rev: 0 });
    await two.next((m) => m.t === 'state');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(one.got.filter((m) => m.t === 'state').length, 1);
});

test('a page id like constructor is a 404 at the manager door, never a 500', async (t) => {
    const b = await bench(t);
    for (const id of ['constructor', 'tostring', 'valueof']) {
        assert.equal((await b.call('GET', `/api/pages/${id}`)).status, 404, id);
        assert.equal((await fetch(`${b.base}/c/page/${id}`)).status, 404, id);
    }
    assert.equal((await b.call('GET', '/api/pages/constructor')).status, 404);
});

test('the manager names the function once: /api/pages carries its name', async (t) => {
    const b = await bench(t);
    assert.equal((await (await b.call('GET', '/api/pages')).json()).name, PAGE_NAME);
    assert.equal((await b.call('GET', '/api/pages/setting')).status, 404, 'no setting any more');
});

test('a screen of an account page is given the frames its person may read, by the socket and by the fallback', async (t) => {
    const clock = Date.now();
    const pages = new Pages({ file: '', exists: () => true, authOf: (r) => (r.headers['x-who'] ? { email: r.headers['x-who'] } : undefined), mayRead: (w, c) => w.email === 'kid@example.com' ? c === 'a' : true });
    const server = createServer(async (request, response) => { if (await handlePage(request, response, pages, {})) return; response.writeHead(404).end(); });
    attachPages(server, pages, WebSocketServer);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const { page } = pages.create({ title: `P${clock}`, template: 'boxes', access: 'account' });
    pages.attach(page.id, 'a'); pages.attach(page.id, 'b');
    pages.send('a', { name: 'A', html: '<p>a</p>' }); pages.send('b', { name: 'B', html: '<p>b</p>' });
    const open = async (who) => (await (await fetch(`${base}/c/page/${page.id}/open`, { method: 'POST', headers: { 'x-who': who, 'content-type': 'application/json' }, body: '{}' })).json()).session;
    const kid = await open('kid@example.com'); const boss = await open('boss@example.com');
    const names = async (session) => (await (await fetch(`${base}/c/page/${page.id}/state`, { headers: { 'x-page-session': session } })).json()).page.frames.map((f) => f.name);
    assert.deepEqual(await names(kid), ['A']);
    assert.deepEqual(await names(boss), ['A', 'B']);
    const ws = new WebSocket(`${base.replace('http', 'ws')}/c/page/${page.id}/ws`);
    const got = []; ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((ok) => ws.on('open', ok));
    t.after(() => ws.terminate());
    ws.send(JSON.stringify({ t: 'hello', session: kid, rev: 0 }));
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(got.find((m) => m.t === 'state').page.frames.map((f) => f.name), ['A']);
});

test('inside the server, an account page gives a member only the conversations the one decision lets it read', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pages-account-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'kitchen', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' },
        { name: 'garage', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: ['admin@example.com'], members: ['kid@example.com', 'other@example.com'] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: ['admin@example.com', 'kid@example.com', 'other@example.com'], publicOrigin: 'https://clav.example.com' });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, method, path, body, extra = {}) => fetch(base + path, { method, headers: { 'x-forwarded-email': who, origin: 'https://clav.example.com', 'content-type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    const admin = 'admin@example.com';
    /* A member reads 'kitchen' (one entry of the table); another has its terminal only: no right to read. */
    assert.equal((await as(admin, 'PUT', '/api/assets/conversation/kitchen/access', { subject: 'person:kid@example.com', level: 'read' })).status, 200);
    assert.equal((await as(admin, 'PUT', '/api/assets/conversation/garage/access', { subject: 'person:other@example.com', level: 'terminal' })).status, 200);
    const made = await (await as(admin, 'POST', '/api/pages', { template: 'boxes', access: 'account' })).json();
    const id = made.page.id;
    for (const c of ['kitchen', 'garage']) assert.equal((await as(admin, 'POST', `/api/pages/${id}/attach`, { conversation: c })).status, 200);
    assert.equal((await as('other@example.com', 'POST', `/c/page/${id}/open`, {})).status, 403, 'an account page: a member that may not read the page is refused');
    for (const who of ['kid@example.com', 'other@example.com']) assert.equal((await as(admin, 'PUT', `/api/assets/page/${id}/access`, { subject: `person:${who}`, level: 'read' })).status, 200);
    const frames = async (who) => {
        const opened = await as(who, 'POST', `/c/page/${id}/open`, {});
        assert.equal(opened.status, 200, who);
        const { session } = await opened.json();
        return (await (await as(who, 'GET', `/c/page/${id}/state`, undefined, { 'x-page-session': session })).json()).page.frames.length;
    };
    assert.equal(await frames(admin), 2, 'the administrator sees every conversation');
    assert.equal(await frames('kid@example.com'), 1, 'a member with rights on one: its frame only');
    assert.equal(await frames('other@example.com'), 0, 'a member who may not read any: no frame (a terminal alone is no reading)');
});

test('a screen opened by a member is cut as soon as the member may no longer read the page: state, touch, socket ping', async (t) => {
    const allowed = new Set(['kid@example.com']);
    const pages = new Pages({ file: '', exists: () => true, authOf: (r) => (r.headers['x-who'] ? { email: r.headers['x-who'] } : undefined), mayOpen: (w) => w.admin === true || allowed.has(w.email) });
    const server = createServer(async (request, response) => { if (await handlePage(request, response, pages, {})) return; response.writeHead(404).end(); });
    attachPages(server, pages, WebSocketServer);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const { page } = pages.create({ template: 'boxes', access: 'account' });
    pages.attach(page.id, 'a');
    pages.send('a', { name: 'A', html: '<p>private</p>' });
    const opened = await fetch(`${base}/c/page/${page.id}/open`, { method: 'POST', headers: { 'x-who': 'kid@example.com', 'content-type': 'application/json' }, body: '{}' });
    const { session } = await opened.json();
    const ws = new WebSocket(`${base.replace('http', 'ws')}/c/page/${page.id}/ws`);
    const got = []; let code = 0; ws.on('message', (d) => got.push(JSON.parse(String(d)))); ws.on('close', (c) => { code = c; });
    await new Promise((ok) => ws.on('open', ok));
    t.after(() => ws.terminate());
    ws.send(JSON.stringify({ t: 'hello', session, rev: 0 }));
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(got.some((m) => m.t === 'state'), 'it was open');
    allowed.delete('kid@example.com');
    /* The right is gone: the next ping closes the socket, the fallback routes answer 401, the session is forgotten. */
    ws.send(JSON.stringify({ t: 'ping' }));
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(got.some((m) => m.t === 'closed'), 'the socket is told it is closed');
    assert.notEqual(code, 0, 'and cut');
    assert.equal((await fetch(`${base}/c/page/${page.id}/state`, { headers: { 'x-page-session': session } })).status, 401);
    assert.equal((await fetch(`${base}/c/page/${page.id}/event`, { method: 'POST', headers: { 'x-page-session': session, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'tab', tab: 'f1' }) })).status, 401);
});

test('a member who opens a screen through the manager\'s door gets the frames it may read, never an administrator\'s session', async (t) => {
    const readable = new Set(['open']);
    const kid = { email: 'kid@example.com', may: () => false, mayRead: (a) => a === 'page:' + 'x' || readable.has(a.replace('conversation:', '')) || a.startsWith('page:') };
    const pages = new Pages({ file: '', exists: () => true, mayRead: (w, c) => w.admin === true || readable.has(c), mayOpen: (w) => w.admin === true || w.email === kid.email });
    const server = createServer(async (request, response) => {
        if (await handlePage(request, response, pages, {})) return;
        if (await handlePagesApi(request, response, pages, { headers: {}, member: request.headers['x-member'] ? kid : null })) return;
        response.writeHead(404).end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const { page } = pages.create({ template: 'boxes', access: 'account' });
    pages.attach(page.id, 'secret'); pages.attach(page.id, 'open');
    pages.send('secret', { name: 'Secret', html: '<p>private</p>' }); pages.send('open', { name: 'Open', html: '<p>fine</p>' });
    const framesOf = async (headers) => {
        const opened = await fetch(`${base}/api/pages/${page.id}/open`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', origin: 'http://local' }, body: '{}' });
        assert.equal(opened.status, 200);
        const { session } = await opened.json();
        return (await (await fetch(`${base}/c/page/${page.id}/state`, { headers: { 'x-page-session': session } })).json()).page.frames.map((f) => f.name);
    };
    assert.deepEqual(await framesOf({ 'x-member': '1' }), ['Open'], 'a member: the frames of the conversations it reads');
    assert.deepEqual(await framesOf({}), ['Secret', 'Open'], 'an administrator: all of them');
});

test('a member opens a screen to everybody or to a code only over conversations it may write in, never over those it may not even read', async (t) => {
    const mine = new Set(['den']);
    const kid = { email: 'kid@example.com', may: (a, l) => a.startsWith('page:') || (l === 'w' && mine.has(a.replace('conversation:', ''))), mayRead: () => true };
    const pages = new Pages({ file: '', exists: () => true });
    const server = createServer(async (request, response) => { if (await handlePagesApi(request, response, pages, { headers: {}, member: kid })) return; response.writeHead(404).end(); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const put = (id, body) => fetch(`${base}/api/pages/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://local' }, body: JSON.stringify(body) });
    const { page } = pages.create({ template: 'boxes', access: 'account' });
    pages.attach(page.id, 'den'); pages.attach(page.id, 'garage');
    const refused = await put(page.id, { access: 'none', share: true });
    assert.equal(refused.status, 403, 'garage is not the member\'s to show to everybody');
    assert.equal(pages.accessOf(page.id), 'account', 'nothing changed');
    mine.add('garage');
    assert.equal((await put(page.id, { access: 'code', share: true })).status, 200, 'with a write right on each, it may');
});
