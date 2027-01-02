/* Interactive displays, the pure core (pages.mjs, pagetemplates.mjs): pairing, the three accesses, revocation, reconnection,
   the contract of a send, the signal ceilings and expiry, a removed tab, the leak rule, hidden frames. The clock is the test's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pages, PAGE_NAME, WRONG_MAX, WRONG_PAGE_MAX, WRONG_WINDOW_MS } from '../server/pages.mjs';
import { TEMPLATE_IDS, STYLE_IDS, LIMITS, describeTemplate, checkSend } from '../server/pagetemplates.mjs';

function bench(extra = {}) {
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const gone = new Set(); const secret = new Set(extra.private ?? []);
    const signed = { who: undefined };
    const pages = new Pages({ file: extra.file ?? '', now: () => clock.t, exists: (c) => !gone.has(c), isPrivate: (c) => secret.has(c), authOf: () => signed.who });
    return { clock, gone, secret, signed, pages, tick: (ms) => { clock.t += ms; pages.tick(); } };
}
let made = 0;
const mk = (b, template, access = 'account', style = 'sober') => b.pages.create({ title: `T${++made}`, template, style, access });
const refused = (fn, status) => assert.throws(fn, (e) => e.status === status, `expected ${status}`);

test('templates: the four descriptors are published and the contract is read from them', () => {
    assert.deepEqual([...TEMPLATE_IDS], ['full', 'tabs', 'boxes', 'focus']);
    assert.deepEqual([...STYLE_IDS], ['sober', 'lcars', 'cyan', 'cockpit']);
    for (const id of TEMPLATE_IDS) {
        const d = describeTemplate(id);
        assert.equal(d.template, id);
        assert.ok(d.html.variables.includes('--bg') && d.html.forbidden.length && d.limits.htmlBytes === 65536);
    }
    assert.deepEqual(describeTemplate('boxes').send.fields.map((f) => f.name), ['page', 'name', 'html', 'size', 'mode', 'signal']);
    assert.equal(checkSend('full', { html: '<p>x</p>', name: 'ignored' }).clean.name, undefined, 'a field the template does not have is dropped');
    assert.equal(checkSend('tabs', { name: 'x'.repeat(21), html: 'a' }).ok, false);
    assert.equal(checkSend('boxes', { html: 'a', size: 'XL' }).ok, false);
    assert.equal(checkSend('focus', { html: 'a', zone: 'side' }).ok, false);
    assert.equal(checkSend('full', { html: 'x'.repeat(65537) }).ok, false);
    assert.equal(checkSend('full', {}).ok, false);
});

test('creation: validated, the code is shown once and kept as a hash', () => {
    const b = bench();
    refused(() => b.pages.create({ template: 'wall' }), 400);
    refused(() => b.pages.create({ template: 'full', style: 'neon' }), 400);
    refused(() => b.pages.create({ template: 'full', access: 'open' }), 400);
    const made = mk(b, 'tabs', 'code', 'lcars');
    assert.match(made.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(made.page.style, 'lcars');
    b.pages.flush();
    assert.ok(!JSON.stringify(b.pages.list()).includes(made.code.replace('-', '')), 'the listing never carries the code');
    assert.equal(mk(b, 'full', 'account').code, undefined);
});

test('access account: a signed-in person opens, a stranger does not', () => {
    const b = bench();
    const { page } = mk(b, 'full', 'account');
    refused(() => b.pages.open(page.id, { request: {} }), 401);
    b.signed.who = 'someone';
    const { session } = b.pages.open(page.id, { request: {} });
    assert.ok(b.pages.sessionOk(page.id, session));
    assert.ok(!b.pages.sessionOk(page.id, 'ps_nope'));
});

test('access code: wrong codes are counted per address, five in ten minutes, then even the right one waits', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    refused(() => b.pages.open(page.id, { address: 'a' }), 401);
    for (let i = 0; i < WRONG_MAX; i++) refused(() => b.pages.open(page.id, { code: 'AAAA-AAAA', address: 'a' }), 403);
    refused(() => b.pages.open(page.id, { code, address: 'a' }), 429);
    assert.ok(b.pages.open(page.id, { code: code.toLowerCase(), address: 'b' }).session, 'another address, the code in lower case');
    b.clock.t += WRONG_WINDOW_MS + 1;
    assert.ok(b.pages.open(page.id, { code, address: 'a' }).session, 'the window passed');
});

test('access none: public, read only, nothing hidden, no touches', () => {
    const b = bench();
    const { page } = mk(b, 'tabs', 'none');
    b.pages.attach(page.id, 'one', { share: true }); b.pages.attach(page.id, 'two', { share: true });
    assert.ok(b.pages.sessionOk(page.id, undefined));
    assert.ok(b.pages.state(page.id).page.frames.every((f) => !f.hidden));
    assert.equal(b.pages.screenEvent(page.id, { kind: 'tab', tab: 'f2' }).status, 'refused');
});

test('revocation: sessions are cut, screens told, a code page has a new code', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    const { session } = b.pages.open(page.id, { code, address: 'a' });
    const seen = []; b.pages.subscribe(page.id, (m) => seen.push(m));
    const r = b.pages.revoke(page.id);
    assert.match(r.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.notEqual(r.code, code);
    assert.ok(!b.pages.sessionOk(page.id, session));
    assert.deepEqual(seen.at(-1), { t: 'closed', reason: 'revoked' });
    refused(() => b.pages.open(page.id, { code, address: 'z' }), 403);
    assert.ok(b.pages.open(page.id, { code: r.code, address: 'z' }).session);
});

test('reconnection: the whole last state, with its rev; sessions and pages survive a restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'clv-pages-')), 'pages.json');
    const b = bench({ file });
    const { page, code } = mk(b, 'full', 'code');
    b.pages.attach(page.id, 'kitchen', { share: true });
    const { session } = b.pages.open(page.id, { code, address: 'a' });
    assert.equal(b.pages.send('kitchen', { html: '<p>hi</p>' }).status, 'shown');
    const first = b.pages.state(page.id);
    assert.equal(first.name, PAGE_NAME);
    assert.ok(!('experimental' in first), 'no experimental flag in the state');
    assert.equal(first.page.frames[0].html, '<p>hi</p>');
    b.pages.flush();
    const again = new Pages({ file, now: () => b.clock.t, exists: () => true });
    assert.deepEqual({ ...again.state(page.id), now: 0 }, { ...first, now: 0 }, 'the same state, rev included (the clock of the state aside)');
    assert.ok(again.sessionOk(page.id, session));
    assert.equal(again.enabled, undefined, 'no switch: the function is on');
});

test('contract of a send: the answer is a status and a reason, never an exception', () => {
    const b = bench();
    const { page } = mk(b, 'boxes');
    b.pages.attach(page.id, 'kitchen');
    assert.equal(b.pages.send('stranger', { html: 'x' }).status, 'refused');
    assert.equal(b.pages.send('kitchen', null).status, 'refused');
    assert.equal(b.pages.send('kitchen', { page: 'zzz', html: 'x' }).status, 'refused');
    assert.equal(b.pages.send('kitchen', { html: 'x', size: 'XL' }).status, 'refused');
    assert.equal(b.pages.send('kitchen', { html: 'x', signal: { level: 'loud', text: 'a' } }).status, 'refused');
    assert.equal(b.pages.send('kitchen', { html: 'x', signal: { level: 'info', text: 'a'.repeat(81) } }).status, 'refused');
    assert.equal(b.pages.send('kitchen', { html: 'x', signal: { level: 'info', text: 'a', ttl_s: 601 } }).status, 'refused');
    assert.equal(b.pages.state(page.id).page.frames[0].html, '', 'a refused send changes nothing');
    const ok = b.pages.send('kitchen', { name: 'Oven', html: '<b>hot</b>', size: 'L' });
    assert.deepEqual([ok.status, typeof ok.reason], ['shown', 'string']);
    const f = b.pages.state(page.id).page.frames[0];
    assert.deepEqual([f.name, f.size, f.emitter], ['Oven', 'L', 'Oven']);
});

test('rate: one send every two seconds per conversation', () => {
    const b = bench();
    const { page } = mk(b, 'full');
    b.pages.attach(page.id, 'kitchen');
    assert.equal(b.pages.send('kitchen', { html: 'a' }).status, 'shown');
    assert.equal(b.pages.send('kitchen', { html: 'b' }).status, 'limited');
    assert.equal(b.pages.state(page.id).page.frames[0].html, 'a');
    b.tick(LIMITS.sendEveryMs);
    assert.equal(b.pages.send('kitchen', { html: 'b' }).status, 'shown');
});

test('signals: three per sixty seconds per emitter, expiry by default thirty seconds, ttl respected', () => {
    const b = bench();
    const { page } = mk(b, 'full');
    b.pages.attach(page.id, 'kitchen');
    const sig = (text, extra = {}) => b.pages.send('kitchen', { html: 'a', signal: { level: 'attention', text, ...extra } });
    assert.equal(sig('one').status, 'shown'); b.tick(2000);
    assert.equal(sig('two', { ttl_s: 600 }).status, 'shown'); b.tick(2000);
    assert.equal(sig('three').status, 'shown'); b.tick(2000);
    const fourth = sig('four');
    assert.equal(fourth.status, 'limited');
    assert.match(fourth.reason, /signal/);
    assert.deepEqual(b.pages.state(page.id).page.signals.map((s) => s.text), ['one', 'two', 'three']);
    b.tick(25_000);
    assert.deepEqual(b.pages.state(page.id).page.signals.map((s) => s.text), ['two', 'three'], 'the first (30 s) expired, the state moved on');
    b.tick(30_000);
    assert.deepEqual(b.pages.state(page.id).page.signals.map((s) => s.text), ['two'], 'ttl 600 stays');
    b.tick(60_000);
    assert.equal(sig('five').status, 'shown', 'the window passed');
});

test('expiry raises the rev and tells the screens', () => {
    const b = bench();
    const { page } = mk(b, 'full');
    b.pages.attach(page.id, 'kitchen');
    b.pages.send('kitchen', { html: 'a', signal: { level: 'urgent', text: 'now' } });
    b.signed.who = 'me';
    const { session } = b.pages.open(page.id, { request: {} });
    const seen = []; b.pages.subscribe(page.id, (m) => seen.push(m), session);
    const rev = b.pages.state(page.id).rev;
    b.tick(31_000);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].rev, rev + 1);
    assert.deepEqual(seen[0].page.signals, []);
});

test('a frame\'s own signal, relayed by the screen, is refused over eighty (the screen cuts it first) and counted too', () => {
    const b = bench();
    const { page } = mk(b, 'tabs');
    b.pages.attach(page.id, 'one'); b.pages.attach(page.id, 'two');
    assert.equal(b.pages.screenEvent(page.id, { kind: 'signal', tab: 'f2', level: 'urgent', text: 'z'.repeat(200) }).status, 'refused');
    assert.deepEqual(b.pages.state(page.id).page.signals, []);
    const r = b.pages.screenEvent(page.id, { kind: 'signal', tab: 'f2', level: 'urgent', text: 'z'.repeat(80) });
    assert.equal(r.status, 'shown');
    const s = b.pages.state(page.id).page.signals[0];
    assert.equal(s.text.length, 80);
    assert.equal(s.emitter, 'Frame 2');
});

test('hidden tabs are frozen: a send to one is stored and answers hidden; the touch shows it', () => {
    const b = bench();
    const { page } = mk(b, 'tabs');
    b.pages.attach(page.id, 'one'); b.pages.attach(page.id, 'two');
    assert.equal(b.pages.send('one', { name: 'A', html: 'a1' }).status, 'shown');
    b.tick(3000);
    const rev = b.pages.state(page.id).rev;
    const hidden = b.pages.send('two', { name: 'B', html: 'b1' });
    assert.equal(hidden.status, 'hidden');
    assert.equal(b.pages.state(page.id).rev, rev, 'nothing visible changed');
    assert.deepEqual(b.pages.state(page.id).page.frames.map((f) => !!f.hidden), [false, true]);
    assert.deepEqual(b.pages.state(page.id).page.frames.map((f) => f.html), ['a1', ''], 'a hidden frame goes without its html');
    assert.ok(!JSON.stringify(b.pages.state(page.id)).includes('b1'));
    assert.equal(b.pages.screenEvent(page.id, { kind: 'tab', tab: 'f2' }).status, 'shown');
    assert.deepEqual(b.pages.state(page.id).page.frames.map((f) => !!f.hidden), [true, false]);
    assert.equal(b.pages.state(page.id).page.frames[1].html, 'b1');
    assert.equal(b.pages.send('one', { html: 'a2' }).status, 'hidden');
    /* the AI sees its own touches, never the other's */
    assert.deepEqual(b.pages.events('one', page.id, 0).events.filter((e) => e.kind === 'tab').map((e) => e.active), [true, false]);
    assert.ok(!JSON.stringify(b.pages.events('one', page.id, 0)).includes('b1'));
});

