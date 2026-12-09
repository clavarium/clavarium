/* #431, 08-12: OWNER AND GROUP, ONE MECHANISM FOR EVERY ASSET (server/ownership.mjs, server/assettypes.mjs).
   The one decision, may(), over every kind of person, type and letter; the import of the old fields, once, never
   taking a right away; the changes, one at a time per asset; what reaches a thing through a conversation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes } from '../server/assettypes.mjs';
import { MEMBER_ROUTES } from '../server/access.mjs';
import { ASSET_ROUTES } from '../server/api.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const UNCLE = 'uncle@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, UNCLE, STRANGER];
const T0 = '2026-11-01T10:00:00.000Z';

/* Three stores as the server's, kept in memory: what the types read and write. */
function stores(grants, { conversations = [], folders = [], keys = [] } = {}) {
    const conv = new Map(conversations.map((c) => [c.name, { createdAt: T0, memoryMb: 512, cpus: 1, diskGb: 5, phase: 'ready', ...c }]));
    const res = new Map(folders.map((r) => [r.name, { type: 'folder', createdAt: T0, attachments: {}, ...r }]));
    const sec = new Map(keys.map((k) => [k.name, { createdAt: T0, ...k }]));
    let made = 0;
    const patch = (map, name, field, value) => { const x = map.get(name); if (!x) throw new Error('none'); if (value === undefined) delete x[field]; else x[field] = value; };
    return {
        conversations: {
            list: () => [...conv.values()].map((c) => ({ ...c })),
            setOwner: (n, v) => patch(conv, n, 'owner', v), setAccessGroup: (n, v) => patch(conv, n, 'accessGroup', v),
            add: (c) => conv.set(c.name, { createdAt: new Date().toISOString(), memoryMb: 512, cpus: 1, phase: 'ready', ...c }), remove: (n) => conv.delete(n), raw: conv,
        },
        resources: {
            get: (n) => (res.has(n) ? { ...res.get(n), attachments: { ...res.get(n).attachments } } : undefined),
            list: () => [...res.values()].map((r) => ({ ...r, attachments: { ...r.attachments } })),
            setOwner: (n, v) => patch(res, n, 'owner', v), setAccessGroup: (n, v) => patch(res, n, 'accessGroup', v),
            attach: async (c, n, access) => { const r = res.get(n); if (access === 'none') delete r.attachments[c]; else r.attachments[c] = access; },
            raw: res,
        },
        secrets: {
            record: (n) => { const k = sec.get(n); return k ? { name: k.name, owner: k.owner, accessGroup: k.accessGroup, createdAt: k.createdAt } : undefined; },
            list: () => [...sec.values()].map((k) => ({ name: k.name, ...(k.ephemeral ? { ephemeral: true } : {}), conversations: grants.on(`secret:${k.name}`).filter((g) => g.subject.startsWith('conversation:')).map((g) => g.subject.slice(13)) })),
            setOwner: (n, v) => patch(sec, n, 'owner', v), setAccessGroup: (n, v) => patch(sec, n, 'accessGroup', v),
            attach: (c, n, on) => (on ? grants.give(`conversation:${c}`, `secret:${n}`, 'x') : grants.take(`conversation:${c}`, `secret:${n}`)),
            deliver: async () => {},
            add: (k) => sec.set(k.name, { createdAt: new Date(Date.parse(T0) + (made += 1) * 1000).toISOString(), ...k }), remove: (n) => { sec.delete(n); grants.forgetAsset(`secret:${n}`); },
            raw: sec,
        },
    };
}

