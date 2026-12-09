/* #431 STEP 2b, 10-12: a Tether access ("Can use it"), a voice box ("Can make it speak") and a shared machine ("Can
   put a conversation on it") get an owner, an access group and entries in the common layer; the ceiling at the door
   only (giving one to a member's own conversation past what its owner may is refused, with a reason, on every way
   in); nothing already there is ever cut; owner none = the administrators. Tether keeps its own levels. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes, STEP2B } from '../server/assettypes.mjs';
import { Tethers } from '../server/tethers.mjs';
import { Boxes } from '../server/boxes.mjs';
import { JsonFile } from '../server/store.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const STRANGER = 'stranger@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, STRANGER];
const BOX = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function home(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-own2b-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT, STRANGER], groups: { family: [KID, AUNT] } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = new Map([['mine', { name: 'mine', owner: KID, createdAt: '2026-11-01T10:00:00.000Z' }], ['work', { name: 'work', sharedMachine: 'pool', createdAt: '2026-11-01T10:00:00.000Z' }]]);
    const tethers = new Tethers({ dataDir: dir, resources: { workFolder: () => dir }, conversations: () => [...conv.keys()], secrets: { reveal: async () => null }, connectors: {} });
    tethers.store().putTarget({ id: 'slack', title: 'Slack', kind: 'mcp', connector: 'mcp', config: { url: 'https://mcp.example.com' } });
    tethers.store().grant('slack', 'conversation:work', 'free');
    const boxes = new Boxes({ file: new JsonFile(null, [{ id: BOX, name: 'Kitchen', conversation: 'work', keyHash: '00', createdAt: '2026-11-01T10:00:00.000Z' }]), exists: (c) => conv.has(c) });
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const types = declareCoreTypes(own, { conversations: { list: () => [...conv.values()].map((c) => ({ ...c })), setOwner: () => {}, setAccessGroup: () => {} }, resources: { list: () => [], get: () => undefined }, secrets: { list: () => [], record: () => undefined }, people, grants, tethers: () => tethers, boxes: () => boxes });
    own.importOnce();
    tethers.mayGive = (c, target) => types.attachRefusal(c, 'access', target, 'use');
    boxes.mayHold = (id, c) => types.attachRefusal(c, 'box', id, 'speak');
    return { dir, people, grants, own, types, conv, tethers, boxes };
}
const ASSETS = { access: 'access:slack', box: `box:${BOX}`, machine: 'machine:pool' };

test('step 2b: the three types declared, one level each; may() for admin, owner, group, person, stranger; none owned at first', async (t) => {
    assert.deepEqual([...STEP2B], ['access', 'box', 'machine', 'room', 'list'], 'with a room and a list since step 4');
    for (const [type, asset] of Object.entries(ASSETS)) {
        const h = home(t);
        const spec = h.own.type(type);
        assert.equal(spec.levels.filter((l) => l.letters).length, 1, `${type}: one level`);
        assert.equal(h.own.ownerOf(asset), null, `${type}: the administrators'`);
        assert.equal(h.own.rightsOf(ADMIN, asset), spec.letters);
        assert.equal(h.own.rightsOf(KID, asset), '');
        await h.own.setGroup(asset, 'family', spec.levels[1].id, { actor: ADMIN });
        assert.equal(h.own.rightsOf(KID, asset), spec.letters, `${type}: its group`);
        await h.own.setOwner(asset, STRANGER, { actor: ADMIN });
        assert.equal(h.own.rightsOf(STRANGER, asset), spec.letters);
        assert.deepEqual(h.own.answer(asset).through.map((x) => x.conversation), ['work'], `${type}: who reaches it, shown`);
    }
});

test('step 2b: an access given to a member\'s own conversation past what its owner may use is refused, with a reason; Tether\'s own levels unchanged', async (t) => {
    const h = home(t);
    const r = await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: 'watch' }, '');
    assert.equal(r.ok, false); assert.match(r.text, /give it to them first/);
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'], undefined);
    await h.own.setEntry('access:slack', `person:${KID}`, 'use', { actor: ADMIN });
    assert.equal((await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: 'watch' }, '')).ok, true);
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'].level, 'watch', 'its own level, as Tether keeps it');
    /* Taken from the kid: nothing cut; taking it off the conversation is always allowed. */
    await h.own.setEntry('access:slack', `person:${KID}`, 'none', { actor: ADMIN });
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'].level, 'watch');
    assert.equal((await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: null }, '')).ok, true);
    /* A copy, an import: the same door. */
    h.tethers.store().grant('slack', 'conversation:work', 'free');
    h.tethers.copyGrants('work', 'mine');
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'], undefined);
    assert.deepEqual(h.tethers.regrant('mine', [{ id: 'slack', level: 'free' }]), ['slack']);
});

