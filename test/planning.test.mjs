/* The meal planning (#715, phase 2): « on dîne à 20 h ». Its clock is the test's (the timers' book's), its thread line and
   its box sentence are given by the test; what its AI is told, in words; its routes and its words. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Timers, TIMERS, timersConnector, toolText } from '../server/timers.mjs';
import { Planning, PLAN_TOOLS, MAX_STEPS, PLAN_KEEP_MS, parseTarget, hourWords, hourClock } from '../server/planning.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const MIN = 60_000;
const fileOf = () => join(mkdtempSync(join(tmpdir(), 'clv-plan-')), 'timers.json');
const T0 = Date.parse('2026-12-21T18:00:00Z');
const at = (hhmm) => Date.parse(`2026-12-21T${hhmm}:00Z`);
function bench(extra = {}) {
    const clock = extra.clock ?? { t: T0 };
    const said = []; const spoken = []; const rang = [];
    const timers = new Timers({ file: extra.file ?? '', now: () => clock.t, lang: () => extra.lang ?? 'fr', say: (c, text) => said.push([c, text]), ring: async (c, call) => { rang.push([c, call.name]); return { ok: true }; }, ...(extra.max ? { max: extra.max } : {}) });
    const plan = new Planning(timers, { zone: 'UTC', say: (c, text) => said.push([c, text]), announce: async (c, call) => { spoken.push([c, call.text]); } });
    const advance = async (ms) => { clock.t += ms; timers.tick(); await new Promise((r) => setImmediate(r)); };
    const to = async (hhmm) => { clock.t = at(hhmm); timers.tick(); await new Promise((r) => setImmediate(r)); };
    return { clock, said, spoken, rang, timers, plan, advance, to };
}
const DINNER = [{ name: 'Préparer', seconds: 600 }, { name: 'Sauce', seconds: 1200 }, { name: 'Four', seconds: 1800 }, { name: 'Pâtes', seconds: 720 }];
const starts = (b) => Object.fromEntries(b.plan.view('cuisine').steps.map((s) => [s.name, hourClock(s.startAt, 'UTC')]));

test('hours: written as people write them, in the zone of the place; a bare hour already gone is tomorrow\'s', () => {
    for (const [text, want] of [['20:00', '2026-12-21T20:00'], ['20h', '2026-12-21T20:00'], ['20 h 30', '2026-12-21T20:30'], ['8pm', '2026-12-21T20:00'], ['8:30 pm', '2026-12-21T20:30'], ['20.15', '2026-12-21T20:15'], ['20', '2026-12-21T20:00'], ['19h48', '2026-12-21T19:48'], ['12am', '2026-12-22T00:00'], ['6:00', '2026-12-22T06:00'], ['2026-12-22T19:30', '2026-12-22T19:30']]) {
        assert.equal(new Date(parseTarget(text, T0, 'UTC')).toISOString().slice(0, 16), want, text);
    }
    assert.equal(parseTarget('2026-12-21T20:00:00Z', T0, ''), at('20:00'));
    assert.equal(parseTarget('2026-12-21T20:00+01:00', T0, ''), at('19:00'));
    /* a zone with a different offset */
    assert.equal(parseTarget('20:00', T0, 'Asia/Tokyo'), Date.parse('2026-12-22T11:00:00Z'));
    assert.equal(parseTarget('2026-07-01T20:00', T0, 'Europe/Paris'), Date.parse('2026-07-01T18:00:00Z'), 'summer time');
    for (const bad of ['', 'dîner', '25:00', '20:75', '13pm', '0am', 'soon']) assert.throws(() => parseTarget(bad, T0, 'UTC'), (e) => e.status === 400, bad);
    assert.equal(hourWords(at('19:48'), 'fr', 'UTC'), '19 h 48');
    assert.equal(hourWords(at('20:00'), 'fr', 'UTC'), '20 h');
    assert.equal(hourWords(at('20:05'), 'fr', 'UTC'), '20 h 05');
    assert.equal(hourWords(at('19:48'), 'en', 'UTC'), '7:48 pm');
    assert.equal(hourWords(at('20:00'), 'en', 'UTC'), '8 pm');
    assert.equal(hourWords(at('00:10'), 'en', 'UTC'), '12:10 am');
    assert.equal(hourClock(at('08:05'), 'UTC'), '08:05');
});

