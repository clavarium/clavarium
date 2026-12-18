import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE FILE SHOWN FOLLOWED (18-12, the owner): a file its AI changes while it is shown is drawn again by itself, the
   place read in it kept; the chat docked beside it stays. */
test('preview: a file changed while it is shown comes in by itself, where it was read', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('reader');
    const work = join(b.dir, 'kept-work', 'reader', 'work'); mkdirSync(work, { recursive: true });
    const lines = (last) => [...Array.from({ length: 120 }, (_, i) => `Line ${i + 1} of the notes.\n`), `\n${last}\n`].join('\n');
    writeFileSync(join(work, 'notes.md'), lines('The end, first.'));
    const { page } = me;
    await me.files('work');
    await page.locator('#files-rows .file', { hasText: 'notes.md' }).first().click();
    await me.until('shown', async () => /The end, first/.test(await page.locator('#preview-body').innerText().catch(() => '')), 20_000);
    await page.locator('#preview-body').evaluate((b) => { b.scrollTop = 900; });
    await page.waitForTimeout(1000);
    const before = await page.locator('#preview-body').evaluate((b) => b.scrollTop);
    assert.ok(before > 500, `scrolled (${before})`);
    writeFileSync(join(work, 'notes.md'), lines('The end, changed by its AI.'));
    await me.until('its change', async () => /changed by its AI/.test(await page.locator('#preview-body').innerText().catch(() => '')), 20_000);
    await page.waitForTimeout(1500);
    const after = await page.locator('#preview-body').evaluate((b) => b.scrollTop);
    assert.ok(Math.abs(after - before) < 40, `the place kept (${before} → ${after})`);
    assert.equal(await page.locator('#viewer').isVisible(), true);
    assert.deepEqual(me.errors, []);
});