test('step 2b: a voice box moved to a member\'s own conversation, a member\'s conversation into a shared machine: refused unless given', async (t) => {
    const h = home(t);
    assert.throws(() => h.boxes.move(BOX, 'mine'), /give it to them first/);
    await h.own.setEntry(`box:${BOX}`, `person:${KID}`, 'speak', { actor: ADMIN });
    h.boxes.move(BOX, 'mine');
    assert.equal(h.boxes.all()[0].conversation, 'mine');
    assert.match(h.types.joinRefusal(KID, 'pool'), /give it to them first/);
    assert.equal(h.types.joinRefusal(ADMIN, 'pool'), '', 'an administrator');
    assert.equal(h.types.joinRefusal(KID, 'new-one'), '', 'a new shared machine: nobody can have been given it');
    await h.own.setEntry('machine:pool', 'group:family', 'use', { actor: ADMIN });
    assert.equal(h.types.joinRefusal(KID, 'pool'), '');
});

test('step 2b: gone, its gifts and owner go -- a shared machine its last conversation left, an access re-made under its id', async (t) => {
    const h = home(t);
    await h.own.setOwner('machine:pool', KID, { actor: ADMIN });
    await h.own.setEntry('machine:pool', `person:${AUNT}`, 'use', { actor: ADMIN });
    /* Its last conversation out and its machine removed (conversations.mjs tells, main.mjs forgets that one machine). */
    h.own.removed('machine:pool');
    assert.equal(h.own.ownerOf('machine:pool'), null);
    assert.equal(h.grants.rightsOf(`person:${AUNT}`, 'machine:pool'), '');
    await h.own.setOwner('access:slack', KID, { actor: ADMIN });
    h.tethers.store().removeTarget('slack');
    await new Promise((r) => { setTimeout(r, 5); });
    h.tethers.store().putTarget({ id: 'slack', title: 'Slack', kind: 'mcp', connector: 'mcp', config: { url: 'https://other.example.com' } });
    assert.equal(h.own.ownerOf('access:slack'), null, 'a new access of that id is nobody\'s (its creation stamp)');
    assert.throws(() => h.grants.give('pairing:11111111-2222-4333-8444-555555555555', 'access:slack', 'x'), /member or a group only/);
    assert.throws(() => h.grants.give('conversation:mine', `box:${BOX}`, 'r'), /API key only/);
});

/* AUDIT 1 OF STEP 2b (10-12). */
test('step 2b audit: an access a member\'s conversation holds already may be lowered or kept at its level; only a first gift or a raise is checked', async (t) => {
    const h = home(t);
    h.tethers.store().grant('slack', 'conversation:mine', 'free');   /* there before: nothing cut */
    assert.equal((await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: 'watch' }, '')).ok, true, 'lowered');
    assert.equal((await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: 'watch' }, '')).ok, true, 'the same level again');
    const up = await h.tethers.act('level', { target: 'slack', agent: 'conversation:mine', level: 'free' }, '');
    assert.equal(up.ok, false, 'raised past its owner: refused'); assert.match(up.text, /give it to them first/);
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'].level, 'watch');
});

