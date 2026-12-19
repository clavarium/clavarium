/* ONE CONVERSATION, OPENED AT ONCE (16-12, the owner's word): a person who can reach exactly one conversation lands
   in it at a start on the bare address -- on a phone and on a desktop -- its list one Back away; with two, the start
   is as before (the list; on a desktop, the desk beside it). A real member account. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';

test('a member given one conversation lands in it, phone and desktop, the list one Back away; given two, the list', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, KID], members: [KID] });
    const me = await b.person({ as: OWNER });
    await me.create('family');
    await me.create('school');
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write' })).status, 200);
    const at = async (who) => who.page.evaluate(() => ({ view: document.getElementById('app').dataset.view, place: document.getElementById('app').dataset.place ?? '', c: new URLSearchParams(location.search).get('c') ?? '' }));

    for (const phone of [true, false]) {
        const screen = phone ? 'phone' : 'desktop';
        const kid = await b.person({ as: KID, phone });
        await kid.until(`${screen}: its page, a member's`, async () => (await kid.page.evaluate(() => document.documentElement.dataset.role)) === 'member');
        await kid.until(`${screen}: in its one conversation`, async () => { const now = await at(kid); return now.view === 'room' && now.c === 'family'; }, 20_000);
        await kid.until(`${screen}: its chat`, async () => kid.page.locator('#simple-thread').isVisible(), 20_000);
        /* The list, one Back away. */
        await kid.page.goBack();
        await kid.until(`${screen}: Back, the list`, async () => { const now = await at(kid); return now.view === 'list' && now.c === ''; });
        /* A reload there: it stays on the list (a place kept by this tab). */
        await kid.page.reload();
        await kid.until(`${screen}: reloaded, its list`, async () => (await kid.page.evaluate(() => document.getElementById('list') && !document.getElementById('list').hidden)));
        await new Promise((r) => setTimeout(r, 1500));
        assert.equal((await at(kid)).c, '', `${screen}: not taken back into it`);
        assert.deepEqual(kid.errors, []);
        await kid.page.context().close();
    }

    /* Given a second one: the start is the list, as before. */
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'school', chat: 'read' })).status, 200);
    for (const phone of [true, false]) {
        const screen = phone ? 'phone' : 'desktop';
        const kid = await b.person({ as: KID, phone });
        const row = kid.page.locator('#list').getByText(/school/i).locator('visible=true').first();
        await kid.until(`${screen}: both in its list`, async () => (await row.count()) > 0, 20_000);
        await new Promise((r) => setTimeout(r, 1500));
        const now = await at(kid);
        assert.equal(now.c, '', `${screen}: no conversation opened by itself`);
        assert.ok(now.view === 'list' || now.place === 'deck', `${screen}: the list (or the desk beside it): ${JSON.stringify(now)}`);
        assert.deepEqual(kid.errors, []);
        await kid.page.context().close();
    }
});
