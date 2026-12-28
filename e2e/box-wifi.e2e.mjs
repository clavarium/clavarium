/* A VOICE BOX'S WI-FI, IN ASSETS (#673, 19-12): its page has two tabs, « Settings » and « Wi-Fi »; the Wi-Fi tab lists
   the networks it knows with their state, adds one for later (the one a ninth replaces said first), forgets one (asked
   in place, never the one in use), and, the box offline, shows the list read last with « Plug in by USB ». A box played
   here over its own link (the protocol's frames). And the new box: plugged, then named last. CLAVARIUM_SHOTS: a folder
   for its pictures (phone 390, tablet 820, desktop 1280; light and dark; French). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SHOT_TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';

/* A box on its link: hello, then what it answers. Its list as the firmware keeps it (newest first). */
async function playBox(t, origin, key, { firmware = '0.1.54', known }) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    /* Closed with the test: an open link would keep the test's process alive. */
    t.after(() => ws.terminate());
    const sent = [];
    const current = () => known.find((k) => k.state === 'works')?.ssid ?? '';
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data)); sent.push(m);
        const answer = (o) => ws.send(JSON.stringify({ ...o, id: m.id }));
        if (m.t === 'wifi.list') answer({ t: 'ack', ok: true, networks: known.map((k) => k.ssid), current: current(), known });
        if (m.t === 'wifi.add') {
            let replaced = '';
            if (known.length >= 8) { const i = known.map((k, n) => [k, n]).reverse().find(([k]) => k.state !== 'untried' && k.ssid !== current())?.[1] ?? known.length - 1; replaced = known[i].ssid; known.splice(i, 1); }
            known.unshift({ ssid: m.ssid, state: 'untried' });
            answer({ t: 'ack', ok: true, ...(replaced ? { replaced } : {}) });
        }
        if (m.t === 'wifi.forget') { const i = known.findIndex((k) => k.ssid === m.ssid); if (i >= 0) known.splice(i, 1); answer({ t: 'ack', ok: true }); }
        if (m.t === 'wifi.scan') answer({ t: 'wifi.scan.result', networks: [{ ssid: 'Livebox-7A21', rssi: -48, secure: true }, { ssid: 'Freebox-Voisins', rssi: -66, secure: true }, { ssid: 'SFR WiFi Mobile', rssi: -82, secure: false }] });
    });
    ws.send(JSON.stringify({ t: 'hello', firmware, capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return { ws, sent };
}
const EIGHT = [['Livebox-7A21', 'works'], ['Bureau-Invites', 'refused'], ['Maison-Papa', 'works'], ['Partage-Tel', 'works'], ['Freebox-Mamie', 'untried'], ['Camping-Wifi', 'works'], ['Gite-Lac', 'untried'], ['SFR-Cuisine', 'untried']].map(([ssid, state]) => ({ ssid, state }));

async function openBoxWifi(who, boxId, { phone = false } = {}) {
    const page = who.page;
    if (phone) { await who.fromTheOne(); await page.locator('#nav-assets').tap(); } else await page.locator('#nav-assets').click();
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${boxId.slice(0, 8)}"]`);
    await who.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const tab = page.locator('#assets-detail .as-tabs button', { hasText: 'Wi-Fi' });
    await who.until('its Wi-Fi tab', async () => (await tab.count()) === 1);
    await tab.click();
    await who.until('its Wi-Fi drawn', async () => (await page.locator('.box-wifi-tab').count()) === 1);
}
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(150);
        await page.screenshot({ path: join(SHOTS, `${name}-${scheme}${SHOT_TAG}.png`), fullPage: true });
    }
};
/* For pictures: the page follows the device's light or dark (its own choice is dark by default). */
const followSystem = async (page) => { if (!SHOTS) return; await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } }); await page.reload(); };
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];

