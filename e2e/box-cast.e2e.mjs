/* THE RIGHT TO CAST, ON THE BOX'S PAGE (19-12; moved 20-12, #683): Assets › the box › Access, « Show and play elsewhere »
   under what its conversation's AI may do -- off until its owner turns it on; on, the server holds it (the one table);
   off, taken back. Access › Voice boxes only opens that page (one page, no second menu). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('a box\'s « Show and play elsewhere »: off at first, turned on and off on its page, as the server holds it', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('garden');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'garden', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code })).body;
    assert.ok(box.key, 'paired');
    const held = async () => (await me.api('/api/boxes')).body.find((x) => x.name === 'Salon')?.cast;
    assert.equal(await held(), false, 'off at first');
    /* From Access › Voice boxes: its line opens its page. */
    await me.nav('access');
    await page.locator('#map-boxes').click();
    await me.until('its line', async () => (await page.locator(`#box-list .box-link[data-box="${box.id}"]`).count()) === 1);
    await page.locator(`#box-list .box-link[data-box="${box.id}"]`).click();
    await me.until('its page, three tabs', async () => (await page.locator('#assets-detail .box-tabs button').count()) === 3);
    await page.locator('#assets-detail .box-tabs button', { hasText: 'Access' }).click();
    const sw = page.locator('#assets-detail [data-act="cast"]');
    await me.until('its switch', async () => (await sw.count()) === 1);
    assert.equal(await sw.getAttribute('aria-checked'), 'false');
    assert.match(await page.locator('#assets-detail .box-sect h4').last().innerText(), /What the AI of « garden » may do/i);
    await sw.click();
    await me.until('given', async () => (await held()) === true);
    assert.equal(await sw.getAttribute('aria-checked'), 'true');
    await sw.click();
    await me.until('taken back', async () => (await held()) === false);
    assert.deepEqual(me.errors, []);
});
