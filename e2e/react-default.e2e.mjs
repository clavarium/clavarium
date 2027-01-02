/* "ALSO TELL ITS AGENT" (29-12, the owner): in a conversation's settings, the box that tells its AI when its machine is
   short of room or memory is CHECKED by default; unchecked and saved on purpose, it stays unchecked.
   REACT_SHOTS=dir: the settings screen, phone and computer, light and dark, for the owner to see. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { bench, SKIP, openView } from './bench.mjs';

const SCREENS = { ordinateur: [1280, 900], telephone: [390, 844] };

test('the box that tells its AI of a short machine is checked by default; unchecked on purpose, it stays so', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.page.setViewportSize({ width: 1280, height: 900 });
    await me.create('first', 'Shell', { chat: false });
    await openView(me.page, 'folders');
    await me.chapter('machine');
    await me.until('its settings box', async () => me.page.locator('#react-box').isVisible());
    await me.until('painted', async () => (await me.page.locator('#react-message, #react-command').evaluateAll((all) => all.some((e) => !e.hidden))));
    if (process.env.REACT_SHOTS) for (const [screen, [w, h]] of Object.entries(SCREENS)) {
        await me.page.setViewportSize({ width: w, height: h });
        for (const theme of ['light', 'dark']) {
            await me.page.evaluate((x) => { document.documentElement.dataset.theme = x; }, theme);
            await me.page.locator('#react-box').scrollIntoViewIfNeeded();
            await me.page.locator('#react-box').screenshot({ path: join(process.env.REACT_SHOTS, `reglages-${process.env.REACT_TAG ?? 'apres'}-${screen}-${theme}.png`) });
        }
    }
    await me.page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(await me.page.locator('#react-on').isChecked(), true, 'a conversation never touched: checked');
    /* Unchecked and saved: stays unchecked, also after the page is read again. */
    await me.page.locator('#react-on').uncheck();
    await me.page.locator('#react-box button[type="submit"]').click();
    await me.until('saved', async () => /Saved/.test(await me.page.locator('#react-said').innerText()));
    assert.equal((await me.api('/api/conversations/first/health-react')).body.on, false);
    await me.page.goto(new URL('/?c=first', me.page.url()).href);
    if (!(await me.page.locator('#panel').isVisible())) await openView(me.page, 'folders');
    await me.chapter('machine');
    await me.until('painted again', async () => (await me.page.locator('#react-message, #react-command').evaluateAll((all) => all.some((e) => !e.hidden))));
    assert.equal(await me.page.locator('#react-on').isChecked(), false, 'unchecked on purpose: stays unchecked');
    /* A second conversation, never touched: checked. */
    await me.create('second', 'Shell', { chat: false });
    assert.equal((await me.api('/api/conversations/second/health-react')).body.on, true);
    assert.deepEqual(me.errors, []);
});
