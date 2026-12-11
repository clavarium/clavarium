import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bench, SKIP } from './bench.mjs';

test('Access: people, conversations, assets by owner; a touched one lights its links with their reasons, the rest faded; its detail the shared one, where access is set; a setup exported and a file shown before import', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('client-b', 'Other tool');
    await me.create('client-a');
    for (const [name, type] of [['site-a', 'git'], ['brand', 'folder'], ['site-b', 'git']]) await me.api('/api/resources', type === 'git' ? { name, type } : { name });
    await me.api('/api/conversations/client-a/resources', { resource: 'site-a', access: 'write' });
    await me.api('/api/conversations/client-a/resources', { resource: 'brand', access: 'read' });
    await me.api('/api/conversations/client-b/resources', { resource: 'site-b', access: 'write' });
    await me.api('/api/secrets', { name: 'DEPLOY_A', value: 'not-a-real-value' });
    await me.api('/api/conversations/client-a/secrets', { secret: 'DEPLOY_A', attached: true });
    const page = me.page;
    /* Access (#506): people, conversations, assets, grouped by owner; no line until one is touched. */
    await page.locator('#nav-access').click();
    const row = (id) => page.locator(`#access-board .ab-row[data-id="${id}"]`);
    await me.until('Access is drawn', async () => (await page.locator('#access-board #ab-convs .ab-row').count()) === 2 && (await page.locator('#access-board #ab-assets .ab-row').count()) === 4);
    assert.deepEqual(await page.locator('#ab-convs .ab-own').allInnerTexts(), ['The administrators\'']);
    assert.equal(await page.locator('#ab-wires path').count(), 0, 'no line at rest');
    assert.match(await row('git:site-a').innerText(), /site-a\s+repository · client-a/);
    /* One conversation touched: what it uses lit, with its level in words; the rest faded; only its lines. */
    await row('conversation:client-a').click();
    await me.until('client-a lit', async () => (await row('git:site-a').getAttribute('class')).includes('ab-lit'));
    assert.match(await row('git:site-a').locator('.ab-why').innerText(), /Write/i);
    assert.match(await row('folder:brand').locator('.ab-why').innerText(), /Read/i);
    assert.equal((await row('secret:DEPLOY_A').getAttribute('class')).includes('ab-lit'), true);
    assert.deepEqual(await page.locator('#access-board .ab-row.ab-dim').evaluateAll((l) => l.map((x) => x.dataset.id).sort()), ['conversation:client-b', 'git:site-b']);
    assert.equal(await page.locator('#ab-wires path').count(), 3, 'its own lines alone');
    assert.equal(await row('conversation:client-a').getAttribute('aria-pressed'), 'true');
    /* Its detail: what it uses (and, with accounts, the same "People with access" as everywhere: members.e2e). */
    await me.until('its detail', async () => (await page.locator('#ab-detail .ab-uses').count()) === 1);
    assert.match(await page.locator('#ab-detail .ab-uses').innerText(), /site-a\s+Write/);
    /* Escape lets it go. */
    await page.keyboard.press('Escape');
    await me.until('let go', async () => (await page.locator('#access-board .ab-row.ab-dim').count()) === 0 && (await page.locator('#ab-wires path').count()) === 0);
    /* By the keyboard too: one thing alone, who uses it. */
    await row('git:site-b').focus();
    await page.keyboard.press('Enter');
    await me.until('site-b lit by Enter', async () => (await row('conversation:client-b').getAttribute('class')).includes('ab-lit'));
    assert.deepEqual(await page.locator('#access-board #ab-convs .ab-row.ab-dim').evaluateAll((l) => l.map((x) => x.dataset.id)), ['conversation:client-a']);
    /* Its access set in its detail -- the same panel as in Assets: brand given to client-b there; Access follows. */
    const brandOf = async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'client-b').resources.find((r) => r.name === 'brand')?.access;
    await row('folder:brand').click();
    await me.until('brand\'s panel', async () => (await page.locator('#ab-detail .kit-access-row[data-conversation="client-a"]').count()) === 1);
    await page.locator('#ab-detail .kit-access-give').click();
    await page.locator('#ab-detail .as-picker .given-row[data-conversation="client-b"] button', { hasText: 'Read' }).click();
    await me.until('brand is read by client-b', async () => (await brandOf()) === 'read');
    await me.until('Access follows', async () => (await row('conversation:client-b').getAttribute('class')).includes('ab-lit'));
    /* The owner filter and the search. */
    await page.keyboard.press('Escape');
    await page.locator('#ab-q').fill('site');
    await me.until('searched', async () => (await page.locator('#access-board #ab-assets .ab-row').count()) === 2 && (await page.locator('#access-board #ab-convs .ab-row').count()) === 0);
    await page.locator('#ab-q').fill('');
    /* Exported, from Settings: the configuration, never a value. */
    await me.nav('settings');
    await me.chapter('s-backup');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#flows-export').click()]);
    const text = readFileSync(await download.path(), 'utf8');
    assert.ok(text.includes('"id": "secret:DEPLOY_A"') && !text.includes('not-a-real-value'));
    /* A file from elsewhere: shown whole, its texts as text, the unknown refused; nothing made before it is asked. */
    const friend = JSON.stringify({ clavarium: 'flow', version: 2, nodes: [
        { id: 'conversation:night', kind: 'conversation', name: 'night', tool: 'shell', wakeups: { items: [{ kind: 'every', minutes: 60, message: 'Look <img src=x onerror="window.owned=1">' }] } },
        { id: 'conversation:odd', kind: 'conversation', name: 'odd', tool: 'curl | sh' }] });
    await page.locator('#flows-file').setInputFiles({ name: 'friend.clavarium.json', mimeType: 'application/json', buffer: Buffer.from(friend) });
    await me.until('the file is shown', async () => (await page.locator('#flows-preview .lk-plan[data-status=refused] li').count()) === 1);
    assert.equal(await page.locator('#flows-preview pre').innerText(), 'Look <img src=x onerror="window.owned=1">');
    assert.equal(await page.locator('#flows-preview img').count(), 0);
    assert.equal((await me.api('/api/conversations')).body.length, 2, 'nothing made yet');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(me.errors, []);
});
