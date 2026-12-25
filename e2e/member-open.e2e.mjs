/* A MEMBER OPENS A CONVERSATION GIVEN TO IT (#510): its chat at once -- never « chat off » while its parts are not
   known yet -- and its terminal, when given, opens at once too (the owner's father, 11-12: 10-15 s of « Its screen:
   chat off », then a terminal that never came). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP, openView } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';

test('a member opens its conversation: its chat at once, never « chat off » meanwhile; its terminal at once', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write', terminal: true })).status, 200);
    const dad = await b.person({ as: DAD, phone: true });
    const page = dad.page;
    await dad.until('its page, a member\'s', async () => (await page.evaluate(() => document.documentElement.dataset.role)) === 'member');
    /* Its one conversation opens at start (0.3.2-next.107): Back to the list, to open it from there with a tap. */
    await dad.fromTheOne();
    const row = page.locator('#list, #deck').getByText(/main-dad/i).locator('visible=true').first();
    await dad.until('main-dad in its list', async () => (await row.count()) > 0);
    /* What the screen says, every 100 ms from the tap: « chat off » never; its chat within a moment. */
    await page.evaluate(() => {
        window.seen510 = [];
        const look = () => {
            const said = (id) => { const e = document.getElementById(id); return Boolean(e && e.offsetParent !== null && !e.closest('[hidden]')); };
            window.seen510.push({ t: performance.now(), plain: said('simple-plain') && /chat off/.test(document.getElementById('simple-state')?.textContent ?? ''), off: said('chat-off'), chat: said('simple-thread') && document.querySelector('#simple-thread .pc-input, #simple-thread textarea') !== null });
        };
        window.seen510.at0 = performance.now();
        setInterval(look, 100);
    });
    const t0 = Date.now();
    await row.click();
    await dad.until('its chat', async () => page.evaluate(() => window.seen510.some((s) => s.chat)), 20_000);
    const chatMs = Date.now() - t0;
    const shown = await page.evaluate(() => window.seen510.filter((s) => s.plain || s.off).length);
    console.log(`#510 member: chat after ${chatMs} ms, « chat off » shown ${shown * 100} ms`);
    assert.equal(shown, 0, '« chat off » never shown while it was not known');
    assert.ok(chatMs < 4000, `its chat within a moment (${chatMs} ms)`);
    /* Its terminal, given: one tap, and its prompt at once. */
    const t1 = Date.now();
    if (await page.locator('#simple-toggle').isVisible()) await page.locator('#simple-toggle').click(); else await openView(page, 'terminal');
    await dad.sees('ready>', Number(process.env.TERM_WAIT ?? 6000));
    const termMs = Date.now() - t1;
    assert.ok(termMs < 4000, `its terminal within a moment (${termMs} ms)`);
    console.log(`#510 member: chat ${chatMs} ms, terminal ${termMs} ms`);
    /* Opened again by its address (a reload, the installed app's start): its list not read yet -- nothing said off meanwhile. */
    await page.addInitScript(() => {
        window.seen510 = [];
        setInterval(() => { const e = document.getElementById('chat-off'); const st = document.getElementById('simple-state'); const plain = document.getElementById('simple-plain');
            window.seen510.push({ off: Boolean(e && !e.hidden && e.offsetParent !== null) || Boolean(plain && !plain.hidden && plain.offsetParent !== null && /chat off/.test(st?.textContent ?? '')),
                chat: Boolean(document.querySelector('#simple-thread:not([hidden]) textarea')) }); }, 50);
    });
    await page.goto(`${b.origin}/?c=main-dad`);
    await dad.until('its chat again', async () => page.evaluate(() => window.seen510.some((s) => s.chat)), 10_000);
    assert.equal(await page.evaluate(() => window.seen510.filter((s) => s.off).length), 0, '« chat off » never shown on a reload either');
    /* Its language: the screen's own, as for anybody (the server's choice « each device its language »): a member is no exception. */
    assert.equal((await dad.api('/api/talk/words?lang=fr-FR')).body['set-nav-access'], 'Accès');
    assert.deepEqual(dad.errors, []);
});