test('its Wi-Fi tab: its networks and their state, one added for later (the one replaced said first), one forgotten; offline, the list kept and the cable', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await followSystem(page);
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const known = structuredClone(EIGHT);
    const link = await playBox(t, b.origin, box.key, { known });
    await openBoxWifi(me, box.id);
    const tab = page.locator('.box-wifi-tab');
    await me.until('its 8 networks', async () => (await tab.locator('.bw-known .bw-net').count()) === 8);
    assert.equal((await tab.locator('.bw-head h4').innerText()).trim().toLowerCase(), 'its wi-fi · 8 of 8');
    assert.equal(await tab.locator('.bw-net[data-ssid="Livebox-7A21"] .bw-state').innerText(), 'in use');
    assert.equal(await tab.locator('.bw-net[data-ssid="Bureau-Invites"] .bw-state').innerText(), 'password refused');
    assert.equal(await tab.locator('.bw-net[data-ssid="Gite-Lac"] .bw-state').innerText(), 'not tried yet');
    assert.equal(await tab.locator('.bw-net[data-ssid="Livebox-7A21"] .bw-x').count(), 0, 'never the one in use');
    assert.equal(await tab.locator('.bw-net[data-ssid="Bureau-Invites"] .bw-fix').count(), 1, 'a refused one: fix its password');
    assert.equal(await tab.locator('.bw-mention').innerText(), 'Like an Internet box: whoever holds it can read its passwords.');
    if (SHOTS) for (const [screen, size] of SIZES) { await page.setViewportSize(size); await shoot(page, `boitier-wifi-liste-${screen}`); }
    await page.setViewportSize({ width: 1200, height: 760 });
    /* Added for later: the ninth one's victim said before Add. */
    await tab.locator('button[data-act="add"]').click();
    await tab.locator('.bw-add input').first().fill('Wifi-Papa-5G');
    await tab.locator('.bw-add .bw-pw input').fill('motdepasse12');
    await me.until('the one it replaces, said', async () => (await tab.locator('.bw-goes').isVisible()) && (await tab.locator('.bw-goes').innerText()).includes('Camping-Wifi'));
    if (SHOTS) for (const [screen, size] of SIZES) { await page.setViewportSize(size); await shoot(page, `boitier-wifi-ajout-${screen}`); }
    await page.setViewportSize({ width: 1200, height: 760 });
    await tab.locator('.bw-add button[type=submit]').click();
    await me.until('added, first, not tried yet', async () => (await tab.locator('.bw-net').first().getAttribute('data-ssid')) === 'Wifi-Papa-5G');
    assert.match(await tab.locator('.bw-said').innerText(), /Wifi-Papa-5G added, Camping-Wifi replaced/);
    assert.equal(await tab.locator('.bw-net[data-ssid="Camping-Wifi"]').count(), 0);
    const add = link.sent.find((m) => m.t === 'wifi.add');
    assert.deepEqual([add.ssid, add.password], ['Wifi-Papa-5G', 'motdepasse12']);
    /* Forgotten: asked in place, then gone. */
    await tab.locator('.bw-net[data-ssid="Maison-Papa"] .bw-x').click();
    await me.until('asked', async () => (await tab.locator('.bw-confirm').count()) === 1);
    assert.match(await tab.locator('.bw-confirm').innerText(), /Forget « Maison-Papa »/);
    await tab.locator('.bw-confirm button.danger').click();
    await me.until('gone', async () => (await tab.locator('.bw-net[data-ssid="Maison-Papa"]').count()) === 0);
    /* Scanned: what it hears, one chosen asks its password. */
    await tab.locator('details.bw-expert > summary').click();
    await tab.locator('button[data-act="scan"]').click();
    await me.until('heard', async () => (await tab.locator('.bw-heard .bw-pick').count()) === 3);
    await tab.locator('.bw-heard .bw-pick', { hasText: 'Freebox-Voisins' }).click();
    await me.until('its password asked', async () => (await tab.locator('.bw-join .bw-pw input').count()) === 1);
    /* Offline: the list read last, read only; the cable. */
    link.ws.close();
    await me.until('offline on the server', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id)?.online === false);
    await page.locator('#assets-detail .as-tabs button', { hasText: 'Settings' }).click();
    await page.locator('#assets-detail .as-tabs button', { hasText: 'Wi-Fi' }).click();
    await me.until('offline: the cable offered', async () => (await tab.locator('button[data-act="usb"]').count()) === 1);
    assert.equal(await tab.locator('.bw-known .bw-net').count(), 7, 'the list kept');
    assert.equal(await tab.locator('.bw-x, .bw-fix, button[data-act="add"], button[data-act="scan"]').count(), 0, 'read only');
    assert.equal(await tab.locator('button[data-act="usb"]').innerText(), 'Plug in by USB');
    if (SHOTS) for (const [screen, size] of SIZES) { await page.setViewportSize(size); await shoot(page, `boitier-wifi-hors-ligne-${screen}`); }
    assert.deepEqual(me.errors, []);
});

