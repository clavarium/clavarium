/* #506: THE ACCESS PAGE'S MODEL (web/accessboard.js, clavariumAccessModel): conversations and assets grouped by owner,
   the owner filter and the search; what one touched thing lights, with its reason, and the only lines drawn; the
   chain a phone shows. Read on the shape GET /api/access/overview answers (server/accessmap.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = {};
vm.runInNewContext(readFileSync(new URL('../web/accessboard.js', import.meta.url), 'utf8'), box);
const M = box.clavariumAccessModel;
const LEA = 'lea@example.com'; const TOM = 'tom@example.com'; const PAUL = 'paul@example.com';
const LV = { conversation: [{ id: 'read', letters: 'r' }, { id: 'chat', letters: 'rw' }, { id: 'chat-terminal', letters: 'rwx' }], folder: [{ id: 'read', letters: 'r' }, { id: 'write', letters: 'rw' }], box: [{ id: 'speak', letters: 'rw' }] };
const DATA = {
    people: [{ id: `person:${PAUL}`, kind: 'person', name: 'paul', email: PAUL, role: 'admin' }, { id: `person:${LEA}`, kind: 'person', name: 'lea', email: LEA, role: 'member' },
        { id: `person:${TOM}`, kind: 'person', name: 'tom', email: TOM, role: 'member' }, { id: 'group:famille', kind: 'group', name: 'famille', members: [LEA, TOM] },
        { id: 'pairing:d1', kind: 'device', name: 'Tablette' }],
    things: [{ id: 'conversation:cuisine', type: 'conversation', title: 'Cuisine', owner: null }, { id: 'conversation:maison', type: 'conversation', title: 'Maison', owner: null },
        { id: 'conversation:devoirs-lea', type: 'conversation', title: 'Devoirs de Léa', owner: LEA }, { id: 'conversation:jeux-tom', type: 'conversation', title: 'Jeux de Tom', owner: TOM },
        { id: 'folder:recettes', type: 'folder', title: 'recettes', owner: null }, { id: 'folder:photos', type: 'folder', title: 'photos', owner: null, group: 'famille' },
        { id: 'folder:devoirs', type: 'folder', title: 'devoirs', owner: LEA }, { id: 'box:b1', type: 'box', title: 'Salon', owner: null }],
    links: [
        { from: `person:${LEA}`, to: 'conversation:devoirs-lea', kind: 'owner', level: 'chat-terminal' }, { from: `person:${TOM}`, to: 'conversation:jeux-tom', kind: 'owner', level: 'chat-terminal' },
        { from: `person:${LEA}`, to: 'folder:devoirs', kind: 'owner', level: null },
        { from: `person:${LEA}`, to: 'conversation:cuisine', kind: 'named', level: 'chat' }, { from: `person:${TOM}`, to: 'conversation:maison', kind: 'named', level: 'read' },
        { from: 'group:famille', to: 'folder:photos', kind: 'group', level: 'read' }, { from: 'pairing:d1', to: 'conversation:maison', kind: 'device', level: 'read' },
        { from: 'conversation:cuisine', to: 'folder:recettes', kind: 'attached', level: 'write' }, { from: 'conversation:cuisine', to: 'folder:photos', kind: 'attached', level: 'read' },
        { from: 'conversation:maison', to: 'folder:photos', kind: 'attached', level: 'read' }, { from: 'conversation:maison', to: 'box:b1', kind: 'attached', level: 'speak' },
        { from: 'conversation:devoirs-lea', to: 'folder:devoirs', kind: 'attached', level: 'write' }],
    reach: { [`person:${LEA}`]: [
        { asset: 'conversation:devoirs-lea', why: [{ kind: 'owner', level: 'chat-terminal' }], through: [] },
        { asset: 'conversation:cuisine', why: [{ kind: 'person', level: 'chat' }], through: [] },
        { asset: 'folder:devoirs', why: [{ kind: 'owner' }], through: [{ conversation: 'devoirs-lea', by: 'terminal', level: 'write' }] },
        { asset: 'folder:photos', why: [{ kind: 'group', name: 'famille', level: 'read' }], through: [{ conversation: 'cuisine', by: 'assistant', level: 'read' }] },
        { asset: 'folder:recettes', why: [], through: [{ conversation: 'cuisine', by: 'assistant', level: 'write' }] }] },
    levels: LV,
};
const plain = (x) => JSON.parse(JSON.stringify(x));

test('conversations and assets grouped by owner, the administrators first; the owner filter and the search keep their rows', () => {
    const c = M.columns(DATA);
    assert.deepEqual(plain(c.convs.map((g) => [g.owner, g.items.map((t) => t.title)])), [['', ['Cuisine', 'Maison']], [LEA, ['Devoirs de Léa']], [TOM, ['Jeux de Tom']]]);
    assert.deepEqual(plain(c.assets.map((g) => g.owner)), ['', LEA]);
    assert.equal(c.people.length, 5, 'people, groups and paired devices in one column');
    const lea = M.columns(DATA, { owner: LEA });
    assert.deepEqual(plain(lea.convs.map((g) => g.items.map((t) => t.title))), [['Devoirs de Léa']]);
    assert.deepEqual(plain(M.columns(DATA, { query: 'sal' }).assets.flatMap((g) => g.items.map((t) => t.title))), ['Salon']);
    assert.notEqual(M.colourOf(DATA, LEA), M.colourOf(DATA, TOM), 'each owner its colour');
    assert.equal(M.colourOf(DATA, ''), '', 'the administrators: none of a person');
});

test('a conversation touched: who has it and why, what it uses at which level, its administrators -- and only its lines', () => {
    const { lit, lines } = M.related(DATA, 'conversation:cuisine');
    assert.equal(lit.get(`person:${LEA}`).kind, 'named');
    assert.equal(lit.get('folder:recettes').kind, 'attached');
    assert.equal(lit.get('folder:recettes').level, 'write');
    assert.equal(lit.get(`person:${PAUL}`).kind, 'admin');
    assert.equal(lit.has('conversation:maison'), false, 'nothing else lit');
    assert.deepEqual(plain(lines.map((l) => `${l.from}>${l.to}`)).sort(), [`person:${LEA}>conversation:cuisine`, 'conversation:cuisine>folder:photos', 'conversation:cuisine>folder:recettes'].sort());
});

test('an asset touched: its conversations, its group, and who reaches it through a conversation by its chat or terminal (a read-only chat hands nothing on)', () => {
    const { lit } = M.related(DATA, 'folder:photos');
    assert.equal(lit.get('group:famille').kind, 'group');
    assert.equal(lit.get('conversation:cuisine').kind, 'attached');
    assert.deepEqual(plain(lit.get(`person:${LEA}`)), { kind: 'through', via: 'conversation:cuisine' });
    assert.equal(lit.has(`person:${TOM}`), false, 'Tom reads Maison\'s chat only: nothing of its assets');
    assert.equal(lit.has('pairing:d1'), false, 'a device reading Maison: neither');
});

test('a person touched: what it reaches and why (owner, named, its group, through a conversation), its groups; an administrator: everything', () => {
    const { lit, lines } = M.related(DATA, `person:${LEA}`);
    assert.equal(lit.get('conversation:devoirs-lea').kind, 'owner');
    assert.equal(lit.get('conversation:cuisine').kind, 'named');
    assert.equal(lit.get('folder:photos').kind, 'group');
    assert.deepEqual(plain(lit.get('folder:recettes')), { kind: 'through', via: 'conversation:cuisine', by: 'assistant' });
    assert.equal(lit.get('group:famille').kind, 'ingroup');
    assert.equal(lit.has('conversation:jeux-tom'), false);
    assert.ok(lines.some((l) => l.from === 'conversation:cuisine' && l.to === 'folder:recettes'), 'the way through drawn');
    const admin = M.related(DATA, `person:${PAUL}`);
    assert.equal(admin.lit.size, DATA.things.length);
    assert.equal(admin.lines.length, 0, 'no tangle of every line');
});

test('a group and a device touched: their people, their lines; the chain a phone shows, people first', () => {
    const g = M.related(DATA, 'group:famille');
    assert.equal(g.lit.get(`person:${TOM}`).kind, 'member');
    assert.equal(g.lit.get('folder:photos').kind, 'group');
    const d = M.related(DATA, 'pairing:d1');
    assert.equal(d.lit.get('conversation:maison').kind, 'device');
    assert.deepEqual(plain(M.chain(DATA, 'conversation:cuisine')), [[`person:${LEA}`, `person:${PAUL}`], ['conversation:cuisine'], ['folder:recettes', 'folder:photos']]);
});

test('one entry for everybody: no rule hides Access from a member, on any screen (its view is kept to what it may read)', () => {
    const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
    const hiding = css.split('}').filter((rule) => /data-role="member"\][^{]*#nav-access/.test(rule) && /display:\s*none/.test(rule));
    assert.deepEqual(hiding, []);
});

/* ---------- #508 ---------- */
test('« only the linked »: the touched one and what it lights, nothing else; it first in its column; how many were put away', () => {
    const cols = M.columns(DATA);
    const { cols: kept, hidden } = M.onlyLinked(cols, DATA, 'folder:photos');
    assert.deepEqual(plain(kept.assets.map((g) => g.items.map((t) => t.id))), [['folder:photos']]);
    assert.deepEqual(plain(kept.convs.flatMap((g) => g.items.map((t) => t.id))).sort(), ['conversation:cuisine', 'conversation:maison']);
    assert.deepEqual(plain(kept.people.map((p) => p.id)).sort(), [`person:${LEA}`, `person:${PAUL}`, 'group:famille'].sort());
    const all = cols.people.length + cols.convs.flatMap((g) => g.items).length + cols.assets.flatMap((g) => g.items).length;
    const left = kept.people.length + kept.convs.flatMap((g) => g.items).length + kept.assets.flatMap((g) => g.items).length;
    assert.equal(hidden, all - left);
    /* Lea's own conversation touched: its owner's group comes first, it first in it. */
    const lea = M.onlyLinked(cols, DATA, 'conversation:devoirs-lea').cols;
    assert.equal(lea.convs[0].items[0].id, 'conversation:devoirs-lea');
    /* Nothing touched: everything, nothing put away. */
    assert.equal(M.onlyLinked(cols, DATA, null).hidden, 0);
});