/* A home: one administrator, members, a group "family" (kid, aunt), a group "empty" with nobody. */
function home(t, { data, path, groups = { family: [KID, AUNT], empty: [] }, roles } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-own-'));
    t.after(() => { try { chmodSync(dir, 0o700); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); });
    writeFileSync(join(dir, 'people.json'), JSON.stringify(roles ?? { admins: [ADMIN], members: [KID, AUNT, UNCLE, STRANGER], groups }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const s = stores(grants, data);
    const told = [];
    const own = new Ownership({ path: path === null ? undefined : (path ?? join(dir, 'ownership.json')), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: (title, body) => told.push(`${title}: ${body}`) });
    const alerts = [];
    const r = declareCoreTypes(own, { ...s, people, grants, tell: (title, body) => alerts.push(`${title}: ${body}`), retryMs: 5 });
    return { dir, people, grants, own, told, alerts, ...s, ...r };
}

const TYPES = { conversation: 'rwx', folder: 'rw', secret: 'x' };
const ASSETS = { conversation: 'conversation:den', folder: 'folder:photos', secret: 'secret:MODEL_KEY' };
const DATA = () => ({ conversations: [{ name: 'den' }], folders: [{ name: 'photos' }], keys: [{ name: 'MODEL_KEY' }] });

test('may() matrix: admin, owner, group only, person only, group + person, stranger -- for every type and every letter', async (t) => {
    for (const [type, letters] of Object.entries(TYPES)) {
        const h = home(t, { data: DATA(), groups: { family: [KID, AUNT], solo: [UNCLE], empty: [] } });
        h.own.importOnce();
        const asset = ASSETS[type];
        const OWNER = 'owner@example.com';
        ACCOUNTS.push(OWNER); h.people.setRole(OWNER, 'member'); h.people.setQuota(OWNER, { mb: 4096, diskGb: 50, cpus: 4 });
        t.after(() => { const i = ACCOUNTS.indexOf(OWNER); if (i >= 0) ACCOUNTS.splice(i, 1); });
        await h.own.setOwner(asset, OWNER, { actor: ADMIN });
        const first = letters[0]; const last = letters[letters.length - 1];
        h.grants.give('group:family', asset, first);                 /* kid: group only; aunt: group + person */
        h.grants.give(`person:${AUNT}`, asset, last);
        h.grants.give(`person:${UNCLE}`, asset, last);               /* uncle: person only (its group "solo" has nothing) */
        const expect = {
            [ADMIN]: letters, [OWNER]: letters, [KID]: h.grants.rightsOf('group:family', asset),
            [AUNT]: [...letters].filter((r) => h.grants.rightsOf('group:family', asset).includes(r) || h.grants.rightsOf(`person:${AUNT}`, asset).includes(r)).join(''),
            [UNCLE]: h.grants.rightsOf(`person:${UNCLE}`, asset), [STRANGER]: '',
        };
        for (const [who, has] of Object.entries(expect)) {
            for (const letter of 'rwxm') assert.equal(h.own.may(who, asset, letter), has.includes(letter) && letters.includes(letter), `${type} ${who} ${letter}`);
            assert.equal(h.own.rightsOf(who, asset), has, `${type} ${who}`);
        }
        /* The union, not the first that matches: the aunt has both parts. */
        if (first !== last) assert.ok(h.own.may(AUNT, asset, first) && h.own.may(AUNT, asset, last), `${type}: union`);
    }
});

test('the administrator is looked at first: everything, whatever the registry says -- damaged, owned by another, no line at all', (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    for (const [type, letters] of Object.entries(TYPES)) for (const l of letters) assert.equal(h.own.may(ADMIN, ASSETS[type], l), true, `${type} ${l}`);
    /* The registry damaged: members refused, the administrator still has all. */
    writeFileSync(join(h.dir, 'ownership.json'), '{ not json'); writeFileSync(join(h.dir, 'ownership.json.bak'), 'nor this');
    h.grants.give(`person:${KID}`, 'folder:photos', 'r');
    const broken = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(broken, { ...stores(h.grants, DATA()), people: h.people });
    assert.equal(broken.mode, 'damaged');
    assert.equal(broken.may(ADMIN, 'folder:photos', 'w'), true);
    assert.equal(broken.may(KID, 'folder:photos', 'r'), false, 'fail closed for a member');
    assert.equal(broken.importOnce().taken, 0, 'a damaged registry is never written over by an import');
    /* Without the roles (no members yet): every account is an administrator, as before. */
    const none = new Ownership({ grants: h.grants });
    declareCoreTypes(none, { ...stores(h.grants, DATA()) });
    assert.equal(none.may('anyone@example.com', 'folder:photos', 'w'), true);
});

test('the last administrator can never be made a member', (t) => {
    const h = home(t, { roles: { admins: [ADMIN], members: [KID, AUNT, UNCLE, STRANGER] } });
    assert.throws(() => h.people.setRole(ADMIN, 'member'), /last administrator/);
    assert.equal(h.own.may(ADMIN, 'folder:photos', 'r'), false, 'no such folder: nothing to have');
});

test('fail closed: unknown type, missing thing, a malformed person or letter, an empty group, "folder:a:b", %2F, upper case', (t) => {
    const h = home(t, { data: { ...DATA(), folders: [{ name: 'photos' }, { name: 'a' }] } });
    h.own.importOnce();
    h.grants.give('group:empty', 'folder:photos', 'rw');
    h.grants.give(`person:${KID}`, 'folder:photos', 'r');
    assert.equal(h.own.may(KID, 'mailbox:photos', 'r'), false, 'no such type here');
    assert.equal(h.own.may(KID, 'folder:nothing', 'r'), false, 'no such folder');
    for (const letter of ['', 'rw', 'm', 'z', null, 1]) assert.equal(h.own.may(KID, 'folder:photos', letter), false, String(letter));
    for (const who of ['', 'kid', 'not an email', null]) assert.equal(h.own.may(who, 'folder:photos', 'r'), false, String(who));
    assert.equal(h.own.may(STRANGER, 'folder:photos', 'r'), false, 'a group with nobody gives nobody');
    assert.equal(h.own.may('KID@EXAMPLE.COM', 'folder:photos', 'r'), true, 'an address is read in lower case: one person');
    assert.equal(h.own.may(KID, 'folder:a:b', 'r'), false);
    assert.equal(h.own.assetOf('folder', 'a:b'), '');
    assert.equal(h.own.assetOf('folder', 'photos%2F..'), '');
    assert.equal(h.own.assetOf('secret', 'model_key'), '', 'a key is named in capitals: one name, one key');
    assert.equal(h.own.assetOf('folder', 'photos'), 'folder:photos');
});

test('"m" is never given to a person, a group, a conversation or a device; it stays an API key\'s', () => {
    const g = new Grants(new MemoryStore());
    for (const s of [`person:${KID}`, 'group:family', 'conversation:den', 'pairing:11111111-2222-4333-8444-555555555555']) assert.throws(() => g.give(s, 'conversation:den', 'rwm'), /./, s);
    assert.equal(g.give('apikey:11111111-2222-4333-8444-555555555555', 'conversation:den', 'm'), 'rwm');
});

test('the import: once, stamped; a second run changes nothing; an owner or group no longer there is kept and gives nothing; nothing is taken from the table', (t) => {
    const h = home(t, { data: {
        conversations: [{ name: 'den', owner: KID, accessGroup: 'family' }, { name: 'attic', owner: 'gone@example.com' }, { name: 'hall', accessGroup: 'ghosts' }],
        folders: [{ name: 'photos', owner: AUNT }], keys: [{ name: 'MODEL_KEY', accessGroup: 'family' }] } });
    h.grants.give(`person:${KID}`, 'conversation:den', 'rwx');      /* "its owner", as written before */
    h.grants.give('group:family', 'conversation:den', 'rw');
    h.grants.give(`person:${AUNT}`, 'conversation:den', 'r');
    h.grants.give('group:family', 'secret:MODEL_KEY', 'x');
    const done = h.own.importOnce();
    assert.equal(done.taken, 5, 'nothing cleared at a start');
    assert.deepEqual(h.grants.on('conversation:den').map((g) => g.subject).sort(), ['group:family', `person:${AUNT}`, `person:${KID}`], 'the owner\'s line kept: going back reads it');
    const file = JSON.parse(readFileSync(join(h.dir, 'ownership.json'), 'utf8'));
    assert.equal(file.version, 1);
    assert.deepEqual(file.imported, ['conversation', 'folder', 'secret', 'git', 'mailbox', 'access', 'box', 'machine', 'room', 'list'].sort(), 'every type declared: those of step 2 have nothing to take in');
    assert.deepEqual(file.assets['conversation:den'], { owner: KID, group: 'family', since: T0 });
    assert.equal(h.own.ownerOf('conversation:attic'), 'gone@example.com', 'kept: an account gone gives nothing');
    assert.equal(h.own.rightsOf('gone@example.com', 'conversation:attic'), '');
    assert.equal(h.own.groupOf('conversation:hall'), 'ghosts');
    assert.equal(h.own.may(KID, 'conversation:hall', 'r'), false, 'a group that is not there gives nobody anything');
    const before = readFileSync(join(h.dir, 'ownership.json'), 'utf8');
    assert.deepEqual(h.own.importOnce(), { taken: 0, caught: [] });
    /* A new start reads it, imports nothing. */
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(again, { ...h, people: h.people });
    assert.equal(again.importOnce().taken, 0);
    assert.equal(readFileSync(join(h.dir, 'ownership.json'), 'utf8'), before);
    assert.equal(again.ownerOf('conversation:den'), KID);
    assert.equal(again.may(KID, 'conversation:den', 'x'), true, 'its owner: everything, without a line');
});

test('the import failing to write: the old fields go on being read, no right is taken away, nothing is written', (t) => {
    const h = home(t, { data: { conversations: [{ name: 'den', owner: KID }], folders: [{ name: 'photos', owner: AUNT }], keys: [] } });
    h.grants.give(`person:${KID}`, 'conversation:den', 'rwx');
    const ro = join(h.dir, 'ro'); mkdirSync(ro); chmodSync(ro, 0o500);
    const own = new Ownership({ path: join(ro, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: () => {} });
    declareCoreTypes(own, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people });
    const done = own.importOnce();
    if (process.getuid?.() === 0) return; /* root writes anywhere: nothing to see */
    assert.equal(done.taken, 0);
    assert.equal(own.mode, 'legacy');
    assert.equal(existsSync(join(ro, 'ownership.json')), false);
    assert.equal(own.ownerOf('conversation:den'), KID);
    assert.equal(own.may(KID, 'conversation:den', 'x'), true);
    assert.equal(own.may(AUNT, 'folder:photos', 'w'), true);
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:den'), 'rwx', 'its line kept');
});

/* THE OLD DECISION, as the server answered before this change (main.mjs personOf, api.mjs): for a member, a
   conversation's rights were its lines' union (its owner had a line "rwx"); a folder's, "rw" for its owner, else the
   union; a key's "x" for its owner, else any line with x. An administrator: everything. */
function oldMay({ people, grants, conversations, resources, secrets }, email, asset, letter) {
    if (people.roleOf(email) === 'admin') return true;
    const subjects = [`person:${email}`, ...people.groupsOf(email).map((g) => `group:${g}`)];
    const union = subjects.map((s) => grants.rightsOf(s, asset)).join('');
    const [type, name] = asset.split(':');
    if (type === 'conversation') return union.includes(letter);
    if (type === 'folder') return (resources.get(name)?.owner === email ? 'rw' : union).includes(letter);
    return letter === 'x' && (secrets.record(name)?.owner === email || union.includes('x'));
}

test('on the shape of the real data: for every person, every asset and every letter, may() after the import is what was decided before', (t) => {
    /* An administrator; members; a group; a conversation made by a member (its owner, with its old line "rwx"); one
       of the administrators' given to a member and a group; folders: one a member's, one given; keys: a member's, one
       given to a group, one to a person, one the administrators'. */
    const h = home(t, {
        groups: { family: [KID, AUNT], cousins: [UNCLE] },
        data: {
            conversations: [{ name: 'homework', owner: KID }, { name: 'family', accessGroup: 'family' }, { name: 'work' }, { name: 'garden', owner: AUNT, accessGroup: 'cousins' },
                /* Restricted by an administrator on their own conversations: the uncle to read only, the stranger to nothing. */
                { name: 'diary', owner: UNCLE }, { name: 'shed', owner: STRANGER }],
            folders: [{ name: 'kid-drawings', owner: KID, attachments: { homework: 'write' } }, { name: 'photos', accessGroup: 'family', attachments: { family: 'write' } }, { name: 'bank', attachments: { work: 'write' } }],
            keys: [{ name: 'KID_KEY', owner: KID }, { name: 'SHARED_KEY', accessGroup: 'family' }, { name: 'AUNT_ONLY' }, { name: 'MODEL_KEY' }],
        },
    });
    const g = h.grants;
    g.give(`person:${KID}`, 'conversation:homework', 'rwx');
    g.give(`person:${AUNT}`, 'conversation:garden', 'rwx');
    g.give(`person:${UNCLE}`, 'conversation:diary', 'r');
    g.give('group:cousins', 'conversation:garden', 'r');
    g.give('group:family', 'conversation:family', 'rw');
    g.give(`person:${KID}`, 'conversation:family', 'x');
    g.give(`person:${UNCLE}`, 'conversation:work', 'r');
    g.give('group:family', 'folder:photos', 'r');
    g.give(`person:${AUNT}`, 'folder:photos', 'rw');
    g.give('group:family', 'secret:SHARED_KEY', 'x');
    g.give(`person:${AUNT}`, 'secret:AUNT_ONLY', 'x');
    g.give('conversation:homework', 'secret:KID_KEY', 'x');
    g.give('conversation:family', 'secret:SHARED_KEY', 'x');
    const assets = [...h.conversations.list().map((c) => `conversation:${c.name}`), ...h.resources.list().map((r) => `folder:${r.name}`), ...[...h.secrets.raw.keys()].map((k) => `secret:${k}`)];
    const before = {};
    for (const who of ACCOUNTS) for (const a of assets) for (const l of 'rwx') before[`${who} ${a} ${l}`] = oldMay(h, who, a, l);
    h.own.importOnce();
    for (const who of ACCOUNTS) for (const a of assets) for (const l of 'rwx') {
        const type = a.split(':')[0];
        if (!TYPES[type].includes(l)) continue;
        assert.equal(h.own.may(who, a, l), before[`${who} ${a} ${l}`], `${who} ${a} ${l}`);
    }
    /* The administrator: all of it. */
    for (const a of assets) for (const l of TYPES[a.split(':')[0]]) assert.equal(h.own.may(ADMIN, a, l), true);
    /* The owners' lines kept (a going back reads them); the owners have everything still. */
    assert.equal(g.rightsOf(`person:${KID}`, 'conversation:homework'), 'rwx');
    assert.equal(h.own.rightsOf(KID, 'conversation:homework'), 'rwx');
});

test('the old fields are written in step and never read: changed by hand, they change nothing', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    await h.own.setOwner('folder:photos', KID, { actor: ADMIN });
    assert.equal(h.resources.raw.get('photos').owner, KID, 'written for a going back');
    h.resources.raw.get('photos').owner = STRANGER;
    assert.equal(h.own.may(STRANGER, 'folder:photos', 'r'), false);
    assert.equal(h.own.may(KID, 'folder:photos', 'w'), true);
    await h.own.setGroup('folder:photos', 'family', 'read', { actor: ADMIN });
    assert.equal(h.resources.raw.get('photos').accessGroup, 'family');
    await h.own.setOwner('folder:photos', '', { actor: ADMIN });
    assert.equal(h.resources.raw.get('photos').owner, undefined);
    assert.equal(h.own.ownerOf('folder:photos'), null, 'none: the administrators');
});

test('chown: a member\'s room counted for a conversation (409, nothing changed); never touches the group nor the entries; a wrong group changes nothing', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    await h.own.setGroup('conversation:den', 'family', 'chat', { actor: ADMIN });
    await h.own.setEntry('conversation:den', `person:${UNCLE}`, 'read', { actor: ADMIN });
    await assert.rejects(h.own.setOwner('conversation:den', KID, { actor: ADMIN }), /no room/);
    assert.equal(h.own.ownerOf('conversation:den'), null);
    h.people.setQuota(KID, { mb: 4096, diskGb: 50, cpus: 4 });
    await h.own.setOwner('conversation:den', KID, { actor: ADMIN });
    assert.equal(h.own.groupOf('conversation:den'), 'family');
    assert.equal(h.grants.rightsOf(`person:${UNCLE}`, 'conversation:den'), 'r');
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:den'), 'rwx', 'its owner\'s line, written in step for a going back');
    await assert.rejects(h.own.setGroup('conversation:den', 'nope', 'read', { actor: ADMIN }), /No such group/);
    assert.equal(h.own.groupOf('conversation:den'), 'family');
    assert.equal(h.grants.rightsOf('group:family', 'conversation:den'), 'rw');
    await assert.rejects(h.own.setEntry('conversation:den', `person:${UNCLE}`, 'everything', { actor: ADMIN }), /levels/);
    await assert.rejects(h.own.setOwner('conversation:den', 'nobody@example.com', { actor: ADMIN }), /No such account/);
});

