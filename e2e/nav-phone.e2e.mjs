/* THE BAR OF THE PLACES ON A PHONE (24-12): its five buttons -- conversations, home, assets, access, settings --
   all within the screen, the last one whole; no label wider than its button. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('on a phone, the bar of the places stays within the screen, its settings button whole', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await me.until('the bar of the places shown', async () => page.locator('#nav-settings').isVisible());
    for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 780 });
        const bar = await page.evaluate(() => [...document.querySelectorAll('#nav > button')].filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); const s = e.querySelector('span'); return { id: e.id, left: Math.round(r.left), right: Math.round(r.right), cut: s ? s.scrollWidth > s.clientWidth : false }; }));
        if (process.env.NAV_SHOTS) await page.screenshot({ path: `${process.env.NAV_SHOTS}/nav-${width}.png` });
        assert.equal(bar.length, 5, JSON.stringify(bar));
        assert.ok(bar.every((x) => x.left >= 0 && x.right <= width), `${width}px: ${JSON.stringify(bar)}`);
        assert.ok(bar.every((x) => !x.cut), `${width}px: a label cut: ${JSON.stringify(bar)}`);
    }
    assert.deepEqual(me.errors, []);
});
