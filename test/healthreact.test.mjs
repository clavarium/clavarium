/* What a conversation does when its machine is short (server/healthreact.mjs): on by default (29-12), the owner may turn it off; once per problem. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HealthReact, DEFAULT_MESSAGE } from '../server/healthreact.mjs';
import { Store } from '../server/store.mjs';

function bench(t, agent = true) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-react-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const said = []; const ran = []; const events = [];
    const r = new HealthReact({ store: new Store(join(dir, 'react.json')), say: async (name, line) => { said.push(line); return true; }, exec: async (name, argv) => { ran.push(argv); return { code: 0, stdout: 'freed 2 GB\n', stderr: '' }; }, isAgent: () => agent, event: (name, line) => events.push(line.text) });
    return { r, said, ran, events };
}
const short = { state: 'Running', problems: [{ level: 'warn', kind: 'disk', key: 'disk:/', text: 'Its disk is almost full: 900 MB left of 8000 MB.' }] };
const well = { state: 'Running', problems: [] };

test('on by default: its agent is told once per problem, in the line the owner chose', async (t) => {
    const b = bench(t);
    assert.equal(b.r.settings('site').on, true, 'a conversation never touched: checked');
    assert.equal(b.r.settings('site').message, DEFAULT_MESSAGE);
    await b.r.judged('site', short);
    assert.equal(b.said.length, 1, 'told with no choice made');
    assert.equal(b.said[0], DEFAULT_MESSAGE.replaceAll('{problem}', short.problems[0].text));
    await b.r.judged('site', well);
    b.said.length = 0; b.events.length = 0;
    b.r.set('site', { on: true, message: 'Low on room: {problem} Clean your caches.' });
    await b.r.judged('site', short);
    assert.deepEqual(b.said, ['Low on room: Its disk is almost full: 900 MB left of 8000 MB. Clean your caches.']);
    assert.match(b.events[0].t, /^Said to its agent: Low on room/);
    await b.r.judged('site', short);
    assert.equal(b.said.length, 1, 'once: not in a loop');
    await b.r.judged('site', well);
    await b.r.judged('site', short);
    assert.equal(b.said.length, 2, 'gone, then back: said again');
    /* A machine not looked at inside (asleep): not known to be gone. */
    await b.r.judged('site', { state: 'Suspended', problems: [] });
    await b.r.judged('site', short);
    assert.equal(b.said.length, 2);
    assert.throws(() => b.r.set('site', { message: 'two\nlines' }), /one line/);
    assert.throws(() => b.r.set('site', { on: 'yes' }), /true or false/);
});

test('an owner who unchecked it stays unchecked; one who only changed the line (never touched the box) has the default', async (t) => {
    const b = bench(t);
    b.r.set('off', { on: false });
    assert.equal(b.r.settings('off').on, false);
    await b.r.judged('off', short);
    assert.deepEqual([b.said, b.events], [[], []], 'unchecked on purpose: nothing');
    b.r.set('off', { message: 'Other line {problem}' });
    assert.equal(b.r.settings('off').on, false, 'changing the line does not check it again');
    b.r.set('line', { message: 'Only the line {problem}' });
    assert.equal(b.r.settings('line').on, true, 'on never chosen: the default');
    /* what the server kept before this default: no "on" (never touched) or on:false (unchecked, saved from the screen). */
    const kept = new Map([['old', { name: 'old', message: 'x' }], ['no', { name: 'no', on: false }]]);
    const r = new HealthReact({ store: { get: (n) => kept.get(n), put: (x) => kept.set(x.name, x) }, say: async () => true, exec: async () => ({ code: 0 }), isAgent: () => true });
    assert.deepEqual([r.settings('old').on, r.settings('no').on, r.settings('fresh').on], [true, false, true]);
});

test('where its docket already carries the alert (healthdocket.mjs): told there when never touched, by a line only when checked on purpose', async () => {
    const said = []; const kept = new Map();
    const r = new HealthReact({ store: { get: (n) => kept.get(n), put: (x) => kept.set(x.name, x) }, say: async (n, line) => { said.push(line); return true; }, exec: async () => ({ code: 0 }), isAgent: () => true, docketed: () => true });
    assert.equal(r.chosen('den'), false);
    await r.judged('den', short);
    assert.deepEqual(said, [], 'default: the docket tells it, not twice');
    r.set('den', { on: true });
    assert.equal(r.chosen('den'), true);
    await r.judged('den', short);
    assert.equal(said.length, 1, 'checked on purpose: the line');
});

test('a tool with no agent: the owner\'s command is run in its machine, bounded, what it said is in its chat; no command, nothing', async (t) => {
    const b = bench(t, false);
    b.r.set('box', { on: true });
    await b.r.judged('box', short);
    assert.deepEqual(b.ran, [], 'no command chosen');
    b.r.set('box', { command: 'rm -rf ~/.cache/*' });
    await b.r.judged('box', well); await b.r.judged('box', short);
    assert.deepEqual(b.ran[0].slice(0, 5), ['timeout', '-k', '10', '120', 'sh']);
    assert.equal(b.ran[0].at(-1), 'rm -rf ~/.cache/*');
    assert.match(b.events.at(-1).t, /^Ran: rm -rf ~\/\.cache\/\* \(exit 0\): freed 2 GB$/);
    assert.equal(b.said.length, 0);
});
