/* Timers and stopwatch (#715, phase 1): the book of a conversation, its clock simulated, its ring and its thread line
   given by the test; what its AI is told, in words. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Timers, TIMER_TOOLS, TIMERS, MAX_PER_CONVERSATION, SECONDS_MAX, RING_TRIES, RING_GAP_MS, RING_MAX_MS, KEEP_MS, spoken, normalName, timersConnector, toolText } from '../server/timers.mjs';
import { EVENT_LEVELS } from '../server/talk.mjs';

const fileOf = () => join(mkdtempSync(join(tmpdir(), 'clv-timers-')), 'timers.json');
function bench(extra = {}) {
    const clock = { t: Date.parse('2026-12-21T12:00:00Z') };
    const said = []; const rang = [];
    const answers = extra.answers ?? [];
    const timers = new Timers({
        file: extra.file ?? '', now: () => clock.t, lang: () => extra.lang ?? 'fr',
        say: (c, text) => said.push([c, text]),
        ring: async (c, call) => { rang.push([c, call.name, call.text, clock.t]); call.pressedNow = call.pressed; return answers.length ? answers.shift() : { ok: true }; },
        ...(extra.max ? { max: extra.max } : {}),
    });
    const advance = async (ms) => { clock.t += ms; timers.tick(); await new Promise((r) => setImmediate(r)); };
    return { clock, said, rang, timers, advance };
}

test('spoken: a duration in words, French and English, never in seconds', () => {
    assert.equal(spoken(750, 'fr'), 'douze minutes et trente secondes');
    assert.equal(spoken(750, 'en'), 'twelve minutes and thirty seconds');
    assert.equal(spoken(60, 'fr'), 'une minute');
    assert.equal(spoken(1, 'fr'), 'une seconde');
    assert.equal(spoken(3600, 'fr'), 'une heure');
    assert.equal(spoken(3725, 'fr'), 'une heure, deux minutes et cinq secondes');
    assert.equal(spoken(3725, 'en'), 'one hour, two minutes and five seconds');
    assert.equal(spoken(21 * 60 + 21, 'fr'), 'vingt et une minutes et vingt et une secondes');
    assert.equal(spoken(71 * 60, 'fr'), 'une heure et onze minutes');
    assert.equal(spoken(59 * 60 + 59, 'fr'), 'cinquante-neuf minutes et cinquante-neuf secondes');
    assert.equal(spoken(45 * 60 + 17, 'fr'), 'quarante-cinq minutes et dix-sept secondes');
    assert.equal(spoken(24 * 3600, 'en'), 'twenty-four hours');
    assert.equal(spoken(90.2, 'en'), 'one minute and thirty-one seconds');   // rounded up, never short
    assert.equal(spoken(0, 'fr'), 'zéro seconde');
    assert.equal(spoken(5, 'de'), 'five seconds');   // a language it does not know: English
    for (let s = 1; s <= 24 * 3600; s += 997) assert.doesNotMatch(spoken(s, 'fr'), /\d/, `${s}`);
});

test('names: one line, short, capital first, no control sign; a clash gets a number', () => {
    assert.equal(normalName('  les   pâtes\n'), 'Les pâtes');
    assert.equal(normalName('<b>sauce</b>\u0007'), 'B sauce /b');
    assert.equal(normalName(''), '');
    assert.equal(normalName('', 'Minuteur'), 'Minuteur');
    assert.ok(normalName('x'.repeat(80)).length <= 24);
    const b = bench();
    const a1 = b.timers.start('cuisine', { name: 'pâtes', seconds: 60 });
    const a2 = b.timers.start('cuisine', { name: 'Les Pates', seconds: 60 });
    const a3 = b.timers.start('cuisine', { name: 'pâtes', seconds: 60 });
    assert.deepEqual([a1.name, a2.name, a3.name], ['Pâtes', 'Les Pates 2', 'Pâtes 3']);
    assert.equal(b.timers.start('cuisine', { seconds: 60 }).name, 'Minuteur');
    assert.equal(bench({ lang: 'en' }).timers.start('cuisine', { seconds: 60 }).name, 'Timer');
});

test('start: absolute end time, listed soonest first; limits on duration and number', () => {
    const b = bench();
    const { timers, clock } = b;
    const pasta = timers.start('cuisine', { name: 'Pâtes', seconds: 750 });
    const sauce = timers.start('cuisine', { name: 'Sauce', seconds: 180 });
    assert.equal(pasta.endsAt, clock.t + 750_000);
    assert.deepEqual(timers.list('cuisine').map((t) => t.name), ['Sauce', 'Pâtes']);
    assert.equal(sauce.remainingMs, 180_000);
    assert.deepEqual(timers.list('autre'), []);
    for (const bad of [0, -5, NaN, 'abc', undefined, 0.2, SECONDS_MAX + 1]) assert.throws(() => timers.start('cuisine', { name: 'x', seconds: bad }), (e) => e.status === 400, `${bad}`);
    assert.equal(timers.start('cuisine', { name: 'Jour', seconds: SECONDS_MAX }).seconds, SECONDS_MAX);
    const full = bench({ max: 3 });
    for (let i = 0; i < 3; i++) full.timers.start('c', { name: `t${i}`, seconds: 60 });
    assert.throws(() => full.timers.start('c', { name: 'plus', seconds: 60 }), (e) => e.status === 409 && /At most 3/.test(e.message));
    assert.throws(() => full.timers.startStopwatch('c'), (e) => e.status === 409);
    assert.equal(full.timers.start('d', { name: 'autre', seconds: 60 }).name, 'Autre', 'the number is per conversation');
    assert.equal(MAX_PER_CONVERSATION, 20);
});

test('it rings by itself at the hour: one calm line in the thread, the box rung with a sentence, nobody woken', async () => {
    const b = bench();
    b.timers.start('cuisine', { name: 'Les pâtes', seconds: 60 });
    await b.advance(59_000);
    assert.deepEqual(b.said, []); assert.deepEqual(b.rang, []);
    await b.advance(1000);
    assert.deepEqual(b.said, [['cuisine', 'Les pâtes : prêt.']]);
    assert.deepEqual(b.rang.map((r) => r.slice(0, 3)), [['cuisine', 'Les pâtes', "Les pâtes, c'est prêt."]]);
    assert.equal(b.timers.list('cuisine')[0].state, 'ringing');
    await b.advance(5000);
    assert.equal(b.rang.length, 1, 'it rang: not again');
    assert.equal(b.said.length, 1);
    /* its thread line is a kind of event of its own, calm (news), never a message to the AI */
    assert.equal(EVENT_LEVELS.timer, 'news');
});

