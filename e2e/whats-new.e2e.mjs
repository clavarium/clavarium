import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

/* WHAT'S NEW (18-12, the owner): a point on Settings and on its Updates chapter for what this device has not seen; a
   first visit marks nothing; the chapter opened, it is seen and the points go. */
test('what\'s new: nothing marked at a first visit; a version not seen marked on Settings, its lines in Updates, seen once opened', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const first = await b.person();
    await first.create('reader');
    const fresh = await b.browser.newContext({ viewport: { width: 1280, height: 800 } });
    const one = await b.person({ context: fresh, at: '/' });
    await one.page.waitForTimeout(4500);
    assert.equal(await one.page.locator('.news-mark').count(), 0, 'a first visit: nothing to catch up on');
    await fresh.close();
    const context = await b.browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(() => { try { localStorage.setItem('clavarium-news-seen', '0.0.0-older'); } catch { /* */ } });
    const me = await b.person({ context, at: '/' });
    const { page } = me;
    await me.until('its points', async () => (await page.locator('.news-mark').count()) === 2, 15_000);
    await page.locator('#nav-settings').click();
    await page.locator('#settings [role=tab][data-group="automatic"]:visible').first().click();
    await page.locator('#settings-updates-top > summary').click();
    await me.until('its lines', async () => /What's new/.test(await page.locator('#updates-whatsnew').innerText().catch(() => '')));
    await me.until('seen', async () => (await page.locator('.news-mark').count()) === 0);
    assert.deepEqual(me.errors, []);
    await context.close();
});
