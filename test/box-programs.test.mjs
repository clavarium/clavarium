/* BOX PROGRAMS = PLATFORM ADMINISTRATION (card #734, 23-12): a program is a NAME + a GitHub repository + a BRANCH; the same repository
   may be listed several times with other branches; one is the default (Gambeli to begin with); a box chooses one BY NAME; an AI that
   names a program gets it or a readable refusal; the lists already recorded are taken over, nothing lost. Local git repositories, no network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BoxSources, GAMBELI_ID, DEFAULT_MODEL } from '../server/boxsources.mjs';
import { Boxes, handleBoxes } from '../server/boxes.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
class FakeSocket extends EventEmitter {
    readyState = 1; sent = [];
    send(data) { if (typeof data === 'string') this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; this.emit('close'); }
    box(o) { this.emit('message', Buffer.from(JSON.stringify(o)), false); }
    otas() { return this.sent.filter((m) => m.t === 'ota'); }
}
const image = (version, fill = 7) => { const b = Buffer.alloc(4096, fill); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });
const release = (version, bytes) => ({ version, channel: 'stable', file: `releases/${version}.bin`, sha256: sha(bytes), size: bytes.length });
/* A repository: `main` offers 0.2.0, branch `dev` offers 0.3.0; its address. */
function repo(root, name, { title = 'Radio' } = {}) {
    const dir = join(root, name); mkdirSync(join(dir, 'releases'), { recursive: true });
    const a = image('0.2.0'); const b = image('0.3.0', 9);
    const desc = (releases) => JSON.stringify({ name: title, kind: 'voicebox', models: [DEFAULT_MODEL], releases });
    writeFileSync(join(dir, 'releases/0.2.0.bin'), a); writeFileSync(join(dir, 'box-program.json'), desc([release('0.2.0', a)]));
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    git(dir, 'checkout', '-q', '-b', 'dev');
    writeFileSync(join(dir, 'releases/0.3.0.bin'), b); writeFileSync(join(dir, 'box-program.json'), desc([release('0.3.0', b)]));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'dev'); git(dir, 'checkout', '-q', 'main');
    return `file://${dir}`;
}
function fixture(t, over = {}) {
    const root = mkdtempSync(join(tmpdir(), 'box-prog-')); const made = [];
    t.after(async () => { for (const s of made) await s.refresh(); rmSync(root, { recursive: true, force: true }); });
    const make = (more = {}) => made[made.push(new BoxSources({ file: new MemoryFile({}), dir: join(root, 'data'), localOk: true, channel: () => 'stable', url: 'file:///nowhere/clavarium-gambeli.git', timeoutMs: 20_000, ...over, ...more })) - 1];
    return { root, make };
}
const names = (s) => s.list().map((r) => r.name);

test('a program has a name: given, or a sensible one made from the repository and the branch; names are unique', async (t) => {
    const { make } = fixture(t);
    const s = make();
    assert.deepEqual(names(s), ['Gambeli'], 'the base program, by its name');
    await s.add('file:///nowhere/radio-cuisine.git', { confirm: true });
    await s.add('file:///nowhere/radio-cuisine.git', { confirm: true, follow: 'dev' });
    await s.add('file:///nowhere/other.git', { confirm: true, name: 'Ma radio' });
    assert.deepEqual(names(s), ['Gambeli', 'Radio cuisine', 'Radio cuisine dev', 'Ma radio']);
    await assert.rejects(() => s.add('file:///nowhere/third.git', { confirm: true, name: ' ma RADIO ' }), /Name already used/, 'the same name, whatever its case');
    await assert.rejects(() => s.add('file:///nowhere/third.git', { confirm: true, name: '' .padEnd(60, 'x') }), /name/i, 'a name is short');
});