test('English: the thread line and the sentence', async () => {
    const b = bench({ lang: 'en' });
    b.timers.start('cuisine', { name: 'Pasta', seconds: 5 });
    await b.advance(5000);
    assert.deepEqual(b.said, [['cuisine', 'Pasta: ready.']]);
    assert.equal(b.rang[0][2], 'Pasta is ready.');
});

test('extend, stop, cancel; by id, by name (no accent, no article), or the only one', async () => {
    const b = bench();
    const { timers } = b;
    const pasta = timers.start('cuisine', { name: 'Les pâtes', seconds: 600 });
    const sauce = timers.start('cuisine', { name: 'Sauce tomate', seconds: 300 });
    assert.equal(timers.extend('cuisine', 'pates', 120).timer.endsAt, pasta.endsAt + 120_000);
    assert.equal(timers.extend('cuisine', sauce.id, 60).timer.name, 'Sauce tomate');
    assert.equal(timers.extend('cuisine', 'tomate', -30).timer.remainingMs, (300 + 60 - 30) * 1000);
    assert.throws(() => timers.extend('cuisine', 'sauce', -400), (e) => e.status === 400);
    assert.throws(() => timers.extend('cuisine', 'sauce', SECONDS_MAX), (e) => e.status === 400);
    assert.throws(() => timers.extend('cuisine', 'sauce', 0), (e) => e.status === 400);
    assert.throws(() => timers.extend('cuisine', 'riz', 60), (e) => e.status === 404);
    assert.throws(() => timers.stop('cuisine'), (e) => e.status === 409 && /Plusieurs/.test(e.message), 'two: which one?');
    const stopped = timers.stop('cuisine', 'sauce');
    assert.deepEqual([stopped.was, stopped.timer.state], ['running', 'stopped']);
    assert.deepEqual(timers.list('cuisine').map((t) => t.name), ['Les pâtes']);
    assert.equal(timers.stop('cuisine').timer.name, 'Les pâtes', 'the only one needs no name');
    assert.deepEqual(timers.list('cuisine'), []);
    assert.deepEqual(timers.list('cuisine', { all: true }).map((t) => t.state).sort(), ['stopped', 'stopped']);
    const again = timers.start('cuisine', { name: 'Œufs', seconds: 10 });
    assert.equal(timers.cancel('cuisine', again.id).timer.name, 'Œufs');
    assert.deepEqual(timers.list('cuisine', { all: true }).map((t) => t.name).sort(), ['Les pâtes', 'Sauce tomate']);
    assert.throws(() => timers.stop('cuisine', again.id), (e) => e.status === 404);
});

