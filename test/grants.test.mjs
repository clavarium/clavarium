import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grants, readRights, RIGHTS, conversationSubject } from '../server/grants.mjs';
import { Store } from '../server/store.mjs';

function bench(t) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-grants-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return { dir, grants: new Grants(new Store(join(dir, 'grants.json'))) };
}
/* A member (15-12: a paired device is no subject any more). */
const MEMBER = 'person:kid@example.com';
const KEY = 'apikey:0f8fad5b-d9cb-469f-a165-70867728950e';
const TALK = conversationSubject('family');

test('each type of asset takes only the rights that mean something for it', () => {
    assert.deepEqual(RIGHTS, { conversation: 'rwxm', folder: 'rw', mailbox: 'r', git: 'rw', secret: 'x', server: 'rw', room: 'rwm', box: 'rwx', access: 'x', machine: 'x', list: 'rw', page: 'rw' });
    /* The state of the server, read by an API key (apikeys.mjs); rooms made by one, never read. */
    assert.equal(readRights('server:status', 'r'), 'r');
    assert.throws(() => readRights('server:status', 'w'), /rights: r\./);
    assert.equal(readRights('server:rooms', 'w'), 'w');
    assert.throws(() => readRights('server:rooms', 'r'), /rights: w\./);
    /* Act, manage (07-11): Talk and more -- "m" brings "rw". */
    assert.equal(readRights('conversation:family', 'm'), 'rwm');
    assert.equal(readRights('room:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'm'), 'rwm');
    assert.throws(() => readRights('box:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'm'), /rights/);
    assert.throws(() => readRights('folder:reports', 'm'), /rights/);
    assert.equal(readRights('folder:reports', 'r'), 'r');
    assert.equal(readRights('folder:reports', 'wr'), 'rw', 'one way to write them');
    assert.equal(readRights('folder:reports', 'w'), 'rw', 'writing brings reading');
    assert.equal(readRights('git:site', 'rw'), 'rw');
    /* A conversation in two parts: its terminal (x), its chat (r, w). */
    assert.equal(readRights('conversation:family', 'x'), 'x');
    assert.equal(readRights('conversation:family', 'w'), 'rw', 'its chat, to write in');
    assert.equal(readRights('conversation:family', 'xwr'), 'rwx', 'both');
    assert.equal(readRights('conversation:family', 'r'), 'r');
    assert.equal(readRights('secret:MODEL_KEY', 'x'), 'x');
    for (const [asset, rights] of [['conversation:family', 't'], ['conversation:family', ''], ['folder:reports', 'x'], ['mailbox:inbox', 'w'], ['secret:MODEL_KEY', 'r'], ['folder:reports', ''], ['folder:reports', 'rwz'], ['server:status', 'w'], ['server:other', 'r'], ['shadow:x', 'r'], ['folder:../etc', 'r'], ['folder', 'r']]) {
        assert.throws(() => readRights(asset, rights), /takes these rights|Not an asset/, `${asset} ${rights}`);
    }
});

test('a right is one line: given, read back, changed, taken away -- and kept across a restart', (t) => {
    const b = bench(t);
    b.grants.give(TALK, 'folder:reports', 'r');
    b.grants.give(MEMBER, 'conversation:family', 'x');
    b.grants.give(MEMBER, 'folder:photos', 'rw');
    assert.equal(b.grants.can(TALK, 'folder:reports', 'r'), true);
    assert.equal(b.grants.can(TALK, 'folder:reports', 'w'), false);
    assert.equal(b.grants.can(MEMBER, 'folder:reports', 'r'), false, 'no line, no right');
    b.grants.give(TALK, 'folder:reports', 'rw');
    assert.equal(b.grants.rightsOf(TALK, 'folder:reports'), 'rw', 'the line is replaced, not doubled');
    assert.deepEqual(b.grants.of(MEMBER).map((g) => `${g.asset} ${g.rights}`).sort(), ['conversation:family x', 'folder:photos rw']);
    assert.deepEqual(b.grants.of(MEMBER, 'folder').map((g) => g.name), ['photos']);
    assert.deepEqual(b.grants.on('folder:reports'), [{ subject: TALK, rights: 'rw' }]);
    const again = new Grants(new Store(join(b.dir, 'grants.json')));
    assert.equal(again.can(MEMBER, 'conversation:family', 'x'), true);
    again.take(MEMBER, 'folder:photos');
    assert.equal(again.rightsOf(MEMBER, 'folder:photos'), '');
});

test('a secret is never given to an API key; a conversation is not given to a conversation; nobody else can be named', (t) => {
    const b = bench(t);
    assert.throws(() => b.grants.give(KEY, 'secret:MODEL_KEY', 'x'), /never to an API key/);
    b.grants.give(TALK, 'secret:MODEL_KEY', 'x');
    assert.throws(() => b.grants.give(TALK, 'conversation:work', 'x'), /not to another conversation/);
    /* A voice box to its conversation: its right to cast alone (19-12), never to read it or make it speak. */
    const BOX = 'box:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    assert.equal(b.grants.give(TALK, BOX, 'x'), 'x');
    for (const r of ['r', 'w', 'rwx']) assert.throws(() => b.grants.give(TALK, BOX, r), /only to cast/, r);
    assert.throws(() => b.grants.give(KEY, BOX, 'x'), /never uses its terminal/, 'never to an API key');
    for (const subject of ['owner', 'pairing:guess', 'conversation:Bad Name', 'user:root', '']) {
        assert.throws(() => b.grants.give(subject, 'folder:reports', 'r'), /Not somebody/, subject);
    }
});

test('what goes away takes its lines with it', (t) => {
    const b = bench(t);
    b.grants.give(TALK, 'folder:reports', 'rw'); b.grants.give(TALK, 'folder:notes', 'r');
    b.grants.give(MEMBER, 'conversation:family', 'x'); b.grants.give(MEMBER, 'folder:reports', 'r');
    b.grants.forgetAsset('folder:reports');
    assert.deepEqual(b.grants.on('folder:reports'), []);
    assert.deepEqual(b.grants.of(TALK).map((g) => g.asset), ['folder:notes']);
    b.grants.forgetSubject(MEMBER);
    assert.deepEqual(b.grants.of(MEMBER), []);
});
