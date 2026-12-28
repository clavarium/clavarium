/* AN ONLINE FOLDER (Nextcloud / WebDAV) BROWSED BY ITS PERSON (filesview.mjs, 28-12): POST /api/tether/files-list, GET
   /api/tether/files-download, POST /api/tether/rename-target. Read through Tether's files connector as the person's own
   read, never an agent's; a file streamed, never held whole. A files connector of the test answers; example.com only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { VERBS } from 'clavarium-tether/verbs';
import { Tethers } from '../server/tethers.mjs';
import { handleApi } from '../server/api.mjs';
import { listFolder, openFile, cleanPath, entriesOfText } from '../server/filesview.mjs';
import { Accounts, folderTitle } from '../server/accounts.mjs';

/* A Tether new enough to hand a person a file (files.download, 0.1.13): the download tests wait for it. */
const NEW_TETHER = Boolean(VERBS['files.download']);
const FOLDER = { id: 'files-nextcloud-example-com', title: 'Clients', kind: 'files', connector: 'webdav', config: { url: 'https://cloud.example.com/remote.php/dav/files/alice', user: 'alice', root: '/Shared' }, secrets: { password: 'dav-pass' } };
const MAIL = { id: 'mail-someone-example-com', title: 'Mail', kind: 'mail', connector: 'mail', config: { user: 'someone@example.com' } };
const OWNER = { id: 'person:owner', name: 'Owner' };
const PNG = randomBytes(5000);
const LIST_TEXT = ['~/docs: 3 entries', 'sub/', 'a b.pdf  1200  application/pdf', 'plain.txt', '... and 7 more'].join('\n');

function world(t, answer) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-filesview-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const asked = [];
    const files = { run: async (verb, target, a, ctx) => { asked.push({ verb, a, person: ctx.person?.id, agent: ctx.agent }); return answer(verb, a, target); } };
    const tethers = new Tethers({ dataDir: dir, resources: { workFolder: () => dir }, conversations: () => [], secrets: { reveal: async () => 'never-shown-password' }, connectors: { webdav: files, mail: files } });
    tethers.store().putTarget(FOLDER); tethers.store().putTarget(MAIL);
    return { tethers, asked, dir };
}
const dataAnswer = (verb, a) => {
    if (verb === 'files.list') return { text: '~: 2 entries', size: 12, entries: [{ name: 'p.png', dir: false, size: 5000, type: 'image/png', modified: 'Mon, 28 Dec 2026 10:00:00 GMT' }, { name: 'docs', dir: true, size: null, type: null, modified: null }], path: '~', more: 0 };
    if (verb === 'files.download') return { text: 'x', size: 5000, stream: Readable.from([PNG]), name: 'p.png', type: 'image/png', length: 5000 };
    throw new Error(`unexpected ${verb}`);
};

test('a path is the folder\'s own: segments only; "..", an encoded dot or slash, a backslash, a control character: refused', () => {
    assert.equal(cleanPath(''), ''); assert.equal(cleanPath('/a//b/./c/'), 'a/b/c'); assert.equal(cleanPath(undefined), '');
    for (const bad of ['..', 'a/../b', '%2e%2e/x', 'a%2Fb', 'a%5cb', 'a\\b', 'a\u0000b', 'x'.repeat(1001)]) assert.throws(() => cleanPath(bad), (e) => e.status === 400 && e.kind === 'bad-path', bad);
});

test('Tether\'s text lines, read back: a folder, a file with its size and type, a name with spaces; the "and N more" line is no file', () => {
    assert.deepEqual(entriesOfText(LIST_TEXT).map((e) => [e.name, e.dir, e.size, e.type]), [['sub', true, null, null], ['a b.pdf', false, 1200, 'application/pdf'], ['plain.txt', false, null, null]]);
});

test('listing: one level, folders first, sorted; the path, its trail, size and type; the person\'s own read, never an agent\'s', async (t) => {
    const { tethers, asked } = world(t, dataAnswer);
    const got = await listFolder(tethers, { target: FOLDER.id, path: 'clients/2026' }, { who: OWNER });
    assert.deepEqual(got.entries.map((e) => [e.name, e.path, e.dir, e.size, e.type]), [['docs', 'clients/2026/docs', true, null, null], ['p.png', 'clients/2026/p.png', false, 5000, 'image/png']]);
    assert.deepEqual(got.crumbs, [{ name: 'clients', path: 'clients' }, { name: '2026', path: 'clients/2026' }]);
    assert.equal(got.title, FOLDER.title); assert.equal(got.partial, false);
    assert.deepEqual(asked.map((x) => [x.verb, x.a.path, x.person, x.agent]), [['files.list', '~/clients/2026', 'person:owner', 'person:owner']]);
    assert.equal(JSON.stringify(got).includes('never-shown-password'), false);
});