test('backward: everything ends together at the hour, each step starts at the hour that makes it so (side by side)', () => {
    const b = bench();
    const r = b.plan.start('cuisine', { name: 'dîner', targetTime: '20:00', steps: DINNER });
    assert.equal(r.moved, false);
    assert.deepEqual(starts(b), { Préparer: '19:50', Sauce: '19:40', Four: '19:30', Pâtes: '19:48' });
    const v = b.plan.view('cuisine');
    assert.equal(v.name, 'Dîner'); assert.equal(v.mode, 'backward'); assert.equal(v.clock, '20:00'); assert.equal(v.delayMs, 0);
    assert.ok(v.steps.every((s) => s.endsAt === at('20:00') && s.state === 'waiting' && !s.late));
    assert.deepEqual(v.steps.map((s) => s.id), ['1', '2', '3', '4']);
    const text = b.plan.startedText('cuisine', r);
    assert.match(text, /^Dîner à 20 h : tout finit ensemble\.$/m);
    assert.match(text, /^Pâtes : démarre à 19 h 48, douze minutes\.$/m);
    assert.match(text, /^Four : démarre à 19 h 30, trente minutes\.$/m);
    assert.ok(text.indexOf('Four :') < text.indexOf('Sauce :') && text.indexOf('Sauce :') < text.indexOf('Pâtes :'), 'told in the order they start');
    assert.match(text, /Les minuteurs partent tout seuls\./);
    assert.equal(b.timers.list('cuisine').length, 0, 'nothing starts before its hour');
});

test('series: one after the other in the order given, the last one ending at the hour', () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER, mode: 'series' });
    assert.deepEqual(starts(b), { Préparer: '18:48', Sauce: '18:58', Four: '19:18', Pâtes: '19:48' });
    const v = b.plan.view('cuisine');
    assert.deepEqual(v.steps.map((s) => hourClock(s.endsAt, 'UTC')), ['18:58', '19:18', '19:48', '20:00']);
    assert.match(b.plan.startedText('cuisine', { plan: v, moved: false }), /s'enchaînent/);
});

test('too late for the hour: the earliest hour that works is taken and said, nothing starts in the past', () => {
    const b = bench();
    b.clock.t = at('19:50');
    const r = b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    assert.equal(r.moved, true);
    assert.equal(r.plan.target, at('19:50') + 30 * MIN, 'the longest step (the oven) says when');
    assert.match(b.plan.startedText('cuisine', r), /^Trop tard pour 20 h : au plus tôt 20 h 20\.$/m);
    assert.deepEqual(b.timers.list('cuisine').map((t) => t.name), ['Four'], 'the oven starts now');
    assert.match(b.plan.startedText('cuisine', r), /^Four : en cours, il reste trente minutes\.$/m);
    const s = bench(); s.clock.t = at('19:00');
    const q = s.plan.start('cuisine', { name: 'Dîner', targetTime: '19:30', steps: DINNER, mode: 'series' });
    assert.equal(q.plan.target, at('19:00') + 72 * MIN, 'in a row: all of them');
    assert.equal(q.plan.steps[0].state, 'running');
});

test('minutes_from_now, and names: a step without a name is numbered, English words', () => {
    const b = bench({ lang: 'en' });
    const r = b.plan.start('kitchen', { minutesFromNow: 45, steps: [{ seconds: 600 }, { name: 'oven', seconds: 1200 }] });
    assert.equal(r.plan.target, T0 + 45 * MIN);
    assert.equal(r.plan.name, 'Meal');
    assert.deepEqual(r.plan.steps.map((s) => s.name), ['Step 1', 'Oven']);
    const text = b.plan.startedText('kitchen', r);
    assert.match(text, /^Meal at 6:45 pm: everything ends together\.$/m);
    assert.match(text, /^Oven: starts at 6:25 pm, twenty minutes\.$/m);
    assert.match(text, /^Step 1: starts at 6:35 pm, ten minutes\.$/m);
});

