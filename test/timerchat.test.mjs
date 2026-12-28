/* The timers in the chat (#720, web/timerchat.js): which timer the pill shows, how its time is written, what the alert says and
   does, when a screen reader is told, and the words (French and English, short). The page's part is in e2e/chat-timers.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const web = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8');
const chat = (() => { const window = {}; new Function('window', 'document', web('timerchat.js'))(window, {}); return window.clavariumTimerChat; })();

const run = (id, endsAt, extra = {}) => ({ id, type: 'timer', state: 'running', endsAt, startedAt: 0, name: `T${id}`, ...extra });

test('the pill shows the timer that ends first; ringing ones apart; a stopwatch only when nothing counts down', () => {
    const now = 1_000_000;
    const p = chat.pick({ timers: [run('1', now + 700_000), run('2', now + 100_000), run('3', now + 400_000)] }, now);
    assert.equal(p.next.id, '2');
    assert.equal(p.count, 3);
    assert.deepEqual(p.ringing, []);
    assert.equal(p.any, true);
    const ring = chat.pick({ timers: [run('1', now - 12_000, { state: 'ringing', name: 'Sauce' }), run('2', now + 100_000)] }, now);
    assert.deepEqual(ring.ringing, [{ id: '1', name: 'Sauce', over: 12_000 }]);
    assert.equal(ring.next.id, '2', 'a ringing one is not « next »');
    const watch = chat.pick({ timers: [{ id: '5', type: 'stopwatch', state: 'running', startedAt: now - 42_000, name: 'Chrono' }] }, now);
    assert.equal(watch.next, null);
    assert.equal(watch.watch.ms, 42_000);
    const both = chat.pick({ timers: [{ id: '5', type: 'stopwatch', state: 'running', startedAt: now - 42_000, name: 'Chrono' }, run('1', now + 5000)] }, now);
    assert.equal(both.next.id, '1');
    assert.equal(chat.pick({ timers: [] }, now).any, false, 'nothing: nothing shown');
    assert.equal(chat.pick(null, now).any, false);
    assert.equal(chat.pick({ timers: [{ id: '9', state: 'done', type: 'timer', endsAt: 1 }, { id: '8', state: 'stopped', type: 'timer', endsAt: 1 }] }, now).any, false, 'what is over is not counted');
    assert.equal(chat.pick({ timers: [run('1', now + 5000)] }, now).next.ms, 5000);
    assert.equal(chat.pick({ timers: [run('1', now - 5000)] }, now).next.ms, 0, 'never negative');
});

test('a step of the meal planning shows by its name; a plan alone shows its hour', () => {
    const now = 5_000_000;
    const plan = { name: 'Dinner', state: 'running', target: now + 3_600_000, steps: [{ id: '1', name: 'Pasta', state: 'running', timerId: '7' }, { id: '2', name: 'Sauce', state: 'waiting' }] };
    const p = chat.pick({ timers: [run('7', now + 520_000, { name: 'Pasta timer' })], plan }, now);
    assert.deepEqual([p.next.name, p.next.step], ['Pasta', true]);
    assert.deepEqual(p.plan, { name: 'Dinner', at: now + 3_600_000 });
    const alone = chat.pick({ timers: [], plan }, now);
    assert.equal(alone.any, true, 'a plan waiting is worth a pill');
    assert.equal(alone.next, null);
    assert.equal(chat.pick({ timers: [], plan: { ...plan, state: 'done' } }, now).any, false, 'a finished plan is not');
});

test('the time: whole minutes above two minutes, minutes and seconds under; spoken in units', () => {
    assert.equal(chat.compact(12 * 60_000 + 25_000), '12 min');
    assert.equal(chat.compact(120_001), '2 min');
    assert.equal(chat.compact(120_000), '2:00');
    assert.equal(chat.compact(105_000), '1:45');
    assert.equal(chat.compact(9_000), '0:09');
    assert.equal(chat.compact(0), '0:00');
    assert.equal(chat.compact(-4000), '0:00');
    assert.equal(chat.compact(3_900_000), '1 h 05');
    assert.equal(chat.clock(750_001), '12:31');
    assert.equal(chat.spoken(105_000), '1 min 45');
    assert.equal(chat.spoken(120_000), '2 min');
    assert.equal(chat.spoken(8_200), '9 s');
});

test('the alert: one -> its name and Stop; two -> both names and one button that stops all; more -> a count', () => {
    assert.equal(chat.alertOf([]), null);
    assert.deepEqual(chat.alertOf([{ id: '1', name: 'Sauce', over: 12_000 }]), { text: 'Sauce', all: false, over: 12_000 });
    assert.deepEqual(chat.alertOf([{ id: '1', name: 'Sauce', over: 1 }, { id: '2', name: 'Pasta', over: 9 }]), { text: 'Sauce · Pasta', all: true, over: 0 });
    const three = chat.alertOf([{ id: '1', name: 'A' }, { id: '2', name: 'B' }, { id: '3', name: 'C' }]);
    assert.deepEqual(three, { text: '3 timers', all: true, over: 0 });
    const fr = chat.alertOf([{ id: '1', name: 'A' }, { id: '2', name: 'B' }, { id: '3', name: 'C' }], (k, en, v) => (SETTINGS_WORDS_FR[k] ?? en).replace('{n}', v.n));
    assert.equal(fr.text, '3 minuteurs');
});

test('a screen reader is told at each new minute and once under ten seconds, never every second', () => {
    let was = null; const told = [];
    for (let s = 400; s >= 0; s--) { const r = chat.shouldTell(was, '1', s * 1000 - 400); was = r.mark; if (r.tell) told.push(s); }
    assert.ok(told.length <= 8, `${told.length} times in 400 s: ${told.join()}`);
    assert.ok(told.includes(360) || told.includes(359) || told.includes(361), 'a minute');
    assert.equal(told.filter((s) => s <= 10).length, 1, 'once under ten seconds');
    assert.equal(chat.shouldTell(null, '1', 500_000).tell, false, 'the first sight is not announced');
    assert.equal(chat.shouldTell({ id: '1', minute: 3, low: false }, '2', 500_000).tell, false, 'another timer: not announced as a change');
});

test('its words: French and English, 20 characters at most for what is seen; the names said to a screen reader are longer', () => {
    const seen = ['set-tm-title', 'set-tm-more', 'set-tm-stop', 'set-tm-top', 'set-tm-ready', 'set-tm-n', 'set-tm-ring-n', 'set-tm-stop-all', 'set-tm-close', 'set-pl-delay', 'set-pl-done', 'set-pl-cancel'];
    const sources = [web('timerchat.js'), web('timers.js'), web('planning.js')].join('\n');
    for (const key of seen) {
        const fr = SETTINGS_WORDS_FR[key];
        assert.ok(fr && fr.length <= 20, `${key} (fr): ${fr}`);
        const en = new RegExp(`(?:say|said)\\('${key}', '([^']*)'`).exec(sources)?.[1];
        assert.ok(en && en.length <= 20, `${key} (en): ${en}`);
    }
    assert.equal(SETTINGS_WORDS_FR['set-tm-title'], 'Minuteurs');
    assert.equal(SETTINGS_WORDS_FR['set-tm-stop-all'], 'Tout arrêter');
    assert.equal(SETTINGS_WORDS_FR['set-tm-more'], '+1 min');
    assert.equal(SETTINGS_WORDS_FR['set-tm-stop'], 'Stop');
    for (const key of ['set-tm-aria', 'set-tm-aria-watch', 'set-tm-aria-ring', 'set-tm-aria-plan']) assert.ok(SETTINGS_WORDS_FR[key].length <= 60, key);
    /* every word the chat asks for is in French, with the same fills */
    const asked = new Set([...web('timerchat.js').matchAll(/(?:say|said)\('(set-[a-z-]+)', '([^']*)'/g)].map((m) => m[1]));
    for (const key of asked) {
        assert.ok(SETTINGS_WORDS_FR[key], `${key} in French`);
        const en = new RegExp(`(?:say|said)\\('${key}', '([^']*)'`).exec(web('timerchat.js'))[1];
        assert.deepEqual([...SETTINGS_WORDS_FR[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key);
    }
});

test('the page: the alert is role=alert; the time is a polite region, never assertive; no innerHTML; the ring takes no focus; served and loaded before app.js', () => {
    const js = web('timerchat.js');
    assert.match(js, /setAttribute\('role', 'alert'\)/);
    assert.match(js, /setAttribute\('aria-live', 'polite'\)/);
    assert.doesNotMatch(js, /aria-live', 'assertive'/);
    assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
    const focusing = js.split('\n').filter((l) => /\.focus\??\.?\(/.test(l));
    assert.ok(focusing.length > 0 && focusing.every((l) => /close\(\)/.test(l)), `focus() only when the sheet is closed by the person:\n${focusing.join('\n')}`);
    const html = web('index.html');
    assert.ok(html.indexOf('/timerchat.js') > html.indexOf('/planning.js') && html.indexOf('/timerchat.js') < html.indexOf('/app.js'));
    assert.match(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8'), /'\/timerchat\.js': \['web\/timerchat\.js'/);
    const css = web('style.css');
    assert.match(css, /\.tm-alert \.tm-alert-stop \{[^}]*min-width: 76px; min-height: 48px/);
    assert.match(css, /\.tm-sheet \.tm-btn \{ min-width: 76px; min-height: 48px; \}/);
    assert.match(css, /\.tm-sheet\[data-layout="drawer"\] \{[^}]*max-height: min\(45vh/);
});