test('who may change what: chown the administrators only; chgrp the owner to one of its own groups; entries the owner, existing people and groups, the type\'s levels', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    await h.own.setOwner('folder:photos', KID, { actor: ADMIN });
    assert.equal(h.own.mayChown(ADMIN), true); assert.equal(h.own.mayChown(KID), false);
    assert.equal(h.own.mayChgrp(KID, 'folder:photos', 'family'), true);
    assert.equal(h.own.mayChgrp(KID, 'folder:photos', 'empty'), false, 'not one of its groups');
    assert.equal(h.own.mayChgrp(AUNT, 'folder:photos', 'family'), false, 'not its owner');
    assert.equal(h.own.mayEdit(KID, 'folder:photos', `person:${UNCLE}`, 'read'), true);
    assert.equal(h.own.mayEdit(KID, 'folder:photos', 'person:nobody@example.com', 'read'), false);
    assert.equal(h.own.mayEdit(KID, 'folder:photos', `person:${UNCLE}`, 'chat'), false, 'not a folder\'s level');
    assert.equal(h.own.mayEdit(AUNT, 'folder:photos', `person:${UNCLE}`, 'read'), false);
    assert.equal(h.own.mayEdit(ADMIN, 'folder:photos', 'group:family', 'write'), true);
});

test('one change at a time per asset: 50 at once end as one serial order would', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    const levels = ['none', 'read', 'write'];
    const asked = Array.from({ length: 50 }, (_, i) => levels[i % 3]);
    const order = [];
    await Promise.all(asked.map((l, i) => (i % 5 === 0 ? h.own.setGroup('folder:photos', i % 10 === 0 ? 'family' : '', 'write', { actor: ADMIN }) : h.own.setEntry('folder:photos', `person:${UNCLE}`, l, { actor: ADMIN })).then(() => order.push(i))));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'done in the order asked');
    assert.equal(h.grants.rightsOf(`person:${UNCLE}`, 'folder:photos'), { none: '', read: 'r', write: 'rw' }[asked[49]]);
    const lastGroup = [...asked.keys()].filter((i) => i % 5 === 0).pop();
    assert.equal(h.own.groupOf('folder:photos'), lastGroup % 10 === 0 ? 'family' : null);
});

