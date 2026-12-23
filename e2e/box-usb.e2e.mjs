import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('a new voice box, its conversation without the USB device (19-12: given on purpose only): the plug step says to give it in Assets; given, the line goes', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('garden');
    await page.locator('#nav-access').click();
    await me.until('Access is drawn', async () => page.locator('#map-boxes').isVisible());
    await page.locator('#map-boxes').click();
    await me.until('the voice boxes', async () => page.locator('#box-new').isVisible());
    await page.locator('#box-new').click();
    await page.locator('.bo-sheet [data-act="expert"]').click();
    await me.until('the form, at its first step', async () => page.locator('#box-conversation').isVisible());
    await page.locator('#box-conversation').selectOption('garden');
    await page.locator('#box-next').click();
    await me.until('not given: said where to give it', async () => page.locator('#box-usb').isVisible());
    assert.equal(await page.locator('#box-usb').innerText(), 'This conversation cannot use the USB port yet. Give it access in Assets.');
    /* Given (Assets › Give…, the same call): the line goes. */
    assert.equal((await me.api('/api/tether/level', { target: 'usb-device', agent: 'conversation:garden', level: 'propose' })).status, 200);
    await page.locator('#box-back').click();
    await page.locator('#box-next').click();
    await me.until('given: nothing to say', async () => !(await page.locator('#box-usb').isVisible()) && (await page.locator('.box-step[data-step="plug"]').isVisible()));
    assert.deepEqual(me.errors, [], 'no error on the page');
});
