import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { bench, SKIP } from './bench.mjs';

/* A device paired by the API, as a phone that scanned the code would be. */
async function pairDevice(me, origin, grants, label) {
    const shared = (await me.api('/api/shares', { grants, label })).body;
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const r = await fetch(`${origin}/c/api/pair`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ code: new URL(shared.url).hash.slice(1), key: publicKey.export({ format: 'jwk' }), label }) });
    assert.equal(r.status, 201);
}
test('three places at the bottom left -- Assets, Access, Settings; Access is people, conversations and assets, a device among the people with its card; Export and Import are in Settings; a conversation opens its own Assets; old addresses lead to their place; Back walks them', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('garden');
    await me.api('/api/resources', { name: 'seeds' });
    await pairDevice(me, b.origin, [{ asset: 'folder:seeds', rights: 'r' }], 'Kitchen tablet');
    /* On a wide screen the list above is the menu: the bar holds the places of the whole. */
    /* Home (the desk) is a place too since 0.2.477. */
    assert.deepEqual(await page.locator('#nav button:visible').allInnerTexts(), ['Home', 'Assets', 'Access', 'Settings']);
    const navBox = await page.locator('#nav').boundingBox(); const listBox = await page.locator('#list').boundingBox();
    assert.ok(navBox.x < 5 && navBox.y >= listBox.y + listBox.height - 1, 'under the list, bottom left');
    for (const id of ['#links-open', '#assets-open', '#sharing-open', '#settings-open', '#access-tabs', '#tab-devices']) assert.equal(await page.locator(id).count(), 0, `${id} is gone`);
    /* Access: people, conversations, assets (#506); a device among the people, its card; a new device starts there. */
    await page.locator('#nav-access').click();
    assert.equal(await page.locator('#nav-access').getAttribute('aria-current'), 'page');
    await me.until('Access is drawn', async () => (await page.locator('#access-board .ab-row[data-id="conversation:garden"]').count()) === 1 && (await page.locator('#access-board .ab-row[data-id="folder:seeds"]').count()) === 1);
    assert.equal(await page.locator('#map-new-device').isVisible(), true);
    assert.equal(await page.locator('#flows-export').isVisible(), false, 'Export is in Settings now');
    const card = await me.openDevice('Kitchen tablet');
    assert.deepEqual(await card.locator('.kit-aspanel-foot button').allInnerTexts(), ['+ Give more', 'Rename', 'Revoke device']);
    assert.equal(await card.locator('.given-row').count(), 1, 'what it has');
    assert.equal(await page.locator('#map-mode').isVisible(), false, 'no Flows on this page');
    assert.equal(await page.locator('#ab-wires path').count(), 1, 'a line only for what is touched: the device\'s own, to seeds');
    await page.locator('#access-close').click();
    await me.until('Access is closed, and its address with it', async () => !(await page.locator('#access').isVisible()) && new URL(page.url()).searchParams.get('open') === null);
    /* Assets, a place of its own, with its address. Access folded the list (14-11): it is opened first. */
    await me.nav('assets');
    await me.until('the Assets place', async () => (await page.locator('#assets').isVisible()) && /open=assets/.test(page.url()));
    await page.locator('#assets-rows .as-row[data-asset="folder:seeds"]').click();
    await me.until('seeds, opened', async () => /a=folder%3Aseeds/.test(page.url()));
    await me.leaveAssets();
    /* Export and Import: in Settings. */
    await me.nav('settings');
    await me.chapter('s-backup');
    for (const id of ['#flows-export', '#flows-import']) assert.equal(await page.locator(id).isVisible(), true, id);
    await page.locator('#settings-close').click();
    /* From a conversation: its own Assets, and « Give… » -- the one picker (07-11: Settings › Access is one line to it). */
    await page.locator('#view-assets').click();
    await me.until('its own Assets', async () => (await page.locator('#cassets').isVisible()) && (await page.locator('#view-assets').getAttribute('aria-pressed')) === 'true');
    await page.locator('#cassets-attach').click();
    await me.until('the picker', async () => page.locator('#cassets-detail .kit-aspick').isVisible());
    assert.equal(await page.locator('#access-assets-here').count(), 0, 'one way to give');
    assert.equal(await page.locator('#cassets-detail .kit-aspick .kit-newasset .as-kinds button').count(), 12, 'or a new one, of every kind (a voice box, a device, an MCP server, a machine, a browser too)');
    await page.locator('#cassets-detail .kit-aspick-row[data-name="seeds"]').click();
    await page.locator('#cassets-detail .kit-aspick-give .kit-aspick-go').click();
    await me.until('seeds is read by garden', async () => (await me.api('/api/conversations')).body[0].resources.some((r) => r.name === 'seeds' && r.access === 'read'));
    /* Share with a device: the map, on this conversation (its Settings). */
    await page.locator('#folders').click();
    await me.chapter('sharing');
    await page.locator('#access-devices-here').click();
    await me.until('Access, on garden', async () => (await page.locator('#ab-detail').isVisible()) && /garden/.test(await page.locator('#ab-detail h3').first().innerText()) && (await page.locator('#access-board .ab-row.ab-on[data-id="conversation:garden"]').count()) === 1);
    /* The addresses of the screens that came before lead to their place; Settings has its own. */
    for (const [old, where, flows] of [['links', 'access', false], ['who-gets-what', 'access', false], ['flows', 'access', true], ['sharing', 'access', false], ['devices', 'access', false], ['assets', 'assets', false]]) {
        await page.goto(`${b.origin}/?c=garden&open=${old}`);
        await me.until(`?open=${old} opens ${where}`, async () => page.locator(`#${where}`).isVisible());
        if (where === 'access') assert.equal(await page.locator('#flows').isVisible(), flows, `${old}: flows or map`);
    }
    await page.goto(`${b.origin}/?open=settings`);
    await me.until('settings', async () => page.locator('#settings').isVisible());
    assert.equal(await page.locator('#nav-settings').getAttribute('aria-current'), 'page');
    /* A conversation touched in the list: Settings gives way to it. The list then folds out of its way
       (foldOnOpen): its row is marked, though no longer on screen -- read by its text, not as seen.
       Folded by the last place opened (kept on this device), the list is opened first. */
    await me.unfold();
    await page.locator('#items .item', { hasText: 'garden' }).click();
    await me.until('settings gave way to garden', async () => !(await page.locator('#settings').isVisible()) && (await page.locator('#list .item[aria-current=true]').textContent()).includes('garden'));
    assert.deepEqual(me.errors, []);
});

