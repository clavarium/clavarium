/* A VOICE BOX'S PROGRAM UPDATE (#708): the simulated box says its program (`firmware_state`, `rollback`); the server, which has a
   newer program in its folder, offers it by itself (automatic: the offer carries its size and sha256) and not in dev mode; the
   page shows the version and its state, the mode (a warning in plain sight in dev mode) and « back to the old program ».
   CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];
const programImage = (version) => { const b = Buffer.alloc(4096, 7); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const putProgram = (dir, version) => { const folder = join(dir, 'data', 'box-firmware'); mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'gambeli.bin'), programImage(version)); };

/* A box that says its program and answers any command; the `ota` it was offered are kept. */
async function online(origin, key, hello = {}) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.otas = [];
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data));
        if (m.t === 'ota') ws.otas.push(m);
        if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true }));
    });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.54', firmware_state: 'valid', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin', ...hello }));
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
            const warn = page.locator('.box-dev-warn');
            await ((await warn.isVisible()) ? warn : page.locator('[data-act="update-mode"]')).scrollIntoViewIfNeeded().catch(() => {});
            await page.evaluate(() => { const p = document.querySelector('#assets-detail'); if (p) p.scrollTop += 120; window.scrollBy(0, 120); });
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize(was);
    await page.emulateMedia({ colorScheme: 'dark' });
};
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);
async function setup(t, { phone = false, locale, program = '0.1.55', hello } = {}) {
    const b = await bench(t, { boxOrigin: 'https://clavarium.example.org' });
    if (program) putProgram(b.dir, program);
    const me = await b.person(phone ? { phone: true, locale } : {});
    const page = me.page;
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key, hello); t.after(() => ws.terminate());
    return { b, me, page, box, ws };
}
async function openSettings(me, page, id, phone) {
    if (phone) { await page.reload(); await me.until('in its conversation', async () => page.locator('#back').isVisible()); await page.locator('#back').tap(); await page.locator('#nav-assets').tap(); } else await me.nav('assets');
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    return panel;
}

test('automatic: offered the newer program with its size, shown valid; dev mode: warning in plain sight, nothing offered again', { skip: SKIP }, async (t) => {
    const { me, page, box, ws, b } = await setup(t);
    await me.until('offered by itself', async () => ws.otas.length === 1);
    assert.equal(ws.otas[0].size, 4096); assert.match(ws.otas[0].sha256, /^[0-9a-f]{64}$/);
    assert.match(ws.otas[0].url, /^https:\/\/clavarium\.example\.org\/c\/api\/box\/firmware\/[\w-]+\.bin$/);
    const panel = await openSettings(me, page, box.id);
    assert.equal(await panel.locator('.box-version').first().innerText(), '0.1.54');
    assert.match(await panel.locator('.box-sect', { hasText: 'Program update' }).innerText(), /Valid/);
    assert.equal(await panel.locator('[data-act="update-mode"]').inputValue(), 'auto', 'automatic by default');
    assert.equal(await panel.locator('.box-dev-warn').isVisible(), false, 'no warning in automatic');
    assert.ok(await fits(page));
    await shoot(page, 'boitier-maj-auto');
    await panel.locator('[data-act="update-mode"]').selectOption('dev');
    await me.until('the warning', async () => panel.locator('.box-dev-warn').isVisible());
    assert.equal(await panel.locator('.box-dev-warn').innerText(), 'Dev mode: an AI may install its program');
    assert.equal((await me.api('/api/boxes')).body.find((x) => x.id === box.id).updateMode, 'dev', 'kept by the server');
    assert.ok(await fits(page));
    await shoot(page, 'boitier-maj-dev');
    /* It comes back (a newer program is there, still): nothing offered in dev mode. */
    const again = await online(b.origin, box.key); t.after(() => again.terminate());
    await page.waitForTimeout(1500);
    assert.equal(again.otas.length, 0, 'not in dev mode');
    await panel.locator('[data-act="update-mode"]').selectOption('auto');
    await page.waitForTimeout(500);
    assert.equal(again.otas.length, 0, 'back to automatic: one offer in ten minutes, one was made a moment ago');
    assert.deepEqual(me.errors, []);
});

test('a program on trial, and one that went back to the old: said on the page, not offered again', { skip: SKIP }, async (t) => {
    const { me, page, box, ws, b } = await setup(t, { hello: { firmware: '0.1.53', firmware_state: 'trial' }, program: '0.1.54' });
    await me.until('its state', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id)?.firmwareState === 'trial');
    await page.waitForTimeout(500);
    assert.equal(ws.otas.length, 0, 'not offered one while it tries one');
    ws.send(JSON.stringify({ t: 'firmware', version: '0.1.53', state: 'valid' }));
    await me.until('valid', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id)?.firmwareState === 'valid');
    const back = await online(b.origin, box.key, { firmware: '0.1.53', rollback: '0.1.54: 3 minutes without Clavarium' }); t.after(() => back.terminate());
    await me.until('gone back', async () => (await me.api('/api/boxes')).body.find((x) => x.id === box.id)?.rollback?.version === '0.1.54');
    await page.waitForTimeout(500);
    assert.equal(back.otas.length, 0, '0.1.54 gone back from: not offered again');
    const panel = await openSettings(me, page, box.id);
    const row = panel.locator('.box-rollback');
    assert.match(await row.innerText(), /Back to the old program/);
    assert.match(await row.innerText(), /0\.1\.54/);
    assert.match(await row.innerText(), /3 minutes without Clavarium/);
    await shoot(page, 'boitier-maj-retour');
    assert.deepEqual(me.errors, []);
});

test('in French on a phone: the mode, the warning and the state, nothing wider than the screen', { skip: SKIP }, async (t) => {
    const { me, page, box } = await setup(t, { phone: true, locale: 'fr-FR', hello: { firmware_state: 'trial', rollback: '0.1.53: crash' }, program: null });
    const panel = await openSettings(me, page, box.id, true);
    const sect = panel.locator('.box-sect', { hasText: 'Mise à jour du programme' });
    await sect.scrollIntoViewIfNeeded();
    assert.match(await sect.innerText(), /À l'essai/);
    assert.match(await sect.innerText(), /Retour à l'ancien programme/);
    await panel.locator('[data-act="update-mode"]').selectOption('dev');
    await me.until('the warning', async () => panel.locator('.box-dev-warn').isVisible());
    assert.equal(await panel.locator('.box-dev-warn').innerText(), 'Mode dev : une IA peut installer son programme');
    assert.ok(await fits(page), 'nothing wider than the screen on a phone');
    const warn = await panel.locator('.box-dev-warn').boundingBox();
    assert.ok(warn.x >= 0 && warn.x + warn.width <= 390, 'the warning inside the phone');
    await shoot(page, 'boitier-maj-fr');
    assert.deepEqual(me.errors, []);
});
