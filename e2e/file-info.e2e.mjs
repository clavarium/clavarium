/* A FILE'S PARTICULARS (18-12): in the viewer, « File info » shows the size, the dates and the type at once, and
   the SHA-256, SHA-1 and MD5 only after « Compute checksums » -- the very sums of the file; copied, or refused. Closed with the file.
   A picture of each state, on a computer, a tablet and a phone, light and dark, when CLAVARIUM_INFO_AUDIT names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const TEXT = '# Quarterly notes\n\nEverything on track.\n';
const SCREENS = [['desk', 1280, 800], ['tablet', 820, 1180], ['phone', 390, 844]];

test('File info: size, dates and type at once; the three sums on asking, those of the file', { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_INFO_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('notes');
    const work = join(b.dir, 'kept-work', 'notes', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'quarterly-notes.md'), TEXT);
    const page = me.page;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const screens = out ? SCREENS : [SCREENS[0]];
    for (const scheme of out ? ['light', 'dark'] : ['light']) {
        /* the page keeps its own theme choice, apart from the system's: set both, and open the files again */
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
        await page.reload(); await me.files('work');
        for (const [name, width, height] of screens) {
            await page.setViewportSize({ width, height });
            await page.locator('#files-rows .file', { hasText: 'quarterly-notes.md' }).first().click();
            await me.until('its info button', async () => page.locator('#preview-info').isVisible());
            await page.locator('#preview-info').click();
            const box = page.locator('#preview-info-box');
            await me.until('its particulars', async () => (await box.locator('dt').count()) >= 4);
            const said = await box.innerText();
            assert.match(said, /Size\s+\d+ B/, said);
            assert.match(said, /Type\s+MD/);
            assert.match(said, /Modified/);
            assert.equal(await page.locator('#preview-info').getAttribute('aria-expanded'), 'true');
            if (out) await page.screenshot({ path: join(out, `info-${name}-${scheme}-1.png`) });
            await box.getByRole('button', { name: 'Compute checksums' }).click();
            await me.until('its sums', async () => (await box.locator('code').count()) === 3);
            const sums = await box.locator('code').allInnerTexts();
            assert.deepEqual(sums, ['sha256', 'sha1', 'md5'].map((k) => createHash(k).update(TEXT).digest('hex')));
            const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            assert.equal(wide, false, `${name}: nothing wider than the screen`);
            if (out) await page.screenshot({ path: join(out, `info-${name}-${scheme}-2.png`) });
            /* Copied: said by a tick and by its name, not by colour alone */
            const copy = box.getByRole('button', { name: 'Copy SHA-256' });
            await copy.click();
            await me.until('copied', async () => (await box.getByRole('button', { name: 'SHA-256 copied' }).count()) === 1);
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sums[0]);
            if (out) await page.screenshot({ path: join(out, `info-${name}-${scheme}-3.png`) });
            /* the sums refused: said in the sheet, the button there to try again */
            await page.route('**/files/info?*sums=1*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Could not read this file.' }) }));
            await page.locator('#preview-info').click(); await page.locator('#preview-info').click();
            await me.until('its particulars again', async () => (await box.locator('dt').count()) >= 4);
            await box.getByRole('button', { name: 'Compute checksums' }).click();
            await me.until('the refusal said', async () => (await box.locator('.error').count()) === 1);
            assert.match(await box.locator('.error').innerText(), /Could not read this file/);
            assert.equal(await box.getByRole('button', { name: 'Compute checksums' }).isEnabled(), true);
            if (out) await page.screenshot({ path: join(out, `info-${name}-${scheme}-4.png`) });
            await page.unroute('**/files/info?*sums=1*');
            await page.locator('#preview-close').click();
            await me.until('closed', async () => !(await page.locator('#viewer').isVisible()));
            assert.equal(await box.isHidden(), true, 'the sheet goes with the file');
        }
    }
});
