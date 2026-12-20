/* THE VM MANAGER, WATCHED (server/vmwatch.mjs): said when it does not answer;
   its daemon restarted once when stuck for minutes, never in a loop. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VmWatch } from '../server/vmwatch.mjs';

function bench({ answers = true, hour = 3, mode, items = new Map() } = {}) {
    const calls = []; const told = []; const backs = [];
    let clock = Date.parse('2026-10-19T12:00:00Z');
    const host = { answers, revive: 0, hour };
    const store = { get: (n) => (items.has(n) ? { ...items.get(n) } : undefined), put: (x) => { items.set(x.name, { ...x }); }, remove: (n) => { items.delete(n); } };
    const run = async (argv) => {
        calls.push(argv.join(' '));
        if (argv[1] === 'ping') return host.answers ? { code: 0, stdout: host.csv ?? '' } : { code: 124, stderr: 'timed out' };
        if (argv[1] === 'start') return { code: host.noStart ? 1 : 0, stderr: 'no' };
        if (argv[1] === 'exec') { host.asked = (host.asked ?? 0) + 1; return { code: host.ghost?.includes(argv[2]) ? 1 : 0, stderr: 'no route' }; }
        if (argv[1] === 'halt') { host.ghost = (host.ghost ?? []).filter((n) => n !== argv[2]); return { code: 0 }; }
        if (argv[1] === 'revive') { host.revive += 1; if (argv[2] === 'hard') host.hard = (host.hard ?? 0) + 1; if (!host.stayMute) host.answers = true; return { code: 0 }; }
        return { code: 64 };
    };
    const w = new VmWatch({ wait: async () => {}, run, store, now: () => clock, hour: () => host.hour, log: () => {}, alert: (p) => told.push(p), back: () => backs.push(clock) });
    if (mode) w.setMode(mode);
    return { w, calls, host, told, backs, items, later: (min) => { clock += min * 60_000; } };
}

test('the VM manager answers: nothing done, nothing said', async () => {
    const b = bench();
    assert.equal(await b.w.look(), 'ok');
    assert.equal(b.w.ok, true);
    assert.deepEqual(b.calls, ['vm ping']);
    assert.equal(b.w.mode(), 'night', 'the default');
});

test('hung at night (the default): its daemon restarted, recorded, the owner told; mute again, tried again every 10 minutes, by force, up to six times in hours, then rarely (25-11)', async () => {
    const b = bench({ answers: false, hour: 3 });
    assert.equal(await b.w.look(), 'down');
    assert.equal(b.w.ok, false, 'the pages are told');
    b.later(1);
    assert.equal(await b.w.look(), 'down', 'one minute: not yet (a restart drops every terminal)');
    b.later(1);
    assert.equal(await b.w.look(), 'revived');
    assert.equal(b.host.revive, 1);
    assert.match(b.w.last().why, /did not answer for 2 minutes/);
    assert.deepEqual([b.w.last().result, b.w.last().by], ['done', 'server']);
    assert.deepEqual(b.told.map((x) => x.title), ['The machines answer again']);
    assert.equal(await b.w.look(), 'ok');
    /* Mute again: not before 10 minutes after the last try, then by force; six tries, then once in hours. */
    b.host.answers = false; b.host.stayMute = true;
    await b.w.look(); b.later(3);
    assert.equal(await b.w.look(), 'down; restarted already', 'three minutes after the last try');
    b.later(7);
    assert.equal(await b.w.look(), 'revived');
    assert.equal(b.host.revive, 2); assert.equal(b.host.hard, 1, 'by force from the second try');
    assert.match(b.told.at(-1).title, /still cannot be reached/);
    for (let n = 3; n <= 6; n += 1) { b.later(8); await b.w.look(); b.later(2); await b.w.look(); assert.equal(b.host.revive, n, `try ${n}`); }
    b.later(8); await b.w.look(); b.later(2);
    assert.equal(await b.w.look(), 'down; restarted already', 'six tries: then rarely');
    b.later(6 * 60);
    assert.equal(await b.w.look(), 'revived');
    assert.equal(b.host.revive, 7);
});


test('hung by day (night): its owner asked once, with the way to do it; restarted by hand, confirmed in the page', async () => {
    const b = bench({ answers: false, hour: 14 });
    await b.w.look(); b.later(2);
    assert.equal(await b.w.look(), 'asked');
    assert.equal(b.host.revive, 0, 'never by itself by day');
    assert.equal(b.told[0].title, 'The machine manager is stuck');
    assert.equal(b.told[0].url, '/?open=settings&at=machines');
    b.later(5);
    assert.equal(await b.w.look(), 'down; asked already', 'asked once a hang');
    assert.equal(b.told.length, 1);
    assert.ok(b.w.about().asked, 'the page shows it waits for its owner');
    const about = await b.w.revive();
    assert.equal(b.host.revive, 1);
    assert.deepEqual([about.last.by, about.last.result, about.asked], ['owner', 'done', null]);
    assert.equal(await b.w.look(), 'ok');
    /* By hand, it is the owner's call: again at once if asked. */
    await b.w.revive();
    assert.equal(b.host.revive, 2);
});

