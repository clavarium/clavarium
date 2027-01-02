/* THE VOICE BOX IN ONE STEP (23-12, card #735; mockup boitier-une-etape 2312f): one sheet in Assets that changes state,
   ONE main button a state, no question asked (the conversation is the one of departure, the name a default one, the
   program the one of Settings), five errors with one phrase and one button each, the restart said normal, a box online
   changing its Wi-Fi with no cable, a box offline with one button, the same sheet as a card for the AI's request.
   The box is played IN THE PAGE over a fake serial port (the protocol's own frames); Tether's writing is a stand-in that
   says its lines as the real one does. CLAVARIUM_SHOTS: a folder for the pictures; the tag in CLAVARIUM_SHOT_TAG. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createHash } from 'node:crypto';
import { bench, SKIP, openView, hasView } from './bench.mjs';
/* THE ONE TAP ON THE AI'S REQUEST needs the Tether that lends its port (0.1.12: ui/usb-port.js). With the Tether the beta pins
   (0.1.11) the tests of that way (42, 60, 61, 63, 63b) are not registered, and (60-old) says what the page really does there:
   the old way, the card keeps its button. */
const LENDS = existsSync(fileURLToPath(new URL('../node_modules/clavarium-tether/ui/usb-port.js', import.meta.url)));
const lending = (name, options, fn) => { if (LENDS) test(name, options, fn); };
import { fullImage, FULL_SIZE } from '../test/fixtures/box-image.mjs';
import { demandeView } from '../server/demandes.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SHOT_TAG = process.env.CLAVARIUM_SHOT_TAG ?? '-2312g';
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}${SHOT_TAG}.png`) });
};
const NETWORKS = [{ ssid: 'Maison', rssi: -48, secure: true }, { ssid: 'Freebox-4F2A', rssi: -62, secure: true }, { ssid: 'Voisin', rssi: -80, secure: true }];

/* In the page: the box on its cable (`window.__cfg` says what it does, read at each use), Tether's writing (a stand-in
   module that draws its lines in the root it is given, as the real one: `.tether-flash-line`). */
const fakeCable = () => {
    const enc = new TextEncoder();
    let improv; let rd; let push;
    window.__cfg = { mode: 'ok', networks: [], ports: true };
    window.__got = [];
    window.__io = { open: 0, close: 0, invalid: 0, isOpen: false };
    const load = async () => { improv ??= await import('/vendor/tether/improv.js'); rd ??= improv.reader(); return improv; };
    const resultOf = (I, cmd, strings) => { const body = []; for (const s of strings) { const b = enc.encode(s); body.push(b.length, ...b); } return I.packet(I.TYPE.RESULT, Uint8Array.from([cmd, body.length, ...body])); };
    const make = () => {
        const port = {
            getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
            readable: null,
            writable: null,
            mk: () => new WritableStream({ async write(bytes) {
                const I = await load();
                for (const p of rd.push(bytes)) {
                    const { cmd, strings } = I.result(p.data);
                    window.__got.push({ cmd, strings });
                    const cfg = window.__cfg;
                    /* Its own restart (0xC6): it wakes a box that stayed silent -- unless this one is an older program that does not know it. */
                    if (cmd === 0xc6 && !cfg.noRestart) { window.__restarted = (window.__restarted ?? 0) + 1; window.__bootAt = 0; push(resultOf(I, cmd, ['restarting'])); continue; }
                    if (window.__bootAt && Date.now() < window.__bootAt) continue;   /* still starting: what is sent is lost */
                    if (cmd === 4 && cfg.silentScans > 0) { cfg.silentScans--; continue; }
                    if (cmd === 4 && cfg.emptyScans > 0) { cfg.emptyScans--; push(resultOf(I, cmd, [])); continue; }
                    if (cmd === 4) { for (const n of cfg.networks) push(resultOf(I, cmd, [n.ssid, String(n.rssi), n.secure ? 'YES' : 'NO'])); push(resultOf(I, cmd, [])); }
                    if (cmd === 0xc0) push(resultOf(I, cmd, []));
                    if (cmd === 0xc4) push(resultOf(I, cmd, [cfg.whoId ?? '', cfg.whoFirmware ?? '0.1.60', cfg.whoRoom ?? '', window.__joined ? (cfg.whoWifiAfter ?? cfg.whoWifi ?? 'no network') : (cfg.whoWifi ?? 'no network')]));
                    if (cmd === 1 && cfg.mode === 'drop') { window.__joined = true; try { window.__end(); } catch { /* closed */ } continue; }
                    if (cmd === 1) {
                        push(I.packet(I.TYPE.STATE, Uint8Array.from([I.STATE.PROVISIONING])));
                        if (cfg.mode === 'badpass') push(I.packet(I.TYPE.ERROR, Uint8Array.from([I.ERROR.CONNECT])));
                        if (cfg.mode === 'pairing') push(I.packet(I.TYPE.ERROR, Uint8Array.from([I.ERROR.PAIRING])));
                        if (cfg.mode === 'ok' || cfg.mode === 'never') push(I.packet(I.TYPE.STATE, Uint8Array.from([I.STATE.PROVISIONED])));
                        /* 'silent': it says "provisioning" and never more; 'late': the answer comes after `lateMs` */
                        if (cfg.mode === 'late') { const say = push; setTimeout(() => say(I.packet(I.TYPE.STATE, Uint8Array.from([I.STATE.PROVISIONED]))), cfg.lateMs ?? 4000); }
                    }
                }
            } }),
            /* As a real port: each opening gives the page new streams, and they are null again once it is closed. */
            open: async () => {
                const io = window.__io;
                if (window.__cfg.busy) throw Object.assign(new Error('Failed to execute open on SerialPort: Failed to open serial port.'), { name: 'NetworkError' });
                /* strict: a port opens once, closes only when no stream of it is held (as the browser's own) */
                if (window.__cfg.strict && io.isOpen) { io.invalid++; throw Object.assign(new Error('Failed to execute open on SerialPort: The port is already open.'), { name: 'InvalidStateError' }); }
                io.open++; io.isOpen = true;
                port.writable = port.mk();
                port.readable = new ReadableStream({ start(c) { push = (b) => c.enqueue(b); window.__end = () => c.close(); if ((window.__cfg.failOpens ?? []).includes(io.open)) { setTimeout(() => { try { c.error(Object.assign(new Error('transferIn on USBDevice: A transfer error has occurred.'), { name: 'NetworkError' })); } catch { /* closed */ } }, 150); } else if (window.__cfg.journal) setTimeout(() => { try { c.enqueue(new TextEncoder().encode('boot: ok\r\nwifi: online\r\n')); } catch { /* closed */ } }, 100); } });
            },
            close: async () => {
                const io = window.__io;
                /* As a real port: closing one that is not open is refused (InvalidStateError), and counts for nothing. */
                if (!io.isOpen) throw Object.assign(new Error('The port is already closed.'), { name: 'InvalidStateError' });
                if (window.__cfg.strict && (port.readable?.locked || port.writable?.locked)) throw new TypeError('Failed to execute close on SerialPort: a stream is locked.');
                io.close++; io.isOpen = false; port.readable = null; port.writable = null;
            },
        };
        return port;
    };
    const port = make();
    Object.defineProperty(Navigator.prototype, 'serial', { configurable: true, get: () => ({ requestPort: async () => { window.__asked = (window.__asked || 0) + 1; if (window.__cfg.slowList) await new Promise((r) => setTimeout(r, window.__cfg.slowList)); if (window.__cfg.refuse) throw Object.assign(new Error('No port selected by the user.'), { name: 'NotFoundError' }); window.__granted = true; return port; }, getPorts: async () => (window.__cfg.ports || window.__granted ? [port] : []) }) });
    window.__boxTiming = { settleMs: 0, pollMs: 300, pairMs: 4000, joinMs: 3000, findMs: 2000, tryMs: 300, retryMs: 100, legMs: 2500, verifyMs: 200, verifyTries: 3, verifyTotalMs: 6000, verifyEveryMs: 300 };
};
const WRITING = `
export async function run(args, { root, words, image, port: lent }) {
    const w = (k, v = {}) => String(words[k] ?? k).replace(/\\{(\\w+)\\}/g, (m, x) => v[x] ?? m);
    const wrap = document.createElement('div'); const line = document.createElement('p'); line.className = 'tether-flash-line'; wrap.append(line); root.replaceChildren(wrap);
    const mode = window.__cfg.flash ?? 'ok';
    window.__flashed = { args, image: image ? (await image()).length : 0, lent: lent !== undefined };
    /* As Tether's writing: a port lent is taken as it is (none: "absent"), else the person chooses in the browser's list. */
    if (lent !== undefined) { const got = typeof lent === 'function' ? await lent() : await lent; if (!got) return { ok: false, kind: 'absent', text: 'absent: no device is plugged in' }; }
    else { line.textContent = w('choose-port'); await navigator.serial.requestPort().catch(() => { throw Object.assign(new Error('no device was chosen'), { name: 'NotFoundError' }); }); }
    await new Promise((r) => setTimeout(r, 30));
    if (mode === 'notfound') return { ok: false, text: 'no device was chosen' };
    line.textContent = w('connect');
    await new Promise((r) => setTimeout(r, 30));
    window.__flashCount = (window.__flashCount ?? 0) + 1;
    if (mode === 'steps') { line.textContent = w('flash', { pct: 20 }); await new Promise((r) => setTimeout(r, 400)); line.textContent = w('flash', { pct: 60 }); await new Promise((r) => setTimeout(r, 1000)); }
    if (mode === 'verify') { line.textContent = w('flash', { pct: 80 }); await new Promise((r) => setTimeout(r, 200)); line.textContent = w('flash', { pct: 99 }); await new Promise((r) => setTimeout(r, window.__cfg.verifyMs ?? 2500)); }
    line.textContent = w('flash', { pct: 46 });
    if (mode === 'hold') await new Promise((r) => { window.__release = r; });
    if (mode === 'write') return { ok: false, text: 'Failed to write at 0x10000: lost connection' };
    line.textContent = w('flash', { pct: 100 });
    line.textContent = w('restart');
    window.__bootAt = Date.now() + (window.__cfg.bootMs ?? 0);
    await new Promise((r) => setTimeout(r, 30));
    return { ok: true, text: 'flashed' };
}`;

const SIZES = { phone: { width: 390, height: 800 }, tablet: { width: 820, height: 1000 }, desktop: { width: 1280, height: 800 } };
async function rig(t, { size = 'phone', theme = 'light', locale = 'fr-FR' } = {}) {
    const b = await bench(t);
    const me = await b.person({ locale, context: await b.browser.newContext({ viewport: SIZES[size], locale, hasTouch: size === 'phone' }) });
    const page = me.page;
    await page.addInitScript((theme) => { try { localStorage.setItem('clavarium-theme', theme); } catch { /* */ } }, theme);
    await page.addInitScript(fakeCable);
    await page.route('**/vendor/tether/device-flash.js', (r) => r.fulfill({ contentType: 'text/javascript', body: WRITING }));
    await page.route('**/api/boxes/firmware-about*', (r) => r.fulfill({ json: { present: true, name: 'Gambeli', version: '0.1.60', source: 'github' } }));
    await page.reload();
    await me.create('home');
    const kept = {};
    const set = (cfg) => { Object.assign(kept, cfg); return page.evaluate((c) => Object.assign(window.__cfg, c), cfg); };
    const sheet = () => page.locator('.bo-sheet');
    const open = async () => {
        if (await page.locator('#back').isVisible()) await page.locator('#back').click();
        await page.locator('#nav-assets').click();
        if (!(await page.locator('#assets-new').isVisible()) && (await page.locator('#assets-detail .as-back').count())) await page.locator('#assets-detail .as-back').first().click();
        await page.locator('#assets-new').click();
        await page.locator('.as-kinds button[data-kind="box"]').click();
        await sheet().waitFor({ state: 'visible' });
    };
    const state = () => sheet().getAttribute('data-state');
    const at = (want) => me.until(`state ${want}`, async () => (await sheet().count()) === 1 && (await state()) === want);
    const main = () => sheet().locator('.bo-main:visible');
    const again = async () => { await page.reload(); await page.evaluate((c) => Object.assign(window.__cfg, c), kept); await open(); };
    return { b, me, page, set, kept, sheet, open, state, at, main, again };
}
const pair = async (r) => {
    await r.me.until('the code was given to the box', async () => r.page.evaluate(() => window.__got.some((g) => g.cmd === 0xc0)));
    const got = await r.page.evaluate(() => window.__got);
    const code = got.find((g) => g.cmd === 0xc0).strings[2];
    assert.ok(code, 'the code was given to the box');
    assert.equal((await r.me.api('/c/api/box/pair', { code, firmware: '0.1.60' })).status, 200);
};
/* After the writing: "Installed" (the port untouched), then the Wi-Fi as a step of its own, started by a tap (26-12). */
const tapWifi = async (r) => { await r.at('done'); await r.sheet().locator('[data-act="wifi"]').click(); };
/* After the box is found: its name first (Continue), the Wi-Fi last -- or already there (a way back from an error); from "Installed", the tap first. */
const toWifi = async (r) => {
    await r.me.until('« Installed », its name or its Wi-Fi', async () => ['done', 'name', 'wifi'].includes(await r.state()));
    if ((await r.state()) === 'done') await r.sheet().locator('[data-act="wifi"]').click();
    await r.me.until('its name or its Wi-Fi', async () => ['name', 'wifi'].includes(await r.state()));
    if ((await r.state()) === 'name') await r.sheet().locator('[data-act="name-next"]').click();
    await r.at('wifi');
};
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
const gauge = (r) => r.sheet().locator('.bo-gauge b').evaluateAll((bs) => bs.map((b) => Math.round(parseFloat(b.style.width))));

test('(1) ready: the sheet of the new box, one button, nothing asked', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.open();
    await r.at('ready');
    assert.equal(await r.main().count(), 1, 'one main button');
    assert.equal(await text(r.main()), 'Installer');
    assert.equal(await r.page.locator('#box-conversation').isVisible(), false, 'no conversation asked');
    assert.equal(await r.page.locator('#box-room').isVisible(), false, 'no name asked');
    assert.match(await text(r.sheet().locator('.bo-small')), /Programme : Gambeli 0\.1\.60/);
    assert.equal(await r.sheet().locator('[data-act="expert"]').count(), 1, 'the old step by step stays at hand');
    await shoot(r.page, 'pc-1-pret');
    assert.deepEqual(r.me.errors, []);
});

test('(2) the whole way: installing, Wi-Fi, the restart said normal, online -- the box of the conversation of departure, a default name', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'hold', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await r.at('run');
    await r.me.until('writing at 46', async () => (await gauge(r)).join() === '100,46,0,0'.replace('100', '100'));
    assert.deepEqual(await gauge(r), [100, 46, 0, 0], 'four segments: connection done, writing under way');
    assert.equal(await r.sheet().locator('.bo-main').count(), 0, 'no button while it writes');
    assert.match(await text(r.sheet().locator('.bo-keep')), /câble et la page/i);
    assert.match(await text(r.sheet().locator('.bo-gline')), /Écriture/);
    const written = await text(r.sheet().locator('.bo-left'));
    assert.match(written, /^\d{1,3} ?%$/, 'the writing says how far it is, in percent, never in seconds');
    await r.page.setViewportSize({ width: 330, height: 800 });
    const dotsFit = await r.page.evaluate(() => { const ol = document.querySelector('.bo-dots'); const o = ol.getBoundingClientRect(); return [...ol.children].every((li) => { const b = li.getBoundingClientRect(); return b.right <= o.right + 1 && b.height < 30; }); });
    assert.equal(dotsFit, true, 'on a narrow phone the four steps each stay on one line, none cut off');
    await r.page.setViewportSize(SIZES.phone);
    await shoot(r.page, 'pc-2-installation');
    await r.page.evaluate(() => window.__release());
    await toWifi(r);
    assert.equal(await r.page.evaluate(() => window.__flashed.args.wifi), false, 'the writing alone: its Wi-Fi is chosen here');
    assert.equal(await r.sheet().locator('.bo-net').count(), 3, 'the list arrives by itself');
    assert.equal(await text(r.sheet().locator('.bo-count')), '3 réseaux trouvés', 'the list received is said, with its count');
    assert.equal(await text(r.sheet().locator('.bo-head .kit-chip')), 'Wi-Fi à choisir');
    await shoot(r.page, 'pc-3-wifi');
    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
    assert.equal(await r.sheet().locator('.bo-pick .bo-chosen', { hasText: 'Maison' }).count(), 1, 'the network touched rises to the top with its password');
    assert.equal(await r.main().count(), 1, 'one main button: Connecter');
    assert.equal(await text(r.main()), 'Connecter');
    assert.equal(await r.main().isDisabled(), true, 'Connecter waits for a password of 8 characters');
    assert.match(await text(r.sheet().locator('.bo-pick')), /Il ne va que dans le boîtier/);
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await shoot(r.page, 'pc-3b-wifi-choisi');
    await r.main().click();
    await r.at('join');
    assert.match(await text(r.sheet().locator('h3')), /redémarre, patientez/);
    assert.match(await text(r.sheet().locator('.bo-keep')), /normal/);
    assert.equal(await r.sheet().locator('.bo-err, [data-kind]').count(), 0, 'the restart is no error');
    await shoot(r.page, 'pc-4-connexion');
    await pair(r);
    await r.at('done');
    assert.equal(await text(r.sheet().locator('h3')), 'Le boîtier est en ligne');
    assert.equal(await r.main().count(), 1);
    assert.equal(await text(r.main()), 'Terminé');
    await shoot(r.page, 'pc-5-en-ligne');
    const boxes = await r.page.evaluate(async () => (await fetch('/api/boxes')).json());
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].conversation, 'home', 'attached to the conversation it was asked from');
    assert.equal(boxes[0].name, 'Boîtier', 'a default name');
    const got = await r.page.evaluate(() => window.__got);
    assert.deepEqual(got.find((g) => g.cmd === 0xc0).strings.slice(0, 2), [await r.page.evaluate(() => location.origin), ''], 'its room empty at the pairing');
    assert.ok(got.some((g) => g.cmd === 1 && g.strings[0] === 'Maison' && g.strings[1] === 'motdepasse12'));
    assert.deepEqual(r.me.errors, []);
});

test('(3) the writing ends at « Installé »: the port is not asked for nor opened; one button for the Wi-Fi, one to stop', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS });
    await r.open();
    await r.main().click();
    await r.at('done');
    await r.page.waitForTimeout(1200);
    assert.equal(await r.state(), 'done', 'it stays there by itself');
    assert.deepEqual(await r.page.evaluate(() => ({ asked: window.__asked ?? 0, ...window.__io })), { asked: 0, open: 0, close: 0, invalid: 0, isOpen: false }, 'no port asked, none opened');
    assert.equal(await text(r.sheet().locator('h3')), 'Le boîtier est installé');
    assert.equal(await text(r.sheet().locator('.bo-head .kit-chip')), 'Installé');
    assert.equal(await text(r.sheet().locator('[data-act="wifi"]')), 'Régler le Wi-Fi');
    assert.equal(await text(r.sheet().locator('[data-act="finish"]')), 'Terminé');
    assert.equal(await r.sheet().locator('.bo-main:visible').count(), 1, 'one main button: the Wi-Fi');
    assert.equal(await text(r.sheet().locator('.bo-dots li.now')), 'Nommer', 'the way is not at its end');
    await shoot(r.page, 'pc-3-installe');
    await r.sheet().locator('[data-act="wifi"]').click();
    await r.at('name');
    assert.equal(await r.page.evaluate(() => window.__asked ?? 0), 0, 'the port the browser kept opens by itself: no list again (one authorization)');
    await r.sheet().locator('[data-act="name-next"]').click();
    await r.me.until('the list', async () => (await r.sheet().locator('.bo-net').count()) === 3);
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1, 'nothing written again');
    assert.deepEqual(r.me.errors, []);
});

test('(4) five errors, one phrase and one button each; details for the expert', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    const expect = async (kind, title, button) => {
        await r.at('err');
        assert.equal(await r.sheet().getAttribute('data-kind'), kind);
        assert.equal(await text(r.sheet().locator('h3')), title);
        assert.equal(await r.sheet().locator('.bo-lead').count(), 1, 'one phrase');
        assert.equal(await r.main().count(), 1, 'one button');
        assert.equal(await text(r.main()), button);
        assert.equal(await r.sheet().locator('details.bo-more').count(), 1, 'Détails for the expert');
        await shoot(r.page, `pc-6-erreur-${kind}`);
    };
    /* 1. not found, then the same button finds it */
    await r.set({ flash: 'notfound', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await expect('notfound', 'Boîtier non trouvé', 'Réessayer');
    await r.set({ flash: 'ok' });
    await r.main().click();
    await toWifi(r);
    /* 2. writing interrupted */
    await r.set({ flash: 'write' });
    await r.again();
    await r.main().click();
    await expect('write', 'Écriture interrompue', 'Réessayer');
    /* 3. 2.4 GHz: no network heard */
    await r.set({ flash: 'ok', networks: [] });
    await r.again();
    await r.main().click();
    await tapWifi(r);
    await expect('wifi', 'Liste reçue : aucun réseau', 'Chercher encore');
    await r.set({ networks: NETWORKS });
    await r.main().click();
    await toWifi(r);
    /* 4. password refused: back on the same network, the password kept */
    await r.set({ mode: 'badpass' });
    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
    await r.sheet().locator('.bo-pick input').fill('pasbon-12345');
    await r.main().click();
    await expect('password', 'Mot de passe refusé', 'Réessayer');
    await r.main().click();
    await toWifi(r);
    assert.equal(await r.sheet().locator('.bo-pick input').inputValue(), 'pasbon-12345', 'the password is kept');
    /* 5. not online yet: it restarted, never paired */
    await r.set({ mode: 'never' });
    await r.main().click();
    await r.at('join');
    await expect('online', 'Pas encore en ligne', 'Réessayer');
    assert.deepEqual(r.me.errors, []);
});

test('(5) no cable (iPhone, iPad): the same sheet, one button, then the box page', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.page.addInitScript(() => { try { delete Navigator.prototype.serial; delete Navigator.prototype.usb; } catch { /* */ } });
    await r.page.reload();
    await r.open();
    await r.main().click();
    await r.at('ios');
    assert.match(await text(r.sheet()), /Gambeli/);
    assert.equal(await r.main().count(), 1);
    assert.equal(await text(r.main()), 'C\'est fait');
    await shoot(r.page, 'pc-7-ios');
    await r.main().click();
    await r.at('ios-page');
    await r.me.until('its page', async () => (await r.sheet().locator('a.bo-link').count()) === 1);
    assert.equal(await text(r.sheet().locator('a.bo-link')), 'Ouvrir la page');
    const code = (await r.sheet().locator('details.bo-more').textContent()).match(/Code : (\w{4}-\w{4})/)?.[1];
    assert.ok(code, 'its code, in the details');
    assert.equal((await r.me.api('/c/api/box/pair', { code, firmware: '0.1.60' })).status, 200);
    await r.at('done');
    assert.deepEqual(r.me.errors, []);
});

/* A FILE THE AI SENDS (card #734): its card first -- name, size, sum, version, box, one line, Refuse / Write. Nothing is written
   before Write; a file that is no image is refused, the AI told in one sentence. `bytes`: what job-file gives. */
const sumOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function aiFile(t, { bytes = fullImage({ version: '0.1.60' }), file = 'gambeli-0.1.60-full.bin', declared, wifi = true, windowFirst = false, ...look } = {}) {
    const r = await rig(t, look);
    const done = [];
    const job = { id: 'job-1', agent: 'conversation:home', verb: 'device.flash', module: 'device-flash.js', args: { name: 'Salon', image: { bytes: bytes.length, sha256: declared ?? sumOf(bytes) }, ...(file ? { file } : {}), pair: true, room: 'Salon', wifi } };
    await r.page.route('**/api/tether', async (route) => { try { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, jobs: done.length ? [] : [job] } }); } catch { /* a page of an earlier case, its browser closing: no answer wanted (24-12) */ } });
    await r.page.route('**/api/tether/job-file', (route) => route.fulfill({ json: { image: bytes.toString('base64') } }));
    await r.page.route('**/api/tether/job-done', (route) => { done.push(route.request().postDataJSON()); route.fulfill({ json: { ok: true } }); });
    await r.page.reload();
    await r.set({ networks: NETWORKS });
    if (windowFirst) { await r.page.waitForFunction(() => Boolean(window.__usbWin)); await r.page.evaluate(() => window.__usbWin.start(15)); }
    const show = async () => {
        await openView(r.page, 'assets');
        await r.me.until('the request is among its assets', async () => (await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1);
        await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').click();
        await r.me.until('the card', async () => (await r.page.locator('.bo-sheet').count()) === 1);
    };
    await show();
    const flashed = () => r.page.evaluate(() => window.__flashed ?? null);
    const fact = (k) => text(r.sheet().locator(`[data-fact="${k}"]`));
    return { ...r, done, job, show, flashed, fact };
}

test('(6) the AI sends a file: its card says the file, the size, the sum, the version, the box -- nothing is written yet', { skip: SKIP }, async (t) => {
    const bytes = fullImage({ version: '0.1.60' });
    const r = await aiFile(t, { bytes });
    await r.at('review');
    assert.equal(await r.fact('name'), 'Fichier gambeli-0.1.60-full.bin');
    assert.equal(await r.fact('size'), 'Taille 8,1 Mo');
    assert.match(await r.fact('sum'), new RegExp(`^Somme sha256 ${sumOf(bytes).slice(0, 8)}…${sumOf(bytes).slice(-8)}$`));
    assert.equal(await r.fact('version'), 'Version 0.1.60');
    assert.equal(await r.fact('box'), 'Boîtier Nouveau boîtier');
    assert.equal(await r.fact('from'), 'Envoyé par l’IA de « home »');
    assert.ok((await r.sheet().locator('details.bo-more').textContent()).includes(sumOf(bytes)), 'the whole sum, to compare');
    assert.match(await text(r.sheet()), /Ce fichier sera écrit sur le boîtier\./);
    assert.equal(await text(r.sheet().locator('[data-act="refuse"]')), 'Refuser');
    assert.equal(await text(r.sheet().locator('[data-act="write"]')), 'Écrire');
    assert.equal(await r.sheet().locator('[data-act="install"]').count(), 0, 'no other way to write');
    await r.page.waitForTimeout(300);
    assert.equal(await r.flashed(), null, 'nothing written before Write');
    assert.equal(r.done.length, 0, 'the AI is not answered yet');
    assert.deepEqual(r.me.errors, []);
});


test('(6c) a file written with no Wi-Fi: the AI is answered and the card closes by itself -- no « Terminé » left to tap', { skip: SKIP }, async (t) => {
    const r = await aiFile(t, { wifi: false });
    await r.at('review');
    await r.sheet().locator('[data-act="write"]').click();
    await r.me.until('the AI is answered', async () => r.done.length === 1, 15000);
    assert.equal(r.done[0].ok, true, r.done[0].text);
    await r.me.until('the card closed by itself', async () => (await r.page.locator('.bo-sheet').count()) === 0, 8000);
    assert.deepEqual(r.me.errors, []);
});

test('(6b) Write: the file the card showed is written, then the Wi-Fi as before; its end is the AI\'s answer', { skip: SKIP }, async (t) => {
    const r = await aiFile(t);
    await r.at('review');
    await r.sheet().locator('[data-act="write"]').click();
    await toWifi(r);
    assert.equal(await r.page.evaluate(() => window.__flashed.image), FULL_SIZE, 'the image the AI handed over');
    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('join');
    await pair(r);
    await r.at('done');
    await r.me.until('the AI is answered', async () => r.done.length === 1);
    assert.equal(r.done[0].ok, true);
    assert.match(r.done[0].text, /Maison/);
    const boxes = await r.page.evaluate(async () => (await fetch('/api/boxes')).json());
    assert.equal(boxes[0].conversation, 'home', 'the conversation that asked');
    assert.deepEqual(r.me.errors, []);
});

test('(6c) Refuse: nothing is written, the AI is told it was refused', { skip: SKIP }, async (t) => {
    const r = await aiFile(t);
    await r.at('review');
    await r.sheet().locator('[data-act="refuse"]').click();
    await r.me.until('the AI is answered', async () => r.done.length === 1);
    assert.equal(r.done[0].ok, false);
    assert.match(r.done[0].text, /refused/i);
    assert.equal(await r.flashed(), null, 'nothing was written');
    assert.deepEqual(r.me.errors, []);
});

test('(6d) a file that is no image: refused at once, in one sentence; the AI is told why; no way to write it', { skip: SKIP }, async (t) => {
    const r = await aiFile(t, { bytes: Buffer.from('#!/bin/sh\necho hello\n'), file: 'hello.sh' });
    await r.at('refused');
    assert.match(await text(r.sheet()), /Fichier refusé/);
    assert.match(await text(r.sheet()), /Ce n’est pas une image de boîtier\./);
    await r.me.until('the AI is told', async () => r.done.length === 1);
    assert.equal(r.done[0].ok, false);
    assert.match(r.done[0].text, /Refused, nothing was written: Not a box image/);
    assert.equal(await r.sheet().locator('[data-act="write"], [data-act="install"]').count(), 0);
    assert.equal(await r.flashed(), null);
    assert.deepEqual(r.me.errors, []);
});

test('(6e) a program alone, a file reaching the settings, another chip, a sum that does not match: each refused', { skip: SKIP }, async (t) => {
    const app = Buffer.alloc(1_455_728, 3); app[0] = 0xe9;
    const cases = [[app, 'Incomplet'], [fullImage({ size: FULL_SIZE + 0x6000 }), 'Trop grand'], [fullImage({ chip: 5 }), 'Autre puce'], [fullImage(), 'La somme ne correspond pas', sumOf(Buffer.from('other'))]];
    for (const [bytes, said, declared] of cases) {
        const r = await aiFile(t, { bytes, declared });
        await r.at('refused');
        assert.match(await text(r.sheet()), new RegExp(said), said);
        await r.me.until('the AI is told', async () => r.done.length === 1);
        assert.equal(r.done[0].ok, false);
        assert.equal(await r.flashed(), null);
    }
});

test('(6f) a whole image that says no version: the card says it calmly, it can be written', { skip: SKIP }, async (t) => {
    const r = await aiFile(t, { bytes: fullImage({ version: '' }), file: '' });
    await r.at('review');
    assert.equal(await r.fact('version'), 'Version inconnue');
    assert.equal(await r.fact('name'), 'Fichier Sans nom');
    assert.equal(await r.sheet().locator('[data-act="write"]').count(), 1);
    assert.equal(await r.sheet().locator('.bo-ic.bad').count(), 0, 'no alarm: unknown is not wrong');
});

/* A box on its link (the protocol's frames): its Wi-Fi list, what it is told. */
async function playBox(t, origin, key, known) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    t.after(() => ws.terminate());
    const sent = [];
    ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data)); sent.push(m);
        const answer = (o) => ws.send(JSON.stringify({ ...o, id: m.id }));
        if (m.t === 'wifi.list') answer({ t: 'ack', ok: true, networks: known.map((k) => k.ssid), current: known.find((k) => k.state === 'works')?.ssid ?? '', known });
        if (m.t === 'wifi.add') { const i = known.findIndex((k) => k.ssid === m.ssid); if (i >= 0) known.splice(i, 1); known.unshift({ ssid: m.ssid, state: 'untried' }); answer({ t: 'ack', ok: true }); }
    });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.60', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return { ws, sent };
}
async function wifiTab(r, id) {
    const { page, me } = r;
    await page.reload();
    if (await page.locator('#back').isVisible()) await page.locator('#back').click();
    await page.locator('#nav-assets').click();
    await page.waitForTimeout(400);
    if ((await page.locator('#assets-detail .as-back:visible').count()) && !(await page.locator('#assets-rows').isVisible())) await page.locator('#assets-detail .as-back:visible').first().click();
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    await page.locator('#assets-detail .as-tabs button', { hasText: 'Wi-Fi' }).click();
    await me.until('its Wi-Fi drawn', async () => (await page.locator('.box-wifi-tab').count()) === 1);
}
const pairedBox = async (r) => {
    const { code } = (await r.me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    return (await r.me.api('/c/api/box/pair', { code, firmware: '0.1.60' })).body;
};

test('(7) a box online: add a Wi-Fi or change a password with no cable and no restart; the rest is folded', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    const box = await pairedBox(r);
    const known = [{ ssid: 'Maison', state: 'works' }, { ssid: 'Chez Paul', state: 'untried' }];
    const played = await playBox(t, r.b.origin, box.key, known);
    await wifiTab(r, box.id);
    const tab = r.page.locator('.box-wifi-tab');
    await r.me.until('the actions', async () => (await tab.locator('[data-act="add"]').count()) === 1 && (await tab.locator('[data-act="fix"]').count()) === 1);
    assert.equal(await text(tab.locator('[data-act="add"]')), 'Ajouter un Wi-Fi');
    assert.equal(await text(tab.locator('[data-act="fix"]')), 'Changer un mot de passe');
    assert.equal(await tab.locator('[data-act="scan"]:visible').count(), 0, 'the scan is for the expert, folded');
    assert.equal(await tab.locator('.bw-usb').count(), 0, 'no cable asked');
    await shoot(r.page, 'pc-9-fiche-en-ligne');
    await tab.locator('[data-act="add"]').click();
    await tab.locator('.bw-add input').first().fill('Chez Marie');
    await tab.locator('.bw-add input[type=password]').fill('motdepasse12');
    await tab.locator('.bw-add button[type=submit]').click();
    await r.me.until('it was told', async () => played.sent.some((m) => m.t === 'wifi.add' && m.ssid === 'Chez Marie'));
    await tab.locator('[data-act="fix"]').click();
    await tab.locator('.bw-net', { hasText: 'Chez Paul' }).click();
    await tab.locator('.bw-add input[type=password]').fill('autremdp1234');
    await tab.locator('.bw-add button[type=submit]').click();
    await r.me.until('the password told', async () => played.sent.some((m) => m.t === 'wifi.add' && m.ssid === 'Chez Paul' && m.password === 'autremdp1234'));
    assert.equal(played.sent.some((m) => m.t === 'wifi.join' || m.t === 'reboot'), false, 'the network in use is never touched: no join, no restart');
    assert.deepEqual(r.me.errors, []);
});

test('(8) a box offline: one button, plug it in by USB', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    const box = await pairedBox(r);
    await wifiTab(r, box.id);
    const tab = r.page.locator('.box-wifi-tab');
    assert.equal(await tab.locator('.primary:visible').count(), 1, 'one main button');
    assert.equal(await text(tab.locator('.primary:visible')), 'Brancher en USB');
    assert.equal(await tab.locator('[data-act="add"]').count(), 0);
    await shoot(r.page, 'pc-10-fiche-hors-ligne');
    assert.deepEqual(r.me.errors, []);
});

/* THE PICTURES (only with CLAVARIUM_SHOTS): every state and the five errors, phone and computer, light and dark, French
   and English; the sheet alone (`-f`) and the page around it (`-p`). Names: <pc|tel>-<clair|sombre>-<fr|en>-<state>. */
test('(9) pictures of every state on both screens, both themes, both languages', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const locale of ['fr-FR', 'en-GB']) {
        const lg = locale.startsWith('fr') ? 'fr' : 'en';
        const r = await rig(t, { locale, theme: 'system' });
        const online = await pairedBox(r);
        const known = [{ ssid: 'Maison', state: 'works' }, { ssid: 'Chez Paul', state: 'untried' }];
        let played = await playBox(t, r.b.origin, online.key, known);
        for (const size of ['phone', 'desktop']) for (const theme of ['light', 'dark']) {
            const tag = `${size === 'phone' ? 'tel' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-${lg}`;
            await r.page.setViewportSize(SIZES[size]);
            await r.page.emulateMedia({ colorScheme: theme });
            const snap = async (name, page = false) => {
                await r.page.waitForTimeout(250);
                await r.sheet().screenshot({ path: join(SHOTS, `${tag}-${name}-f${SHOT_TAG}.png`) });
                if (page) await r.page.screenshot({ path: join(SHOTS, `${tag}-${name}-p${SHOT_TAG}.png`) });
            };
            mkdirSync(SHOTS, { recursive: true });
            await r.set({ flash: 'hold', mode: 'ok', networks: NETWORKS, ports: true });
            await r.again();
            await snap('e1-pret', true);
            await r.main().click(); await r.at('run');
            await r.me.until('46', async () => (await gauge(r))[1] === 46);
            await snap('e2-installation');
            await r.page.evaluate(() => window.__release()); await r.at('done');
            await snap('e2b-installe', true);
            await toWifi(r);
            await snap('e3-wifi', true);
            await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
            await r.sheet().locator('.bo-pick input').fill('court');
            await snap('e3c-connecter-inactif');
            await r.sheet().locator('.bo-pick input').fill('motdepasse12');
            await snap('e3b-wifi-choisi');
            await r.main().click(); await r.at('join');
            await snap('e4-connexion');
            await r.page.waitForTimeout(1500);
            await snap('e4b-connexion-1s-plus-tard');
            await pair(r); await r.at('done');
            await snap('e5-en-ligne', true);
            /* the five errors */
            const err = async (kind) => { await r.at('err'); await snap(`err-${kind}`, kind === 'notfound'); };
            await r.set({ flash: 'notfound' }); await r.again(); await r.main().click(); await err('notfound');
            await r.set({ flash: 'write' }); await r.again(); await r.main().click(); await err('write');
            await r.set({ flash: 'ok', networks: [] }); await r.again(); await r.main().click(); await tapWifi(r); await err('wifi');
            await r.set({ networks: NETWORKS, mode: 'badpass', flash: 'ok' }); await r.again(); await r.main().click(); await toWifi(r);
            await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click(); await r.sheet().locator('.bo-pick input').fill('pasbon-12345'); await r.main().click(); await err('password');
            await r.set({ mode: 'never' }); await r.again(); await r.main().click(); await toWifi(r);
            await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click(); await r.sheet().locator('.bo-pick input').fill('motdepasse12'); await r.main().click(); await err('online');
        }
        for (const size of ['phone', 'desktop']) for (const theme of ['light', 'dark']) {
            const tag = `${size === 'phone' ? 'tel' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-${lg}`;
            await r.page.setViewportSize(SIZES[size]);
            await r.page.emulateMedia({ colorScheme: theme });
            await wifiTab(r, online.id);
            await r.me.until('the actions', async () => (await r.page.locator('.box-wifi-tab [data-act="add"]').count()) === 1);
            await r.page.waitForTimeout(250);
            await r.page.screenshot({ path: join(SHOTS, `${tag}-on${SHOT_TAG}.png`) });
            await r.page.locator('.box-wifi-tab [data-act="fix"]').click();
            await r.page.waitForTimeout(250);
            await r.page.screenshot({ path: join(SHOTS, `${tag}-on-mdp${SHOT_TAG}.png`) });
        }
        played.ws.terminate();
        await r.me.until('offline on the server', async () => (await r.me.api('/api/boxes')).body.find((x) => x.id === online.id)?.online === false);
        for (const size of ['phone', 'desktop']) for (const theme of ['light', 'dark']) {
            const tag = `${size === 'phone' ? 'tel' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-${lg}`;
            await r.page.setViewportSize(SIZES[size]);
            await r.page.emulateMedia({ colorScheme: theme });
            await wifiTab(r, online.id);
            await r.page.waitForTimeout(300);
            await r.page.screenshot({ path: join(SHOTS, `${tag}-off${SHOT_TAG}.png`) });
        }
        /* the AI's card, in the conversation's requests */
        const job = { id: 'job-1', agent: 'conversation:home', verb: 'device.flash', module: 'device-flash.js', args: { name: 'Salon', image: true, pair: true, room: 'Salon', wifi: true } };
        await r.page.route('**/api/tether', async (route) => { try { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, jobs: [job] } }); } catch { /* a page of an earlier case, its browser closing: no answer wanted (24-12) */ } });
        for (const size of ['phone', 'desktop']) for (const theme of ['light', 'dark']) {
            const tag = `${size === 'phone' ? 'tel' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-${lg}`;
            await r.page.setViewportSize(SIZES[size]);
            await r.page.emulateMedia({ colorScheme: theme });
            await r.page.goto(`${r.b.origin}/?c=home`);
            await r.me.until('the conversation', async () => (await hasView(r.page, 'assets')));
            await openView(r.page, 'assets');
            await r.me.until('the request', async () => (await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1);
            await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').click();
            await r.me.until('the card', async () => (await r.page.locator('.bo-sheet').count()) === 1);
            await r.page.waitForTimeout(300);
            await r.sheet().screenshot({ path: join(SHOTS, `${tag}-c-carte-f${SHOT_TAG}.png`) });
            await r.page.screenshot({ path: join(SHOTS, `${tag}-c-carte-p${SHOT_TAG}.png`) });
        }
        /* no cable */
        await r.page.unroute('**/api/tether');
        await r.page.addInitScript(() => { try { delete Navigator.prototype.serial; delete Navigator.prototype.usb; } catch { /* */ } });
        for (const size of ['phone', 'desktop']) for (const theme of ['light', 'dark']) {
            const tag = `${size === 'phone' ? 'tel' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-${lg}`;
            await r.page.setViewportSize(SIZES[size]);
            await r.page.emulateMedia({ colorScheme: theme });
            await r.again();
            await r.main().click(); await r.at('ios');
            await r.page.waitForTimeout(250);
            await r.sheet().screenshot({ path: join(SHOTS, `${tag}-ios-f${SHOT_TAG}.png`) });
            await r.main().click(); await r.at('ios-page');
            await r.me.until('its page', async () => (await r.sheet().locator('a.bo-link').count()) === 1);
            await r.page.waitForTimeout(250);
            await r.sheet().screenshot({ path: join(SHOTS, `${tag}-ios-page-f${SHOT_TAG}.png`) });
        }
    }
});

/* NO PROGRAM ON THIS SERVER (#739, 23-12): the line says what to do. An administrator: "Ajouter le programme", which opens Settings >
   Voice boxes on the list of programs (one gesture back); a member: "Demandez a l'administrateur", no link. */
const noProgram = async (r, { member = false } = {}) => {
    await r.page.route('**/api/boxes/firmware-about*', (route) => route.fulfill({ json: { present: false, size: 0 } }));
    await r.page.route('**/api/boxes/sources', (route) => (route.request().method() === 'GET' && member ? route.fulfill({ status: 404, json: { error: 'not found' } }) : route.continue()));
    await r.again();
    await r.at('ready');
    await r.main().click();
    await r.me.until('the line', async () => (await r.sheet().locator('.bo-note').count()) === 1);
};
test('(739a) no program, an administrator: the line and one link to the list of programs; back returns to the sheet', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await noProgram(r);
    assert.equal(await text(r.sheet().locator('.bo-note')), 'Aucun programme.');
    const link = r.sheet().locator('[data-act="add-program"]');
    assert.equal(await text(link), 'Ouvrir Réglages ›');
    assert.equal(await r.sheet().locator('.bo-ask-admin').count(), 0);
    assert.equal(await r.state(), 'ready', 'nothing was written');
    await shoot(r.page, 'sans-programme-admin');
    await link.click();
    await r.me.until('the list of programs is open', async () => (await r.page.locator('#box-sources').isVisible()) && (await r.page.locator('#box-sources h4').count()) === 1);
    assert.match(await text(r.page.locator('#box-sources h4')), /Programmes/i);
    assert.match(await text(r.page.locator('#settings-ch-boxes > summary .chapter-title')), /Boîtiers vocaux/);
    const box = await r.page.locator('#box-sources').boundingBox();
    assert.ok(box.y < 800 && box.y + 40 > 0, 'the list is in view');
    await r.page.goBack();
    await r.me.until('back where we were', async () => !(await r.page.locator('#box-sources').isVisible()));
    assert.deepEqual(r.me.errors, []);
});
test('(739b) no program, a member: « Demandez à l\'administrateur », no link', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await noProgram(r, { member: true });
    assert.equal(await text(r.sheet().locator('.bo-note')), 'Aucun programme.');
    assert.equal(await text(r.sheet().locator('.bo-ask-admin')), 'Demandez à l\'administrateur.');
    assert.equal(await r.sheet().locator('[data-act="add-program"]').count(), 0, 'no link a member cannot follow');
    await shoot(r.page, 'sans-programme-membre');
    assert.deepEqual(r.me.errors, []);
});
/* The pictures only: phone and computer, light and dark, the sheet without program (administrator, member). */
for (const size of ['phone', 'tablet', 'desktop']) for (const theme of ['light', 'dark']) {
    test(`pictures: no program, ${size} ${theme}`, { skip: SKIP || !SHOTS }, async (t) => {
        const r = await rig(t, { size, theme });
        await noProgram(r);
        await shoot(r.page, `sans-programme-admin-${size}-${theme}`);
        await r.page.unroute('**/api/boxes/sources');
        await r.page.route('**/api/boxes/sources', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 404, json: { error: 'not found' } }) : route.continue()));
        await r.again(); await r.main().click();
        await r.me.until('the member line', async () => (await r.sheet().locator('.bo-ask-admin').count()) === 1);
        await shoot(r.page, `sans-programme-membre-${size}-${theme}`);
    });
}
/* THE FILE CARD'S PICTURES (only with CLAVARIUM_SHOTS): a valid file, a file that is no image, a whole image with no version; phone and computer, light and dark, French. */
test('(10) pictures of the file card: valid, refused, version unknown; both screens, both themes', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    mkdirSync(SHOTS, { recursive: true });
    const app = Buffer.alloc(1_455_728, 3); app[0] = 0xe9;
    const cases = [['valide', {}, 'review'], ['invalide', { bytes: app, file: 'gambeli-0.1.54-next.6.bin' }, 'refused'], ['sans-version', { bytes: fullImage({ version: '' }), file: 'mon-programme.bin' }, 'review']];
    for (const size of ['phone', 'tablet', 'desktop']) for (const theme of ['light', 'dark']) for (const [name, over, want] of cases) {
        const tag = `${size === 'phone' ? 'tel' : size === 'tablet' ? 'tab' : 'pc'}-${theme === 'light' ? 'clair' : 'sombre'}-fr-fichier-${name}`;
        await t.test(tag, async (st) => {
            const r = await aiFile(st, { ...over, size, theme });
            await r.at(want);
            await r.page.waitForTimeout(300);
            await r.sheet().screenshot({ path: join(SHOTS, `${tag}-f${SHOT_TAG}.png`) });
            await r.page.screenshot({ path: join(SHOTS, `${tag}-p${SHOT_TAG}.png`) });
        });
    }
});


/* THE WRITING, THE SEARCH, THE JOURNAL (24-12, the operator live): a gauge that jumps and sits at 99, "box not found" a few
   seconds after the restart, "Try again" writing it all again, nothing of the try in the server's journal. */
const spy = () => { const lines = []; const was = console.log; console.log = (...a) => { lines.push(a.join(' ')); was(...a); }; return { lines, off: () => { console.log = was; } }; };
const fillOf = (r) => r.sheet().locator('.bo-gauge b').nth(1).evaluate((b) => parseFloat(b.style.width));

test('(20) the writing moves smoothly between the packets it hears (never a jump)', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'steps', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await r.at('run');
    const seen = new Set();
    const until = Date.now() + 1300;
    while (Date.now() < until) { const f = await fillOf(r); if (f > 20.5 && f < 59.5) seen.add(Math.round(f)); await r.page.waitForTimeout(40); }
    assert.ok(seen.size >= 3, `between 20 % and 60 % the gauge passes through values (saw ${[...seen]})`);
    assert.deepEqual(r.me.errors, []);
});

test('(21) every byte sent: « Vérification », the gauge calm, never a number frozen at 99', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'verify', networks: NETWORKS, verifyMs: 2500 });
    await r.open();
    await r.main().click();
    await r.me.until('the check is said', async () => /Vérification/.test(await text(r.sheet().locator('.bo-gline'))));
    assert.equal(await r.sheet().locator('.bo-gauge.calm').count(), 1, 'a calm gauge');
    assert.doesNotMatch(await text(r.sheet().locator('.bo-gline')), /\d+ s restantes?|99/);
    await shoot(r.page, 'pc-8-verification');
    await toWifi(r);
    assert.deepEqual(r.me.errors, []);
});

test('(22) the box still starting when the Wi-Fi is tapped: one honest line, never a loop; the button looks again and writes nothing', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS, bootMs: 600000 });
    await r.open();
    await r.main().click();
    await tapWifi(r);
    await r.at('err');
    assert.equal(await r.sheet().getAttribute('data-kind'), 'notfound');
    assert.match(await text(r.sheet().locator('.bo-lead')), /ne répond pas/);
    assert.equal(await text(r.main()), 'Relancer la recherche');
    assert.equal(await text(r.sheet().locator('.bo-dots li.now')), 'Nommer', 'the writing is behind, it is not « Installer » again');
    assert.equal(await r.page.evaluate(() => window.__asked), 1, 'the kept port stays silent while it starts: the list, once, by the tap');
    await r.page.waitForTimeout(1500);
    assert.equal(await r.page.evaluate(() => window.__asked), 1, 'nothing opens the port again by itself');
    await shoot(r.page, 'pc-22-ne-repond-pas');
    await r.page.evaluate(() => { window.__bootAt = 0; });
    await r.main().click();
    await r.at('name');
    assert.equal(await r.page.evaluate(() => window.__asked), 1, 'the second search finds the kept port: no second list');
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1, 'the program was not written again');
    assert.deepEqual(r.me.errors, []);
});

test('(23) the Wi-Fi tapped twice in a row, or after a cancel: never two searches at once', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS, strict: true });
    await r.open();
    await r.main().click();
    await r.at('done');
    await r.sheet().locator('[data-act="wifi"]').dblclick().catch(() => {});
    await toWifi(r);
    const io = await r.page.evaluate(() => ({ ...window.__io, asked: window.__asked }));
    assert.equal(io.invalid, 0, 'never a second open on an open port');
    assert.equal(io.asked ?? 0, 0, 'one search, on the port the browser kept: no list');
    assert.deepEqual(r.me.errors, []);
});

test('(23b) one authorization: the first time the list is shown ONCE for the writing and the Wi-Fi after it; nothing asked again', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS, ports: false });
    await r.open();
    await r.main().click();
    await r.at('done');
    assert.equal(await r.page.evaluate(() => window.__asked ?? 0), 1, 'the writing asked for the box once');
    await r.sheet().locator('[data-act="wifi"]').click();
    await toWifi(r);
    assert.equal(await r.page.evaluate(() => window.__asked ?? 0), 1, 'the Wi-Fi after the writing does not open the list again');
    assert.equal(await r.page.evaluate(() => window.__flashed.lent), true, 'the writing was lent the port: it opens no list of its own');
    assert.deepEqual(r.me.errors, []);
});

test('(23c) a port already granted: the writing is lent it, the list is not shown', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS, ports: true });
    await r.open();
    await r.main().click();
    await r.at('done');
    assert.equal(await r.page.evaluate(() => window.__asked ?? 0), 0, 'no list');
    assert.equal(await r.page.evaluate(() => window.__flashed.lent), true);
    assert.deepEqual(r.me.errors, []);
});

test('(25) every step of the sheet leaves a short line in the server\'s journal, nothing secret in it', { skip: SKIP }, async (t) => {
    const spied = spy(); t.after(() => spied.off());
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await toWifi(r);
    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('join');
    await pair(r);
    await r.at('done');
    await r.me.until('the last line', async () => spied.lines.some((l) => /^box-step online \d+ ok/.test(l)));
    const mine = spied.lines.filter((l) => l.startsWith('box-step '));
    for (const step of ['write', 'find', 'wifi-send', 'online']) assert.ok(mine.some((l) => new RegExp(`^box-step ${step} \\d+ ok`).test(l)), `a line for ${step}: ${mine.join(' | ')}`);
    assert.ok(mine.some((l) => /^box-step wifi-send \d+ ok ssid=6$/.test(l)), 'the name\'s length only');
    assert.equal(mine.some((l) => /motdepasse|Maison/.test(l)), false, 'no password, no name');
    assert.deepEqual(r.me.errors, []);
});

test('(26) after the writing: its name first, then the Wi-Fi last; the name given is the box\'s', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await tapWifi(r);
    await r.at('name');
    assert.equal(await r.sheet().locator('.bo-net').count(), 0, 'no Wi-Fi list yet');
    assert.equal(await r.sheet().locator('[data-act="name"]').inputValue(), 'Boîtier', 'a default name, kept if nothing is typed');
    assert.equal(await text(r.main()), 'Continuer');
    assert.equal(await text(r.sheet().locator('.bo-dots')), 'Installer Nommer Wi-Fi En ligne', 'four points');
    assert.equal(await text(r.sheet().locator('.bo-dots li.now')), 'Nommer');
    assert.equal(await r.sheet().locator('.bo-dots li.done').count(), 1, 'writing is behind');
    await shoot(r.page, 'pc-26-nom');
    await r.sheet().locator('.bo-rooms [role=radio], .bo-rooms button', { hasText: 'Cuisine' }).first().click();
    await r.main().click();
    await r.at('wifi');
    assert.equal(await text(r.sheet().locator('.bo-dots li.now')), 'Wi-Fi', 'the Wi-Fi comes last');
    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('join');
    await pair(r);
    await r.at('done');
    const boxes = await r.page.evaluate(async () => (await fetch('/api/boxes')).json());
    assert.equal(boxes[0].name, 'Cuisine', 'the name given before the Wi-Fi');
    assert.deepEqual(r.me.errors, []);
});

test('(27) the program is written already: « Wi-Fi seulement » finds the box on the cable, names it, writes nothing', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS });
    await r.open();
    assert.equal(await text(r.sheet().locator('[data-act="resume"]')), 'Déjà installé ? Wi-Fi seulement');
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('name');
    await r.sheet().locator('[data-act="name-next"]').click();
    await r.at('wifi');
    assert.equal(await r.sheet().locator('.bo-net').count(), 3);
    assert.equal(await r.page.evaluate(() => window.__flashCount ?? 0), 0, 'nothing was written');
    assert.deepEqual(r.me.errors, []);
});

test('(28) a box already on a Wi-Fi, back on the cable: change the Wi-Fi, or stop', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, whoId: 'box-1', whoWifi: 'online' });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('known');
    assert.equal(await text(r.sheet().locator('[data-act="change-wifi"]')), 'Changer le Wi-Fi');
    assert.equal(await text(r.sheet().locator('[data-act="stop"]')), 'Arrêter');
    await shoot(r.page, 'pc-28-deja-en-ligne');
    await r.sheet().locator('[data-act="change-wifi"]').click();
    await r.at('wifi');
    await r.sheet().locator('.bo-net', { hasText: 'Freebox' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('done');
    assert.equal(await text(r.sheet().locator('h3')), 'Wi-Fi changé');
    const got = await r.page.evaluate(() => window.__got);
    assert.equal(got.some((g) => g.cmd === 0xc0), false, 'no new pairing: it is the same box');
    assert.ok(got.some((g) => g.cmd === 1 && g.strings[0] === 'Freebox-4F2A'));
    assert.equal(await r.page.evaluate(() => window.__flashCount ?? 0), 0);
    assert.deepEqual(r.me.errors, []);
});

/* PROGRAM THE BOX IN ONE GESTURE (27-12): "⋯ > Box > Program the box": the port, the program alone for a box already installed, the check that it
   came back, the end -- one tap, no trip to Assets, nothing asked twice. */
const programTap = async (r) => { await openEntry(r); await r.page.locator('#usb-sub [data-act="program"]').click(); };
const programmed = (page) => page.locator('#program-panel');

test('(68) one gesture: a box already installed is given the program alone, checked, and the sheet closes by itself -- no list, no second tap', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { program: true });
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true, flash: 'ok' });
    await r.me.until('the box is known on the cable', async () => { const u = await r.page.evaluate(async () => { const usb = await window.__usb; const l = usb.begin('plug', { owner: 'test' }); try { await l.connect({ click: true }); await l.end(); return usb.snapshot().connected; } catch { return false; } }); return u === true; });
    await programTap(r);
    await r.page.waitForTimeout(5000); console.log('DBG', await r.page.evaluate(() => document.querySelector('#program-panel')?.innerText), JSON.stringify(await r.page.evaluate(() => window.__flashed ?? null)));
    await r.me.until('written', async () => (await r.page.evaluate(() => window.__flashed?.lent)) === true, 20000);
    assert.equal(await r.page.evaluate(() => window.__flashed.image), 0x620000, 'the program alone: the wake-word zone is not written over');
    await r.me.until('closed by itself', async () => !(await programmed(r.page).isVisible()), 25000);
    assert.equal(await askedCount(r), 0, 'the port the browser kept: no list');
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1);
    assert.deepEqual(r.me.errors, []);
});

test('(68b) one gesture, a new box (nothing paired): the whole image; nothing granted yet: the list once, by that very tap', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { program: true });
    await r.set({ whoId: '', whoRoom: '', ports: false, flash: 'ok' });
    await r.page.evaluate(() => { window.__granted = false; });
    await programTap(r);
    await r.me.until('written', async () => (await r.page.evaluate(() => window.__flashed?.lent)) === true, 20000);
    assert.equal(await r.page.evaluate(() => window.__flashed.image), 0x820000, 'a new box: the whole image');
    await r.me.until('closed by itself', async () => !(await programmed(r.page).isVisible()), 25000);
    assert.equal(await askedCount(r), 1, 'the list once, for the writing; the check after it reopens the port the browser now keeps');
    assert.deepEqual(r.me.errors, []);
});

test('(68c) one gesture: the box stays silent after the writing, it is restarted by its own command (0xC6) and comes back: done', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { program: true });
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true, flash: 'ok', bootMs: 600000 });
    await programTap(r);
    await r.me.until('closed by itself', async () => !(await programmed(r.page).isVisible()), 30000);
    assert.equal((await r.page.evaluate(() => window.__restarted ?? 0)) >= 1, true, 'the page sent the restart command');
    assert.deepEqual(r.me.errors, []);
});

test('(68d) one gesture: a box that never comes back (an older program without the restart command): one line, the note to unplug and plug again, Try again looks again', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { program: true });
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true, flash: 'ok', bootMs: 600000, noRestart: true });
    await programTap(r);
    await r.me.until('the error', async () => (await programmed(r.page).locator('.bo-sheet').count()) === 1 && (await programmed(r.page).locator('.bo-sheet').getAttribute('data-state')) === 'err', 30000);
    assert.match(await text(programmed(r.page).locator('.bo-lead')), /débranchez, rebranchez/);
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1, 'written once');
    await r.set({ noRestart: false });
    await r.page.locator('#program-panel [data-act="retry"]').click();
    await r.me.until('closed by itself', async () => !(await programmed(r.page).isVisible()), 30000);
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1, 'looking again wrote nothing');
});

test('(69) pictures of « Program the box »: the entry, writing, checking, a box not back -- three screens, both themes', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            const tag = `c3-${size}-${theme}`;
            await t.test(`pictures: program ${size} ${theme}`, async (tt) => {
                const r = await inChat(tt, { size, theme, program: true });
                await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true, flash: 'hold' });
                await r.me.until('the box is on the cable', async () => (await r.page.evaluate(async () => { const usb = await window.__usb; const l = usb.begin('plug', { owner: 'test' }); try { await l.connect({ click: true }); await l.end(); return usb.snapshot().connected; } catch { return false; } })) === true);
                await openEntry(r);
                await shoot(r.page, `${tag}-1-menu`);
                await r.page.locator('#usb-sub [data-act="program"]').click();
                await r.me.until('writing', async () => (await r.page.evaluate(() => window.__flashed?.lent)) === true, 20000);
                await r.page.waitForTimeout(500);
                await shoot(r.page, `${tag}-2-ecriture`);
                await r.set({ bootMs: 600000, noRestart: true });
                await r.page.evaluate(() => window.__release());
                await r.me.until('checking', async () => (await programmed(r.page).locator('.bo-sheet').getAttribute('data-state').catch(() => '')) === 'run', 10000).catch(() => {});
                await shoot(r.page, `${tag}-3-verification`);
                await r.me.until('not back', async () => (await programmed(r.page).locator('.bo-sheet').getAttribute('data-state').catch(() => '')) === 'err', 30000);
                await shoot(r.page, `${tag}-4-pas-revenu`);
                await r.set({ noRestart: false, bootMs: 0 });
                await r.page.locator('#program-panel [data-act="retry"]').click();
                await r.me.until('done', async () => !(await programmed(r.page).isVisible()), 30000);
                assert.deepEqual(r.me.errors, []);
            });
        }
    }
});

/* A CABLE THAT DROPS IS NOT A WI-FI SET (27-12, study of the Wi-Fi norm, gap 3): the box's line cut during the join is checked by asking it
   again, once the port is open anew -- never counted as "Wi-Fi changed" by itself. */
test('(29b) a paired box\'s Wi-Fi: the cable drops in the join and the box says it is online again: Wi-Fi changed', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, whoId: 'box-1', whoWifi: 'online', whoWifiAfter: 'online', mode: 'drop' });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('known');
    await r.sheet().locator('[data-act="change-wifi"]').click();
    await r.at('wifi');
    await r.sheet().locator('.bo-net', { hasText: 'Freebox' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('done');
    assert.equal(await text(r.sheet().locator('h3')), 'Wi-Fi changé');
    assert.deepEqual(r.me.errors, []);
});

test('(29c) a paired box\'s Wi-Fi: the cable drops in the join and the box does NOT come back online: not a success, one line and a button', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, whoId: 'box-1', whoWifi: 'online', whoWifiAfter: 'no network', mode: 'drop' });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('known');
    await r.sheet().locator('[data-act="change-wifi"]').click();
    await r.at('wifi');
    await r.sheet().locator('.bo-net', { hasText: 'Freebox' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.at('err');
    assert.equal(await r.sheet().getAttribute('data-kind'), 'join', 'told as a join that did not work');
    assert.notEqual(await text(r.sheet().locator('h3')), 'Wi-Fi changé');
    assert.deepEqual(r.me.errors, []);
});

/* THE PICTURES (CLAVARIUM_SHOTS): the checking and the search, on a phone and a computer, light and dark -- opened by a person. */
for (const [size, theme] of [['phone', 'light'], ['phone', 'dark'], ['tablet', 'light'], ['tablet', 'dark'], ['desktop', 'light'], ['desktop', 'dark']]) {
    test(`(29) pictures: checking and searching, ${size} ${theme}`, { skip: SKIP || !SHOTS }, async (t) => {
        const r = await rig(t, { size, theme });
        await r.set({ flash: 'verify', networks: NETWORKS, bootMs: 600000, verifyMs: 3000 });
        await r.open();
        await r.main().click();
        await r.me.until('the check is said', async () => /Vérification/.test(await text(r.sheet().locator('.bo-gline'))));
        await r.page.waitForTimeout(600);
        await shoot(r.page, `pc-29-verification-${size}-${theme}`);
        await r.at('done');
        await shoot(r.page, `pc-29-installe-${size}-${theme}`);
        await r.sheet().locator('[data-act="wifi"]').click();
        await r.at('err');
        await shoot(r.page, `pc-29-ne-repond-pas-${size}-${theme}`);
        await r.page.evaluate(() => { window.__bootAt = 0; });
        await r.main().click();
        await r.at('name');
        await shoot(r.page, `pc-29-nom-${size}-${theme}`);
        assert.deepEqual(r.me.errors, []);
    });
}

/* THE PERSONAS' SMALL CORRECTIONS (24-12): the wait said in words with a way out, the steps said under the bar, "Installer",
   the not-found phrase, the chosen room filled. */
/* (37) 26-12: a port is never left open by a failure -- "Try again" gets the box, never "already open" nor an endless "not found". */
test('(37) the box silent twice, then answering: every port opened is closed, « Try again » never meets an open port', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, strict: true, silentScans: 2 });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('err');
    assert.equal(await r.sheet().getAttribute('data-kind'), 'notfound');
    assert.match(await text(r.sheet().locator('.bo-lead')), /ne répond pas/);
    assert.deepEqual(await r.page.evaluate(() => ({ ...window.__io })), { open: 1, close: 1, invalid: 0, isOpen: false }, 'the port was closed with the failure');
    await r.sheet().locator('[data-act="retry"]').click();
    await r.me.until('the second failure', async () => (await r.page.evaluate(() => window.__io.open)) === 2 && (await r.state()) === 'err');
    await r.sheet().locator('[data-act="retry"]').click();
    await toWifi(r);
    const io = await r.page.evaluate(() => ({ ...window.__io }));
    assert.equal(io.invalid, 0, 'never a second open on an open port');
    assert.equal(io.open - io.close, 1, 'only the live port is open');
    assert.deepEqual(r.me.errors, []);
});

test('(38) three causes, three lines: a port in use elsewhere, no box chosen, a box that does not answer', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS });
    await r.open();
    await r.set({ busy: true });
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('err');
    assert.equal(await text(r.sheet().locator('.bo-lead')), 'Port occupé : fermez l\'autre onglet ou programme.');
    await r.set({ busy: false, refuse: true, ports: false });
    await r.page.evaluate(() => { window.__granted = false; });
    await r.sheet().locator('[data-act="retry"]').click();
    await r.me.until('the other line', async () => /Aucun boîtier choisi/.test(await text(r.sheet().locator('.bo-lead')).catch(() => '')));
    await r.set({ refuse: false, ports: true, silentScans: 1 });
    await r.sheet().locator('[data-act="retry"]').click();
    await r.me.until('the third line', async () => /ne répond pas/.test(await text(r.sheet().locator('.bo-lead')).catch(() => '')));
    assert.deepEqual(r.me.errors, []);
});

test('(30) the checking: the wait in words, the step under the bar, a quiet « Annuler » that goes back to the start and writes nothing more', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'verify', networks: NETWORKS, verifyMs: 2500 });
    await r.open();
    await r.main().click();
    await r.me.until('the check is said', async () => /Vérification/.test(await text(r.sheet().locator('.bo-gline'))));
    assert.match(await text(r.sheet().locator('.bo-stepline')), /Étape 2 sur 4/);
    assert.match(await text(r.sheet().locator('.bo-stepline')), /environ 1 minute/);
    assert.equal(await text(r.sheet().locator('[data-act="cancel"]')), 'Annuler');
    await r.sheet().locator('[data-act="cancel"]').click();
    await r.at('ready');
    assert.equal(await r.main().isDisabled(), true, 'Install waits for the writing in hand to end');
    await r.me.until('it may start again', async () => !(await r.main().isDisabled()));
    await r.page.waitForTimeout(300);
    assert.equal(await r.state(), 'ready', 'nothing goes on by itself');
    assert.equal(await r.page.evaluate(() => window.__flashCount), 1, 'nothing more was written');
    assert.deepEqual(r.me.errors, []);
});

test('(32) while it writes there is no way out; the first point is « Installer »; not found says the cable and BOOT', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'hold', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await r.at('run');
    assert.equal(await r.sheet().locator('[data-act="cancel"]').count(), 0, 'no cancel while bytes go');
    assert.equal(await text(r.sheet().locator('.bo-dots')), 'Installer Nommer Wi-Fi En ligne');
    await r.me.until('writing', async () => /Écriture/.test(await text(r.sheet().locator('.bo-gline'))));
    assert.match(await text(r.sheet().locator('.bo-stepline')), /Étape 2 sur 4/);
    await r.set({ flash: 'notfound' });
    await r.page.evaluate(() => window.__release());
    await r.again();
    await r.main().click();
    await r.at('err');
    assert.equal(await text(r.sheet().locator('.bo-lead')), 'Câble de données ? Sinon gardez BOOT (rouge, 2) appuyé en branchant.');
});

test('(34) a box just started hears no network at its first scans: the page asks again by itself before saying so', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS, emptyScans: 1 });
    await r.open();
    await r.main().click();
    await toWifi(r);
    assert.equal(await r.sheet().locator('.bo-net').count(), 3, 'the list came after the empty ones, with no error shown');
    assert.deepEqual(r.me.errors, []);
});

test('(33) the name: the room touched is filled and goes into the field', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'ok', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await tapWifi(r);
    await r.at('name');
    const chip = r.sheet().locator('.bo-rooms button', { hasText: 'Cuisine' }).first();
    const fill = (loc) => loc.evaluate((b) => getComputedStyle(b).backgroundColor);
    const before = await fill(chip);
    await chip.click();
    assert.equal(await r.sheet().locator('[data-act="name"]').inputValue(), 'Cuisine');
    assert.notEqual(await fill(chip), before, 'the chosen one is not like the others');
    const brass = await r.page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--brass)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
    assert.equal(await fill(chip), brass, 'filled with the brass of the main button');
});

/* THE SCREENS THE PERSONAS HAVE NOT SEEN (CLAVARIUM_SHOTS): the start with "Wi-Fi seulement", the Wi-Fi step (the search, the choice,
   the password), the connection, "En ligne", "Wi-Fi change", "Mot de passe refuse" -- phone and computer, light and dark. */
for (const [size, theme] of [['phone', 'light'], ['phone', 'dark'], ['tablet', 'light'], ['tablet', 'dark'], ['desktop', 'light'], ['desktop', 'dark']]) {
    test(`(34) pictures: the whole way, ${size} ${theme}`, { skip: SKIP || !SHOTS }, async (t) => {
        const r = await rig(t, { size, theme });
        const at = (n) => `pc-34-${n}-${size}-${theme}`;
        await r.set({ flash: 'ok', networks: NETWORKS });
        await r.open();
        await r.page.waitForTimeout(400);
        await shoot(r.page, at('1-depart'));
        await r.main().click();
        await tapWifi(r);
        await r.at('name');
        await r.sheet().locator('.bo-rooms button', { hasText: 'Cuisine' }).first().click();
        await shoot(r.page, at('3-nom-choisi'));
        await r.main().click();
        await r.at('wifi');
        await shoot(r.page, at('4-reseaux'));
        await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
        await r.sheet().locator('.bo-pick input').fill('motdepasse12');
        await shoot(r.page, at('5-mot-de-passe'));
        await r.set({ mode: 'badpass' });
        await r.main().click();
        await r.at('err');
        assert.equal(await text(r.sheet().locator('.bo-dots li.now')), 'Wi-Fi', 'a refused password is on the Wi-Fi point');
        await shoot(r.page, at('6-wifi-refuse'));
        await r.set({ mode: 'never' });
        await r.main().click();
        await r.at('wifi');
        await r.main().click();
        await r.at('join');
        await shoot(r.page, at('7-connexion'));
        await r.set({ mode: 'ok', bootMs: 0 });
        await r.again();
        await r.main().click();
        await tapWifi(r);
        await r.at('name'); await r.main().click(); await r.at('wifi');
        await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
        await r.sheet().locator('.bo-pick input').fill('motdepasse12');
        await r.main().click();
        await r.at('join');
        await pair(r);
        await r.at('done');
        await shoot(r.page, at('8-en-ligne'));
        assert.deepEqual(r.me.errors, []);
    });
    test(`(35) pictures: Wi-Fi only and a Wi-Fi changed, ${size} ${theme}`, { skip: SKIP || !SHOTS }, async (t) => {
        const r = await rig(t, { size, theme });
        const at = (n) => `pc-35-${n}-${size}-${theme}`;
        await r.set({ networks: NETWORKS, whoId: 'box-1', whoWifi: 'online' });
        await r.open();
        await r.sheet().locator('[data-act="resume"]').click();
        await r.at('known');
        await r.sheet().locator('[data-act="change-wifi"]').click();
        await r.at('wifi');
        await r.sheet().locator('.bo-net', { hasText: 'Freebox' }).click();
        await r.sheet().locator('.bo-pick input').fill('motdepasse12');
        await r.main().click();
        await r.at('done');
        await shoot(r.page, at('9-wifi-change'));
        assert.deepEqual(r.me.errors, []);
    });
}

/* THE ONE CABLE (26-12, design 25-12, steps 1-4): the box's port is held by one object for the whole page; the sheet, the
   box's page and the AI's jobs ask it, and the second is told "in use" -- never "box not found". */
const usbTry = (page, reason) => page.evaluate(async (why) => { try { const usb = await window.__usb; const lease = usb.begin(why, { owner: `test:${why}` }); await lease.end(); return { ok: true }; } catch (error) { return { ok: false, kind: error.kind, reason: error.reason }; } }, reason);

test('(40) while the sheet holds the box, another use is refused as « in use » naming what holds it; once the sheet lets go, it is free', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.me.until('the box is found', async () => ['name', 'wifi', 'known'].includes(await r.state()));
    const refused = await usbTry(r.page, 'journal');
    assert.deepEqual(refused, { ok: false, kind: 'busy', reason: 'install' }, 'refused at once, with what holds it');
    assert.equal((await r.page.evaluate(async () => (await window.__usb).snapshot().connected)), true, 'the sheet keeps its box');
    assert.deepEqual(r.me.errors, []);
});

test('(40b) the box does not answer: the sheet hands the cable back before « Réessayer » is offered', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, silentScans: 2 });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('err');
    await r.me.until('handed back', async () => (await usbTry(r.page, 'journal')).ok === true);
    assert.equal(await r.page.evaluate(async () => (await window.__usb).snapshot().connected), false, 'and the port is closed');
    assert.deepEqual(r.me.errors, []);
});

test('(41) while the program is written the box is held (the AI is told « in use »), and handed back when it is done', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ flash: 'hold', networks: NETWORKS });
    await r.open();
    await r.main().click();
    await r.at('run');
    await r.me.until('the writing holds the box', async () => (await usbTry(r.page, 'journal')).ok === false);
    assert.deepEqual(await usbTry(r.page, 'journal'), { ok: false, kind: 'busy', reason: 'install' });
    assert.equal(await r.page.evaluate(async () => (await window.__usb).snapshot().state), 'busy', 'the indicator\'s state is busy while it writes');
    await r.me.until('the writing is at its hold', async () => r.page.evaluate(() => typeof window.__release === 'function'));
    await r.page.evaluate(() => window.__release());
    await r.at('done');
    assert.deepEqual(await usbTry(r.page, 'journal'), { ok: true }, 'handed back after the writing');
    assert.deepEqual(r.me.errors, []);
});

lending('(42) the AI\'s journal while the box is in use: refused at once on the card, the AI told « busy »; nothing is opened', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    const done = [];
    const job = { id: 'job-log', agent: 'conversation:home', verb: 'device.log', module: 'device-log.js', args: { seconds: 5 } };
    await r.page.route('**/api/tether', async (route) => { try { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, jobs: [job] } }); } catch { /* a page of an earlier case */ } });
    await r.page.route('**/api/tether/job-done', (route) => { done.push(route.request().postDataJSON()); route.fulfill({ json: { ok: true } }); });
    await r.page.reload();
    await r.set({ networks: NETWORKS });
    await openView(r.page, 'assets');
    await r.me.until('the request is among its assets', async () => (await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1);
    /* Something else holds the box (the box's page, say). */
    await r.page.evaluate(async () => { const usb = await window.__usb; const lease = usb.begin('wifi', { owner: 'test:other' }); await lease.connect({ click: true }); window.__held = lease; });
    await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').click();
    /* The box is on its cable (held by the other use): the approved job starts by itself, and is refused at once. */
    await r.me.until('the card', async () => (await r.page.locator('.job-card').count()) === 1);
    const opened = await r.page.evaluate(() => window.__io.open);
    await r.me.until('the line', async () => /autre chose/.test(await r.page.locator('.job-card .job-place').innerText().catch(() => '')));
    await r.me.until('the AI is told', async () => done.length === 1);
    assert.equal(done[0].ok, false);
    assert.match(done[0].text, /^busy/);
    assert.equal(await r.page.evaluate(() => window.__io.open), opened, 'no port was opened for the AI');
    assert.deepEqual(r.me.errors, []);
});

lending('(68) a second request of the AI approved while its first read still runs: the AI is told « busy » at once -- no second button, no waiting for ever (26-12, found on test-c)', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ journal: true, ports: true });
    const done = [];
    const job = { id: 'job-second', agent: 'conversation:home', verb: 'device.log', module: 'device-log.js', args: { seconds: 5 } };
    let phase = 'before';
    await r.page.route('**/api/tether', async (route) => { try { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, jobs: phase === 'second' ? [job] : [] } }); } catch { /* a page of an earlier case */ } });
    await r.page.route('**/api/tether/job-done', (route) => { done.push(route.request().postDataJSON()); route.fulfill({ json: { ok: true } }); });
    await r.page.reload();
    await r.page.evaluate((c) => Object.assign(window.__cfg, c), r.kept);
    await openView(r.page, 'assets');
    /* The first read holds the cable, working (what the real first job does). */
    await r.page.evaluate(async () => { const usb = await window.__usb; window.__done = new Promise((res) => { window.__finish = res; }); void usb.lend('journal', () => window.__done, { owner: 'job:first' }); });
    await r.me.until('the first read works', async () => (await r.page.evaluate(async () => (await window.__usb).snapshot().state)) === 'busy');
    const opened = await r.page.evaluate(() => window.__io.open);
    phase = 'second';
    await r.page.reload();
    await r.page.evaluate((c) => Object.assign(window.__cfg, c), r.kept);
    await openView(r.page, 'assets');
    await r.page.evaluate(async () => { const usb = await window.__usb; window.__done = new Promise((res) => { window.__finish = res; }); void usb.lend('journal', () => window.__done, { owner: 'job:first' }); });
    await r.me.until('the first read works again', async () => (await r.page.evaluate(async () => (await window.__usb).snapshot().state)) === 'busy');
    await r.me.until('the request is among its assets', async () => (await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1);
    await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').click();
    await r.me.until('the second job is on its card', async () => (await r.page.locator('.job-card').count()) === 1, 20000);
    await r.me.until('the AI is told, at once', async () => done.length === 1, 8000);
    assert.equal(done[0].ok, false);
    assert.match(done[0].text, /^busy/);
    assert.equal(await r.page.locator('.job-card button.primary:visible').count(), 0, 'no second button');
    assert.equal(await r.page.evaluate(() => window.__io.open), opened, 'no port was opened for the second');
    await r.page.evaluate(() => window.__finish());
    assert.deepEqual(r.me.errors, []);
});

lending('(69) the AI\'s request is said in the person\'s language, as the screen says it: « Lire le journal du boîtier 5 s ? », never « device.log read its journal for 5 s ? »', { skip: SKIP }, async (t) => {
    for (const [locale, verb, module, want, where] of [['fr-FR', 'device.log', 'device-log.js', /^Lire le journal du boîtier 5 s ?/, /Port USB \(votre navigateur\)/], ['en-US', 'device.log', 'device-log.js', /^Read the box journal for 5 s\?/, /USB port \(your browser\)/], ['fr-FR', 'device.talk', 'device-talk.js', /^Parler au boîtier ?/, /Port USB/], ['en-US', 'device.talk', 'device-talk.js', /^Talk to the box\?/, /USB port/]]) {
        const r = await rigAi(t, { ports: true, locale });
        await aiAsks(r, { verb, module, args: { seconds: 5 } });
        await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
        const head = await text(r.page.locator('.parley-request-head').first());
        assert.match(head, want, `${locale} ${verb}: the title`);
        assert.doesNotMatch(head, /device\.(log|talk)/, 'no verb name on the screen');
        assert.match(head, where, `${locale} ${verb}: the place`);
        assert.deepEqual(r.me.errors, []);
    }
});

/* THE BOX IN "⋯" (27-12, the owner's choice "C allegee" of the 26-12 study): no pill in the top bar. The menu "⋯" has a
   line "Boitier" (only when a box is known and the browser does USB, never greyed): its state at the right (Branche / Pas
   branche / Occupe), its few actions under it. A dot on "⋯" (10 px or more, orange) ONLY for: the AI waits for the cable,
   a writing or a read in progress, an error -- never a green one. The one object under it all is the same (boxusb.js). */
const entry = (r) => r.page.locator('#usb-entry');
const dot = (r) => r.page.locator('#more-dot');
const known = (r) => r.page.addInitScript(() => { try { localStorage.setItem('clavarium-usb-box', '1'); } catch { /* */ } });
const openMore = async (r) => { if (await r.page.locator('#views-menu').isHidden()) await r.page.locator('#views-more').click(); };
const openEntry = async (r) => { await openMore(r); if (await r.page.locator('#usb-sub').isHidden()) await entry(r).click(); };
const closeMore = async (r) => { if (await r.page.locator('#views-menu').isVisible()) await r.page.locator('#views-more').click(); };
const stateOf = async (r) => { await openMore(r); const s = await entry(r).getAttribute('data-state'); await closeMore(r); return s; };
const sayOf = (r) => r.page.locator('#usb-entry .usb-state').innerText().then((x) => x.trim());
async function inChat(t, opts = {}, { knownBox = true } = {}) {
    const b = await bench(t);
    const size = opts.size ?? 'desktop'; const theme = opts.theme ?? 'light'; const locale = opts.locale ?? 'fr-FR';
    const me = await b.person({ locale, context: await b.browser.newContext({ viewport: SIZES[size], locale, hasTouch: size === 'phone' }) });
    const page = me.page;
    await page.addInitScript((theme) => { try { localStorage.setItem('clavarium-theme', theme); } catch { /* */ } }, theme);
    await page.addInitScript(fakeCable);
    if (knownBox) await page.addInitScript(() => { try { localStorage.setItem('clavarium-usb-box', '1'); } catch { /* */ } });
    if (opts.boxes !== 'real') await page.route('**/api/boxes', (route) => route.request().method() === 'GET' ? route.fulfill({ json: opts.boxes ?? [] }) : route.continue());
    if (opts.program) {
        await page.route('**/vendor/tether/device-flash.js', (route) => route.fulfill({ contentType: 'text/javascript', body: WRITING }));
        await page.route('**/api/boxes/firmware-about*', (route) => route.fulfill({ json: { present: true, name: 'Gambeli', version: '0.1.60', source: 'github' } }));
        await page.route('**/api/boxes/firmware', (route) => route.fulfill({ contentType: 'application/octet-stream', body: fullImage({ version: '0.1.60' }) }));
    }
    if (opts.ask) await page.route('**/api/tether', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { approvals: opts.ask(), jobs: [], changes: 1, targets: [] } }) : route.continue());
    await page.reload();
    await me.create('home');
    const set = (cfg) => page.evaluate((c) => Object.assign(window.__cfg, c), cfg);
    const r = { b, me, page, set };
    await me.until('the bar', async () => page.locator('#view-chat').isVisible());
    await me.until('the page is up', async () => (await page.evaluate(async () => Boolean(await window.__usb))) === true);
    return r;
}
const askOf = (verb = 'device.log') => () => [{ id: REQ, agent: { id: 'conversation:home', name: 'home' }, target: { id: 'usb-device', title: 'USB' }, verb, detail: 'read its journal for 5 s', card: { kind: 'device', action: 'log', seconds: 5 }, why: 'to see why it does not start', view: { title: 'Read the box journal?', sub: ['home'] } }];

test('(50) the header has no pill; no box known: no line, no dot; known but no USB in this browser: none either', { skip: SKIP }, async (t) => {
    const r = await inChat(t, {}, { knownBox: false });
    assert.equal(await r.page.locator('#usb, #usb-btn').count(), 0, 'no pill in the top bar, ever');
    await openMore(r);
    assert.equal(await entry(r).isVisible(), false, 'no box known: no line in ⋯');
    assert.equal(await dot(r).isVisible(), false, 'no dot');
    const q = await inChat(t, {}, { knownBox: true });
    await openMore(q);
    await q.me.until('a known box with USB: the line', async () => entry(q).isVisible());
    assert.equal(await q.page.locator('#usb, #usb-btn').count(), 0, 'no pill in the top bar');
    await q.page.addInitScript(() => { try { delete Navigator.prototype.serial; delete Navigator.prototype.usb; } catch { /* */ } });
    await q.page.reload();
    await q.me.until('the page is up', async () => (await q.page.evaluate(async () => Boolean(await window.__usb))) === true);
    await openMore(q);
    assert.equal(await entry(q).isVisible(), false, 'no USB here (iPhone, Firefox): no line, never greyed');
    assert.deepEqual(r.me.errors, []);
});

test('(51) a known box, not plugged: « Boîtier · Pas branché » in ⋯ and no dot; Brancher chooses the port; then « Branché », still no dot; Débrancher lets it go', { skip: SKIP }, async (t) => {
    const r = await inChat(t);
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online' });
    assert.equal(await dot(r).isVisible(), false, 'nothing waits: no dot (never a green one)');
    await openMore(r);
    await r.me.until('the line', async () => entry(r).isVisible());
    assert.equal(await entry(r).getAttribute('data-state'), 'off');
    assert.match(await entry(r).innerText(), /Boîtier/);
    assert.equal(await sayOf(r), 'Pas branché');
    await entry(r).click();
    await r.page.locator('#usb-sub [data-act="plug"]').click();
    await r.me.until('connected', async () => (await stateOf(r)) === 'ready');
    assert.equal(await r.page.evaluate(() => window.__io.isOpen), true);
    assert.equal(await dot(r).isVisible(), false, 'connected is calm: no dot');
    await openMore(r);
    assert.equal(await sayOf(r), 'Branché');
    await entry(r).click();
    assert.equal(await r.page.locator('#usb-sub [data-act="unplug"]').count(), 1);
    await r.page.locator('#usb-sub [data-act="unplug"]').click();
    await r.me.until('off again', async () => (await stateOf(r)) === 'off');
    assert.equal(await r.page.evaluate(() => window.__io.isOpen), false, 'the port is let go');
    assert.deepEqual(r.me.errors, []);
});

test('(52) while something works on the box: the dot on ⋯ is orange, the line says « Occupé » and offers nothing to tap', { skip: SKIP }, async (t) => {
    const r = await inChat(t);
    await r.page.evaluate(async () => { const usb = await window.__usb; window.__done = new Promise((res) => { window.__finish = res; }); void usb.lend('journal', () => window.__done, { owner: 'job:x' }); });
    await r.me.until('the dot', async () => dot(r).isVisible());
    assert.equal(await dot(r).getAttribute('data-why'), 'busy');
    await openMore(r);
    assert.equal(await entry(r).getAttribute('data-state'), 'busy');
    assert.equal(await sayOf(r), 'Occupé');
    assert.equal(await entry(r).getAttribute('data-attention'), 'true', 'same colour as the dot');
    assert.equal(await r.page.locator('#usb-sub button').count(), 0, 'nothing to open while it works');
    await closeMore(r);
    await r.page.evaluate(() => window.__finish());
    await r.me.until('free again, no dot', async () => !(await dot(r).isVisible()));
    assert.deepEqual(r.me.errors, []);
});

test('(53) the port taken elsewhere: orange dot, the line says « Erreur », the sub-lines say why, Réessayer and Débrancher', { skip: SKIP }, async (t) => {
    const r = await inChat(t);
    await r.set({ busy: true });
    await openEntry(r);
    await r.page.locator('#usb-sub [data-act="plug"]').click();
    await r.me.until('error', async () => (await stateOf(r)) === 'error');
    assert.equal(await dot(r).isVisible(), true, 'an error shows the dot');
    assert.equal(await dot(r).getAttribute('data-why'), 'error');
    await openMore(r);
    assert.equal(await sayOf(r), 'Erreur');
    await entry(r).click();
    assert.equal((await r.page.locator('#usb-sub .usb-why').innerText()).trim(), 'Port pris ailleurs');
    assert.equal(await r.page.locator('#usb-sub [data-act="unplug"]').count(), 1);
    await r.set({ busy: false, whoId: 'box-1', whoRoom: 'Salon' });
    await r.page.locator('#usb-sub [data-act="retry"]').click();
    await r.me.until('connected', async () => (await stateOf(r)) === 'ready');
    assert.equal(await dot(r).isVisible(), false, 'the error went: no dot');
    assert.deepEqual(r.me.errors, []);
});

test('(54) the AI waits for the cable (a device.* request): the dot on ⋯ is orange, the line is marked; once decided, both go', { skip: SKIP }, async (t) => {
    let waiting = true;
    const r = await inChat(t, { ask: () => (waiting ? askOf()() : []) });
    await r.me.until('the dot', async () => dot(r).isVisible(), 9000);
    assert.equal(await dot(r).getAttribute('data-why'), 'ask');
    const d = await dot(r).boundingBox();
    assert.ok(d.width >= 10 && Math.abs(d.width - d.height) <= 1, `a round dot, 10 px or more, on a desktop too: ${d.width}x${d.height}`);
    await openMore(r);
    assert.equal(await entry(r).getAttribute('data-attention'), 'true');
    assert.equal(await sayOf(r), 'L\'IA attend');
    await closeMore(r);
    waiting = false;
    await r.me.until('decided: no dot', async () => !(await dot(r).isVisible()), 9000);
    assert.deepEqual(r.me.errors, []);
});

test('(54b) another kind of request (not the cable) does not light the dot', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { ask: () => [{ ...askOf()()[0], verb: 'mail.send', target: { id: 'mail' } }] });
    await r.page.waitForTimeout(4500);
    assert.equal(await dot(r).isVisible(), false);
    assert.deepEqual(r.me.errors, []);
});

test('(55) a box known to the server: the line also offers Wi-Fi and Journal (the box\'s own tabs in Assets); Install goes to Assets', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { boxes: [{ id: 'b1', name: 'Salon', mine: true, state: 'online' }] });
    await openEntry(r);
    await r.me.until('the box is read', async () => (await r.page.locator('#usb-sub [data-act="wifi"]').count()) === 1);
    assert.equal(await r.page.locator('#usb-sub [data-act="install"]').count(), 1, 'install / update');
    assert.equal(await r.page.locator('#usb-sub [data-act="wifi"]').count(), 1, 'Wi-Fi of the box');
    assert.equal(await r.page.locator('#usb-sub [data-act="journal"]').count(), 1, 'its journal');
    await r.page.locator('#usb-sub [data-act="install"]').click();
    await r.me.until('Assets is open, on the box\'s own sheet', async () => (await r.page.locator('#assets-as .bo-sheet').count()) > 0);
    assert.deepEqual(r.me.errors, []);
});

test('(55b) with a real paired box: Wi-Fi opens its Wi-Fi tab, Journal its Log tab, on the box\'s page in Assets', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { boxes: 'real' });
    const { code } = (await r.me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    assert.ok(code, 'a pairing code');
    const box = (await r.me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    assert.ok(box.id, 'paired');
    const tabNow = () => r.page.locator('#assets-detail .box-tabs [aria-pressed="true"], #assets-detail .box-tabs [aria-selected="true"], #assets-detail .box-tabs [aria-checked="true"]').first().innerText();
    for (const [act, tab] of [['wifi', /Wi-Fi/], ['journal', /Journal|Log/]]) {
        await openEntry(r);
        await r.me.until('the box is read', async () => (await r.page.locator(`#usb-sub [data-act="${act}"]`).count()) === 1);
        await r.page.locator(`#usb-sub [data-act="${act}"]`).click();
        await r.me.until('its tab', async () => tab.test(await tabNow().catch(() => '')), 9000);
        await r.page.goBack().catch(() => {});
        await r.me.until('back in the chat', async () => r.page.locator('#view-chat').isVisible());
    }
    assert.deepEqual(r.me.errors, []);
});

test('(56) on a phone the bar keeps « Chat » and « ⋯ » alone in view; the dot is 10 px or more; the open menu stays on the screen', { skip: SKIP }, async (t) => {
    const r = await inChat(t, { size: 'phone', ask: askOf() });
    await r.me.until('the dot', async () => dot(r).isVisible(), 9000);
    const d = await dot(r).boundingBox();
    assert.ok(d.width >= 10 && d.height >= 10, `dot ${d.width}x${d.height}`);
    for (const id of ['#view-chat', '#views-more']) { const b = await r.page.locator(id).boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 390, `${id} inside the screen: ${b.x} ${b.width}`); }
    const more = await r.page.locator('#views-more').boundingBox();
    assert.ok(d.x >= more.x - 6 && d.x + d.width <= more.x + more.width + 8, 'the dot sits on the ⋯ button');
    await r.page.evaluate(() => { document.getElementById('name').textContent = 'Une conversation au nom vraiment très très long'; });
    for (const id of ['#view-chat', '#views-more']) { const b = await r.page.locator(id).boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 390, `a long name: ${id} stays inside the screen`); }
    await openEntry(r);
    const m = await r.page.locator('#views-menu').boundingBox();
    assert.ok(m.x >= 0 && m.x + m.width <= 390 && m.y + m.height <= 800, `the menu is inside the screen: ${JSON.stringify(m)}`);
    assert.deepEqual(r.me.errors, []);
});