test('reconcile: out of the group, a key leaves the member\'s own conversation; a conversation moved from A to B loses A\'s key and folder; a removed account owns nothing', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [{ name: 'drawings', owner: KID, attachments: { mine: 'write' } }, { name: 'photos', attachments: { mine: 'write' } }], keys: [{ name: 'KID_KEY', owner: KID }, { name: 'SHARED_KEY' }] } });
    h.own.importOnce();
    h.people.setQuota(AUNT, { mb: 4096, diskGb: 50, cpus: 4 });
    await h.own.setGroup('secret:SHARED_KEY', 'family', 'use', { actor: ADMIN });
    await h.own.setEntry('folder:photos', 'group:family', 'write', { actor: ADMIN });
    h.secrets.attach('mine', 'SHARED_KEY', true); h.secrets.attach('mine', 'KID_KEY', true);
    /* The kid out of the group: the shared key leaves, the photos are detached. */
    h.people.setGroup('family', [AUNT]);
    await h.own.reconcileAll();
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'SHARED_KEY').conversations, []);
    assert.equal(h.resources.raw.get('photos').attachments.mine, undefined);
    assert.equal(h.resources.raw.get('drawings').attachments.mine, 'write', 'its own stays');
    /* Its conversation given to the aunt: the kid's key and folder leave it. */
    await h.own.setOwner('conversation:mine', AUNT, { actor: ADMIN });
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'KID_KEY').conversations, []);
    assert.equal(h.resources.raw.get('drawings').attachments.mine, undefined);
    /* The aunt's account removed: what it owned goes to the administrators; a new account by that address has nothing. */
    await h.own.accountRemoved(AUNT);
    assert.equal(h.own.ownerOf('conversation:mine'), null);
    assert.equal(h.own.may(AUNT, 'conversation:mine', 'r'), false);
});

test('a key removed, then made again by its name: the group that could use the old one has nothing of the new one', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    await h.own.setGroup('secret:MODEL_KEY', 'family', 'use', { actor: ADMIN });
    assert.equal(h.own.may(KID, 'secret:MODEL_KEY', 'x'), true);
    h.secrets.remove('MODEL_KEY'); h.own.removed('secret:MODEL_KEY');
    h.secrets.add({ name: 'MODEL_KEY' });
    assert.equal(h.own.may(KID, 'secret:MODEL_KEY', 'x'), false);
    assert.equal(h.own.groupOf('secret:MODEL_KEY'), null);
    /* Even without its line forgotten, the stamp keeps them apart. */
    await h.own.setOwner('secret:MODEL_KEY', KID, { actor: ADMIN });
    h.secrets.remove('MODEL_KEY'); h.secrets.add({ name: 'MODEL_KEY' });
    assert.equal(h.own.ownerOf('secret:MODEL_KEY'), null);
});

test('a group removed: its lines go, and its name from every thing whose access group it was', async (t) => {
    const h = home(t, { data: DATA() });
    h.own.importOnce();
    await h.own.setGroup('conversation:den', 'family', 'chat', { actor: ADMIN });
    await h.own.setEntry('folder:photos', 'group:family', 'read', { actor: ADMIN });
    h.people.removeGroup('family');
    await h.own.groupRemoved('family');
    assert.equal(h.own.groupOf('conversation:den'), null);
    assert.equal(h.conversations.raw.get('den').accessGroup, undefined);
    assert.deepEqual(h.grants.subjects('group:'), []);
});

