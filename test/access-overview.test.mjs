/* #506: THE ACCESS PAGE'S OVERVIEW (server/accessmap.mjs, GET /api/access/overview): who owns what, who reaches what,
   what is linked -- read from the one component. An administrator sees everything, with the real names; a member
   the things the one decision lets it read (its own conversations among them: never "nothing"), the lines between
   them, itself and its groups -- never another person's lines. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startHome } from '../server/main.mjs';

const ADMIN = 'paul@example.com'; const LEA = 'lea@example.com'; const TOM = 'tom@example.com';
const ORIGIN = 'https://clav.example.com';
const BOX = randomUUID();

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-overview-'));
    const now = new Date().toISOString();
    const conv = (name, title, more = {}) => ({ name, title, tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', createdAt: now, ...more });
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([conv('maison', 'Maison', { sharedMachine: 'atelier' }), conv('cuisine', 'Cuisine', { sharedMachine: 'atelier' }),
        conv('devoirs-lea', 'Devoirs de Léa'), conv('jeux-tom', 'Jeux de Tom')]));
    for (const f of ['photos', 'recettes', 'devoirs']) mkdirSync(join(dir, 'resources', f), { recursive: true });
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([
        { name: 'photos', type: 'folder', createdAt: now, attachments: { maison: 'read', cuisine: 'read' } },
        { name: 'recettes', type: 'folder', createdAt: now, attachments: { cuisine: 'write' } },
        { name: 'devoirs', type: 'folder', createdAt: now, attachments: { 'devoirs-lea': 'write' } }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [LEA, TOM], groups: { famille: [LEA, TOM] } }));
    writeFileSync(join(dir, 'boxes.json'), JSON.stringify([{ id: BOX, name: 'Salon', conversation: 'maison', keyHash: '00'.repeat(32), createdAt: now }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, LEA, TOM], publicOrigin: ORIGIN });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = async (who, path, { body, method } = {}) => {
        const r = await fetch(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, json: await r.json().catch(() => null) };
    };
    for (const m of [LEA, TOM]) await as(ADMIN, `/api/operators/${encodeURIComponent(m)}/quota`, { body: { mb: 4096, diskGb: 40, cpus: 2 } });
    assert.equal((await as(ADMIN, '/api/assets/conversation/devoirs-lea/owner', { method: 'PUT', body: { owner: LEA } })).status, 200);
    assert.equal((await as(ADMIN, '/api/assets/conversation/jeux-tom/owner', { method: 'PUT', body: { owner: TOM } })).status, 200);
    assert.equal((await as(ADMIN, '/api/assets/folder/devoirs/owner', { method: 'PUT', body: { owner: LEA } })).status, 200);
    assert.equal((await as(ADMIN, `/api/operators/${encodeURIComponent(LEA)}/give`, { body: { conversation: 'cuisine', chat: 'write', terminal: false } })).status, 200);
    assert.equal((await as(ADMIN, '/api/assets/folder/photos/group', { method: 'PUT', body: { group: 'famille', level: 'read' } })).status, 200);
    return { as };
}
const find = (list, id) => list.find((x) => x.id === id);
const has = (links, from, to, kind) => links.some((l) => l.from === from && l.to === to && (!kind || l.kind === kind));

test('an administrator: every conversation and asset with its real name and owner, people and groups, every line with its reason', async (t) => {
    const b = await bench(t);
    const r = await b.as(ADMIN, '/api/access/overview');
    assert.equal(r.status, 200);
    const o = r.json;
    assert.equal(o.admin, true);
    assert.equal(find(o.things, 'conversation:devoirs-lea').title, 'Devoirs de Léa', 'its real name, not its slug');
    assert.equal(find(o.things, 'conversation:devoirs-lea').owner, LEA);
    assert.equal(find(o.things, 'conversation:maison').owner, null, 'the administrators\'');
    assert.equal(find(o.things, `box:${BOX}`).title, 'Salon', 'a voice box is an asset');
    assert.ok(find(o.things, 'machine:atelier'), 'a shared machine is an asset');
    for (const id of [`person:${LEA}`, `person:${TOM}`, `person:${ADMIN}`, 'group:famille']) assert.ok(find(o.people, id), id);
    assert.ok(has(o.links, `person:${LEA}`, 'conversation:devoirs-lea', 'owner'));
    assert.ok(has(o.links, `person:${LEA}`, 'conversation:cuisine', 'named'));
    assert.ok(has(o.links, 'group:famille', 'folder:photos', 'group'));
    assert.ok(has(o.links, 'conversation:cuisine', 'folder:recettes', 'attached'));
    assert.ok(has(o.links, 'conversation:maison', `box:${BOX}`, 'attached'), 'its box');
    assert.ok(has(o.links, 'conversation:cuisine', 'machine:atelier', 'attached'), 'its machine');
    /* What Léa reaches, and why: from the one component's effectiveAccess. */
    const lea = o.reach[`person:${LEA}`];
    const why = (asset) => lea.find((x) => x.asset === asset);
    assert.deepEqual(why('conversation:devoirs-lea').why.map((w) => w.kind), ['owner']);
    assert.ok(why('folder:photos').why.some((w) => w.kind === 'group' && w.name === 'famille'), 'by its group');
    assert.ok(why('folder:recettes').through.some((x) => x.conversation === 'cuisine'), 'through Cuisine');
    assert.equal(why('conversation:jeux-tom'), undefined, 'nothing of Tom\'s');
});

test('a member: its own conversations and what it may read -- never "nothing" -- and nothing of another person\'s lines', async (t) => {
    const b = await bench(t);
    const r = await b.as(LEA, '/api/access/overview');
    assert.equal(r.status, 200, 'its Access page reads it');
    const o = r.json;
    assert.equal(o.admin, false);
    const ids = o.things.map((x) => x.id).sort();
    for (const id of ['conversation:devoirs-lea', 'conversation:cuisine', 'folder:devoirs', 'folder:photos']) assert.ok(ids.includes(id), id);
    for (const id of ['conversation:jeux-tom', 'conversation:maison', `box:${BOX}`]) assert.ok(!ids.includes(id), `not ${id}`);
    assert.deepEqual(o.people.map((p) => p.id).sort(), ['group:famille', `person:${LEA}`]);
    for (const l of o.links) {
        assert.ok(ids.includes(l.to), `${l.from} -> ${l.to}: to a thing it reads`);
        assert.ok(l.from.startsWith('conversation:') ? ids.includes(l.from) : [`person:${LEA}`, 'group:famille'].includes(l.from), `${l.from}: itself, its group or a thing it reads`);
    }
    assert.deepEqual(Object.keys(o.reach), [`person:${LEA}`]);
    /* Tom: only his own conversation. */
    const tom = (await b.as(TOM, '/api/access/overview')).json;
    assert.ok(tom.things.some((x) => x.id === 'conversation:jeux-tom'));
    assert.ok(!tom.things.some((x) => x.id === 'conversation:devoirs-lea'));
});

test('one person alone (no accounts set): the page is drawn all the same -- its things, the administrators\'', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-overview-alone-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'garden', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const r = await fetch(`${base}/api/access/overview`, { headers: { origin: base } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.admin, true);
    /* (Reports, the list every AI notes bugs in, may be made by itself a minute after the start: binders.mjs.) */
    assert.deepEqual(j.things.filter((x) => x.id !== 'list:reports').map((x) => [x.id, x.owner]), [['conversation:garden', null]]);
});