test('(57) a box connected from the line is kept, and a use that comes after is not refused while nobody works on it', { skip: SKIP }, async (t) => {
    const r = await inChat(t);
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', networks: NETWORKS });
    await openEntry(r);
    await r.page.locator('#usb-sub [data-act="plug"]').click();
    await r.me.until('connected', async () => (await stateOf(r)) === 'ready');
    assert.deepEqual(await usbTry(r.page, 'journal'), { ok: true }, 'a connected box that nobody works on is free for a use');
    assert.deepEqual(r.me.errors, []);
});

test('(58) pictures of ⋯ and its dot: every state on three screens, both themes, both languages', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            for (const locale of size === 'tablet' ? ['fr-FR'] : ['fr-FR', 'en-US']) {
                await t.test(`pictures: ${size} ${theme} ${locale}`, async (tt) => {
                    let waiting = false;
                    const r = await inChat(tt, { size, theme, locale, ask: () => (waiting ? askOf()() : []) });
                    const lang = locale.slice(0, 2);
                    const shotBar = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await r.page.screenshot({ path: join(SHOTS, `more-${size}-${theme}-${lang}-${name}${SHOT_TAG}.png`), clip: { x: 0, y: 0, width: SIZES[size].width, height: 400 } }); } };
                    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online' });
                    await shotBar('1-off-closed');
                    await openEntry(r); await shotBar('2-off-menu');
                    await r.page.locator('#usb-sub [data-act="plug"]').click();
                    await r.me.until('connected', async () => (await stateOf(r)) === 'ready');
                    await shotBar('3-connected-closed');
                    await openMore(r); await shotBar('4-connected-menu'); await closeMore(r);
                    waiting = true;
                    await r.me.until('the dot', async () => dot(r).isVisible(), 9000);
                    await shotBar('5-ask-closed');
                    await openMore(r); await shotBar('6-ask-menu'); await closeMore(r);
                    waiting = false;
                    await r.me.until('no dot', async () => !(await dot(r).isVisible()), 9000);
                    await r.page.evaluate(async () => { const usb = await window.__usb; await usb.release(); window.__done = new Promise((res) => { window.__finish = res; }); void usb.lend('journal', () => window.__done, { owner: 'job:x' }); });
                    await r.me.until('the dot', async () => dot(r).isVisible());
                    await shotBar('7-busy-closed');
                    await openMore(r); await shotBar('8-busy-menu'); await closeMore(r);
                    await r.page.evaluate(() => window.__finish());
                    await r.me.until('off', async () => (await stateOf(r)) === 'off');
                    await r.set({ busy: true });
                    await openEntry(r); await r.page.locator('#usb-sub [data-act="plug"]').click();
                    await r.me.until('error', async () => (await stateOf(r)) === 'error');
                    await shotBar('9-error-closed');
                    await openEntry(r); await shotBar('10-error-menu');
                    assert.deepEqual(r.me.errors, []);
                });
            }
        }
    }
});

