/* A MEMBER GIVEN THE CHAT ALONE (#653, first-glance audit 19-12): no Terminal tab, on a computer or a phone -- it
   showed, and led nowhere; one given the terminal too keeps it. The server refuses that terminal whatever the page
   shows: its WebSocket never opens. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';

test('a member given the chat alone sees no Terminal tab, and its terminal is refused; one given the terminal keeps it', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('chat-only');
    await me.create('with-terminal');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'chat-only', chat: 'write', terminal: false })).status, 200);
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'with-terminal', chat: 'write', terminal: true })).status, 200);
    for (const phone of [false, true]) {
        const dad = await b.person({ as: DAD, phone, at: '/?c=with-terminal' });
        const page = dad.page;
        const tab = page.locator('#view-terminal');
        const where = phone ? 'phone' : 'computer';
        await dad.until(`the Terminal tab where it was given (${where})`, async () => tab.isVisible(), 20_000);
        /* Another conversation, in the same page: the tab goes with what it was given. */
        await page.goto(new URL('/?c=chat-only', page.url()).href);
        await dad.until(`its chat (${where})`, async () => page.locator('#simple-thread').isVisible(), 20_000);
        assert.equal(await tab.isVisible(), false, `no Terminal tab for the chat alone (${where})`);
        assert.equal(await page.locator('#keys').isVisible(), false, `no terminal keys (${where})`);
        assert.equal(await page.locator('#view-chat').isVisible(), true, `its chat tab (${where})`);
        await page.goto(new URL('/?c=with-terminal', page.url()).href);
        await dad.until(`the Terminal tab back (${where})`, async () => tab.isVisible(), 20_000);
        assert.deepEqual(dad.errors, []);
    }
    /* Whatever the page shows: the server's one decision. From the member's own page, its own headers. */
    const dad = await b.person({ as: DAD, at: '/?c=chat-only' });
    const socket = (name) => dad.page.evaluate((n) => new Promise((resolve) => {
        const s = new WebSocket(`${location.origin.replace('http', 'ws')}/terminal?c=${n}&cols=80&rows=24`);
        let opened = false;
        s.onopen = () => { opened = true; s.close(); };
        s.onclose = () => resolve(opened);
        s.onerror = () => {};
        setTimeout(() => resolve(opened), 8000);
    }), name);
    assert.equal(await socket('chat-only'), false, 'its terminal refused by the server');
    assert.equal(await socket('with-terminal'), true, 'where it was given, it opens');
});
