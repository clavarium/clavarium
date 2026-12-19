/* THE AI PROPOSES, THE PERSON DECIDES (#618, server/proposals.mjs). A conversation's AI cannot change any of its
   settings: it proposes one through Tether (`tether propose settings ...`), a card waits in its chat, and only a person
   with the rights the registry names says yes -- then the server applies it, by the functions Settings uses. Through
   the real Tethers and its keeper, the members' table and the one gate, as main.mjs takes a call. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keeper } from 'clavarium-tether/host';
import { handleApi } from '../server/api.mjs';
import { Tethers, SETTINGS } from '../server/tethers.mjs';
import { memberRoute, gate } from '../server/access.mjs';
import { Proposals, REGISTRY, SIZES, LIMITS, ACCESS_DURATIONS, guideLines, proposalView } from '../server/proposals.mjs';
import { readProbe } from '../server/health.mjs';
import { People } from '../server/people.mjs';
import { writeFileSync as writeFile } from 'node:fs';
import { ownText } from '../server/guide.mjs';
import { TOOLS } from '../server/apikeys.mjs';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const T0 = Date.parse('2026-12-18T10:00:00.000Z');

/* Who has what, as the one decision says it: owner of a thing, or its letters (give included). */
const PEOPLE = {
    [KID]: { own: ['conversation:den', 'folder:photos'], letters: { 'conversation:den': 'rwx', 'folder:photos': 'rwg', 'folder:taxes': 'r' }, quota: { mb: 4096, diskGb: 100, cpus: 4 } },
    [AUNT]: { own: [], letters: { 'conversation:den': 'rw', 'folder:photos': 'r' }, quota: { mb: 99999, diskGb: 999, cpus: 99 } },
};
const decides = (email) => (t) => { const p = PEOPLE[email]; return t.letter === 'own' ? p.own.includes(t.asset) : t.letter === 'give' ? String(p.letters[t.asset] ?? '').includes('g') : String(p.letters[t.asset] ?? '').includes(t.letter); };

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }

