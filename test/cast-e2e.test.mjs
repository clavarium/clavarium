/* SHOWN ON A TV, END TO END, NO TV (16-12, a prototype): the server as it runs, a box paired on its socket, a fake
   Cast receiver (TLS, self-signed, Default Media Receiver) that fetches what it is told to LOAD as a TV does. The box
   answers cast.show with the firmware's own sender (CLAVARIUM_CAST_SENDER: cast-send, built from clavarium-gambeli
   main/cast.c by test/cast-send/build.sh) when given, else with the same steps in JS. Skipped without openssl. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import WebSocket from 'ws';
import { startHome } from '../server/main.mjs';
import { selfSigned, fakeReceiver, jsSender, DEFAULT_APP, NS } from './cast-send/castv2.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const ORIGIN = 'https://clav.example.com';
const AGAIN_MS = 1500;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000, 3)]);
const SENDER = process.env.CLAVARIUM_CAST_SENDER;
const cert = selfSigned();

/* The firmware's sender, run once as the box runs it on cast.show; its answer is its last line. */
const firmwareSender = ({ ip, port, url, type, device }) => new Promise((done) => {
    execFile(SENDER, [ip, String(port), url, type, device], { timeout: 30_000 }, (error, stdout) => {
        const line = String(stdout).trim().split('\n').at(-1);
        try { done(JSON.parse(line)); } catch { done({ t: 'cast.failed', why: `cast-send: ${error?.message ?? 'no answer'}` }); }
    });
});

test(`a TV, end to end: found, shown, fetched once by the TV, then gone; never in a log; a member refused (sender: ${SENDER ? 'the firmware\'s cast-send' : 'JS'})`, { skip: cert ? false : 'no openssl', timeout: 90_000 }, async (t) => {
    if (SENDER) assert.ok(existsSync(SENDER), `CLAVARIUM_CAST_SENDER: ${SENDER} not found`);
    /* Everything the server writes, kept to look for the address in. */
    const written = [];
    const keep = (stream) => { const was = stream.write.bind(stream); stream.write = (chunk, ...rest) => { written.push(String(chunk)); return was(chunk, ...rest); }; return () => { stream.write = was; }; };
    const unkeep = [keep(process.stdout), keep(process.stderr)];
    const consoles = ['log', 'error', 'warn', 'info'].map((k) => { const was = console[k]; console[k] = (...a) => { written.push(format(...a)); }; return () => { console[k] = was; }; });
    t.after(() => { for (const u of [...unkeep, ...consoles]) u(); });

    const dir = mkdtempSync(join(tmpdir(), 'clv-cast-e2e-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN, castAgainMs: AGAIN_MS });
    const base = `http://127.0.0.1:${server.address().port}`;
    const tv = await fakeReceiver({ ...cert, resolve: (url) => base + new URL(url).pathname });
    t.after(async () => { await tv.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    const as = (who, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

    /* A box, paired and on its socket: it finds the fake TV, and shows on it with the sender. */
    const { code } = await (await as(OWNER, '/api/boxes/code', { conversation: 'family', name: 'Test room' })).json();
    const box = await (await as(OWNER, '/c/api/box/pair', { code })).json();
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/c/api/box/ws`, { headers: { Authorization: `Bearer ${box.key}` } });
    t.after(() => ws.close());
    const DEVICE = { id: 'simulated-tv', name: 'Simulated TV', model: 'fake receiver', ip: '127.0.0.1', port: tv.port };
    let told = null;
    ws.on('message', async (d, binary) => {
        if (binary) return;
        const m = JSON.parse(String(d));
        if (m.t === 'cast.find') ws.send(JSON.stringify({ t: 'cast.found', id: m.id, devices: [DEVICE] }));
        if (m.t === 'cast.show') {
            told = m;
            const answer = await (SENDER ? firmwareSender : jsSender)({ ip: DEVICE.ip, port: DEVICE.port, url: m.url, type: m.type, device: m.device });
            ws.send(JSON.stringify({ ...answer, id: m.id }));
        }
    });
    await new Promise((ok, ko) => { ws.on('open', ok); ws.on('error', ko); });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.53-next.1', volume: 50, muted: false }));
    for (let i = 0; i < 100 && !(await (await as(OWNER, '/api/boxes')).json()).find((x) => x.id === box.id)?.online; i++) await new Promise((r) => setTimeout(r, 20));

    /* A member: refused, even to search. */
    for (const what of ['find', 'show']) {
        const r = await as(KID, `/api/boxes/${box.id}/cast/${what}`, { device: DEVICE.id, image: PNG.toString('base64'), type: 'image/png' });
        assert.equal(r.status, 403, what);
    }
    assert.equal(told, null, 'nothing sent to the box for a member');

    const found = await as(OWNER, `/api/boxes/${box.id}/cast/find`, {});
    assert.equal(found.status, 200);
    assert.deepEqual((await found.json()).devices, [DEVICE]);

    const shown = await as(OWNER, `/api/boxes/${box.id}/cast/show`, { device: DEVICE.id, image: PNG.toString('base64'), type: 'image/png' });
    const said = await shown.json();
    assert.equal(shown.status, 200, JSON.stringify(said));
    assert.deepEqual(said, { ok: true, device: DEVICE.id, fingerprint: tv.fingerprint }, 'the TV\'s own certificate, as the sender pinned it');

    /* What the TV was asked, and what it fetched. */
    const types = tv.seen.messages.map((m) => `${m.ns.split('.').pop()}:${m.type}`);
    assert.deepEqual(types.filter((x) => !x.startsWith('heartbeat')).slice(0, 4), ['connection:CONNECT', 'receiver:LAUNCH', 'connection:CONNECT', 'media:LOAD']);
    assert.equal(tv.seen.messages.find((m) => m.type === 'LAUNCH').data.appId, DEFAULT_APP);
    assert.ok(tv.seen.pong, 'it answered the TV\'s PING');
    assert.ok(tv.seen.messages.some((m) => m.ns === NS.conn && m.type === 'CLOSE'), 'it left cleanly');
    assert.equal(tv.seen.fetches.length, 1);
    const [fetched] = tv.seen.fetches;
    assert.equal(fetched.url, told.url);
    assert.equal(fetched.contentType, 'image/png');
    assert.equal(fetched.status, 200);
    assert.deepEqual(fetched.bytes, PNG);

    /* Its window, then gone. */
    const token = new URL(told.url).pathname.split('/').pop();
    assert.match(token, /^[A-Za-z0-9_-]{32}$/);
    assert.equal((await fetch(base + new URL(told.url).pathname, { headers: { range: 'bytes=0-7' } })).status, 206, 'a retry within its window');
    await new Promise((r) => setTimeout(r, AGAIN_MS + 300));
    assert.equal((await fetch(base + new URL(told.url).pathname)).status, 404, 'after its window');

    /* Never in a log: what the server wrote, its events, the answers. */
    const events = await (await as(OWNER, '/api/events')).text();
    assert.ok(events.includes('shown on a TV'), 'the show is logged');
    for (const [where, text] of [['server output', written.join('\n')], ['events', events], ['answer', JSON.stringify(said)]]) assert.ok(!text.includes(token), `the token in ${where}`);
});
