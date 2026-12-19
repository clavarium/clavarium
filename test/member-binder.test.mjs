/* A MEMBER'S LISTS (13-12): what Binder's route (POST /api/binder) answers a member on each card op its page uses --
   add, get, edit, move, note, archive, delete -- on a list it may write in, as an administrator's answer; refused
   on one it only reads (the keeper's way: 200, ok false); a card given to a conversation only where it may write
   in it; nothing of another list, nor of a conversation it may not read, in what it is told. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-binder-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, { body, method } = {}) => fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual',
        headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const binder = async (who, op, args) => { const r = await as(who, '/api/binder', { body: { op, args } }); assert.equal(r.status, 200, `${op}: the keeper's way`); return r.json(); };
    const make = async (title) => { const m = await binder(OWNER, 'create-list', { template: 'simple', title }); return m.data?.id ?? m.id; };
    const share = (list, who, level) => as(OWNER, `/api/assets/list/${list}/access`, { method: 'PUT', body: { subject: `person:${who}`, level } });
    const give = (who, conversation, chat) => as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { body: { conversation, chat } });
    return { as, binder, make, share, give };
}
const idOf = (r) => String(r.data?.id ?? r.data?.record?.id);

test('a list it may write in: each card op answered as an administrator\'s, and kept as the administrator reads it', async (t) => {
    const b = await bench(t);
    const shopping = await b.make('Shopping'); const admins = await b.make('Admins');
    assert.equal((await b.share(shopping, KID, 'write')).status, 200);
    const pair = async (op, kidArgs, adminArgs) => {
        const kid = await b.binder(KID, op, kidArgs); const admin = await b.binder(OWNER, op, adminArgs);
        assert.notEqual(kid.ok, false, `${op}: ${kid.text}`);
        assert.equal(kid.ok, admin.ok, `${op}: as the administrator`);
        return { kid, admin };
    };
    const { kid: added, admin: theirs } = await pair('add', { list: shopping, title: 'milk' }, { list: admins, title: 'bread' });
    const mine = idOf(added); const other = idOf(theirs);
    assert.equal(added.data.title, 'milk');
    const got = await pair('get', { id: mine }, { id: other });
    assert.equal(got.kid.data.record.title, 'milk');
    await pair('edit', { id: mine, title: 'oat milk' }, { id: other, title: 'rye bread' });
    await pair('note', { id: mine, text: 'two of them' }, { id: other, text: 'sliced' });
    const moved = await pair('move', { id: mine, state: 'done' }, { id: other, state: 'done' });
    assert.equal(moved.kid.data.state, 'done');
    /* As the administrator reads its list now. */
    const record = (await b.binder(OWNER, 'get', { id: mine })).data.record;
    assert.equal(record.title, 'oat milk'); assert.equal(record.state, 'done');
    assert.ok(JSON.stringify(record.notes).includes('two of them'));
    await pair('archive', { id: mine }, { id: other });
    await pair('archive', { id: mine, restore: true }, { id: other, restore: true });
    await pair('delete', { id: mine }, { id: other });
    assert.equal((await b.binder(OWNER, 'get', { id: mine })).ok, false, 'gone');
});

test('a list it only reads: shown, each card op refused and nothing changed; another\'s list neither shown nor changed', async (t) => {
    const b = await bench(t);
    const shopping = await b.make('Shopping'); const payroll = await b.make('Payroll');
    await b.share(shopping, KID, 'read');
    const card = idOf(await b.binder(OWNER, 'add', { list: shopping, title: 'milk' }));
    const secret = idOf(await b.binder(OWNER, 'add', { list: payroll, title: 'Salaries' }));
    const shown = await b.binder(KID, 'show', { list: shopping });
    assert.notEqual(shown.ok, false, shown.text);
    assert.ok(JSON.stringify(shown).includes('milk'));
    assert.equal(shown.data.list.access, 'read', 'its own level said');
    assert.notEqual((await b.binder(KID, 'get', { id: card })).ok, false);
    for (const [op, args] of [['add', { list: shopping, title: 'x' }], ['edit', { id: card, title: 'x' }], ['move', { id: card, state: 'done' }], ['note', { id: card, text: 'x' }], ['archive', { id: card }], ['delete', { id: card }]]) {
        const r = await b.binder(KID, op, args);
        assert.equal(r.ok, false, `${op}: read only`);
        assert.match(r.text, /Not shared with you/, op);
    }
    const kept = (await b.binder(OWNER, 'get', { id: card })).data.record;
    assert.equal(kept.title, 'milk'); assert.equal(kept.state, 'open'); assert.equal((kept.notes ?? []).length, 0);
    for (const [op, args] of [['get', { id: secret }], ['show', { list: payroll }], ['edit', { id: secret, title: 'x' }], ['note', { id: secret, text: 'x' }]]) {
        const r = await b.binder(KID, op, args);
        assert.equal(r.ok, false, `${op}: not its list`);
        assert.doesNotMatch(JSON.stringify(r), /Salaries|Payroll/, op);
    }
    /* Another member: nothing of it. */
    assert.equal((await b.binder(AUNT, 'show', { list: shopping })).ok, false);
    /* A list's own settings stay an administrator's, even for one who may write in it. */
    await b.share(shopping, KID, 'write');
    for (const [op, args] of [['create-list', { template: 'simple', title: 'Mine' }], ['grant', { list: shopping, to: 'conversation:family', access: 'read' }], ['delete-list', { list: shopping }]]) assert.equal((await b.binder(KID, op, args)).ok, false, op);
});

