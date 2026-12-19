import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

/* A FRENCH PAGE SAYS NO ENGLISH (19-12, seen on #643's and the « Pourquoi ? » shots): Settings › Accounts -- each
   account's buttons, « You », the new account's « Email address » -- and a connected account's permissions line and
   its button (a Microsoft calendar here, answering nothing). */
const CAL = { id: 'home-calendar', title: 'Agenda — someone@example.com (Microsoft)', kind: 'calendar', connector: 'calendar', config: { provider: 'microsoft', user: 'someone@example.com' } };
const ENGLISH = /New password|\bDisable\b|\bEnable\b|\bYou\b|Email address|Locked|Permissions not checked yet|Check permissions|Re-check|Permissions:/;

test('French: the accounts and a connected account\'s permissions, without one English word', { skip: SKIP }, async (t) => {
    const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
    const connector = { run: async () => ({ text: 'listed', size: 0, events: [] }) };
    const b = await bench(t, { tetherTargets: [CAL], tetherConnectors: { calendar: connector }, operators: [OWNER, KID], members: [KID] });
    const me = await b.person({ as: OWNER, locale: 'fr-FR' });
    const { page } = me;
    await page.goto(`${b.origin}/?open=settings&at=operators`);
    const accounts = page.locator('#settings-ch-operators');
    await me.until('the accounts', async () => (await page.locator(`#operators-rows [data-email="${KID}"]`).count()) === 1);
    await me.until('in French', async () => /Supprimer ce compte/.test(await accounts.innerText()));
    const said = await accounts.evaluate((n) => n.textContent);
    assert.doesNotMatch(said, ENGLISH, 'the accounts, in French');
    assert.match(said, /Nouveau mot de passe/);
    assert.match(said, /Désactiver/);
    await page.goto(`${b.origin}/?open=assets&a=${encodeURIComponent(`connexion:${CAL.id}`)}`);
    const perms = page.locator('#assets-detail .as-perms');
    await me.until('its permissions', async () => (await perms.count()) === 1);
    assert.doesNotMatch(await perms.evaluate((n) => n.textContent), ENGLISH, 'its permissions, in French');
    assert.match(await perms.innerText(), /Vérifier les autorisations/);
    assert.deepEqual(me.errors, []);
});
