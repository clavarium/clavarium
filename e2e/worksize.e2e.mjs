/* ITS KEPT WORK FOLDER'S SIZE (#509), from the page: what it has and holds, larger at once, smaller refused while it
   runs (said), almost full said by the size. The host program is the bench's stand-in (fake-clavarium-host.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS;

test('the work folder: its size shown, grown at once, smaller refused while it runs, said', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.page.evaluate(() => localStorage.setItem('clavarium-theme', 'light')); await me.page.reload();
    await me.create('sized', 'Shell', { chat: false });
    if (!(await me.page.locator('#panel').isVisible())) await me.page.locator('#folders').click();
    await me.until('its settings', async () => me.page.locator('#panel').isVisible());
    await me.chapter('machine');
    const used = me.page.locator('#work-size-used');
    await me.until('its size is read', async () => /1.2 GB used of 10 GB/.test(await used.innerText().catch(() => '')));
    assert.equal(await me.page.locator('#work-size-mb').inputValue(), '10240');
    assert.equal(await me.page.locator('#work-size-mb option[value="10240"]').innerText(), '10 GB (now)');
    /* Running: smaller sizes are offered as what they need; below what it holds, never. */
    assert.equal(await me.page.locator('#work-size-mb option[value="5120"]').innerText(), '5 GB (stop it first)');
    assert.equal(await me.page.locator('#work-size-mb option[value="1024"]').innerText(), '1 GB (too small)');
    assert.equal(await me.page.locator('#work-size-mb option[value="5120"]').isDisabled(), true);
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await me.page.locator('#work-size').scrollIntoViewIfNeeded(); await me.page.screenshot({ path: `${SHOTS}/work-size-desktop-light.png` }); }
    await me.page.selectOption('#work-size-mb', '20480');
    await me.page.locator('#work-size-apply').click();
    await me.until('said done', async () => (await me.page.locator('#work-size-said').innerText().catch(() => '')) === 'It now has 20 GB.');
    assert.equal(await me.page.locator('#work-size-mb').inputValue(), '20480');
    assert.equal((await me.api('/api/conversations')).body.find((c) => c.name === 'sized').workMb, 20480);
    /* Smaller while it runs, asked by the API anyway: refused in words. */
    const refused = await me.api('/api/conversations/sized/work-size', { sizeMb: 5120 });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Stop the conversation first/);
    assert.deepEqual(me.errors, []);
});

test('on a phone: the same control, almost full said by it', { skip: SKIP }, async (t) => {
    process.env.FAKE_WORK_USED = '9500';
    t.after(() => { delete process.env.FAKE_WORK_USED; });
    const b = await bench(t);
    const me = await b.person({ phone: true });
    await me.page.evaluate(() => localStorage.setItem('clavarium-theme', 'light')); await me.page.reload();
    await me.create('pocket', 'Shell', { chat: false });
    if (!(await me.page.locator('#panel').isVisible())) await me.page.locator('#folders').click();
    await me.until('its settings', async () => me.page.locator('#panel').isVisible());
    await me.chapter('machine');
    const used = me.page.locator('#work-size-used');
    await me.until('almost full is said', async () => /almost full/.test(await used.innerText().catch(() => '')));
    assert.equal(await used.getAttribute('data-bad'), '');
    if (SHOTS) { await me.page.locator('#work-size').scrollIntoViewIfNeeded(); await me.page.screenshot({ path: `${SHOTS}/work-size-phone-light.png` }); }
    assert.deepEqual(me.errors, []);
});