test('the same repository twice with two branches: two lines, two names, two programs read', async (t) => {
    const { root, make } = fixture(t);
    const url = repo(root, 'radio');
    const s = make();
    await s.add(url, { confirm: true, name: 'Radio', follow: '' }); await s.add(url, { confirm: true, name: 'Radio dev', follow: 'dev' });
    await s.refresh();
    const rows = s.list().filter((r) => r.url === url);
    assert.deepEqual(rows.map((r) => [r.name, r.follow, r.version, r.state]), [['Radio', '', '0.2.0', 'ok'], ['Radio dev', 'dev', '0.3.0', 'ok']]);
    assert.equal(rows[0].found.name, 'Radio', 'what the repository says is kept apart from the name given');
    await assert.rejects(() => s.add(url, { confirm: true, name: 'Other', follow: 'dev' }), /Already in the list/, 'same address and same branch');
});

test('edit: the name, the branch (and the address of an added one); the id stays, so a box keeps its program; no duplicate', async (t) => {
    const { root, make } = fixture(t);
    const url = repo(root, 'radio'); const s = make();
    await s.add(url, { confirm: true, name: 'Radio' }); await s.add(url, { confirm: true, name: 'Radio dev', follow: 'dev' });
    const [, a, b] = s.list();
    s.edit(a.id, { name: 'Cuisine' }, { confirm: true });
    assert.equal(s.list()[1].id, a.id); assert.equal(s.list()[1].name, 'Cuisine'); assert.equal(s.list()[1].follow, '');
    assert.throws(() => s.edit(b.id, { name: 'cuisine' }, { confirm: true }), /Name already used/);
    assert.throws(() => s.edit(b.id, { follow: '' }, { confirm: true }), /Already in the list/, 'a change that makes a duplicate');
    s.edit(b.id, { follow: 'next' }, { confirm: true });
    assert.equal(s.list()[2].id, b.id); assert.equal(s.list()[2].follow, 'next');
    assert.throws(() => s.edit(b.id, { follow: 'x' }), /Confirm/);
    assert.throws(() => s.edit('nope', { name: 'x' }, { confirm: true }), /No such/);
    s.edit(GAMBELI_ID, { name: 'Gambeli base' }, { confirm: true });
    assert.equal(s.list()[0].name, 'Gambeli base'); assert.equal(s.list()[0].builtin, true);
    assert.equal(s.list()[0].url, 'file:///nowhere/clavarium-gambeli.git', 'the base address is not edited');
});

test('the default program: Gambeli to begin with; another can be chosen; if it goes, Gambeli (or the first) takes over', async (t) => {
    const { make } = fixture(t);
    const s = make();
    await s.add('file:///nowhere/a.git', { confirm: true, name: 'A' }); await s.add('file:///nowhere/b.git', { confirm: true, name: 'B' });
    assert.deepEqual(s.list().map((r) => [r.name, r.default]), [['Gambeli', true], ['A', false], ['B', false]]);
    const b = s.list()[2];
    s.setDefault(b.id);
    assert.deepEqual(s.list().map((r) => r.default), [false, false, true]);
    assert.equal(s.defaultId(), b.id);
    assert.throws(() => s.setDefault('nope'), /No such/);
    s.remove(b.id);
    assert.equal(s.defaultId(), GAMBELI_ID, 'back to Gambeli');
    s.remove(GAMBELI_ID, { confirm: true });
    assert.equal(s.defaultId(), s.list()[0].id, 'the first one when Gambeli is gone');
    s.remove(s.list()[0].id);
    assert.equal(s.defaultId(), null); assert.deepEqual(s.list(), []);
});

test('a program asked for by name: found whatever the case; an unknown one is refused with the names known', async (t) => {
    const { make } = fixture(t);
    const s = make();
    await s.add('file:///nowhere/a.git', { confirm: true, name: 'Radio cuisine' });
    assert.equal(s.resolve(' radio CUISINE ').name, 'Radio cuisine');
    assert.equal(s.resolve('Gambeli').id, GAMBELI_ID);
    assert.throws(() => s.resolve('Radio'), (e) => e.status === 404 && /“Radio”/.test(e.message) && /Gambeli, Radio cuisine/.test(e.message));
    assert.throws(() => s.resolve(''), /Gambeli, Radio cuisine/);
});

