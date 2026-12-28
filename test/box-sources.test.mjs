/* WHERE A BOX'S PROGRAM COMES FROM (#711): the sources are git repositories; here they are small local ones made in a
   temporary folder (no network). What is read, refused, chosen; the owner's list; the page's words. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { Readable } from 'node:stream';
import { BoxSources, GAMBELI_ID, GAMBELI_URL, DEFAULT_MODEL, readDescriptor, sourceAddress, sourceFollow, runGit, flashImageFrom } from '../server/boxsources.mjs';
import { programReader } from '../server/boxprogram.mjs';
import { Boxes, handleBoxes } from '../server/boxes.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

class MemoryFile { #v; constructor(v) { this.#v = v; } get() { return structuredClone(this.#v); } set(v) { this.#v = structuredClone(v); } }
const image = (version, fill = 7) => { const b = Buffer.alloc(4096, fill); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const release = (version, bytes, over = {}) => ({ version, channel: 'stable', file: `releases/${version}.bin`, sha256: sha(bytes), size: bytes.length, ...over });
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });

/* A repository of a made-up source: files = { path: Buffer|string }, committed; its address. */
function repo(root, name, files) {
    const dir = join(root, name); mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q');
    for (const [path, content] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), content); }
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    return `file://${dir}`;
}
const descriptor = (releases, over = {}) => JSON.stringify({ name: 'Made-up', kind: 'voicebox', models: [DEFAULT_MODEL], releases, ...over });
function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'box-src-')); const made = [];
    t.after(async () => { for (const s of made) await s.refresh(); rmSync(root, { recursive: true, force: true }); });
    const make = (over = {}) => made[made.push(new BoxSources({ file: new MemoryFile({}), dir: join(root, 'data'), localOk: true, channel: () => 'stable', url: 'file:///nowhere/x.git', timeoutMs: 20_000, ...over })) - 1];
    return { root, make };
}
/* A source whose list is added as the owner would, and read. */
async function listed(sources, url) { await sources.add(url, { confirm: true }); await sources.refresh(); return sources.list().find((s) => s.url === url); }

test('the descriptor: a valid one is read, invalid releases are left out, a wrong kind or none is refused', () => {
    const a = image('0.2.0');
    const d = readDescriptor(descriptor([release('0.2.0', a), { ...release('0.2.1', a), sha256: 'abc' }, { ...release('0.2.2', a), channel: 'main' }, { ...release('0.2.3', a), file: '../x.bin' },
        { ...release('0.2.4', a), file: '/etc/x' }, { ...release('0.2.5', a), size: 10 }, { ...release('0.2.6', a), file: 'http://example.org/a.bin' }, release('not-a-version', a),
        release('0.3.0', a, { file: 'https://example.org/a.bin' })]));
    assert.deepEqual(d.releases.map((r) => r.version), ['0.2.0', '0.3.0']);
    assert.equal(d.releases[1].where, 'url'); assert.equal(d.name, 'Made-up');
    for (const bad of ['not json', '[]', descriptor([], { kind: 'audiobox' }), descriptor([], { models: [] }), descriptor([], { name: '' }), JSON.stringify({ name: 'x', kind: 'voicebox', models: ['a'] })]) assert.ok(readDescriptor(bad).error, bad);
});

test('an address: https and a host name only (file only where tests allow it); never an IP, credentials or a query', () => {
    assert.equal(sourceAddress(GAMBELI_URL), GAMBELI_URL);
    for (const bad of ['', 'http://example.org/a.git', 'git@example.org:a/b.git', 'ssh://example.org/a.git', 'https://user:pw@example.org/a.git', 'https://localhost/a.git', 'https://printer/a.git', 'https://example.org/a.git?x=1', 'file:///tmp/x', 'https://exa mple.org/a', '-oProxyCommand=x']) assert.equal(sourceAddress(bad), '', bad);
    assert.equal(sourceAddress('file:///tmp/x', { local: true }), 'file:///tmp/x');
    assert.equal(sourceAddress('https://[::1]/a.git'), '');
});

test('a source with a valid descriptor: its newest published program is proposed, whole', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.2.1', 8);
    const url = repo(root, 'good', { 'box-program.json': descriptor([release('0.2.0', a), release('0.2.1', b)]), 'releases/0.2.0.bin': a, 'releases/0.2.1.bin': b });
    const s = make(); const row = await listed(s, url);
    assert.equal(row.state, 'ok'); assert.equal(row.version, '0.2.1'); assert.equal(row.name, 'Good', 'the name of the line (made from the repository), not the descriptor\'s'); assert.equal(row.found.name, 'Made-up');
    const p = s.best(DEFAULT_MODEL);
    assert.equal(p.version, '0.2.1'); assert.equal(p.size, 4096); assert.equal(p.sha256, sha(b)); assert.ok(p.bytes.equals(b));
    assert.equal(s.best('another-model'), null, 'a model it does not list: nothing');
});

test('wrong sha256, wrong size, an image that does not start with 0xE9, an image saying another version: refused, never proposed', async (t) => {
    const { root, make } = fixture(t);
    const ok = image('0.2.0'); const merged = Buffer.from(ok); merged[0] = 0x00;
    const cases = {
        sha: { files: { 'releases/0.2.0.bin': ok }, rel: release('0.2.0', ok, { sha256: sha(Buffer.from('other')) }) },
        size: { files: { 'releases/0.2.0.bin': ok }, rel: release('0.2.0', ok, { size: 4000 }) },
        merged: { files: { 'releases/0.2.0.bin': merged }, rel: release('0.2.0', merged) },
        says: { files: { 'releases/0.2.0.bin': image('0.1.9') }, rel: release('0.2.0', image('0.1.9')) },
        missing: { files: {}, rel: release('0.2.0', ok) },
    };
    for (const [name, c] of Object.entries(cases)) {
        const url = repo(root, name, { 'box-program.json': descriptor([c.rel]), ...c.files });
        const s = make(); const row = await listed(s, url);
        assert.equal(row.state, 'refused', name); assert.equal(s.best(DEFAULT_MODEL), null, name); assert.ok(row.problem, name);
    }
});