/* THE AI ASKS FOR THE BOX'S CABLE (26-12, the owner's try of beta 22): ONE gesture, on the request itself. Approving it gives the
   AI the port the one cable holds -- no second card, no second button, no list once the browser keeps the port. One short
   label a use (journal, talk), in the person's language. A cable that drops under a read is tried once more, then said in words. */
const REQ = '11111111-2222-4333-8444-555555555555';
async function aiAsks(r, { verb = 'device.log', module = 'device-log.js', args = { seconds: 5 }, already = false, beforeOpen = null } = {}) {
    const q = { id: REQ, agent: { id: 'conversation:home', name: 'home' }, target: { id: 'usb-device', title: 'USB' }, verb, detail: verb === 'device.talk' ? 'send 1 line to the device' : 'read its journal for 5 s', card: { kind: 'device', action: verb === 'device.talk' ? 'talk' : 'log', seconds: 5 }, why: 'to see why it does not start' };
    const view = demandeView(q, { conv: 'home' });
    const job = { id: 'job-ai', agent: 'conversation:home', verb, module, args };
    const st = { phase: already ? 'approved' : 'asking', decided: [], windowDecided: [], done: [], changes: 1 };
    await r.page.route('**/api/tether', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        try { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, changes: st.changes, approvals: st.phase === 'asking' ? [{ ...q, view }] : [], jobs: st.phase === 'approved' && !st.gone ? [job] : [] } }); } catch { /* a page of an earlier case */ }
    });
    await r.page.route('**/api/tether/decide', (route) => { st.decided.push(route.request().postDataJSON()); st.phase = 'approved'; st.changes++; route.fulfill({ json: { ok: true } }); });
    /* Inside the USB authorization window the page says yes itself (the server holds the window: its own tests); here the card's request is the stand-in. */
    await r.page.route('**/api/usb-window/decide', (route) => { st.windowDecided.push(route.request().postDataJSON().id); st.phase = 'approved'; st.changes++; route.fulfill({ json: { active: true, left: 600, audit: [] } }); });
    await r.page.route('**/api/tether/job-done', (route) => { st.done.push(route.request().postDataJSON()); st.phase = 'ended'; st.changes++; route.fulfill({ json: { ok: true } }); });
    await r.page.reload();
    await r.page.evaluate((c) => Object.assign(window.__cfg, c), r.kept);
    await beforeOpen?.();
    await openView(r.page, 'assets');
    await r.me.until('the request is among its assets', async () => (await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1);
    await r.page.locator('#cassets-rows [data-asset="demandes:mine"]').click();
    return st;
}
const askedCount = (r) => r.page.evaluate(() => window.__asked ?? 0);
const rigAi = async (t, opts = {}) => { const r = await rig(t, { size: 'desktop', ...opts }); await r.set({ journal: true, ports: opts.ports ?? true }); return r; };

