/* AUTONOMY FOR A WHILE (Tether's lease, #455), as Clavarium says it: its card (one per request, lines to untick,
 * a shorter time, never Accept all), its end in one line, one kept across a restart said once, and a conversation
 * that goes to sleep ending its own. Tether's keeper is a stand-in here: its leases are tested in Tether. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Tethers, leaseEndLine } from '../server/tethers.mjs';
import { demandeView } from '../server/demandes.mjs';

const card = { kind: 'lease', minutes: 45, estimate: 120, cap: 180, lines: [
    { target: 'pro', title: 'Mail pro', actions: ['mail.move', 'mail.flag'], scope: 'Invoices' },
    { target: 'gh', title: 'GitHub', actions: ['create_issue'] },
] };
const request = { id: '11111111-2222-3333-4444-555555555555', agent: { id: 'conversation:alpha' }, verb: 'lease', detail: '45 min, ~120 actions', why: 'Sort the invoices', card };

test('an autonomy as a card: its lines to untick, its times, never in Accept all, no Always', () => {
    const v = demandeView(request);
    assert.equal(v.kind, 'lease');
    assert.deepEqual(v.title, { k: 'req-lease', v: { minutes: 45 }, t: '45 min of autonomy' });
    assert.deepEqual(v.lease, { lines: ['Mail pro · move, flag · Invoices', 'GitHub · create_issue'], minutes: [15, 30, 45] });
    assert.equal(v.irreversible, undefined, 'kept out of Accept all by Parley, never called irreversible');
    assert.equal(v.why, 'Sort the invoices');
    assert.equal(v.yes.id, `allow:${request.id}`); assert.equal(v.no.id, `deny:${request.id}`);
    assert.equal(v.others, undefined);
    assert.deepEqual(demandeView({ ...request, card: { ...card, minutes: 20 } }).lease.minutes, [15, 20]);
});

test('its end in one line; one kept across a restart said once; a sleeping conversation ends its own', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-lease-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const work = join(dir, 'work'); mkdirSync(work);
    const resources = { workFolder: (name) => { const f = join(work, name); mkdirSync(f, { recursive: true }); return f; } };
    let changed = () => {}; let waiting = [request];
    const leases = [{ id: request.id, agent: 'conversation:alpha', until: '2026-12-02T11:00:00.000Z', count: 3, cap: 180 }];
    const acts = [];
    const make = () => ({
        onChange(fn) { changed = fn; }, approvals: () => waiting, jobs: () => [], pump() {},
        leases: (agent) => leases.filter((l) => !agent || l.agent === agent),
        act: async (op, args) => { acts.push({ op, args }); return { ok: true }; },
        store: { target: () => ({}), putTarget: (x) => x, targets: () => [] },
    });
    const tethers = new Tethers({ dataDir: dir, resources, conversations: () => ['alpha'], secrets: { reveal: () => undefined }, make });
    const said = [];
    tethers.announce = (name, e) => said.push({ name, ...e });
    changed({});
    const ask = said.find((e) => e.kind === 'tether-demande');
    assert.equal(ask.request.kind, 'lease');
    // the person picked 15 of the 45 minutes: the line that closes the card says the time given
    await tethers.act('decide', { id: request.id, decision: 'yes', args: { lines: [0], minutes: 15 } });
    waiting = []; changed({ approvals: { op: 'end', id: request.id, decision: 'yes' } });
    assert.deepEqual(said.at(-1).text, { k: 'line-lease-given', v: { minutes: 15 }, t: 'Autonomy given: 15 min' });
    assert.deepEqual(tethers.leaseOf('alpha'), { id: request.id, until: leases[0].until, count: 3, cap: 180 });
    assert.equal(tethers.leaseOf('beta'), null);

    tethers.leaseTurn(); tethers.leaseTurn();
    assert.equal(said.filter((e) => e.text?.k === 'line-lease-kept').length, 1, 'said once');
    tethers.quiet = (name) => name === 'alpha';
    tethers.leaseTurn();
    assert.deepEqual(acts.slice(1), [{ op: 'lease-stop', args: { agent: 'conversation:alpha', why: 'asleep' } }]);

    changed({ journal: { op: 'lease-end', agent: { id: 'conversation:alpha' }, request: request.id, detail: 'time', count: 112, failed: 2, ms: 38 * 60_000 } });
    assert.deepEqual(said.at(-1), { name: 'alpha', kind: 'tether-notice', text: leaseEndLine({ count: 112, failed: 2, ms: 38 * 60_000 }), topic: { k: 'line-topic-request', t: 'Request' } });
    assert.equal(said.at(-1).text.t, 'Autonomy over: 112 actions, 2 failed, 38 min');
});