test('a card given: to itself, or to a conversation it may write in; never to another person nor a conversation it only reads', async (t) => {
    const b = await bench(t);
    const shopping = await b.make('Shopping');
    await b.share(shopping, KID, 'write');
    await b.give(KID, 'family', 'read');
    const add = (owners) => b.binder(KID, 'add', { list: shopping, title: 'task', owners });
    assert.notEqual((await add(['me'])).ok, false, 'itself');
    assert.notEqual((await add([`person:${KID}`])).ok, false, 'itself by name');
    assert.equal((await add([`person:${AUNT}`])).ok, false, 'another person');
    assert.equal((await add(['conversation:family'])).ok, false, 'a conversation it only reads');
    assert.equal((await add(['conversation:work'])).ok, false, 'one not given');
    await b.give(KID, 'family', 'write');
    const given = await add(['conversation:family']);
    assert.notEqual(given.ok, false, given.text);
    assert.deepEqual((await b.binder(OWNER, 'get', { id: idOf(given) })).data.record.owners, ['conversation:family']);
});

test('a card the administrator gave to a conversation it may not read: shown without its name, and not changed by it', async (t) => {
    const b = await bench(t);
    const shopping = await b.make('Shopping');
    await b.share(shopping, KID, 'write');
    const card = idOf(await b.binder(OWNER, 'add', { list: shopping, title: 'for work', owners: ['conversation:work'] }));
    const shown = await b.binder(KID, 'show', { list: shopping });
    assert.ok(JSON.stringify(shown).includes('for work'));
    assert.ok(!JSON.stringify(shown).includes('conversation:work'), 'never named');
    assert.ok(!JSON.stringify(await b.binder(KID, 'get', { id: card })).includes('conversation:work'));
    /* Changing it writes into that conversation: w on it, as the gate says. */
    assert.equal((await b.binder(KID, 'edit', { id: card, title: 'x' })).ok, false);
    assert.equal((await b.binder(OWNER, 'get', { id: card })).data.record.title, 'for work');
});

/* LISTS GIVEN TO A CONVERSATION (16-12, the owner's rule): its members see them with the SAME rights as on the
   conversation -- read gives read, write gives write (never more than the list was given there); decided in the one
   check (ownership.may), not in a route. Approving stays the list's owner's. */
test('a list given to a conversation: read on it gives read, write gives write; nothing without it; another list unseen', async (t) => {
    const b = await bench(t);
    const plan = await b.make('Plan'); const other = await b.make('Other');
    assert.equal((await b.binder(OWNER, 'grant', { list: plan, to: 'conversation:family', access: 'write' })).ok, true);
    await b.binder(OWNER, 'grant', { list: other, to: 'conversation:work', access: 'write' });
    const card = idOf(await b.binder(OWNER, 'add', { list: plan, title: 'trip' }));
    const lists = async (who) => (await b.binder(who, 'lists', {})).data.map((l) => l.id);
    /* No right on the conversation: nothing. */
    assert.deepEqual(await lists(KID), []);
    assert.equal((await b.binder(KID, 'show', { list: plan })).ok, false);
    /* Read on the conversation: the list read, its cards not changed. */
    await b.give(KID, 'family', 'read');
    assert.deepEqual(await lists(KID), [plan], 'the other list stays unseen');
    const shown = await b.binder(KID, 'show', { list: plan });
    assert.notEqual(shown.ok, false, shown.text);
    assert.equal(shown.data.list.access, 'read');
    assert.equal(shown.data.list.grants, undefined, 'who else holds it: never said');
    assert.deepEqual(shown.data.list.given, ['family'], 'its conversation named: the tab is drawn from it');
    assert.deepEqual((await b.binder(KID, 'lists', {})).data[0].given, ['family']);
    assert.equal((await b.binder(KID, 'edit', { id: card, title: 'x' })).ok, false);
    /* Its conversation row says it has a list (the Lists button at the top right). */
    const rows = await (await b.as(KID, '/api/conversations')).json();
    assert.deepEqual(rows.find((c) => c.name === 'family').lists, { lists: 1, waiting: 0 });
    /* Write on the conversation: its cards edited. */
    await b.give(KID, 'family', 'write');
    assert.equal((await b.binder(KID, 'show', { list: plan })).data.list.access, 'write');
    const edited = await b.binder(KID, 'edit', { id: card, title: 'trip to Lyon' });
    assert.notEqual(edited.ok, false, edited.text);
    assert.equal((await b.binder(OWNER, 'get', { id: card })).data.record.title, 'trip to Lyon');
    assert.notEqual((await b.binder(KID, 'add', { list: plan, title: 'tickets' })).ok, false);
    /* Another member, not given the conversation: nothing. */
    assert.deepEqual(await lists(AUNT), []);
    /* Taken back: gone again. */
    await b.give(KID, 'family', 'none');
    assert.deepEqual(await lists(KID), []);
});