lending('(60) the AI asks to read the journal: ONE tap on the request, the kept port is lent, the journal goes back to it -- no second card, no second button, no list', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    assert.match(await text(r.page.locator('.as-waits .hint')), /^Acceptez/, 'the line over the request is in French too');
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1);
    assert.equal(st.decided.length, 1);
    assert.equal(await text(r.page.locator('.job-card .job-place')), 'Terminé', 'Tether\'s own line is said in French (never « Done »)');
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.match(st.done[0].text, /boot: ok/, 'the journal of the box');
    assert.equal(await r.page.locator('.job-card button.primary:visible').count(), 0, 'no second button was offered');
    assert.equal(await askedCount(r), 0, 'the browser kept the port: no list');
    assert.equal(await r.page.evaluate(async () => { const s = (await window.__usb).snapshot(); return s.state; }), 'ready', 'the box is connected again by itself, nobody holds it');
    assert.deepEqual(r.me.errors, []);
});

lending('(61) no port kept yet: the tap on the request chooses it once (the browser\'s list); the job then runs with it, asking nothing more', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: false });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1);
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.equal(await askedCount(r), 1, 'the list was shown once, by the tap on the request');
    assert.equal(await r.page.locator('.job-card button.primary:visible').count(), 0, 'no second button');
    assert.deepEqual(r.me.errors, []);
});

