/* TAGS (26-12, lot 2 of the sorting that is optional): what this server makes of the labels Parley's host hands over on a
   message -- `tags` (one to five, the first also in `topic`), or only the old `topic` -- and of tags.json. Lines are the
   real shapes of a bridge's journal, old and new. The names are plain words in any language: accents are fine. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tagName, tagsOf, tagsAsked, withTags, sortingOf, SORTING_FILE, byTags, tagList, TAGS_MAX } from '../server/tags.mjs';

const at = (n) => `2026-12-26T09:${String(n).padStart(2, '0')}:00.000Z`;
/* The messages as the host's read() gives them: an old line (topic only), a new one (tags and topic), one filed by the AI, a free one, a machine's own line. */
const thread = [
    { id: 'a1', at: at(1), from: 'agent', kind: 'say', text: 'old line', topic: 'boitier' },
    { id: 'p1', at: at(2), from: 'person', text: 'a question', via: 'voice', writer: { id: 'x@example.org', name: 'x@example.org' }, topic: 'boitier' },
    { id: 'a2', at: at(3), from: 'agent', kind: 'ask', text: 'which?', topic: 'accueil', tags: ['accueil', 'boîtier'] },
    { id: 'p2', at: at(4), from: 'person', text: 'the answer', answers: 'a2' },
    { id: 'p3', at: at(5), from: 'person', text: 'filed by the AI', topic: 'securite', tags: ['securite', 'accueil'], topicBy: 'ai' },
    { id: 'a3', at: at(6), from: 'agent', kind: 'say', text: 'free' },
    { id: 's1', at: at(7), from: 'system', kind: 'system', event: 'sent', text: 'Sent', topic: 'Sent' },
    { id: 'p4', at: at(8), from: 'person', text: 'a reply', re: 'a1' },
];

test('tagName: a short plain name in any language, accents kept as written (composed), bad ones refused', () => {
    assert.equal(tagName('boîtier'), 'boîtier');
    assert.equal(tagName('boîtier'), 'boîtier', 'the decomposed form is the same word');
    assert.equal(tagName('barre-haut'), 'barre-haut');
    assert.equal(tagName('Å.2'), 'Å.2');
    for (const bad of ['', ' ', 'two words', '-lead', 'a/b', 'x'.repeat(41), '<b>', 7, null, undefined]) assert.throws(() => tagName(bad), (e) => e.status === 400, `refused: ${JSON.stringify(bad)}`);
    assert.equal(tagName('x'.repeat(40)).length, 40);
});

