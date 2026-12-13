/* THE AI'S CHANGES FOLLOWED (04-12, batch 6 of the approved mockups): its AI writes the file while it is edited here;
   a block it changed comes in, marked, next to what is being changed here, and both are saved; a block changed on both
   sides asks: mine saved as a copy, the file left as the AI made it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

test("follow: the AI's change comes in, marked; a block changed on both sides asks", { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'note.md');
    writeFileSync(file, 'Un.\n\nDeux.\n\nTrois.\n');
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'note.md' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const page = me.page; const blk = page.locator('.fb-doc .fb-blk');
    await me.until('its blocks', async () => (await blk.count()) === 3);
    /* mine: « Un. » changed */
    await blk.nth(0).click(); await page.keyboard.press('End'); await page.keyboard.type(' bis');
    /* its AI: « Trois. » changed */
    writeFileSync(file, 'Un.\n\nDeux.\n\nTrois, par l’IA.\n');
    await me.until('its change shown', async () => /par l’IA/.test(await blk.nth(2).innerText()), 15000);
    assert.equal(await page.locator('.fb-blk.ai').count(), 1);
    assert.match(await blk.nth(0).innerText(), /Un\. bis/, 'mine kept');
    await page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved/.test(await page.locator('#edit-info').innerText()));
    assert.equal(readFileSync(file, 'utf8'), 'Un. bis\n\nDeux.\n\nTrois, par l’IA.\n');
    /* both on « Deux. »: asked; mine as a copy */
    await blk.nth(1).click(); await page.keyboard.press('End'); await page.keyboard.type(' moi');
    writeFileSync(file, 'Un. bis\n\nDeux, IA.\n\nTrois, par l’IA.\n');
    await me.until('asked', async () => page.locator('.edit-ask').isVisible(), 15000);
    assert.match(await page.locator('.edit-ask').innerText(), /changed what you changed/);
    await page.locator('.edit-ask button', { hasText: 'Save mine as a copy' }).click();
    await me.until('the copy', async () => existsSync(join(work, 'note (2).md')));
    assert.equal(readFileSync(join(work, 'note (2).md'), 'utf8'), 'Un. bis\n\nDeux. moi\n\nTrois, par l’IA.\n');
    assert.equal(readFileSync(file, 'utf8'), 'Un. bis\n\nDeux, IA.\n\nTrois, par l’IA.\n', 'the file as its AI made it');
    assert.deepEqual(me.errors, []);
});