async function home(t, { den = {} } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-proposals-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work, { recursive: true });
    const conv = [{ name: 'den', phase: 'ready', work: 'kept', memoryMb: 1024, cpus: 1, diskGb: 8, hostCpus: 4, memoryMinMb: 768, ...den }];
    const done = [];
    const attached = { den: { photos: 'read' } };
    const conversations = {
        list: () => conv.map((c) => ({ ...c })),
        workSize: async () => ({ sizeMb: 2048, usedMb: 1900, minMb: 64, maxMb: 262144, running: true }),
        workGb: (c) => (c.workMb ?? 2048) / 1024,
        resize: async (name, p) => { done.push(['resize', name, p]); Object.assign(conv[0], Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined))); },
        resizeWork: async (name, mb) => { done.push(['work', name, mb]); },
    };
    const resources = {
        workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; },
        list: () => [{ name: 'photos', type: 'folder' }, { name: 'taxes', type: 'folder' }, { name: 'inbox', type: 'mailbox' }],
        of: (name) => Object.entries(attached[name] ?? {}).map(([n, access]) => ({ name: n, access })),
    };
    let clock = T0;
    const proposals = new Proposals({ conversations, resources, timed: new MemoryFile([]), now: () => clock,
        attach: async (name, resource, access) => { done.push(['attach', name, resource, access]); if (access === 'none') delete attached[name][resource]; else attached[name][resource] = access; } });
    let k = null;
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['den'], secrets: { reveal: () => null },
        connectors: { [SETTINGS]: proposals.connector() }, make: (d, o) => (k = keeper(d, o)) });
    t.after(() => k?.close());
    tethers.offerSettings();
    await tethers.act('state', {}, '');   /* its sides looked at: each conversation given its settings */
    const ai = { id: 'conversation:den', kind: 'agent', name: 'den' };
    /* What the server measured of its machine (health.mjs's record), as a test sets it. */
    const health = { record: null };
    proposals.health = { of: () => health.record };
    proposals.pending = (name) => tethers.proposalsWaiting(name);
    proposals.ask = (name, args) => tethers.proposeAs(name, args);
    proposals.gateCtx = { assetOf: (n) => `folder:${n}` };
    const told = []; const said = []; const ran = [];
    proposals.tell = async (name, line) => { told.push([name, line]); return true; };
    proposals.say = (name, event) => { said.push([name, event]); };
    proposals.exec = async (name, argv) => { ran.push(argv); return { code: 0, stdout: `9000\t${argv.at(-1)}\n5000\t${argv.at(-1) === '/' ? '/var' : '/work/build'}\n2000\t${argv.at(-1) === '/' ? '/home' : '/work/.cache'}\n900\t${argv.at(-1) === '/' ? '/usr' : '/work/logs'}\n100\t/x\n` }; };
    /* A machine proposal says what was tried first, unless a test leaves it out. */
    const ask = (item, values, more = {}) => k.act('propose', { target: SETTINGS, item, values: item === 'machine' && !('tried' in values) ? { ...values, tried: 'cleared caches' } : values, why: 'short of room', ...more }, ai);
    const store = tethers.store();
    const member = (email) => {
        const p = PEOPLE[email]; const may = (asset, letter) => gate([{ asset, letter }], decides(email)).ok;
        return { email, may, mayRead: (a) => may(a, 'r'), still: () => true, quota: () => p.quota,
            used: () => ({ mb: conv[0].memoryMb, diskGb: conv[0].diskGb + 2, cpus: conv[0].cpus }) };
    };
    const named = { conversations, headers: {}, originOk: () => true, tethers, talk: { proposals }, team: { ownership: { assetOf: (kind, id) => `${kind}:${id}` } } };
    const PARAMS = /handleApi\(([^)]*)\)/.exec(handleApi.toString())[1].split(',').map((p) => p.split('=')[0].trim());
    /* One call as main.mjs makes it: an administrator straight to the handler; a member through its table and the gate. */
    const call = async (who, method, path, body) => {
        let m;
        if (who !== OWNER) {
            const found = memberRoute(method, path);
            if (!found) return { status: 403 };
            const ctx = { approval: (id) => tethers.waiting(id), tetherAsset: () => '',
                proposalGate: (name, card) => proposals.gate(name, card, { assetOf: (n) => `folder:${n}` }),
                proposalUndoGate: (name, token) => proposals.undoGate(name, token) };
            const passed = gate(found.line[2](found.hit, body, ctx), decides(who));
            if (!passed.ok) return { status: 403, body: { error: passed.why } };
            m = member(who);
        }
        const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json' }, ...(m ? { member: m, readFirst: body } : {}) });
        let status; let text = '';
        const response = { writeHead: (s) => { status = s; return { end: (x) => { text = x; } }; } };
        try { await handleApi(request, response, ...PARAMS.slice(2).map((p) => named[p])); } catch (error) { return { status: error.status ?? 500, body: { error: error.message } }; }
        return { status, body: JSON.parse(text) };
    };
    const waiting = () => (k.approvals?.() ?? []);
    return { k, ai, ask, call, health, told, said, ran, done, attached, proposals, tethers, store, waiting, conv, tick: (ms) => { clock += ms; } };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('what its AI is told lists exactly the registry\'s items, and says it cannot change them itself', () => {
    const lines = guideLines();
    const listed = lines.filter((l) => l.startsWith('  - ')).map((l) => /^ {2}- ([a-z]+):/.exec(l)?.[1]);
    assert.deepEqual(listed, REGISTRY.map((x) => x.id));
    assert.match(lines[0], /cannot change your own settings/);
    assert.match(lines[0], new RegExp(`tether propose ${SETTINGS}`));
    assert.match(lines[1], /REAL, measured need/); assert.match(lines[1], /Clean up FIRST/); assert.match(lines[1], new RegExp(`over ${LIMITS.diskFullPercent} %`));
    for (const [k, d] of Object.entries(LIMITS.cooldownDays)) assert.match(lines[2], new RegExp(`${{ memory: 'memory', cpus: 'cores', disk: 'disk', work: 'work folder', access: 'an access' }[k]} ${d} day`));
    const own = ownText({ name: 'den', tool: 'Claude Code', chat: true, online: true });
    for (const l of lines) assert.ok(own.includes(l), `in conversation.md: ${l}`);
});

test('its settings: a target every conversation is given, that no level, rule or removal changes', async (t) => {
    const h = await home(t);
    assert.equal(h.store.target(SETTINGS).grants['conversation:den'].level, 'watch');
    for (const [op, args] of [['level', { target: SETTINGS, agent: 'conversation:den', level: 'free' }], ['allow', { target: SETTINGS, agent: 'conversation:den', rule: { kind: 'verb', value: 'propose' } }], ['remove-target', { target: SETTINGS }]]) {
        const r = await h.tethers.act(op, args, '');
        assert.equal(r.ok, false, op);
    }
    assert.equal(h.store.target(SETTINGS).grants['conversation:den'].level, 'watch');
});

test('a proposal waits for a person: nothing is applied by asking; the AI cannot decide it, nor raise its level', async (t) => {
    const h = await home(t);
    const asked = h.ask('machine', { memory: '3G' });
    await tick();
    const [q] = h.waiting();
    assert.ok(q, 'waiting');
    assert.equal(q.verb, 'propose');
    assert.deepEqual(h.done, [], 'nothing applied while waiting');
    /* The conversation's own credentials: its agent identity at the keeper -- it decides nothing. */
    for (const op of ['decide', 'level', 'allow']) {
        const r = await h.k.act(op, { id: q.id, decision: 'yes', target: SETTINGS, agent: 'conversation:den', level: 'free' }, h.ai);
        assert.equal(r.ok, false, `${op} by the AI itself: ${r.text}`);
    }
    assert.ok(h.tethers.waiting(q.id), 'still waiting');
    assert.deepEqual(h.done, []);
    /* « Always » is never an answer to a proposal. */
    assert.equal((await h.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'always' })).status, 400);
    const r = await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = await asked;
    assert.equal(out.ok, true, out.text);
    assert.deepEqual(h.done, [['resize', 'den', { memoryMb: 3072, diskGb: undefined, cpus: undefined }]]);
    assert.match(out.text, /restarts/);
});

