/* TWO LEVELS (19-12, the owner): a machine short of memory or room is told to its AI EARLY (it cleans up, most of the
   time that is enough); its person is called (the banner, « Needs you ») only at a HIGHER level -- the AI could not
   fix it, or it is nearly full. No delay: two percentages. Two readings in a row, re-armed 5 points lower; a work
   folder FULL is said at once. Programs stopped for lack of memory: the AI each time, the person at 3 in 24 h.
   server/health.mjs (the person's), server/healthdocket.mjs (the AI's), server/healthreact.mjs (the owner's own
   reaction: at the AI's level). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, ALERTS } from '../server/health.mjs';
import { HealthDocket } from '../server/healthdocket.mjs';
import { HealthReact } from '../server/healthreact.mjs';

/* A machine that runs and answered: its disk, its kept work folder, its memory, each this % used. */
const look = ({ disk = 50, work = 50, mem = 30, oom } = {}) => ({
    state: 'Running', answering: true,
    disks: { '/': { availableMb: 10000 - disk * 100, sizeMb: 10000 }, '/work': { availableMb: 10000 - work * 100, sizeMb: 10000, own: true } },
    memory: { totalMb: 10000, availableMb: 10000 - mem * 100 },
    ...(oom === undefined ? {} : { oomKinds: { machine: oom, limit: 0 } }),
});
/* Looks one after another, as health.mjs keeps them: each judged with the one before. */
const looks = (list, now = () => 0) => { let before = null; for (const r of list) before = { ...r, ...judge(r, before, now()) }; return before; };
const calls = (kept) => kept.problems.filter((p) => p.level === 'warn' || p.level === 'bad');

test('the numbers: the AI lower, the person higher', () => {
    assert.deepEqual(ALERTS.memory, { ai: [85, 92], person: 90 });
    assert.deepEqual(ALERTS.disk, { ai: [80, 90], person: 90 });
    assert.deepEqual(ALERTS.work, { ai: [80, 90], person: 90 });
    assert.equal(ALERTS.lingerMs, 3_600_000);
    assert.deepEqual([ALERTS.oom.person, ALERTS.oom.hours, ALERTS.rearm, ALERTS.sustained], [3, 24, 5, 2]);
});

test('at the AI\'s level only: its AI is told, its person sees nothing (no banner, no Needs you)', () => {
    const at = look({ disk: 85, work: 85, mem: 88 });
    const kept = looks([at, at, at]);
    assert.deepEqual(calls(kept), [], 'nothing for the person');
    const posted = []; const kept2 = new Map();
    const hd = new HealthDocket({ store: { get: (n) => kept2.get(n), put: (r) => kept2.set(r.name, r) }, dockets: { on: () => true, post: (n, e) => { posted.push(e); return e; } } });
    hd.judged('den', at); hd.judged('den', at);
    assert.equal(posted.length, 3, 'its AI: disk, work folder, memory');
    assert.ok(posted.some((e) => /^Disk of your machine at 85%/.test(e.text)));
    assert.ok(posted.some((e) => /^Work folder at 85%/.test(e.text)));
    assert.ok(posted.some((e) => /^Memory of your machine at 88%/.test(e.text)));
});

test('at the person\'s level: two readings in a row, then said until 5 points under it; a full work folder at once', () => {
    assert.deepEqual(calls(looks([look({ mem: 98 })])), [], 'one reading: a peak, not news');
    let kept = looks([look({ mem: 98 }), look({ mem: 98 })]);
    assert.deepEqual(calls(kept).map((p) => p.key), ['memory-low']);
    kept = { ...look({ mem: 88 }), ...judge(look({ mem: 88 }), kept, 0) };
    assert.deepEqual(calls(kept).map((p) => p.key), ['memory-low'], 'still: not 5 points under');
    kept = { ...look({ mem: 84 }), ...judge(look({ mem: 84 }), kept, 0) };
    assert.deepEqual(calls(kept), [], 'gone by itself');
    assert.deepEqual(calls(looks([look({ disk: 91 }), look({ disk: 91 })])).map((p) => p.key), ['disk:/'], '91 %: shown at once');
    assert.deepEqual(calls(looks([look({ disk: 89 }), look({ disk: 89 })])), [], 'disk 89 %: its AI only');
    assert.deepEqual(calls(looks([look({ work: 91 }), look({ work: 91 })])).map((p) => p.key), ['work-low']);
    assert.deepEqual(calls(looks([look({ work: 89 }), look({ work: 89 })])), [], 'work folder 89 %: its AI only');
    const full = { ...look(), disks: { ...look().disks, '/work': { availableMb: 10, sizeMb: 10000, own: true } } };
    assert.deepEqual(calls(looks([full])).map((p) => [p.key, p.level]), [['work-full', 'bad']], 'full: at once');
});

test('the banner says it in the reader\'s words, short, calm', () => {
    const kept = looks([look({ disk: 96, mem: 98 }), look({ disk: 96, mem: 98 })]);
    const said = Object.fromEntries(calls(kept).map((p) => [p.key, p.say]));
    assert.deepEqual(said['memory-low'], { k: 'health-memory-high', v: { pct: 98 }, t: 'Memory at 98%.' });
    assert.deepEqual(said['disk:/'], { k: 'health-disk-high', v: { pct: 96 }, t: 'Disk at 96%.' });
});

