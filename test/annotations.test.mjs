import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../server/vault.mjs';

/* Requests to the AI on a page, by Annotepage (#453): one project per conversation, kept apart. Skipped where the
   packages are not installed (a bare checkout: see the managed-repo checks); run wherever npm installed them. */
let Annotations, keyFromText, derive, indexOfPath;
try {
    ({ Annotations } = await import('../server/annotations.mjs'));
    ({ keyFromText, derive, indexOfPath } = await import('annotepage-mcp/crypto'));
} catch { /* not installed here */ }
const skip = Annotations ? false : 'annotepage packages not installed';

function home(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-annot-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return { dir, annotations: new Annotations({ dir: join(dir, 'annotepage'), vault: new Vault(join(dir, 'vault.key')) }) };
}
const GET = { method: 'GET', headers: {} };
const idOf = async (key) => (await derive(keyFromText(key))).id;
const indexOf = async (key) => indexOfPath((await derive(keyFromText(key))).indexKey, '/deck.html');

test('each conversation has its own key, made once, sealed at rest', { skip }, async (t) => {
    const { dir, annotations } = home(t);
    const a = annotations.key('alpha');
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(annotations.key('alpha'), a);
    assert.notEqual(annotations.key('beta'), a);
    assert.ok(!readFileSync(join(dir, 'annotepage', 'keys.json'), 'utf8').includes(a), 'the key is never written in clear');
    assert.throws(() => annotations.key('../x'));
});

test('a conversation answers for its own project only, for every action: another one\'s key is of no use there', { skip }, async (t) => {
    const { annotations } = home(t);
    const alpha = await idOf(annotations.key('alpha'));
    const index = await indexOf(annotations.key('alpha'));
    annotations.key('beta');
    const own = await annotations.fetch('alpha', GET, { search: `?action=list&project=${alpha}&index=${index}` });
    assert.equal(own.status, 200);
    assert.notEqual((await own.json()).active, false);
    const other = await annotations.fetch('beta', GET, { search: `?action=list&project=${alpha}&index=${index}` });
    const said = await other.json();
    assert.equal(said.active, false);
    assert.match(said.message, /Project unknown/);
    for (const action of ['add', 'resolve', 'title']) {
        const r = await annotations.fetch('beta', { method: 'POST', headers: { 'content-type': 'application/json' } }, { search: `?action=${action}`, body: JSON.stringify({ project: alpha, index }) });
        assert.ok(r.status >= 400, `${action}: refused (${r.status})`);
    }
    const text = await annotations.fetch('beta', GET, { search: `?action=text&project=${alpha}` });
    assert.ok(text.status >= 400, `text: refused (${text.status})`);
    const diagnostic = await annotations.fetch('beta', GET, { search: '?action=diagnostic' });
    assert.ok(diagnostic.status >= 400, 'the diagnostic is off: it says nothing of the server');
});

test('anonymous statistics are on until the owner turns them off, and stay so', { skip }, async (t) => {
    const { dir, annotations } = home(t);
    assert.equal(annotations.statistics(), true);
    assert.deepEqual(annotations.setStatistics(false), { statistics: false });
    const again = new Annotations({ dir: join(dir, 'annotepage'), vault: new Vault(join(dir, 'vault.key')) });
    assert.equal(again.statistics(), false);
    assert.deepEqual(again.setStatistics(true), { statistics: true });
});

test('a conversation forgotten takes its key and its notes with it', { skip }, async (t) => {
    const { dir, annotations } = home(t);
    const key = annotations.key('alpha');
    await annotations.fetch('alpha', GET, { search: `?action=list&project=${await idOf(key)}&index=${await indexOf(key)}` });
    assert.ok(existsSync(join(dir, 'annotepage', 'alpha.sqlite')));
    annotations.forget('alpha');
    assert.ok(!existsSync(join(dir, 'annotepage', 'alpha.sqlite')));
    assert.notEqual(annotations.key('alpha'), key, 'a new conversation of the same name starts with nothing');
});