test('stop on a ringing one silences it (the one that rings is the one meant); +1 min starts it again', async () => {
    const b = bench();
    b.timers.start('cuisine', { name: 'Œufs', seconds: 10 });
    b.timers.start('cuisine', { name: 'Riz', seconds: 900 });
    await b.advance(10_000);
    assert.equal(b.timers.stop('cuisine').timer.name, 'Œufs', 'no name: the ringing one');
    assert.equal(b.timers.list('cuisine').length, 1);
    b.timers.start('cuisine', { name: 'Thé', seconds: 5 });
    await b.advance(5000);
    const r = b.timers.extend('cuisine', 'thé', 60);
    assert.equal(r.restarted, true);
    assert.equal(r.timer.state, 'running');
    assert.equal(r.timer.remainingMs, 60_000);
    await b.advance(60_000);
    assert.equal(b.timers.list('cuisine')[0].name, 'Thé');
    assert.equal(b.timers.list('cuisine')[0].state, 'ringing', 'it rings once more');
    assert.equal(b.rang.filter((x) => x[1] === 'Thé').length, 2);
});

test('kept on disk: a restart keeps what runs; what came due while it was down rings at once', async () => {
    const file = fileOf();
    const b = bench({ file });
    b.timers.start('cuisine', { name: 'Pâtes', seconds: 600 });
    b.timers.start('cuisine', { name: 'Œufs', seconds: 60 });
    b.timers.startStopwatch('cuisine', { name: 'Chrono' });
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).cuisine.items.length, 3);
    /* the server is down for two minutes */
    const second = bench({ file }); second.clock.t = b.clock.t + 120_000;
    assert.deepEqual(second.timers.list('cuisine').map((t) => [t.name, t.state]), [['Œufs', 'running'], ['Pâtes', 'running'], ['Chrono', 'running']]);
    await second.advance(0);
    assert.deepEqual(second.said, [['cuisine', 'Œufs : prêt.']]);
    assert.equal(second.rang.length, 1);
    assert.equal(second.timers.list('cuisine').find((t) => t.name === 'Pâtes').remainingMs, 600_000 - 120_000);
    assert.equal(second.timers.list('cuisine').find((t) => t.name === 'Chrono').elapsedMs, 120_000);
    /* it was ringing when it went down: it rings again (the box may have restarted too), without a second thread line */
    const third = bench({ file }); third.clock.t = second.clock.t + 10_000;
    await third.advance(0);
    assert.equal(third.rang.length, 1);
    assert.deepEqual(third.said, []);
    /* a timer made after the restart does not reuse an id */
    assert.equal(third.timers.start('cuisine', { name: 'Neuf', seconds: 5 }).id, '4');
});

test('a box that refuses is tried again, at a gap, a bounded number of times, and the thread says so', async () => {
    const refused = { ok: false, why: 'occupé' };
    const b = bench({ answers: [refused, refused, { ok: true }] });
    b.timers.start('cuisine', { name: 'Les pâtes', seconds: 10 });
    await b.advance(10_000);
    assert.deepEqual(b.said, [['cuisine', 'Les pâtes : prêt.'], ['cuisine', "Les pâtes : le boîtier n'a pas sonné (occupé), nouvel essai."]]);
    await b.advance(RING_GAP_MS - 1);
    assert.equal(b.rang.length, 1, 'not before the gap');
    await b.advance(1);
    assert.equal(b.rang.length, 2);
    await b.advance(RING_GAP_MS);
    assert.equal(b.rang.length, 3, 'the third try is the one that rang');
    await b.advance(10 * RING_GAP_MS);
    assert.equal(b.rang.length, 3, 'it rang: no more');
    assert.equal(b.said.length, 2, 'said once, not at each try');
});