test('focus: one main and a rail of four; a touch swaps; the main is not taken twice', () => {
    const b = bench();
    const { page } = mk(b, 'focus');
    for (const c of ['m', 'r1', 'r2', 'r3', 'r4']) b.pages.attach(page.id, c);
    refused(() => b.pages.attach(page.id, 'r5'), 409);
    assert.deepEqual(b.pages.state(page.id).page.frames.map((f) => f.zone), ['main', 'rail', 'rail', 'rail', 'rail']);
    assert.equal(b.pages.send('r1', { html: 'x', zone: 'main' }).status, 'refused');
    b.pages.screenEvent(page.id, { kind: 'tab', tab: 'f3' });
    assert.deepEqual(b.pages.state(page.id).page.frames.map((f) => f.zone), ['rail', 'rail', 'main', 'rail', 'rail']);
});

test('a removed conversation: its frame goes, rev rises, an event is written, the screens are told', () => {
    const b = bench();
    const { page } = mk(b, 'tabs');
    b.pages.attach(page.id, 'one'); b.pages.attach(page.id, 'two');
    const seen = []; b.pages.subscribe(page.id, (m) => seen.push(m));
    const rev = b.pages.state(page.id).rev;
    b.gone.add('one'); b.pages.sweep();
    const s = b.pages.state(page.id);
    assert.deepEqual(s.page.frames.map((f) => f.id), ['f2']);
    assert.equal(s.page.active, 'f2', 'the open tab moves to what is left');
    assert.ok(s.rev > rev && seen.at(-1).rev === s.rev);
    assert.equal(b.pages.send('one', { html: 'x' }).status, 'refused');
    assert.ok(b.pages.events('two', page.id, 0).events.length >= 1);
});