test('a source without a descriptor, or with a wrong one, is refused calmly; a descriptor too large too', async (t) => {
    const { root, make } = fixture(t);
    for (const [name, files] of Object.entries({ none: { 'README.md': 'x' }, wrong: { 'box-program.json': '{"kind":"audiobox"}' }, big: { 'box-program.json': ' '.repeat(70_000) } })) {
        const row = await listed(make(), repo(root, name, files));
        assert.equal(row.state, 'refused', name);
    }
});

test('the channel is the instance\'s: stable offers stable only; beta and next take beta too', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.3.0-beta.1', 9);
    const url = repo(root, 'chan', { 'box-program.json': descriptor([release('0.2.0', a), release('0.3.0-beta.1', b, { channel: 'beta' })]), 'releases/0.2.0.bin': a, 'releases/0.3.0-beta.1.bin': b });
    let channel = 'stable'; const s = make({ channel: () => channel });
    await listed(s, url); assert.equal(s.best().version, '0.2.0');
    channel = 'beta'; await s.refresh(); assert.equal(s.best().version, '0.3.0-beta.1');
    const only = repo(root, 'betaonly', { 'box-program.json': descriptor([release('0.3.0-beta.1', b, { channel: 'beta' })]), 'releases/0.3.0-beta.1.bin': b });
    channel = 'stable'; const t2 = make({ channel: () => channel }); const row = await listed(t2, only);
    assert.equal(row.state, 'none', 'a beta alone is nothing on stable'); assert.equal(t2.best(), null);
});

test('several sources: the most recent compatible one wins; a newest that fails leaves the older, whole one, and says so', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.2.5', 8); const c = image('0.2.9', 9);
    const one = repo(root, 'one', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const two = repo(root, 'two', { 'box-program.json': descriptor([release('0.2.5', b)]), 'releases/0.2.5.bin': b });
    const bad = repo(root, 'bad', { 'box-program.json': descriptor([release('0.2.0', a), release('0.2.9', c, { sha256: sha(a) })]), 'releases/0.2.0.bin': a, 'releases/0.2.9.bin': c });
    const s = make(); await s.add(one, { confirm: true }); await s.add(two, { confirm: true }); await s.add(bad, { confirm: true }); await s.refresh();
    assert.equal(s.best().version, '0.2.5');
    const rows = s.list(); const r = rows.find((x) => x.url === bad);
    assert.equal(r.version, '0.2.0'); assert.equal(r.state, 'refused'); assert.match(r.problem, /0\.2\.9/);
});

test('a source that fails is a calm line: the others are read, what was found before is kept', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0');
    const url = repo(root, 'fine', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const s = make({ url: 'file:///nowhere/gone.git' }); await s.add(`file://${root}/nowhere.git`, { confirm: true }); await s.add(url, { confirm: true }); await s.refresh();
    const rows = s.list();
    assert.equal(rows[0].state, 'failed', 'the default one too'); assert.equal(rows[1].state, 'failed'); assert.match(rows[1].problem, /not reached/); assert.equal(rows[2].state, 'ok');
    assert.equal(s.best().version, '0.2.0');
    rmSync(join(root, 'fine'), { recursive: true, force: true }); await s.refresh();
    const again = s.list().find((x) => x.url === url);
    assert.equal(again.state, 'failed'); assert.equal(again.version, '0.2.0', 'its last good program stays proposed'); assert.equal(s.best().version, '0.2.0');
});

test('an image at an https address: the size said, https only; not downloaded when the fetch fails or says more', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0');
    const url = repo(root, 'web', { 'box-program.json': descriptor([release('0.2.0', a, { file: 'https://downloads.example.org/0.2.0.bin' })]) });
    const reply = (bytes, over = {}) => async () => ({ ok: true, url: 'https://downloads.example.org/0.2.0.bin', body: Readable.from([bytes]), ...over });
    let s = make({ fetcher: reply(a) }); assert.equal((await listed(s, url)).state, 'ok'); assert.equal(s.best().version, '0.2.0');
    s = make({ dir: join(root, 'data2'), fetcher: reply(Buffer.concat([a, Buffer.from('more')])) }); assert.equal((await listed(s, url)).state, 'refused');
    s = make({ dir: join(root, 'data3'), fetcher: reply(a, { url: 'http://downloads.example.org/0.2.0.bin' }) }); assert.equal((await listed(s, url)).state, 'refused', 'a redirect to http');
    s = make({ dir: join(root, 'data4'), fetcher: async () => { throw new Error('offline'); } }); assert.equal((await listed(s, url)).state, 'refused');
});

test('the list: Gambeli by default, an addition needs the confirmation and an https address, removing Gambeli needs it too; all said in What happened', async (t) => {
    const { make } = fixture(t); const said = [];
    const DEF = 'file:///nowhere/gambeli.git';
    const s = make({ url: DEF, said: (x) => said.push(x) });
    assert.deepEqual(s.list().map((r) => [r.id, r.name, r.builtin, r.state]), [[GAMBELI_ID, 'Gambeli', true, 'waiting']]);
    await assert.rejects(s.add('https://example.org/a/b.git'), /Confirm/);
    await assert.rejects(s.add('http://example.org/a/b.git', { confirm: true }), /Format/);
    await assert.rejects(s.add(DEF, { confirm: true }), /Already/);
    const mine = 'file:///nowhere/mine.git';
    await s.add(mine, { confirm: true }); await assert.rejects(s.add(mine, { confirm: true }), /Already/);
    assert.equal(s.list().length, 2); assert.equal(s.list()[1].name, 'Mine');
    assert.throws(() => s.remove(GAMBELI_ID), /Confirm/); assert.equal(s.list().length, 2);
    s.remove(GAMBELI_ID, { confirm: true }); assert.deepEqual(s.list().map((r) => r.url), [mine]);
    s.remove(s.list()[0].id); assert.equal(s.list().length, 0); assert.throws(() => s.remove('nope'), /No such/);
    await s.add(DEF, { confirm: true }); assert.equal(s.list()[0].id, GAMBELI_ID, 'put back');
    assert.deepEqual(said.map((x) => x.replace(/:.*/, '')), ['Box program source added', 'Box program source removed', 'Box program source removed', 'Box program source added']);
    const many = make({ file: new MemoryFile({}) });
    for (let i = 0; i < 7; i++) await many.add(`file:///nowhere/${i}.git`, { confirm: true });
    await assert.rejects(many.add('file:///nowhere/last.git', { confirm: true }), /at most/);
});