test('the steps start by themselves: a timer named for the step, labelled with its id; a line in the thread and a sentence on the box; side by side', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:29');
    assert.equal(b.timers.list('cuisine').length, 0);
    await b.to('19:30');
    assert.deepEqual(b.timers.list('cuisine').map((t) => [t.name, t.step, t.seconds]), [['Four', '3', 1800]]);
    assert.deepEqual(b.said, [['cuisine', 'Maintenant : four.']]);
    assert.deepEqual(b.spoken, [['cuisine', 'Maintenant : four.']]);
    await b.to('19:40'); await b.to('19:48');
    assert.deepEqual(b.timers.list('cuisine').map((t) => t.name).sort(), ['Four', 'Pâtes', 'Sauce'], 'the oven and the pasta at once');
    assert.deepEqual(b.said.map((x) => x[1]), ['Maintenant : four.', 'Maintenant : sauce.', 'Maintenant : pâtes.']);
    const v = b.plan.view('cuisine');
    assert.deepEqual(v.steps.map((s) => s.state), ['waiting', 'running', 'running', 'running']);
    assert.ok(v.steps[1].remainingMs > 0 && v.steps[1].timerId);
    assert.deepEqual(b.plan.stepTimers('cuisine').length, 3);
    await b.to('19:50');
    assert.equal(b.plan.view('cuisine').steps[0].state, 'running');
    /* at the hour the four timers ring, the steps are done, the plan too */
    await b.to('20:00');
    assert.deepEqual(b.rang.map((r) => r[1]).sort(), ['Four', 'Pâtes', 'Préparer', 'Sauce'].sort());
    const end = b.plan.view('cuisine');
    assert.equal(end.state, 'done');
    assert.ok(end.steps.every((s) => s.state === 'done'));
    assert.equal(b.said.at(-1)[1], 'Dîner : tout est prêt.');
    /* it goes from the page a while after, a new one may be made at once */
    assert.equal(b.plan.start('cuisine', { name: 'Dessert', minutesFromNow: 10, steps: [{ name: 'Gâteau', seconds: 600 }] }).plan.name, 'Dessert');
    b.plan.cancel('cuisine');
    await b.advance(1000);
    assert.equal(b.plan.view('cuisine'), null);
});

test('a finished planning goes from the page after a while', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Thé', minutesFromNow: 1, steps: [{ name: 'Thé', seconds: 60 }] });
    await b.advance(1000);
    await b.advance(60_000);
    assert.equal(b.plan.view('cuisine').state, 'done');
    await b.advance(PLAN_KEEP_MS - 5000);
    assert.equal(b.plan.view('cuisine').state, 'done');
    await b.advance(10_000);
    assert.equal(b.plan.view('cuisine'), null);
    assert.equal(b.plan.start('cuisine', { name: 'Autre', minutesFromNow: 5, steps: [{ name: 'a', seconds: 60 }] }).plan.name, 'Autre');
});

test('a delay of all: what has not started and the hour of the meal move, a running timer is lengthened with them', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:35');                                   // the oven runs (19:30 to 20:00), the sauce too (19:40: not yet)
    const r = b.plan.delay('cuisine', { seconds: 300 });
    assert.equal(r.plan.target, at('20:05')); assert.equal(r.plan.delayMs, 5 * MIN); assert.equal(r.plan.clock, '20:05');
    assert.deepEqual(starts(b), { Préparer: '19:55', Sauce: '19:45', Four: '19:30', Pâtes: '19:53' }, 'the running one keeps its start');
    assert.equal(b.timers.list('cuisine')[0].endsAt, at('20:05'), 'its timer is lengthened');
    const steps = r.plan.steps;
    assert.deepEqual(steps.map((s) => [s.state, s.late]), [['late', true], ['late', true], ['running', true], ['late', true]], 'what moved is marked');
    assert.equal(b.plan.showText('cuisine').split('\n')[0], 'Dîner à 20 h 05, retard de cinq minutes.');
    assert.equal(b.plan.text('cuisine', 'plan_delay', { seconds: 300 }), 'Dîner : retard de cinq minutes, repas à 20 h 10.');
    /* earlier */
    assert.equal(b.plan.text('cuisine', 'plan_delay', { seconds: -600 }), 'Dîner : avance de dix minutes, repas à 20 h.');
    assert.equal(b.plan.view('cuisine').delayMs, 0);
    assert.ok(b.plan.view('cuisine').steps.every((s) => !s.late));
});

