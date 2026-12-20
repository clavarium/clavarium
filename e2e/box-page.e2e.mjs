/* A VOICE BOX'S PAGE (#673/#683, 20-12, the owner's choice): Assets › the box, three tabs -- Settings (name, place, where it
   answers, volume, hearing it better at home; « Advanced » one tap: tests, kept sounds, restart, remove), Wi-Fi, Access.
   What is changed there is what the server keeps; a French page says no English. CLAVARIUM_SHOTS: its pictures (phone
   390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];

async function online(origin, key) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const known = [{ ssid: 'Maison-Papa', state: 'works' }, { ssid: 'Partage-Tel', state: 'untried' }];
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data));
        if (m.t === 'wifi.list') ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true, networks: known.map((k) => k.ssid), current: 'Maison-Papa', known }));
        else if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
    });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.54', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return ws;
}
async function openPage(who, id) {
    const page = who.page;
    await who.nav('assets');
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${id.slice(0, 8)}"]`);
    await who.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    await who.until('its settings', async () => (await page.locator('#assets-detail .box-settings').count()) === 1);
}
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        /* Its whole page: the window made as tall as what scrolls inside it. */
        const more = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 0).map((e) => e.scrollHeight - e.clientHeight)));
        await page.setViewportSize({ width: size.width, height: size.height + more });
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForTimeout(150);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize({ width: 1200, height: 760 });
};

test('its page: three tabs; name, place, where it answers, volume and hearing it better changed there, as the server keeps them; removed from Advanced', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('home'); await me.create('papa');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    const kept = async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id);
    await openPage(me, box.id);
    const panel = page.locator('#assets-detail');
    assert.deepEqual(await panel.locator('.box-tabs button').allInnerTexts(), ['Settings', 'Wi-Fi', 'Access']);
    assert.deepEqual(await panel.locator('.box-sect h4').allTextContents(), ['The box', 'Its voice', 'Calling it']);
    await panel.locator('input[aria-label="Name"]').fill('Salon de papa');
    await panel.locator('input[aria-label="Name"]').press('Enter');
    await me.until('renamed', async () => (await kept()).name === 'Salon de papa');
    await panel.locator('input[aria-label="Place"]').fill('Chez papa');
    await panel.locator('input[aria-label="Place"]').press('Enter');
    await me.until('placed', async () => (await kept()).place === 'Chez papa');
    await panel.locator('select[aria-label="Answers in"]').selectOption('papa');
    await me.until('moved', async () => (await kept()).conversation === 'papa');
    await panel.locator('input[aria-label="Volume"]').fill('40');
    await panel.locator('input[aria-label="Volume"]').dispatchEvent('change');
    await me.until('its volume', async () => (await kept()).volume === 40);
    await panel.locator('[data-act="learn"]').click();
    await me.until('it learns', async () => (await me.api(`/api/boxes/${box.id}/wake`)).body.mode === 'learn');
    await shoot(page, 'boitier-reglages');
    /* Advanced: one tap; the tests, restart and remove there. */
    await panel.locator('.box-adv summary').click();
    for (const word of ['Test the sound', 'Test the microphone', 'Restart', 'Remove…']) assert.equal(await panel.locator('.box-adv button', { hasText: word }).count(), 1, word);
    await shoot(page, 'boitier-avance');
    await panel.locator('.box-adv [data-act="remove"]').click();
    await panel.locator('.box-adv .kit-confirm button.danger, .box-adv .callout button.danger').first().click();
    await me.until('removed', async () => !(await kept()));
    assert.deepEqual(me.errors, []);
});

test('in French on a phone: its page says no English; Access says what its AI may do', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    if (SHOTS) { await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } }); await page.reload(); }
    await me.create('papa');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'papa', name: 'Salon de papa' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    await me.api(`/api/boxes/${box.id}/place`, { place: 'Chez papa' });
    /* Opened in its one conversation: back to the list (its ‹), then Assets. */
    await page.reload();
    await me.until('in its conversation', async () => page.locator('#back').isVisible());
    await page.locator('#back').tap();
    await me.until('its bar', async () => page.locator('#nav-assets').isVisible());
    await page.locator('#nav-assets').tap();
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${box.id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    assert.deepEqual(await panel.locator('.box-tabs button').allInnerTexts(), ['Réglages', 'Wi-Fi', 'Accès']);
    assert.deepEqual(await panel.locator('.box-sect h4').allTextContents(), ['Le boîtier', 'Sa voix', 'L’appeler'.replace('’', '\'')]);
    await panel.locator('.box-adv summary').click();
    const english = /\b(Voice box|Settings|Rename|Remove|Test the|Speaks in|Can cast|Volume of|online|offline|Wake word|Learns from home|Advanced|Restart|Name|Place)\b/;
    const text = await panel.innerText();
    assert.doesNotMatch(text, english, text);
    assert.equal(await panel.locator('.box-adv button', { hasText: 'Tester le son' }).count(), 1);
    await panel.locator('.box-adv summary').click();
    if (SHOTS) { await shoot(page, 'boitier-reglages-fr'); await panel.locator('.box-adv summary').click(); await shoot(page, 'boitier-avance-fr'); }
    await panel.locator('.box-tabs button', { hasText: 'Accès' }).click();
    await me.until('its Access', async () => (await panel.locator('[data-act="cast"]').count()) === 1);
    assert.match(await panel.innerText(), /Ce que l.IA de « papa » peut faire/i);
    assert.match(await panel.innerText(), /Montrer et jouer ailleurs/);
    assert.doesNotMatch(await panel.innerText(), /\bvoicebox\b|\blive\b/);
    if (SHOTS) await shoot(page, 'boitier-acces-fr');
    await panel.locator('.box-tabs button', { hasText: 'Wi-Fi' }).click();
    await me.until('its Wi-Fi', async () => (await panel.locator('.bw-net').count()) === 2);
    if (SHOTS) await shoot(page, 'boitier-wifi-fr');
    /* Accès › Boîtiers vocaux: one line, opening this page. */
    await page.locator('#nav-access').tap();
    await page.locator('#map-boxes').tap();
    await me.until('its line', async () => (await page.locator('#box-list .box-link').count()) === 1);
    assert.match(await page.locator('#box-list .box-link').innerText(), /Salon de papa · Chez papa\s+En ligne · papa/);
    if (SHOTS) await shoot(page, 'boitier-liste-fr');
    await page.locator('#box-list .box-link').tap();
    await me.until('its page again', async () => (await page.locator('#assets-detail .box-tabs').count()) === 1);
    assert.deepEqual(me.errors, []);
});
