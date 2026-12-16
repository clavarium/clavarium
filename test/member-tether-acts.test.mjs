/* A MEMBER'S TETHER ACTS (13-12): what the handler answers a member who gives an access to a conversation (level),
   decides a call waiting, stops an autonomy, removes an access -- compared with an administrator's. Through the real
   server for what needs no AI (level, remove-target); with the real Tethers and its keeper for what an AI asks
   (decide, lease-stop): the member's route as main.mjs takes it -- the members' table, the one gate, then the
   handler told who it is (`request.member`). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keeper } from 'clavarium-tether/host';
import { handleApi } from '../server/api.mjs';
import { Tethers } from '../server/tethers.mjs';
import { memberRoute, gate } from '../server/access.mjs';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';
const T0 = '2026-11-01T10:00:00.000Z';
const BOX = 'cccccccc-dddd-4eee-8fff-000000000001';

/* ---------- through the real server: level and remove-target ---------- */
async function server(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-tether-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    writeFileSync(join(dir, 'boxes.json'), JSON.stringify([{ id: BOX, name: 'Kitchen', conversation: null, keyHash: '00', createdAt: T0 }]));
    mkdirSync(join(dir, 'tether'), { recursive: true });
    const mcp = (id, title) => ({ id, title, kind: 'mcp', connector: 'mcp', config: { url: `https://${id}.example.com` }, grants: {}, createdAt: T0 });
    writeFileSync(join(dir, 'tether', 'state.json'), JSON.stringify({ v: 1, targets: { slack: mcp('slack', 'Slack'), bank: mcp('bank', 'Bank') } }));
    const s = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { s.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${s.address().port}`;
    const as = (who, path, { body, method } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const give = (who, conversation, chat) => as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat } });
    const state = async (who) => (await as(who, '/api/tether')).json();
    return { as, give, state };
}

test('an access it owns given to a conversation it may write in: the same answer and the same grant as an administrator\'s; never more of another\'s', async (t) => {
    const b = await server(t);
    assert.equal((await b.as(OWNER, '/api/assets/access/slack/owner', { method: 'PUT', body: { owner: KID } })).status, 200);
    await b.give(KID, 'family', 'write');
    const level = (who, target, agent, lv) => b.as(who, '/api/tether/level', { body: { target, agent, level: lv } });
    const kid = await level(KID, 'slack', 'conversation:family', 'propose');
    const admin = await level(OWNER, 'bank', 'conversation:family', 'propose');
    assert.equal(kid.status, 200, await kid.clone().text());
    assert.equal(kid.status, admin.status);
    assert.deepEqual(Object.keys(await kid.json()).sort(), Object.keys(await admin.json()).sort());
    const slack = (await b.state(OWNER)).targets.find((x) => x.id === 'slack');
    assert.equal(slack.grants['conversation:family']?.level, 'propose', 'given, as the administrator reads it');
    /* Changed and taken back by it, as an administrator does. */
    assert.equal((await level(KID, 'slack', 'conversation:family', 'watch')).status, 200);
    assert.equal((await b.state(OWNER)).targets.find((x) => x.id === 'slack').grants['conversation:family']?.level, 'watch');
    /* Refused: an access it does not own, a conversation it may not write in, another member on its access. */
    assert.equal((await level(KID, 'bank', 'conversation:family', 'watch')).status, 403, 'not its access');
    assert.equal((await level(KID, 'slack', 'conversation:work', 'watch')).status, 403, 'not its conversation');
    assert.equal((await level(KID, 'slack', 'person:aunt@example.com', 'watch')).status, 403, 'only to a conversation');
    assert.equal((await level(AUNT, 'slack', 'conversation:family', 'free')).status, 403, 'another member');
    /* What it reads after: its access, the grants on conversations it may read -- never work's; the bank, given to
       « family » by the administrator, shown to be read there (16-12, the owner's rule), not its, never changed by it. */
    await level(OWNER, 'slack', 'conversation:work', 'watch');
    const seen = await b.state(KID);
    assert.deepEqual(seen.targets.map((x) => x.id).sort(), ['bank', 'slack']);
    const bank = seen.targets.find((x) => x.id === 'bank');
    assert.equal(bank.mine, false);
    assert.deepEqual(Object.keys(bank.grants), ['conversation:family']);
    assert.deepEqual(Object.keys(seen.targets.find((x) => x.id === 'slack').grants), ['conversation:family']);
    assert.ok(!JSON.stringify(seen).includes('conversation:work'));
    const taken = await level(KID, 'slack', 'conversation:family', null);
    assert.equal(taken.status, 200, await taken.clone().text());
    assert.equal((await b.state(OWNER)).targets.find((x) => x.id === 'slack').grants['conversation:family'], undefined, 'taken back');
});

test('its voice box given to a conversation it may write in (Tether\'s voicebox access): the same as an administrator\'s', async (t) => {
    const b = await server(t);
    assert.equal((await b.as(OWNER, `/api/assets/box/${BOX}/owner`, { method: 'PUT', body: { owner: KID } })).status, 200);
    /* (The box's access is made when the boxes change: named once.) */
    await b.as(OWNER, `/api/boxes/${BOX}/rename`, { body: { name: 'Kitchen' } });
    const box = (await b.state(OWNER)).targets.find((x) => x.kind === 'voicebox');
    assert.ok(box, 'the box\'s access');
    assert.deepEqual((await b.state(KID)).targets.map((x) => [x.id, x.mine]), [[box.id, true]]);
    await b.give(KID, 'family', 'write');
    const r = await b.as(KID, '/api/tether/level', { body: { target: box.id, agent: 'conversation:family', level: 'free' } });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal((await b.state(OWNER)).targets.find((x) => x.id === box.id).grants['conversation:family']?.level, 'free');
    assert.equal((await b.as(AUNT, '/api/tether/level', { body: { target: box.id, agent: 'conversation:family', level: 'watch' } })).status, 403);
});

test('an access removed by its owner: gone for everyone, as an administrator removes one; refused to another member and on another\'s', async (t) => {
    const b = await server(t);
    assert.equal((await b.as(OWNER, '/api/assets/access/slack/owner', { method: 'PUT', body: { owner: KID } })).status, 200);
    assert.equal((await b.as(AUNT, '/api/tether/remove-target', { body: { target: 'slack' } })).status, 403, 'another member');
    assert.equal((await b.as(KID, '/api/tether/remove-target', { body: { target: 'bank' } })).status, 403, 'not its access');
    const kid = await b.as(KID, '/api/tether/remove-target', { body: { target: 'slack' } });
    assert.equal(kid.status, 200, await kid.clone().text());
    assert.deepEqual((await b.state(OWNER)).targets.filter((x) => x.kind === 'mcp').map((x) => x.id), ['bank']);
    assert.deepEqual((await b.state(KID)).targets, [], 'nothing left of it');
    /* Its owner's line went with it: a new access of that name is not its. */
    assert.equal((await b.as(KID, '/api/assets/access/slack/access')).status, 403);
});

/* ---------- with the real Tethers: calls waiting and autonomies ---------- */
/* Who has what, as the one decision would say it (ownership.mjs): owner of a thing, or its letters. */
const PEOPLE = {
    [KID]: { own: ['conversation:kid-own', `box:${BOX}`], letters: { 'conversation:kid-own': 'rwx', 'conversation:family': 'r', [`box:${BOX}`]: 'rw' } },
    [AUNT]: { own: [], letters: { 'conversation:family': 'rw' } },
};
const decides = (email) => (t) => { const p = PEOPLE[email]; return t.letter === 'own' ? p.own.includes(t.asset) : String(p.letters[t.asset] ?? '').includes(t.letter); };

function tethered(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-tether-acts-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work, { recursive: true });
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    let k = null; const ran = [];
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['kid-own', 'family', 'work'], secrets: { reveal: () => null },
        connectors: { voicebox: { run: async (verb, target, a) => { ran.push([verb, target.id, a.level]); return { text: 'done' }; } } }, make: (d, o) => (k = keeper(d, o)) });
    t.after(() => k?.close());
    /* Two boxes as Tether accesses: the kid's, and one of the administrator's. */
    const store = tethers.store();
    store.putTarget({ id: 'voicebox-kitchen', title: 'Voice box Kitchen', kind: 'voicebox', connector: 'voicebox', config: { box: BOX } });
    store.putTarget({ id: 'voicebox-office', title: 'Voice box Office', kind: 'voicebox', connector: 'voicebox', config: { box: 'dddddddd-dddd-4eee-8fff-000000000002' } });
    for (const c of ['kid-own', 'family', 'work']) for (const target of ['voicebox-kitchen', 'voicebox-office']) tethers.act('level', { target, agent: `conversation:${c}`, level: 'propose' });
    const ask = (c, target, verb = 'voicebox.volume', args = { level: 30 }) => k.act(verb, { ...(target ? { target } : {}), ...args }, { id: `conversation:${c}`, kind: 'agent', name: c });
    const named = { conversations: { list: () => [] }, headers: {}, originOk: () => true, tethers, team: { ownership: { assetOf: (kind, id) => `${kind}:${id}` } } };
    const PARAMS = /handleApi\(([^)]*)\)/.exec(handleApi.toString())[1].split(',').map((p) => p.split('=')[0].trim());
    /* One call as main.mjs makes it: an administrator straight to the handler; a member through its table and the gate. */
    const call = async (who, method, path, body) => {
        let member;
        if (who !== OWNER) {
            const found = memberRoute(method, path);
            if (!found) return { status: 403 };
            const ctx = { approval: (id) => tethers.waiting(id), lease: (id) => tethers.lease(id),
                tetherAsset: (id) => { const x = store.target(String(id ?? '')); return !x ? '' : x.kind === 'voicebox' ? `box:${x.config.box}` : `access:${x.id}`; } };
            const check = decides(who);
            const passed = gate(found.line[2](found.hit, body, ctx), check);
            if (!passed.ok) return { status: 403, body: { error: passed.why } };
            const may = (asset, letter) => gate([{ asset, letter }], check).ok;
            member = { email: who, may, mayRead: (a) => may(a, 'r'), still: () => true };
        }
        const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json' }, ...(member ? { member, readFirst: body } : {}) });
        let status; let text = '';
        const response = { writeHead: (s) => { status = s; return { end: (x) => { text = x; } }; } };
        await handleApi(request, response, ...PARAMS.slice(2).map((p) => named[p]));
        return { status, body: JSON.parse(text) };
    };
    return { tethers, ask, call, ran, store };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const waitingIds = async (b, who) => (await b.call(who, 'GET', '/api/tether')).body.approvals.map((q) => q.id);

test('a call its own conversation\'s AI asks: shown to it with its card, decided by it -- done, as when an administrator says yes', async (t) => {
    const b = tethered(t);
    const asked = b.ask('kid-own', 'voicebox-office');
    await tick();
    const [q] = (await b.call(OWNER, 'GET', '/api/tether')).body.approvals;
    assert.ok(q, 'waiting');
    const seen = (await b.call(KID, 'GET', '/api/tether')).body.approvals;
    assert.deepEqual(seen.map((x) => x.id), [q.id]);
    assert.ok(seen[0].view, 'its card');
    assert.deepEqual(await waitingIds(b, AUNT), [], 'not another member\'s to see');
    assert.equal((await b.call(AUNT, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' })).status, 403, 'not another member\'s to decide');
    assert.ok(b.tethers.waiting(q.id), 'still waiting');
    const r = await b.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const done = await asked;
    assert.equal(done.ok, true, done.text);
    assert.deepEqual(b.ran, [['voicebox.volume', 'voicebox-office', 30]], 'its act was done');
    assert.equal(b.tethers.waiting(q.id), null);
});

test('a call on its own voice box, from a conversation it only reads: decided by it (no); one of another\'s conversation on another\'s box: never shown nor decided', async (t) => {
    const b = tethered(t);
    const fromFamily = b.ask('family', 'voicebox-kitchen');
    const fromWork = b.ask('work', 'voicebox-office');
    await tick();
    const all = (await b.call(OWNER, 'GET', '/api/tether')).body.approvals;
    const family = all.find((q) => q.agent.id === 'conversation:family'); const work = all.find((q) => q.agent.id === 'conversation:work');
    assert.ok(!(await waitingIds(b, KID)).includes(work.id), 'never another\'s');
    assert.equal((await b.call(KID, 'POST', '/api/tether/decide', { id: work.id, decision: 'yes' })).status, 403);
    assert.equal((await b.call(AUNT, 'POST', '/api/tether/decide', { id: family.id, decision: 'yes' })).status, 403, 'writing in its conversation is not owning it');
    assert.equal((await b.call(KID, 'POST', '/api/tether/decide', { id: family.id, decision: 'no' })).status, 200);
    assert.equal((await fromFamily).ok, false, 'refused, as it said');
    /* The administrator's own: decided by them, the same answer. */
    assert.equal((await b.call(OWNER, 'POST', '/api/tether/decide', { id: work.id, decision: 'yes' })).status, 200);
    assert.equal((await fromWork).ok, true);
    assert.deepEqual(b.ran, [['voicebox.volume', 'voicebox-office', 30]], 'only the one said yes to');
    /* Decided already: no longer a member's to decide (the gate finds nothing waiting). */
    assert.equal((await b.call(KID, 'POST', '/api/tether/decide', { id: family.id, decision: 'yes' })).status, 403);
});

/* Its calls waiting are shown by the owner of an access (access:<id>), but a voice box's access is its box
   (box:<id>, as the gate reads it): the call it may decide is not in its list. */
test('a call on its own voice box, from a conversation it only reads: shown to it, as the gate lets it decide it', async (t) => {
    const b = tethered(t);
    const asked = b.ask('family', 'voicebox-kitchen');
    await tick();
    const [q] = (await b.call(OWNER, 'GET', '/api/tether')).body.approvals;
    try { assert.deepEqual(await waitingIds(b, KID), [q.id]); } finally { await b.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' }); await asked; }
});

test('an autonomy of its own conversation: granted by it, stopped by it; another\'s never; every autonomy at once stays an administrator\'s', async (t) => {
    const b = tethered(t);
    const line = [{ target: 'voicebox-office', actions: ['voicebox.volume'] }];
    const lease = (c) => b.ask(c, '', 'lease', { lines: line, minutes: 10, estimate: 3, why: 'turn it down' });
    const mine = lease('kid-own'); const theirs = lease('work');
    await tick();
    const all = (await b.call(OWNER, 'GET', '/api/tether')).body.approvals;
    const qMine = all.find((q) => q.agent.id === 'conversation:kid-own');
    assert.deepEqual(await waitingIds(b, KID), [qMine.id], 'its autonomy asked, only');
    assert.equal((await b.call(KID, 'POST', '/api/tether/decide', { id: qMine.id, decision: 'yes' })).status, 200);
    const granted = await mine;
    assert.equal(granted.ok, true, granted.text);
    await b.call(OWNER, 'POST', '/api/tether/decide', { id: all.find((q) => q.agent.id === 'conversation:work').id, decision: 'yes' });
    const workLease = await theirs;
    /* Stopped: its own by it, as the administrator stops one; another's refused; all at once refused. */
    assert.equal((await b.call(AUNT, 'POST', '/api/tether/lease-stop', { id: granted.data.id })).status, 403, 'another member');
    assert.equal((await b.call(KID, 'POST', '/api/tether/lease-stop', { id: workLease.data.id })).status, 403, 'another\'s autonomy');
    assert.equal((await b.call(KID, 'POST', '/api/tether/lease-stop', {})).status, 403, 'every autonomy');
    const stopped = await b.call(KID, 'POST', '/api/tether/lease-stop', { id: granted.data.id });
    assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
    assert.equal(b.tethers.lease(granted.data.id), null, 'ended');
    assert.ok(b.tethers.lease(workLease.data.id), 'the other one runs on');
    const admin = await b.call(OWNER, 'POST', '/api/tether/lease-stop', { id: workLease.data.id });
    assert.equal(admin.status, stopped.status);
    assert.equal(b.tethers.lease(workLease.data.id), null);
});