test('a delay of one step: it is lengthened (its timer too), the others still to start follow it, the meal moves; in series, only those after it', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:35');
    const r = b.plan.delay('cuisine', { seconds: 300, step: 'four' });
    assert.equal(r.step, 'Four');
    assert.equal(r.plan.target, at('20:05'));
    const four = r.plan.steps[2];
    assert.equal(four.endsAt, at('20:05')); assert.equal(four.seconds, 2100);
    assert.deepEqual(starts(b), { Préparer: '19:55', Sauce: '19:45', Four: '19:30', Pâtes: '19:53' });
    assert.equal(b.timers.list('cuisine')[0].endsAt, at('20:05'));
    assert.equal(b.plan.text('cuisine', 'plan_delay', { seconds: 60, step: '3' }), 'Four : prolongé de une minute, repas à 20 h 06.');
    /* a waiting step lengthened keeps its start, the others move */
    const s = bench();
    s.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    s.plan.delay('cuisine', { seconds: 600, step: 'pates' });
    assert.deepEqual(starts(s), { Préparer: '20:00', Sauce: '19:50', Four: '19:40', Pâtes: '19:48' });
    /* series: the earlier ones stay, the later ones follow */
    const q = bench();
    q.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER, mode: 'series' });
    q.plan.delay('cuisine', { seconds: 300, step: 'sauce' });
    assert.deepEqual(starts(q), { Préparer: '18:48', Sauce: '18:58', Four: '19:23', Pâtes: '19:53' });
    assert.equal(q.plan.view('cuisine').target, at('20:05'));
});

test('a timer lengthened by hand (the AI\'s timer_extend) is followed: the step, the following ones, the meal', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:35');
    b.timers.extend('cuisine', 'four', 120);
    await b.advance(1000);
    const v = b.plan.view('cuisine');
    assert.equal(v.steps[2].endsAt, at('20:02')); assert.equal(v.target, at('20:02'));
    assert.deepEqual(starts(b), { Préparer: '19:52', Sauce: '19:42', Four: '19:30', Pâtes: '19:50' });
    assert.equal(b.timers.list('cuisine').length, 1, 'no second timer');
});

test('a step done by hand: its timer stops (silently), the plan goes on; a step not started can be done too', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:41');                                   // the oven and the sauce run
    assert.equal(b.plan.text('cuisine', 'plan_done', { step: 'sauce' }), 'Sauce : fait.');
    const v = b.plan.view('cuisine');
    assert.deepEqual(v.steps.map((s) => s.state), ['waiting', 'done', 'running', 'waiting']);
    assert.deepEqual(b.timers.list('cuisine').map((t) => t.name), ['Four']);
    assert.equal(b.timers.list('cuisine', { all: true }).find((t) => t.name === 'Sauce').state, 'stopped');
    assert.equal(b.rang.length, 0, 'it did not ring');
    assert.throws(() => b.plan.done('cuisine', 'sauce'), (e) => e.status === 409 && /déjà faite/.test(e.message));
    assert.throws(() => b.plan.delay('cuisine', { seconds: 60, step: 'sauce' }), (e) => e.status === 409);
    b.plan.done('cuisine', 'preparer');
    assert.equal(b.plan.view('cuisine').steps[0].state, 'done');
    await b.to('19:55');
    assert.equal(b.plan.view('cuisine').steps[0].state, 'done', 'it does not start afterwards');
    assert.equal(b.plan.showText('cuisine').includes('Préparer : fait.'), true);
    assert.throws(() => b.plan.done('cuisine', 'riz'), (e) => e.status === 404 && /Aucune étape/.test(e.message));
    assert.throws(() => b.plan.done('cuisine', ''), (e) => e.status === 409 && /Plusieurs/.test(e.message));
});

