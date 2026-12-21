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
import { BoxSources, GAMBELI_ID, GAMBELI_URL, DEFAULT_MODEL, readDescriptor, sourceAddress, sourceFollow, runGit } from '../server/boxsources.mjs';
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
    assert.equal(row.state, 'ok'); assert.equal(row.version, '0.2.1'); assert.equal(row.name, 'Made-up');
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
    await assert.rejects(s.add('http://example.org/a/b.git', { confirm: true }), /https/);
    await assert.rejects(s.add(DEF, { confirm: true }), /Already/);
    const mine = 'file:///nowhere/mine.git';
    await s.add(mine, { confirm: true }); await assert.rejects(s.add(mine, { confirm: true }), /Already/);
    assert.equal(s.list().length, 2); assert.equal(s.list()[1].name, 'mine');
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

test('what the box is offered comes from the sources: the model it is compared to is the default one', async (t) => {
    const asked = [];
    const boxes = new Boxes({ file: new MemoryFile([]), exists: () => true, hear: async () => '', say: async () => {}, speak: async () => Buffer.alloc(16), program: (m) => { asked.push(m); return null; } });
    boxes.offerAuto();
    assert.deepEqual(asked, [DEFAULT_MODEL], 'asked for the default model');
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
    for (const k of ['bp-title', 'bp-title-is', 'bp-check', 'bp-checking', 'bp-add', 'bp-add-label', 'bp-add-eg', 'bp-warn', 'bp-remove', 'bp-remove-q', 'bp-remove-q-default', 'bp-remove-yes', 'bp-cancel', 'bp-ok', 'bp-none', 'bp-refused', 'bp-failed', 'bp-waiting', 'bp-latest', 'bp-latest-none', 'bp-local', 'bp-err-address']) {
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
    for (const k of ['bp-options', 'bp-follow', 'bp-follow-is', 'bp-follow-line', 'bp-follow-main', 'bp-follow-beta', 'bp-follow-eg', 'bp-save', 'bp-err-follow', 'bp-missing-branch', 'bp-missing-version']) {
        assert.ok(k in SETTINGS_WORDS_FR && SETTINGS_WORDS_FR[k].length <= 48, k);
    }
});
