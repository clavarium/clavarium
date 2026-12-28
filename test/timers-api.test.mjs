/* The timers' routes (#715): the page reads them with the right to read the conversation, adds a minute or stops one with
   the right to write in it; a member with nothing is refused by the one gate (access.mjs), a stranger's conversation is
   not even named. The clock is the test's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const ADMIN = 'admin@example.com'; const KID = 'kid@example.com'; const AUNT = 'aunt@example.com';

async function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-timers-api-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'kitchen', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [ADMIN], members: [KID, AUNT] }));
    const clock = { t: Date.parse('2026-12-21T12:00:00Z') };
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [ADMIN, KID, AUNT], publicOrigin: 'https://clav.example.com', timersNow: () => clock.t, timersEveryMs: 3_600_000, timersPollMs: 4000 });
    t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = (who, path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-email': who, origin: 'https://clav.example.com', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const give = (who, chat) => as(ADMIN, `/api/operators/${encodeURIComponent(who)}/give`, { conversation: 'kitchen', chat });
    return { dir, as, give, clock, server };
}

test('the page reads and changes a conversation\'s timers by the routes; rights by the one gate; the clock is the test\'s', async (t) => {
    const b = await bench(t);
    const view = async (who) => { const r = await b.as(who, '/api/conversations/kitchen/timers'); return { status: r.status, body: await r.json().catch(() => null) }; };
    assert.deepEqual(await view(ADMIN), { status: 200, body: { now: b.clock.t, poll: 4000, max: 20, timers: [] } });
    assert.equal((await b.as(ADMIN, '/api/conversations/nowhere/timers')).status, 404);
    assert.equal((await b.as(KID, '/api/conversations/kitchen/timers')).status, 403, 'a member with nothing: refused by the gate');
    /* made as its AI makes them (its tool), read by the routes */
    const book = b.server.timers;
    book.start('kitchen', { name: 'Pasta', seconds: 600 });
    book.start('kitchen', { name: 'Sauce', seconds: 120 });
    book.startStopwatch('kitchen', { name: 'Chrono' });
    const seen = (await view(ADMIN)).body;
    assert.deepEqual(seen.timers.map((x) => [x.id, x.name, x.type, x.state]), [['2', 'Sauce', 'timer', 'running'], ['1', 'Pasta', 'timer', 'running'], ['3', 'Chrono', 'stopwatch', 'running']]);
    assert.equal(seen.timers[0].endsAt, b.clock.t + 120_000, 'its end time is absolute: the page counts from it');
    /* a member reads with the right to read, writes with the right to write */
    assert.equal((await b.give(KID, 'write')).status, 200);
    assert.equal((await b.as(KID, '/api/conversations/kitchen/timers')).status, 200);
    assert.equal((await b.as(AUNT, '/api/conversations/kitchen/timers')).status, 403);
    assert.equal((await b.as(AUNT, '/api/conversations/kitchen/timers/2/stop', {})).status, 403);
    /* more time, a lap, a stop: each answers with the new view */
    const more = await b.as(KID, '/api/conversations/kitchen/timers/2/extend', { seconds: 60 });
    assert.equal(more.status, 200);
    assert.equal((await more.json()).timers.find((x) => x.id === '2').endsAt, b.clock.t + 180_000);
    assert.equal((await (await b.as(ADMIN, '/api/conversations/kitchen/timers/2/extend', { seconds: 99999 })).json()).timers.find((x) => x.id === '2').endsAt, b.clock.t + 180_000 + 3_600_000, 'a tap adds at most an hour');
    const lap = await b.as(ADMIN, '/api/conversations/kitchen/timers/3/lap', {});
    assert.deepEqual((await lap.json()).timers.find((x) => x.id === '3').laps, [0]);
    const stopped = await b.as(KID, '/api/conversations/kitchen/timers/1/stop', {});
    assert.deepEqual((await stopped.json()).timers.map((x) => x.id), ['2', '3']);
    assert.equal((await b.as(KID, '/api/conversations/kitchen/timers/1/stop', {})).status, 404, 'already gone');
    assert.equal((await b.as(KID, '/api/conversations/kitchen/timers/3/extend', { seconds: 60 })).status, 404, 'a stopwatch has no more time to add');
    assert.equal((await b.as(ADMIN, '/api/conversations/nowhere/timers/1/stop', {})).status, 404);
    /* ringing: the view says so, and what is silenced is gone */
    b.clock.t += 181_000 + 3_600_000; book.tick();
    assert.equal((await view(ADMIN)).body.timers[0].state, 'ringing');
    assert.equal((await (await b.as(KID, '/api/conversations/kitchen/timers/2/stop', {})).json()).timers.some((x) => x.id === '2'), false);
});