lending('(61b) approved before the box was ever plugged (nothing granted): the card\'s one button chooses the port once and the journal runs -- never « absent »', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: false });
    const st = await aiAsks(r, { already: true });
    await r.me.until('the card', async () => (await r.page.locator('.job-card').count()) === 1);
    assert.equal(await askedCount(r), 0, 'nothing is asked of the person before the button');
    await r.page.locator('.job-card button.primary').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1);
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.equal(await askedCount(r), 1, 'the list, once, at that tap');
    assert.deepEqual(r.me.errors, []);
});

lending('(61c) the list of the tap on the request lasts longer than the 5 s the request is held: the job waits for it, the AI is not told « busy »', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: false });
    await r.set({ slowList: 9000 });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1, 30000);
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.doesNotMatch(String(st.done[0].text), /busy/i);
    assert.equal(await askedCount(r), 1);
    assert.deepEqual(r.me.errors, []);
});

test('(61d) pictures of the AI\'s journal card and of the writing that closes by itself: three screens, both themes', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            await t.test(`pictures: ${size} ${theme}`, async (tt) => {
                const r = await rigAi(tt, { ports: false, size, theme });
                await aiAsks(r, { already: true });
                await r.me.until('the card', async () => (await r.page.locator('.job-card').count()) === 1);
                await shoot(r.page, `c1-${size}-${theme}-carte-journal`);
                assert.deepEqual(r.me.errors, []);
            });
            await t.test(`pictures: file written ${size} ${theme}`, async (tt) => {
                const r = await aiFile(tt, { wifi: false, size, theme });
                await r.at('review');
                await r.sheet().locator('[data-act="write"]').click();
                await r.at('done');
                await shoot(r.page, `c1-${size}-${theme}-ecrit-sans-wifi`);
                assert.deepEqual(r.me.errors, []);
            });
        }
    }
});

