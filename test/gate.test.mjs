import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import WebSocket from 'ws';
import { makeGate, makeHostCheck, makeOriginCheck, readOperators } from '../server/gate.mjs';
import { startHome } from '../server/main.mjs';

test('with operators declared, only their address opens the gate: no header, another address or two addresses do not', () => {
    const gate = makeGate(readOperators('Owner@Example.com, second@example.com'));
    assert.equal(gate({ 'x-forwarded-email': 'owner@example.com' }), 'owner@example.com');
    assert.equal(gate({ 'x-forwarded-email': ' OWNER@example.com ' }), 'owner@example.com');
    for (const headers of [{}, { 'x-forwarded-email': 'guest@example.com' }, { 'x-forwarded-email': 'owner@example.com, guest@example.com' }, { 'x-forwarded-email': '' }]) {
        assert.equal(gate(headers), undefined, JSON.stringify(headers));
    }
    assert.equal(makeGate([])({}), 'local', 'no operator declared is development mode');
    assert.throws(() => readOperators('not-an-address'), /not an email/);
});

test('behind the edge, the origin is compared with the declared public address, whatever Host says', () => {
    const check = makeOriginCheck('https://clav.example.com/');
    assert.equal(check({ origin: 'https://clav.example.com', host: '127.0.0.1:4180' }), true);
    assert.equal(check({ origin: 'https://evil.example', host: 'clav.example.com' }), false);
    assert.equal(check({ host: 'clav.example.com' }), false);
});

test('a real server behind the edge: pages, API and terminal all refuse whoever is not an operator', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-gate-'));
    /* (A conversation there: the one decision opens a terminal only on something that exists.) */
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'demo', tool: 'shell', memoryMb: 512, phase: 'ready' }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: ['owner@example.com'], publicOrigin: 'https://clav.example.com' });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (email) => (email ? { 'x-forwarded-email': email } : {});

    for (const path of ['/', '/app.js', '/api/conversations', '/api/tools']) {
        assert.equal((await fetch(base + path)).status, 403, `${path} with no identity`);
        assert.equal((await fetch(base + path, { headers: as('guest@example.com') })).status, 403, `${path} as a stranger`);
        assert.equal((await fetch(base + path, { headers: as('owner@example.com') })).status, 200, `${path} as the operator`);
    }
    const create = (headers) => fetch(`${base}/api/conversations`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"name":"x","tool":"nope"}' });
    assert.equal((await create({ ...as('owner@example.com'), origin: 'https://evil.example' })).status, 403, 'the operator, but from another site');
    assert.equal((await create({ ...as('owner@example.com'), origin: 'https://clav.example.com' })).status, 400, 'reaches the API (which refuses the tool)');

    const attach = (headers) => new Promise((done) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}/terminal?c=demo`, { headers });
        ws.on('open', () => { ws.close(); done('opened'); });
        ws.on('error', () => done('refused'));
    });
    assert.equal(await attach({ origin: 'https://clav.example.com' }), 'refused', 'terminal with no identity');
    assert.equal(await attach({ origin: 'https://clav.example.com', ...as('guest@example.com') }), 'refused', 'terminal as a stranger');
    assert.equal(await attach({ origin: 'https://evil.example', ...as('owner@example.com') }), 'refused', 'terminal from another site');
    assert.equal(await attach({ origin: 'https://clav.example.com', ...as('owner@example.com') }), 'opened');
});

test('local mode: Host must name this machine (127.0.0.1, localhost, [::1]); behind the edge Host is not looked at (#650)', () => {
    const local = makeHostCheck(undefined);
    for (const host of ['127.0.0.1:7717', 'localhost:7717', '[::1]:7717', 'LOCALHOST:8080', '127.0.0.1']) assert.equal(local({ host }), true, host);
    for (const host of ['evil.example:7717', 'evil.example', '127.0.0.1.evil.example:7717', 'localhost.evil.example:7717', '0.0.0.0:7717', 'localhost:7717@evil', '', undefined]) {
        assert.equal(local({ host }), false, String(host));
    }
    assert.equal(local({}), false, 'no Host at all');
    assert.equal(makeHostCheck('https://clav.example.com')({ host: '127.0.0.1:4180' }), true);
});

test('local mode: a DNS-rebinding page (Host and Origin evil.example) gets 403 on pages, API and terminal; this machine\'s names pass (#650)', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-rebind-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'demo', tool: 'shell', memoryMb: 512, phase: 'ready' }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const port = server.address().port;
    /* fetch cannot set Host: node:http does. */
    const ask = (path, host, { method = 'GET', origin, body } = {}) => new Promise((done, fail) => {
        const r = httpRequest({ host: '127.0.0.1', port, path, method, headers: { host, ...(origin ? { origin } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
        r.on('error', fail); r.end(body);
    });
    const evil = `evil.example:${port}`;
    for (const path of ['/', '/app.js', '/api/conversations', '/api/tools', '/api/ext/status', '/c/']) {
        assert.equal(await ask(path, evil), 403, `${path} by a rebinding page`);
    }
    const make = { method: 'POST', body: '{"name":"x","tool":"nope"}' };
    assert.equal(await ask('/api/conversations', evil, { ...make, origin: `http://${evil}` }), 403, 'Origin == Host, but not this machine');
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
        assert.equal(await ask('/', host), 200, `the page at ${host}`);
        assert.equal(await ask('/api/conversations', host), 200, `the API at ${host}`);
        assert.equal(await ask('/api/conversations', host, { ...make, origin: `http://${host}` }), 400, `reaches the API at ${host} (which refuses the tool)`);
    }

    const attach = (host) => new Promise((done) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal?c=demo`, { headers: { host, origin: `http://${host}` } });
        ws.on('open', () => { ws.close(); done('opened'); });
        ws.on('unexpected-response', (_req, res) => { done(`refused ${res.statusCode}`); });
        ws.on('error', () => done('refused'));
    });
    assert.equal(await attach(evil), 'refused 403', 'terminal by a rebinding page');
    assert.equal(await attach(`localhost:${port}`), 'opened', 'terminal from this machine');
});
