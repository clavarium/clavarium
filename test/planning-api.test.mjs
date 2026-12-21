/* The meal planning's routes (#715, phase 2): the page reads the plan with the timers' view (right to read), shifts it, ends
   a step or cancels it with the right to write; a member with nothing is refused by the one gate. The clock is the test's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';

test('the page reads the plan with the timers, shifts it, ends a step, cancels it; rights by the one gate; the thread says what starts', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-plan-api-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'kitchen', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT] }));
    const clock = { t: Date.parse('2026-12-21T18:00:00Z') };
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, KID, AUNT], publicOrigin: 'https://clav.example.com', timersNow: () => clock.t, timersEveryMs: 3_600_000, timersPollMs: 4000 });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: 'https://clav.example.com', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const view = async (who) => (await as(who, '/api/conversations/kitchen/timers')).json();
    const planner = server.timers.planner;
    assert.ok(planner, 'the planning is made with the book');
    assert.equal('plan' in await view(ADMIN), false, 'no plan: the view is the timers\' alone');
    planner.start('kitchen', { name: 'Dîner', minutesFromNow: 60, steps: [{ name: 'Four', seconds: 1800 }, { name: 'Pâtes', seconds: 720 }] });
    const seen = await view(ADMIN);
    assert.equal(seen.plan.name, 'Dîner');
    assert.deepEqual(seen.plan.steps.map((s) => [s.name, s.state]), [['Four', 'waiting'], ['Pâtes', 'waiting']]);
    assert.equal(seen.plan.target, clock.t + 3_600_000);
    assert.equal(seen.now, clock.t);
    /* rights */
    assert.equal((await as(KID, '/api/conversations/kitchen/timers')).status, 403);
    assert.equal((await as(KID, '/api/conversations/kitchen/plan/delay', { seconds: 300 })).status, 403);
    assert.equal((await as(ADMIN, `/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'kitchen', chat: 'write' })).status, 200);
    assert.equal((await as(AUNT, '/api/conversations/kitchen/plan/cancel', {})).status, 403);
    assert.equal((await as(ADMIN, '/api/conversations/nowhere/plan/delay', { seconds: 300 })).status, 404);
    /* the hour comes: the steps start (by the book's tick), the page sees them as running with their timers */
    clock.t += 30 * 60_000; server.timers.tick();
    const mid = await view(KID);
    assert.deepEqual(mid.plan.steps.map((s) => s.state), ['running', 'waiting']);
    assert.equal(mid.timers.find((x) => x.step === '1').name, 'Four');
    /* a delay: all of it, by the tap's five minutes; a body without a number is the five minutes too */
    const later = await (await as(KID, '/api/conversations/kitchen/plan/delay', { seconds: 300 })).json();
    assert.equal(later.plan.delayMs, 300_000);
    assert.equal(later.plan.steps[1].shiftMs, 300_000);
    assert.equal(later.timers.find((x) => x.step === '1').endsAt, Date.parse('2026-12-21T19:05:00Z'), 'its timer moves too');
    assert.equal((await (await as(KID, '/api/conversations/kitchen/plan/delay', {})).json()).plan.delayMs, 600_000);
    assert.equal((await (await as(KID, '/api/conversations/kitchen/plan/delay', { seconds: 99999 })).json()).plan.delayMs, 600_000 + 3600_000, 'a tap moves an hour at most');
    assert.equal((await as(KID, '/api/conversations/kitchen/plan/delay', { seconds: 60, step: 'riz' })).status, 404);
    /* done by hand */
    const done = await (await as(KID, '/api/conversations/kitchen/plan/done', { step: '1' })).json();
    assert.deepEqual(done.plan.steps.map((s) => s.state), ['done', 'late']);
    assert.equal(done.timers.some((x) => x.step === '1'), false, 'its timer stopped');
    assert.equal((await as(KID, '/api/conversations/kitchen/plan/done', { step: '1' })).status, 409);
    /* cancelled: the plan leaves the view */
    const gone = await (await as(KID, '/api/conversations/kitchen/plan/cancel', {})).json();
    assert.equal('plan' in gone, false);
    assert.equal((await as(KID, '/api/conversations/kitchen/plan/cancel', {})).status, 404);
});