test('step 2b audit: a target or an agent that Tether\'s own cleaning would change is refused; an access goes to a conversation only', async (t) => {
    const h = home(t);
    for (const [target, agent] of [['slack', ' conversation:mine'], ['slack', 'conversation:mine\n'], [' slack', 'conversation:mine'], ['slack', 'conversation:mine​']]) {
        const r = await h.tethers.act('level', { target, agent, level: 'watch' }, '');
        assert.equal(r.ok, false, JSON.stringify([target, agent]));
    }
    assert.equal((await h.tethers.act('level', { target: 'slack', agent: 'person:kid@example.com', level: 'watch' }, '')).ok, false);
    assert.equal(h.tethers.store().target('slack').grants['conversation:mine'], undefined);
});

test('step 2b audit: a shared machine\'s lines go only when its machine is really removed, never on a passing change of its conversations', async () => {
    const { readFileSync } = await import('node:fs');
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.equal(/before\?\.sharedMachine && before\.sharedMachine !== after\?\.sharedMachine\) ownership\.sweep/.test(main), false, 'not at every change of a record');
    assert.match(main, /all\.machineGone = \(name\) => ownership\.removed\(`machine:\$\{name\}`\)/);
    assert.equal(/ownership\.sweep\(/.test(main), false, 'never a sweep of every machine');
    const conv = readFileSync(new URL('../server/conversations.mjs', import.meta.url), 'utf8');
    assert.match(conv, /await this\.#vms\.removeVm\(vmName\(shared\)\)\.catch\(\(\) => \{\}\); this\.#machineGone\(shared\);/);
    assert.match(conv, /if \(last && state !== undefined\) await this\.#vms\.removeVm\(`clv-\$\{shared\}`\);\n\s*if \(last\) this\.#machineGone\(shared\);/);
});

/* AUDIT 2 OF STEP 2b (10-12). */
test('step 2b audit 2: a shared machine one conversation is moving out of is still there; a box in a room with a member\'s AI, only if its owner may make it speak', async (t) => {
    const h = home(t);
    h.conv.get('work').sharedMachine = undefined; h.conv.get('work').movingOutOf = { sharedMachine: 'pool', machineMb: 4096, memoryMb: 768 };
    assert.ok(h.own.thing('machine:pool'), 'still there while it moves out');
    /* A room: the kid's AI and the box. */
    const { Rooms } = await import('../server/rooms.mjs');
    const rooms = new Rooms({ file: new JsonFile(null, []), dir: h.dir, say: async () => {}, conversations: () => [...h.conv.values()], boxes: () => h.boxes.all() });
    rooms.mayShare = (c, b) => h.types.attachRefusal(c, 'box', b, 'speak');
    assert.throws(() => rooms.create({ name: 'Kitchen', conversations: ['mine'], boxes: [BOX] }), /give it to them first/);
    const room = rooms.create({ name: 'Hall', conversations: ['work'], boxes: [BOX] });
    assert.throws(() => rooms.change(room.id, { add: { conversations: ['mine'] } }), /give it to them first/);
    await h.own.setEntry(`box:${BOX}`, `person:${KID}`, 'speak', { actor: ADMIN });
    rooms.change(room.id, { add: { conversations: ['mine'] } });
    assert.ok(rooms.get(room.id).members.some((m) => m.ref === 'mine'));
});

test('step 2b audit 2: a conversation archived or deleted lets its voice boxes wait; a name still holding one is never reused (main.mjs)', async (t) => {
    const h = home(t);
    h.boxes.detachConversation('work');
    assert.equal(h.boxes.all()[0].conversation, null, 'waits to be moved');
    assert.deepEqual(h.boxes.speakersOf('work'), []);
    const { readFileSync } = await import('node:fs');
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /boxes\?\.speakersOf\?\.\(id\)\?\.length\); \} catch \{ return true; \} \},/);
    assert.match(main, /ownership\.gone\(`conversation:\$\{before\.name\}`, before\.createdAt\); try \{ boxes\?\.detachConversation\?\.\(before\.name\)/);
});