const windowReady = (page) => page.waitForFunction(() => Boolean(window.__usbWin));
const bar = (page) => page.locator('#usb-bar');

lending('(64) the USB authorization: one tap in the menu, 15 min by default; the bar says the time left with Stop; Stop ends it', { skip: SKIP }, async (t) => {
    const r = await inChat(t);
    await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true });
    await windowReady(r.page);
    assert.equal(await bar(r.page).isVisible(), false, 'nothing without a tap');
    await openEntry(r);
    assert.match(await text(r.page.locator('#usb-sub .usbw-durations')), /^15 min ✓ 1 h Jusqu'à l'arrêt$/, 'three durations, the default marked; until stopped for an administrator');
    await r.page.locator('#usb-sub [data-act="usbw-15"]').click();
    await r.me.until('the bar', async () => bar(r.page).isVisible());
    assert.equal(await text(bar(r.page)), 'Autorisation USB : 15 min Arrêter');
    assert.equal(await askedCount(r), 0, 'the port the browser kept is opened by the same tap: no list');
    await r.me.until('connected', async () => (await r.page.evaluate(async () => (await window.__usb).snapshot().connected)) === true);
    await openEntry(r);
    assert.equal(await text(r.page.locator('#usb-sub [data-act="usbw-stop"]')), "Arrêter l'autorisation", 'the menu says how to stop, in French');
    await r.page.locator('#usb-bar-stop').click();
    await r.me.until('the bar is gone', async () => !(await bar(r.page).isVisible()));
    assert.deepEqual(r.me.errors, []);
});

