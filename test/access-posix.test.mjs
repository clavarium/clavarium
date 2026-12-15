/* THE COMPONENT AGAINST ESTABLISHED PERMISSION CASES (ownership.mjs, decide).
 *
 * Source of the cases, translated (no code copied):
 *   - pjdfstest, the POSIX file system test suite (https://github.com/pjd/pjdfstest), BSD-2-Clause licence,
 *     (c) Pawel Jakub Dawidek and contributors: tests/open/06.t (EACCES by owner, group and other bits; root
 *     bypass), tests/chmod/07.t (EPERM: only the owner or root changes a mode), tests/chown/07.t (EPERM: only root
 *     changes an owner; the owner changes the group only to a group it is in), the ENOENT cases (nothing there).
 *   - POSIX.1e draft 17 access ACL check algorithm (as tested by the acl package's test/ cases, which are not copied
 *     here): owner entry, then named user entries, then group entries (any matching one grants), then others.
 *
 * Our model, in those terms: a thing's letters are its type's (r/w/x); the administrator is root; the owner is the
 * owner class; the access group at its level is the owning group; named entries are ACL named user and named group
 * entries; there is no "other" class (others: nothing).
 *
 * Cases that do not apply, and why:
 *   - "other" mode bits (o+r, o+w): there is no other class here -- everyone not named has nothing, by design.
 *   - The ACL mask entry: none here; an entry's letters are what it gives.
 *   - A named user entry taking precedence over group entries (POSIX.1e): here a person's rights are the union of
 *     its own entry and its groups' (one rule for every subject), so a narrower personal entry never lowers a
 *     group's gift. Kept as decided (#431 step 3); tested below as the union.
 *   - Owner bits for things other than conversations: an owner has every letter of its type (no restriction of an
 *     asset's owner exists); a conversation's owner is its own line, as the owner class (open/06.t applies).
 *   - Directory search (x on a path), sticky bit, set-id bits cleared by chown, umask: no paths nor modes here.
 *   - EPERM for an immutable flag, EROFS, ELOOP, ENAMETOOLONG: no such states here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes } from '../server/assettypes.mjs';

const ROOT = 'root@example.com'; const U = 'u65534@example.com'; const G = 'g65533@example.com'; const O = 'other@example.com'; const N = 'named@example.com';
const T0 = '2026-11-01T10:00:00.000Z';

function fs(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-posix-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const accounts = [ROOT, U, G, O, N];
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ROOT], members: [U, G, O, N], groups: { g65533: [G], both: [U, G] }, quotas: { [U]: { mb: 4096, diskGb: 40, cpus: 4 } } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => accounts.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => accounts.map((email) => ({ email })) });
    declareCoreTypes(own, {
        conversations: { list: () => [{ name: 'file', createdAt: T0, memoryMb: 512, cpus: 1, phase: 'ready' }], setOwner: () => {}, setAccessGroup: () => {} },
        resources: { list: () => [{ name: 'data', type: 'folder', createdAt: T0, attachments: {} }], get: (n) => (n === 'data' ? { name: 'data', type: 'folder', createdAt: T0, attachments: {} } : undefined), setOwner: () => {}, setAccessGroup: () => {} },
        secrets: { list: () => [], record: () => undefined, setOwner: () => {}, setAccessGroup: () => {} },
        people,
    });
    own.importOnce();
    return { own, grants, people };
}
/* A mode, as pjdfstest sets it: the owner's letters (its line), the group's (the access group at those letters). */
async function mode(h, asset, ownerLetters, groupLetters) {
    await h.own.setOwner(asset, U, { actor: ROOT });
    h.grants.take(`person:${U}`, asset); if (ownerLetters) h.grants.give(`person:${U}`, asset, ownerLetters);
    h.grants.take('group:g65533', asset); if (groupLetters) h.grants.give('group:g65533', asset, groupLetters);
}
const CONV = 'conversation:file';

test('open/06.t: the owner class by its own bits only -- 0600 lets the owner in and not the group; 0060 lets the group in and not the owner', async (t) => {
    const h = fs(t);
    await mode(h, CONV, 'rw', '');
    for (const l of ['r', 'w']) { assert.equal(h.own.decide(U, CONV, l), true, `0600 owner ${l}`); assert.equal(h.own.decide(G, CONV, l), false, `0600 group ${l}`); assert.equal(h.own.decide(O, CONV, l), false, `0600 other ${l}`); }
    assert.equal(h.own.decide(U, CONV, 'x'), false, '0600 owner x');
    await mode(h, CONV, '', 'rw');
    /* The owner is in a group that has it ("both" is not the owning group; g65533 is): still its own bits alone. */
    h.grants.give('group:both', CONV, 'rwx');
    for (const l of ['r', 'w']) { assert.equal(h.own.decide(U, CONV, l), false, `0060 owner ${l}`); assert.equal(h.own.decide(G, CONV, l), true, `0060 group ${l}`); }
    assert.equal(h.own.decide(O, CONV, 'r'), false, '0060 other');
});