test('indirect access: through each conversation holding it -- who has its chat, who its terminal; one person\'s access and why', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'den', title: 'The den' }], folders: [{ name: 'photos', attachments: { den: 'read' } }], keys: [{ name: 'MODEL_KEY' }] } });
    h.own.importOnce();
    h.secrets.attach('den', 'MODEL_KEY', true);
    await h.own.setGroup('conversation:den', 'family', 'chat', { actor: ADMIN });
    await h.own.setEntry('conversation:den', `person:${UNCLE}`, 'terminal', { actor: ADMIN, confirm: true });
    const block = h.own.answer('secret:MODEL_KEY');
    assert.equal(block.through.length, 1);
    assert.equal(block.through[0].title, 'The den');
    assert.deepEqual(block.through[0].terminal, [{ kind: 'person', name: UNCLE }]);
    assert.deepEqual(block.through[0].chat, [{ kind: 'group', name: 'family' }]);
    assert.deepEqual(h.own.effectiveAccess(UNCLE, 'secret:MODEL_KEY').through, [{ conversation: 'den', by: 'terminal', level: 'use' }]);
    assert.deepEqual(h.own.effectiveAccess(KID, 'folder:photos').through, [{ conversation: 'den', by: 'assistant', level: 'read' }]);
    assert.deepEqual(h.own.effectiveAccess(KID, 'folder:photos').why, []);
    assert.deepEqual(h.own.effectiveAccess(ADMIN, 'folder:photos').why, [{ kind: 'admin' }]);
    /* Giving a terminal that reaches what one does not have: to be confirmed, with the list. */
    await assert.rejects(h.own.setEntry('conversation:den', `person:${AUNT}`, 'chat-terminal', { actor: ADMIN }), (e) => e.kind === 'confirm-exposed' && e.exposed.includes('secret:MODEL_KEY') && e.exposed.includes('folder:photos'));
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:den'), '', 'nothing given before it is confirmed');
    await h.own.setEntry('conversation:den', `person:${AUNT}`, 'chat-terminal', { actor: ADMIN, confirm: true });
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:den'), 'rwx');
    /* A member-owner's block: only the subjects already on it, never the list of accounts. */
    const mine = h.own.answer('conversation:den', { admin: false });
    assert.equal(mine.accounts, undefined); assert.equal(mine.groups, undefined);
    assert.deepEqual(mine.entries.map((e) => e.subject).sort(), [`person:${AUNT}`, `person:${UNCLE}`]);
    assert.deepEqual(mine.levels.map((l) => l.id), ['none', 'read', 'chat', 'chat-terminal', 'read-terminal', 'terminal']);
});

test('named entries: a group that is not the access group is shown besides, never hidden', async (t) => {
    const h = home(t, { data: DATA(), groups: { family: [KID], cousins: [UNCLE] } });
    h.own.importOnce();
    await h.own.setGroup('folder:photos', 'family', 'read', { actor: ADMIN });
    await h.own.setEntry('folder:photos', 'group:cousins', 'write', { actor: ADMIN });
    const block = h.own.answer('folder:photos');
    assert.equal(block.group, 'family'); assert.equal(block.groupLevel, 'read');
    assert.deepEqual(block.entries, [{ subject: 'group:cousins', kind: 'group', name: 'cousins', level: 'write', rights: 'rw' }]);
    assert.equal(h.own.may(UNCLE, 'folder:photos', 'w'), true);
});

test('every access route is the administrators\', but a member owner\'s block of its own asset (step 4): never an owner\'s change, never an old route', () => {
    const samples = { GET: ['/api/assets/folder/photos/access', '/api/conversations/den/access', '/api/secrets/MODEL_KEY/access'], PUT: ['/api/assets/folder/photos/owner', '/api/assets/folder/photos/group', '/api/assets/folder/photos/access'], POST: ['/api/conversations/den/owner', '/api/resources/photos/group', '/api/secrets/MODEL_KEY/person'] };
    const membersMay = new Set(['GET /api/assets/folder/photos/access', 'PUT /api/assets/folder/photos/group', 'PUT /api/assets/folder/photos/access']);
    for (const [method, route, , who] of ASSET_ROUTES) {
        assert.ok(['admin', 'admin-or-owner'].includes(who), `${method} ${route}: marked`);
        const hit = samples[method].filter((p) => route.test(p));
        assert.ok(hit.length > 0, `${method} ${route}: sampled`);
        for (const p of hit) assert.equal(MEMBER_ROUTES.some(([m, r]) => m === method && r.test(p)), membersMay.has(`${method} ${p}`), `${method} ${p}`);
    }
});

test('archived, not deleted: its owner and access group kept, marked; the same record back has them again; another of its name has nothing; an account gone never comes back with it', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }, { name: 'den' }], folders: [], keys: [] } });
    h.grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    h.own.importOnce();
    await h.own.setGroup('conversation:mine', 'family', 'chat', { actor: ADMIN });
    await h.own.setEntry('conversation:mine', `person:${UNCLE}`, 'read', { actor: ADMIN });
    const record = h.conversations.raw.get('mine');
    /* Archived: its record gone from the store, then what was given of it (api.mjs, as the server does). */
    h.conversations.remove('mine'); h.own.gone('conversation:mine', record.createdAt); h.grants.forgetAsset('conversation:mine');
    assert.equal(h.own.ownerOf('conversation:mine'), null, 'nothing while it is away');
    assert.equal(h.own.may(KID, 'conversation:mine', 'r'), false);
    /* Restored: the same record. */
    h.conversations.raw.set('mine', record); h.own.created('conversation:mine', record.createdAt);
    assert.equal(h.own.ownerOf('conversation:mine'), KID);
    assert.equal(h.own.groupOf('conversation:mine'), 'family');
    assert.equal(h.own.may(AUNT, 'conversation:mine', 'w'), true, 'its access group at its level');
    assert.equal(h.own.may(UNCLE, 'conversation:mine', 'r'), false, 'a gift besides went with the archive, as before');
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:mine'), 'rwx', 'its owner\'s line again');
    /* Archived again, then ANOTHER conversation made by that name: nobody's but its maker's. */
    h.conversations.remove('mine'); h.own.gone('conversation:mine', record.createdAt);
    const other = { name: 'mine', createdAt: '2026-12-01T00:00:00.000Z', memoryMb: 512 };
    h.conversations.raw.set('mine', other); h.own.created('conversation:mine', other.createdAt);
    assert.equal(h.own.ownerOf('conversation:mine'), null);
    assert.deepEqual(h.grants.on('conversation:mine'), [], 'no gift of the old one');
    /* An archived one whose owner's account is removed: restored, it is the administrators'. */
    await h.own.setOwner('conversation:den', AUNT, { actor: ADMIN }).catch(() => {});
    h.people.setQuota(AUNT, { mb: 4096, diskGb: 50, cpus: 4 });
    await h.own.setOwner('conversation:den', AUNT, { actor: ADMIN });
    const den = h.conversations.raw.get('den');
    h.conversations.remove('den'); h.own.gone('conversation:den', den.createdAt);
    await h.own.accountRemoved(AUNT);
    h.conversations.raw.set('den', den); h.own.created('conversation:den', den.createdAt);
    assert.equal(h.own.ownerOf('conversation:den'), null);
    /* Kept across a new start too. */
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(again, { ...h, people: h.people });
    assert.equal(again.ownerOf('conversation:mine'), null);
});