lending('(65) inside the window the AI\'s journal is served with no card and no tap; stopped, the card stays as before', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    await windowReady(r.page);
    /* stopped at once: nothing is said yes to */
    await r.page.evaluate(async () => { await window.__usbWin.start(15); await window.__usbWin.stop(); });
    await r.page.waitForTimeout(3500);
    assert.equal(st.windowDecided.length, 0, 'no window: no yes of its own');
    assert.equal(await r.page.locator('.parley-request-yes').count(), 1, 'the card waits for a person, as before');
    /* open: the page says yes */
    await r.page.evaluate(() => window.__usbWin.start(15));
    await r.me.until('the AI has its answer', async () => st.done.length === 1, 20000);
    assert.equal(st.windowDecided.length, 1);
    assert.equal(st.decided.length, 0, 'no tap on the card');
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.equal(await askedCount(r), 0);
    assert.deepEqual(r.me.errors, []);
});

lending('(66) inside the window a checked file is written with no tap: the box is named in the bar, the writing is journaled (who, what, box, file, sum); a bad file is still refused', { skip: SKIP }, async (t) => {
    const bytes = fullImage({ version: '0.1.60' });
    const r = await aiFile(t, { bytes, wifi: false, windowFirst: true });
    await r.me.until('the AI is answered', async () => r.done.length === 1, 20000);
    assert.equal(r.done[0].ok, true, r.done[0].text);
    assert.equal(await r.flashed().then((f) => f.args.name), 'Salon');
    await r.me.until('journaled', async () => (await r.page.evaluate(async () => (await (await fetch('/api/usb-window')).json()).audit)).some((l) => l.what === 'flash' && l.box === 'Salon' && l.sha === sumOf(bytes).slice(0, 8)));
    assert.deepEqual(r.me.errors, []);
});

lending('(66b) inside the window a file that fails its checks is NOT written: refused, the AI told', { skip: SKIP }, async (t) => {
    const bytes = Buffer.from(fullImage({ version: '0.1.60' })); bytes[0] = 0x00;
    const r = await aiFile(t, { bytes, wifi: false, windowFirst: true });
    await r.me.until('the AI is answered', async () => r.done.length === 1, 20000);
    assert.equal(r.done[0].ok, false);
    assert.equal(await r.flashed(), null, 'nothing was written');
});

lending('(66c) the bar names the box while it is written', { skip: SKIP }, async (t) => {
    const r = await aiFile(t, { wifi: false, windowFirst: true });
    await r.set({ flash: 'hold' });
    await r.me.until('the bar says the box', async () => /Écriture dans « Salon »/.test(await text(bar(r.page)).catch(() => '')), 20000);
    await r.me.until('the writing is at its hold', async () => r.page.evaluate(() => typeof window.__release === 'function'));
    await r.page.evaluate(() => window.__release());
    await r.me.until('the bar is the time again', async () => /Autorisation USB : \d+ min/.test(await text(bar(r.page)).catch(() => '')), 20000);
});