test('programs stopped for lack of memory: the AI each time; the person at 3 in 24 hours, never with an oom key it ignores', () => {
    let at = 0; const now = () => at;
    let kept = looks([look({ oom: 0 }), look({ oom: 1 })], now);
    assert.deepEqual(calls(kept), [], 'once: its AI only');
    assert.ok(kept.problems.every((p) => !/^oom/.test(p.key) || p.level === 'info'));
    at += 3_600_000; kept = { ...look({ oom: 2 }), ...judge(look({ oom: 2 }), kept, at) };
    assert.deepEqual(calls(kept), []);
    at += 3_600_000; kept = { ...look({ oom: 3 }), ...judge(look({ oom: 3 }), kept, at) };
    assert.deepEqual(calls(kept).map((p) => [p.key, p.level]), [['oom-machine', 'warn']], '3 in 24 h: its person');
    at += 25 * 3_600_000; kept = { ...look({ oom: 3 }), ...judge(look({ oom: 3 }), kept, at) };
    assert.deepEqual(calls(kept), [], 'a day without one: gone');
});

test('the owner\'s own reaction comes at the AI\'s level, not the banner\'s', async () => {
    const said = []; const kept = new Map();
    const r = new HealthReact({ store: { get: (n) => kept.get(n), put: (x) => kept.set(x.name, x) }, say: async (n, line) => { said.push(line); return true; }, exec: async () => ({ code: 0 }), isAgent: () => true, event: () => {} });
    r.set('den', { on: true });
    const record = looks([look({ disk: 85 }), look({ disk: 85 })]);
    assert.deepEqual(calls(record), [], 'the person: nothing');
    await r.judged('den', record);
    assert.equal(said.length, 1, 'its agent told at 85 %');
    assert.match(said[0], /Its disk is 85% full/);
});

/* QUIET (#710, 21-12, the owner): at its AI's first level its person sees nothing at first; only when it LASTS an hour
   unsettled, or from 90 %. Settled (back under the level), one calm line with both numbers. */
test('its AI\'s level alone: nothing for the person for an hour; then, if it lasts, one calm problem; a severe one stays at once', () => {
    let at = 0; const now = () => at;
    let kept = looks([look({ disk: 81 }), look({ disk: 81 })], now);
    assert.deepEqual(calls(kept), [], 'at 81 %: its AI only');
    assert.equal(kept.early.length, 1);
    at = 59 * 60_000; kept = { ...look({ disk: 82 }), ...judge(look({ disk: 82 }), kept, at) };
    assert.deepEqual(calls(kept), [], '59 minutes: still nothing');
    at = 61 * 60_000; kept = { ...look({ disk: 82 }), ...judge(look({ disk: 82 }), kept, at) };
    assert.deepEqual(calls(kept).map((p) => [p.key, p.level, p.say.v]), [['disk:/', 'warn', { pct: 82 }]], 'an hour, not settled');
    /* Memory and the work folder alike. */
    for (const what of ['mem', 'work']) {
        let t = 0; let k = looks([look({ [what]: 86 }), look({ [what]: 86 })], () => t);
        t = 3_600_000; k = { ...look({ [what]: 86 }), ...judge(look({ [what]: 86 }), k, t) };
        assert.equal(calls(k).length, 1, what);
    }
    /* Settled meanwhile: the hour starts again at the next time. */
    let t2 = 0; let k2 = looks([look({ disk: 81 }), look({ disk: 81 })], () => t2);
    t2 = 40 * 60_000; k2 = { ...look({ disk: 70 }), ...judge(look({ disk: 70 }), k2, t2) };
    t2 = 50 * 60_000; k2 = { ...look({ disk: 81 }), ...judge(look({ disk: 81 }), k2, t2) };
    k2 = { ...look({ disk: 81 }), ...judge(look({ disk: 81 }), k2, t2) };
    t2 = 100 * 60_000; k2 = { ...look({ disk: 81 }), ...judge(look({ disk: 81 }), k2, t2) };
    assert.deepEqual(calls(k2), [], 'only 50 minutes since it came back');
    /* Severe: at once, whatever the clock. */
    const full = { ...look(), disks: { ...look().disks, '/work': { availableMb: 10, sizeMb: 10000, own: true } } };
    assert.deepEqual(calls(looks([full], () => 0)).map((p) => [p.key, p.level]), [['work-full', 'bad']]);
});

test('settled: back under the level, the numbers are given once; nothing when it never was said', () => {
    let kept = looks([look({ disk: 81 }), look({ disk: 83 })]);
    assert.deepEqual(kept.settled, []);
    kept = { ...look({ disk: 78 }), ...judge(look({ disk: 78 }), kept, 0) };
    assert.deepEqual(kept.settled, [], 'not yet 5 points under');
    kept = { ...look({ disk: 73 }), ...judge(look({ disk: 73 }), kept, 0) };
    assert.deepEqual(kept.settled, [{ kind: 'disk', from: 83, to: 73 }]);
    kept = { ...look({ disk: 72 }), ...judge(look({ disk: 72 }), kept, 0) };
    assert.deepEqual(kept.settled, [], 'said once');
    assert.deepEqual(looks([look({ disk: 60 }), look({ disk: 60 })]).settled, []);
});

test('the owner\'s own reaction echoes in the thread as a trace, never the red « Machine » block (#710)', async () => {
    const events = []; const kept = new Map();
    const r = new HealthReact({ store: { get: (n) => kept.get(n), put: (x) => kept.set(x.name, x) }, say: async () => true, exec: async () => ({ code: 0 }), isAgent: () => true, event: (n, l) => events.push(l) });
    r.set('den', { on: true });
    await r.judged('den', looks([look({ disk: 85 }), look({ disk: 85 })]));
    assert.deepEqual(events.map((e) => [e.kind, e.level, e.topic]), [['machine-problem', 'trace', 'Machine']]);
});