test('the leak rule: a private conversation goes on an account page only, whatever is confirmed', () => {
    const b = bench({ private: ['diary'] });
    const open = mk(b, 'tabs', 'code').page;
    const mine = mk(b, 'tabs', 'account').page;
    refused(() => b.pages.attach(open.id, 'diary', { share: true }), 403);
    refused(() => b.pages.attach(open.id, 'shop'), 409);
    b.pages.attach(open.id, 'shop', { share: true });
    b.pages.attach(mine.id, 'diary');
    b.pages.attach(mine.id, 'shop');
    /* a page made public with a private frame: confirmation asked, the private frame cut */
    refused(() => b.pages.update(mine.id, { access: 'none' }), 409);
    b.pages.update(mine.id, { access: 'none', share: true });
    assert.deepEqual(b.pages.view(mine.id).frames.map((f) => f.conversation), ['shop']);
    /* a conversation that became private is cut at its next send */
    b.secret.add('shop');
    assert.equal(b.pages.send('shop', { page: open.id, html: 'x' }).status, 'refused');
    assert.equal(b.pages.view(open.id).frames.length, 0);
});

test('deleting a page closes its screens and forgets its sessions', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    const { session } = b.pages.open(page.id, { code, address: 'a' });
    const seen = []; b.pages.subscribe(page.id, (m) => seen.push(m));
    b.pages.remove(page.id);
    assert.deepEqual(seen, [{ t: 'closed', reason: 'deleted' }]);
    assert.ok(!b.pages.sessionOk(page.id, session));
    refused(() => b.pages.view(page.id), 404);
});