test('a damaged registry fails closed for members everywhere, a key\'s delivery included; administrators\' conversations go on; nothing is changed on it', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }, { name: 'work' }], folders: [{ name: 'photos', owner: KID }], keys: [{ name: 'KID_KEY', owner: KID }, { name: 'MODEL_KEY' }] } });
    h.own.importOnce();
    h.secrets.attach('mine', 'KID_KEY', true); h.secrets.attach('work', 'MODEL_KEY', true);
    h.resources.raw.get('photos').attachments.mine = 'write';
    assert.equal(h.mayDeliver('mine', 'KID_KEY'), true, 'before: its own key');
    writeFileSync(join(h.dir, 'ownership.json'), 'broken'); writeFileSync(join(h.dir, 'ownership.json.bak'), 'broken');
    const broken = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: () => {} });
    const types = declareCoreTypes(broken, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    assert.equal(broken.mode, 'damaged');
    assert.equal(types.mayDeliver('mine', 'KID_KEY'), false, 'a member\'s conversation: no key');
    assert.equal(types.mayDeliver('work', 'MODEL_KEY'), true, 'the administrators\' conversation: as before');
    for (const [a, l] of [['conversation:mine', 'x'], ['folder:photos', 'r'], ['secret:KID_KEY', 'x']]) assert.equal(broken.may(KID, a, l), false, a);
    await types.reconcileAll();
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'KID_KEY').conversations, ['mine'], 'nothing detached on what cannot be trusted');
    await assert.rejects(broken.setOwner('folder:photos', AUNT, { actor: ADMIN }), /repair it first/);
});

test('rule 12: a reconcile that still fails after its tries blocks the attachment -- no line, no delivery -- and says so; a later one in line lifts it', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [{ name: 'photos' }], keys: [{ name: 'SHARED_KEY' }] } });
    h.own.importOnce();
    await h.own.setEntry('folder:photos', `person:${KID}`, 'write', { actor: ADMIN });
    await h.own.setEntry('secret:SHARED_KEY', `person:${KID}`, 'use', { actor: ADMIN });
    h.grants.give('conversation:mine', 'folder:photos', 'rw'); h.resources.raw.get('photos').attachments.mine = 'write';
    h.secrets.attach('mine', 'SHARED_KEY', true);
    /* Its machine refuses: unmounting fails, the key cannot be taken off. */
    const attach = h.resources.attach; const take = h.secrets.attach;
    h.resources.attach = async () => { throw new Error('the machine does not answer'); };
    h.secrets.attach = () => { throw new Error('the machine does not answer'); };
    await h.own.setEntry('folder:photos', `person:${KID}`, 'none', { actor: ADMIN });
    await h.own.setEntry('secret:SHARED_KEY', `person:${KID}`, 'none', { actor: ADMIN });
    for (let i = 0; i < 200 && h.alerts.length < 2; i++) await new Promise((r) => { setTimeout(r, 10); });
    assert.equal(h.alerts.length >= 2, true, 'said');
    assert.match(h.alerts.join('\n'), /Blocked/);
    assert.equal(h.isBlocked('mine', 'folder:photos'), true);
    assert.equal(h.isBlocked('mine', 'secret:SHARED_KEY'), true);
    assert.equal(h.grants.rightsOf('conversation:mine', 'folder:photos'), '', 'never mounted again');
    assert.equal(h.grants.rightsOf('conversation:mine', 'secret:SHARED_KEY'), '', 'never delivered again');
    assert.equal(h.mayDeliver('mine', 'SHARED_KEY'), false);
    /* Given back, attached again, the machine answering: in line, no longer blocked. */
    h.resources.attach = attach; h.secrets.attach = take;
    await h.own.setEntry('secret:SHARED_KEY', `person:${KID}`, 'use', { actor: ADMIN });
    h.secrets.attach('mine', 'SHARED_KEY', true);
    await h.reconcileAll();
    assert.equal(h.isBlocked('mine', 'secret:SHARED_KEY'), false);
    assert.equal(h.mayDeliver('mine', 'SHARED_KEY'), true);
});

test('the sharing ceiling: a member\'s own conversation never holds more of an asset than its owner may -- detached, or written down; an administrators\' one has none', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }, { name: 'work' }], folders: [{ name: 'photos', attachments: { mine: 'write', work: 'write' } }, { name: 'bank', attachments: { mine: 'read' } }], keys: [{ name: 'MODEL_KEY' }] } });
    h.own.importOnce();
    h.secrets.attach('mine', 'MODEL_KEY', true); h.secrets.attach('work', 'MODEL_KEY', true);
    await h.own.setEntry('folder:photos', `person:${KID}`, 'read', { actor: ADMIN });
    assert.equal(h.ceiling('mine', 'folder:photos'), 'r');
    assert.equal(h.ceiling('work', 'folder:photos'), null, 'the administrators\' conversation: no ceiling');
    await h.reconcileAll();
    assert.equal(h.resources.raw.get('photos').attachments.mine, 'read', 'written down to its owner\'s read');
    assert.equal(h.resources.raw.get('photos').attachments.work, 'write');
    assert.equal(h.resources.raw.get('bank').attachments.mine, undefined, 'its owner has nothing of it: detached');
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'MODEL_KEY').conversations, ['work'], 'a key its owner may not use: off');
});

/* AUDIT 1 (#431, 09-12): a going back to the release before, and forward again. */
test('audit 1: the owner\'s line of a conversation is kept and written in step (import, made by a member, chown), so the release before still reads it', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }, { name: 'den' }], folders: [], keys: [] } });
    h.grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    h.own.importOnce();
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:mine'), 'rwx', 'not dropped by the import');
    h.own.adopt('conversation:den', AUNT);
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:den'), 'rwx', 'made by a member: its line');
    h.people.setQuota(UNCLE, { mb: 4096, diskGb: 50, cpus: 4 });
    await h.own.setOwner('conversation:den', UNCLE, { actor: ADMIN });
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'conversation:den'), '', 'the one before: its line taken');
    assert.equal(h.grants.rightsOf(`person:${UNCLE}`, 'conversation:den'), 'rwx');
    assert.equal(h.conversations.raw.get('den').owner, UNCLE, 'and its field');
});