test('cancel: the planning goes, its running timers with it, what the person made himself stays', async () => {
    const b = bench();
    b.timers.start('cuisine', { name: 'Œufs', seconds: 20 * 3600 });
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:41');
    assert.equal(b.timers.list('cuisine').length, 3);
    assert.equal(b.plan.text('cuisine', 'plan_cancel', {}), 'Planning « Dîner » annulé.');
    assert.deepEqual(b.timers.list('cuisine').map((t) => t.name), ['Œufs']);
    assert.equal(b.plan.view('cuisine'), null);
    await b.to('19:55');
    assert.deepEqual(b.timers.list('cuisine').map((t) => t.name), ['Œufs'], 'nothing starts afterwards');
    assert.throws(() => b.plan.cancel('cuisine'), (e) => e.status === 404);
    assert.equal(b.plan.showText('cuisine'), 'Aucun planning en cours.');
});

test('kept on disk with the timers: a restart starts what is due with what is left of it, never twice', async () => {
    const file = fileOf();
    const clock = { t: T0 };
    const b = bench({ file, clock });
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    await b.to('19:35');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).cuisine.plan.steps.map((s) => s.state), ['waiting', 'waiting', 'running', 'waiting']);
    /* the server is down until 19:49: the sauce (19:40) and the pasta (19:48) are overdue */
    clock.t = at('19:49');
    const again = bench({ file, clock });
    assert.equal(again.plan.view('cuisine').steps[2].state, 'running', 'the running step is where it was');
    again.timers.tick(); await new Promise((r) => setImmediate(r));
    const v = again.plan.view('cuisine');
    assert.deepEqual(v.steps.map((s) => s.state), ['waiting', 'running', 'running', 'running']);
    assert.deepEqual(again.timers.list('cuisine').map((t) => [t.name, t.endsAt]).sort(), [['Four', at('20:00')], ['Pâtes', at('20:00')], ['Sauce', at('20:00')]], 'what is left of each, all ending at the hour');
    assert.equal(again.timers.list('cuisine').find((t) => t.name === 'Pâtes').seconds, 660, 'a minute gone');
    again.timers.tick();
    assert.equal(again.timers.list('cuisine').length, 3, 'not twice');
});

test('a crash between the timer and the step: the next tick takes the timer up', async () => {
    const b = bench();
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    b.clock.t = at('19:31');
    const made = b.timers.start('cuisine', { name: 'Four', seconds: 1700, step: '3' });
    b.timers.tick();
    assert.equal(b.timers.list('cuisine').length, 1);
    assert.equal(b.plan.view('cuisine').steps[2].timerId, made.id);
});