test('what a box gets: its own program; none chosen, the default one; the default not ready, the newest one as before', async (t) => {
    const { root, make } = fixture(t);
    const url = repo(root, 'radio'); const s = make();
    await s.add(url, { confirm: true, name: 'Radio' }); await s.add(url, { confirm: true, name: 'Radio dev', follow: 'dev' });
    await s.refresh();
    const [, main, dev] = s.list();
    assert.equal(s.forBox(dev.id, DEFAULT_MODEL).version, '0.3.0'); assert.equal(s.forBox(main.id, DEFAULT_MODEL).version, '0.2.0');
    assert.equal(s.forBox(dev.id, DEFAULT_MODEL).name, 'Radio dev', 'the program carries the name of the list');
    assert.equal(s.forBox(null, DEFAULT_MODEL).version, '0.3.0', 'Gambeli is not reached here: the newest, as before');
    s.setDefault(main.id);
    assert.equal(s.forBox(null, DEFAULT_MODEL).version, '0.2.0', 'the default one');
    assert.equal(s.forBox(dev.id, DEFAULT_MODEL).version, '0.3.0');
    assert.equal(s.forBox('gone', DEFAULT_MODEL), null, 'a program that is not in the list: nothing');
    assert.equal(s.forBox(GAMBELI_ID, DEFAULT_MODEL), null, 'its own program not ready: nothing, never another one');
    assert.equal(s.fullImage(DEFAULT_MODEL, 'gone'), null);
});

test('migration: the lists recorded before are taken over with sensible names, nothing lost', async (t) => {
    const { make } = fixture(t);
    const sha10 = (x) => createHash('sha256').update(x).digest('hex').slice(0, 10);
    const before = { added: [
        { id: sha10('file:///nowhere/radio-cuisine.git'), url: 'file:///nowhere/radio-cuisine.git', at: '2026-12-01T10:00:00.000Z' },
        { id: sha10('file:///nowhere/radio-cuisine.git\ndev'), url: 'file:///nowhere/radio-cuisine.git', follow: 'dev', at: '2026-12-02T10:00:00.000Z' },
        { id: sha10('file:///nowhere/clavarium-gambeli.git\nbeta'), url: 'file:///nowhere/clavarium-gambeli.git', follow: 'beta', at: '2026-12-03T10:00:00.000Z' }], removedDefault: false, defaultFollow: 'next' };
    const file = new MemoryFile(structuredClone(before));
    const s = make({ file });
    assert.deepEqual(s.list().map((r) => [r.id, r.name, r.follow]), [
        [GAMBELI_ID, 'Gambeli', 'next'], [before.added[0].id, 'Radio cuisine', ''], [before.added[1].id, 'Radio cuisine dev', 'dev'], [before.added[2].id, 'Clavarium gambeli beta', 'beta']]);
    assert.equal(s.defaultId(), GAMBELI_ID);
    const kept = file.get();
    assert.deepEqual(kept.added.map((a) => [a.id, a.url, a.follow, a.at]), before.added.map((a) => [a.id, a.url, a.follow, a.at]), 'ids, addresses, branches and dates are the same');
    assert.deepEqual(kept.added.map((a) => a.name), ['Radio cuisine', 'Radio cuisine dev', 'Clavarium gambeli beta'], 'the names are kept in the file');
    assert.equal(kept.defaultFollow, 'next'); assert.equal(kept.removedDefault, false);
    /* A second reading changes nothing; a renamed one stays renamed. */
    s.edit(before.added[0].id, { name: 'Cuisine' }, { confirm: true });
    assert.equal(make({ file }).list()[1].name, 'Cuisine');
    /* Gambeli taken away before: still away, and the first of the list is the default. */
    const gone = make({ file: new MemoryFile({ added: [before.added[0]], removedDefault: true }) });
    assert.deepEqual(gone.list().map((r) => r.name), ['Radio cuisine']); assert.equal(gone.defaultId(), before.added[0].id);
    /* Nothing recorded at all. */
    assert.deepEqual(make({ file: new MemoryFile({}) }).list().map((r) => [r.id, r.name, r.default]), [[GAMBELI_ID, 'Gambeli', true]]);
});