test('a box that never answers: RING_TRIES tries, then the thread says it gave up -- never an endless loop', async () => {
    const b = bench({ answers: Array.from({ length: 50 }, () => ({ ok: false, why: 'occupé' })) });
    b.timers.start('cuisine', { name: 'Riz', seconds: 10 });
    await b.advance(10_000);
    for (let i = 0; i < 8; i++) await b.advance(RING_GAP_MS);
    assert.equal(b.rang.length, RING_TRIES);
    assert.equal(b.said.at(-1)[1], "Riz : le boîtier n'a pas pu sonner.");
    assert.equal(b.said.length, 3);
    assert.equal(b.timers.list('cuisine')[0].state, 'ringing', 'still there on the page: someone stops it');
    /* a ring that throws (the box is offline) counts the same way */
    const c = bench();
    let calls = 0;
    const timers = new Timers({ now: () => c.clock.t, say: () => {}, ring: async () => { calls++; throw new Error('This voice box is not connected.'); } });
    timers.start('x', { name: 'a', seconds: 1 });
    for (let i = 0; i < 40; i++) { c.clock.t += RING_GAP_MS; timers.tick(); await new Promise((r) => setImmediate(r)); }
    assert.equal(calls, RING_TRIES);
});

test('a conversation without a box: it rings on the page and in the thread only, no retry', async () => {
    const b = bench({ answers: [{ none: true }] });
    b.timers.start('cuisine', { name: 'Thé', seconds: 5 });
    for (let i = 0; i < 10; i++) await b.advance(RING_GAP_MS);
    assert.equal(b.rang.length, 1);
    assert.equal(b.said.length, 1);
});

test('the button of the box silences it; a ring nobody answers stops by itself', async () => {
    const clock = { t: 1_000_000 };
    let press;
    const timers = new Timers({ now: () => clock.t, say: () => {}, ring: async (c, call) => { press = call.pressed; return { ok: true }; } });
    timers.start('c', { name: 'a', seconds: 1 });
    clock.t += 1000; timers.tick(); await new Promise((r) => setImmediate(r));
    assert.equal(timers.list('c')[0].state, 'ringing');
    press();
    assert.deepEqual(timers.list('c'), []);
    timers.start('c', { name: 'b', seconds: 1 });
    clock.t += 1000; timers.tick();
    clock.t += RING_MAX_MS + 1; timers.tick();
    assert.deepEqual(timers.list('c'), []);
    clock.t += KEEP_MS + 1; timers.tick();
    assert.deepEqual(timers.list('c', { all: true }), [], 'forgotten after a while');
});

test('stopwatch: counts up, laps, stop gives the time; its words', async () => {
    const b = bench();
    const { timers } = b;
    const w = timers.startStopwatch('cuisine', { name: 'Chrono' });
    assert.equal(w.type, 'stopwatch');
    await b.advance(65_000);
    const l1 = timers.lap('cuisine');
    assert.deepEqual([l1.number, l1.atMs, l1.lapMs], [1, 65_000, 65_000]);
    await b.advance(95_000);
    const l2 = timers.lap('cuisine', 'chrono');
    assert.deepEqual([l2.number, l2.atMs, l2.lapMs], [2, 160_000, 95_000]);
    assert.equal(timers.list('cuisine')[0].elapsedMs, 160_000);
    assert.throws(() => timers.lap('cuisine', 'inconnu'), (e) => e.status === 404);
    timers.start('cuisine', { name: 'Pâtes', seconds: 60 });
    assert.throws(() => timers.lap('cuisine', 'pâtes'), (e) => e.status === 404, 'a timer has no laps');
    await b.advance(60_000);
    assert.equal(b.timers.list('cuisine').find((t) => t.type === 'stopwatch').state, 'running', 'it never rings');
    const text = (tool, args) => toolText(timers, 'cuisine', tool, args);
    assert.equal(text('stopwatch_lap', { name: 'chrono' }), 'Top 3 : trois minutes et quarante secondes (tour : une minute).');
    assert.match(text('stopwatch_stop', { name: 'chrono' }), /^Chrono arrêté : trois minutes et quarante secondes\. Tours : 1: une minute et cinq secondes ; 2: deux minutes et quarante secondes ; 3: trois minutes et quarante secondes\.$/);
    assert.equal(timers.list('cuisine').filter((t) => t.type === 'stopwatch').length, 0);
});

