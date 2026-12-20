/* THE WI-FI STEP OF « ADD A VOICE BOX », case by case (21-12): after the password, each thing that can go wrong says
   its own short line, and what to do. A box played IN THE PAGE over a fake serial port (the protocol's own frames,
   Tether's improv.js): a wrong password (ERR_CONNECT), no 2.4 GHz network heard, silence (at the code, at the join),
   a refused pairing code, and all well. CLAVARIUM_SHOTS: a folder for the pictures (phone 390, French); the tag in
   CLAVARIUM_SHOT_TAG. The 60 s of the join are the page's clock moved on, not waited for. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SHOT_TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}${SHOT_TAG}.png`) });
};
const NETWORKS = [{ ssid: 'Livebox-7A21', rssi: -48, secure: true }, { ssid: 'Freebox-Voisins', rssi: -66, secure: true }];

/* The box on its cable, in the page: `mode` says what it does to the Wi-Fi (join) and to the code (0xC0). */
const fakeCable = (cfg) => {
    const enc = new TextEncoder();
    let improv; let rd; let push;
    const load = async () => { improv ??= await import('/vendor/tether/improv.js'); rd ??= improv.reader(); return improv; };
    window.__got = [];
    const say = (bytes) => push(bytes);
    const resultOf = (I, cmd, strings) => { const body = []; for (const s of strings) { const b = enc.encode(s); body.push(b.length, ...b); } return I.packet(I.TYPE.RESULT, Uint8Array.from([cmd, body.length, ...body])); };
    const port = {
        readable: new ReadableStream({ start(c) { push = (b) => c.enqueue(b); } }),
        writable: new WritableStream({ async write(bytes) {
            const I = await load();
            for (const p of rd.push(bytes)) {
                const { cmd, strings } = I.result(p.data);
                window.__got.push({ cmd, strings });
                if (cmd === 4 && cfg.mode !== 'silent-scan') { for (const n of cfg.networks) say(resultOf(I, cmd, [n.ssid, String(n.rssi), n.secure ? 'YES' : 'NO'])); say(resultOf(I, cmd, [])); }
                if (cmd === 0xc0 && cfg.mode !== 'silent-code') say(resultOf(I, cmd, []));
                if (cmd === 1) {
                    say(I.packet(I.TYPE.STATE, Uint8Array.from([I.STATE.PROVISIONING])));
                    if (cfg.mode === 'badpass') say(I.packet(I.TYPE.ERROR, Uint8Array.from([I.ERROR.CONNECT])));
                    if (cfg.mode === 'pairing') say(I.packet(I.TYPE.ERROR, Uint8Array.from([I.ERROR.PAIRING])));
                    if (cfg.mode === 'ok') say(I.packet(I.TYPE.STATE, Uint8Array.from([I.STATE.PROVISIONED])));
                }
            }
        } }),
        open: async () => {},
        close: async () => {},
    };
    Object.defineProperty(Navigator.prototype, 'serial', { configurable: true, get: () => ({ requestPort: async () => port }) });
};

/* The wizard, at its Wi-Fi step, on a phone, in French, the box plugged. */
async function toWifi(t, mode, networks = NETWORKS) {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await page.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.addInitScript(fakeCable, { mode, networks });
    await page.route('**/api/boxes/firmware-about', (r) => r.fulfill({ json: { present: true, version: '0.1.54' } }));
    await page.reload();
    await me.create('home');
    await page.locator('#back').tap(); await page.locator('#nav-assets').tap();
    await page.locator('#assets-new').click();
    await page.locator('.as-kinds button[data-kind="box"]').click();
    await me.until('where', async () => page.locator('#box-conversation').isVisible());
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').tap();
    await me.until('plugged', async () => page.locator('#box-to-wifi').isVisible());
    await page.locator('#box-to-wifi').tap();
    await page.locator('#box-cable-go').tap();
    return { b, me, page };
}
const choose = async (me, page, name, password = 'motdepasse12') => {
    await me.until('a network to choose', async () => (await page.locator('#box-cable .bw-pick', { hasText: name }).count()) === 1);
    await page.locator('#box-cable .bw-pick', { hasText: name }).tap();
    await page.locator('#box-cable .bw-join .bw-pw input').fill(password);
};
const said = (page) => page.locator('#box-cable p.error, #box-cable p.hint').allInnerTexts();
const alert = async (me, page) => { await me.until('a refusal said', async () => (await page.locator('#box-cable p.error').count()) === 1); return (await page.locator('#box-cable p.error').innerText()).trim(); };