test('looking before adding: what the repository says (name, version) or why not', async (t) => {
    const { root, make } = fixture(t);
    const url = repo(root, 'radio'); const s = make();
    assert.deepEqual(await s.probe(url, ''), { ok: true, name: 'Radio', version: '0.2.0' });
    assert.deepEqual(await s.probe(url, 'dev'), { ok: true, name: 'Radio', version: '0.3.0' });
    const absent = await s.probe(url, 'nope'); assert.equal(absent.ok, false); assert.equal(absent.missing, 'branch');
    assert.equal((await s.probe('http://example.org/x.git', '')).ok, false);
    assert.equal(s.list().length, 1, 'nothing was added');
});

/* ---- the boxes ---- */
const make2 = (over = {}) => new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), origin: () => 'https://clavarium.example.org', ...over });
const connect = async (boxes, program = undefined) => {
    const b = boxes.pair({ code: boxes.code('home', 'Salon', '', program).code, firmware: '0.1.54' });
    const s = new FakeSocket(); boxes.accept(s, boxes.byKey(b.key));
    s.box({ t: 'hello', firmware: '0.1.54', firmware_state: 'valid', volume: 50, muted: false });
    await new Promise((r) => setImmediate(r));
    return { b, s };
};
const call = async (boxes, method, path, body) => {
    const request = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { method, url: path, headers: {} });
    let status; let out = '';
    await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(x) { out = x; } }, boxes, () => true);
    return { status, body: JSON.parse(out) };
};
const progs = { A: { bytes: image('0.2.0'), version: '0.2.0', size: 4096, name: 'Radio' }, B: { bytes: image('0.3.0', 9), version: '0.3.0', size: 4096, name: 'Radio dev' } };

test('a new box is paired with its program (the code carries it); its list line says the program by name', async () => {
    const asked = [];
    const sources = { list: () => [{ id: 'A', name: 'Radio' }, { id: 'B', name: 'Radio dev' }], defaultId: () => 'A', has: (id) => ['A', 'B'].includes(id) };
    const boxes = make2({ sources, program: (m, id) => { asked.push(id); return progs[id ?? 'A'] ?? null; } });
    const { b } = await connect(boxes, 'B');
    const row = boxes.all().find((x) => x.id === b.id);
    assert.equal(row.program, 'B'); assert.equal(row.programName, 'Radio dev');
    const other = await connect(boxes);
    const r2 = boxes.all().find((x) => x.id === other.b.id);
    assert.equal(r2.program, null); assert.equal(r2.programName, 'Radio', 'none chosen: the default one, by its name');
    assert.throws(() => boxes.code('home', 'x', '', 'nope'), /No such program/);
});

test('a box in automatic mode is offered the program it follows (its own, else the default)', async () => {
    const sources = { list: () => [{ id: 'A', name: 'Radio' }, { id: 'B', name: 'Radio dev' }], defaultId: () => 'A', has: (id) => ['A', 'B'].includes(id) };
    const boxes = make2({ sources, program: (m, id) => progs[id ?? 'A'] ?? null });
    const withB = await connect(boxes, 'B'); const plain = await connect(boxes);
    boxes.offerAuto();
    assert.equal(withB.s.otas().length, 1, 'offered');
    assert.equal(withB.s.otas()[0].sha256, sha(progs.B.bytes), 'its own program');
    assert.equal(plain.s.otas()[0].sha256, sha(progs.A.bytes), 'the default one');
});

test('changing a box\'s program (a « Mettre à jour »): the box installs it at once, the choice is kept; not online, or no such program, is said', async () => {
    const sources = { list: () => [{ id: 'A', name: 'Radio' }, { id: 'B', name: 'Radio dev' }], defaultId: () => 'A', has: (id) => ['A', 'B'].includes(id) };
    const boxes = make2({ sources, program: (m, id) => progs[id ?? 'A'] ?? null });
    const { b, s } = await connect(boxes, 'A');
    s.otas().length = 0; s.sent.length = 0;
    const pending = call(boxes, 'POST', `/api/boxes/${b.id}/program`, { program: 'B' });
    await new Promise((r) => setTimeout(r, 20));
    const ota = s.otas()[0]; assert.ok(ota, 'the box is told to fetch it'); assert.equal(ota.sha256, sha(progs.B.bytes));
    s.box({ t: 'ack', id: ota.id, ok: true });
    const done = await pending;
    assert.equal(done.status, 200); assert.equal(boxes.all().find((x) => x.id === b.id).program, 'B');
    assert.equal(boxes.all().find((x) => x.id === b.id).programFrom?.name, 'Radio dev');
    assert.equal((await call(boxes, 'POST', `/api/boxes/${b.id}/program`, { program: 'nope' })).status, 404);
    s.close();
    assert.equal((await call(boxes, 'POST', `/api/boxes/${b.id}/program`, { program: 'A' })).status, 409, 'not online: said, nothing changed');
    assert.equal(boxes.all().find((x) => x.id === b.id).program, 'B');
});