test('audit 1: what an older release changed since the last start is taken in at the next one -- never a right lost, nothing detached', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }, { name: 'b', owner: AUNT }], folders: [], keys: [] } });
    h.grants.give(`person:${KID}`, 'conversation:mine', 'rwx'); h.grants.give(`person:${AUNT}`, 'conversation:b', 'rwx');
    h.people.setQuota(UNCLE, { mb: 4096, diskGb: 50, cpus: 4 });
    h.own.importOnce();
    /* The release before, meanwhile: the kid makes a folder and a key of its own (their fields only) and attaches
       them; an administrator gives "b" to the uncle (its field and lines); and restricts the kid on its own. */
    h.resources.raw.set('docs', { name: 'docs', type: 'folder', createdAt: '2026-12-02T00:00:00.000Z', owner: KID, attachments: { mine: 'write' } });
    h.secrets.raw.set('MY_KEY', { name: 'MY_KEY', createdAt: '2026-12-02T00:00:00.000Z', owner: KID });
    h.secrets.attach('mine', 'MY_KEY', true);
    h.conversations.raw.get('b').owner = UNCLE; h.grants.take(`person:${AUNT}`, 'conversation:b'); h.grants.give(`person:${UNCLE}`, 'conversation:b', 'rwx');
    h.grants.give(`person:${KID}`, 'conversation:mine', 'r');
    /* Forward again. */
    const told = [];
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: (a, b) => told.push(`${a}: ${b}`) });
    const types = declareCoreTypes(again, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    const done = again.importOnce();
    assert.equal(done.caught.length, 3, 'a folder, a key, a chown (the restriction is its owner\'s line, read as it is)');
    assert.match(told.join('\n'), /older release/);
    assert.equal(again.ownerOf('folder:docs'), KID);
    assert.equal(again.ownerOf('secret:MY_KEY'), KID);
    assert.equal(again.ownerOf('conversation:b'), UNCLE);
    assert.equal(again.owns(AUNT, 'conversation:b'), false);
    assert.equal(again.rightsOf(KID, 'conversation:mine'), 'r', 'its restriction kept');
    await types.reconcileAll();
    assert.equal(h.resources.raw.get('docs').attachments.mine, 'write', 'nothing detached');
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'MY_KEY').conversations, ['mine']);
    assert.deepEqual(again.importOnce().caught, [], 'once');
});

/* AUDIT 2 (#431, 09-12). */
test('audit 2: a start never clears anything -- an owner or group unknown then (people.json damaged, an account not listed yet) is kept, its old field too', (t) => {
    const h = home(t, { data: { conversations: [{ name: 'c', accessGroup: 'team' }], folders: [{ name: 'docs', owner: 'someone@example.com' }], keys: [] } });
    h.own.importOnce();
    assert.equal(h.own.ownerOf('folder:docs'), 'someone@example.com');
    assert.equal(h.own.groupOf('conversation:c'), 'team');
    /* people.json gone bad, then a new start. */
    writeFileSync(join(h.dir, 'people.json'), 'broken');
    const people = new People({ path: join(h.dir, 'people.json'), accounts: () => [{ email: ADMIN }] });
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people, accounts: () => [{ email: ADMIN }], tell: () => {} });
    declareCoreTypes(again, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people, grants: h.grants });
    assert.deepEqual(again.importOnce().caught, []);
    assert.equal(again.ownerOf('folder:docs'), 'someone@example.com');
    assert.equal(again.groupOf('conversation:c'), 'team');
    assert.equal(h.resources.raw.get('docs').owner, 'someone@example.com', 'its old field untouched');
    assert.equal(h.conversations.raw.get('c').accessGroup, 'team');
});

test('audit 2: the owner\'s own line is the one source of its chat and terminal -- kept across restarts on one- and many-operator installs; a role change keeps audit 13', async (t) => {
    for (const install of ['one operator', 'several operators']) for (const roleChange of [false, true]) {
        const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [], keys: [] } });
        h.grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
        h.own.importOnce();
        /* An administrator restricts the kid to read only on its own conversation (Members page). */
        await h.own.setEntry('conversation:mine', `person:${KID}`, 'read', { actor: ADMIN });
        assert.equal(h.own.rightsOf(KID, 'conversation:mine'), 'r');
        if (roleChange) { h.people.setRole(KID, 'admin'); h.grants.forgetSubject(`person:${KID}`); h.people.setRole(KID, 'member'); }
        /* A new start: at first, only the accounts the server was installed with are known. */
        const atStart = install === 'one operator' ? [{ email: ADMIN }] : ACCOUNTS.map((email) => ({ email }));
        let list = atStart;
        const people = new People({ path: join(h.dir, 'people.json'), accounts: () => list });
        const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people, accounts: () => list, tell: () => {} });
        declareCoreTypes(again, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people, grants: h.grants });
        again.importOnce();
        list = ACCOUNTS.map((email) => ({ email }));   /* the host's list read */
        const want = roleChange ? '' : 'r';
        assert.equal(again.rightsOf(KID, 'conversation:mine'), want, `${install}, role change ${roleChange}`);
        assert.equal(again.owns(KID, 'conversation:mine'), true, 'still its owner for its settings');
        assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:mine'), want, 'the line a going back reads');
    }
});

test('audit 2: a key pasted in the chat of a member\'s conversation is delivered and never taken off; a repository or a mailbox keeps what it did (no ceiling)', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [{ name: 'site', type: 'git', attachments: { mine: 'read' } }, { name: 'news', type: 'mailbox', attachments: { mine: 'read' } }], keys: [{ name: 'EPH_ABC', ephemeral: true }] } });
    h.grants.give(`person:${KID}`, 'conversation:mine', 'rwx');
    h.own.importOnce();
    h.secrets.attach('mine', 'EPH_ABC', true);
    assert.equal(h.mayDeliver('mine', 'EPH_ABC', true), true);
    await h.reconcileAll();
    assert.deepEqual(h.secrets.list().find((k) => k.name === 'EPH_ABC').conversations, ['mine']);
    assert.equal(h.resources.raw.get('site').attachments.mine, 'read');
    assert.equal(h.resources.raw.get('news').attachments.mine, 'read');
    assert.deepEqual(h.overCeiling(), []);
    assert.equal(h.attachRefusal('mine', 'folder', 'site', 'read'), '');
});

test('audit 2: a key an administrator attached to a member\'s conversation is still delivered until a reconcile takes it off, as the alert says', (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [], keys: [{ name: 'OPENAI_KEY' }] } });
    h.own.importOnce();
    h.secrets.attach('mine', 'OPENAI_KEY', true);
    assert.equal(h.mayDeliver('mine', 'OPENAI_KEY', false), true);
    assert.deepEqual(h.overCeiling().map((o) => o.asset), ['secret:OPENAI_KEY'], 'said at the start');
});