test('what its AI is told: plain words in the person\'s language, soonest first, never seconds', async () => {
    const b = bench();
    const { timers } = b;
    const t = (tool, args) => toolText(timers, 'cuisine', tool, args);
    assert.equal(t('timer_list', {}), 'Aucun minuteur en cours.');
    assert.equal(t('timer_start', { name: 'pâtes', seconds: 750 }), 'Minuteur « Pâtes » lancé : douze minutes et trente secondes (id 1).');
    t('timer_start', { name: 'sauce', seconds: 180 });
    assert.equal(t('timer_list', {}), ['Deux minuteurs en cours.', 'Sauce : il reste trois minutes (id 2).', 'Pâtes : il reste douze minutes et trente secondes (id 1).'].join('\n'));
    assert.equal(t('timer_extend', { name: 'pâtes', seconds: 90 }), "Pâtes : prolongé d'une minute et trente secondes, il reste quatorze minutes.");
    assert.equal(t('timer_extend', { id: '2', seconds: -60 }), "Sauce : raccourci d'une minute, il reste deux minutes.");
    assert.equal(t('timer_stop', { name: 'sauce' }), 'Sauce : arrêté.');
    await b.advance(14 * 60_000);
    assert.equal(t('timer_list', {}), 'Un minuteur en cours.\nPâtes : sonne (id 1).');
    assert.equal(t('timer_stop', {}), 'Pâtes : silence.');
    t('timer_start', { name: 'riz', seconds: 60 });
    assert.equal(t('timer_cancel', { name: 'riz' }), 'Riz : annulé.');
    assert.throws(() => t('timer_start', { name: 'zéro', seconds: 0 }), /seconds/);
    assert.throws(() => t('timer_start', { name: 'long', seconds: 99999999 }), /day/);
    assert.throws(() => t('nothing', {}), /no such tool/);
    const en = bench({ lang: 'en' });
    assert.equal(toolText(en.timers, 'c', 'timer_start', { name: 'pasta', seconds: 750 }), 'Timer "Pasta" started: twelve minutes and thirty seconds (id 1).');
    assert.equal(toolText(en.timers, 'c', 'timer_list', {}), 'One timer running.\nPasta: twelve minutes and thirty seconds left (id 1).');
});

test('its AI\'s tools: described to be found, each with an example; the connector runs only for a conversation', async () => {
    assert.equal(TIMERS, 'timers');
    assert.deepEqual(TIMER_TOOLS.map((x) => x.name), ['timer_start', 'timer_list', 'timer_extend', 'timer_stop', 'timer_cancel', 'stopwatch_start', 'stopwatch_lap', 'stopwatch_stop']);
    for (const x of TIMER_TOOLS) { assert.ok(x.description.length > 30 && x.description.length < 400, x.name); assert.equal(x.inputSchema.type, 'object'); }
    assert.match(TIMER_TOOLS[0].description, /12 minute/);
    assert.deepEqual(TIMER_TOOLS[0].inputSchema.required, ['seconds']);
    assert.equal(TIMER_TOOLS.find((x) => x.name === 'timer_list').annotations.readOnlyHint, true);
    const b = bench();
    const connector = timersConnector(() => b.timers);
    assert.equal((await connector.discover()).length, 13, "its eight and the planning's five (planning.test.mjs)");
    const call = (agent, tool, args) => connector.run('mcp.call', {}, { tool, arguments: args }, { agent });
    const r = await call('conversation:cuisine', 'timer_start', { name: 'Pâtes', seconds: 720 });
    assert.equal(r.content[0].text, 'Minuteur « Pâtes » lancé : douze minutes (id 1).');
    await assert.rejects(() => call('', 'timer_list', {}), /only a conversation/);
    await assert.rejects(() => call('conversation:autre', 'timer_stop', { name: 'Pâtes' }), /Aucun minuteur/, 'another conversation has none of it');
    await assert.rejects(() => connector.run('files.read', {}, {}, { agent: 'conversation:cuisine' }), /not for the timers/);
});

test('a conversation removed takes its timers; the tick every second can start and stop', async () => {
    const file = fileOf();
    const b = bench({ file });
    b.timers.start('cuisine', { name: 'a', seconds: 60 });
    b.timers.start('salon', { name: 'b', seconds: 60 });
    b.timers.forget('cuisine');
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['salon']);
    const stop = b.timers.begin(20);
    stop(); stop();
});