/* ---- review, loop 2: security ---- */
test('code: forty wrong codes from forty addresses do not lock a good code from another address', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    for (let i = 0; i < WRONG_PAGE_MAX; i++) refused(() => b.pages.open(page.id, { code: 'AAAA-AAAA', address: `screen-${i}` }), 403);
    assert.ok(b.pages.open(page.id, { code, address: 'screen-new-a' }).session, 'the good code of a clean address opens');
    refused(() => b.pages.open(page.id, { code, address: 'screen-1' }), 429, 'an address that already failed waits, over the ceiling');
    refused(() => b.pages.open(page.id, { code: 'AAAA-AAAA', address: 'screen-new-b' }), 403);
    refused(() => b.pages.open(page.id, { code: 'AAAA-AAAA', address: 'screen-new-b' }), 429, 'one wrong try per new address, then it waits');
    assert.ok(b.pages.open(page.id, { code, address: 'screen-new-c' }).session);
    b.clock.t += WRONG_WINDOW_MS + 1;
    refused(() => b.pages.open(page.id, { code: 'AAAA-AAAA', address: 'screen-1' }), 403);
});

test('a page id that is an Object.prototype name is no page (no 500)', () => {
    const b = bench();
    for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
        assert.equal(b.pages.has(id), false, id);
        assert.equal(b.pages.accessOf(id), undefined, id);
        refused(() => b.pages.view(id), 404);
        refused(() => b.pages.state(id), 404);
        assert.equal(b.pages.sessionOk(id, 'x'), false, id);
        b.pages.connected(id, +1);
    }
});