/* THE INTERMITTENT (#741, found 23-12): a repaint of the page -- any change that Assets hears of, which a loaded machine delays to
   the worst moment -- put the form back empty, and « Add » then sent a name and a password of nothing. What is typed stays. */
test('the Wi-Fi form keeps what is typed, and where the cursor is, through a repaint of the page', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const link = await playBox(t, b.origin, box.key, { known: structuredClone(EIGHT).slice(0, 3) });
    await openBoxWifi(me, box.id);
    const tab = page.locator('.box-wifi-tab');
    await me.until('its networks', async () => (await tab.locator('.bw-known .bw-net').count()) === 3);
    await tab.locator('button[data-act="add"]').click();
    await tab.locator('.bw-add input').first().fill('Wifi-Papa-5G');
    await tab.locator('.bw-add .bw-pw input').fill('motdepasse12');
    const repaint = () => page.evaluate(() => document.getElementById('assets-search').dispatchEvent(new Event('input', { bubbles: true })));
    for (let i = 0; i < 3; i++) {
        const before = await tab.elementHandle();
        await repaint();
        await me.until('the page drawn again', async () => (await before.evaluate((n) => !n.isConnected)) === true);
        await me.until('the form back', async () => (await tab.locator('.bw-add').count()) === 1);
    }
    assert.equal(await tab.locator('.bw-add input').first().inputValue(), 'Wifi-Papa-5G', 'the name is still there');
    assert.equal(await tab.locator('.bw-add .bw-pw input').inputValue(), 'motdepasse12', 'the password is still there');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.bw-pw') !== null), true, 'the cursor is still in the password');
    await tab.locator('.bw-add button[type=submit]').click();
    await me.until('added, first', async () => (await tab.locator('.bw-net').first().getAttribute('data-ssid')) === 'Wifi-Papa-5G');
    const add = link.sent.find((m) => m.t === 'wifi.add');
    assert.deepEqual([add.ssid, add.password], ['Wifi-Papa-5G', 'motdepasse12']);
    assert.deepEqual(me.errors, []);
});

test('an older box: no « Add a Wi-Fi not here », « update the box » said instead', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.50' })).body;
    await playBox(t, b.origin, box.key, { firmware: '0.1.50', known: [{ ssid: 'Livebox-7A21', state: 'works' }] });
    await openBoxWifi(me, box.id);
    const tab = me.page.locator('.box-wifi-tab');
    await me.until('its list', async () => (await tab.locator('.bw-net').count()) === 1);
    assert.equal(await tab.locator('button[data-act="add"]').count(), 0);
    assert.equal(await tab.locator('.bw-update').innerText(), 'Wi-Fi not here: update the box');
    assert.deepEqual(me.errors, []);
});

