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

/* The same with a PRIORITIES list (the Eisenhower matrix, 16-12): a member who writes in the conversation sees the
   matrix and its four quadrants, moves a card on it and edits one; read only: the matrix shown, nothing to move. */
test('a member and a priorities list: the matrix and its four quadrants; a card moved and edited; read only: nothing moves', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, KID], members: [KID] });
    const me = await b.person({ as: OWNER });
    await me.create('family');
    const plan = (await me.api('/api/binder', { op: 'create-list', args: { template: 'priorities', title: 'Priorities' } })).body.data;
    await me.api('/api/binder', { op: 'grant', args: { list: plan.id, to: 'conversation:family', access: 'write' } });
    const card = (await me.api('/api/binder', { op: 'add', args: { list: plan.id, title: 'Pay the rent', fields: { urgence: 80, importance: 80 } } })).body.data;
    await me.api('/api/binder', { op: 'add', args: { list: plan.id, title: 'Sort the photos', fields: { urgence: 20, importance: 30 } } });
    const record = async () => (await me.api('/api/binder', { op: 'get', args: { id: card.id } })).body.data.record;
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'write' })).status, 200);

    const kid = await b.person({ as: KID });
    const page = kid.page;
    const lists = page.locator('#clists-binder');
    const open = async () => {
        await page.goto(`${b.origin}/?c=family`);
        await kid.until('the Lists button', async () => page.locator('#view-lists').isVisible(), 20_000);
        await page.locator('#view-lists').click();
        await kid.until('the matrix', async () => lists.locator('.binder-matrix').isVisible(), 20_000);
    };
    await open();
    assert.equal(await lists.locator('.binder-quad').count(), 4, 'its four quadrants');
    const dots = lists.locator('.binder-dot[data-record]');
    await kid.until('its two cards on it', async () => (await dots.count()) === 2);
    /* Moved: the move mode, a card dragged to the bottom left. */
    const move = lists.locator('.binder-move-btn');
    assert.equal(await move.isVisible(), true, 'a writer may move');
    await move.click();
    const dot = lists.locator(`.binder-dot[data-record="${card.id}"]`);
    const from = await dot.boundingBox(); const plot = await lists.locator('.binder-stage').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (plot.x + plot.width * 0.15 - from.x) * i / 8, from.y + (plot.y + plot.height * 0.85 - from.y) * i / 8);
    await page.mouse.up();
    await kid.until('moved, as the owner reads it', async () => { const r = await record(); return Number(r.fields?.urgence) < 50 && Number(r.fields?.importance) < 50; }, 10_000);
    await move.click();
    /* Edited: opened from its point, its title changed. */
    await dot.click();
    await lists.locator('.binder-dot-wrap.open .binder-pop-open, .binder-pop-open:visible').first().click();
    const title = lists.locator('.binder-record .binder-title');
    await kid.until('its card', async () => title.isVisible());
    assert.equal(await title.getAttribute('readonly'), null);
    await title.fill('Pay the rent today');
    await title.press('Enter');
    await kid.until('edited, as the owner reads it', async () => (await record()).title === 'Pay the rent today', 10_000);

    /* Read only: the matrix shown, nothing to move, its cards not editable. */
    assert.equal((await me.api(`/api/operators/${encodeURIComponent(KID)}/give`, { conversation: 'family', chat: 'read' })).status, 200);
    await open();
    assert.equal(await lists.locator('.binder-quad').count(), 4);
    assert.equal(await lists.locator('.binder-move-btn').count(), 0, 'nothing to move');
    await dot.click();
    await lists.locator('.binder-pop-open:visible').first().click();
    await kid.until('its card again', async () => title.isVisible());
    assert.notEqual(await title.getAttribute('readonly'), null, 'read only');
    assert.deepEqual(kid.errors, []);
});
