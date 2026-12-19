/* HOME'S NEXT STEP, ONE THIN LINE (first-glance audit 19-12, item 5): the step and its gesture in the plain style, no
   house nor rooms; its X closes it on this device until a new step comes up -- another device still shows it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('home: the next step is one thin line, closed on this device until a new step comes', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    for (const phone of [false, true]) {
        const where = phone ? 'phone' : 'computer';
        const me = await b.person({ phone, at: '/?open=deck' });
        const line = me.page.locator('#deck-features .ft-banner');
        await me.until(`the next step (${where})`, async () => line.isVisible(), 20_000);
        const box = await line.boundingBox();
        assert.ok(box.height <= 56, `one thin line (${where}): ${box.height}px`);
        assert.equal(await line.locator('svg.ft-mh, .ft-mini, .mascot').count(), 0, `no house nor sheep (${where})`);
        assert.equal(await me.page.locator('#deck-features').innerText().then((s) => /rooms lit|pièces allumées/.test(s)), false, `no rooms count (${where})`);
        const go = line.locator('button.ft-step');
        assert.equal(await go.isVisible(), true, `its gesture (${where})`);
        assert.equal(await go.evaluate((e) => e.classList.contains('ft-go')), false, `in the plain style, not gold (${where})`);
        assert.deepEqual(me.errors, []);
    }
    /* Closed here: gone, and still gone once the page is opened again. */
    const me = await b.person({ at: '/?open=deck' });
    const line = me.page.locator('#deck-features .ft-banner');
    await me.until('the next step', async () => line.isVisible(), 20_000);
    await line.locator('.ft-x').click();
    await me.until('closed', async () => (await line.count()) === 0, 5000);
    await me.page.goto(new URL('/?open=deck', me.page.url()).href);
    await me.until('home again', async () => me.page.locator('#deck').isVisible(), 20_000);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await line.count(), 0, 'still closed on this device');
    /* Another device: shown there. */
    const other = await b.person({ at: '/?open=deck' });
    await other.until('shown on another device', async () => other.page.locator('#deck-features .ft-banner').isVisible(), 20_000);
    /* A step not seen when it was closed: it comes back. */
    await me.page.evaluate(() => localStorage.setItem('clavarium-next-step-closed', JSON.stringify(['an-older-step'])));
    await me.page.goto(new URL('/?open=deck', me.page.url()).href);
    await me.until('back with a new step', async () => line.isVisible(), 20_000);
    assert.deepEqual(me.errors, []);
});
