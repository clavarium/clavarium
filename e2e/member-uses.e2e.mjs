/* WHAT A MEMBER CANNOT USE IS NOT SHOWN (first-glance audit 19-12, item 4): the same page, filtered by its rights --
   no « + » without a room given it, no Access while it owns nothing, no pin; its Settings keep its language and its
   theme. An administrator keeps them all. The server refuses those things anyway: this is the page only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';
const shown = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return Boolean(e) && !e.hidden && getComputedStyle(e).display !== 'none'; }, sel);

test('a member sees only what it may use: no « + », Access, pin until given or owned; its language and theme kept', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('family');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'family', chat: 'write', terminal: false })).status, 200);
    for (const sel of ['#new', '#list-pin', '#nav-access', '#nav-settings', '#nav-assets']) assert.equal(await shown(me.page, sel), true, `the administrator keeps ${sel}`);
    for (const phone of [false, true]) {
        const where = phone ? 'phone' : 'computer';
        const dad = await b.person({ as: DAD, phone, at: '/?c=family' });
        await dad.until(`its chat (${where})`, async () => dad.page.locator('#simple-thread').isVisible(), 20_000);
        await dad.until(`its rights read (${where})`, async () => !(await shown(dad.page, '#new')), 10_000);
        assert.equal(await shown(dad.page, '#list-pin'), false, `no pin (${where})`);
        assert.equal(await shown(dad.page, '#nav-access'), false, `no Access while it owns nothing (${where})`);
        assert.equal(await shown(dad.page, '#nav-settings'), true, `its Settings (${where})`);
        /* Its Settings: its own language and its theme, nothing of the server's. */
        await dad.page.goto(new URL('/?open=settings', dad.page.url()).href);
        await dad.until(`its Settings (${where})`, async () => dad.page.locator('#settings').isVisible(), 20_000);
        await dad.until(`its language (${where})`, async () => shown(dad.page, '#me-lang-row'), 10_000);
        assert.equal(await shown(dad.page, '#settings-ch-screen'), true, `its theme (${where})`);
        assert.equal(await shown(dad.page, '#settings-hand'), false, `no server figures (${where})`);
        assert.deepEqual(dad.errors, []);
    }
    /* A room given: « + » shows; a conversation of its own: Access shows. */
    await me.api(`/api/operators/${encodeURIComponent(DAD)}/quota`, { mb: 2048, diskGb: 20, cpus: 2 });
    const dad = await b.person({ as: DAD, at: '/?c=family' });
    await dad.until('« + » once a room is given', async () => shown(dad.page, '#new'), 20_000);
    assert.equal(await shown(dad.page, '#nav-access'), false, 'still no Access: nothing of its own yet');
    const made = await dad.api('/api/conversations', { title: 'Mine', tool: 'shell', memoryMb: 1024 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await dad.until('Access once it owns a conversation', async () => shown(dad.page, '#nav-access'), 30_000);
    assert.equal(await shown(dad.page, '#list-pin'), false, 'never the pin');
    assert.deepEqual(dad.errors, []);
});
