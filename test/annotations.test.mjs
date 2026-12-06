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
