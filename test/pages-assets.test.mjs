/* The interactive display is a TYPE OF ASSET (assettypes.mjs, type `page`): owner, access group and entries, what is reached
   through a conversation, the overview of Access -- all from the one component; its three ways to open; its tools
   offered only to the conversations that are on one; and an older pages.json read as it is. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, MemoryStore } from '../server/grants.mjs';
import { People } from '../server/people.mjs';
import { Ownership } from '../server/ownership.mjs';
import { declareCoreTypes } from '../server/assettypes.mjs';
import { accessOverview } from '../server/accessmap.mjs';
import { Pages, PAGE_NAME } from '../server/pages.mjs';
import { pagesConnector, PAGE_TARGET } from '../server/pagetools.mjs';
import { Tethers } from '../server/tethers.mjs';
import { memberRoute } from '../server/access.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com'; const OTHER = 'other@example.com';
const ACCOUNTS = [ADMIN, KID, AUNT, OTHER];
const T0 = '2026-11-01T10:00:00.000Z';

function home(t, { file = '' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pgasset-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT, OTHER], groups: { family: [AUNT] } }));
    const people = new People({ path: join(dir, 'people.json'), accounts: () => ACCOUNTS.map((email) => ({ email })) });
    const grants = new Grants(new MemoryStore());
    const conv = [{ name: 'den', createdAt: T0, owner: KID }, { name: 'attic', createdAt: T0 }];
    const events = [];
    const pages = new Pages({ file: file ? join(dir, file) : '', exists: (n) => conv.some((c) => c.name === n), changed: (e) => events.push(e),
        mayOpen: (who, id) => who.admin === true || own.may(who.email, `page:${id}`, 'r') });
    const own = new Ownership({ path: join(dir, 'ownership.json'), grants, people, accounts: () => ACCOUNTS.map((email) => ({ email })) });
    declareCoreTypes(own, { conversations: { list: () => conv.map((c) => ({ ...c })), setOwner: () => {}, setAccessGroup: () => {} }, resources: { list: () => [], get: () => undefined },
        secrets: { list: () => [], record: () => undefined }, people, grants, pages: () => pages });
    own.importOnce();
    return { dir, own, pages, conv, events, people, grants };
}

test('the type: a page made is a thing of it, owned by whoever adopts it, the administrators\' otherwise', async (t) => {
    const h = home(t);
    assert.ok(h.own.types().includes('page'));
    const { page } = h.pages.create({ template: 'tabs', access: 'account' });
    assert.ok(h.own.thing(`page:${page.id}`));
    assert.equal(h.own.ownerOf(`page:${page.id}`), null);
    assert.equal(h.own.may(KID, `page:${page.id}`, 'r'), false);
    h.own.adopt(`page:${page.id}`, KID);
    assert.equal(h.own.ownerOf(`page:${page.id}`), KID);
    assert.equal(h.own.may(KID, `page:${page.id}`, 'w'), true);
    assert.equal(h.own.may(OTHER, `page:${page.id}`, 'r'), false);
    assert.equal(h.own.may(ADMIN, `page:${page.id}`, 'w'), true);
    await h.own.setGroup(`page:${page.id}`, 'family', 'read', { actor: ADMIN });
    assert.equal(h.own.may(AUNT, `page:${page.id}`, 'r'), true);
    assert.equal(h.own.may(AUNT, `page:${page.id}`, 'w'), false);
});

test('the list of assets: Access\'s overview carries the page, with its owner and the conversation it is on', async (t) => {
    const h = home(t);
    const { page } = h.pages.create({ title: 'Kitchen', template: 'full', access: 'account' });
    h.own.adopt(`page:${page.id}`, KID);
    h.pages.attach(page.id, 'den');
    const view = accessOverview({ ownership: h.own, accounts: () => ACCOUNTS.map((email) => ({ email })), people: h.people, title: (type, thing, name) => (type === 'page' ? thing.title : name) });
    const thing = view.things.find((x) => x.id === `page:${page.id}`);
    assert.deepEqual([thing.type, thing.title, thing.owner], ['page', 'Kitchen', KID]);
    assert.ok(view.links.some((l) => l.to === `page:${page.id}` && l.kind === 'attached' && l.from === 'conversation:den'));
});

test('through a conversation: a person who writes in the conversation reaches the page it is on, as for any asset', async (t) => {
    const h = home(t);
    const { page } = h.pages.create({ template: 'full', access: 'account' });
    h.pages.attach(page.id, 'den');
    assert.equal(h.own.may(AUNT, `page:${page.id}`, 'r'), false);
    h.grants.give(`person:${AUNT}`, 'conversation:den', 'rw');
    assert.equal(h.own.may(AUNT, `page:${page.id}`, 'r'), true, 'through den, which it reads and writes');
    assert.equal(h.own.may(OTHER, `page:${page.id}`, 'r'), false);
});

test('structure changes are told: made, frames changed, removed (the registry and the tools follow)', (t) => {
    const h = home(t);
    const { page } = h.pages.create({ template: 'full', access: 'account' });
    h.pages.attach(page.id, 'den');
    h.pages.detach(page.id, 'den');
    h.pages.remove(page.id);
    assert.deepEqual(h.events.map((e) => e.type), ['created', 'frames', 'frames', 'removed']);
    assert.deepEqual(h.pages.holders(), []);
});

test('the three ways to open: signed in (and allowed to read the page), screen code, public read only', (t) => {
    const h = home(t);
    const a = h.pages.create({ template: 'full', access: 'account' }).page;
    h.own.adopt(`page:${a.id}`, KID);
    const request = (who) => ({ headers: { who } });
    const pg = new Pages({ exists: () => true, authOf: (r) => ({ email: r.headers.who }), mayOpen: (who) => who.email === KID });
    const b = pg.create({ template: 'full', access: 'account' }).page;
    assert.throws(() => pg.open(b.id, { request: request(OTHER) }), /may not open/);
    assert.ok(pg.open(b.id, { request: request(KID) }).session);
    assert.throws(() => pg.open(b.id, { request: { headers: {} } }), /Sign in/);
    h.pages.open(a.id, { signedIn: true });
    const code = h.pages.create({ template: 'full', access: 'code' });
    assert.throws(() => h.pages.open(code.page.id, { code: 'AAAA-AAAA', address: '127.0.0.1' }), /Wrong code/);
    assert.ok(h.pages.open(code.page.id, { code: code.code, address: '127.0.0.1' }).session);
    const open = h.pages.create({ template: 'full', access: 'none' }).page;
    assert.equal(h.pages.sessionOk(open.id, undefined), true);
    assert.equal(h.pages.screenEvent(open.id, { kind: 'tab', tab: 'f1' }).status, 'refused');
});

test('an account page is opened by a member only if it reads that page', (t) => {
    const h = home(t);
    const { page } = h.pages.create({ template: 'full', access: 'account' });
    h.own.adopt(`page:${page.id}`, KID);
    const pages = new Pages({ exists: () => true, authOf: (r) => ({ email: r.who }), mayOpen: (who, id) => who.admin === true || h.own.may(who.email, `page:${id}`, 'r') });
    const mine = pages.create({ template: 'full', access: 'account' }).page;
    h.own.adopt(`page:${mine.id}`, KID);
    assert.ok(h.pages.has(page.id));
    // the one decision is asked: a page not found by it (another registry) refuses a member
    assert.throws(() => pages.open(mine.id, { request: { who: OTHER } }), (e) => e.status === 403);
    assert.ok(h.own.may(KID, `page:${page.id}`, 'r'));
});

test('tools: offered only to the conversations that are on a page, and taken back when they leave', async (t) => {
    const h = home(t);
    const tethers = new Tethers({ dataDir: h.dir, resources: { workFolder: () => h.dir }, conversations: () => ['den', 'attic'], secrets: { reveal: () => null }, connectors: { [PAGE_TARGET]: pagesConnector(() => h.pages) } });
    t.after(() => tethers.shutdown?.());
    await tethers.offerPages();
    tethers.pump();
    const level = (c) => tethers.store().target(PAGE_TARGET).grants?.[`conversation:${c}`]?.level;
    assert.equal(level('den'), undefined, 'on no page: no tool');
    const { page } = h.pages.create({ template: 'full', access: 'account' });
    h.pages.attach(page.id, 'den');
    tethers.syncPages(h.pages.holders());
    tethers.pump();
    assert.equal(level('den'), 'free');
    assert.equal(level('attic'), undefined);
    h.pages.detach(page.id, 'den');
    tethers.syncPages(h.pages.holders());
    tethers.pump();
    assert.equal(level('den'), undefined);
});

test('an older pages.json is read as it is: its pages are assets of the administrators, frames and all', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pgold-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const old = { seq: 3, secret: 'a'.repeat(64), sessions: {}, pages: { abc123: { id: 'abc123', title: 'Wall', template: 'tabs', style: 'cockpit', access: 'code', codeHash: 'x', rev: 7, seq: 2, active: 'f1', signals: [], events: [], created: 1760000000000,
        frames: [{ id: 'f1', conversation: 'den', name: 'Frame 1', html: '<p>kept</p>', emitter: 'Frame 1' }] } } };
    writeFileSync(join(dir, 'pages.json'), JSON.stringify(old));
    const h = home(t, { file: '' });
    const pages = new Pages({ file: join(dir, 'pages.json'), exists: () => true });
    assert.deepEqual(pages.list().map((p) => [p.id, p.title, p.access, p.frames.length]), [['abc123', 'Wall', 'code', 1]]);
    assert.equal(pages.state('abc123', undefined).page.frames[0].html, '<p>kept</p>');
    assert.deepEqual(pages.holders(), ['den']);
    assert.ok(h.own.type('page').find, 'declared');
});

test('the name: one constant, said by every surface that shows it', async (t) => {
    const h = home(t);
    assert.equal(PAGE_NAME, 'Interactive display');
    const tools = await pagesConnector(() => h.pages).discover();
    assert.ok(tools.find((x) => x.name === 'page_list').description.includes(PAGE_NAME));
    assert.equal(h.own.type('page').missing, `No such ${PAGE_NAME.toLowerCase()}.`);
});

test('the members\' routes: the list and the making are open, a page needs its own letters, a link needs both sides', () => {
    const ctx = { asset: (type, id) => `${type}:${id}` };
    const id = 'aaaaaaaaaaaaaaaaaaaa';
    assert.deepEqual(memberRoute('GET', '/api/pages').line[2]([], {}, ctx), []);
    assert.deepEqual(memberRoute('POST', '/api/pages').line[2]([], {}, ctx), []);
    assert.deepEqual(memberRoute('GET', `/api/pages/${id}`).line[2](memberRoute('GET', `/api/pages/${id}`).hit, {}, ctx), [{ asset: `page:${id}`, letter: 'r' }]);
    const put = memberRoute('PUT', `/api/pages/${id}`); assert.deepEqual(put.line[2](put.hit, {}, ctx), [{ asset: `page:${id}`, letter: 'w' }]);
    const del = memberRoute('DELETE', `/api/pages/${id}`); assert.deepEqual(del.line[2](del.hit, {}, ctx), [{ asset: `page:${id}`, letter: 'own' }]);
    const att = memberRoute('POST', `/api/pages/${id}/attach`);
    assert.deepEqual(att.line[2](att.hit, { conversation: 'den' }, ctx), [{ asset: `page:${id}`, letter: 'w' }, { asset: 'conversation:den', letter: 'w' }]);
    assert.equal(att.needsBody, true);
});