test('what of a column\'s lit rows is out of sight, above and below (the badge « 3 more »)', () => {
    const rows = [{ id: 'a', top: -80, bottom: -30 }, { id: 'b', top: -20, bottom: 30 }, { id: 'c', top: 100, bottom: 150 }, { id: 'd', top: 380, bottom: 430 }, { id: 'e', top: 900, bottom: 950 }];
    assert.deepEqual(plain(M.offscreen(rows, 0, 400)), { above: ['a'], below: ['d', 'e'] });
    assert.deepEqual(plain(M.offscreen([], 0, 400)), { above: [], below: [] });
});

test('who else has a conversation, by name (never a bare « +2 »); a group\'s own reason wins over one through a conversation', () => {
    assert.deepEqual(plain(M.alsoWith(DATA, 'conversation:cuisine')), ['lea']);
    assert.deepEqual(plain(M.alsoWith(DATA, 'conversation:maison')).sort(), ['Tablette', 'tom']);
    /* famille reaches photos by its own access group, and also through Cuisine: its own reason is said. */
    const data = { ...DATA, links: [...DATA.links, { from: 'group:famille', to: 'conversation:cuisine', kind: 'group', level: 'chat' }] };
    data.links.sort((a, b) => (a.to.startsWith('conversation:') ? -1 : 1) - (b.to.startsWith('conversation:') ? -1 : 1));
    assert.equal(M.related(data, 'group:famille').lit.get('folder:photos').kind, 'group');
});
