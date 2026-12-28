/* SHOWN ON A TV, END TO END, NO TV (16-12, a prototype): the server as it runs, a box paired on its socket, a fake
   Cast receiver (TLS, self-signed, Default Media Receiver) that fetches what it is told to LOAD as a TV does. The box
   answers cast.show with the firmware's own sender (CLAVARIUM_CAST_SENDER: cast-send, built from clavarium-gambeli
   main/cast.c by test/cast-send/build.sh) when given, else with the same steps in JS. Skipped without openssl. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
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
    assert.deepEqual((await found.json()).devices, [{ ...DEVICE, protocol: 'googlecast', kind: 'unknown' }]);

    const shown = await as(OWNER, `/api/boxes/${box.id}/cast/show`, { device: DEVICE.id, image: PNG.toString('base64'), type: 'image/png' });
    const said = await shown.json();
    assert.equal(shown.status, 200, JSON.stringify(said));
    assert.deepEqual(said, { ok: true, device: DEVICE.id, fingerprint: tv.fingerprint, type: 'image/png' }, 'the TV\'s own certificate, as the sender pinned it');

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
    assert.ok(events.includes('cast to Simulated TV'), 'the show is logged');
    for (const [where, text] of [['server output', written.join('\n')], ['events', events], ['answer', JSON.stringify(said)]]) assert.ok(!text.includes(token), `the token in ${where}`);
});

/* THE AI CASTS, END TO END (19-12): the conversation's own Tether tools (voicebox-cast-find, voicebox-cast), as its MCP
   server answers them, through the keeper of this server and its voice box connector, to the box on its socket and the
   fake TV. Refused until the box's owner gives the right to cast; then a file of the machine is shown on the TV. */
test('the AI casts through Tether: refused without the right to cast, then found with its kind and shown on the TV', { skip: cert ? false : 'no openssl', timeout: 120_000 }, async (t) => {
    const { PassThrough } = await import('node:stream');
    const { serve: tetherServe } = await import('clavarium-tether/server');
    const dir = mkdtempSync(join(tmpdir(), 'clv-cast-ai-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID], publicOrigin: ORIGIN, castAgainMs: AGAIN_MS });
    const base = `http://127.0.0.1:${server.address().port}`;
    const tv = await fakeReceiver({ ...cert, resolve: (url) => base + new URL(url).pathname });
    t.after(async () => { await tv.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    const as = (who, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

    const { code } = await (await as(OWNER, '/api/boxes/code', { conversation: 'family', name: 'Salon' })).json();
    const box = await (await as(OWNER, '/c/api/box/pair', { code })).json();
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/c/api/box/ws`, { headers: { Authorization: `Bearer ${box.key}` } });
    t.after(() => ws.close());
    const DEVICE = { id: 'simulated-tv', name: 'Salon TV', model: 'Chromecast', ip: '127.0.0.1', port: tv.port };
    const SPEAKER = { id: 'simulated-nest', name: 'Kitchen', model: 'Google Nest Mini', ip: '127.0.0.1', port: tv.port };
    const told = [];
    ws.on('message', async (d, binary) => {
        if (binary) return;
        const m = JSON.parse(String(d));
        if (m.t === 'cast.find') { told.push(m.t); ws.send(JSON.stringify({ t: 'cast.found', id: m.id, devices: [DEVICE, SPEAKER] })); }
        if (m.t === 'cast.show') { told.push(m.t); ws.send(JSON.stringify({ ...(await jsSender({ ip: DEVICE.ip, port: DEVICE.port, url: m.url, type: m.type, device: m.device })), id: m.id })); }
    });
    await new Promise((ok, ko) => { ws.on('open', ok); ws.on('error', ko); });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.53-next.1', volume: 50, muted: false }));
    for (let i = 0; i < 100 && !(await (await as(OWNER, '/api/boxes')).json()).find((x) => x.id === box.id)?.online; i++) await new Promise((r) => setTimeout(r, 20));

    /* The conversation's Tether folder, as its machine sees it (its work folder, kept here), and its MCP server. */
    const side = join(dir, 'work', 'family', '.tether'); mkdirSync(side, { recursive: true });
    const input = new PassThrough(); const output = new PassThrough();
    const rl = tetherServe(side, { input, output, wait: 60_000 });
    t.after(() => { rl.close(); input.end(); });
    let buffer = ''; const answers = new Map();
    output.on('data', (c) => { buffer += c; let i; while ((i = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); const m = JSON.parse(line); answers.get(m.id)?.(m); } });
    let n = 0;
    const call = (name, args) => new Promise((done) => { n += 1; answers.set(n, done); input.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } })}\n`); });
    const targets = await call('targets', {});
    const target = /voicebox-[0-9a-f]{8}/.exec(targets.result.content[0].text)?.[0];
    assert.ok(target, `the box among its targets: ${targets.result.content[0].text}`);

    /* No right to cast yet: refused, nothing reaches the box. */
    const refused = await call('voicebox-cast-find', { target });
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /may not cast/);
    assert.deepEqual(told, []);

    /* Its owner gives it (the box's page, Access, « Show and play elsewhere »). */
    assert.deepEqual(await (await as(OWNER, `/api/boxes/${box.id}/cast-right`, { on: true })).json(), { cast: true });
    const found = await call('voicebox-cast-find', { target });
    assert.ok(!found.result.isError, found.result.content[0].text);
    assert.match(found.result.content[0].text, /Salon TV \(id simulated-tv\): screen, Chromecast, googlecast/);
    assert.match(found.result.content[0].text, /Kitchen \(id simulated-nest\): speaker, Google Nest Mini, googlecast/);

    /* A picture of its machine, on the TV; a picture refused on the speaker before anything is sent. */
    const picture = join(dir, 'plan.png'); writeFileSync(picture, PNG);
    const onSpeaker = await call('voicebox-cast', { target, device: 'simulated-nest', path: picture, why: 'The plan.' });
    assert.equal(onSpeaker.result.isError, true); assert.match(onSpeaker.result.content[0].text, /a sound only/);
    const shown = await call('voicebox-cast', { target, device: 'simulated-tv', path: picture, why: 'The plan.' });
    assert.ok(!shown.result.isError, shown.result.content[0].text);
    assert.match(shown.result.content[0].text, /Cast \(image\/png\)/);
    assert.deepEqual(told, ['cast.find', 'cast.show']);
    assert.equal(told.filter((x) => x === 'cast.show').length, 1);
    assert.equal(tv.seen.fetches.length, 1);
    assert.equal(tv.seen.fetches[0].contentType, 'image/png');
    assert.deepEqual(tv.seen.fetches[0].bytes, PNG);

    /* Taken back: refused again. */
    await as(OWNER, `/api/boxes/${box.id}/cast-right`, { on: false });
    assert.equal((await call('voicebox-cast', { target, device: 'simulated-tv', url: 'https://example.org/a.jpg', type: 'image' })).result.isError, true);
    assert.equal(told.filter((x) => x === 'cast.show').length, 1);
});
