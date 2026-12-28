/* SETTINGS IN FOUR TABS (19-12, first-glance audit, simplification 3): Settings open on the essential -- General,
   This device, Sharing & access, Advanced --; the gauges, the version, the Wi-Fi and « Restart… » are one discreet
   line atop Advanced. Every chapter of before is still reached, by its tab, by its link, by the search; a member sees
   the same page, filtered: This device alone. On a computer, a tablet and a phone, light and dark, in French.
   SHOTS=dir: the screens, for the owner to see. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.SHOTS;
const OWNER = 'owner@example.com'; const DAD = 'papa@example.com';
const TABS = { general: 'Général', device: 'Cet appareil', access: 'Partage et accès', advanced: 'Avancé' };
/* What each tab shows to an administrator (the chapters hidden by the server's state -- Usage, Voice, API keys -- aside). */
const SHOWN = {
    general: ['s-features', 's-general', 's-words', 's-dictation', 's-shortcuts', 's-thread'],
    device: ['s-screen', 's-alerts'],
    access: ['s-operators', 's-remote-screen', 's-binders'],
    advanced: ['s-about', 's-resources', 's-machines', 's-network', 's-boxes', 's-updates', 's-events', 's-jobs', 's-load', 's-logs', 's-backup', 's-advanced'],
};
const SCREENS = { ordinateur: { viewport: { width: 1440, height: 900 } }, tablette: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }, telephone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };

