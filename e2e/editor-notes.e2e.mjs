/* NOTES (04-12, batch 4 of the approved mockups): a Markdown file's notes (« <!-- note … --> ») shown under their
   block; one answered, one added with 📌, one removed; written back in the file, the rest byte for byte. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

test('notes: shown under their block, answered, added, removed', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'note.md');
    writeFileSync(file, '## Titre\n\n<!-- note Toi : source, les statuts -->\nUn.\n\n<!-- note IA : à vérifier -->\nDeux.\n');
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'note.md' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const page = me.page; const blk = page.locator('.fb-doc .fb-blk');
    await me.until('its blocks', async () => (await blk.count()) === 3);
    const notes = page.locator('.fb-note');
    assert.equal(await notes.count(), 2);
    assert.match(await notes.nth(0).innerText(), /Toi : source, les statuts/);
    /* answered */
    await notes.nth(0).getByRole('button', { name: 'Reply' }).click();
    await page.keyboard.type('vu'); await page.keyboard.press('Enter');
    await me.until('the reply', async () => /↳ Toi : vu/.test(await page.locator('.fb-note').nth(0).innerText()));
    /* the second removed */
    await page.locator('.fb-note').nth(1).getByRole('button', { name: 'Delete' }).click();
    await me.until('removed', async () => (await page.locator('.fb-note').count()) === 1);
    /* one added on the title */
    await blk.nth(0).click();
    await page.locator('.fb-blk.on .fb-tool', { hasText: '📌' }).click();
    await page.keyboard.type('plus court'); await page.keyboard.press('Enter');
    await me.until('added', async () => (await page.locator('.fb-note').count()) === 2);
    assert.match(await page.locator('#edit-info').innerText(), /3 blocks changed/);
    await page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved/.test(await page.locator('#edit-info').innerText()));
    assert.equal(readFileSync(file, 'utf8'), '<!-- note Toi : plus court -->\n## Titre\n\n<!-- note Toi : source, les statuts -->\n<!-- réponse Toi : vu -->\nUn.\n\nDeux.\n');
    assert.equal(await page.locator('.fb-note').count(), 2, 'shown again after saving');
    assert.deepEqual(me.errors, []);
});