test('tagsOf: tags first, else the old topic as one tag; never a machine line\'s group; five at most, no doubles', () => {
    assert.deepEqual(tagsOf(thread[0]), ['boitier'], 'an old line: its topic is its one tag');
    assert.deepEqual(tagsOf(thread[2]), ['accueil', 'boîtier']);
    assert.deepEqual(tagsOf(thread[4]), ['securite', 'accueil']);
    assert.deepEqual(tagsOf(thread[5]), []);
    assert.deepEqual(tagsOf(thread[6]), [], 'a machine line\'s topic is a group of lines, not a tag');
    assert.deepEqual(tagsOf({ from: 'agent', tags: ['a', 'a', 'b', 'c', 'd', 'e', 'f'] }), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(TAGS_MAX, 5);
    assert.deepEqual(tagsOf({ from: 'agent', tags: ['ok', 'bad name', 3, null, '-x'], topic: 'zz' }), ['ok'], 'bad entries dropped; tags win over topic');
    assert.deepEqual(tagsOf({ from: 'agent', tags: [], topic: 'old' }), ['old'], 'empty tags: the old topic still reads');
    assert.deepEqual(tagsOf({ from: 'agent', topic: { k: 'line-topic-restarted', t: 'Restarted' } }), []);
    assert.deepEqual(tagsOf(null), []);
});

test('withTags: every labelled message carries `tags`, an unlabelled one is left exactly as it was', () => {
    const out = withTags(thread);
    assert.deepEqual(out.map((m) => m.tags), [['boitier'], ['boitier'], ['accueil', 'boîtier'], undefined, ['securite', 'accueil'], undefined, undefined, undefined]);
    assert.equal(out[3], thread[3], 'the same object: nothing added to a free message');
    assert.equal('tags' in out[5], false);
    assert.equal(out[0].topic, 'boitier', 'topic stays, for a reader that only knows it');
    assert.deepEqual(thread[0], { id: 'a1', at: at(1), from: 'agent', kind: 'say', text: 'old line', topic: 'boitier' }, 'the input is not changed');
});

test('byTags: one tag, several (any, or all), what they wrote on it or answering its cards; accents and case as written', () => {
    const ids = (m) => m.map((x) => x.id);
    assert.deepEqual(ids(byTags(thread, ['boitier'])), ['a1', 'p1', 'p4'], 'theirs and ours on it, and a reply to its message');
    assert.deepEqual(ids(byTags(thread, ['boîtier'])), ['a2', 'p2'], 'the accented one; the answer to its card comes with it');
    assert.deepEqual(ids(byTags(thread, ['boîtier'])), ['a2', 'p2'], 'the decomposed spelling finds the same');
    assert.deepEqual(ids(byTags(thread, ['accueil'])), ['a2', 'p2', 'p3']);
    assert.deepEqual(ids(byTags(thread, ['boitier', 'securite'])), ['a1', 'p1', 'p3', 'p4'], 'several: any of them, in the order of the thread');
    assert.deepEqual(ids(byTags(thread, ['accueil', 'boîtier'], 'all')), ['a2', 'p2'], 'all of them');
    assert.deepEqual(ids(byTags(thread, ['accueil', 'securite'], 'all')), ['p3']);
    assert.deepEqual(byTags(thread, ['nothing']), []);
    assert.equal(byTags(thread, []), thread, 'no tag asked: the thread as it is');
    assert.deepEqual(ids(byTags(thread, ['Boitier'])), [], 'the name is the name: another case is another tag');
});

test('tagList: the tags in use with how many messages carry each and when last, the most recent first, then by name', () => {
    assert.deepEqual(tagList(thread), [
        { name: 'accueil', count: 2, lastAt: at(5) },
        { name: 'securite', count: 1, lastAt: at(5) },
        { name: 'boîtier', count: 1, lastAt: at(3) },
        { name: 'boitier', count: 2, lastAt: at(2) },
    ]);
    assert.deepEqual(tagList([]), []);
});

test('sortingOf: tags.json says whether the sorting is on; none, broken or anything else is off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-tags-'));
    try {
        assert.deepEqual(sortingOf(dir), { on: false }, 'no file: off, as for every chat that never had it');
        writeFileSync(join(dir, SORTING_FILE), '{"on":true,"at":"2026-12-26T09:00:00.000Z"}');
        assert.deepEqual(sortingOf(dir), { on: true, at: '2026-12-26T09:00:00.000Z' });
        writeFileSync(join(dir, SORTING_FILE), '{"on":false,"at":"2026-12-26T10:00:00.000Z"}');
        assert.deepEqual(sortingOf(dir), { on: false, at: '2026-12-26T10:00:00.000Z' });
        for (const bad of ['', '{', '[]', 'null', '{"on":"yes"}', '{"on":1}']) { writeFileSync(join(dir, SORTING_FILE), bad); assert.deepEqual(sortingOf(dir), { on: false }, `off: ${bad}`); }
        writeFileSync(join(dir, SORTING_FILE), '{"on":true,"at":"not a date"}');
        assert.deepEqual(sortingOf(dir), { on: true }, 'a date that is none is not passed on');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tagsAsked: a request names tags again and again or by commas; a query object too; match=all; bad names refused', () => {
    assert.deepEqual(tagsAsked(new URLSearchParams('tag=boîtier&tag=accueil,securite&match=all')), { names: ['boîtier', 'accueil', 'securite'], all: true });
    assert.deepEqual(tagsAsked(new URLSearchParams('tag=a&tag=a')), { names: ['a'], all: false }, 'no doubles');
    assert.deepEqual(tagsAsked(new URLSearchParams('last=5')), { names: [], all: false });
    assert.deepEqual(tagsAsked(new URLSearchParams('tag=&tag=,')), { names: [], all: false }, 'empty asks nothing');
    assert.deepEqual(tagsAsked({ tag: 'x' }), { names: ['x'], all: false });
    assert.deepEqual(tagsAsked({ tag: ['x', 'y'], match: 'all' }), { names: ['x', 'y'], all: true });
    assert.deepEqual(tagsAsked(null), { names: [], all: false });
    assert.throws(() => tagsAsked(new URLSearchParams('tag=a,b,c,d,e,f')), (e) => e.status === 400);
    assert.throws(() => tagsAsked(new URLSearchParams('tag=bad%20name')), (e) => e.status === 400);
});