test('the API: edit, default, look first; the image of a cable flash follows the program chosen', async (t) => {
    const { root, make } = fixture(t);
    const url = repo(root, 'radio'); const sources = make();
    const boxes = make2({ sources, flashImage: (program) => (program === 'x1' ? { bytes: Buffer.from('chosen'), version: '1', name: 'X', source: 'x1' } : null) });
    const added = await call(boxes, 'POST', '/api/boxes/sources', { url, name: 'Radio', confirm: true });
    assert.equal(added.status, 201); assert.equal(added.body.sources[1].name, 'Radio');
    const id = added.body.sources[1].id;
    assert.equal((await call(boxes, 'POST', '/api/boxes/sources/edit', { id, name: 'Cuisine', follow: 'dev' })).status, 400, 'confirmed first');
    const edited = await call(boxes, 'POST', '/api/boxes/sources/edit', { id, name: 'Cuisine', follow: 'dev', confirm: true });
    assert.equal(edited.status, 200); assert.deepEqual([edited.body.sources[1].name, edited.body.sources[1].follow, edited.body.sources[1].version], ['Cuisine', 'dev', '0.3.0']);
    const dflt = await call(boxes, 'POST', '/api/boxes/sources/default', { id });
    assert.equal(dflt.status, 200); assert.deepEqual(dflt.body.sources.map((r) => r.default), [false, true]);
    assert.equal((await call(boxes, 'POST', '/api/boxes/sources/default', { id: 'nope' })).status, 404);
    const seen = await call(boxes, 'POST', '/api/boxes/sources/probe', { url, follow: 'dev' });
    assert.deepEqual([seen.status, seen.body.ok, seen.body.name, seen.body.version], [200, true, 'Radio', '0.3.0']);
    assert.equal((await call(boxes, 'POST', '/api/boxes/sources/probe', { url: 'http://x.example/a.git' })).body.ok, false);
    assert.equal((await call(boxes, 'GET', '/api/boxes/firmware-about?program=x1')).body.name, 'X');
    assert.equal((await call(boxes, 'GET', '/api/boxes/firmware-about?program=other')).body.present, false);
});

test('the administration is an administrator\'s: none of its routes is in the members\' table, one decision for the whole API path', async () => {
    const { MEMBER_ROUTES } = await import('../server/access.mjs');
    const id = '11111111-1111-4111-8111-111111111111';
    for (const [method, path] of [['POST', '/api/boxes/sources/edit'], ['POST', '/api/boxes/sources/default'], ['POST', '/api/boxes/sources/probe'], ['POST', `/api/boxes/${id}/program`]]) {
        assert.equal(MEMBER_ROUTES.some(([m, re]) => m === method && re.test(path)), false, `${method} ${path}`);
    }
});

test('the words: French, one short line each', () => {
    for (const k of ['bp-section', 'bp-name', 'bp-repo', 'bp-branch', 'bp-found', 'bp-default', 'bp-set-default', 'bp-edit', 'bp-dup', 'bp-save', 'bp-pick', 'bp-update', 'bp-change-line', 'bp-none-here', 'bp-open-settings', 'bp-unknown', 'bp-add-title']) {
        assert.ok(SETTINGS_WORDS_FR[k] && SETTINGS_WORDS_FR[k].length <= 60, k);
        assert.doesNotMatch(SETTINGS_WORDS_FR[k], /\basset\b/i, k);
    }
});