test('the screen code is kept as a keyed hash: no bare sha-256, a secret that lasts a restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'clv-pages-')), 'pages.json');
    const b = bench({ file });
    const { page, code } = mk(b, 'full', 'code');
    b.pages.flush();
    const plain = code.replace('-', '');
    const raw = readFileSync(file, 'utf8');
    assert.ok(!raw.includes(createHash('sha256').update(plain).digest('hex')), 'not the bare sha-256 of the code');
    assert.ok(!raw.includes(plain));
    assert.match(JSON.parse(raw).secret, /^[0-9a-f]{64}$/);
    const again = new Pages({ file, now: () => b.clock.t });
    assert.ok(again.open(page.id, { code, address: 'a' }).session, 'the same code opens after a restart');
});

test('a socket is closed when its session expires or is revoked; a screen session does not survive either', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    const { session } = b.pages.open(page.id, { code, address: 'a' });
    const seen = [];
    b.pages.subscribe(page.id, (m) => seen.push(m), session);
    b.tick(30 * 24 * 3600_000 + 1000);
    assert.ok(!b.pages.sessionOk(page.id, session));
    assert.deepEqual(seen.filter((m) => m.t === 'closed'), [{ t: 'closed', reason: 'expired' }], 'told by the next tick: expired, not revoked (the screen opens again by itself)');
    const fresh = b.pages.open(page.id, { code, address: 'a' }).session;
    const more = []; b.pages.subscribe(page.id, (m) => more.push(m), fresh);
    b.pages.revoke(page.id);
    assert.ok(more.some((m) => m.t === 'closed' && m.reason === 'revoked'));
    assert.ok(!b.pages.sessionOk(page.id, fresh));
});

