import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { changeRoute, blockFormat } from '../server/files.mjs';
import { Refusal } from '../server/conversations.mjs';

/* The block editor's two routes (#456): GET/POST .../files/blocks, through the same changeRoute as the text editor. */
function folder(t) {
    const root = mkdtempSync(join(tmpdir(), 'clv-blocks-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, 'report.md'), '# Report\n\nFirst paragraph.\n\n- one\n- two\n\nLast paragraph.\n');
    writeFileSync(join(root, 'chapter.tex'), '\\documentclass{article}\n\\begin{document}\n\\section{Method}\n\nWe measure.\n\n\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n\nThe end.\n\\end{document}\n');
    writeFileSync(join(root, 'page.json'), `${JSON.stringify({ time: 1, blocks: [{ id: 'a1', type: 'header', data: { text: 'Welcome', level: 2 } }, { id: 'b2', type: 'paragraph', data: { text: 'Hello.' } }], version: '2.28' }, null, 2)}\n`);
    writeFileSync(join(root, 'other.json'), '{"name":"x"}\n');
    writeFileSync(join(root, 'notes.txt'), 'plain');
    return root;
}
const get = (root, p) => changeRoute('GET', '/files/blocks', new URLSearchParams({ p }), {}, () => root);
const post = (root, p, body, folderOf = () => root) => changeRoute('POST', '/files/blocks', new URLSearchParams({ p }),
    Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { 'content-type': 'application/json' } }), folderOf);

test('blocks are read with Folio\'s version and the format, by the file\'s extension', async (t) => {
    const root = folder(t);
    const [status, md] = await get(root, 'report.md');
    assert.equal(status, 200);
    assert.equal(md.format, 'md');
    assert.deepEqual(md.blocks.map((b) => b.type), ['header', 'paragraph', 'list', 'paragraph'], 'a level-1 heading is a heading (Folio 0.1.0-next.4)');
    assert.match(md.version, /^[0-9a-f]{12}$/);
    const [, tex] = await get(root, 'chapter.tex');
    assert.equal(tex.format, 'tex');
    assert.ok(tex.blocks.some((b) => b.type === 'raw'), 'a tikzpicture is kept raw');
    assert.equal((await get(root, 'page.json'))[1].format, 'json');
    await assert.rejects(get(root, 'other.json'), (e) => e.status === 415, 'a JSON that is no page keeps the text editor');
    await assert.rejects(get(root, 'notes.txt'), (e) => e.status === 415);
    assert.deepEqual(['a.MD', 'b.htm', 'c.html', 'd.tex', 'e.json', 'f.txt'].map(blockFormat), ['md', 'html', 'html', 'tex', 'json', null]);
});

test('a save keeps unchanged blocks byte for byte and writes only the changed one', async (t) => {
    const root = folder(t);
    const before = readFileSync(join(root, 'chapter.tex'), 'utf8');
    const [, read] = await get(root, 'chapter.tex');
    const i = read.blocks.findIndex((b) => b.type === 'paragraph');
    const list = read.blocks.map((b, k) => (k === i ? { type: 'paragraph', data: { text: 'We measure twice.' }, from: k } : { keep: k }));
    const [status, saved] = await post(root, 'chapter.tex', { version: read.version, list });
    assert.equal(status, 200);
    const after = readFileSync(join(root, 'chapter.tex'), 'utf8');
    assert.equal(after, before.replace('We measure.', 'We measure twice.'));
    assert.equal(saved.version, (await get(root, 'chapter.tex'))[1].version, 'the new version is given back');
    /* every block kept: the file is the same */
    const [, again] = await get(root, 'page.json');
    const pageBefore = readFileSync(join(root, 'page.json'), 'utf8');
    await post(root, 'page.json', { version: again.version, list: again.blocks.map((_, k) => ({ keep: k })) });
    assert.equal(readFileSync(join(root, 'page.json'), 'utf8'), pageBefore);
    /* a block added and two moved, in a page: ids kept */
    await post(root, 'page.json', { version: again.version, list: [{ keep: 1 }, { keep: 0 }, { type: 'delimiter', data: {} }] });
    const page = JSON.parse(readFileSync(join(root, 'page.json'), 'utf8'));
    assert.deepEqual(page.blocks.map((b) => b.id ?? b.type), ['b2', 'a1', 'delimiter']);
    assert.equal(page.version, '2.28');
});

test('a file written since it was read is refused (409, changed), and nothing is written', async (t) => {
    const root = folder(t);
    const [, read] = await get(root, 'report.md');
    writeFileSync(join(root, 'report.md'), '# Report\n\nThe agent wrote this.\n');
    await assert.rejects(post(root, 'report.md', { version: read.version, list: [{ keep: 0 }] }), (e) => e.status === 409 && e.kind === 'changed' && /changed since it was opened/.test(e.message));
    assert.equal(readFileSync(join(root, 'report.md'), 'utf8'), '# Report\n\nThe agent wrote this.\n');
});

test('a raw block cannot be changed or made from the page; a bad list is refused', async (t) => {
    const root = folder(t);
    const before = readFileSync(join(root, 'report.md'), 'utf8');
    const [, read] = await get(root, 'report.md');
    await assert.rejects(post(root, 'report.md', { version: read.version, list: [{ type: 'raw', data: { md: '<script>x</script>' }, from: 0 }, { keep: 1 }] }), (e) => e.status === 400 && /raw block/.test(e.message));
    await assert.rejects(post(root, 'report.md', { version: read.version, list: [{ keep: 0 }, { keep: 0 }] }), (e) => e.status === 400);
    await assert.rejects(post(root, 'report.md', { version: read.version, list: 'all' }), (e) => e.status === 400);
    assert.equal(readFileSync(join(root, 'report.md'), 'utf8'), before);
});

test('a save needs the right to write, as the text editor\'s does; no path leaves the folder', async (t) => {
    const root = folder(t);
    const [, read] = await get(root, 'report.md');
    const readOnly = (need) => { if (need === 'write') throw new Refusal(403, 'Read only.'); return root; };
    await assert.rejects(post(root, 'report.md', { version: read.version, list: [{ keep: 0 }] }, readOnly), (e) => e.status === 403);
    await assert.rejects(get(root, '../report.md'), /leaves the folder|No such file/);
});
