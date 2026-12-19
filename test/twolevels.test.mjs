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
    assert.deepEqual(ALERTS.memory, { ai: [85, 92], person: 97 });
    assert.deepEqual(ALERTS.disk, { ai: [80, 90], person: 95 });
    assert.deepEqual(ALERTS.work, { ai: [80, 90], person: 97 });
    assert.deepEqual([ALERTS.oom.person, ALERTS.oom.hours, ALERTS.rearm, ALERTS.sustained], [3, 24, 5, 2]);
});

test('at the AI\'s level only: its AI is told, its person sees nothing (no banner, no Needs you)', () => {
    const at = look({ disk: 85, work: 85, mem: 90 });
    const kept = looks([at, at, at]);
    assert.deepEqual(calls(kept), [], 'nothing for the person');
    const posted = []; const kept2 = new Map();
    const hd = new HealthDocket({ store: { get: (n) => kept2.get(n), put: (r) => kept2.set(r.name, r) }, dockets: { on: () => true, post: (n, e) => { posted.push(e); return e; } } });
    hd.judged('den', at); hd.judged('den', at);
    assert.equal(posted.length, 3, 'its AI: disk, work folder, memory');
    assert.ok(posted.some((e) => /^Disk of your machine at 85%/.test(e.text)));
    assert.ok(posted.some((e) => /^Work folder at 85%/.test(e.text)));
    assert.ok(posted.some((e) => /^Memory of your machine at 90%/.test(e.text)));
});

test('at the person\'s level: two readings in a row, then said until 5 points under it; a full work folder at once', () => {
    assert.deepEqual(calls(looks([look({ mem: 98 })])), [], 'one reading: a peak, not news');
    let kept = looks([look({ mem: 98 }), look({ mem: 98 })]);
    assert.deepEqual(calls(kept).map((p) => p.key), ['memory-low']);
    kept = { ...look({ mem: 94 }), ...judge(look({ mem: 94 }), kept, 0) };
    assert.deepEqual(calls(kept).map((p) => p.key), ['memory-low'], 'still: not 5 points under');
    kept = { ...look({ mem: 91 }), ...judge(look({ mem: 91 }), kept, 0) };
    assert.deepEqual(calls(kept), [], 'gone by itself');
    assert.deepEqual(calls(looks([look({ disk: 96 }), look({ disk: 96 })])).map((p) => p.key), ['disk:/']);
    assert.deepEqual(calls(looks([look({ disk: 94 }), look({ disk: 94 })])), [], 'disk 94 %: its AI only');
    assert.deepEqual(calls(looks([look({ work: 98 }), look({ work: 98 })])).map((p) => p.key), ['work-low']);
    assert.deepEqual(calls(looks([look({ work: 96 }), look({ work: 96 })])), [], 'work folder 96 %: its AI only');
    const full = { ...look(), disks: { ...look().disks, '/work': { availableMb: 10, sizeMb: 10000, own: true } } };
    assert.deepEqual(calls(looks([full])).map((p) => [p.key, p.level]), [['work-full', 'bad']], 'full: at once');
});

test('the banner says it in the reader\'s words, short, and that the AI already tried', () => {
    const kept = looks([look({ disk: 96, mem: 98 }), look({ disk: 96, mem: 98 })]);
    const said = Object.fromEntries(calls(kept).map((p) => [p.key, p.say]));
    assert.deepEqual(said['memory-low'], { k: 'health-memory-high', t: 'Memory almost full, despite the AI.' });
    assert.deepEqual(said['disk:/'], { k: 'health-disk-high', t: 'Disk almost full, despite the AI.' });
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