test('on a phone: the list first, a bar along the bottom with its items, Access on the whole screen, one column at a time, a touched one rises from the bottom with its chain and its detail', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true });
    const page = me.page;
    await me.create('garden');
    await me.api('/api/resources', { name: 'seeds' });
    await me.api('/api/conversations/garden/resources', { resource: 'seeds', access: 'write' });
    await page.locator('#back').click();
    await me.until('the list', async () => page.locator('#list').isVisible());
    /* The bar: fixed along the bottom, the three items with an icon and a word, each a fingertip high. */
    const bar = await page.locator('#nav').boundingBox();
    const height = page.viewportSize().height;
    assert.ok(Math.abs(bar.y + bar.height - height) <= 1, `at the very bottom (${bar.y + bar.height} of ${height})`);
    assert.ok(bar.width >= page.viewportSize().width - 1, 'across the screen');
    const items = page.locator('#nav button');
    assert.equal(await items.count(), 5);
    for (let i = 0; i < 5; i += 1) {
        const item = items.nth(i);
        assert.equal(await item.locator('svg').count(), 1, 'an icon');
        assert.ok((await item.boundingBox()).height >= 44, 'a fingertip high');
    }
    assert.deepEqual(await items.allInnerTexts(), ['Conversations', 'Home', 'Assets', 'Access', 'Settings']);
    /* Inside a conversation the bar gives its room to the terminal; back on the list, it is there again. */
    await page.locator('#items .item', { hasText: 'garden' }).click();
    await me.until('the conversation', async () => (await me.state()) === 'live');
    assert.equal(await page.locator('#nav').isVisible(), false);
    await page.locator('#back').click();
    await me.until('the bar again', async () => page.locator('#nav').isVisible());
    /* Access, the whole screen: no bar of a conversation over it. */
    await page.locator('#nav-access').click();
    await me.until('Access', async () => page.locator('#access').isVisible());
    assert.equal(await page.locator('#room > header').isVisible(), false);
    assert.equal(await page.locator('#nav').isVisible(), true);
    /* One column at a time; a conversation touched: from the bottom, its chain (seeds after it), then its detail. */
    await page.locator('#ab-tabs [data-col="convs"]').click();
    assert.equal(await page.locator('#access-board .ab-row[data-id="folder:seeds"]').isVisible(), false, 'its assets in their own tab');
    await page.locator('#access-board .ab-row[data-id="conversation:garden"]').click();
    await me.until('the sheet rises', async () => (await page.locator('#ab-detail.ab-open').isVisible()) && (await page.locator('#ab-detail .ab-uses').count()) === 1);
    assert.deepEqual((await page.locator('#ab-chain .ab-pill').allInnerTexts()).slice(-2), ['garden', 'seeds'], 'its people, then it, then its assets');
    assert.match(await page.locator('#ab-detail .ab-uses').innerText(), /seeds\s*Write/i);
    await me.until('risen', async () => { const sheet = await page.locator('#ab-detail').boundingBox(); return Math.abs(sheet.y + sheet.height - height) <= 1; });
    /* Back puts it away. */
    await page.goBack();
    await me.until('the sheet goes', async () => !(await page.locator('#ab-detail.ab-open').count()) && await page.locator('#access-board').isVisible());
    /* Settings, then the list again, from the bar. */
    await page.locator('#nav-settings').click();
    await me.until('settings', async () => page.locator('#settings').isVisible());
    await page.locator('#nav-conversations').click();
    await me.until('the list', async () => (await page.locator('#list').isVisible()) && !(await page.locator('#settings').isVisible()));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(me.errors, []);
});