test('its card: before -> after, Refuse / Apply, « Change... » to Settings; refused: closed, the AI told', async (t) => {
    const h = await home(t);
    const asked = h.ask('machine', { memory: '2G', cpus: '2' });
    await tick();
    const [q] = h.waiting();
    const v = proposalView(q, { conv: 'Den' });
    assert.deepEqual(v.title, { k: 'req-propose-machine', t: 'Bigger machine' });
    assert.deepEqual(v.before, ['1 GB', '1']);
    assert.deepEqual(v.after, ['2 GB', '2']);
    assert.equal(v.yes.id, `allow:${q.id}`); assert.equal(v.no.id, `deny:${q.id}`);
    assert.equal(v.more.id, 'settings:machine.den.memory=2048,cpus=2');
    assert.equal(v.others, undefined, 'never « Always »');
    assert.equal(v.risk[0].k, 'req-risk-restarts');
    assert.equal((await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' })).status, 200);
    const out = await asked;
    assert.equal(out.ok, false);
    assert.deepEqual(h.done, []);
    assert.deepEqual(h.waiting(), []);
});

test('the gate decides who may apply: writing in its conversation is not owning it; another member is refused', async (t) => {
    const h = await home(t);
    const asked = h.ask('machine', { memory: '2G' });
    await tick();
    const [q] = h.waiting();
    assert.equal((await h.call(AUNT, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' })).status, 403);
    assert.ok(h.tethers.waiting(q.id)); assert.deepEqual(h.done, []);
    assert.equal((await h.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' })).status, 200, 'an administrator');
    assert.equal((await asked).ok, true);
});

test('values bounded as Settings bounds them: snapped up to its steps, past the largest refused, nothing changing refused', async (t) => {
    const h = await home(t);
    const memory = [...SIZES.sizeOptions(h.conv[0]).memory.map((x) => x.value)];
    const fields = (await h.proposals.settings('den')).find((x) => x.id === 'machine').fields;
    assert.deepEqual(fields.find((f) => f.id === 'memory').steps, memory, 'the steps of Settings');
    assert.deepEqual(fields.find((f) => f.id === 'cpus').steps, [1, 2, 3, 4], 'cores: those of this server');
    const big = await h.ask('machine', { memory: '64G' });
    assert.equal(big.ok, false, 'past the largest');
    const cores = await h.ask('machine', { cpus: '9' });
    assert.equal(cores.ok, false, 'more cores than the server has');
    const same = await h.ask('machine', { memory: '1G' });
    assert.equal(same.ok, false); assert.match(same.text, /Nothing would change/);
    const asked = h.ask('machine', { memory: '1500M' });
    await tick();
    const [q] = h.waiting();
    assert.deepEqual(q.card.values, { memory: 1536, tried: 'cleared caches' }, 'snapped to the next step');
    await h.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    await asked;
    assert.equal(h.done[0][2].memoryMb, 1536);
});

test('a member says yes within the room an administrator gave it, as Settings checks it', async (t) => {
    const h = await home(t);
    const asked = h.ask('machine', { memory: '8G' });
    await tick();
    const [q] = h.waiting();
    const r = await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.error, /Not enough memory/);
    assert.ok(h.tethers.waiting(q.id), 'still waiting: nothing decided');
    assert.deepEqual(h.done, []);
    await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' });
    await asked;
});

test('an access: its gate asks w on the conversation and the right to give that asset at that level', async (t) => {
    const h = await home(t);
    /* taxes: KID reads it but may not give it -> refused; photos: may give -> applied. */
    const taxes = h.ask('access', { asset: 'taxes', level: 'read' });
    await tick();
    const [qt] = h.waiting();
    assert.equal((await h.call(KID, 'POST', '/api/tether/decide', { id: qt.id, decision: 'yes' })).status, 403);
    await h.call(OWNER, 'POST', '/api/tether/decide', { id: qt.id, decision: 'no' });
    await taxes;
    const mail = await h.ask('access', { asset: 'inbox', level: 'write' });
    assert.equal(mail.ok, false, 'a mailbox is read-only');
    const asked = h.ask('access', { asset: 'photos', level: 'write' }, { for: '1h' });
    await tick();
    const [q] = h.waiting();
    const v = proposalView(q);
    assert.deepEqual(v.title, { k: 'req-propose-access', v: { name: 'photos' }, t: 'Access to photos' });
    assert.deepEqual([v.before, v.after], [[{ k: 'req-level-read', t: 'read' }], [{ k: 'req-level-write', t: 'write' }]]);
    assert.equal(v.sub.at(-1).k, 'req-for-1h');
    assert.equal((await h.call(AUNT, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' })).status, 403, 'may not give it');
    const r = await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await asked).ok, true);
    assert.equal(h.attached.den.photos, 'write');
    /* Its time runs out: taken back to what it was, by the server. */
    await h.proposals.turn();
    assert.equal(h.attached.den.photos, 'write', 'not yet');
    h.tick(61 * 60_000);
    await h.proposals.turn();
    assert.equal(h.attached.den.photos, 'read', 'back to read');
    assert.deepEqual(h.proposals.timedOf('den'), []);
});

test('a timed access a person changed by hand meanwhile is theirs: left as it is', async (t) => {
    const h = await home(t);
    const asked = h.ask('access', { asset: 'photos', level: 'write' }, { for: '1d' });
    await tick();
    await h.call(OWNER, 'POST', '/api/tether/decide', { id: h.waiting()[0].id, decision: 'yes' });
    await asked;
    h.attached.den.photos = 'read';
    h.tick(2 * 86_400_000);
    await h.proposals.turn();
    assert.equal(h.attached.den.photos, 'read');
    assert.deepEqual(h.proposals.timedOf('den'), []);
});

test('the conversation\'s own credentials reach no route that applies a proposal', async (t) => {
    /* Its API keys' tools (an AI may hold one as a secret): none decides nor proposes anything of Tether's. */
    for (const name of Object.keys(TOOLS)) assert.doesNotMatch(name, /decide|tether|propose|resize|attach|grant/);
    /* Through the real server: a bearer token, no signed-in person -- refused before any handler. */
    const dir = mkdtempSync(join(tmpdir(), 'clv-proposals-srv-'));
    const s = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER], publicOrigin: 'https://clav.example.com' });
    t.after(() => { s.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${s.address().port}`;
    for (const path of ['/api/tether/decide', '/api/ext/tether/decide', '/api/conversations/den/machine']) {
        const r = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { authorization: 'Bearer clv_0123456789abcdef', 'content-type': 'application/json', origin: 'https://clav.example.com' }, body: JSON.stringify({ id: 'x', decision: 'yes', memoryMb: 4096 }) });
        assert.ok([401, 403, 404].includes(r.status), `${path}: ${r.status}`);
    }
});

test(`its work folder almost full: no card from the server (its AI is told); almost COMPLETELY full (${LIMITS.workLastPercent} % or < ${LIMITS.workLastFreeMb} MB): the server's own card, once, marked as the server's`, async (t) => {
    const h = await home(t);
    /* 92 %, 96 %: the server proposes nothing (healthdocket.mjs tells its AI). */
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 164 }), false);
    assert.equal(h.proposals.workShort('den', { sizeMb: 10000, availableMb: 400 }), false);
    await tick();
    assert.deepEqual(h.waiting(), []);
    /* Its AI's own proposal waiting: that one is the card, the server adds none. */
    const p = h.ask('machine', { work: '5G', need: '1G' });
    await tick();
    assert.equal(h.waiting().length, 1);
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 30 }), false);
    await no(h); await p;
    /* 99 %: the next size Settings offers, the server's card. */
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 20 }), true);
    await tick();
    const [q] = h.waiting();
    assert.equal(q.card.item, 'machine');
    assert.deepEqual(q.card.values, { work: 5120 });
    assert.equal(q.card.about.by, 'server');
    const v = proposalView(q, { conv: 'den' });
    assert.equal(v.from, 'server');
    assert.deepEqual(v.facts.find(([l]) => l.k === 'req-fact-server-says'), [{ k: 'req-fact-server-says', t: 'The server says' }, 'Its work folder is 99 % full: 20 MB left of 2048 MB.']);
    assert.ok(!v.facts.some(([l]) => l.k === 'req-fact-ai-says'));
    /* Once an episode: not again while it stays full. */
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 10 }), false, 'once');
    assert.equal(h.waiting().length, 1);
    await h.call(KID, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    await tick();
    assert.deepEqual(h.done, [['work', 'den', 5120]]);
    /* Back well under the threshold, then full again: a new episode. */
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 1500 }), false);
    assert.equal(h.proposals.workShort('den', { sizeMb: 3000, availableMb: 90 }), true, `97 % but under ${LIMITS.workLastFreeMb} MB free: the room threshold`);
    await tick();
    assert.equal(h.waiting().length, 1);
    /* An AI proposal (not the server's) has no « from ». */
    assert.equal(proposalView({ id: 'x', card: { item: 'machine', values: { memory: 2048 }, fields: [] }, why: 'short' }).from, undefined);
});

test('the server, its work folder short: its AI told by its docket, once, with the measure -- clean up first, propose as a last resort; its card only almost completely full', async () => {
    const { HealthDocket } = await import('../server/healthdocket.mjs');
    const posted = []; const kept = new Map();
    const hd = new HealthDocket({ store: { get: (n) => kept.get(n), put: (r) => kept.set(r.name, r) }, dockets: { on: () => true, post: (name, e) => { posted.push(e); return e; } } });
    const look = (availableMb) => hd.judged('den', { state: 'Running', answering: true, disks: { '/work': { sizeMb: 10000, availableMb, own: true } } });
    look(1500); look(1400); look(1500);
    assert.equal(posted.length, 1, 'once');
    assert.equal(posted[0].text, 'Work folder at 85% (/work, 1500 MB left of 10000 MB): when full, writes there fail with "Input/output error". Clean up first: caches, build outputs, old logs, /tmp, package caches. Ask the person for more only on a real need, never for comfort: when, after cleaning, the measure stays high or a job cannot run -- then propose a bigger work folder: tether propose settings machine work=SIZE need=GB tried="what you freed" --why "the measure (85 % used, 1500 MB free)"; then say what you did (docket done ID "what").');
});

const DAY = 86_400_000;
const no = async (h, who = OWNER) => { const [q] = h.waiting(); assert.ok(q, 'waiting'); assert.equal((await h.call(who, 'POST', '/api/tether/decide', { id: q.id, decision: 'no' })).status, 200); return q; };
const yes = async (h, who = OWNER) => { const [q] = h.waiting(); assert.ok(q, 'waiting'); const r = await h.call(who, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return q; };
const gb = (mb) => Math.round((mb / 1024) * 10) / 10;
const freeOf = (pct, sizeMb = 10000) => Math.round(sizeMb * (1 - pct / 100));
const disks = (rootPct, workPct, sizeMb = 10000) => ({ '/': { sizeMb, availableMb: Math.round(sizeMb * (1 - rootPct / 100)) }, '/work': { sizeMb, availableMb: Math.round(sizeMb * (1 - workPct / 100)) } });

test('a machine proposal says what was tried first: refused without it, pointing to the cleanup', async (t) => {
    const h = await home(t);
    assert.equal((await h.ask('machine', { memory: '2G', tried: '' })).ok, false);
    const bare = await h.k.act('propose', { target: SETTINGS, item: 'machine', values: { memory: '2G' }, why: 'short' }, h.ai);
    assert.equal(bare.ok, false);
    assert.match(bare.text, /Clean up first.*tried=.*caches.*one job at a time/);
    assert.deepEqual(h.waiting(), []);
});

test('its card: what the SERVER measured, apart from what the AI says and tried; « The server sees no shortage » when nothing', async (t) => {
    const h = await home(t);
    const asked = h.ask('machine', { memory: '2G', tried: 'ran the tests one file at a time' });
    await tick();
    let v = proposalView(h.waiting()[0]);
    assert.deepEqual(v.facts, [
        [{ k: 'req-fact-measured', t: 'Measured' }, { k: 'req-measured-none', t: 'The server sees no shortage' }],
        [{ k: 'req-fact-ai-says', t: 'The AI says' }, 'short of room'],
        [{ k: 'req-fact-tried', t: 'Already tried' }, 'ran the tests one file at a time'],
    ]);
    assert.equal(v.why, undefined, 'its words are named as its own, not a « Why » of the card');
    await no(h); await asked;
    /* Measured short since: a peak of the day, high samples, a program killed for lack of memory. */
    for (const pct of [50, 95, 97]) h.proposals.sample('den', { memory: { totalMb: 1000, availableMb: 1000 - pct * 10 }, oomKills: pct === 97 ? 1 : 0 });
    const again = h.ask('machine', { memory: '2G' });
    await tick();
    v = proposalView(h.waiting()[0]);
    assert.deepEqual(v.facts.filter(([l]) => l.k === 'req-fact-measured').map(([, x]) => x.t), [`Memory peak 97 % today, 2× ≥ ${LIMITS.memoryHighPercent} %`, '1 stopped for lack of memory this week']);
    await no(h); await again;
});

test('what the server measures: the day\'s memory peak and high samples, kills for lack of memory across restarts, the kernel\'s pressure', async (t) => {
    const h = await home(t);
    const s = (pct, oom) => h.proposals.sample('den', { memory: { totalMb: 1000, availableMb: 1000 - pct * 10 }, oomKills: oom });
    s(40, 2); s(92, 3); s(60, 0); s(91, 1);   /* 3 then 0: restarted -- its count starts again */
    h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 1, psi: { memory: 3, cpu: LIMITS.pressurePercent + 2 }, disks: {} };
    const asked = h.ask('machine', { cpus: '2' });
    await tick();
    const v = proposalView(h.waiting()[0]);
    assert.deepEqual(v.facts.filter(([l]) => l.k === 'req-fact-measured').map(([, x]) => x.t), [`CPU pressure ${LIMITS.pressurePercent + 2} %`]);
    await no(h); await asked;
    const memory = h.ask('machine', { memory: '2G' });
    await tick();
    const m = proposalView(h.waiting()[0]).facts.filter(([l]) => l.k === 'req-fact-measured').map(([, x]) => x.t);
    assert.deepEqual(m, [`Memory peak 92 % today, 2× ≥ ${LIMITS.memoryHighPercent} %`, '4 stopped for lack of memory this week', 'Memory pressure 3 %']);
    await no(h); await memory;
    /* The probe's pressure lines, read as whole percents. */
    assert.deepEqual(readProbe('memory 2097152 1048576\npsi memory 1234\npsi cpu 50\npsi disk 9\n').psi, { memory: 12, cpu: 1 });
});

test(`disk and work folder: need= said; refused under ${LIMITS.diskFullPercent} % while the free room covers the need; the folders filling it shown`, async (t) => {
    const h = await home(t);
    h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 0, disks: disks(LIMITS.diskFullPercent - 5, LIMITS.diskFullPercent - 5) };
    const bare = await h.ask('machine', { disk: '16G' });
    assert.equal(bare.ok, false); assert.match(bare.text, /need=12G/);
    for (const values of [{ disk: '16G', need: '1G' }, { work: '5G', need: '1G' }]) {
        const r = await h.ask('machine', values);
        assert.equal(r.ok, false, JSON.stringify(values));
        assert.match(r.text, new RegExp(`${LIMITS.diskFullPercent - 5} % used with ${gb(freeOf(LIMITS.diskFullPercent - 5))} GB free \\(measured by the server\\): enough for 1 GB`));
    }
    /* Free room less than the need: asked, under the threshold. */
    const big = h.ask('machine', { disk: '16G', need: `${Math.ceil(gb(freeOf(LIMITS.diskFullPercent - 5)) + 1)}G` });
    await tick();
    let v = proposalView(h.waiting()[0]);
    assert.deepEqual(v.facts.find(([l]) => l.k === 'req-fact-need')[1], `${Math.ceil(gb(freeOf(LIMITS.diskFullPercent - 5)) + 1)} GB`);
    assert.equal(v.facts.find(([l]) => l.k === 'req-fact-top')[1], '/var 4.9 GB · /home 2 GB · /usr 0.9 GB');
    assert.deepEqual(v.facts[0][1].t, `Disk ${LIMITS.diskFullPercent - 5} % full, ${gb(freeOf(LIMITS.diskFullPercent - 5))} GB free`);
    await no(h); await big;
    /* Past the threshold: asked whatever the need. */
    h.health.record.disks = disks(LIMITS.diskFullPercent, LIMITS.diskFullPercent);
    const work = h.ask('machine', { work: '5G', need: '1G' });
    await tick();
    v = proposalView(h.waiting()[0]);
    assert.equal(v.facts.find(([l]) => l.k === 'req-fact-top')[1], '/work/build 4.9 GB · /work/.cache 2 GB · /work/logs 0.9 GB');
    await no(h); await work;
});

test(`one proposal waiting per setting (${LIMITS.pendingPerSetting}); another setting may wait beside it`, async (t) => {
    const h = await home(t);
    const first = h.ask('machine', { memory: '2G' });
    await tick();
    const twice = await h.ask('machine', { memory: '3G' });
    assert.equal(twice.ok, false);
    assert.match(twice.text, /already waiting for the person/);
    const cores = h.ask('machine', { cpus: '2' });
    await tick();
    assert.equal(h.waiting().length, 2);
    for (const q of h.waiting()) await h.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    await first; await cores;
});

/* Asked: shown, then taken back by its AI (a withdrawal is no refusal: it counts for nothing). */
const asked = async (h, p, why) => { await tick(); assert.equal(h.waiting().length, 1, why); const [q] = h.waiting(); assert.equal((await h.k.act('withdraw', { id: q.id }, h.ai)).ok, true); await p; };
const memorySample = (h, pct, oom) => h.proposals.sample('den', { memory: { totalMb: 1000, availableMb: 1000 - pct * 10 }, oomKills: oom });

test(`memory, after a no: ${LIMITS.cooldownDays.memory} days, the message quoting it -- unless a new kill or a peak ${LIMITS.peakRisePoints} points higher`, async (t) => {
    const h = await home(t);
    memorySample(h, 80, 0);
    let p = h.ask('machine', { memory: '2G' }); await tick(); await no(h); await p;
    const r = await h.ask('machine', { memory: '2G' });
    assert.equal(r.ok, false);
    assert.match(r.text, new RegExp(`memory waits ${LIMITS.cooldownDays.memory} days after a no .*unless the server measures new pressure`));
    memorySample(h, 80 + LIMITS.peakRisePoints - 1, 0);
    assert.equal((await h.ask('machine', { memory: '2G' })).ok, false, 'not enough higher');
    memorySample(h, 80 + LIMITS.peakRisePoints, 0);
    await asked(h, h.ask('machine', { memory: '2G' }), 'a peak higher: asked');
    p = h.ask('machine', { memory: '2G' }); await tick(); await no(h); await p;
    assert.equal((await h.ask('machine', { memory: '2G' })).ok, false, 'the same peak: waits');
    memorySample(h, 80 + LIMITS.peakRisePoints, 1);
    await asked(h, h.ask('machine', { memory: '2G' }), 'a new kill: asked');
    h.tick(LIMITS.cooldownDays.memory * DAY + 1);
    await asked(h, h.ask('machine', { memory: '2G' }), 'its days past: asked');
});

test(`cores, after a no: ${LIMITS.cooldownDays.cpus} days -- unless its pressure ${LIMITS.peakRisePoints} points higher`, async (t) => {
    const h = await home(t);
    h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 0, psi: { cpu: 2 }, disks: {} };
    const p = h.ask('machine', { cpus: '2' }); await tick(); await no(h); await p;
    assert.match((await h.ask('machine', { cpus: '2' })).text, new RegExp(`cpus waits ${LIMITS.cooldownDays.cpus} days`));
    h.health.record.psi.cpu = 2 + LIMITS.peakRisePoints;
    await asked(h, h.ask('machine', { cpus: '2' }), 'more pressure: asked');
});

for (const [k, values, path] of [['disk', { disk: '16G' }, '/'], ['work', { work: '5G' }, '/work']]) {
    test(`${k}, after a no: ${LIMITS.cooldownDays[k]} days -- unless the free room is under the need, or ${LIMITS.peakRisePoints} points fuller`, async (t) => {
        /* 20 GB at 90 %: about 2 GB free -- more than need=1G, less than need=2G. */
        const h = await home(t);
        h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 0, disks: disks(90, 90, 20000) };
        const p = h.ask('machine', { ...values, need: '1G' }); await tick(); await no(h); await p;
        assert.match((await h.ask('machine', { ...values, need: '1G' })).text, new RegExp(`${k} waits ${LIMITS.cooldownDays[k]} days`));
        await asked(h, h.ask('machine', { ...values, need: '2G' }), 'needs more than is free: asked');
        h.health.record.disks[path] = disks(90 + LIMITS.peakRisePoints, 90 + LIMITS.peakRisePoints, 20000)[path];
        await asked(h, h.ask('machine', { ...values, need: '1G' }), 'fuller: asked');
        h.health.record.disks = disks(90, 90, 20000);
        assert.equal((await h.ask('machine', { ...values, need: '1G' })).ok, false);
        h.tick(LIMITS.cooldownDays[k] * DAY + 1);
        await asked(h, h.ask('machine', { ...values, need: '1G' }), `${LIMITS.cooldownDays[k]} days later: asked`);
    });
}

test(`an access, after a no: ${LIMITS.cooldownDays.access} day for that asset, its delay only`, async (t) => {
    const h = await home(t);
    const p = h.ask('access', { asset: 'photos', level: 'write' }); await tick(); await no(h); await p;
    const r = await h.ask('access', { asset: 'photos', level: 'write' });
    assert.match(r.text, new RegExp(`access to photos waits ${LIMITS.cooldownDays.access} day after a no \\(until [0-9-]+\\)\\.$`));
    await asked(h, h.ask('access', { asset: 'taxes', level: 'read' }), 'another asset: asked');
    h.tick(LIMITS.cooldownDays.access * DAY + 1);
    await asked(h, h.ask('access', { asset: 'photos', level: 'write' }), 'a day later: asked');
});

test(`at most ${LIMITS.refusedMachineWeek} machine proposals REFUSED a week; one said yes is not counted; a kill for lack of memory since lets one more`, async (t) => {
    const h = await home(t);
    let p = h.ask('machine', { memory: '1536M' }); await tick(); await yes(h); await p;
    h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 0, disks: disks(90, 90) };
    const settings = [{ memory: '2G' }, { cpus: '2' }, { work: '5G', need: '1G' }].slice(0, LIMITS.refusedMachineWeek);
    for (const values of settings) { p = h.ask('machine', values); await tick(); await no(h); await p; }
    const over = await h.ask('machine', { disk: '16G', need: '1G' });
    assert.equal(over.ok, false);
    assert.match(over.text, new RegExp(`${LIMITS.refusedMachineWeek} machine proposals were refused this week`));
    h.proposals.sample('den', { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 1 });
    p = h.ask('machine', { disk: '16G', need: '1G' }); await tick(); assert.equal(h.waiting().length, 1, 'a kill since: one more'); await no(h); await p;
    assert.equal((await h.ask('machine', { disk: '32G', need: '1G' })).ok, false, 'and only one');
    /* The server's own card (its work folder almost completely full) is not counted, nor stopped. */
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 20 }), true);
    await tick();
    assert.equal(h.waiting().length, 1);
    await no(h);
    h.tick(7 * DAY + 1);
    p = h.ask('machine', { disk: '16G', need: '1G' }); await tick(); assert.equal(h.waiting().length, 1, 'a week later: asked'); await no(h); await p;
});

test(`access: ${LIMITS.accessDefault} unless said, write never for good, ${LIMITS.accessWaiting} waiting at most, ${LIMITS.accessWeek} a week`, async (t) => {
    const h = await home(t);
    assert.equal(ACCESS_DURATIONS[0], LIMITS.accessDefault);
    const good = await h.ask('access', { asset: 'photos', level: 'write' }, { for: 'always' });
    assert.equal(good.ok, false); assert.match(good.text, /Write access is only for a while/);
    let p = h.ask('access', { asset: 'photos', level: 'write' }); await tick();
    assert.equal(h.waiting()[0].card.for, LIMITS.accessDefault, 'not said: the default');
    const taxes = h.ask('access', { asset: 'taxes', level: 'read' }, { for: 'always' }); await tick();
    assert.equal(h.waiting().length, 2, 'read: may be for good');
    const third = await h.ask('access', { asset: 'inbox', level: 'read' });
    assert.equal(third.ok, false); assert.match(third.text, new RegExp(`${LIMITS.accessWaiting} access proposals are already waiting`));
    for (const q of h.waiting()) await h.call(OWNER, 'POST', '/api/tether/decide', { id: q.id, decision: 'yes' });
    await p; await taxes;
    for (let i = 2; i < LIMITS.accessWeek; i++) { p = h.ask('access', { asset: 'photos', level: 'write' }); await tick(); await yes(h); await p; }
    const over = await h.ask('access', { asset: 'photos', level: 'write' });
    assert.equal(over.ok, false); assert.match(over.text, new RegExp(`${LIMITS.accessWeek} access proposals this week already`));
});

test(`a timed access: its AI told ${LIMITS.expiryWarnMinutes} minutes before it ends, once`, async (t) => {
    const h = await home(t);
    const p = h.ask('access', { asset: 'photos', level: 'write' }); await tick(); await yes(h); await p;
    await h.proposals.turn();
    assert.deepEqual(h.told, []);
    h.tick(60 * 60_000 - LIMITS.expiryWarnMinutes * 60_000);
    await h.proposals.turn(); await h.proposals.turn();
    assert.equal(h.told.length, 1);
    assert.match(h.told[0][1], new RegExp(`Your write access to photos ends in ${LIMITS.expiryWarnMinutes} minutes`));
    h.tick(LIMITS.expiryWarnMinutes * 60_000 + 1);
    await h.proposals.turn();
    assert.equal(h.attached.den.photos, 'read', 'taken back');
});

test(`a no undone within ${LIMITS.undoMinutes} minutes: asked again, its delay forgotten; later, too late`, async (t) => {
    const h = await home(t);
    let p = h.ask('machine', { memory: '2G' }); await tick(); await no(h); await p;
    const [, event] = h.said.at(-1);
    assert.equal(event.kind, 'proposal-refused');
    const token = /^unrefuse:([a-z0-9]+)$/.exec(event.actions[0])[1];
    assert.equal((await h.call(AUNT, 'POST', '/api/conversations/den/proposals/undo', { token })).status, 403, 'the rights of saying yes to it');
    const r = await h.call(KID, 'POST', '/api/conversations/den/proposals/undo', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await tick();
    assert.equal(h.waiting().length, 1, 'asked again');
    assert.equal(h.waiting()[0].card.values.memory, 2048);
    await yes(h);
    p = h.ask('machine', { cpus: '2' }); await tick(); await no(h); await p;
    const late = /^unrefuse:([a-z0-9]+)$/.exec(h.said.at(-1)[1].actions[0])[1];
    h.tick(LIMITS.undoMinutes * 60_000 + 1);
    assert.equal((await h.call(OWNER, 'POST', '/api/conversations/den/proposals/undo', { token: late })).status, 409);
    assert.equal((await h.call(KID, 'POST', '/api/conversations/den/proposals/undo', { token: late })).status, 403, 'a member: no rights on a card no longer there');
});

test('an administrator turns AI proposals off for a member: its conversations propose nothing, the server offers nothing', async (t) => {
    const h = await home(t);
    h.proposals.enabled = () => false;
    const r = await h.ask('machine', { memory: '2G' });
    assert.equal(r.ok, false); assert.match(r.text, /An administrator turned off AI proposals/);
    assert.equal(h.proposals.workShort('den', { sizeMb: 2048, availableMb: 20 }), false);
    /* The switch, kept in the roles file: on by default, a member's only. */
    const dir = mkdtempSync(join(tmpdir(), 'clv-proposals-people-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFile(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const accounts = () => [{ email: OWNER }, { email: KID }];
    const people = new People({ path: join(dir, 'people.json'), accounts });
    assert.equal(people.proposalsOn(KID), true);
    assert.equal(people.setProposals(KID, false), false);
    assert.equal(new People({ path: join(dir, 'people.json'), accounts }).proposalsOn(KID), false, 'kept');
    assert.equal(people.list().find((x) => x.email === KID).proposals, false);
    assert.throws(() => people.setProposals(OWNER, false), /member only/);
    assert.equal(people.setProposals(KID, true), true);
});

test('TWO LEVELS (19-12): after its cleanup, its AI asks the person only on a real need -- a proposal with no measured high level is refused', async (t) => {
    const h = await home(t);
    /* Told at 80 % (healthdocket.mjs), it cleaned up to 70 %: nothing measured short any more, its need covered. */
    h.health.record = { memory: { totalMb: 1000, availableMb: 500 }, oomKills: 0, disks: disks(70, 70) };
    for (const values of [{ disk: '16G', need: '1G' }, { work: '5G', need: '1G' }]) {
        const r = await h.ask('machine', values);
        assert.equal(r.ok, false, JSON.stringify(values));
        assert.match(r.text, /70 % used .*measured by the server.*propose only above/);
    }
    assert.deepEqual(h.waiting(), [], 'no card for comfort');
});