test('the page\'s view: the server\'s hour, the poll, the active ones only', () => {
    const b = bench();
    b.timers.start('cuisine', { name: 'a', seconds: 60 });
    const w = b.timers.startStopwatch('cuisine', { name: 'Chrono' });
    b.timers.stop('cuisine', w.id);
    const v = b.timers.view('cuisine');
    assert.equal(v.now, b.clock.t);
    assert.equal(v.max, 20);
    assert.ok(v.poll >= 5000);
    assert.deepEqual(v.timers.map((t) => t.name), ['A']);
});

/* ---- the page's part (web/timers.js): its clock and its order; its words in French, short ---- */
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';
const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');
const pageSide = (() => { const window = {}; new Function('window', 'document', web('timers.js'))(window, {}); return window.clavariumTimers; })();

test('the page: a clock as 12:30 or 1:02:05, a stopwatch down to the second; the soonest to end stands out only among two or more', () => {
    assert.equal(pageSide.clock(750_000), '12:30');
    assert.equal(pageSide.clock(750_001), '12:31', 'never short: rounded up');
    assert.equal(pageSide.clock(3_725_000), '1:02:05');
    assert.equal(pageSide.clock(0), '0:00');
    assert.equal(pageSide.clock(-5000), '0:00');
    assert.equal(pageSide.upClock(65_900), '1:05');
    const run = (id, endsAt, extra = {}) => ({ id, type: 'timer', state: 'running', endsAt, startedAt: 0, name: id, ...extra });
    assert.deepEqual(pageSide.tilesOf([run('1', 500)]).map((t) => t.soon), [false], 'alone: nothing to stand out from');
    assert.deepEqual(pageSide.tilesOf([run('1', 900), run('2', 400), run('3', 700)]).map((t) => t.soon), [false, true, false]);
    assert.deepEqual(pageSide.tilesOf([run('1', 900), { id: '9', type: 'timer', state: 'ringing', endsAt: 1, name: 'r' }, run('2', 400), { id: '5', type: 'stopwatch', state: 'running', startedAt: 0, name: 'c' }]).map((t) => t.soon), [false, false, true, false]);
    assert.deepEqual(pageSide.tilesOf([{ id: '1', state: 'done' }, { id: '2', state: 'stopped' }, null]), []);
});

test('its words: every key the page or the panel asks for is in French, one short line, the same fills; no prose, no innerHTML', () => {
    const asked = new Set([...[...web('timers.js').matchAll(/say\('(set-tm-[a-z-]+)'/g)].map((m) => m[1]), ...[...web('app.js').matchAll(/uiSaid\('(set-tm-[a-z-]+)'/g)].map((m) => m[1]), ...[...web('timerchat.js').matchAll(/(?:say|said)\('(set-tm-[a-z-]+)'/g)].map((m) => m[1])]);
    assert.ok(asked.size >= 8, [...asked].join());
    for (const key of asked) { assert.ok(SETTINGS_WORDS_FR[key], key); assert.ok(SETTINGS_WORDS_FR[key].length <= 48, key); }
    for (const key of Object.keys(SETTINGS_WORDS_FR).filter((k) => k.startsWith('set-tm-'))) assert.ok(asked.has(key), `${key} is asked for`);
    assert.doesNotMatch(web('timers.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
    assert.equal(SETTINGS_WORDS_FR['set-tm-count'].replace('{n}', '4'), '4 en cours');
    assert.equal(SETTINGS_WORDS_FR['set-tm-more'], '+1 min');
});

test('the page has what it needs: the script served and loaded before app.js; the tile\'s controls are 44 px; the count is not a live region', () => {
    const html = web('index.html');
    assert.ok(html.indexOf('/timers.js') > 0 && html.indexOf('/timers.js') < html.indexOf('/app.js'));
    const css = web('style.css');
    assert.match(css, /\.tm-btn \{[^}]*min-width: 44px; min-height: 44px/);
    assert.doesNotMatch(web('timers.js'), /aria-live', 'assertive'/);
    assert.match(web('timers.js'), /'aria-live', 'polite'/);
    assert.match(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8'), /'\/timers\.js': \['web\/timers\.js'/);
});