/* A request the page's Annotepage would write: sealed with the conversation's key, on a page of its work folder. */
let seal;
try { ({ seal } = await import('annotepage-mcp/crypto')); } catch { /* not installed here */ }
async function pin(annotations, conversation, text, page = '/work/deck.html') {
    const keys = await derive(keyFromText(annotations.key(conversation)));
    const index = await indexOfPath(keys.indexKey, page);
    const payload = await seal(keys.encryptionKey, keys.id, index, 'note', { author: 'Toi', text, selector: '#p2', page });
    const r = await annotations.fetch(conversation, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { search: '?action=add', body: new URLSearchParams({ project: keys.id, index, mode: 'encrypted', payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }).toString() });
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).note.id;
}

test("its AI's four commands (06-12): its own requests read whole, answered, marked done in a version, opened again", { skip }, async (t) => {
    const { annotations } = home(t);
    const id = await pin(annotations, 'alpha', 'Ajoute un exemple chiffré');
    const open = await annotations.tool('alpha', 'requests_open');
    assert.match(open, new RegExp(`Request ${id} on /work/deck\\.html, element #p2, by Toi`));
    assert.match(open, /Ajoute un exemple chiffré/, 'the words of the request, whole');
    assert.match(await annotations.tool('alpha', 'request_reply', { id, text: 'Fait : 3 chiffres ajoutés.' }), /Replied/);
    assert.match(await annotations.tool('alpha', 'request_read', { id }), /Reply \d+ by AI: Fait : 3 chiffres ajoutés\./);
    const before = annotations.seq('alpha');
    assert.match(await annotations.tool('alpha', 'request_done', { id, version: '5' }), /done in version 5/);
    assert.equal(annotations.seq('alpha'), before + 1, 'counted: its page reads them again');
    assert.equal(annotations.seq('beta'), 0, 'another conversation untouched');
    assert.equal(await annotations.tool('alpha', 'requests_open'), 'No open request.');
    assert.match(await annotations.tool('alpha', 'request_read', { id }), /done in version 5/);
    await annotations.tool('alpha', 'request_done', { id, done: false });
    assert.match(await annotations.tool('alpha', 'requests_open'), /Ajoute un exemple/);
    await assert.rejects(annotations.tool('alpha', 'request_read', { id: 999 }), /No request 999/);
});

test("a conversation's AI never reaches another's requests: the conversation is who asks, never the call", { skip }, async (t) => {
    const { annotations } = home(t);
    const id = await pin(annotations, 'alpha', 'Secret de alpha');
    annotations.key('beta');
    assert.equal(await annotations.tool('beta', 'requests_open'), 'No open request.');
    await assert.rejects(annotations.tool('beta', 'request_read', { id }), /No request/);
    await assert.rejects(annotations.tool('beta', 'request_done', { id, version: '9' }), /No request/);
    /* Through Tether: the connector reads the conversation from who asks; a person or anything else is refused. */
    const { annotateConnector } = await import('../server/annotations.mjs');
    const conn = annotateConnector(annotations);
    const said = await conn.run('mcp.call', {}, { tool: 'requests_open', arguments: {} }, { agent: 'conversation:beta' });
    assert.doesNotMatch(said.content[0].text, /Secret de alpha/);
    assert.match((await conn.run('mcp.call', {}, { tool: 'requests_open', arguments: { conversation: 'alpha' } }, { agent: 'conversation:beta' })).content[0].text, /No open request/, 'a conversation named in the call changes nothing');
    await assert.rejects(conn.run('mcp.call', {}, { tool: 'requests_open' }, { agent: 'person:owner' }), /only a conversation/);
    assert.deepEqual((await conn.discover()).map((x) => x.name), ['requests_open', 'request_read', 'request_reply', 'request_done']);
    const { classOf } = await import('clavarium-tether/rights');
    assert.deepEqual((await conn.discover()).map((x) => classOf(x.annotations).class), ['read', 'read', 'write', 'write'], 'never "destructive": its AI is not stopped at each reply');
});