test('Settings in four tabs: the essential first, the gauges one line in Advanced, every chapter reached; a member: This device alone', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const owner = await b.person({ as: OWNER });
    await owner.create('famille', 'Shell', { chat: false });
    for (const [screen, options] of Object.entries(SCREENS)) {
        for (const scheme of ['light', 'dark']) {
            const context = await b.browser.newContext({ ...options, colorScheme: scheme, locale: 'fr-FR', extraHTTPHeaders: { 'x-forwarded-email': OWNER } });
            await context.addInitScript((theme) => { try { localStorage.setItem('clavarium-theme', theme); } catch { /* an opaque page */ } }, scheme);
            const me = await b.person({ context, at: '/?open=settings' });
            const p = me.page; const at = `${screen}-${scheme}`;
            await me.until(`${at}: Settings`, async () => p.locator('#settings').isVisible(), 20_000);
            /* Four tabs, in French; General first. */
            await me.until(`${at}: four tabs`, async () => (await p.locator('#settings-nav button[data-group]:visible').allInnerTexts()).join('|') === Object.values(TABS).join('|'));
            assert.equal(await p.locator('#settings').getAttribute('data-tab'), 'general');
            /* Every tab in sight, none scrolled out of the screen (a phone: two rows of two). */
            for (const box of await p.locator('#settings-nav button[data-group]:visible').evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, w: innerWidth, t: b.textContent }; }))) assert.ok(box.l >= 0 && box.r <= box.w + 0.5, `${at}: ${box.t} in sight`);
            /* No gauge, no version, no « Redémarrer… » on General. */
            assert.equal(await p.locator('#settings-hand').isVisible(), false, `${at}: no gauge on General`);
            assert.equal(await p.locator('#hand-restart').isVisible(), false);
            await me.until(`${at}: Features`, async () => (await p.locator('#settings-features').innerText().catch(() => '')).length > 20, 20_000);
            await p.waitForTimeout(600);
            if (SHOTS) await p.screenshot({ path: join(SHOTS, `apres-general-${at}.png`) });
            /* Each tab: its chapters, and none of another tab's. */
            for (const [key, chapters] of Object.entries(SHOWN)) {
                await p.locator(`#settings-nav button[data-group="${key}"]`).click();
                await me.until(`${at}: ${key}`, async () => (await p.locator('#settings').getAttribute('data-tab')) === key);
                const seen = await p.locator('#settings details.chapter:visible').evaluateAll((all) => all.map((d) => d.dataset.chapter));
                assert.deepEqual(seen.filter((c) => !['s-usage', 's-wake', 's-apikeys'].includes(c)), chapters, `${at}: ${key}`);
            }
            /* Advanced: the gauges, the version, the Wi-Fi's place, « Redémarrer… » -- one discreet line, first. */
            await me.until(`${at}: the line at hand`, async () => p.locator('#settings-hand').isVisible() && /\d+ %/.test(await p.locator('#settings-tiles').innerText()), 20_000);
            assert.equal(await p.locator('#hand-restart').isVisible(), true);
            const hand = await p.locator('#settings-hand').boundingBox();
            const about = await p.locator('#settings-ch-about').boundingBox();
            assert.ok(hand.y < about.y, `${at}: first in Advanced`);
            assert.ok(hand.height <= (screen === 'ordinateur' ? 72 : 160), `${at}: discreet (${hand.height} px)`);
            await p.waitForTimeout(400);
            if (SHOTS) await p.screenshot({ path: join(SHOTS, `apres-avance-${at}.png`) });
            if (screen === 'ordinateur' && scheme === 'light') {
                for (const key of ['device', 'access']) { await p.locator(`#settings-nav button[data-group="${key}"]`).click(); await p.waitForTimeout(300); if (SHOTS) await p.screenshot({ path: join(SHOTS, `apres-${key === 'device' ? 'appareil' : 'partage'}-${at}.png`) }); }
                /* A tap on a gauge opens Resources. */
                await p.locator('#settings-nav button[data-group="advanced"]').click();
                await p.locator('#settings-tiles .tile').first().click();
                await me.until('Resources opened', async () => p.locator('#settings-server-top').evaluate((d) => d.open));
                /* « Chercher une mise à jour » of the line: Updates opened. */
                await p.locator('#hand-check').click();
                await me.until('Updates opened', async () => p.locator('#settings-updates-top').evaluate((d) => d.open));
                /* From General, the search finds a setting of Advanced (« Réserve »), and the gauge's chapter. */
                await p.locator('#settings-nav button[data-group="general"]').click();
                await p.locator('#settings .settings-search').fill('wi-fi');
                await me.until('the search finds the network', async () => p.locator('#settings-wifi-top').isVisible());
                await p.locator('#settings .settings-search').fill('');
                /* A link of the server (an alert's) lands on its chapter, whatever tab was kept. */
                for (const [link, id] of [['machines', '#settings-ch-machines'], ['updates', '#settings-updates-top'], ['resources', '#settings-server-top'], ['operators', '#settings-ch-operators']]) {
                    await p.goto(`${b.origin}/?open=settings&at=${link}`);
                    await me.until(`?at=${link}`, async () => (await p.locator(id).isVisible()) && p.locator(id).evaluate((d) => d.open), 20_000);
                }
            }
            assert.deepEqual(me.errors, [], at);
            await context.close();
        }
    }
    /* A tab kept by a device before the four (« Diagnostics »): the one that holds its chapters now. */
    const old = await b.browser.newContext({ viewport: { width: 1200, height: 760 }, extraHTTPHeaders: { 'x-forwarded-email': OWNER } });
    await old.addInitScript(() => { try { if (!sessionStorage.getItem('once')) { localStorage.setItem('clavarium-tab-settings', 'diagnostics'); sessionStorage.setItem('once', '1'); } } catch { /* */ } });
    const back = await b.person({ context: old, at: '/?open=settings' });
    await back.until('Advanced, for Diagnostics', async () => (await back.page.locator('#settings').getAttribute('data-tab')) === 'advanced', 20_000);
    await old.close();
    /* A member: the same page, filtered -- This device alone, no gauge. */
    for (const phone of [false, true]) {
        const dad = await b.person({ as: DAD, phone, locale: 'fr-FR', at: '/?open=settings' });
        const p = dad.page;
        await dad.until('his Settings', async () => p.locator('#settings').isVisible(), 20_000);
        await dad.until('This device alone', async () => (await p.locator('#settings-nav button[data-group]:visible').allInnerTexts()).join('|') === 'Cet appareil');
        assert.equal(await p.locator('#settings-hand').isVisible(), false);
        assert.deepEqual(await p.locator('#settings details.chapter:visible').evaluateAll((all) => all.map((d) => d.dataset.chapter)), ['s-screen']);
        if (SHOTS) await p.screenshot({ path: join(SHOTS, `apres-membre-${phone ? 'telephone' : 'ordinateur'}-light.png`) });
        assert.deepEqual(dad.errors, []);
    }
});