test('audit 2: the ceiling\'s alert is said after the accounts are first read (main.mjs), not before', () => {
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /team\.refresh\(\)\.then\(async \(\) => \{(?:\s*\/\*[^*]*\*\/|\s*if \(ownership\.mode === 'registry'\) \{[^\n]*\})*\s*sayCeiling\(\);/);
    assert.equal(/overCeiling\(\)[^\n]*\n[^\n]*importOnce/.test(main), false);
});

/* AUDIT 3 (#431, 09-12). */
test('audit 3: a terminal given through an access group asks to be confirmed too when it reaches what the group was not given', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'den' }], folders: [], keys: [{ name: 'MODEL_KEY' }] } });
    h.own.importOnce();
    h.secrets.attach('den', 'MODEL_KEY', true);
    await assert.rejects(h.own.setGroup('conversation:den', 'family', 'chat-terminal', { actor: ADMIN }), (e) => e.kind === 'confirm-exposed' && e.exposed.includes('secret:MODEL_KEY'));
    assert.equal(h.own.groupOf('conversation:den'), null, 'nothing given before it is confirmed');
    await h.own.setGroup('conversation:den', 'family', 'chat-terminal', { actor: ADMIN, confirm: true });
    assert.equal(h.grants.rightsOf('group:family', 'conversation:den'), 'rwx');
    await h.own.setGroup('conversation:den', 'family', 'chat', { actor: ADMIN });
});

test('audit 3: a reconcile skipped while the registry was damaged is kept on disk, and asked for at the next start in good order', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'mine', owner: KID }], folders: [], keys: [{ name: 'K' }] } });
    h.own.importOnce();
    const good = readFileSync(join(h.dir, 'ownership.json'), 'utf8');
    writeFileSync(join(h.dir, 'ownership.json'), 'broken'); writeFileSync(join(h.dir, 'ownership.json.bak'), 'broken');
    const broken = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: () => {} });
    const types = declareCoreTypes(broken, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    await types.reconcileAll();
    assert.equal(broken.reconcilePending(), true);
    /* Repaired, a new start. */
    writeFileSync(join(h.dir, 'ownership.json'), good);
    const fixed = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: () => {} });
    declareCoreTypes(fixed, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    assert.equal(fixed.mode, 'registry');
    assert.equal(fixed.reconcilePending(), true);
    fixed.reconcileDone();
    assert.equal(fixed.reconcilePending(), false);
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /ownership\.reconcilePending\(\)\) \{ await assetTypes\.reconcileAll\(\); ownership\.reconcileDone\(\); \}/);
});

test('audit 3: a conversation made again by a name: what the older one held (its keys, its folders) goes too', (t) => {
    const h = home(t, { data: { conversations: [], folders: [], keys: [{ name: 'K' }] } });
    h.own.importOnce();
    h.grants.give('conversation:notes', 'secret:K', 'x');
    h.grants.give('conversation:notes', 'folder:photos', 'rw');
    h.conversations.add({ name: 'notes' }); h.own.created('conversation:notes', h.conversations.raw.get('notes').createdAt);
    assert.deepEqual(h.grants.of('conversation:notes'), []);
    /* And after an archive mark of another record. */
    h.own.gone('conversation:notes', h.conversations.raw.get('notes').createdAt); h.conversations.remove('notes');
    h.grants.give('conversation:notes', 'secret:K', 'x');
    h.conversations.add({ name: 'notes', createdAt: '2027-01-01T00:00:00.000Z' }); h.own.created('conversation:notes', '2027-01-01T00:00:00.000Z');
    assert.deepEqual(h.grants.of('conversation:notes'), []);
});

test('audit 3: the import failing at a start is tried again when a change is asked; an account removed meanwhile leaves no owner in the old field', async (t) => {
    if (process.getuid?.() === 0) return;
    const h = home(t, { data: { conversations: [], folders: [{ name: 'photos', owner: KID }, { name: 'drawings' }], keys: [] } });
    const ro = join(h.dir, 'ro'); mkdirSync(ro); chmodSync(ro, 0o500);
    const own = new Ownership({ path: join(ro, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })), tell: () => {} });
    declareCoreTypes(own, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    own.importOnce();
    assert.equal(own.mode, 'legacy');
    await own.accountRemoved(KID);
    assert.equal(h.resources.raw.get('photos').owner, undefined, 'its old field cleared');
    await assert.rejects(own.setOwner('folder:drawings', AUNT, { actor: ADMIN }), /free some room/);
    chmodSync(ro, 0o700);
    await own.setOwner('folder:drawings', AUNT, { actor: ADMIN });
    assert.equal(own.mode, 'registry');
    assert.equal(own.ownerOf('folder:drawings'), AUNT);
    assert.equal(own.ownerOf('folder:photos'), null);
});

test('audit 3: an old field that cannot be written undoes the change (never undone the other way at the next start)', async (t) => {
    const h = home(t, { data: { conversations: [], folders: [{ name: 'photos', owner: KID }], keys: [] } });
    h.own.importOnce();
    const write = h.resources.setOwner;
    h.resources.setOwner = () => { throw new Error('no room left on the disk'); };
    await assert.rejects(h.own.setOwner('folder:photos', AUNT, { actor: ADMIN }), /Not changed/);
    h.resources.setOwner = write;
    assert.equal(h.own.ownerOf('folder:photos'), KID);
    assert.equal(h.resources.raw.get('photos').owner, KID);
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(again, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    assert.deepEqual(again.importOnce().caught, []);
});

test('audit 4: a record made with an owner is adopted at once; the next start sees no "older release" change', (t) => {
    const h = home(t, { data: { conversations: [], folders: [], keys: [] } });
    h.own.importOnce();
    h.conversations.add({ name: 'homework', owner: KID });
    h.own.created('conversation:homework', h.conversations.raw.get('homework').createdAt, KID);
    assert.equal(h.own.ownerOf('conversation:homework'), KID);
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'conversation:homework'), 'rwx', 'its owner\'s line');
    const again = new Ownership({ path: join(h.dir, 'ownership.json'), grants: h.grants, people: h.people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(again, { conversations: h.conversations, resources: h.resources, secrets: h.secrets, people: h.people, grants: h.grants });
    assert.deepEqual(again.importOnce().caught, []);
});

test('who reaches a thing through a conversation: its owner at what it really has -- a member owner restricted to the chat is not shown with the terminal', async (t) => {
    const h = home(t, { data: { conversations: [{ name: 'den', owner: KID }], folders: [{ name: 'photos', attachments: { den: 'read' } }], keys: [] } });
    h.grants.give(`person:${KID}`, 'conversation:den', 'rwx');
    h.grants.give(`person:${KID}`, 'folder:photos', 'r');   /* its own conversation may hold it (the ceiling) */
    h.own.importOnce();
    await h.own.setEntry('conversation:den', `person:${KID}`, 'chat', { actor: ADMIN });
    const reach = h.own.reachOf('den');
    assert.deepEqual(reach.chat, [{ kind: 'owner', name: KID }]);
    assert.deepEqual(reach.terminal, [], 'restricted to the chat: no terminal');
    assert.deepEqual(h.own.answer('folder:photos').through[0].terminal, []);
    await h.own.setEntry('conversation:den', `person:${KID}`, 'none', { actor: ADMIN });
    assert.deepEqual(h.own.reachOf('den'), { chat: [], terminal: [] }, 'its line taken: it reaches nothing');
});
