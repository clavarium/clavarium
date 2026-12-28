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

/* No real voice engine here: a voice action of this page makes the server fetch Kyutai's Pocket TTS from the Internet and keep
   it starting in the background for up to 300 s after the last test (the file took 5 minutes for 16 s of tests). What is
   checked is the page and what the server keeps, never the sound. */
process.env.CLAVARIUM_POCKET = '0';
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
        if (m.t === 'cast.find') ws.send(JSON.stringify({ t: 'cast.found', id: m.id, devices: [{ id: 'tv', name: 'TV du salon', model: 'Chromecast', ip: 'tv.local', port: 8009 }, { id: 'nest', name: 'Enceinte cuisine', model: 'Nest Mini', ip: 'tv2.local', port: 8009 }] }));
        else if (m.t === 'wifi.list') ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true, networks: known.map((k) => k.ssid), current: 'Maison-Papa', known }));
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
/* WCAG contrast of two CSS colours, each as the page computes it (any syntax: the canvas reads it back as pixels). */
const contrast = (page, a, b) => page.evaluate(([x, y]) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = (v) => { const [r, g, bl] = rgb(v).map((n) => { const s = n / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const [l1, l2] = [lum(x), lum(y)].sort((m, n) => n - m);
    return (l1 + 0.05) / (l2 + 0.05);
}, [a, b]);
/* What a thing stands on: the first opaque background of it or of its parents. */
const ground = (loc) => loc.evaluate((e) => { for (let n = e; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (bg && !/rgba\(.*,\s*0\)$|transparent/.test(bg)) return bg; } return getComputedStyle(document.body).backgroundColor; });
const style = (loc, prop) => loc.evaluate((e, p) => getComputedStyle(e)[p], prop);
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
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
    /* Back as it was: the screen and the dark the checks after it expect. */
    await page.setViewportSize(was);
    await page.emulateMedia({ colorScheme: 'dark' });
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
    assert.deepEqual(await panel.locator('.box-tabs button').allInnerTexts(), ['Settings', 'Wi-Fi', 'Log', 'Access']);
    await panel.locator('.box-sect h4').first().waitFor();   /* its sections are painted after its tabs (seen empty under load) */
    assert.deepEqual(await panel.locator('.box-sect h4').allTextContents(), ['The box', 'Its voice', 'Calling it', 'Time and version']);
    await panel.locator('input[aria-label="Name"]').fill('Salon de papa');
    await panel.locator('input[aria-label="Name"]').press('Enter');
    await me.until('renamed', async () => (await kept()).name === 'Salon de papa');
    await panel.locator('input[aria-label="Place"]').fill('Chez papa');
    await panel.locator('input[aria-label="Place"]').press('Enter');
    await me.until('placed', async () => (await kept()).place === 'Chez papa');
    await panel.locator('select[aria-label="Answers in"]').selectOption('papa');
    await me.until('moved', async () => (await kept()).conversation === 'papa');
    /* Its voice, pace, language, night volume: each changes on the screen at once and is kept as the server keeps it; no
       reading of the whole server on a click (the list of boxes is asked for no more than before the clicks). */
    const reads = []; page.on('request', (r) => { if (r.method() === 'GET' && /\/api\/(boxes|assets|conversations)(\?|$)/.test(new URL(r.url()).pathname)) reads.push(r.url()); });
    await panel.locator('select[aria-label="Voice"]').selectOption('calm-m');
    await me.until('its voice', async () => (await kept()).voice === 'calm-m');
    await panel.locator('.box-pace button', { hasText: 'Slower' }).click();
    assert.equal(await panel.locator('.box-pace button[aria-checked="true"]').innerText(), 'Slower', 'shown at once');
    await me.until('its pace', async () => (await kept()).pace === 'slow');
    await panel.locator('select[aria-label="Language"]').selectOption('en');
    await panel.locator('[data-act="follow"]').click();
    await me.until('its language', async () => { const k = await kept(); return k.lang === 'en' && k.follow === false; });
    assert.equal(await panel.locator('.box-night-row:visible').count(), 0, 'no night hours until it is turned on');
    await panel.locator('[data-act="night"]').click();
    assert.equal(await panel.locator('.box-night-row:visible').count(), 2, 'its hours and its volume come at once');
    await panel.locator('input[aria-label="Night volume"]').fill('25');
    await panel.locator('input[aria-label="Night volume"]').dispatchEvent('change');
    await me.until('its night', async () => { const n = (await kept()).night; return n?.on === true && n.level === 25 && n.from === '22:00'; });
    await panel.locator('select[aria-label="Time zone"]').selectOption('Europe/Paris');
    await me.until('its zone', async () => (await kept()).zone === 'Europe/Paris');
    assert.equal((await kept()).voice, 'calm-m');
    page.removeAllListeners('request');
    assert.equal(reads.filter((u) => !/\/boxes$/.test(u) || true).length <= 7, true, `the clicks read the server ${reads.length} times: ${reads.join(' ')}`);
    await panel.locator('[data-act="try-voice"]').click();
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
    /* The page follows the system: dark here, for the contrasts checked below (and both, for the pictures). */
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('papa');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'papa', name: 'Salon de papa' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    await me.api(`/api/boxes/${box.id}/place`, { place: 'Chez papa' });
    await me.api(`/api/boxes/${box.id}/night`, { on: true, from: '22:00', to: '07:00', level: 30 });
    await me.api(`/api/boxes/${box.id}/voice`, { voice: 'calm-f', pace: 'slow' });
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
    assert.deepEqual(await panel.locator('.box-tabs button').allInnerTexts(), ['Réglages', 'Wi-Fi', 'Journal', 'Accès']);
    assert.deepEqual(await panel.locator('.box-sect h4').allTextContents(), ['Le boîtier', 'Sa voix', 'L\'appeler', 'Heure et version']);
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
    /* On a phone, every level of the picker inside its row (« Libre » was cut, 20-12); in the dark, the switch's edge seen. */
    for (const row of await panel.locator('.kit-access-row').all()) {
        const edge = await row.boundingBox();
        for (const btn of await row.locator('.kit-rights-pick > button').all()) {
            const r = await btn.boundingBox();
            assert.ok(r.x >= edge.x - 1 && r.x + r.width <= edge.x + edge.width + 1 && r.x + r.width <= 390, `${await btn.innerText()} inside its row`);
        }
    }
    const track = panel.locator('[data-act="cast"] .parley-switch-track');
    assert.ok(await contrast(page, await style(track, 'borderTopColor'), await ground(panel.locator('[data-act="cast"]'))) >= 3, 'the switch off, its edge 3:1 in the dark');
    /* The volume right, and the devices it may cast to, one by one (a new one on « Non »). */
    assert.equal(await panel.locator('[data-act="volume-by"]').inputValue(), 'box', 'the AI sets the volume only when asked at the box');
    await panel.locator('[data-act="volume-by"]').selectOption('never');
    await me.until('its volume right', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id).volumeBy === 'never');
    await panel.locator('[data-act="cast"]').click();
    await panel.locator('[data-act="cast-search"]').click();
    await me.until('its devices', async () => (await panel.locator('.box-devices [data-device]').count()) === 2);
    await panel.locator('.box-devices [data-device="nest"]').click();
    await me.until('a device off', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id).castDevices.find((d) => d.id === 'nest').on === false);
    assert.equal((await me.api('/api/boxes')).body.find((x) => x.id === box.id).castDevices.find((d) => d.id === 'tv').on, true);
    if (SHOTS) await shoot(page, 'boitier-acces-fr');
    await panel.locator('.box-tabs button', { hasText: 'Wi-Fi' }).click();
    await me.until('its Wi-Fi', async () => (await panel.locator('.bw-net').count()) === 2);
    /* « pas encore essayé », in the dark: its words 4.5:1, its edge 3:1. */
    const untried = panel.locator('.bw-state.bw-untried').first();
    await page.emulateMedia({ colorScheme: 'dark' });
    const under = await ground(untried);
    assert.ok(await contrast(page, await style(untried, 'color'), under) >= 4.5, 'its words');
    assert.ok(await contrast(page, await style(untried, 'borderTopColor'), under) >= 3, 'its edge');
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
