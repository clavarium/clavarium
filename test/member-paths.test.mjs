/* A MEMBER, ON EVERY ROUTE ITS PAGE USES (13-12): each route the members' table lets through, answered for its own
   conversation and refused for one it was not given -- not only the gate's decision, the answer itself. The routes
   no test reached as a member before: health, the chat's search, a file and a reminder sent, restart, resume, the
   Access overview. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import http from 'node:http';
import { startHome, FILES } from '../server/main.mjs';
import { People } from '../server/people.mjs';
import { Grants } from '../server/grants.mjs';
import { Operators } from '../server/operators.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';

async function bench(t, { accounts = [OWNER, KID, AUNT], roles, prep } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true }); writeFileSync(join(dir, 'resources', 'photos', 'beach.txt'), 'sea');
    mkdirSync(join(dir, 'resources', 'bank'), { recursive: true }); writeFileSync(join(dir, 'resources', 'bank', 'statement.txt'), 'money');
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'write' } }, { name: 'bank', type: 'folder', attachments: { work: 'write' } }]));
    /* `roles`: { email: 'member' } (the others administrators), or the lists as written ({ admins, members }). */
    if (roles) writeFileSync(join(dir, 'people.json'), JSON.stringify(roles.admins ? roles : { admins: accounts.filter((e) => roles[e] !== 'member'), members: accounts.filter((e) => roles[e] === 'member') }));
    prep?.(dir);
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: accounts, publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method, origin } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { ...(who ? { 'x-forwarded-email': who } : {}), origin: origin ?? ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const terminal = (who, path) => new Promise((done) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: { origin: ORIGIN, ...(who ? { 'x-forwarded-email': who } : {}) } });
        ws.on('open', () => { ws.close(); done('opened'); });
        ws.on('error', () => done('refused'));
    });
    return { dir, base, as, terminal };
}


/* What it builds is done before the bench goes: nothing written once its folder is removed. */
const settled = async (b) => {
    for (let i = 0; i < 100; i++) {
        const all = await (await b.as(OWNER, '/api/conversations')).json();
        if (all.every((c) => c.phase === 'ready' || c.phase === 'failed')) return;
        await new Promise((r) => setTimeout(r, 100));
    }
};
const ROLES = { roles: { [KID]: 'member', [AUNT]: 'member' } };
/* (The folders of these benches are attached to their conversations: a terminal given is confirmed, as the page does.) */
const give = (b, who, conversation, chat, terminal = false) => b.as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat, terminal, ...(terminal ? { confirm: true } : {}) } });


test('its conversation\'s chat search: read where it was given, refused elsewhere; its health only where it may change its settings', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'read');
    await settled(b);
    /* TWO LEVELS (19-12, the owner): one who only reads a conversation is never called for its machine. */
    assert.equal((await b.as(KID, '/api/conversations/family/health')).status, 403, 'a reader: nothing of its health');
    for (const path of ['/talk/search?q=hello', '/talk/tags']) {
        /* The same answer as an administrator's (its chat off here: the same 409), never a refusal. */
        const mine = await b.as(KID, `/api/conversations/family${path}`);
        assert.equal(mine.status, (await b.as(OWNER, `/api/conversations/family${path}`)).status, `${path}: ${await mine.clone().text()}`);
        assert.notEqual(mine.status, 403);
        assert.equal((await b.as(KID, `/api/conversations/work${path}`)).status, 403, `${path}: not given`);
        assert.equal((await b.as(AUNT, `/api/conversations/family${path}`)).status, 403, `${path}: another member`);
    }
    await give(b, AUNT, 'family', 'write');
    await settled(b);
    assert.equal((await b.as(AUNT, '/api/conversations/family/health')).status, (await b.as(OWNER, '/api/conversations/family/health')).status, 'who may change its settings: as its owner');
});

test('a reminder and a file sent in its chat: written where it may write, refused where it only reads', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write');
    await give(b, AUNT, 'family', 'read');
    await settled(b);
    const remind = (who) => b.as(who, '/api/conversations/family/talk/remind', { body: { text: 'water the plants', in: '2h' } });
    const file = (who) => fetch(`${b.base}/api/conversations/family/talk/file?name=note.txt`, { method: 'POST', body: 'hello',
        headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/octet-stream' } });
    for (const [name, call] of [['remind', remind], ['file', file]]) {
        const r = await call(KID);
        assert.notEqual(r.status, 403, `${name}: ${await r.clone().text()}`);
        assert.equal(r.status, (await call(OWNER)).status, `${name}: as an administrator`);
        assert.equal((await call(AUNT)).status, 403, `${name}: read only`);
    }
    assert.equal((await b.as(KID, '/api/conversations/work/talk/remind', { body: { text: 'x', in: '2h' } })).status, 403, 'not given');
});

test('restart and wake: its own conversation\'s; never one it was only given, even to write', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'write', true);
    await b.as(OWNER, `/api/operators/${encodeURIComponent(KID)}/quota`, { body: { mb: 2048, diskGb: 20, cpus: 2 } });
    assert.equal((await b.as(KID, '/api/conversations', { body: { title: 'Mine', tool: 'shell', memoryMb: 1024 } })).status, 201);
    await settled(b);
    for (const verb of ['restart', 'resume']) {
        assert.notEqual((await b.as(KID, `/api/conversations/mine/${verb}`, { body: {} })).status, 403, `${verb}: its own`);
        assert.equal((await b.as(KID, `/api/conversations/family/${verb}`, { body: {} })).status, 403, `${verb}: only given`);
        assert.equal((await b.as(AUNT, `/api/conversations/mine/${verb}`, { body: {} })).status, 403, `${verb}: another member's`);
    }
});

test('the Access overview: what it may read only -- its own and what it was given, nothing of the rest', async (t) => {
    const b = await bench(t, ROLES);
    await give(b, KID, 'family', 'read');
    await settled(b);
    const r = await b.as(KID, '/api/access/overview');
    assert.equal(r.status, 200, await r.clone().text());
    const text = await r.text();
    assert.ok(!/"work"|"bank"/.test(text), 'nothing of a conversation or a folder it was not given');
    const admin = await (await b.as(OWNER, '/api/access/overview')).text();
    assert.ok(/work/.test(admin), 'the administrator sees it');
});
