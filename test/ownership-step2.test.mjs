/* #431 STEP 2, 09-12: repositories, mailboxes, calendars, address books, lists and rooms declared in the common
   layer (server/assettypes.mjs): an owner, an access group and entries for each; the same decision; their
   attachments to a member's own conversation under the same ceiling, through each one's own store -- and nothing
   changed for what was there (owner none = the administrators; what conversations held, kept for their owners). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes, STEP2 } from '../server/assettypes.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const UNCLE = 'uncle@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, UNCLE, STRANGER];
const T0 = '2026-11-01T10:00:00.000Z';
const ROOM = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function home(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-own2-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT, UNCLE, STRANGER], groups: { family: [KID, AUNT], empty: [] } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = new Map([['mine', { name: 'mine', owner: KID, createdAt: T0 }], ['work', { name: 'work', createdAt: T0 }]]);
    const res = new Map([['site', { name: 'site', type: 'git', createdAt: T0 }], ['news', { name: 'news', type: 'mailbox', createdAt: T0 }]]);
    const att = new Map([['site', { mine: 'write', work: 'write' }], ['news', { mine: 'read' }]]);
    const targets = new Map([['agenda', { id: 'agenda', kind: 'calendar', created: T0, grants: { 'conversation:mine': { level: 'free' } } }], ['book', { id: 'book', kind: 'contacts', created: T0, grants: { 'conversation:mine': { level: 'watch' } } }]]);
    const lists = new Map([['tasks', { id: 'tasks', title: 'Tasks', grants: { 'conversation:mine': 'write' } }]]);
    const rooms = new Map([[ROOM, { id: ROOM, name: 'Kitchen', at: T0, members: [{ id: 'm1', kind: 'ai', ref: 'mine' }, { id: 'm2', kind: 'ai', ref: 'work' }] }]]);
    const fakes = {
        conversations: { list: () => [...conv.values()].map((c) => ({ ...c })), setOwner: (n, v) => { conv.get(n).owner = v; }, setAccessGroup: (n, v) => { conv.get(n).accessGroup = v; } },
        resources: {
            get: (n) => (res.has(n) ? { ...res.get(n) } : undefined),
            list: () => [...res.values()].map((r) => ({ ...r, attachments: { ...(att.get(r.name) ?? {}) } })),
            attach: async (c, n, a) => { const m = att.get(n) ?? {}; if (a === 'none') delete m[c]; else m[c] = a; att.set(n, m); },
        },
        secrets: { list: () => [], record: () => undefined },
        tethers: () => ({ store: () => ({ targets: () => [...targets.values()], target: (id) => targets.get(id) ?? null }), act: async (op, a) => { if (op !== 'level') return { ok: false }; const tt = targets.get(a.target); if (a.level) tt.grants[a.agent] = { level: a.level }; else delete tt.grants[a.agent]; return { ok: true }; } }),
        binders: () => ({ lists: () => [...lists.values()].map((l) => ({ ...l, grants: { ...l.grants } })), setConversation: (id, c, level) => { const l = lists.get(id); if (level) l.grants[`conversation:${c}`] = level; else delete l.grants[`conversation:${c}`]; } }),
        rooms: () => ({ list: () => [...rooms.values()].map((r) => ({ ...r, members: [...r.members] })), get: (id) => ({ ...rooms.get(id) }), change: (id, { remove }) => { const r = rooms.get(id); r.members = r.members.filter((m) => !remove.includes(m.id)); } }),
    };
    const told = [];
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: (a, b) => told.push(`${a}: ${b}`) });
    const types = declareCoreTypes(own, { ...fakes, people, grants, tell: (a, b) => told.push(`${a}: ${b}`), retryMs: 5 });
    grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    own.importOnce();
    return { dir, people, grants, own, types, told, att, targets, lists, rooms };
}

const ASSETS = { git: 'git:site', mailbox: 'mailbox:news', calendar: 'calendar:agenda', contacts: 'contacts:book', list: 'list:tasks', room: `room:${ROOM}` };

test('step 2: every new type is declared; may() for admin, owner, group, person, stranger over every letter; none owned at first (the administrators\')', async (t) => {
    assert.deepEqual([...STEP2].sort(), Object.keys(ASSETS).sort());
    for (const [type, asset] of Object.entries(ASSETS)) {
        const h = home(t);
        const letters = h.own.type(type).letters;
        assert.equal(h.own.ownerOf(asset), null, `${type}: the administrators'`);
        for (const l of 'rwx') assert.equal(h.own.may(ADMIN, asset, l), letters.includes(l), `${type} admin ${l}`);
        for (const l of 'rwx') assert.equal(h.own.may(KID, asset, l), false, `${type}: nothing given, nothing`);
        await h.own.setOwner(asset, UNCLE, { actor: ADMIN });
        assert.equal(h.own.rightsOf(UNCLE, asset), letters, `${type}: its owner, everything`);
        await h.own.setGroup(asset, 'family', 'read', { actor: ADMIN });
        assert.equal(h.own.rightsOf(KID, asset), 'r', `${type}: its group`);
        const top = h.own.type(type).levels.at(-1).id;
        if (top !== 'read') { await h.own.setEntry(asset, `person:${AUNT}`, top, { actor: ADMIN }); assert.equal(h.own.rightsOf(AUNT, asset), letters, `${type}: group + person, the union`); }
        assert.equal(h.own.rightsOf(STRANGER, asset), '', `${type}: anyone else, nothing`);
    }
});

test('step 2: nothing changes for what was there -- no ceiling before what members\' conversations held was kept for their owners; then kept, once', async (t) => {
    const h = home(t);
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write', 'not cut before');
    assert.deepEqual(h.types.overCeiling(), []);
    const given = h.types.preserveOnce();
    assert.equal(given.length, 6, given.join('\n'));
    for (const asset of Object.values(ASSETS)) assert.ok(h.own.rightsOf(KID, asset), `${asset}: kept for the kid`);
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'contacts:book'), 'r', 'at what its conversation held (read)');
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'calendar:agenda'), 'rw');
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'write'); assert.equal(h.att.get('news').mine, 'read');
    assert.equal(h.targets.get('agenda').grants['conversation:mine'].level, 'free');
    assert.equal(h.lists.get('tasks').grants['conversation:mine'], 'write');
    assert.equal(h.rooms.get(ROOM).members.length, 2);
    assert.deepEqual(h.types.preserveOnce(), [], 'once');
    assert.deepEqual(h.grants.of(`person:${ADMIN}`), [], 'an administrators\' conversation: nothing to keep');
});

test('step 2: the ceiling, through each type\'s own store -- written down to read, or taken off; an administrators\' conversation has none', async (t) => {
    const h = home(t);
    h.types.preserveOnce();
    for (const asset of Object.values(ASSETS)) h.grants.take(`person:${KID}`, asset);
    h.grants.give(`person:${KID}`, 'calendar:agenda', 'r');
    h.grants.give(`person:${KID}`, 'git:site', 'r');
    await h.types.reconcileAll();
    assert.equal(h.att.get('site').mine, 'read', 'a repository written down to read');
    assert.equal(h.att.get('site').work, 'write', 'the administrators\' conversation: as it was');
    assert.equal(h.att.get('news').mine, undefined, 'a mailbox taken off');
    assert.equal(h.targets.get('agenda').grants['conversation:mine'].level, 'watch', 'a calendar down to read (watch)');
    assert.equal(h.targets.get('book').grants['conversation:mine'], undefined, 'an address book taken off');
    assert.equal(h.lists.get('tasks').grants['conversation:mine'], undefined, 'a list taken off');
    assert.deepEqual(h.rooms.get(ROOM).members.map((m) => m.ref), ['work'], 'out of the room');
});

test('step 2: attaching to a member\'s own conversation past what its owner may: refused, said why', async (t) => {
    const h = home(t);
    h.types.preserveOnce();
    h.grants.take(`person:${KID}`, 'calendar:agenda');
    assert.match(h.types.attachRefusal('mine', 'calendar', 'agenda', 'read'), /give it to them first/);
    h.grants.give(`person:${KID}`, 'calendar:agenda', 'r');
    assert.equal(h.types.attachRefusal('mine', 'calendar', 'agenda', 'read'), '');
    assert.match(h.types.attachRefusal('mine', 'calendar', 'agenda', 'write'), /to write/);
    assert.equal(h.types.attachRefusal('work', 'list', 'tasks', 'write'), '', 'the administrators\' conversation');
    h.grants.take(`person:${KID}`, `room:${ROOM}`);
    assert.match(h.types.attachRefusal('mine', 'room', ROOM, 'post'), /give it to them first/);
});

test('step 2: who reaches a calendar through a conversation is shown; a person or group may be given a calendar, a list, a room -- never a device', (t) => {
    const h = home(t);
    const block = h.own.answer('calendar:agenda');
    assert.deepEqual(block.through.map((x) => x.conversation), ['mine']);
    assert.deepEqual(block.levels.map((l) => l.id), ['none', 'read', 'write']);
    for (const asset of ['calendar:agenda', 'contacts:book', 'list:tasks', `room:${ROOM}`]) {
        assert.equal(h.grants.give('group:family', asset, 'r'), 'r', asset);
        assert.throws(() => h.grants.give('pairing:11111111-2222-4333-8444-555555555555', asset, 'r'), /./, asset);
    }
    assert.throws(() => h.grants.give(`person:${KID}`, 'box:aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff', 'r'), /API key only/);
    assert.equal(h.own.assetOf('list', 'Tasks'), '', 'one grammar per type');
    assert.equal(h.own.assetOf('room', 'kitchen'), '');
});
