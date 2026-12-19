/* A CONVERSATION'S ASSETS ARE ITS PEOPLE'S (16-12, the owner's rule: "as I see them when I go into a conversation"):
   one derivation in the one decision (ownership.mjs, #throughConversations), every type walked -- a reader of the
   conversation reads what was given to it, a writer writes where the conversation itself writes; never 'x' (a key's
   value, an access used in its owner's name, a machine), never a room (its own people); nothing of what is not given
   to the conversation; and what is held only through it is never handed on (decide 'give'). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes } from '../server/assettypes.mjs';

const ADMIN = 'admin@example.com'; const READER = 'reader@example.com'; const WRITER = 'writer@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, READER, WRITER, STRANGER];
const T0 = '2026-11-01T10:00:00.000Z';
const BOX = '11111111-1111-4111-8111-111111111111'; const ROOM = '22222222-2222-4222-8222-222222222222';

function home(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-through-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [READER, WRITER, STRANGER] }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = [{ name: 'family', createdAt: T0 }, { name: 'work', createdAt: T0 }];
    /* Given to « family »: each type, read and write where it has both; « work »'s, not. */
    const res = [
        { name: 'photos', type: 'folder', createdAt: T0, attachments: { family: 'write' } },
        { name: 'recipes', type: 'folder', createdAt: T0, attachments: { family: 'read' } },
        { name: 'bank', type: 'folder', createdAt: T0, attachments: { work: 'write' } },
        { name: 'site', type: 'git', createdAt: T0, attachments: { family: 'write' } },
        { name: 'news', type: 'mailbox', createdAt: T0, attachments: { family: 'read' } },
    ];
    const targets = [{ id: 'family-mail', kind: 'mail', connector: 'mail', grants: { 'conversation:family': { level: 'propose' } }, createdAt: T0 }];
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(own, {
        conversations: { list: () => conv.map((c) => ({ ...c, ...(c.name === 'family' ? { sharedMachine: 'common' } : {}) })), setOwner: () => {}, setAccessGroup: () => {} },
        resources: { list: () => res.map((r) => ({ ...r })), get: (n) => res.find((r) => r.name === n), setOwner: () => {}, setAccessGroup: () => {} },
        secrets: { list: () => [{ name: 'FAMILY_KEY', conversations: ['family'] }], record: (n) => (n === 'FAMILY_KEY' ? { name: n, createdAt: T0 } : undefined), setOwner: () => {}, setAccessGroup: () => {} },
        people, grants,
        tethers: () => ({ store: () => ({ target: (id) => targets.find((x) => x.id === id), targets: () => targets }) }),
        boxes: () => ({ all: () => [{ id: BOX, name: 'Kitchen', conversation: 'family', createdAt: T0 }] }),
        rooms: () => ({ list: () => [{ id: ROOM, name: 'Hall', at: T0, members: [{ id: 'm1', kind: 'ai', ref: 'family', name: 'Family' }] }] }),
        binders: () => ({ lists: () => [{ id: 'plan', title: 'Plan', created: T0 }, { id: 'menu', title: 'Menu', created: T0 }, { id: 'payroll', title: 'Payroll', created: T0 }] }),
    });
    own.importOnce();
    /* Lists given to conversations: the table's lines (as Binder's grants are brought in, assettypes.mjs syncLists). */
    grants.give('conversation:family', 'list:plan', 'rw');
    grants.give('conversation:family', 'list:menu', 'r');
    grants.give('conversation:work', 'list:payroll', 'rw');
    grants.give(`person:${READER}`, 'conversation:family', 'r');
    grants.give(`person:${WRITER}`, 'conversation:family', 'rw');
    return { own };
}

/* Every type, what a reader and a writer of « family » have of the thing given to it -- and of one not given. */
const WALK = [
    ['folder:photos', 'r', 'rw'], ['folder:recipes', 'r', 'r'], ['git:site', 'r', 'rw'], ['mailbox:news', 'r', 'r'],
    ['list:plan', 'r', 'rw'], ['list:menu', 'r', 'r'],
    [`box:${BOX}`, 'r', 'rw'],
    /* Never through a conversation: a key's value, an access used in its owner's name, a machine, a room. */
    ['secret:FAMILY_KEY', '', ''], ['access:family-mail', '', ''], ['machine:common', '', ''], [`room:${ROOM}`, '', ''],
    /* Not given to « family »: nothing. */
    ['folder:bank', '', ''], ['list:payroll', '', ''],
];

test('every type attached to a conversation: a reader reads, a writer writes as far as given; x, rooms and what is not given, never', (t) => {
    const { own } = home(t);
    for (const [asset, reader, writer] of WALK) {
        assert.ok(own.thing(asset), `${asset} is there`);
        assert.equal(own.rightsOf(READER, asset), reader, `reader ${asset}`);
        assert.equal(own.rightsOf(WRITER, asset), writer, `writer ${asset}`);
        assert.equal(own.rightsOf(STRANGER, asset), '', `stranger ${asset}`);
        assert.ok([...own.type(asset.split(':')[0]).letters].every((l) => own.may(ADMIN, asset, l)), `admin ${asset}`);
    }
});

test('what is held only through a conversation is used there, never handed on; its own is', async (t) => {
    const { own } = home(t);
    assert.equal(own.decide(WRITER, 'folder:photos', 'w'), true);
    assert.equal(own.decide(WRITER, 'folder:photos', 'give', { right: 'r' }), false, 'not handed on to another conversation');
    assert.equal(own.decide(WRITER, 'folder:photos', 'own'), false);
    assert.equal(own.decide(WRITER, 'folder:photos', 'edit', { subject: `person:${STRANGER}`, level: 'read' }), false, 'who has it: not its to change');
    await own.setOwner('folder:photos', WRITER, { actor: ADMIN });
    assert.equal(own.decide(WRITER, 'folder:photos', 'give', { right: 'w' }), true, 'its own, handed on');
    assert.equal(own.decide(ADMIN, 'folder:bank', 'give', { right: 'w' }), true);
});