test('the list is kept, and the folder of the server stays a local source', async (t) => {
    const { root, make } = fixture(t);
    const file = new MemoryFile({}); const folder = join(root, 'folder'); mkdirSync(folder);
    const s = make({ file, local: programReader(folder) });
    assert.equal(s.best(), null);
    await s.add('file:///nowhere/mine.git', { confirm: true });
    assert.equal(make({ file }).list().length, 2, 'read again from the file');
    writeFileSync(join(folder, 'gambeli.bin'), image('0.9.0'));
    assert.equal(s.best().version, '0.9.0'); assert.equal(s.list().at(-1).local, true);
});

test('what the box is offered comes from the sources: the model it is compared to is the default one, the program it follows is asked by id', async (t) => {
    const asked = [];
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), program: (m, id) => { asked.push([m, id]); return null; } });
    const b = boxes.pair({ code: boxes.code('home', 'Salon').code, firmware: '0.1.54' });
    const socket = Object.assign(new (await import('node:events')).EventEmitter(), { readyState: 1, send() {}, close() {} });
    boxes.accept(socket, boxes.byKey(b.key));
    socket.emit('message', Buffer.from(JSON.stringify({ t: 'hello', firmware: '0.1.54', firmware_state: 'valid', volume: 50, muted: false })), false);
    await new Promise((r) => setImmediate(r));
    boxes.offerAuto();
    assert.ok(asked.length > 0 && asked.every(([m, id]) => m === DEFAULT_MODEL && id === null), 'asked for the default model, no program chosen');
    assert.equal(DEFAULT_MODEL, 'waveshare-esp32s3');
});

test('the page\'s API: the list, an addition after its confirmation, a removal, a reading now; a wrong address is a 400', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0');
    const url = repo(root, 'api', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const sources = make({ url: 'file:///nowhere/gambeli.git' });
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), sources });
    const call = async (method, path, body) => {
        const request = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { method, url: path, headers: {} });
        let status; let out = '';
        await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(x) { out = x; } }, boxes, () => true);
        return { status, body: JSON.parse(out) };
    };
    assert.equal((await call('GET', '/api/boxes/sources')).body.sources.length, 1);
    assert.equal((await call('POST', '/api/boxes/sources', { url })).status, 400, 'not without the confirmation');
    assert.equal((await call('POST', '/api/boxes/sources', { url: 'http://example.org/x.git', confirm: true })).status, 400);
    const added = await call('POST', '/api/boxes/sources', { url, confirm: true });
    assert.equal(added.status, 201); assert.equal(added.body.sources.length, 2);
    const checked = await call('POST', '/api/boxes/sources/check', {});
    assert.equal(checked.body.sources[1].version, '0.2.0'); assert.equal(checked.body.sources[0].state, 'failed', 'Gambeli, not reachable here: a state, not an error');
    assert.equal((await call('POST', '/api/boxes/sources/remove', { id: GAMBELI_ID })).status, 400);
    assert.equal((await call('POST', '/api/boxes/sources/remove', { id: GAMBELI_ID, confirm: true })).body.sources.length, 1);
    assert.equal((await call('POST', '/api/boxes/sources/remove', { id: 'nope' })).status, 404);
});

test('the words of the page: French, one short line each, every one said', () => {
    for (const k of ['bp-section', 'bp-check', 'bp-checking', 'bp-add', 'bp-add-open', 'bp-repo-eg', 'bp-warn', 'bp-remove', 'bp-remove-q', 'bp-remove-q-default', 'bp-remove-yes', 'bp-cancel', 'bp-ok', 'bp-none', 'bp-refused', 'bp-failed', 'bp-waiting', 'bp-latest', 'bp-latest-none', 'bp-local', 'bp-err-address']) {
        assert.ok(k in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR[k].length <= 48, k);
    }
    assert.equal(SETTINGS_WORDS_FR['bp-warn'], 'Ce programme tournera sur vos boîtiers');
});

test('the sources are an administrator\'s: no route of them is in the members\' table', async () => {
    const { MEMBER_ROUTES } = await import('../server/access.mjs');
    for (const [method, path] of [['GET', '/api/boxes/sources'], ['POST', '/api/boxes/sources'], ['POST', '/api/boxes/sources/remove'], ['POST', '/api/boxes/sources/check']]) {
        assert.equal(MEMBER_ROUTES.some(([m, re]) => m === method && re.test(path)), false, `${method} ${path}`);
    }
});

/* ---- #714: what a source FOLLOWS: its branch, one exact version, or a channel ('' = the main branch, as before) ---- */
const folderOf = (url) => url.replace(/^file:\/\//, '');
/* A repository with a descriptor on its main branch and another one on branch `next`. */
function twoBranches(root, name) {
    const a = image('0.2.0'); const b = image('0.3.0', 8); const c = image('0.3.1-beta.1', 9);
    const url = repo(root, name, { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const dir = folderOf(url);
    git(dir, 'checkout', '-q', '-b', 'next');
    writeFileSync(join(dir, 'box-program.json'), descriptor([release('0.2.0', a), release('0.3.0', b), release('0.3.1-beta.1', c, { channel: 'beta' })]));
    writeFileSync(join(dir, 'releases/0.3.0.bin'), b); writeFileSync(join(dir, 'releases/0.3.1-beta.1.bin'), c);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'next'); git(dir, 'checkout', '-q', 'main');
    return url;
}
async function followed(s, url, follow) { await s.add(url, { confirm: true, follow }); await s.refresh(); return s.list().find((r) => r.url === url); }

test('follow: the main branch by default, another branch when asked; a branch that is not there is a calm line', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'branches');
    let row = await followed(make(), url, ''); assert.equal(row.version, '0.2.0'); assert.equal(row.follow, '');
    const s = make({ dir: join(root, 'd2') }); row = await followed(s, url, 'next');
    assert.equal(row.version, '0.3.0'); assert.equal(row.follow, 'next'); assert.equal(s.best().version, '0.3.0');
    const none = make({ dir: join(root, 'd3') }); row = await followed(none, url, 'nope');
    assert.equal(row.state, 'none'); assert.equal(row.missing, 'branch'); assert.equal(none.best(), null); assert.equal(row.version, '');
});