test('per setting: always restarts by day; ask never by itself, even at night; anything else refused', async () => {
    const a = bench({ answers: false, hour: 14, mode: 'always' });
    await a.w.look(); a.later(2);
    assert.equal(await a.w.look(), 'revived');
    const n = bench({ answers: false, hour: 3, mode: 'ask' });
    await n.w.look(); n.later(2);
    assert.equal(await n.w.look(), 'asked');
    assert.equal(n.host.revive, 0);
    assert.throws(() => n.w.setMode('sometimes'), /night, always or ask/);
    assert.equal(n.w.mode(), 'ask');
});

const CSV = (a, b, c) => `Name,State,IPv4,Release\nclv-a,${a},,x\nclv-b,${b},,x\nclv-c,${c},,x\n`;

test('back after a cut: the machines that ran and were left suspended are started again, one asleep before stays asleep', async () => {
    const b = bench();
    b.host.csv = CSV('Running', 'Suspended', 'Running');
    await b.w.look();
    b.host.answers = false; await b.w.look();
    b.host.answers = true; b.host.csv = CSV('Suspended', 'Suspended', 'Running');
    await b.w.look();
    assert.ok(b.calls.includes('vm start clv-a'));
    assert.ok(!b.calls.includes('vm start clv-b') && !b.calls.includes('vm start clv-c'));
});

test('a machine put to sleep with the manager answering is left asleep', async () => {
    const b = bench();
    b.host.csv = CSV('Running', 'Running', 'Running'); await b.w.look();
    b.host.csv = CSV('Suspended', 'Running', 'Running'); await b.w.look();
    assert.ok(!b.calls.some((c) => c.startsWith('vm start')));
});

test('one that cannot be started again: its owner is told', async () => {
    const b = bench();
    b.host.csv = CSV('Running', 'Running', 'Running'); await b.w.look();
    b.host.answers = false; await b.w.look();
    b.host.answers = true; b.host.noStart = true; b.host.csv = CSV('Suspended', 'Running', 'Running');
    await b.w.look();
    assert.ok(b.told.some((p) => /still down/i.test(p.title)));
});

test('« Running » but its process is gone, after a cut: asked for a while, then stopped for sure and started; one that answers is left alone', async () => {
    const b = bench();
    b.host.csv = CSV('Running', 'Running', 'Suspended'); await b.w.look();
    b.host.answers = false; await b.w.look();
    b.host.answers = true; b.host.ghost = ['clv-a'];
    await b.w.look();
    assert.ok(b.calls.includes('vm halt clv-a force kill'));
    assert.ok(b.calls.indexOf('vm halt clv-a force kill') < b.calls.indexOf('vm start clv-a'));
    assert.ok(!b.calls.some((c) => c.includes('halt clv-b') || c.includes('start clv-b')), 'it answers');
    assert.ok(!b.calls.some((c) => c.includes('clv-c')), 'asleep before: not touched');
    assert.equal(b.calls.filter((c) => c === 'vm exec clv-a -- true').length, 5);
});

test('no cut: a machine is never asked, stopped or started by this', async () => {
    const b = bench();
    b.host.csv = CSV('Running', 'Running', 'Running'); await b.w.look(); await b.w.look();
    assert.deepEqual([...new Set(b.calls)], ['vm ping']);
});

test('while Multipass is updated on purpose: not asked, not restarted, nothing brought back; after, as before', async () => {
    let paused = false; const calls = [];
    const items = new Map();
    const store = { get: (n) => items.get(n), put: (x) => items.set(x.name, x), remove: (n) => items.delete(n) };
    const run = async (argv) => { calls.push(argv.join(' ')); return { code: 124, stderr: 'timed out' }; };
    let clock = Date.parse('2026-11-24T02:00:00Z');
    const w = new VmWatch({ run, store, now: () => clock, hour: () => 2, log: () => {}, alert: () => {}, wait: async () => {}, paused: () => paused });
    paused = true;
    for (let i = 0; i < 8; i += 1) { assert.equal(await w.look(), 'paused'); clock += 60_000; }
    assert.deepEqual(calls, []);
    paused = false;
    assert.equal(await w.look(), 'down', 'its time starts when the update is over');
    assert.ok(!calls.includes('vm revive'));
});

/* #685 (test-c next.180): its daemon restarted boots the machines again behind the server's back; the conversations
   are told, once, when it answers again -- each next opening is then done as after a start. */
test('back after a cut: the conversations are told once; an answer with no cut before tells nothing', async () => {
    const b = bench();
    await b.w.look(); await b.w.look();
    assert.equal(b.backs.length, 0);
    b.host.answers = false; await b.w.look();
    b.host.answers = true; await b.w.look(); await b.w.look();
    assert.equal(b.backs.length, 1);
});

/* #685: a restart begun by a run of this server that was itself stopped meanwhile (an update) never ended: its record
   has no result. It is not a try to wait 10 minutes after: the next run tries again as soon as it is stuck, by force. */
test('a restart cut short by a restart of this server is not waited after: tried again once stuck, by force', async () => {
    const items = new Map([['revive', { name: 'revive', at: '2026-10-19T11:55:00.000Z', why: 'mute', result: null, by: 'server', tries: 1 }]]);
    const b = bench({ answers: false, hour: 3, items });
    assert.equal(await b.w.look(), 'down');
    b.later(2);
    assert.equal(await b.w.look(), 'revived');
    assert.equal(b.host.hard, 1, 'by force: the one before did not bring it back');
    assert.equal(b.items.get('revive').tries, 2);
});