/* AUDIT 3 OF STEP 2b (10-12). */
test('step 2b audit 3/4: a machine its only conversation is moving out of is checked as there; a voice box or a device by hand: taken back always, given within the ceiling', async (t) => {
    const h = home(t);
    h.conv.get('work').sharedMachine = undefined; h.conv.get('work').movingOutOf = { sharedMachine: 'pool', machineMb: 4096, memoryMb: 768 };
    assert.match(h.types.joinRefusal(KID, 'pool'), /give it to them first/, 'its check applied while it moves out');
    /* A voice box's target, by hand: an administrator takes it back or changes it as before; given to a member's own
       conversation, only as far as the box may speak for it. */
    h.tethers.store().putTarget({ id: 'box-kitchen', title: 'Voice box Kitchen', kind: 'voicebox', connector: 'voicebox', config: { box: BOX } });
    h.tethers.store().putTarget({ id: 'usb', title: 'USB device', kind: 'device', connector: 'device', config: {} });
    h.tethers.store().grant('usb', 'conversation:mine', 'free');
    h.tethers.mayGive = (c, target) => { const tt = h.tethers.store().target(target); return tt?.kind === 'voicebox' ? h.types.attachRefusal(c, 'box', tt.config.box, 'speak') : h.types.attachRefusal(c, 'access', target, 'use'); };
    assert.equal((await h.tethers.act('level', { target: 'usb', agent: 'conversation:mine', level: null }, '')).ok, true, 'the USB device taken back');
    assert.equal((await h.tethers.act('level', { target: 'usb', agent: 'conversation:mine', level: 'watch' }, '')).ok, true, 'and given again: no level of this registry');
    const r = await h.tethers.act('level', { target: 'box-kitchen', agent: 'conversation:mine', level: 'free' }, '');
    assert.equal(r.ok, false); assert.match(r.text, /give it to them first/);
    assert.equal((await h.tethers.act('level', { target: 'box-kitchen', agent: 'conversation:work', level: 'watch' }, '')).ok, true, 'an administrators\' conversation: as before');
    assert.equal((await h.tethers.act('level', { target: 'box-kitchen', agent: 'conversation:work', level: null }, '')).ok, true, 'taken back: always');
});

test('step 2b audit 3: a pairing code goes to the conversation it was made for, never to another that took its name', (t) => {
    const h = home(t);
    let stamp = '2026-11-01T10:00:00.000Z';
    h.boxes.stampOf = () => stamp;
    const { code } = h.boxes.code('mine', 'Hall');
    stamp = '2026-12-10T00:00:00.000Z';   /* "mine" deleted, another made by that name */
    assert.throws(() => h.boxes.pair({ code }), /no longer there/);
    stamp = '2026-11-01T10:00:00.000Z';
    const again = h.boxes.code('mine', 'Hall');
    assert.ok(h.boxes.pair({ code: again.code }).id);
});

test('step 2b audit 3: at a start, gifts of an access or a shared machine no longer there go; others stay', async (t) => {
    const h = home(t);
    h.grants.give(`person:${KID}`, 'access:gone-one', 'x');
    h.grants.give(`person:${KID}`, 'machine:old-pool', 'x');
    h.grants.give(`person:${KID}`, 'access:slack', 'x');
    h.own.forgetGone(['access', 'machine']);
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'access:gone-one'), '');
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'machine:old-pool'), '');
    assert.equal(h.grants.rightsOf(`person:${KID}`, 'access:slack'), 'x', 'one still there: kept');
});

test('step 2b audit 4: at a start, an unread Tether store (only what the server makes itself) never clears gifts; a box not placed shows no "null"', async () => {
    const { readFileSync } = await import('node:fs');
    const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');
    assert.match(main, /targets = \(tethers\?\.store\(\)\?\.targets\(\) \?\? \[\]\)\.filter\(\(t\) => !offeredWith\(t\)\)\.length/);
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    assert.match(app, /\(b\.conversation \?\? uiSaid\('set-box-unplaced', 'not placed'\)\)/);
});