test('limits: 20 steps, a day, a number, one planning at a time, the hour within a day', () => {
    const b = bench();
    const many = (n) => Array.from({ length: n }, (_, i) => ({ name: `e${i}`, seconds: 60 }));
    assert.equal(MAX_STEPS, 20);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: many(21) }), (e) => e.status === 400 && /At most 20/.test(e.message));
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: [] }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00' }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: [{ name: 'a', seconds: 0 }] }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: [{ name: 'a', seconds: 86401 }] }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: [{ name: 'a', seconds: 'x' }] }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: many(3), mode: 'diagonal' }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { steps: many(3) }), (e) => e.status === 400 && /target_time/.test(e.message));
    assert.throws(() => b.plan.start('c', { minutesFromNow: 0, steps: many(3) }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { minutesFromNow: 1441, steps: many(3) }), (e) => e.status === 400);
    assert.throws(() => b.plan.start('c', { targetTime: '2026-12-23T20:00', steps: many(3) }), (e) => e.status === 400 && /day/.test(e.message));
    assert.throws(() => b.plan.start('c', { targetTime: '20:00', steps: Array.from({ length: 20 }, () => ({ name: 'long', seconds: 5000 })), mode: 'series' }), (e) => e.status === 400 && /day/.test(e.message));
    assert.equal(b.plan.start('c', { targetTime: '20:00', steps: many(20) }).plan.steps.length, 20);
    assert.throws(() => b.plan.start('c', { targetTime: '21:00', steps: many(2) }), (e) => e.status === 409 && /plan_cancel/.test(e.message));
    assert.throws(() => b.plan.delay('c', { seconds: 0 }), (e) => e.status === 400);
    assert.throws(() => b.plan.delay('c', { seconds: 86401 }), (e) => e.status === 400);
    assert.throws(() => b.plan.delay('c', { seconds: 'x' }), (e) => e.status === 400);
    assert.throws(() => b.plan.delay('c', { seconds: -3600 * 3, step: '1' }), (e) => e.status === 400, 'a step cannot be shortened to nothing');
    assert.throws(() => b.plan.delay('nowhere', { seconds: 60 }), (e) => e.status === 404 && /Aucun planning/.test(e.message));
    assert.throws(() => b.plan.delay('c', { seconds: 23 * 3600 }), (e) => e.status === 400, 'the meal stays within a day');
});

test('too many timers for a step to start: it waits, the thread says so once, it starts when there is room', async () => {
    const b = bench({ max: 2 });
    b.timers.start('cuisine', { name: 'a', seconds: 6000 }); b.timers.start('cuisine', { name: 'b', seconds: 6000 });
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '19:00', steps: [{ name: 'Riz', seconds: 600 }] });
    await b.to('18:50'); await b.advance(1000); await b.advance(1000);
    assert.equal(b.plan.view('cuisine').steps[0].state, 'waiting');
    assert.deepEqual(b.said.map((x) => x[1]), ['Riz : trop de minuteurs, elle attend.'], 'said once');
    b.timers.stop('cuisine', 'a');
    await b.advance(1000);
    assert.equal(b.plan.view('cuisine').steps[0].state, 'running');
});

test('English: what is told, in words', () => {
    const b = bench({ lang: 'en' });
    const r = b.plan.start('kitchen', { name: 'Dinner', targetTime: '20:00', steps: [{ name: 'Pasta', seconds: 720 }, { name: 'Oven', seconds: 1800 }] });
    assert.equal(b.plan.startedText('kitchen', r), ['Dinner at 8 pm: everything ends together.', 'Oven: starts at 7:30 pm, thirty minutes.', 'Pasta: starts at 7:48 pm, twelve minutes.', 'The timers start by themselves.'].join('\n'));
    assert.equal(b.plan.text('kitchen', 'plan_delay', { seconds: 300 }), 'Dinner: late by five minutes, meal at 8:05 pm.');
    assert.equal(b.plan.text('kitchen', 'plan_delay', { seconds: 120, step: 'oven' }), 'Oven: extended by two minutes, meal at 8:07 pm.');
    assert.equal(b.plan.text('kitchen', 'plan_done', { step: 'pasta' }), 'Pasta: done.');
    assert.equal(b.plan.text('kitchen', 'plan_show', {}).split('\n')[0], 'Dinner at 8:07 pm, seven minutes late.');
    assert.equal(b.plan.text('kitchen', 'plan_cancel', {}), 'Planning "Dinner" cancelled.');
    assert.equal(b.plan.text('kitchen', 'plan_show', {}), 'No planning running.');
    for (const sentence of b.plan.startedText('kitchen', b.plan.start('kitchen', { minutesFromNow: 30, steps: [{ name: 'x', seconds: 60 }] })).split('\n')) assert.doesNotMatch(sentence, /\b\d{3,}\b/, 'no seconds');
});