test('(a) a wrong password: the box says so, and the line says what to do', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'badpass');
    await choose(me, page, 'Livebox-7A21', 'pasbon-12345');
    await shoot(page, 'a-mot-de-passe-faux-avant-envoi');
    await page.locator('#box-cable .bw-join button[type=submit]').tap();
    const line = await alert(me, page);
    await shoot(page, 'a-mot-de-passe-faux');
    assert.equal(line, 'Mot de passe refusé : vérifiez-le et réessayez');
    assert.equal(await page.locator('#box-cable .bw-join .bw-pw input').count(), 1, 'the password asked again, on the same network');
    assert.deepEqual(me.errors, []);
});

test('(b) no 2.4 GHz network heard: a line under the list says what the box sees', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'ok', []);
    await me.until('the list, empty', async () => (await page.locator('#box-cable .bw-heard').count()) === 1);
    await shoot(page, 'b-aucun-reseau');
    assert.equal((await page.locator('#box-cable .bw-heard').innerText()).trim().split('\n')[0], 'Aucun Wi-Fi entendu');
    assert.equal((await page.locator('#box-cable .bw-24').innerText()).trim(), 'Le boîtier ne voit que les Wi-Fi 2,4 GHz');
    assert.deepEqual(me.errors, []);
});

test('(b2) a network missing from a list: the same line is under it', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'ok');
    await me.until('a list', async () => (await page.locator('#box-cable .bw-pick').count()) === 2);
    await shoot(page, 'b2-reseau-absent');
    assert.equal((await page.locator('#box-cable .bw-24').innerText()).trim(), 'Le boîtier ne voit que les Wi-Fi 2,4 GHz');
    assert.deepEqual(me.errors, []);
});

test('(c) the box does not answer at the code (8 s): plugged in and in range', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'silent-code');
    await choose(me, page, 'Livebox-7A21');
    await page.clock.install();
    await page.locator('#box-cable .bw-join button[type=submit]').tap();
    await me.until('it tries', async () => (await said(page)).some((s) => /se connecte/.test(s)));
    await page.clock.fastForward(9000);
    const line = await alert(me, page);
    await shoot(page, 'c-silence-au-code');
    assert.equal(line, 'Le boîtier ne répond plus : branché, à portée ?');
    assert.deepEqual(me.errors, []);
});

test('(c2) the box says nothing for the whole minute of the join: two gestures, try again or check the password', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'silent-join');
    await choose(me, page, 'Livebox-7A21');
    await page.clock.install();
    await page.locator('#box-cable .bw-join button[type=submit]').tap();
    await me.until('it tries', async () => (await page.locator('#box-cable p.hint', { hasText: 'se connecte' }).count()) === 1);
    await me.until('the join was sent', async () => (await page.evaluate(() => window.__got.some((g) => g.cmd === 1))));
    await page.clock.fastForward(61000);
    const line = await alert(me, page);
    await shoot(page, 'c2-silence-a-la-connexion');
    assert.equal(line, 'Rien reçu : réessayez ou revoyez le mot de passe');
    assert.equal(await page.locator('#box-cable .bw-join .bw-pw input').count(), 1, 'both gestures at hand: the password field, Connect');
    assert.deepEqual(me.errors, []);
});

test('(d) the pairing code refused: said as before', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'pairing');
    await choose(me, page, 'Livebox-7A21');
    await page.locator('#box-cable .bw-join button[type=submit]').tap();
    const line = await alert(me, page);
    await shoot(page, 'd-code-refuse');
    assert.equal(line, 'Code refusé : réessayez');
    assert.deepEqual(me.errors, []);
});

test('(e) all well: connected, waiting for it to show up, then it is named', { skip: SKIP }, async (t) => {
    const { me, page } = await toWifi(t, 'ok');
    await choose(me, page, 'Livebox-7A21');
    await page.locator('#box-cable .bw-join button[type=submit]').tap();
    await me.until('connected', async () => (await said(page)).some((s) => /Connecté/.test(s)));
    await shoot(page, 'e-tout-va-bien');
    const got = await page.evaluate(() => window.__got);
    const code = got.find((g) => g.cmd === 0xc0).strings[2];
    assert.ok(code, 'the code was given to the box');
    assert.equal((await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).status, 200);
    await page.locator('.box-step[data-step="name"]').waitFor({ state: 'visible', timeout: 30_000 });
    await shoot(page, 'e-tout-va-bien-nommer');
    assert.deepEqual(me.errors, []);
});
