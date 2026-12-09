/* #431 STEP 2, 09-12: repositories and mailboxes declared in the common layer (server/assettypes.mjs): an owner, an
   access group and entries for each; the same decision; their attachments to a member's own conversation under the
   same ceiling -- and nothing changed for what was there (owner none = the administrators; attachments found the
   first time a step 2 release runs after an older one, left as they were, never made a person's line). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes, STEP2, compareVersions } from '../server/assettypes.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const UNCLE = 'uncle@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, UNCLE, STRANGER];
const T0 = '2026-11-01T10:00:00.000Z';
const memory = (v = {}) => ({ get: () => structuredClone(v), set: (x) => { v = structuredClone(x); } });

function home(t, { admins = [ADMIN], version = '0.3.2-next.1', kept = memory(), parked = memory() } = {}) {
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
    const types = declareCoreTypes(own, { ...fakes, people, grants, tell: (a, b) => told.push(`${a}: ${b}`), retryMs: 5, kept, parked, version });
    grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    own.importOnce();
    return { dir, people, grants, own, types, told, att, res, conv, kept, parked };
}

const ASSETS = { git: 'git:site', mailbox: 'mailbox:news' };

test('step 2: only repositories and mailboxes are declared; may() for admin, owner, group, person, stranger; none owned at first', async (t) => {
    assert.deepEqual([...STEP2].sort(), ['git', 'mailbox']);
    for (const [type, asset] of Object.entries(ASSETS)) {
        const h = home(t);
        for (const other of ['calendar', 'contacts', 'list', 'room']) assert.equal(h.own.type(other), undefined, other);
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

test('step 2: the first run after an older release leaves what was there as it was -- never a person\'s line; no ceiling before it', async (t) => {
    const h = home(t);
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write', 'not cut before the catch-up');
    const found = h.types.catchUp();
    assert.deepEqual(found.sort(), ['git:site on mine', 'mailbox:news on mine']);
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'git:site'), '', 'no person\'s line: no direct access');
    assert.equal(h.own.rightsOf(KID, 'git:site'), '');
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write'); assert.equal(h.att.get('news').mine, 'read');
    assert.deepEqual(h.types.overCeiling(), []);
    /* The same release started again: nothing found again, nothing new allowed. */
    h.res.set('docs', { name: 'docs', type: 'git', createdAt: T0 }); h.att.set('docs', { mine: 'write' });
    assert.deepEqual(h.types.catchUp(), []);
    await h.types.reconcileAll();
    assert.equal(h.att.get('docs').mine, undefined, 'unchecked, past the ceiling: taken off');
});

test('step 2: a newer release after a going back finds what the older one attached meanwhile; versions compare as releases', (t) => {
    const kept = memory();
    const h = home(t, { kept, version: '0.3.2-beta.1' });
    h.types.catchUp();
    h.res.set('docs', { name: 'docs', type: 'git', createdAt: T0 }); h.att.set('docs', { mine: 'write' });
    const newer = declareCoreTypes(new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) }), { conversations: { list: () => [...h.conv.values()] }, resources: { get: (n) => h.res.get(n), list: () => [...h.res.values()].map((r) => ({ ...r, attachments: { ...(h.att.get(r.name) ?? {}) } })), attach: async () => {} }, secrets: { list: () => [] }, people: h.people, grants: h.grants, kept, version: '0.3.2' });
    assert.ok(newer.catchUp().includes('git:docs on mine'));
    assert.ok(compareVersions('0.3.1-beta.14', '0.3.2-next.1') < 0);
    assert.ok(compareVersions('0.3.2-next.2', '0.3.2-next.10') < 0);
    assert.ok(compareVersions('0.3.2-beta.1', '0.3.2') < 0);
    assert.equal(compareVersions('0.3.2', '0.3.2'), 0);
});

test('step 2: the ceiling -- written down to read, or taken off; an administrators\' conversation has none; admin attaching past it refused', async (t) => {
    const h = home(t);
    h.types.catchUp();
    /* A start, a group change: what was left from before stands. */
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write', 'kept from before: still as it was');
    /* An administrator's decision on that repository: the ceiling applies -- written down to read. */
    await h.own.setEntry('git:site', `person:${KID}`, 'read', { actor: ADMIN });
    assert.equal(h.att.get('site').mine, 'read');
    assert.equal(h.att.get('site').work, 'write', 'the administrators\' conversation: as it was');
    assert.match(h.types.attachRefusal('mine', 'mailbox', 'news', 'read'), /give it to them first/, 'a new attachment is checked');
    await h.own.setEntry('mailbox:news', `person:${KID}`, 'read', { actor: ADMIN });
    assert.equal(h.types.attachRefusal('mine', 'mailbox', 'news', 'read'), '');
    assert.equal(h.types.attachRefusal('mine', 'folder', 'site', 'write'), '', 'one name, one type');
});

test('step 2: what the ceiling took off is put back only onto the same conversation, never a new one that took its name', async (t) => {
    const parked = memory();
    const h = home(t, { admins: [ADMIN, UNCLE], parked });
    h.att.set('site', { ...h.att.get('site'), ops: 'write' });
    h.types.catchUp();
    h.people.setRole(UNCLE, 'member');
    await h.own.reconcileAll();
    assert.equal(h.att.get('site').ops, undefined, 'off while a member');
    h.people.setRole(UNCLE, 'admin');
    await h.own.reconcileAll();
    assert.equal(h.att.get('site').ops, 'write', 'made an administrator again: back');
    h.people.setRole(UNCLE, 'member');
    await h.own.reconcileAll();
    /* "ops" erased, another made by that name. */
    h.conv.set('ops', { name: 'ops', owner: UNCLE, createdAt: '2026-12-09T00:00:00.000Z' });
    h.people.setRole(UNCLE, 'admin');
    await h.own.reconcileAll();
    assert.equal(h.att.get('site').ops, undefined, 'never onto a new conversation of that name');
    assert.deepEqual(parked.get(), {});
});

test('step 2: a terminal given asks to be confirmed for folders and keys only; the store refuses an attach past the ceiling on every way in (main.mjs)', async (t) => {
    const h = home(t);
    await h.own.setEntry('conversation:work', `person:${AUNT}`, 'chat-terminal', { actor: ADMIN });
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:work'), 'rwx');
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /folders\.mayAttach = \(conversation, name, access, kind\) => assetTypes\.attachRefusal/);
    assert.match(main, /setTimeout\(afterAccounts, 60_000\)/, 'the accounts not read at a start: tried again, never skipped');
    const res = readFileSync(new URL('../server/resources.mjs', import.meta.url), 'utf8');
    assert.match(res, /if \(access !== 'none'\) \{ const why = this\.mayAttach\(/);
});
