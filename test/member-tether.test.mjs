/* A MEMBER'S CALLS WAITING (13-12): an action its AI asks first (the Send of a mail, any act of an access that asks)
   waits for the person who may decide it -- the owner of the conversation that asks, or of the access it uses, the
   same rule as POST /api/tether/decide (access.mjs). A member who owns one sees it in GET /api/tether, with its card,
   as an administrator does; never one of a conversation or an access it does not own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleApi } from '../server/api.mjs';

const PARAMS = /handleApi\(([^)]*)\)/.exec(handleApi.toString())[1].split(',').map((p) => p.split('=')[0].trim());

const MAIL = { id: 'mail-kid', kind: 'mail', title: 'Kid mail', grants: { 'conversation:kid-own': 'propose', 'conversation:family': 'propose' } };
const BANK = { id: 'mail-bank', kind: 'mail', title: 'Bank mail', grants: { 'conversation:work': 'propose' } };
const wait = (id, agent, target, verb = 'mail.send') => ({ id, agent: { id: `conversation:${agent}`, kind: 'agent', name: agent }, target: { id: target.id, title: target.title }, verb, args: { to: 'a@example.com', subject: 'Hello' } });

/* KID owns its conversation kid-own and its access mail-kid; reads family (an administrator's); nothing of work. */
const OWNS = new Set(['conversation:kid-own', 'access:mail-kid']);
const READS = new Set([...OWNS, 'conversation:family']);
const kid = { email: 'kid@example.com', may: (a, l) => (l === 'own' ? OWNS.has(a) : READS.has(a)), mayRead: (a) => READS.has(a) };

async function call(member, approvals, conversations = { list: () => [{ name: 'kid-own', title: 'Mes devoirs' }, { name: 'family', title: 'Famille' }, { name: 'work' }] }) {
    const tethers = { act: async () => ({ data: { targets: [MAIL, BANK], approvals } }), given: () => ({ 'kid-own': [{ id: 'mail-kid' }], family: [{ id: 'mail-kid' }], work: [{ id: 'mail-bank' }] }), changes: () => 0 };
    const ownership = { assetOf: (kind, id) => `${kind}:${id}` };
    const request = Object.assign(Readable.from([]), { method: 'GET', url: '/api/tether', headers: {}, member });
    let status; let text = '';
    const response = { writeHead: (s) => { status = s; return { end: (x) => { text = x; } }; } };
    const named = { headers: {}, originOk: () => true, tethers, team: { ownership }, conversations };
    await handleApi(request, response, ...PARAMS.slice(2).map((p) => named[p]));
    return { status, body: JSON.parse(text) };
}

test('a member sees the calls waiting of its own conversation, with the card Parley draws', async () => {
    const r = await call(kid, [wait('q1', 'kid-own', MAIL)]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.approvals.map((q) => q.id), ['q1']);
    assert.ok(r.body.approvals[0].view, 'its card');
});

test('a member sees a call waiting on an access it owns, from a conversation it only reads', async () => {
    const r = await call(kid, [wait('q2', 'family', MAIL)]);
    assert.deepEqual(r.body.approvals.map((q) => q.id), ['q2']);
});

test('never a call waiting it may not decide: another\'s conversation on another\'s access', async () => {
    const r = await call(kid, [wait('q3', 'work', BANK), wait('q1', 'kid-own', MAIL)]);
    assert.deepEqual(r.body.approvals.map((q) => q.id), ['q1']);
    assert.ok(!JSON.stringify(r.body).includes('q3'));
});

test('its card names the conversation that asks (Parley 0.17.122), as shown, only where the member reads it', async () => {
    const r = await call(kid, [wait('q1', 'kid-own', MAIL), wait('q2', 'family', MAIL)]);
    assert.deepEqual(r.body.approvals.map((q) => q.view.conv), ['Mes devoirs', 'Famille']);
    /* An access it owns, used by a conversation it does not read: the card, never that conversation's name. */
    const owns = { ...kid, mayRead: (a) => a !== 'conversation:family' && READS.has(a) };
    const [q] = (await call(owns, [wait('q2', 'family', MAIL)])).body.approvals;
    assert.ok(q.view, 'its card');
    assert.equal('conv' in q.view, false);
    assert.ok(!JSON.stringify(q.view).includes('Famille'));
});