test('open/06.t: root reads and writes whatever the mode (an administrator first), but only something that is there (ENOENT)', async (t) => {
    const h = fs(t);
    await mode(h, CONV, '', '');
    for (const l of ['r', 'w', 'x']) assert.equal(h.own.decide(ROOT, CONV, l), true, l);
    assert.equal(h.own.decide(ROOT, 'conversation:nothing-here', 'r'), false, 'ENOENT');
    assert.equal(h.own.decide(U, 'conversation:nothing-here', 'r'), false, 'ENOENT for the owner of nothing');
});

test('chmod/07.t: only the owner or root changes who has access (a chmod) -- never the group, a named entry or another', async (t) => {
    const h = fs(t);
    await mode(h, 'folder:data', '', 'rw');
    h.grants.give(`person:${N}`, 'folder:data', 'rw');
    assert.equal(h.own.decide(U, 'folder:data', 'own'), true, 'the owner');
    assert.equal(h.own.decide(ROOT, 'folder:data', 'own'), true, 'root');
    for (const who of [G, N, O]) assert.equal(h.own.decide(who, 'folder:data', 'own'), false, who);
    /* Who its owner may name (the route asks the same): someone of its groups, never an address of its own choosing. */
    assert.equal(h.own.mayEdit(U, 'folder:data', `person:${G}`, 'read'), true, 'someone of its groups');
    assert.equal(h.own.mayEdit(U, 'folder:data', `person:${O}`, 'read'), false, 'another account');
    assert.equal(h.own.mayEdit(U, 'folder:data', `person:${N}`, 'write'), true, 'one already there: its level changed');
    assert.equal(h.own.mayEdit(G, 'folder:data', `person:${O}`, 'read'), false, 'not its owner');
});

test('chown/07.t: only root changes an owner; the owner changes the group to one it is in, never to another', async (t) => {
    const h = fs(t);
    await mode(h, 'folder:data', '', '');
    assert.equal(h.own.mayChown(ROOT), true); assert.equal(h.own.mayChown(U), false);
    assert.equal(h.own.mayChgrp(U, 'folder:data', 'both'), true, 'a group it is in');
    assert.equal(h.own.mayChgrp(U, 'folder:data', 'g65533'), false, 'a group it is not in');
    assert.equal(h.own.mayChgrp(G, 'folder:data', 'g65533'), false, 'not its owner');
    assert.equal(h.own.mayChgrp(ROOT, 'folder:data', 'g65533'), true, 'root');
});

test('POSIX.1e: a named user entry and a named group entry give their letters; any matching group grants; others nothing', async (t) => {
    const h = fs(t);
    await mode(h, 'folder:data', '', '');
    h.grants.give(`person:${N}`, 'folder:data', 'r');
    h.grants.give('group:both', 'folder:data', 'w');
    assert.equal(h.own.decide(N, 'folder:data', 'r'), true, 'named user');
    assert.equal(h.own.decide(N, 'folder:data', 'w'), false);
    /* (A folder's Write is read and write: a gift of w carries r, as its level says.) */
    assert.equal(h.own.decide(G, 'folder:data', 'w'), true, 'named group');
    assert.equal(h.own.decide(O, 'folder:data', 'w'), false);
    /* Here the union: a person both named and in a group has both (not POSIX.1e's named-user precedence). */
    h.grants.give(`person:${G}`, 'folder:data', 'r');
    assert.equal(h.own.decide(G, 'folder:data', 'r') && h.own.decide(G, 'folder:data', 'w'), true);
    assert.equal(h.own.decide(O, 'folder:data', 'r'), false, 'others');
});

test('the letters of a type only: a letter it does not take is refused to everyone, root included', async (t) => {
    const h = fs(t);
    await mode(h, 'folder:data', '', '');
    for (const who of [ROOT, U]) assert.equal(h.own.decide(who, 'folder:data', 'x'), false, who);
});

test('another channel (an API client): its own entry only -- no owner, no group, no root bypass; a former paired device nothing', async (t) => {
    const h = fs(t);
    const dev = 'pairing:11111111-2222-4333-8444-555555555555'; const key = 'apikey:11111111-2222-4333-8444-555555555555';
    assert.throws(() => h.grants.give(dev, CONV, 'r'), /Not somebody/); h.grants.give(key, CONV, 'rw');
    assert.equal(h.own.decide(dev, CONV, 'r'), false, 'no line for it, nor any way to make one');
    assert.equal(h.own.decide(key, CONV, 'w'), true); assert.equal(h.own.decide(key, CONV, 'x'), false);
    assert.equal(h.own.decide(key, CONV, 'own'), false, 'never an owner\'s act');
    assert.equal(h.own.decide(key, 'conversation:nothing-here', 'r'), false, 'ENOENT');
});
