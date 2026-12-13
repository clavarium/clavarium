/* GESTURES (03-12, batch 3 of the approved mockups): « ＋ » under the block chosen opens the blocks to add there; a
   block's type changed (a paragraph made a quote); a block moved by finger on its grip; a table written in its cells,
   a row added. Saved as the file's own Markdown. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

test('gestures: « ＋ » under a block, its type changed, moved by finger, a table written in its cells', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'note.md');
    writeFileSync(file, '## Titre\n\nUn.\n\nDeux.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'note.md' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const page = me.page; const blk = page.locator('.fb-doc .fb-blk');
    await me.until('its blocks', async () => (await blk.count()) === 4);
    /* « ＋ » under « Un. »: folded, then its chips; a heading added right after it */
    await blk.nth(1).click();
    const plus = page.locator('.fb-plus .fb-plus-btn');
    assert.equal(await plus.count(), 1);
    assert.equal(await page.locator('.fb-plus .chip:visible').count(), 0, 'folded until asked');
    await plus.click();
    await page.locator('.fb-plus .chip', { hasText: 'Heading' }).click();
    await me.until('a heading after it', async () => (await blk.count()) === 5);
    await page.keyboard.type('Nouveau');
    /* « Deux. » made a quote */
    await blk.nth(3).click();
    await page.locator('.fb-blk.on .fb-type').selectOption('quote');
    assert.equal(await page.locator('.fb-blk.on .fb-quote').count(), 1);
    /* the table: a row added, written in its new cells */
    await blk.nth(4).click();
    assert.equal(await page.locator('.fb-blk.on .fb-grid th').count(), 2);
    await page.locator('.fb-blk.on .fb-gridbar button', { hasText: '+ Row' }).click();
    const cells = page.locator('.fb-blk.on .fb-grid td');
    assert.equal(await cells.count(), 4);
    await cells.nth(2).click(); await page.keyboard.type('3');
    await cells.nth(3).click(); await page.keyboard.type('4');
    /* by finger: « Un. » taken by its grip and dropped on the title (pointer events of a touch) */
    await blk.nth(1).click();
    await page.evaluate(() => {
        const blocks = [...document.querySelectorAll('.fb-doc .fb-blk')]; const grip = blocks[1].querySelector('.fb-grip');
        const g = grip.getBoundingClientRect(); const to = blocks[0].getBoundingClientRect();
        const ev = (type, x, y) => grip.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
        ev('pointerdown', g.x + 2, g.y + 2); ev('pointermove', to.x + 40, to.y + to.height / 2); ev('pointerup', to.x + 40, to.y + to.height / 2);
    });
    await me.until('moved up', async () => (await blk.nth(0).innerText()).includes('Un.'));
    await page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved/.test(await page.locator('#edit-info').innerText()));
    assert.equal(readFileSync(file, 'utf8'), 'Un.\n\n## Titre\n\n## Nouveau\n\n> Deux.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n', 'a table changed: written as Folio writes one');
    assert.deepEqual(me.errors, []);
});
