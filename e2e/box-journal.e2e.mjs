/* A VOICE BOX'S LOG TAB (#707): the lines the box sends (a simulated box that sends `log` after `hello` and answers a
   request), shown in fixed type on the box's page, asked again at Refresh, copied; empty with a box that sends none.
   French on a phone says no English. CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark),
   CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];

const LINES = [
    '[   0.4s] start 3: software restart, journal kept',
    '[   2.1s] hears « Maison-Papa » -52 dBm c6 2,4G',
    '[   2.1s] hears « Partage-Tel » -71 dBm c1 2,4G',
    '[   3.0s] knows: Maison-Papa, Partage-Tel; tries Maison-Papa first',
    '[   5.8s] Maison-Papa: handshake timeout, password refused? key=hunter22',
    '[   9.2s] Partage-Tel: network not found (beacon timeout) ' + 'x'.repeat(40),
    '[  12.3s] setup Wi-Fi closed: online',
    '[  12.9s] pairing: paired with Clavarium',
];
/* A box that sends its log after hello, and again (one more line) when asked. */
async function online(origin, key, { sends = true } = {}) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const asked = [];
    ws.asked = asked;
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data));
        if (m.t === 'log') {
            asked.push(m);
            if (sends) { ws.send(JSON.stringify({ t: 'log', id: m.id, lines: [...LINES, `[  ${20 + asked.length}.0s] asked ${asked.length} time(s)`] })); }
            ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: sends, ...(sends ? {} : { detail: 'unknown' }) }));
        } else if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
    });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.54', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    if (sends) ws.send(JSON.stringify({ t: 'log', lines: LINES.slice(0, 3) }));
    return ws;
}
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForTimeout(200);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize(was);
    await page.emulateMedia({ colorScheme: 'dark' });
};
async function openBox(me, id, tab) {
    const page = me.page;
    await me.nav('assets');
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    await panel.locator('.box-tabs button', { hasText: tab }).click();
    return panel;
}
/* Nothing runs off the screen sideways. */
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);

test('the Log tab: asked when it opens, the lines in fixed type and masked, Refresh asks again, Copy copies', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    const panel = await openBox(me, box.id, 'Log');
    await me.until('its lines', async () => (await panel.locator('.bj-lines').count()) === 1);
    assert.equal(ws.asked.length, 1, 'asked once, on opening the tab');
    const text = await panel.locator('.bj-lines').innerText();
    assert.match(text, /hears « Maison-Papa » -52 dBm c6 2,4G/);
    assert.match(text, /asked 1 time/);
    assert.ok(!text.includes('hunter22') && text.includes('key=***'), 'the value after key is hidden');
    assert.match(await panel.locator('.bj-lines').evaluate((e) => getComputedStyle(e).fontFamily), /mono|Menlo|Consolas/i);
    assert.deepEqual(await panel.locator('.bj-bar button').allInnerTexts(), ['Refresh', 'Copy']);
    assert.ok(await fits(page), 'nothing wider than the screen');
    await shoot(page, 'boitier-journal-lignes');
    /* Refresh: asked again, the new line added, none twice. */
    await panel.locator('[data-act="journal-refresh"]').click();
    await me.until('asked again', async () => ws.asked.length === 2 && (await panel.locator('.bj-lines').innerText()).includes('asked 2 time'));
    const again = (await panel.locator('.bj-lines').innerText()).split('\n');
    assert.equal(new Set(again).size, again.length, 'no line twice');
    assert.equal(again.length, LINES.length + 2);
    /* Copy. */
    await panel.locator('[data-act="journal-copy"]').click();
    await me.until('copied', async () => (await panel.locator('[data-act="journal-copy"]').innerText()) === 'Copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), again.join('\n'));
    /* Coming back to the tab asks again; the other tabs still work. */
    await panel.locator('.box-tabs button', { hasText: 'Wi-Fi' }).click();
    await panel.locator('.box-tabs button', { hasText: 'Log' }).click();
    await me.until('asked a third time', async () => ws.asked.length === 3);
    assert.deepEqual(me.errors, []);
});

test('the Log tab, empty: a box that sends nothing says why in one line; in French on a phone, no English, nothing wider than the screen', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('papa');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'papa', name: 'Salon de papa' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key, { sends: false }); t.after(() => ws.terminate());
    await page.reload();
    await me.until('in its conversation', async () => page.locator('#back').isVisible());
    await page.locator('#back').tap();
    await page.locator('#nav-assets').tap();
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${box.id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    assert.deepEqual(await panel.locator('.box-tabs button').allInnerTexts(), ['Réglages', 'Wi-Fi', 'Journal', 'Accès']);
    await panel.locator('.box-tabs button', { hasText: 'Journal' }).click();
    await me.until('its empty line', async () => (await panel.locator('.bj-empty').innerText().catch(() => '')).startsWith('Rien reçu'));
    assert.equal(await panel.locator('.bj-empty').innerText(), 'Rien reçu : boîtier à jour et connecté ?');
    assert.deepEqual(await panel.locator('.bj-bar button').allInnerTexts(), ['Actualiser', 'Copier']);
    assert.equal(await panel.locator('[data-act="journal-copy"]').isDisabled(), true, 'nothing to copy');
    assert.ok(await fits(page), 'nothing wider than the screen on a phone');
    await shoot(page, 'boitier-journal-vide-fr');
    assert.deepEqual(me.errors, []);
});

test('the Log tab, French on a phone, with lines: they wrap inside the screen', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('papa');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'papa', name: 'Salon de papa' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    await page.reload();
    await me.until('in its conversation', async () => page.locator('#back').isVisible());
    await page.locator('#back').tap();
    await page.locator('#nav-assets').tap();
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${box.id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    await panel.locator('.box-tabs button', { hasText: 'Journal' }).click();
    await me.until('its lines', async () => (await panel.locator('.bj-lines').count()) === 1);
    assert.ok(await fits(page), 'nothing wider than the screen on a phone');
    const pre = await panel.locator('.bj-lines').boundingBox();
    assert.ok(pre.x >= 0 && pre.x + pre.width <= 390, 'the lines inside the phone');
    assert.match(await panel.locator('.bj-note').innerText(), /jamais de mot de passe/);
    await shoot(page, 'boitier-journal-lignes-fr');
    assert.deepEqual(me.errors, []);
});