test('listing from a Tether that gives only its text: the same entries, `partial`', async (t) => {
    const { tethers } = world(t, () => ({ text: LIST_TEXT, size: LIST_TEXT.length }));
    const got = await listFolder(tethers, { target: FOLDER.id }, { who: OWNER });
    assert.equal(got.partial, true); assert.equal(got.more, true);
    assert.deepEqual(got.entries.map((e) => e.name), ['sub', 'a b.pdf', 'plain.txt']);
    assert.equal(got.path, ''); assert.deepEqual(got.crumbs, []);
});

test('refused in plain words: not a folder, a path that climbs, the folder failing, late, no Tether', async (t) => {
    const { tethers, asked } = world(t, () => { throw new Error('cannot reach Clients: nope'); });
    await assert.rejects(listFolder(tethers, { target: MAIL.id }, { who: OWNER }), (e) => e.status === 404 && e.message === 'No such folder.');
    await assert.rejects(listFolder(tethers, { target: 'nothing' }, { who: OWNER }), (e) => e.status === 404);
    await assert.rejects(listFolder(tethers, { target: FOLDER.id, path: '../x' }, { who: OWNER }), (e) => e.status === 400);
    assert.equal(asked.length, 0, 'nothing asked of Tether for a refused path');
    await assert.rejects(listFolder(tethers, { target: FOLDER.id }, { who: OWNER }), (e) => e.status === 502 && e.message.startsWith('Clients could not be read:'));
    const slow = world(t, () => new Promise(() => {}));
    await assert.rejects(listFolder(slow.tethers, { target: FOLDER.id }, { who: OWNER, wait: 20 }), (e) => e.status === 504);
    await assert.rejects(listFolder(null, { target: FOLDER.id }, { who: OWNER }), (e) => e.status === 503);
});

test('a name given to a folder: one line, 120 characters at most, none = the one made from the account', () => {
    assert.equal(folderTitle('  Clients\n 2026 '), 'Clients 2026'); assert.equal(folderTitle(undefined), '');
    assert.throws(() => folderTitle('x'.repeat(121)), (e) => e.status === 400);
});

test('connecting a Nextcloud folder: the name chosen is its title; a start folder gives its own target; the password stays host-only', async () => {
    const secrets = new Map(); const targets = [];
    const accounts = new Accounts({ secrets: { set: (s) => secrets.set(s.name, s), remove: () => {} }, targets: { put: (s) => { targets.push(s); return s; }, all: () => targets }, fetch: async () => new Response('', { status: 207 }), probe: async () => {} });
    const made = await accounts.nextcloud({ server: 'https://cloud.example.com', user: 'alice', password: 'app-password-xyz', kinds: ['files'], folder: 'Shared/Clients', name: 'My clients' });
    assert.equal(targets.length, 1);
    assert.equal(targets[0].title, 'My clients'); assert.equal(targets[0].config.root, '/Shared/Clients'); assert.equal(targets[0].kind, 'files');
    assert.equal(JSON.stringify(made).includes('app-password-xyz'), false); assert.equal(JSON.stringify(targets).includes('app-password-xyz'), false);
    assert.equal([...secrets.values()][0].hostOnly, true);
    await accounts.nextcloud({ server: 'https://cloud.example.com', user: 'alice', password: 'app-password-xyz', kinds: ['files'], folder: 'Other' });
    assert.equal(targets.length, 2); assert.notEqual(targets[1].id, targets[0].id); assert.match(targets[1].title, /Other/);
});

test('downloading: the file as a stream, with its name, type and length (a Tether that hands one)', { skip: !NEW_TETHER }, async (t) => {
    const { tethers, asked } = world(t, dataAnswer);
    const f = await openFile(tethers, { target: FOLDER.id, path: 'docs/p.png' }, { who: OWNER });
    assert.deepEqual([f.name, f.type, f.length], ['p.png', 'image/png', 5000]);
    const chunks = []; for await (const c of f.stream) chunks.push(c);
    assert.deepEqual(Buffer.concat(chunks), PNG);
    assert.deepEqual(asked.map((x) => [x.verb, x.a.path, x.person]), [['files.download', '~/docs/p.png', 'person:owner']]);
    await assert.rejects(openFile(tethers, { target: FOLDER.id, path: '' }, { who: OWNER }), (e) => e.status === 400);
    await assert.rejects(openFile(tethers, { target: FOLDER.id, path: '%2e%2e/x' }, { who: OWNER }), (e) => e.status === 400);
});

