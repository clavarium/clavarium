/* A MEMBER READS A MAILBOX IN ITS PANEL (16-12, the owner's bug: his user's own mailbox, given to its conversation,
   said "for administrators"): POST /api/tether/mail-list and mail-read go through the gate for a member -- its own
   access, or one given to a conversation it reads (never more than given there); another's mailbox stays refused.
   The mailbox is a connector of this test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';
const ORIGIN = 'https://clav.example.com';
const box = (id, extra = {}) => ({ id, title: `Mail ${id}`, kind: 'mail', connector: 'mail', config: { provider: 'microsoft', user: `${id}@example.com` }, secrets: {}, grants: {}, created: new Date().toISOString(), ...extra });

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-member-mail-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }, { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID, AUNT] }));
    mkdirSync(join(dir, 'tether'), { recursive: true });
    /* kid-mail: the kid's own; family-mail: given to « family »; work-mail: given to « work »; aunt-mail: the aunt's. */
    writeFileSync(join(dir, 'tether', 'state.json'), JSON.stringify({ v: 1, stopped: {}, targets: {
        'kid-mail': box('kid-mail'), 'aunt-mail': box('aunt-mail'),
        'family-mail': box('family-mail', { grants: { 'conversation:family': { level: 'propose' } } }),
        'work-mail': box('work-mail', { grants: { 'conversation:work': { level: 'propose' } } }),
    } }));
    const reads = [];
    const connector = { run: async (verb, target, a, ctx) => {
        reads.push({ verb, target: target.id, by: ctx.person?.id });
        if (verb === 'mail.list') return { text: 'listed', size: 6, messages: [{ id: 'm1', from: 'x@example.com', subject: `Hello from ${target.id}`, date: '2026-12-16T08:00:00Z' }] };
        if (verb === 'mail.read') return { text: 'read', size: 4, message: { id: 'm1', from: 'x@example.com', subject: 'Hello', date: '2026-12-16T08:00:00Z', text: 'Hi.' } };
        throw new Error(`${verb} is not done here`);
    } };
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID, AUNT], publicOrigin: ORIGIN, tetherConnectors: { mail: connector } });
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, body, method) => fetch(base + path, { method: method ?? 'POST', headers: { 'x-forwarded-email': who, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const give = (who, conversation, chat) => as(OWNER, `/api/operators/${encodeURIComponent(who)}/give`, { conversation, chat });
    const own = (id, who) => as(OWNER, `/api/assets/access/${id}/owner`, { owner: who }, 'PUT');
    return { as, give, own, reads };
}

test('a member reads its own mailbox, and one given to a conversation it reads; never another\'s, nor one of a conversation it may not read', async (t) => {
    const b = await bench(t);
    assert.equal((await b.own('kid-mail', KID)).status, 200);
    assert.equal((await b.own('aunt-mail', AUNT)).status, 200);
    await b.give(KID, 'family', 'read');
    const list = async (target) => { const r = await b.as(KID, '/api/tether/mail-list', { target }); return { status: r.status, body: await r.json() }; };
    /* Its own: read, as itself. */
    const mine = await list('kid-mail');
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.messages[0].subject, 'Hello from kid-mail');
    assert.equal(b.reads.at(-1).by, `person:${KID}`, 'read as the member, not as the owner');
    const one = await b.as(KID, '/api/tether/mail-read', { target: 'kid-mail', id: 'm1' });
    assert.equal(one.status, 200);
    /* Given to a conversation it reads: read too. */
    assert.equal((await list('family-mail')).status, 200);
    /* Another's, or given to a conversation it may not read: refused, and never "for administrators". */
    const n = b.reads.length;
    for (const target of ['aunt-mail', 'work-mail']) {
        const r = await list(target);
        assert.equal(r.status, 403, target);
        assert.doesNotMatch(r.body.error, /administrators/, target);
    }
    assert.equal(b.reads.length, n, 'nothing read for them');
    /* Taken back: refused again. */
    await b.give(KID, 'family', 'none');
    assert.equal((await list('family-mail')).status, 403);
    /* Another member: nothing of the kid's. */
    const aunt = await b.as(AUNT, '/api/tether/mail-list', { target: 'kid-mail' });
    assert.equal(aunt.status, 403);
});