test('a public page: a screen coming or going is not a full state to every other screen', () => {
    const b = bench();
    const { page } = mk(b, 'full', 'none');
    b.pages.attach(page.id, 'one', { share: true });
    const seen = []; b.pages.subscribe(page.id, (m) => seen.push(m));
    const before = b.pages.state(page.id).rev;
    for (let i = 0; i < 5; i++) { b.pages.connected(page.id, +1); b.pages.connected(page.id, -1); }
    assert.deepEqual(seen.filter((m) => m.t === 'state'), [], 'no state sent for a screen count');
    assert.ok(b.pages.events('one', page.id, before - 1).events.some((e) => e.kind === 'screen'), 'the AI still reads it');
});

/* ---- review, loop 2: the account mode asks the one decision (CONVENTIONS 9) ---- */
test('account mode: a person sees only the conversations it may read; the administrator sees all', () => {
    const readable = { 'kid@example.com': new Set(['a']) };
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const who = { v: { admin: true } };
    const pages = new Pages({ file: '', now: () => clock.t, authOf: () => who.v, mayRead: (w, c) => Boolean(w.admin || readable[w.email]?.has(c)) });
    const { page } = pages.create({ template: 'tabs', access: 'account' });
    pages.attach(page.id, 'a'); pages.attach(page.id, 'b');
    pages.send('a', { name: 'A', html: '<p>a</p>' }); pages.send('b', { name: 'B', html: '<p>b private</p>' });
    const admin = pages.open(page.id, { request: {} }).session;
    who.v = { email: 'kid@example.com' };
    const kid = pages.open(page.id, { request: {} }).session;
    who.v = { email: 'nobody@example.com' };
    const none = pages.open(page.id, { request: {} }).session;
    const names = (s) => pages.state(page.id, s).page.frames.map((f) => f.name);
    assert.deepEqual(names(admin), ['A', 'B']);
    assert.deepEqual(names(kid), ['A']);
    assert.deepEqual(names(none), []);
    assert.ok(!JSON.stringify(pages.state(page.id, kid)).includes('b private'));
    const got = []; pages.subscribe(page.id, (m) => got.push(m), kid);
    pages.send('b', { html: '<p>b again</p>' }); clock.t += 3000; pages.send('a', { html: '<p>a again</p>' });
    assert.ok(got.length && got.every((m) => !JSON.stringify(m).includes('b again')), 'what is pushed is cut the same way');
    assert.equal(pages.screenEvent(page.id, { kind: 'tab', tab: 'f2' }, kid).status, 'refused', 'no touch on a frame it may not read');
});

test('page names are unique: a doubled name is refused, a default name is numbered', () => {
    const b = bench();
    b.pages.create({ title: 'Kitchen', template: 'full' });
    refused(() => b.pages.create({ title: ' kitchen ', template: 'tabs' }), 409);
    const other = b.pages.create({ title: 'Hall', template: 'full' }).page;
    refused(() => b.pages.update(other.id, { title: 'KITCHEN' }), 409);
    assert.equal(b.pages.update(other.id, { title: 'Hall' }).page.title, 'Hall', 'its own name is no clash');
    const a = b.pages.create({ template: 'tabs' }).page.title; const c = b.pages.create({ template: 'tabs' }).page.title;
    assert.notEqual(a, c);
});

test('a screen coming and going is ONE event that does not end a wait: a flapping screen neither pushes a touch out nor wakes the AI', async () => {
    const b = bench();
    const { page } = mk(b, 'full', 'none');
    b.pages.attach(page.id, 'one', { share: true });
    for (let i = 0; i < 150; i++) { b.pages.connected(page.id, +1); b.pages.connected(page.id, -1); }
    const kept = b.pages.events('one', page.id, 0).events;
    assert.ok(kept.filter((e) => e.kind === 'screen').length <= 1, `one screen event, not ${kept.length}`);
    const rev = b.pages.events('one', page.id, 0).rev;
    const t0 = Date.now();
    const waiting = b.pages.waitEvents('one', page.id, rev, 0.4);
    await new Promise((r) => setTimeout(r, 50));
    b.pages.connected(page.id, +1);
    await waiting;
    assert.ok(Date.now() - t0 >= 350, 'a screen connecting did not end the wait');
});