test('a list given to a conversation for reading only: a member who writes in the conversation still only reads it', async (t) => {
    const b = await bench(t);
    const plan = await b.make('Plan');
    await b.binder(OWNER, 'grant', { list: plan, to: 'conversation:family', access: 'read' });
    const card = idOf(await b.binder(OWNER, 'add', { list: plan, title: 'trip' }));
    await b.give(KID, 'family', 'write');
    assert.equal((await b.binder(KID, 'show', { list: plan })).data.list.access, 'read');
    assert.equal((await b.binder(KID, 'edit', { id: card, title: 'x' })).ok, false);
});

test('approving: a member who writes in the list approves (through a conversation too); one who reads does not; an AI never', async (t) => {
    const b = await bench(t);
    const batches = (await b.binder(OWNER, 'create-list', { template: 'batches', title: 'Batches' })).data.id;
    await b.binder(OWNER, 'grant', { list: batches, to: 'conversation:family', access: 'write' });
    const states = (await b.binder(OWNER, 'show', { list: batches })).data.list.states;
    const g = states.findIndex((s) => s.gate);
    assert.ok(g > 0, 'the template has a gate');
    const card = idOf(await b.binder(OWNER, 'add', { list: batches, title: 'lot 3' }));
    const other = idOf(await b.binder(OWNER, 'add', { list: batches, title: 'lot 4' }));
    /* Read on the conversation: shown, not approved, and its page is told so. */
    await b.give(KID, 'family', 'read');
    assert.equal((await b.binder(KID, 'show', { list: batches })).data.list.canApprove, false);
    const refused = await b.binder(KID, 'approve', { id: card });
    assert.equal(refused.ok, false); assert.match(refused.text, /Not shared with you/);
    assert.equal((await b.binder(OWNER, 'get', { id: card })).data.record.approved, undefined);
    /* Write on it: approves, by its tick or by moving the card past the gate. */
    await b.give(KID, 'family', 'write');
    const shown = await b.binder(KID, 'show', { list: batches });
    assert.equal(shown.data.list.canApprove, true);
    assert.equal(shown.data.list.grants, undefined, 'still never who else holds it');
    assert.notEqual((await b.binder(KID, 'approve', { id: card })).ok, false);
    assert.equal((await b.binder(OWNER, 'get', { id: card })).data.record.approved, true);
    assert.notEqual((await b.binder(KID, 'move', { id: other, state: states[g].id })).ok, false);
    assert.equal((await b.binder(OWNER, 'get', { id: other })).data.record.approved, true);
    /* Given the list directly, with write: the same. */
    const direct = await b.make('Direct');
    await b.share(direct, AUNT, 'write');
    assert.equal((await b.binder(AUNT, 'show', { list: direct })).data.list.canApprove, true);
});

test('"this is me" on a People list: a member who reads it says which card is them, theirs alone; one who may not read it cannot', async (t) => {
    const b = await bench(t);
    const fam = (await b.binder(OWNER, 'create-list', { template: 'people', title: 'Family' })).data.id;
    const ash = idOf(await b.binder(OWNER, 'add', { list: fam, title: 'Ash' }));
    const bea = idOf(await b.binder(OWNER, 'add', { list: fam, title: 'Bea' }));
    await b.share(fam, KID, 'read');
    assert.notEqual((await b.binder(KID, 'me', { list: fam, card: ash })).ok, false, 'reading is enough');
    assert.equal((await b.binder(KID, 'show', { list: fam })).data.list.me, ash);
    assert.equal((await b.binder(OWNER, 'show', { list: fam })).data.list.me, undefined, 'never who another reader is');
    assert.notEqual((await b.binder(OWNER, 'me', { list: fam, card: bea })).ok, false);
    assert.equal((await b.binder(OWNER, 'show', { list: fam })).data.list.me, bea);
    assert.equal((await b.binder(KID, 'show', { list: fam })).data.list.me, ash, 'each their own');
    assert.equal((await b.binder(AUNT, 'me', { list: fam, card: ash })).ok, false, 'not shared with her');
    assert.notEqual((await b.binder(KID, 'me', { list: fam })).ok, false, 'taken back');
    assert.equal((await b.binder(KID, 'show', { list: fam })).data.list.me, undefined);
});