test('a program older than another branch of the same repository says so: « newer » = the highest version known there; none for the newest, a pinned version or another repository', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'older'); const other = twoBranches(root, 'elsewhere');
    const s = make({ url });
    await s.add(url, { confirm: true, follow: 'next', name: 'Newer one' });
    await s.add(url, { confirm: true, follow: '0.2.0', name: 'Pinned' });
    await s.add(other, { confirm: true, name: 'Other repo' });
    await s.refresh();
    const by = Object.fromEntries(s.list().map((r) => [r.name, r]));
    assert.equal(by.Gambeli.version, '0.2.0');
    assert.deepEqual(by.Gambeli.newer, { version: '0.3.0', follow: 'next' }, 'main is behind next');
    assert.equal(by['Newer one'].newer, null);
    assert.equal(by.Pinned.newer, null, 'a pinned version is chosen, not old');
    assert.equal(by['Other repo'].newer, null, 'another repository is not compared');
});

test('follow: one exact version offers only that one; a beta one even on stable; an absent one offers nothing', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'pin');
    let s = make({ dir: join(root, 'p1') }); let row = await followed(s, url, 'next');
    assert.equal(s.best().version, '0.3.0');
    s = make({ dir: join(root, 'p2') }); row = await followed(s, url, '0.2.0'); assert.equal(row.state, 'ok');
    assert.equal(s.best().version, '0.2.0', 'not the newest of the main branch either');
    const both = make({ dir: join(root, 'p4') }); const branch = twoBranches(root, 'pin2');
    row = await followed(both, branch, '9.9.9'); assert.equal(row.missing, 'version'); assert.equal(both.best(), null); assert.match(row.problem, /9\.9\.9/);
});

test('follow: a version on another branch is not found from the main branch (the branch decides where it is read)', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'where');
    const s = make(); const row = await followed(s, url, '0.3.0');
    assert.equal(row.missing, 'version', 'only on branch next, and a source follows one thing at a time');
});

test('follow: « stable » or « beta » is the channel of this source, whatever the instance\'s', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.3.0-beta.1', 9);
    const url = repo(root, 'chan2', { 'box-program.json': descriptor([release('0.2.0', a), release('0.3.0-beta.1', b, { channel: 'beta' })]), 'releases/0.2.0.bin': a, 'releases/0.3.0-beta.1.bin': b });
    let s = make({ channel: () => 'stable', dir: join(root, 'c1') }); await followed(s, url, 'beta'); assert.equal(s.best().version, '0.3.0-beta.1', 'beta on a stable instance, asked');
    s = make({ channel: () => 'beta', dir: join(root, 'c2') }); await followed(s, url, 'stable'); assert.equal(s.best().version, '0.2.0', 'stable on a beta instance, asked');
    s = make({ channel: () => 'beta', dir: join(root, 'c3') }); await followed(s, url, ''); assert.equal(s.best().version, '0.3.0-beta.1', 'nothing asked: the instance\'s');
    s = make({ channel: () => 'stable', dir: join(root, 'c4') }); await followed(s, url, '0.3.0-beta.1'); assert.equal(s.best().version, '0.3.0-beta.1', 'a version asked by name: even a beta on stable');
});

test('follow: a reference is letters, digits . - _ / only; never « .. », never a leading dash, never given to git as an option', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'inject'); const calls = [];
    const s = make({ git: (args, o) => { calls.push(args); return runGit(args, o); } });
    for (const bad of ['-oProxyCommand=x', '--upload-pack=touch /tmp/x', '-x', 'a..b', '/x', 'x/', 'a//b', 'a b', 'x;y', '$(id)', 'a:b', 'a\nb', 'a'.repeat(81), 'x.lock', '.hidden', 'a@{1}', 'a~1', 'a^', 'a?', 'a*', 'a[b', 'a\\b']) {
        assert.equal(sourceFollow(bad), null, JSON.stringify(bad));
        await assert.rejects(s.add(url, { confirm: true, follow: bad }), /branch|version|stable/i, JSON.stringify(bad));
    }
    assert.equal(s.list().length, 1, 'nothing added'); assert.deepEqual(calls, []);
    for (const good of ['', 'next', 'release/0.3', 'feature_x-1.2', '0.1.54-beta.1', 'stable', 'beta']) assert.notEqual(sourceFollow(good), null, good);
    assert.equal(sourceFollow('  Beta '), 'beta'); assert.equal(sourceFollow(undefined), '');
    await followed(s, url, 'next');
    for (const args of calls) { const i = args.indexOf('--'); assert.ok(!args.slice(0, i < 0 ? args.length : i).some((a) => /next/.test(a)), 'never before « -- »'); }
    const fetch = calls.find((a) => a.includes('fetch') && a.includes(url)); assert.ok(fetch.indexOf('refs/heads/next') > fetch.indexOf('--'), 'branch refspec after --');
});

test('follow: sources recorded before (no reference) follow the main branch, as they did', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'old'); const file = new MemoryFile({ added: [{ id: 'abcdef0123', url, at: '2026-12-01T00:00:00.000Z' }], removedDefault: true });
    const s = make({ file }); await s.refresh();
    const row = s.list()[0]; assert.equal(row.follow, ''); assert.equal(row.version, '0.2.0');
    assert.equal(s.best().version, '0.2.0');
});