test('downloading with a Tether too old to hand a file: said so, never a crash', { skip: NEW_TETHER }, async (t) => {
    const { tethers } = world(t, dataAnswer);
    await assert.rejects(openFile(tethers, { target: FOLDER.id, path: 'p.png' }, { who: OWNER }), (e) => e.status === 501 && e.kind === 'old-tether');
});

/* THE ROUTES */
const PARAMS = /^async function handleApi\(([^)]*)\)/.exec(handleApi.toString())[1].split(',').map((p) => p.trim().split('=')[0].trim());
async function call(method, path, body, given, { sameSite = true, fetchSite } = {}) {
    const request = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json', 'x-forwarded-email': 'someone@example.com', ...(fetchSite ? { 'sec-fetch-site': fetchSite } : {}) } });
    const out = { status: 0, headers: {}, chunks: [] };
    const response = new Writable({ write(c, e, done) { out.chunks.push(Buffer.from(c)); done(); } });
    response.writeHead = (s, h) => { out.status = s; out.headers = h ?? {}; return response; };
    const ended = new Promise((done) => response.on('finish', done));
    await handleApi(...PARAMS.map((n) => (n === 'request' ? request : n === 'response' ? response : n === 'originOk' ? () => sameSite : n === 'headers' ? {} : n === 'conversations' ? { list: () => [] } : given[n])));
    await ended;
    const raw = Buffer.concat(out.chunks);
    return { status: out.status, headers: out.headers, raw, json: out.headers['content-type'] === 'application/octet-stream' ? null : JSON.parse(raw.toString('utf8')) };
}

test('POST /api/tether/files-list: this site\'s pages only; the entries, read as the signed-in person\'s', async (t) => {
    const { tethers, asked } = world(t, dataAnswer);
    const ok = await call('POST', '/api/tether/files-list', { target: FOLDER.id, path: 'docs' }, { tethers });
    assert.equal(ok.status, 200); assert.equal(ok.json.entries.length, 2); assert.equal(asked.at(-1).person, 'person:someone@example.com');
    const n = asked.length;
    assert.equal((await call('POST', '/api/tether/files-list', { target: FOLDER.id }, { tethers }, { sameSite: false })).status, 403);
    assert.equal(asked.length, n, 'nothing read for another site');
    assert.equal((await call('POST', '/api/tether/files-list', { target: FOLDER.id, path: '../x' }, { tethers })).status, 400);
    assert.equal((await call('POST', '/api/tether/files-list', { target: 'gone' }, { tethers })).status, 404);
});

test('GET /api/tether/files-download: the file streamed as an attachment, never shown as a page; another site\'s request refused', { skip: !NEW_TETHER }, async (t) => {
    const { tethers } = world(t, dataAnswer);
    const ok = await call('GET', `/api/tether/files-download?target=${FOLDER.id}&path=docs/p.png`, undefined, { tethers }, { fetchSite: 'same-origin' });
    assert.equal(ok.status, 200); assert.deepEqual(ok.raw, PNG);
    assert.equal(ok.headers['content-type'], 'application/octet-stream'); assert.equal(ok.headers['x-content-type-options'], 'nosniff');
    assert.equal(ok.headers['content-length'], 5000); assert.match(ok.headers['content-disposition'], /^attachment; filename\*=UTF-8''p\.png$/);
    assert.equal((await call('GET', `/api/tether/files-download?target=${FOLDER.id}&path=p.png`, undefined, { tethers }, { fetchSite: 'cross-site' })).status, 403);
    assert.equal((await call('GET', `/api/tether/files-download?target=${FOLDER.id}&path=..%2Fx`, undefined, { tethers })).status, 400);
});

test('POST /api/tether/rename-target: a folder is renamed, anything else is not; its rights stay', async (t) => {
    const { tethers } = world(t, dataAnswer);
    tethers.store().grant(FOLDER.id, 'conversation:den', 'watch');
    const ok = await call('POST', '/api/tether/rename-target', { target: FOLDER.id, title: ' My   clients ' }, { tethers });
    assert.equal(ok.status, 200); assert.equal(ok.json.title, 'My clients');
    const t2 = tethers.store().target(FOLDER.id);
    assert.equal(t2.title, 'My clients'); assert.equal(t2.config.root, '/Shared'); assert.equal(t2.grants['conversation:den'].level, 'watch'); assert.deepEqual(t2.secrets, { password: 'dav-pass' });
    assert.equal((await call('POST', '/api/tether/rename-target', { target: FOLDER.id, title: '' }, { tethers })).status, 400);
    assert.equal((await call('POST', '/api/tether/rename-target', { target: MAIL.id, title: 'x' }, { tethers })).status, 404);
});