test('in French, on a phone: its words, and an iPhone is told plainly that no cable works there', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon de papa' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const link = await playBox(t, b.origin, box.key, { known: [{ ssid: 'Livebox-7A21', state: 'works' }, { ssid: 'Partage-Tel', state: 'works' }, { ssid: 'Maison-Papa', state: 'refused' }] });
    /* The list read once online (waited for, not a fixed pause: a loaded machine is slow), then the box gone: an iPhone has neither serial nor USB. */
    await me.until('the list read', async () => ((await me.api(`/api/boxes/${box.id}/wifi-known`, {})).body.known || []).length > 0);
    link.ws.close();
    await page.addInitScript(() => { try { delete Navigator.prototype.serial; delete Navigator.prototype.usb; } catch { /* */ } });
    if (SHOTS) await page.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.reload();
    await openBoxWifi(me, box.id, { phone: true });
    const tab = page.locator('.box-wifi-tab');
    await me.until('offline, said', async () => (await tab.locator('.bw-offline').count()) === 1);
    assert.match(await tab.locator('.bw-mention').innerText(), /^Comme une box Internet\s:\squi l.a en main peut lire ses mots de passe\.$/);
    assert.equal(await tab.locator('button[data-act="usb"]').innerText(), 'Brancher en USB');
    assert.equal(await tab.locator('button[data-act="usb"]').isDisabled(), true);
    assert.match(await tab.locator('.bw-limit').innerText(), /iPhone et iPad, impossible par câble/);
    assert.equal(await tab.locator('.bw-net[data-ssid="Maison-Papa"] .bw-state').innerText(), 'mot de passe refusé');
    if (SHOTS) await shoot(page, 'boitier-wifi-iphone-phone');
    assert.deepEqual(me.errors, []);
});

test('a new voice box: where, plugged (no program kept here: said), without a cable through its own Wi-Fi, then named last', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await followSystem(page);
    await me.create('home');
    await page.locator('#nav-assets').click();
    await page.locator('#assets-new').click();
    await page.locator('.as-kinds button[data-kind="box"]').click();
    await page.locator('.bo-sheet [data-act="expert"]').click();
    await me.until('where', async () => page.locator('#box-conversation').isVisible());
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').click();
    await me.until('plugged', async () => page.locator('.box-step[data-step="plug"]').isVisible());
    assert.equal(await page.locator('.box-step[data-step="plug"] .box-title').innerText(), 'Plug the box into this device.');
    await me.until('no program here: said', async () => page.locator('#box-program-none').isVisible());
    assert.equal(await page.locator('#box-program').isVisible(), false);
    if (SHOTS) for (const [screen, size] of SIZES) { await page.setViewportSize(size); await shoot(page, `boitier-ajout-brancher-${screen}`); }
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.locator('#box-to-wifi').click();
    await me.until('its Wi-Fi by cable', async () => page.locator('#box-cable-go').isVisible());
    await page.locator('#box-cable-none').click();
    await me.until('through its own Wi-Fi', async () => page.locator('#box-pair-done').isVisible());
    await page.locator('#box-pair-done').click();
    await me.until('a code', async () => ((await page.locator('#box-code-shown').textContent()) ?? '').length > 0);
    const made = await me.api('/c/api/box/pair', { code: await page.locator('#box-code-shown').textContent(), firmware: '0.1.54' });
    assert.equal(made.status, 200);
    await me.until('it answers: named last', async () => page.locator('.box-step[data-step="name"]').isVisible(), 30_000);
    await page.locator('#box-rooms button', { hasText: 'Kitchen' }).click();
    assert.equal(await page.locator('#box-room').inputValue(), 'Kitchen');
    if (SHOTS) for (const [screen, size] of SIZES) { await page.setViewportSize(size); await shoot(page, `boitier-ajout-nommer-${screen}`); }
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.locator('#box-save').click();
    await me.until('made', async () => (await page.locator('.kit-na-made').count()) === 1);
    assert.equal((await me.api('/api/boxes')).body.find((x) => x.id === made.body.id).name, 'Kitchen');
    assert.deepEqual(me.errors, []);
});