test('follow: changing it is a gesture (confirmed, noted in What happened), for Gambeli too; the list keeps it', async (t) => {
    const { root, make } = fixture(t); const said = [];
    const url = twoBranches(root, 'change'); const file = new MemoryFile({});
    const s = make({ url, file, said: (x) => said.push(x) });
    await s.refresh(); assert.equal(s.best().version, '0.2.0');
    assert.throws(() => s.follow(GAMBELI_ID, 'next'), /Confirm/); assert.equal(s.list()[0].follow, '');
    assert.throws(() => s.follow(GAMBELI_ID, 'a..b', { confirm: true }), /branch/i);
    assert.throws(() => s.follow('nope', 'next', { confirm: true }), /No such/);
    await s.follow(GAMBELI_ID, 'next', { confirm: true, by: 'me' }); await s.refresh();
    assert.equal(s.list()[0].follow, 'next'); assert.equal(s.best().version, '0.3.0');
    assert.equal(make({ url, file }).list()[0].follow, 'next', 'kept');
    await s.follow(GAMBELI_ID, '', { confirm: true }); await s.refresh(); assert.equal(s.best().version, '0.2.0');
    assert.ok(said.some((x) => /followed/.test(x) && /next/.test(x)), said.join('|'));
    const mine = twoBranches(root, 'mine'); await s.add(mine, { confirm: true });
    const id = s.list().find((r) => r.url === mine).id; await s.follow(id, '0.2.0', { confirm: true });
    assert.equal(s.list().find((r) => r.id === id).follow, '0.2.0');
    assert.equal(make({ url, file }).list().find((r) => r.id === id).follow, '0.2.0');
});

test('follow, the page\'s API: given on adding, changed on its own route; a bad one is a 400', async (t) => {
    const { root, make } = fixture(t);
    const url = twoBranches(root, 'apif');
    const sources = make({ url: 'file:///nowhere/gambeli.git' });
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), sources });
    const call = async (method, path, body) => {
        const request = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { method, url: path, headers: {} });
        let status; let out = '';
        await handleBoxes(request, { writeHead(s) { status = s; return this; }, end(x) { out = x; } }, boxes, () => true);
        return { status, body: JSON.parse(out) };
    };
    assert.equal((await call('POST', '/api/boxes/sources', { url, confirm: true, follow: '--x' })).status, 400);
    const added = await call('POST', '/api/boxes/sources', { url, confirm: true, follow: 'next' });
    assert.equal(added.status, 201); assert.equal(added.body.sources[1].follow, 'next');
    assert.equal((await call('POST', '/api/boxes/sources/check', {})).body.sources[1].version, '0.3.0');
    const id = added.body.sources[1].id;
    assert.equal((await call('POST', '/api/boxes/sources/follow', { id, follow: '' })).status, 400, 'not without the confirmation');
    assert.equal((await call('POST', '/api/boxes/sources/follow', { id, follow: 'a..b', confirm: true })).status, 400);
    assert.equal((await call('POST', '/api/boxes/sources/follow', { id: 'nope', follow: '', confirm: true })).status, 404);
    assert.equal((await call('POST', '/api/boxes/sources/follow', { id, follow: '', confirm: true })).body.sources[1].follow, '');
    const { MEMBER_ROUTES } = await import('../server/access.mjs');
    assert.equal(MEMBER_ROUTES.some(([m, re]) => m === 'POST' && re.test('/api/boxes/sources/follow')), false);
});

test('the words of what a source follows: French, one short line each', () => {
    for (const k of ['bp-follow-main', 'bp-save', 'bp-err-follow', 'bp-missing', 'bp-missing-branch', 'bp-missing-version']) {
        assert.ok(k in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR[k].length <= 48, k);
    }
});

/* THE FULL IMAGE (0.4.0-next.22): a release may also say `full` -- the merged image (bootloader, partitions, program) a cable
   flash writes at 0x0 into an empty box. Same rules as the program's own file; kept beside it; the program stays offered if it fails. */
const APP_AT = 0x20000;
const fullImage = (version, fill = 5) => { const b = Buffer.alloc(APP_AT + 4096, fill); b[0] = 0xe9; image(version, fill).copy(b, APP_AT); return b; };
const fullOf = (bytes, over = {}) => ({ file: 'releases/full.bin', sha256: sha(bytes), size: bytes.length, ...over });

test('full: the descriptor reads it with the same path rules; a bad one leaves the release without it; none is as before', () => {
    const a = image('0.2.0'); const f = fullImage('0.2.0');
    const d = readDescriptor(descriptor([
        release('0.2.0', a, { full: fullOf(f) }), release('0.2.1', a, { full: fullOf(f, { file: '../full.bin' }) }), release('0.2.2', a, { full: fullOf(f, { sha256: 'abc' }) }),
        release('0.2.3', a, { full: fullOf(f, { file: '/etc/full.bin' }) }), release('0.2.4', a, { full: fullOf(f, { size: 20 * 1024 * 1024 }) }), release('0.2.5', a, { full: fullOf(f, { file: 'http://example.org/f.bin' }) }),
        release('0.2.6', a, { full: fullOf(f, { file: 'https://example.org/f.bin' }) }), release('0.2.7', a)]));
    assert.deepEqual(d.releases.map((r) => r.version), ['0.2.0', '0.2.1', '0.2.2', '0.2.3', '0.2.4', '0.2.5', '0.2.6', '0.2.7'], 'the program itself stays offered');
    assert.equal(d.releases[0].full.file, 'releases/full.bin'); assert.equal(d.releases[0].full.where, 'path'); assert.equal(d.releases[0].full.size, f.length);
    assert.deepEqual(d.releases.slice(1, 6).map((r) => r.full ?? null), [null, null, null, null, null]);
    assert.equal(d.releases[6].full.where, 'url'); assert.equal(d.releases[7].full ?? null, null);
});

test('full: the source\'s newest release brings its image, whole; the program is the same as before', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const f = fullImage('0.2.0');
    const url = repo(root, 'withfull', { 'box-program.json': descriptor([release('0.2.0', a, { full: fullOf(f) })]), 'releases/0.2.0.bin': a, 'releases/full.bin': f });
    const s = make(); await listed(s, url);
    const got = s.fullImage(DEFAULT_MODEL);
    assert.ok(got.bytes.equals(f)); assert.equal(got.version, '0.2.0'); assert.equal(got.name, 'Withfull'); assert.equal(got.source, s.list().find((r) => r.url === url).id);
    assert.equal(s.best().version, '0.2.0');
    assert.equal(s.fullImage('another-model'), null, 'a model it does not list: nothing');
});