test('account mode: a right to read a conversation taken away takes its frame off an open screen at the next tick, whatever the AI sends', () => {
    const readable = new Set(['a', 'b']);
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ file: '', now: () => clock.t, authOf: () => ({ email: 'kid@example.com' }), mayRead: (w, c) => readable.has(c), mayOpen: () => true });
    const { page } = pages.create({ template: 'boxes', access: 'account' });
    pages.attach(page.id, 'a'); pages.attach(page.id, 'b');
    pages.send('a', { name: 'A', html: '<p>a</p>' }); pages.send('b', { name: 'B', html: '<p>b private</p>' });
    const kid = pages.open(page.id, { request: {} }).session;
    const got = []; pages.subscribe(page.id, (m) => got.push(m), kid);
    pages.tick();
    readable.delete('b');
    clock.t += 1000; pages.tick();
    const last = got.filter((m) => m.t === 'state').at(-1);
    assert.ok(last, 'a state was pushed with no send from the AI');
    assert.deepEqual(last.page.frames.map((f) => f.name), ['A'], 'the frame of the conversation it may no longer read is off the screen');
});

test('opening a screen says its access, so the screen can word its own end', () => {
    const b = bench();
    const { page, code } = mk(b, 'full', 'code');
    assert.equal(b.pages.open(page.id, { code, address: 'a' }).access, 'code');
});

test('a tick asks the one decision once per person and thing, not once per screen: 60 screens of one person cost a handful of questions', () => {
    let asked = 0;
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ file: '', now: () => clock.t, authOf: () => ({ email: 'kid@example.com' }), mayRead: () => { asked++; return true; }, mayOpen: () => { asked++; return true; } });
    const { page } = pages.create({ template: 'boxes', access: 'account' });
    for (const c of ['a', 'b', 'c', 'd', 'e']) { pages.attach(page.id, c); pages.send(c, { name: c.toUpperCase(), html: '<p>x</p>' }); }
    for (let i = 0; i < 60; i++) pages.subscribe(page.id, () => {}, pages.open(page.id, { request: {} }).session);
    asked = 0;
    clock.t += 1000; pages.tick();
    assert.ok(asked <= 10, `one tick asked ${asked} questions`);
});

test('an administrator made a member loses the screens it opened as an administrator: refused at once, an open one is closed at the next tick', () => {
    const admins = new Set(['boss@example.com']);
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ file: '', now: () => clock.t, authOf: () => ({ admin: true, email: 'boss@example.com' }), stillAdmin: (email) => admins.has(email) });
    const { page } = pages.create({ template: 'full', access: 'account' });
    pages.attach(page.id, 'a');
    const { session } = pages.open(page.id, { request: {} });
    const manager = pages.open(page.id, { who: { admin: true, email: 'boss@example.com' } }).session;
    const got = []; pages.subscribe(page.id, (m) => got.push(m), session);
    assert.equal(pages.sessionOk(page.id, session), true);
    assert.equal(pages.sessionOk(page.id, manager), true);
    admins.delete('boss@example.com');
    assert.equal(pages.sessionOk(page.id, session), false, 'no longer an administrator: the session is not honoured');
    assert.equal(pages.sessionOk(page.id, manager), false);
    clock.t += 1000; pages.tick();
    assert.equal(got.at(-1)?.t, 'closed', 'the open screen is told');
    admins.add('boss@example.com');
    assert.equal(pages.sessionOk(page.id, pages.open(page.id, { request: {} }).session), true, 'made an administrator again, it opens a new one');
});
