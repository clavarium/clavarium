import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* A LIST IN THE WINDOW (18-12, the owner): its AI offers a list in the chat ([Batches](list:ID), one card: list:ID/N); a tap
   opens that one list in the window, as a file is, its chat beside it; closed, the chat is back in its place. */
const said = (id, text) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: new Date().toISOString(), kind: 'say', text })}\n`;

test('a list its AI offers opens alone in the window, on a card when it names one, the chat beside it; on a desktop, a tablet and a phone', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const first = await b.person();
    await first.create('reader');
    await first.api('/api/conversations/reader/talk', { on: true });
    const made = (await first.api('/api/binder', { op: 'create-list', args: { template: 'batches' } })).body.data;
    await first.api('/api/binder', { op: 'grant', args: { list: made.id, to: 'conversation:reader', access: 'write' } });
    const card = (await first.api('/api/binder', { op: 'add', args: { list: made.id, title: 'Shorten point 2' } })).body.data;
    const other = (await first.api('/api/binder', { op: 'create-list', args: { template: 'simple' } })).body.data;
    const prio = (await first.api('/api/binder', { op: 'create-list', args: { template: 'priorities' } })).body.data;
    await first.api('/api/binder', { op: 'grant', args: { list: prio.id, to: 'conversation:reader', access: 'write' } });
    writeFileSync(join(b.dir, 'data', 'work', 'reader', '.parley', 'from-agent.jsonl'), said('r1', `Here: [Batches](list:${made.id}), or the card [Shorten point 2](list:${made.id}/${card.id}), or [Priorities](list:${prio.id}/matrix).`));
    for (const [name, viewport, touch] of [['desktop', { width: 1366, height: 800 }, false], ['tablet', { width: 820, height: 1180 }, true], ['phone', { width: 390, height: 800 }, true]]) {
        const context = await b.browser.newContext({ viewport, isMobile: touch, hasTouch: touch });
        const me = await b.person({ context, at: '/?c=reader' });
        const { page } = me;
        const thread = page.locator('#simple-thread');
        const chatTab = page.locator('#view-chat');
        if (await chatTab.isVisible().catch(() => false) && (await chatTab.getAttribute('aria-pressed')) !== 'true') await chatTab.click();
        const chip = (words) => thread.locator('.parley-said[data-from=agent] .parley-refchip', { hasText: words }).first();
        await me.until('its message', async () => (await chip('Batches').count()) === 1, 30_000);
        await chip('Batches').click();
        await me.until('the list', async () => (await page.locator(`#preview-body [data-record="${card.id}"]`).count()) >= 1, 20_000);
        assert.equal(await page.locator('#preview-name').textContent(), 'Batches', name);
        assert.equal(await page.locator(`#preview-body [role=tab][data-list="${other.id}"]`).count(), 0, `${name}: that list alone`);
        assert.equal(await page.evaluate(() => document.getElementById('simple-thread').parentElement.id), 'viewer-chat', `${name}: its chat beside it`);
        /* Its AI adds a card meanwhile: it shows by itself (18-12). */
        const added = (await first.api('/api/binder', { op: 'add', args: { list: made.id, title: `Added while open ${name}` } })).body.data;
        await me.until('the card its AI added', async () => (await page.locator(`#preview-body [data-record="${added.id}"]`).count()) >= 1, 20_000);
        await page.locator('#preview-close').click();
        /* In a view (18-12): its matrix, Eisenhower's. */
        await chip('Priorities').click();
        await me.until('its matrix', async () => (await page.locator('#preview-body .binder-seg [data-view="matrix"][aria-pressed="true"]').count()) === 1, 20_000);
        await page.locator('#preview-close').click();
        await chip('Shorten point 2').click();
        await me.until('the card', async () => /Approve|Discuss/.test(await page.locator('#preview-body').innerText().catch(() => '')), 20_000);
        await page.locator('#preview-close').click();
        assert.equal(await page.evaluate(() => document.getElementById('simple-thread').parentElement.id), 'simple', `${name}: the chat back in its place`);
        assert.deepEqual(me.errors, [], name);
        await context.close();
    }
});