test('full: a wrong sha256, a wrong size, a path out of the repository, an image saying another version: refused; the program stays offered', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const f = fullImage('0.2.0'); const other = fullImage('0.1.9');
    const bad = fullImage('0.2.0'); bad[0] = 0;
    const cases = {
        sha: { full: fullOf(f, { sha256: sha(Buffer.from('other')) }), files: { 'releases/full.bin': f } },
        size: { full: fullOf(f, { size: f.length - 10 }), files: { 'releases/full.bin': f } },
        says: { full: fullOf(other), files: { 'releases/full.bin': other } },
        notimage: { full: fullOf(bad), files: { 'releases/full.bin': bad } },
        gone: { full: fullOf(f), files: {} },
        out: { full: fullOf(f, { file: '../full.bin' }), files: { 'releases/full.bin': f } },
    };
    for (const [name, c] of Object.entries(cases)) {
        const url = repo(root, `f-${name}`, { 'box-program.json': descriptor([release('0.2.0', a, { full: c.full })]), 'releases/0.2.0.bin': a, ...c.files });
        const s = make(); const row = await listed(s, url);
        assert.equal(s.fullImage(DEFAULT_MODEL), null, `${name}: no full image`);
        assert.equal(s.best().version, '0.2.0', `${name}: the program is still offered`); assert.equal(row.version, '0.2.0', name);
    }
});

test('full: one of 10 MB is taken; none declared: nothing, as before', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const big = Buffer.alloc(APP_AT + 10 * 1024 * 1024, 5); big[0] = 0xe9; image('0.2.0').copy(big, APP_AT);
    const url = repo(root, 'big', { 'box-program.json': descriptor([release('0.2.0', a, { full: fullOf(big) })]), 'releases/0.2.0.bin': a, 'releases/full.bin': big });
    const s = make(); await listed(s, url); assert.equal(s.fullImage().bytes.length, big.length);
    const plain = repo(root, 'plain', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const p = make(); await listed(p, plain); assert.equal(p.fullImage(), null); assert.equal(p.best().version, '0.2.0');
});

test('full: it follows the program\'s own choice -- the channel, a followed version; the newest source with an image wins', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.3.0-beta.1', 9); const fa = fullImage('0.2.0'); const fb = fullImage('0.3.0-beta.1', 9);
    const files = { 'releases/0.2.0.bin': a, 'releases/0.3.0-beta.1.bin': b, 'releases/fa.bin': fa, 'releases/fb.bin': fb };
    const rels = [release('0.2.0', a, { full: fullOf(fa, { file: 'releases/fa.bin' }) }), release('0.3.0-beta.1', b, { channel: 'beta', full: fullOf(fb, { file: 'releases/fb.bin' }) })];
    const url = repo(root, 'chanfull', { 'box-program.json': descriptor(rels), ...files });
    let channel = 'stable'; const s = make({ channel: () => channel });
    await listed(s, url); assert.equal(s.fullImage().version, '0.2.0');
    channel = 'beta'; await s.refresh(); assert.equal(s.fullImage().version, '0.3.0-beta.1'); assert.ok(s.fullImage().bytes.equals(fb));
    await s.follow(s.list().find((r) => r.url === url).id, '0.2.0', { confirm: true }); await s.refresh(); assert.equal(s.fullImage().version, '0.2.0');
});

test('full: an image at an https address is downloaded with its size checked, then kept', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const f = fullImage('0.2.0'); let fetched = 0;
    const url = repo(root, 'urlfull', { 'box-program.json': descriptor([release('0.2.0', a, { full: fullOf(f, { file: 'https://example.org/full.bin' }) })]), 'releases/0.2.0.bin': a });
    const fetcher = async (u) => { fetched++; return { ok: true, url: u, body: Readable.from([f]) }; };
    const s = make({ fetcher }); await listed(s, url);
    assert.ok(s.fullImage().bytes.equals(f)); await s.refresh(); assert.equal(fetched, 1, 'kept once checked');
});

test('the flash image: the followed source\'s full image first, else the folder of this server, else nothing', async () => {
    const f = fullImage('0.2.0'); const local = Buffer.alloc(8192, 3); local[0] = 0xe9;
    const sources = { fullImage: () => ({ bytes: f, version: '0.2.0', name: 'Gambeli', source: 'gambeli' }) };
    const first = flashImageFrom(sources, () => local);
    assert.ok(first.bytes.equals(f)); assert.equal(first.version, '0.2.0'); assert.equal(first.name, 'Gambeli'); assert.equal(first.source, 'gambeli');
    const second = flashImageFrom({ fullImage: () => null }, () => local);
    assert.ok(second.bytes.equals(local)); assert.equal(second.source, 'local');
    assert.equal(flashImageFrom({ fullImage: () => null }, () => { throw new Error('no file'); }), null);
    assert.equal(flashImageFrom(null, () => null), null); assert.equal(flashImageFrom({ fullImage: () => null }, () => Buffer.alloc(0)), null);
    assert.ok(flashImageFrom(null, () => local).bytes.equals(local), 'no sources at all: the folder');
});

test('the install API says the version and the source of the image it offers; as before when it only knows bytes', async () => {
    const get = async (boxes, path) => {
        const request = Object.assign(Readable.from([]), { method: 'GET', url: path, headers: {} });
        let out; await handleBoxes(request, { writeHead() { return this; }, end(b) { out = b; } }, boxes, () => true);
        return JSON.parse(out);
    };
    const mk = (flashImage) => new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), flashImage });
    const f = fullImage('0.1.54-beta.1');
    assert.deepEqual(await get(mk(() => ({ bytes: f, version: '0.1.54-beta.1', name: 'Gambeli', source: 'gambeli' })), '/api/boxes/firmware-about'), { present: true, size: f.length, version: '0.1.54-beta.1', name: 'Gambeli', source: 'gambeli' });
    assert.deepEqual(await get(mk(() => ({ bytes: f, version: '', name: '', source: 'local' })), '/api/boxes/firmware-about'), { present: true, size: f.length, source: 'local' });
    assert.deepEqual(await get(mk(() => f), '/api/boxes/firmware-about'), { present: true, size: f.length });
    assert.deepEqual(await get(mk(() => null), '/api/boxes/firmware-about'), { present: false, size: 0 });
    const request = Object.assign(Readable.from([]), { method: 'GET', url: '/api/boxes/firmware', headers: {} });
    let sent; await handleBoxes(request, { writeHead() { return this; }, end(b) { sent = b; } }, mk(() => ({ bytes: f, version: '1', name: 'x', source: 's' })), () => true);
    assert.ok(Buffer.isBuffer(sent) && sent.equals(f), 'the download is the bytes');
});

