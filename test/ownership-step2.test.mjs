/* #431 STEP 2, 09-12: repositories and mailboxes declared in the common layer (server/assettypes.mjs): an owner, an
   access group and entries for each; the same decision; their attachments to a member's own conversation under the
   ceiling at the door only -- nothing already attached is ever cut (owner none = the administrators). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes, STEP2 } from '../server/assettypes.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const UNCLE = 'uncle@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, UNCLE, STRANGER];
const T0 = '2026-11-01T10:00:00.000Z';

function home(t, { admins = [ADMIN] } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-own2-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins, members: ACCOUNTS.filter((e) => !admins.includes(e)), groups: { family: [KID, AUNT], empty: [] } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = new Map([['mine', { name: 'mine', owner: KID, createdAt: T0 }], ['work', { name: 'work', createdAt: T0 }], ['ops', { name: 'ops', owner: UNCLE, createdAt: T0 }]]);
    const res = new Map([['site', { name: 'site', type: 'git', createdAt: T0 }], ['news', { name: 'news', type: 'mailbox', createdAt: T0 }], ['photos', { name: 'photos', type: 'folder', createdAt: T0 }]]);
    const att = new Map([['site', { mine: 'write', work: 'write' }], ['news', { mine: 'read' }]]);
    const fakes = {
        conversations: { list: () => [...conv.values()].map((c) => ({ ...c })), setOwner: (n, v) => { conv.get(n).owner = v; }, setAccessGroup: (n, v) => { conv.get(n).accessGroup = v; } },
        resources: {
            get: (n) => (res.has(n) ? { ...res.get(n) } : undefined),
            list: () => [...res.values()].map((r) => ({ ...r, attachments: { ...(att.get(r.name) ?? {}) } })),
            attach: async (c, n, a) => { const m = att.get(n) ?? {}; if (a === 'none') delete m[c]; else m[c] = a; att.set(n, m); },
        },
        secrets: { list: () => [], record: () => undefined },
    };
    const told = [];
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: (a, b) => told.push(`${a}: ${b}`) });
    const types = declareCoreTypes(own, { ...fakes, people, grants, tell: (a, b) => told.push(`${a}: ${b}`), retryMs: 5 });
    grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    own.importOnce();
    return { dir, people, grants, own, types, told, att, res, conv };
}

const ASSETS = { git: 'git:site', mailbox: 'mailbox:news' };

test('step 2: only repositories and mailboxes are declared; may() for admin, owner, group, person, stranger; none owned at first', async (t) => {
    assert.deepEqual([...STEP2].sort(), ['git', 'mailbox']);
    for (const [type, asset] of Object.entries(ASSETS)) {
        const h = home(t);
        /* (Lists and rooms came back in step 4; calendars and address books are Tether accesses since step 2b.) */
        for (const other of ['calendar', 'contacts']) assert.equal(h.own.type(other), undefined, other);
        const letters = h.own.type(type).letters;
        assert.equal(h.own.ownerOf(asset), null);
        for (const l of 'rwx') assert.equal(h.own.may(ADMIN, asset, l), letters.includes(l), `${type} admin ${l}`);
        for (const l of 'rwx') assert.equal(h.own.may(KID, asset, l), false, `${type}: nothing given, nothing`);
        await h.own.setOwner(asset, UNCLE, { actor: ADMIN });
        assert.equal(h.own.rightsOf(UNCLE, asset), letters);
        await h.own.setGroup(asset, 'family', 'read', { actor: ADMIN });
        assert.equal(h.own.rightsOf(KID, asset), 'r');
        assert.equal(h.own.rightsOf(STRANGER, asset), '');
    }
});

test('step 2: a terminal given asks to be confirmed for folders and keys only; the store refuses an attach past the ceiling on every way in (main.mjs)', async (t) => {
    const h = home(t);
    await h.own.setEntry('conversation:work', `person:${AUNT}`, 'chat-terminal', { actor: ADMIN });
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:work'), 'rwx');
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /folders\.mayAttach = \(conversation, name, access, kind\) => assetTypes\.attachRefusal/);
    assert.match(main, /setTimeout\(afterAccounts, 60_000\)/, 'the accounts not read at a start: tried again, never skipped');
    const res = readFileSync(new URL('../server/resources.mjs', import.meta.url), 'utf8');
    assert.match(res, /const why = this\.refusal\(conversation, name, access\); if \(why\) throw new Refusal\(409, why\);/);
});

test('step 2: the ceiling at the door only -- an attachment past it refused when made or raised; nothing already there cut, by a reconcile or a change of role', async (t) => {
    const h = home(t, { admins: [ADMIN, UNCLE] });
    h.att.set('site', { ...h.att.get('site'), ops: 'write' });
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write', 'there before: as it was');
    h.people.setRole(UNCLE, 'member');
    await h.own.reconcileAll();
    assert.equal(h.att.get('site').ops, 'write', 'made a member: its conversation keeps it');
    assert.deepEqual(h.types.overCeiling(), [], 'nothing announced as cut');
    assert.match(h.types.attachRefusal('mine', 'mailbox', 'news', 'read'), /give it to them first/, 'a new one is checked');
    await h.own.setEntry('mailbox:news', `person:${KID}`, 'read', { actor: ADMIN });
    assert.equal(h.types.attachRefusal('mine', 'mailbox', 'news', 'read'), '');
    assert.equal(h.types.attachRefusal('mine', 'folder', 'site', 'write'), '', 'one name, one type');
    /* Indirect access shown, for the administrator to see and take off. */
    assert.deepEqual(h.own.answer('git:site').through.map((x) => x.conversation).sort(), ['mine', 'ops', 'work']);
});

test('step 2: the resources store asks the ceiling when giving or raising only, before any side effect (automatic sending)', () => {
    const res = readFileSync(new URL('../server/resources.mjs', import.meta.url), 'utf8');
    assert.match(res, /const raising = before === undefined \|\| \(before === 'read' && access === 'write'\);/);
    const api = readFileSync(new URL('../server/api.mjs', import.meta.url), 'utf8');
    const at = api.indexOf('const attachResource = async');
    assert.ok(api.indexOf('resources.refusal?.(conversation, name, access)', at) < api.indexOf('gitKeeper?.beforeWriter(name, conversation', at), 'asked before the writer is set');
    const setup = readFileSync(new URL('../server/setup.mjs', import.meta.url), 'utf8');
    assert.ok(setup.indexOf('p.resources.refusal?.(conversation, name, access)') < setup.indexOf('p.gitKeeper?.beforeWriter(name, conversation'), 'in a flow too');
    for (const gone of ['catchUp', 'access-kept', 'access-parked']) assert.equal(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8').includes(gone), false, gone);
});