test('its AI\'s tools: on the timers\' target, the same mechanism; answers in plain words; a conversation only', async () => {
    assert.deepEqual(PLAN_TOOLS.map((x) => x.name), ['plan_start', 'plan_show', 'plan_delay', 'plan_done', 'plan_cancel']);
    for (const x of PLAN_TOOLS) { assert.ok(x.description.length > 30 && x.description.length < 460, x.name); assert.equal(x.inputSchema.type, 'object'); }
    assert.deepEqual(PLAN_TOOLS[0].inputSchema.required, ['steps']);
    assert.equal(PLAN_TOOLS[0].inputSchema.properties.steps.items.properties.seconds.type, 'number');
    assert.equal(PLAN_TOOLS.find((x) => x.name === 'plan_show').annotations.readOnlyHint, true);
    const b = bench();
    const connector = timersConnector(() => b.timers);
    assert.equal(TIMERS, 'timers');
    assert.equal((await connector.discover()).length, 13);
    const call = (agent, tool, args) => connector.run('mcp.call', {}, { tool, arguments: args }, { agent });
    const r = await call('conversation:cuisine', 'plan_start', { name: 'Dîner', target_time: '20:00', steps: [{ name: 'Pâtes', seconds: 720 }, { name: 'Four', seconds: 1800 }] });
    assert.match(r.content[0].text, /^Dîner à 20 h : tout finit ensemble\.\nFour : démarre à 19 h 30, trente minutes\.\nPâtes : démarre à 19 h 48, douze minutes\./);
    assert.match((await call('conversation:cuisine', 'plan_show', {})).content[0].text, /^Dîner à 20 h\./);
    assert.equal(toolText(b.timers, 'cuisine', 'plan_done', { step: 'four' }), 'Four : fait.');
    await assert.rejects(() => call('conversation:cuisine', 'plan_start', { target_time: '21:00', steps: [{ name: 'a', seconds: 60 }] }), /plan_cancel/);
    await assert.rejects(() => call('', 'plan_show', {}), /only a conversation/);
    assert.equal((await call('conversation:autre', 'plan_show', {})).content[0].text, 'Aucun planning en cours.', 'another conversation has none');
});

test('a conversation removed takes its planning; the page\'s view carries the plan only while there is one', () => {
    const file = fileOf();
    const b = bench({ file });
    assert.equal('plan' in b.timers.view('cuisine'), false);
    b.plan.start('cuisine', { name: 'Dîner', targetTime: '20:00', steps: DINNER });
    const v = b.timers.view('cuisine');
    assert.equal(v.plan.name, 'Dîner');
    assert.equal(v.now, T0);
    b.timers.forget('cuisine');
    assert.equal(b.plan.view('cuisine'), null);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {});
});

test('its words: every key the page asks for is in French, one short line', () => {
    const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');
    const asked = new Set([...web('planning.js').matchAll(/say\('(set-pl-[a-z-]+)'/g)].map((m) => m[1]), ...web('app.js').matchAll(/uiSaid\('(set-pl-[a-z-]+)'/g).map((m) => m[1]));
    assert.ok(asked.size >= 4, [...asked].join());
    for (const key of asked) { assert.ok(SETTINGS_WORDS_FR[key], key); assert.ok(SETTINGS_WORDS_FR[key].length <= 48, key); }
    for (const key of Object.keys(SETTINGS_WORDS_FR).filter((k) => k.startsWith('set-pl-'))) assert.ok(asked.has(key), `${key} is asked for`);
    assert.doesNotMatch(web('planning.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
    assert.equal(SETTINGS_WORDS_FR['set-pl-delay'], '+5 min');
    assert.equal(SETTINGS_WORDS_FR['set-pl-done'], 'Fait');
    const html = web('index.html');
    assert.ok(html.indexOf('/planning.js') > 0 && html.indexOf('/planning.js') < html.indexOf('/app.js'));
    assert.match(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8'), /'\/planning\.js': \['web\/planning\.js'/);
});