test('the words of the install line: French, one short line', () => {
    assert.ok('bx-image' in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR['bx-image'].length <= 48);
    assert.deepEqual([...SETTINGS_WORDS_FR['bx-image'].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), ['name', 'v']);
});

test('the same repository can be listed again for another branch or version; a duplicate is the same address AND the same follow (#739)', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.3.0', 9);
    const url = repo(root, 'twice', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const dir = url.replace('file://', '');
    git(dir, 'checkout', '-q', '-b', 'next');
    writeFileSync(join(dir, 'releases/0.3.0.bin'), b); writeFileSync(join(dir, 'box-program.json'), descriptor([release('0.3.0', b)]));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'next'); git(dir, 'checkout', '-q', 'main');
    const s = make();
    await s.add(url, { confirm: true }); await s.add(url, { confirm: true, follow: 'next' });
    await assert.rejects(() => s.add(url, { confirm: true }), /Already in the list/);
    await assert.rejects(() => s.add(url, { confirm: true, follow: 'next' }), /Already in the list/);
    await s.refresh();
    const rows = s.list().filter((r) => r.url === url);
    assert.equal(rows.length, 2); assert.notEqual(rows[0].id, rows[1].id, 'two ids for one address');
    assert.deepEqual(rows.map((r) => [r.follow, r.version]), [['', '0.2.0'], ['next', '0.3.0']]);
    assert.equal(rows[0].id, createHash('sha256').update(String(url).toLowerCase()).digest('hex').slice(0, 10), 'a source without follow keeps its former id');
    s.remove(rows[1].id);
    assert.deepEqual(s.list().filter((r) => r.url === url).map((r) => r.follow), [''], 'one line leaves, the other stays');
});

test('Gambeli too can be listed twice, with another branch; the base source keeps its id; the limit holds (#739)', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0');
    const url = repo(root, 'base', { 'box-program.json': descriptor([release('0.2.0', a)]), 'releases/0.2.0.bin': a });
    const s = make({ url });
    await assert.rejects(() => s.add(url, { confirm: true }), /Already in the list/);
    await s.add(url, { confirm: true, follow: 'beta' });
    const rows = s.list();
    assert.equal(rows.length, 2); assert.equal(rows[0].id, 'gambeli'); assert.equal(rows[0].builtin, true); assert.equal(rows[1].builtin, false); assert.equal(rows[1].follow, 'beta');
    assert.throws(() => s.follow(rows[1].id, '', { confirm: true }), /Already in the list/, 'a change that would make a duplicate');
    for (let i = 0; i < 6; i++) await s.add(url, { confirm: true, follow: `b${i}` });
    await assert.rejects(() => s.add(url, { confirm: true, follow: 'one-more' }), /8 sources at most/);
    s.remove(rows[1].id);
    assert.equal(s.list().length, 7, 'removing a line removes only that one');
    assert.ok(s.list().some((r) => r.id === 'gambeli'));
});

test('the words of the missing program: French, one short line', () => {
    for (const k of ['bo-add-program', 'bo-ask-admin']) assert.ok(SETTINGS_WORDS_FR[k] && SETTINGS_WORDS_FR[k].length <= 48, k);
});