test('(67) pictures of the USB authorization: menu, bar, writing named, ended, error -- three screens, both themes', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            const tag = `c2-${size}-${theme}`;
            await t.test(`pictures: menu and bar ${size} ${theme}`, async (tt) => {
                const r = await inChat(tt, { size, theme });
                await r.set({ whoId: 'box-1', whoRoom: 'Salon', whoWifi: 'online', ports: true });
                await windowReady(r.page);
                await openEntry(r);
                await shoot(r.page, `${tag}-1-menu-arret`);
                await r.page.locator('#usb-sub [data-act="usbw-15"]').click();
                await r.me.until('the bar', async () => bar(r.page).isVisible());
                await r.me.until('connected', async () => (await r.page.evaluate(async () => (await window.__usb).snapshot().connected)) === true);
                await closeMore(r);
                await shoot(r.page, `${tag}-2-barre`);
                await openEntry(r);
                await shoot(r.page, `${tag}-3-menu-actif`);
                await closeMore(r);
                await r.page.route('**/api/usb-window', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { active: false, admin: true, audit: [{ at: new Date().toISOString(), who: 'owner', what: 'end' }, { at: new Date().toISOString(), who: 'owner', what: 'device.log', conversation: 'home' }] } }) : route.continue()));
                await r.page.evaluate(() => window.__usbWin.refresh());
                await r.me.until('ended', async () => !(await bar(r.page).isVisible()));
                await openEntry(r);
                await shoot(r.page, `${tag}-4-menu-finie`);
                assert.deepEqual(r.me.errors, []);
            });
            await t.test(`pictures: writing ${size} ${theme}`, async (tt) => {
                const r = await aiFile(tt, { wifi: false, windowFirst: true, size, theme });
                await r.set({ flash: 'hold' });
                await r.me.until('the bar says the box', async () => /Écriture dans « Salon »/.test(await text(bar(r.page)).catch(() => '')), 20000);
                await shoot(r.page, `${tag}-5-ecriture`);
                await r.page.evaluate(() => window.__release());
                assert.deepEqual(r.me.errors, []);
            });
            await t.test(`pictures: error ${size} ${theme}`, async (tt) => {
                const r = await aiFile(tt, { wifi: false, windowFirst: true, size, theme });
                await r.set({ flash: 'write' });
                await r.me.until('the error', async () => (await r.sheet().count()) === 1 && (await r.state()) === 'err', 20000);
                await shoot(r.page, `${tag}-6-erreur`);
                assert.deepEqual(r.me.errors, []);
            });
        }
    }
});

test('(62) one short label for each use, in the person\'s language -- never « Flash … from this browser » for a journal', { skip: SKIP }, async (t) => {
    for (const [locale, module, verb, want, never] of [['fr-FR', 'device-log.js', 'device.log', 'Lire le journal du boîtier', /Flash/], ['fr-FR', 'device-talk.js', 'device.talk', 'Parler au boîtier', /Flash/], ['en-US', 'device-log.js', 'device.log', 'Read the box journal', /Flash/], ['en-US', 'device-talk.js', 'device.talk', 'Talk to the box', /Flash/]]) {
        await t.test(`${locale} ${module}`, async (tt) => {
            const r = await rigAi(tt, { ports: false, locale });
            await aiAsks(r, { verb, module, already: true, args: { seconds: 5, lines: ['info'] } });
            await r.me.until('the card', async () => (await r.page.locator('.job-card').count()) === 1);
            const said = await text(r.page.locator('.job-card'));
            assert.ok(said.includes(want), said);
            assert.doesNotMatch(said, never);
            assert.doesNotMatch(said, /from this browser/);
            assert.deepEqual(r.me.errors, []);
        });
    }
});

lending('(63) the cable drops under the read (transferIn): tried once more by itself; if it drops again the AI and the person are told in words and the port is handed back', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    await r.set({ failOpens: [2] });  /* open 1 is the tap's connection, 2 the job's first try */
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1);
    assert.equal(st.done[0].ok, true, `a single drop is tried again: ${st.done[0].text}`);
    assert.equal(st.done.length, 1, 'one answer only');
});

lending('(63b) the cable drops twice: the answer says so plainly (not « NetworkError: transferIn … ») and nothing stays open', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    await r.set({ failOpens: [2, 3] });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the AI has its answer', async () => st.done.length === 1);
    assert.equal(st.done[0].ok, false);
    assert.match(st.done[0].text, /^cable:/, 'a word the AI can act on');
    assert.doesNotMatch(st.done[0].text, /transferIn|NetworkError/);
    await r.me.until('the line for the person', async () => /câble/i.test(await r.page.locator('.job-card .job-place').innerText().catch(() => '')));
    assert.doesNotMatch(await r.page.locator('.job-card .job-place').innerText(), /transferIn|NetworkError/);
    assert.equal(await r.page.evaluate(() => window.__io.isOpen), false, 'the port is handed back');
    assert.equal(await r.page.evaluate(async () => (await window.__usb).snapshot().state !== 'busy'), true, 'the cable is free for the next use');
    assert.deepEqual(r.me.errors, []);
});

lending('(73a) the port was granted before the AI asked (kept by the browser, not connected here): the request is served at once with it -- no card, no button', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    const st = await aiAsks(r, { already: true });
    await r.me.until('the AI has its answer', async () => st.done.length === 1, 12000);
    assert.equal(st.done[0].ok, true, st.done[0].text);
    assert.equal(await r.page.locator('.job-card button.primary:visible').count(), 0, 'no button was ever needed');
    assert.deepEqual(r.me.errors, []);
});

test('(73b) a request that ended on the Tether side (no job-done from here, nothing else changed) leaves Demandes by itself', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: false });
    const st = await aiAsks(r, { already: true });
    await r.me.until('the card', async () => (await r.page.locator('.job-card').count()) === 1);
    st.gone = true;   /* the keeper dropped the job (timeout, taken back): the number of changes did not move */
    await r.me.until('the card is gone', async () => (await r.page.locator('.job-card').count()) === 0, 9000);
    assert.deepEqual(r.me.errors, []);
});

test('(64) after « Installé »: « Débranche puis rebranche le boîtier » comes first, then « Régler le Wi-Fi »; short in English too', { skip: SKIP }, async (t) => {
    for (const locale of ['fr-FR', 'en-US']) {
        await t.test(locale, async (tt) => {
            const r = await rig(tt, { locale });
            await r.set({ networks: NETWORKS });
            await r.open();
            await r.main().click();
            await r.at('done');
            const want = locale === 'fr-FR' ? 'Débranche puis rebranche le boîtier' : 'Unplug the box, then plug it back in';
            assert.equal(await text(r.sheet().locator('.bo-replug')), want);
            const order = await r.sheet().evaluate((root) => { const a = root.querySelector('.bo-replug'); const b = root.querySelector('[data-act="wifi"]'); return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); });
            assert.equal(order, true, 'the line is above the Wi-Fi button');
            await shoot(r.page, `pc-64-installe-${locale.slice(0, 2)}`);
            assert.deepEqual(r.me.errors, []);
        });
    }
});

test('(65) a Tether that cannot lend a port (the one pinned before 0.1.12): nothing starts by itself -- the card keeps its button, as before', { skip: SKIP }, async (t) => {
    const r = await rigAi(t, { ports: true });
    await r.page.route('**/vendor/tether/usb-port.js', (route) => route.fulfill({ status: 404, body: 'not found' }));
    const st = await aiAsks(r, { already: true, beforeOpen: () => r.page.evaluate(async () => { const usb = await window.__usb; const lease = usb.begin('plug', { owner: 'test:plug' }); await lease.connect({ click: true }); await lease.end(); }) });
    await r.page.waitForTimeout(1500);
    assert.equal(await r.page.locator('.job-card button.primary:visible').count(), 1, 'the person starts it, as before');
    assert.equal(st.done.length, 0, 'nothing was started on its own');
    assert.deepEqual(r.me.errors.filter((e) => !/usb-port|404|Failed to load/i.test(e)), []);
});

test('(66) pictures: « Installé » with the replug line, the AI\'s request, its card, the pill after the tap; three screens, both themes, both languages', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            for (const locale of size === 'tablet' ? ['fr-FR'] : ['fr-FR', 'en-US']) {
                await t.test(`pictures: ${size} ${theme} ${locale}`, async (tt) => {
                    const lang = locale.slice(0, 2);
                    const name = (n) => `p66-${size}-${theme}-${lang}-${n}`;
                    const a = await rig(tt, { size, theme, locale });
                    await a.set({ networks: NETWORKS });
                    await a.open();
                    await a.main().click();
                    await a.at('done');
                    await shoot(a.page, name('1-installe'));
                    assert.deepEqual(a.me.errors, []);
                    const r = await rig(tt, { size, theme, locale });
                    await r.set({ journal: true, ports: false, whoId: 'box-1', whoRoom: 'Salon' });
                    const st = await aiAsks(r);
                    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
                    await shoot(r.page, name('2-demande'));
                    await r.page.locator('.parley-request-yes').click();
                    await r.me.until('the AI has its answer', async () => st.done.length === 1);
                    await r.page.waitForTimeout(300);
                    await shoot(r.page, name('3-apres'));
                    assert.deepEqual(r.me.errors, []);
                    const w = await rig(tt, { size, theme, locale });
                    await w.set({ ports: false });
                    await aiAsks(w, { already: true });
                    await w.me.until('the card', async () => (await w.page.locator('.job-card').count()) === 1);
                    await shoot(w.page, name('4-carte'));
                    assert.deepEqual(w.me.errors, []);
                });
            }
        }
    }
});

/* THE JOIN NEVER ENDS (26-12, the owner's real box, beta 22): "Connexion…" turned with no end. The leg to the box (the code, the
   join) is capped; past it the sheet stops with one line that says what to do and "Reessayer". */
const toConnect = async (r, ssid = 'Maison') => {
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await toWifi(r);
    await r.sheet().locator('.bo-net', { hasText: ssid }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
};

test('(70) the box says « provisioning » and never more: the screen stops at the cap, says what to do, « Réessayer » gives the Wi-Fi back with the password kept', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, mode: 'silent' });
    await toConnect(r);
    await r.at('join');
    await r.me.until('the screen stops', async () => (await r.state()) === 'err', 9000);
    assert.equal(await r.sheet().getAttribute('data-kind'), 'join');
    assert.equal(await text(r.sheet().locator('h3')), 'Pas de connexion');
    assert.match(await text(r.sheet().locator('.bo-lead')), /mot de passe.*2,4 GHz.*débranchez/i);
    assert.equal(await text(r.main()), 'Réessayer');
    assert.equal(await r.sheet().locator('.bo-keep.calm').count(), 0, 'no « it restarts, that is normal » any more');
    await shoot(r.page, 'pc-70-sans-reponse');
    await r.set({ mode: 'ok' });
    await r.main().click();
    await r.at('wifi');
    assert.equal(await r.sheet().locator('.bo-pick input').inputValue(), 'motdepasse12', 'the password is kept');
    await r.main().click();
    await r.at('join');
    await pair(r);
    await r.at('done');
    assert.deepEqual(r.me.errors, []);
});

test('(71) the box answers « could not join »: a line that says the three things to check, one button', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, mode: 'badpass' });
    await toConnect(r);
    await r.at('err');
    assert.equal(await r.sheet().getAttribute('data-kind'), 'password');
    assert.match(await text(r.sheet().locator('.bo-lead')), /mot de passe.*2,4 GHz.*distance/i);
    assert.equal(await text(r.main()), 'Réessayer');
    await shoot(r.page, 'pc-71-refuse');
    assert.deepEqual(r.me.errors, []);
});

test('(72) a late answer (after the cap, before the box gives up): the screen stopped, then goes on by itself to « online »', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, mode: 'late', lateMs: 4500 });
    await toConnect(r);
    await r.me.until('the screen stops', async () => (await r.state()) === 'err', 9000);
    assert.equal(await r.sheet().getAttribute('data-kind'), 'join');
    await r.me.until('the late answer takes the screen back', async () => (await r.state()) === 'join', 9000);
    await pair(r);
    await r.at('done');
    assert.deepEqual(r.me.errors, []);
});

test('(73) the server never answers the pairing code: the screen stops at the cap too, never a wait with no end', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS });
    await r.page.route('**/api/boxes/code', () => { /* never answered */ });
    await toConnect(r);
    await r.at('join');
    await r.me.until('the screen stops', async () => (await r.state()) === 'err', 9000);
    assert.equal(await r.sheet().getAttribute('data-kind'), 'online');
    assert.equal(await text(r.main()), 'Réessayer');
    assert.deepEqual(r.me.errors, []);
});

test('(74) a box already on a Wi-Fi that never answers the change: the same stop', { skip: SKIP }, async (t) => {
    const r = await rig(t);
    await r.set({ networks: NETWORKS, whoId: 'box-1', whoWifi: 'online', mode: 'silent' });
    await r.open();
    await r.sheet().locator('[data-act="resume"]').click();
    await r.at('known');
    await r.sheet().locator('[data-act="change-wifi"]').click();
    await r.at('wifi');
    await r.sheet().locator('.bo-net', { hasText: 'Freebox' }).click();
    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
    await r.main().click();
    await r.me.until('the screen stops', async () => (await r.state()) === 'err', 9000);
    assert.equal(await r.sheet().getAttribute('data-kind'), 'join');
    assert.deepEqual(r.me.errors, []);
});

test('(75) pictures: « Connexion… », then the stop with « Réessayer » (nothing answered, then refused); three screens, both themes, both languages', { skip: SKIP || (!SHOTS && 'CLAVARIUM_SHOTS is not set') }, async (t) => {
    for (const size of ['desktop', 'tablet', 'phone']) {
        for (const theme of ['light', 'dark']) {
            for (const locale of ['fr-FR', 'en-US']) {
                await t.test(`pictures: ${size} ${theme} ${locale}`, async (tt) => {
                    const r = await rig(tt, { size, theme, locale });
                    const lang = locale.slice(0, 2);
                    const shot = async (name) => { mkdirSync(SHOTS, { recursive: true }); await r.page.waitForTimeout(250); await r.page.screenshot({ path: join(SHOTS, `join-${size}-${theme}-${lang}-${name}${SHOT_TAG}.png`) }); };
                    await r.set({ networks: NETWORKS, mode: 'silent' });
                    await r.open();
                    await r.sheet().locator('[data-act="resume"]').click();
                    await toWifi(r);
                    await r.sheet().locator('.bo-net', { hasText: 'Maison' }).click();
                    await r.sheet().locator('.bo-pick input').fill('motdepasse12');
                    await r.main().click();
                    await r.at('join');
                    await shot('1-connexion');
                    await r.me.until('the stop', async () => (await r.state()) === 'err', 9000);
                    await shot('2-sans-reponse');
                    await r.set({ mode: 'badpass' });
                    await r.main().click();
                    await r.at('wifi');
                    await r.main().click();
                    await r.me.until('refused', async () => (await r.state()) === 'err' && (await r.sheet().getAttribute('data-kind')) === 'password', 9000);
                    await shot('3-refuse');
                    assert.deepEqual(r.me.errors, []);
                });
            }
        }
    }
});

test('(60-old) with a Tether that does not lend its port: the tap on the request starts nothing by itself -- the card keeps its button, no port opened, nothing hangs', { skip: SKIP || LENDS }, async (t) => {
    const r = await rigAi(t, { ports: true });
    const st = await aiAsks(r);
    await r.me.until('the request card', async () => (await r.page.locator('.parley-request-yes').count()) === 1);
    const opened = await r.page.evaluate(() => window.__io.open);
    await r.page.locator('.parley-request-yes').click();
    await r.me.until('the card with its button', async () => (await r.page.locator('.job-card button.primary:visible').count()) === 1);
    assert.equal(await r.page.evaluate(() => window.__io.open), opened, 'no port was opened by the tap');
    assert.equal(st.done.length, 0, 'the AI is not answered before the person starts the job');
    assert.equal(await askedCount(r), 0, 'no list was shown');
    assert.deepEqual(r.me.errors, []);
});
