/* A CONVERSATION'S LISTS, FOR ITS MEMBERS (16-12, the owner's rule): a list given to a conversation is the members'
   too, with their rights on that conversation. A member who writes in it: the Lists button at the top right of the
   conversation, as its owner has it; the list there; a card edited, kept as the owner reads it; approved by its
   Approve (the owner's word: a writer approves). Read only: neither. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const KID = 'kid@example.com';

test('a member of a conversation given a list: its Lists button at the top right, the list, a card edited and approved; read only: neither', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, KID], members: [KID] });
    const me = await b.person({ as: OWNER });
    await me.create('family');
    const plan = (await me.api('/api/binder', { op: 'create-list', args: { template: 'batches', title: 'Holidays' } })).body.data;
    await me.api('/api/binder', { op: 'grant', args: { list: plan.id, to: 'conversation:family', access: 'write' } });
    const card = (await me.api('/api/binder', { op: 'add', args: { list: plan.id, title: 'Book the train' } })).body.data;
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write' })).status, 200);

    const kid = await b.person({ as: KID });
    const page = kid.page;
    await kid.until('its page, a member\'s', async () => (await page.evaluate(() => document.documentElement.dataset.role)) === 'member');
    await page.goto(`${b.origin}/?c=family`);
    /* The button at the top right, as its owner has it. */
    const button = page.locator('#view-lists');
    await kid.until('the Lists button', async () => button.isVisible(), 20_000);
    await button.click();
    const lists = page.locator('#clists-binder');
    await kid.until('its list', async () => (await lists.locator('.binder-row').count()) === 1, 20_000);
    assert.match(await lists.innerText(), /Book the train/);
    /* A card opened and edited. */
    await lists.locator('.binder-row').first().click();
    const title = lists.locator('.binder-record .binder-title');
    await kid.until('its card', async () => title.isVisible());
    assert.equal(await title.getAttribute('readonly'), null, 'it may edit');
    await title.fill('Book the train to Lyon');
    await title.press('Enter');
    const record = async () => (await me.api('/api/binder', { op: 'get', args: { id: card.id } })).body.data.record;
    await kid.until('kept', async () => (await record()).title === 'Book the train to Lyon', 10_000);
    /* Its Approve, as a writer: the card approved, as the owner reads it. */
    const approve = lists.locator('.binder-record [data-act="approve"]');
    await kid.until('its Approve', async () => approve.isVisible(), 10_000);
    await approve.click();
    await kid.until('approved', async () => (await record()).approved === true, 10_000);
    /* In Assets > Lists too. */
    const all = await kid.api('/api/binder', { op: 'lists', args: {} });
    assert.deepEqual(all.body.data.map((l) => l.id), [plan.id]);

    /* Read only on the conversation: the list read, its card not editable. */
    await me.api('/api/binder', { op: 'add', args: { list: plan.id, title: 'Find a hotel' } });
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'read' })).status, 200);
    await page.goto(`${b.origin}/?c=family`);
    await kid.until('the Lists button again', async () => button.isVisible(), 20_000);
    await button.click();
    await kid.until('its list again', async () => (await lists.locator('.binder-row').count()) === 2, 20_000);
    await lists.locator('.binder-row', { hasText: 'Find a hotel' }).click();
    await kid.until('its card again', async () => title.isVisible());
    assert.notEqual(await title.getAttribute('readonly'), null, 'read only');
    assert.equal(await lists.locator('[data-act="approve"]').count(), 0, 'no Approve for a reader');
    assert.deepEqual(kid.errors, []);
});
