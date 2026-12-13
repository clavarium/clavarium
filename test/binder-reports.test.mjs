/* REPORTS (13-12): one list on every server where any AI notes a bug or a problem it met. Made once and kept by its
   id (a person may rename it); given "add" to every conversation, new ones too; each AI sees only what it added, a
   person all of them; a record added by an AI gets a note with its tool and this server's version. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ask } from 'clavarium-binder/server';
import { Binders, REPORTS_TITLE } from '../server/binders.mjs';

function bench(t, names, { byDefault = () => true } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-reports-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const n of ['alpha', 'beta', 'gamma']) mkdirSync(join(dir, 'work', n), { recursive: true });
    const resources = { workFolder: (n) => join(dir, 'work', n) };
    const made = [];
    const make = () => { const b = new Binders({ dataDir: join(dir, 'data'), resources, conversations: () => names, about: (n) => `tool shell · Clavarium 9.9.9 (${n})`, reportsDefault: byDefault }); made.push(b); return b; };
    /* An AI asks through its folder, as its binder command does; the server answers at its next pump. */
    const asks = (b, name, op, args) => { const p = ask(join(dir, 'work', name, '.binder'), op, args, { wait: 3000, every: 20 }); const timer = setInterval(() => b.pump(), 20); return p.finally(() => clearInterval(timer)); };
    return { make, asks };
}

test('made once, given "add" to every conversation, new ones too; found again by its id once renamed', async (t) => {
    const names = ['alpha', 'beta'];
    const { make } = bench(t, names);
    const b = make();
    const id = b.reports();
    const shown = () => b.act('lists', {}).data.find((l) => l.id === id);
    assert.equal(shown().title, REPORTS_TITLE);
    assert.deepEqual(shown().grants, { 'conversation:alpha': 'add', 'conversation:beta': 'add' });
    names.push('gamma');
    assert.equal(b.reports(), id, 'the same list');
    assert.equal(shown().grants['conversation:gamma'], 'add', 'a new conversation is given it');
    assert.equal(b.act('edit-list', { list: id, title: 'Signalements' }).ok, true);
    assert.equal(make().reports(), id, 'a new start finds it by its id, renamed: never a second one');
    assert.equal(b.act('lists', {}).data.filter((l) => l.title === REPORTS_TITLE).length, 0);
});

test('each AI adds and sees only its own; changes none; a person sees all, each with its tool and version', async (t) => {
    const { make, asks } = bench(t, ['alpha', 'beta']);
    const b = make();
    const id = b.reports();
    const a = await asks(b, 'alpha', 'add', { list: 'Reports', title: 'parley ask hangs', description: 'twice, after a restart' });
    assert.equal(a.ok, true, a.text);
    assert.equal((await asks(b, 'beta', 'add', { list: 'Reports', title: 'docket remind refused' })).ok, true);
    const seen = await asks(b, 'alpha', 'show', { list: 'Reports' });
    assert.match(seen.text, /parley ask hangs/);
    assert.doesNotMatch(seen.text, /docket remind/, 'never another AI\'s');
    const moved = await asks(b, 'alpha', 'move', { id: '1', state: 'done' });
    assert.equal(moved.ok, false, 'it changes nothing');
    const all = b.act('show', { list: id }).data.records;
    assert.deepEqual(all.map((r) => r.title).sort(), ['docket remind refused', 'parley ask hangs']);
    const alphaOne = all.find((r) => r.title === 'parley ask hangs');
    assert.match(alphaOne.notes.map((n) => n.text).join('\n'), /From alpha · tool shell · Clavarium 9\.9\.9/);
});

test('on or off: off by default on the stable channel, nothing made; turned on, made and given; off again, taken back, kept', (t) => {
    const names = ['alpha'];
    const { make } = bench(t, names, { byDefault: () => false });
    const b = make();
    assert.equal(b.reports(), null);
    assert.deepEqual(b.reportsSetting(), { on: false, default: false, chosen: false, known: true, list: null });
    assert.equal(b.act('lists', {}).data.length, 0, 'nothing made');
    const on = b.setReports(true);
    assert.equal(on.on, true); assert.equal(on.chosen, true);
    const id = on.list;
    assert.equal(b.act('lists', {}).data.find((l) => l.id === id).grants['conversation:alpha'], 'add');
    b.setReports(false);
    const kept = b.act('lists', {}).data.find((l) => l.id === id);
    assert.ok(kept, 'the list and its records kept');
    assert.equal(kept.grants['conversation:alpha'], undefined, 'taken back');
    assert.equal(b.setReports(null).on, false, 'back to its default');
    assert.throws(() => b.setReports('yes'), /true, false or null/);
});

test('its default not known yet (the very start): nothing made, nothing taken back', (t) => {
    const { make } = bench(t, ['alpha'], { byDefault: () => { throw new Error('not yet'); } });
    const b = make();
    assert.equal(b.reports(), null);
    assert.equal(b.reportsSetting().known, false);
    assert.equal(b.act('lists', {}).data.length, 0);
});

test('its line in each conversation\'s guide only while it is on', async () => {
    const { ownText } = await import('../server/guide.mjs');
    const base = { name: 'alpha', tool: 'Shell', chat: true, online: true };
    assert.match(ownText({ ...base, reports: true }), /binder add Reports/);
    assert.doesNotMatch(ownText({ ...base, reports: false }), /Reports/);
});
