import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bench, SKIP } from './bench.mjs';

const INSTALLS_AT_ONCE = 6;
/* The number of `npm install -g --offline` running now, read from /proc (the stand-in host starts each with --prefix). */
function installsNow() {
    let n = 0;
    for (const pid of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
        try { const c = readFileSync(`/proc/${pid}/cmdline`, 'latin1').split('\0'); if (c.includes('install') && c.includes('-g') && c.includes('--offline') && c.includes('--prefix')) n += 1; } catch { /* gone */ }
    }
    return n;
}
function installsWatch() {
    let peak = 0; const timer = setInterval(() => { peak = Math.max(peak, installsNow()); }, 50);
    return { stop: async () => { clearInterval(timer); return peak; } };
}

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
    /* "Only the linked" (#508): on by itself on a computer -- the rest put away, said how many; off: the rest faded. */
    assert.equal(await page.locator('#ab-only').getAttribute('aria-pressed'), 'true');
    assert.equal(await row('conversation:client-b').count() + await row('git:site-b').count(), 0);
    assert.equal(await page.locator('#ab-only-n').innerText(), '2 hidden');
    assert.match(await page.locator('#ab-said').innerText(), /2 hidden/);
    await page.locator('#ab-only').click();
    await me.until('everything back', async () => (await row('git:site-b').count()) === 1);
    assert.equal(await page.locator('#ab-only').getAttribute('aria-pressed'), 'false');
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

test('Access with many things (#508): the page stays, each column scrolls on its own, its heads kept; touched, a column brings its linked one; one out of sight said at the edge, its line ending there', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    /* The machines are stand-ins, but the tools are installed in each for real (npm, native builds): 24 at once
       took the 8 GB computer down. At most INSTALLS_AT_ONCE at a time, counted from the processes themselves. */
    const watch = installsWatch();
    for (let i = 1; i <= 24; i += 1) await me.api('/api/conversations', { name: `c${String(i).padStart(2, '0')}`, tool: 'shell' });
    await me.until('every machine is ready', async () => (await me.api('/api/conversations')).body.every((c) => c.phase === 'ready'), 300_000);
    for (let i = 1; i <= 36; i += 1) await me.api('/api/resources', { name: `f${String(i).padStart(2, '0')}` });
    /* c24 (last of its column) uses f01 (first) and f36 (last). */
    await me.api('/api/conversations/c24/resources', { resource: 'f01', access: 'read' });
    await me.api('/api/conversations/c24/resources', { resource: 'f36', access: 'write' });
    const page = me.page;
    await page.setViewportSize({ width: 1408, height: 880 });
    await page.locator('#nav-access').click();
    const row = (id) => page.locator(`#access-board .ab-row[data-id="${id}"]`);
    await me.until('Access is drawn', async () => (await page.locator('#ab-convs .ab-row').count()) === 24 && (await page.locator('#ab-assets .ab-row').count()) === 36);
    const sizes = () => page.evaluate(() => {
        const s = document.getElementById('access'); const l = (id) => document.getElementById(id);
        return { page: s.scrollHeight - s.clientHeight, convs: l('ab-convs').scrollHeight - l('ab-convs').clientHeight, assets: l('ab-assets').scrollHeight - l('ab-assets').clientHeight,
            head: l('ab-h-convs').getBoundingClientRect().top, own: document.querySelector('#ab-convs .ab-own').getBoundingClientRect().top, bottom: l('ab-convs').getBoundingClientRect().bottom };
    });
    const at = await sizes();
    assert.ok(at.page <= 1, `the page itself does not scroll (${at.page})`);
    assert.ok(at.convs > 200 && at.assets > 200, 'its columns do');
    assert.ok(at.bottom <= 880, 'a column ends on the screen');
    /* A column scrolled: the others stay, its heads stay. */
    await page.locator('#ab-convs').evaluate((e) => { e.scrollTop = 600; });
    const after = await sizes();
    assert.equal(after.head, at.head); assert.ok(Math.abs(after.own - at.own) <= 1, 'its owner heading sticks');
    assert.equal(await page.locator('#ab-assets').evaluate((e) => e.scrollTop), 0);
    /* Touched (c24, far down): only it and what it uses -- nothing out of sight. */
    await page.locator('#ab-convs').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await row('conversation:c24').click();
    await me.until('only its own', async () => (await page.locator('#ab-assets .ab-row').count()) === 2 && (await page.locator('#ab-only').getAttribute('aria-pressed')) === 'true');
    assert.equal(await page.locator('#ab-only-n').innerText(), '57 hidden');
    assert.equal(await page.locator('#access-board .ab-more:not([hidden])').count(), 0);
    /* Everything back: its column brought to its first linked one; the other, out of sight, said at the bottom edge. */
    await page.locator('#ab-only').click();
    await me.until('everything back', async () => (await page.locator('#ab-assets .ab-row').count()) === 36);
    const seen = (id) => page.evaluate((id) => { const e = document.querySelector(`#access-board .ab-row[data-id="${id}"]`); const r = e.getBoundingClientRect(); const l = e.closest('.ab-list').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }, id);
    await me.until('f01 in sight', async () => seen('folder:f01'));
    assert.equal(await seen('conversation:c24'), true);
    const down = page.locator('.ab-col[data-col="assets"] .ab-more-down');
    await me.until('the edge says one more', async () => (await down.isVisible()) && (await down.innerText()) === '1 more ↓');
    /* Its line ends on that badge, not off the screen. */
    const ends = await page.evaluate(() => {
        const box = document.getElementById('ab-board').getBoundingClientRect(); const d = document.querySelector('.ab-col[data-col="assets"] .ab-more-down').getBoundingClientRect();
        return [...document.querySelectorAll('#ab-wires path')].map((p) => { const m = p.getAttribute('d').match(/([\d.]+),([\d.]+)$/); return { x: +m[1] + box.left, y: +m[2] + box.top }; }).map((e) => Math.abs(e.y - (d.top + d.height / 2)) < 2 && Math.abs(e.x - d.left) < 2);
    });
    assert.ok(ends.includes(true), 'a line ends on the badge');
    /* The badge brings it. */
    await down.click();
    await me.until('f36 in sight', async () => seen('folder:f36'));
    await me.until('no badge left below', async () => !(await down.isVisible()));
    /* Escape: everything, nothing touched. */
    await page.keyboard.press('Escape');
    await me.until('let go', async () => (await page.locator('#ab-wires path').count()) === 0 && (await page.locator('#ab-only').isHidden()));
    const peak = await watch.stop();
    assert.ok(peak >= 1, 'the installs were seen');
    assert.ok(peak <= INSTALLS_AT_ONCE, `at most ${INSTALLS_AT_ONCE} installs at once (saw ${peak})`);
    assert.deepEqual(me.errors, []);
});
