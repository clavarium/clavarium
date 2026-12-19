/* THE RIGHT TO CAST, ON THE BOX'S CARD (19-12): Access › Voice boxes, « Can cast » beside where it speaks -- off for a
   box until its owner ticks it; ticked, the server holds it (the one table); unticked, taken back. On a wide screen and
   a phone, light and dark (CLAVARIUM_SHOTS: a folder for its pictures). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';

test('a box\'s « Can cast »: off at first, ticked and unticked from its card, as the server holds it', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('garden');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'garden', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code })).body;
    assert.ok(box.key, 'paired');
    const held = async () => (await me.api('/api/boxes')).body.find((x) => x.name === 'Salon')?.cast;
    assert.equal(await held(), false, 'off at first');
    const open = async (who, phone = false) => {
        if (phone) { await who.fromTheOne(); await who.page.locator('#nav-access').tap(); } else await who.nav('access');
        await who.page.locator('#map-boxes').click();
        await who.until('its card', async () => (await who.page.locator('.box-card .box-cast input').count()) === 1);
    };
    await open(me);
    const tick = page.locator('.box-card .box-cast input');
    assert.equal(await tick.isChecked(), false);
    assert.equal((await page.locator('.box-card .box-cast').innerText()).trim(), 'Can cast');
    await tick.click();
    await me.until('given', async () => (await held()) === true);
    assert.equal(await tick.isChecked(), true);
    if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        for (const [screen, size] of [['desktop', null], ['tablet', { width: 820, height: 1180 }]]) {
            if (size) await page.setViewportSize(size);
            for (const scheme of ['light', 'dark']) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.screenshot({ path: join(SHOTS, `box-cast-${screen}-${scheme}.png`) });
            }
        }
        const phone = await b.person({ phone: true });
        await open(phone, true);
        for (const scheme of ['light', 'dark']) {
            await phone.page.emulateMedia({ colorScheme: scheme });
            await phone.page.screenshot({ path: join(SHOTS, `box-cast-phone-${scheme}.png`) });
        }
        assert.equal(await phone.page.locator('.box-card .box-cast input').isChecked(), true, 'the phone shows it given');
    }
    await tick.click();
    await me.until('taken back', async () => (await held()) === false);
    assert.deepEqual(me.errors, []);
});
