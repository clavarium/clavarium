import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* WHO CAN REACH IT, AND WHY, folded (19-12, the owner on an asset's panel, a French page): « Personnes ayant accès »
   shows its settings; who can reach it and why, and what a level is, wait behind a discreet « Pourquoi ? » -- and
   that line is French, never « A level is: ... » on a French page. An access of Tether (a calendar here, answering
   nothing). With CLAVARIUM_SHOTS, pictures on a computer, a tablet and a phone, light and dark, folded and open. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const TAG = process.env.CLAVARIUM_SHOTS_TAG ?? 'run';
const CAL = { id: 'home-calendar', title: 'Agenda — someone@example.com (Microsoft)', kind: 'calendar', connector: 'calendar', config: { provider: 'microsoft', user: 'someone@example.com' } };

test('an access\'s panel, French: who can reach it folded behind « Pourquoi ? », the levels\' line in French with it', { skip: SKIP }, async (t) => {
    const connector = { run: async () => ({ text: 'listed', size: 0, events: [] }) };
    const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
    const b = await bench(t, { tetherTargets: [CAL], tetherConnectors: { calendar: connector }, operators: [OWNER, KID], members: [KID] });
    const me = await b.person({ as: OWNER, locale: 'fr-FR' });
    const { page } = me;
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
    for (const [width, height, screen] of [[1280, 800, 'desktop'], [820, 1180, 'tablet'], [390, 844, 'phone']]) {
        for (const scheme of ['light', 'dark']) {
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate((s) => { try { localStorage.setItem('clavarium-theme', s); } catch { /* none */ } }, scheme);
            await page.goto(`${b.origin}/?open=assets&a=${encodeURIComponent(`connexion:${CAL.id}`)}`);
            const block = page.locator('#assets-detail .access-who[data-kind="access"]');
            await me.until('its people', async () => /Personnes ayant accès/.test(await block.innerText().catch(() => ''))).catch(async (error) => {
                throw new Error(`${error.message}; the panel says: ${(await page.locator('#assets-detail').innerText().catch(() => '?')).slice(0, 600)}`);
            });
            await block.scrollIntoViewIfNeeded();
            if (SHOTS) await page.screenshot({ path: join(SHOTS, `why-${TAG}-${screen}-${scheme}-folded.png`) });
            const detail = await page.locator('#assets-detail').innerText();
            assert.doesNotMatch(detail, /A level is/, `${screen} ${scheme}: no English sentence on a French page`);
            assert.doesNotMatch(detail, /Tous les autres/, `${screen} ${scheme}: who can reach it, folded at first`);
            await block.locator('summary.access-who-why-open', { hasText: 'Pourquoi ?' }).click();
            await me.until('opened', async () => /Tous les autres\s+aucun accès/.test(await block.innerText()));
            assert.match(await block.innerText(), /Un niveau : Surveiller/, 'what a level is, in the same fold, in French');
            if (SHOTS) await page.screenshot({ path: join(SHOTS, `why-${TAG}-${screen}-${scheme}-open.png`) });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${screen}: nothing wider than the screen`);
        }
    }
    assert.deepEqual(me.errors, []);
});