/* THE PICTURE OF THE BOOT BUTTON (24-12): a program may say `bootImage` in its descriptor -- a path inside the repository to a
   png, webp or jpg picture of at most 300 KB. It is read with the descriptor (the program's trust), its type checked by its first
   bytes, never run; a bad one is left out and the page of the programs says so in a line. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x2c, 1, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(300, 3)]);
const withBoot = (root, name, path, bytes, over = {}) => {
    const a = image('0.2.0');
    return repo(root, name, { 'box-program.json': descriptor([release('0.2.0', a)], { bootImage: path, ...over }), 'releases/0.2.0.bin': a, ...(bytes ? { [path]: bytes } : {}) });
};

test('bootImage: the descriptor keeps a good path, says why a bad one is left out; none declared says nothing', () => {
    const a = image('0.2.0'); const one = (v) => readDescriptor(descriptor([release('0.2.0', a)], { bootImage: v }));
    for (const ok of ['docs/boot-button.png', 'boot.webp', 'a/b/c.JPG', 'x.jpeg']) { const d = one(ok); assert.equal(d.bootImage, ok); assert.equal(d.bootProblem ?? '', ''); }
    for (const bad of ['../boot.png', 'a/../boot.png', '/etc/boot.png', 'docs/boot.svg', 'docs/boot.gif', 'docs/boot', 'https://example.org/boot.png', 'a//b.png', 'a b.png', 5, ['x.png']]) {
        const d = one(bad); assert.equal(d.bootImage ?? '', '', String(bad)); assert.ok(d.bootProblem, `${bad}: a line that says why`); assert.ok(d.releases.length === 1, 'the program stays offered');
    }
    const none = readDescriptor(descriptor([release('0.2.0', a)])); assert.equal(none.bootImage ?? '', ''); assert.equal(none.bootProblem ?? '', '');
});

test('bootImage: read with the program, served by its id with its type; the list says it has one', async (t) => {
    const { root, make } = fixture(t);
    const s = make();
    for (const [path, bytes, type] of [['docs/boot.png', PNG, 'image/png'], ['docs/boot.jpg', JPG, 'image/jpeg'], ['docs/boot.webp', WEBP, 'image/webp']]) {
        const url = withBoot(root, `b-${type.slice(6)}`, path, bytes);
        const row = await listed(s, url);
        assert.equal(row.bootImage, true, type); assert.equal(row.bootProblem ?? '', '');
        const got = s.bootImage(row.id); assert.equal(got.type, type); assert.ok(got.bytes.equals(bytes));
    }
    assert.equal(s.bootImage('nobody'), null);
});

test('bootImage: none declared, a missing file, a wrong signature, a wrong type for its name, over 300 KB: no picture, a line that says why; the program stays', async (t) => {
    const { root, make } = fixture(t);
    const big = Buffer.concat([PNG, Buffer.alloc(300 * 1024, 9)]);
    const cases = {
        none: { url: repo(root, 'nb', { 'box-program.json': descriptor([release('0.2.0', image('0.2.0'))]), 'releases/0.2.0.bin': image('0.2.0') }), problem: false },
        gone: { url: withBoot(root, 'gone', 'docs/boot.png', null), problem: true },
        svg: { url: withBoot(root, 'svg', 'docs/boot.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')), problem: true },
        text: { url: withBoot(root, 'text', 'docs/boot.png', Buffer.from('not a picture at all')), problem: true },
        mismatch: { url: withBoot(root, 'mm', 'docs/boot.jpg', PNG), problem: true },
        large: { url: withBoot(root, 'large', 'docs/boot.png', big), problem: true },
        path: { url: withBoot(root, 'path', '../boot.png', PNG), problem: true },
    };
    for (const [name, c] of Object.entries(cases)) {
        const s = make(); const row = await listed(s, c.url);
        assert.equal(row.bootImage ?? false, false, `${name}: no picture`); assert.equal(s.bootImage(row.id), null, name);
        assert.equal(Boolean(row.bootProblem), c.problem, `${name}: ${row.bootProblem}`); assert.equal(row.version, '0.2.0', `${name}: the program is still there`);
    }
});

test('bootImage, the API: the picture of a program by its id, with safe headers; 404 when it has none; the list is without bytes', async (t) => {
    const { root, make } = fixture(t);
    const s = make(); const row = await listed(s, withBoot(root, 'api', 'docs/boot.png', PNG)); const bare = await listed(s, repo(root, 'bare', { 'box-program.json': descriptor([release('0.2.0', image('0.2.0'))]), 'releases/0.2.0.bin': image('0.2.0') }));
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), sources: s });
    const get = async (path) => {
        const request = Object.assign(Readable.from([]), { method: 'GET', url: path, headers: {} });
        let status; let head; let out; await handleBoxes(request, { writeHead(st, h) { status = st; head = h; return this; }, end(b) { out = b; } }, boxes, () => true);
        return { status, head, out };
    };
    const ok = await get(`/api/boxes/sources/${row.id}/boot-image`);
    assert.equal(ok.status, 200); assert.equal(ok.head['content-type'], 'image/png'); assert.equal(ok.head['x-content-type-options'], 'nosniff'); assert.match(ok.head['content-security-policy'], /default-src 'none'/);
    assert.ok(Buffer.isBuffer(ok.out) && ok.out.equals(PNG));
    assert.equal((await get(`/api/boxes/sources/${bare.id}/boot-image`)).status, 404);
    assert.equal((await get('/api/boxes/sources/nobody/boot-image')).status, 404);
    assert.ok(!JSON.stringify(s.list()).includes('"bytes"'), 'the list says it, never carries it');
});

test('bootImage: its words (the line of the programs page), French, one short line', () => {
    assert.ok('bp-boot-bad' in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR['bp-boot-bad'].length <= 48);
});

/* THE PROGRAM'S SHEET (28-12): what the page shows of a program -- size, fingerprint, models, the channel of the version, what the repository holds. */
test('a program line carries what its sheet shows: the channel, size, fingerprint, models of the newest version, and the releases the repository holds', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.2.1-beta.1', 8);
    const url = repo(root, 'sheet', { 'box-program.json': descriptor([release('0.2.0', a), release('0.2.1-beta.1', b, { channel: 'beta' })]), 'releases/0.2.0.bin': a, 'releases/0.2.1-beta.1.bin': b });
    const s = make({ channel: () => 'beta' }); const row = await listed(s, url);
    assert.equal(row.version, '0.2.1-beta.1');
    assert.equal(row.channel, 'beta'); assert.equal(row.size, 4096); assert.equal(row.sha256, sha(b)); assert.deepEqual(row.models, [DEFAULT_MODEL]);
    assert.deepEqual(row.releases, [{ version: '0.2.1-beta.1', channel: 'beta', size: 4096 }, { version: '0.2.0', channel: 'stable', size: 4096 }]);
    assert.equal(JSON.stringify(row).includes('"bytes"'), false, 'never the image itself in the list');
});

test('a line that follows « beta » or « stable » reads the branch of that name when the repository has one, else the main branch', async (t) => {
    const { root, make } = fixture(t);
    const a = image('0.2.0'); const b = image('0.3.0-beta.1', 8);
    const dir = join(root, 'chan'); mkdirSync(join(dir, 'releases'), { recursive: true });
    writeFileSync(join(dir, 'releases/0.2.0.bin'), a); writeFileSync(join(dir, 'box-program.json'), descriptor([release('0.2.0', a)]));
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    git(dir, 'checkout', '-q', '-b', 'beta');
    writeFileSync(join(dir, 'releases/0.3.0-beta.1.bin'), b); writeFileSync(join(dir, 'box-program.json'), descriptor([release('0.3.0-beta.1', b, { channel: 'beta' })]));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'beta'); git(dir, 'checkout', '-q', 'main');
    const url = `file://${dir}`;
    const s = make({ channel: () => 'stable' });
    await s.add(url, { confirm: true, follow: 'beta', name: 'Chan beta' }); await s.add(url, { confirm: true, follow: 'stable', name: 'Chan stable' }); await s.refresh();
    const rows = s.list();
    assert.equal(rows.find((r) => r.name === 'Chan beta').version, '0.3.0-beta.1', 'the beta branch');
    assert.equal(rows.find((r) => r.name === 'Chan stable').version, '0.2.0', 'no stable branch: the main branch, as before');
});
