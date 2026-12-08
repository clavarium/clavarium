/* MACRO-BLOCKS (04-12, batch 3 of the approved mockups): in Page mode, a card among cards chosen shows a small bar;
   ⧉ copies it right after itself, ↓ moves it after the next, ✕ (asked twice) removes it. The file keeps everything
   else byte for byte; the page shown again at the box. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

let installed = true;
try { await import('annotepage-server'); } catch { installed = false; }

const PAGE = '<!doctype html>\n<html><head><style>.cards{display:flex;gap:8px}.card{border:1px solid #ccc;padding:8px}</style></head>\n<body>\n<h1>Offre</h1>\n<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>\n<div class="cards">\n  <div class="card"><h3>Un</h3><p>premier</p></div>\n  <div class="card"><h3>Deux</h3><p>second</p></div>\n</div>\n<script>document.body.dataset.run = String(Math.random());</script>\n</body>\n</html>\n';

/* a page saved by a person carries its version number (#453): compared without it */
const plain = (t) => t.replace(/<meta name="version" content="\d+">/, '');

test('macro-blocks: a card copied, moved, removed from its page', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'offre.html'); writeFileSync(file, PAGE);
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'offre.html' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const frame = me.page.frameLocator('iframe[sandbox="allow-scripts"]');
    await me.until('its page', async () => (await frame.locator('[contenteditable="true"]').count()) === 9);
    const op = async (o) => frame.locator(`#folio-bar button[data-op="${o}"]`).click();
    /* the page is never loaded again: the same run of its script throughout (its slide, its scroll kept) */
    const run = await frame.locator('body').getAttribute('data-run');
    /* the first card chosen: its bar; copied */
    await frame.locator('.card p', { hasText: 'premier' }).click();
    await me.until('its bar', async () => frame.locator('#folio-bar').isVisible());
    await op('copy');
    await me.until('copied', async () => (readFileSync(file, 'utf8').match(/premier/g) ?? []).length === 2);
    assert.equal(plain(readFileSync(file, 'utf8')), PAGE.replace('  <div class="card"><h3>Un</h3><p>premier</p></div>\n', '  <div class="card"><h3>Un</h3><p>premier</p></div>\n  <div class="card"><h3>Un</h3><p>premier</p></div>\n'));
    /* shown again at the copy, its bar there: moved after « Deux » */
    await me.until('the bar on the copy', async () => frame.locator('#folio-bar').isVisible());
    await op('down');
    await me.until('moved', async () => /second[\s\S]*premier/.test(readFileSync(file, 'utf8')));
    /* removed: asked once more first */
    await me.until('the bar on it', async () => frame.locator('#folio-bar').isVisible());
    await op('remove');
    assert.equal((readFileSync(file, 'utf8').match(/premier/g) ?? []).length, 2, 'not on the first touch');
    await op('remove');
    await me.until('removed', async () => plain(readFileSync(file, 'utf8')) === PAGE);
    assert.match(readFileSync(file, 'utf8'), /<meta name="version" content="3">/, 'copied, moved, removed: three saves of a person, version 3 (#453)');
    assert.equal(await frame.locator('body').getAttribute('data-run'), run, 'not loaded again');
    assert.equal(await frame.locator('.card').count(), 2);
    /* still edited where it is, its marks matching the file: « second » written and saved */
    await frame.locator('.card p', { hasText: 'second' }).click(); await me.page.keyboard.press('End'); await me.page.keyboard.type('!');
    await me.page.locator('#edit-save').click();
    await me.until('saved', async () => readFileSync(file, 'utf8').includes('<p>second!</p>'));
    /* a table's cell written in the page */
    await me.until('its table there', async () => (await frame.locator('td[contenteditable="true"]').count()) === 2);
    await frame.locator('td', { hasText: '2' }).click(); await me.page.keyboard.press('End'); await me.page.keyboard.type('b');
    await me.page.keyboard.press('Enter');
    await me.page.locator('#edit-save').click();
    await me.until('the cell saved', async () => /<td>2b<\/td>/.test(readFileSync(file, 'utf8')));
    assert.match(readFileSync(file, 'utf8'), /<th>A<\/th>/);
    /* ✨ in Page mode (08-12, one way): words chosen show « Ask the AI », which opens Annotepage's panel beside the page */
    await frame.locator('.card p', { hasText: 'premier' }).evaluate((e) => { const r = document.createRange(); r.setStart(e.firstChild, 0); r.setEnd(e.firstChild, 7); const x = getSelection(); x.removeAllRanges(); x.addRange(r); });
    await me.until('its bubble', async () => (await frame.locator('#folio-ask').getAttribute('data-quote')) === 'premier' && frame.locator('#folio-ask').isVisible());
    await frame.locator('#folio-ask button[data-act="ask"]').click();
    if (installed) await me.until('Annotepage opened', async () => (await me.page.locator('#edit-annot').getAttribute('aria-pressed')) === 'true');
    assert.equal(await me.page.locator('.fv-asks').isVisible(), false, 'no second list of requests');
    if (installed) { await me.page.evaluate(() => document.querySelector('.fv-annot')?.annotepage?.close()); await me.until('closed', async () => me.page.locator('#edit-annot').isVisible(), 10_000); }
    /* 📌 in Page mode: a tap in a block shows 📌; the note written in the file as a hidden comment, listed, marked */
    await frame.locator('h1').click();
    await me.until('its bubble', async () => frame.locator('#folio-ask button[data-act="note"]').isVisible());
    await frame.locator('#folio-ask button[data-act="note"]').click();
    await me.page.locator('.edit-ask .fb-note-new input').fill('à revoir');
    await me.page.locator('.edit-ask .fb-note-new button[type="submit"]').click();
    await me.until('noted in the file', async () => readFileSync(file, 'utf8').includes('<!-- note Toi : à revoir -->\n<h1>'));
    await me.until('counted', async () => (await me.page.locator('.fv-notes').innerText()) === '📌 1');
    assert.equal(await frame.locator('h1.folio-noted').count(), 1);
    assert.deepEqual(me.errors, []);
});
