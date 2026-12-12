import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* GOOGLE DRIVE FROM THE CONNECT FORM (#521): Files next to mail, calendar and contacts, not ticked at first; the
   person's own Google app folded under Advanced (11-12), its ID and secret sent with the consent only when typed;
   after the sign-in, My Drive and the shared drives, none ticked when several; Add makes them, the form put away.
   Google and the server's answers are stood in for by the page's routes (the server side is proved in
   test/accounts.test.mjs and test/tether-gdrive.test.mjs). On a desktop, a tablet and a phone, light and dark,
   nothing wider than the screen. */
const USER = 'alice@example.com';
const MAIL = { id: 'mail-google-alice-example-com', kind: 'mail', title: `Mail — ${USER} (Google)` };
const DRIVES = [
    { id: 'mydrive', title: `Google Drive — ${USER}`, kind: 'mydrive' },
    { id: '0AAteam', title: 'Shared drive · Team', kind: 'shared' },
    { id: '0ABsales', title: 'Shared drive · Sales and customer contracts 2026', kind: 'shared' },
];
const MADE = [{ id: 'files-google-alice-example-com', kind: 'files', title: DRIVES[0].title }, { id: 'files-gdrive-team-a1b2c3', kind: 'files', title: DRIVES[1].title }];
const OWN_ID = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';
const shots = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name, what = '#connexion-box') => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.locator(what).screenshot({ path: join(shots, `${name}.png`) }); };
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

for (const screen of ['desktop', 'tablet', 'phone']) {
    const phone = screen === 'phone';
    test(`Google files from Connect (${screen}): own app folded, signed in, the drives picked`, { skip: SKIP }, async (t) => {
        const b = await bench(t, { tetherTargets: [...[MAIL, ...MADE].map((m) => ({ id: m.id, title: m.title, kind: m.kind, connector: m.kind === 'files' ? 'gdrive' : m.kind, config: { provider: 'google', user: USER } }))] });
        const me = await b.person({ phone });
        const { page } = me;
        if (screen === 'tablet') await page.setViewportSize({ width: 820, height: 1180 });
        const form = page.locator('#connexion-box');
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();
        await me.addAsset('agenda');
        await me.until('the Connect form', async () => form.isVisible());
        await me.until('Files offered for Google', async () => page.locator('#connexion-files').isVisible());
        assert.equal(await page.locator('#connexion-files').isChecked(), false, 'not ticked at first');
        assert.equal(await page.locator('#connexion-own').isVisible(), true, 'the own-app fold is there');
        assert.equal(await page.locator('#connexion-client-id').isVisible(), false, 'folded');
        assert.match(await page.locator('#connexion-own-summary').innerText(), /your own Google app/);
        await page.fill('#connexion-email', USER);
        await page.locator('#connexion-files').check();
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            assert.ok(await fits(page), 'fits the screen');
            await shot(page, `g-form-${screen}-${dark ? 'dark' : 'light'}`);
        }
        await page.locator('#connexion-own-summary').click();
        await me.until('the fold open', async () => page.locator('#connexion-client-id').isVisible());
        assert.match(await page.locator('#connexion-own-guide a').getAttribute('href'), /^https:\/\/console\.cloud\.google\.com\/apis\/credentials/);
        await page.fill('#connexion-client-id', OWN_ID);
        await page.fill('#connexion-client-secret', 'GOCSPX-a-secret');
        await me.until('the notice says your app', async () => /your own app/.test(await page.locator('#connexion-notice').innerText()));
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            assert.ok(await fits(page), 'fits the screen');
            await shot(page, `g-own-${screen}-${dark ? 'dark' : 'light'}`);
        }
        await page.emulateMedia({ colorScheme: 'light' });
        /* Microsoft has its own fold; back to Google, it is empty again. */
        await page.locator('#connexion-provider button[data-provider="microsoft"]').click();
        assert.match(await page.locator('#connexion-own-summary').innerText(), /your own Microsoft app/);
        await page.locator('#connexion-provider button[data-provider="nextcloud"]').click();
        assert.equal(await page.locator('#connexion-own').isVisible(), false, 'no app for Nextcloud');
        await page.locator('#connexion-provider button[data-provider="google"]').click();
        assert.equal(await page.locator('#connexion-client-id').inputValue(), '');
        await page.fill('#connexion-email', USER);
        await page.locator('#connexion-files').check();
        await page.locator('#connexion-own-summary').click();
        await page.fill('#connexion-client-id', OWN_ID);
        await page.fill('#connexion-client-secret', 'GOCSPX-a-secret');

        /* The sign-in: its page in a tab, the address pasted back. */
        const asked = {};
        await page.context().route('https://accounts.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Sign in</title>' }));
        await page.route('**/api/accounts/consent', (r) => { asked.consent = r.request().postDataJSON(); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://accounts.google.com/o/oauth2/auth?x=1' }) }); });
        await page.route('**/api/accounts/connect', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'google', user: USER, targets: [MAIL], authorized: ['mail', 'files'], denied: [], files: 'pick-1' }) }));
        await page.route('**/api/accounts/google/drives', async (r) => { asked.drives = r.request().postDataJSON(); await new Promise((x) => setTimeout(x, 300)); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: USER, drives: DRIVES }) }); });
        await page.route('**/api/accounts/google/files', (r) => { asked.files = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'google', user: USER, targets: MADE, authorized: ['files'], denied: [] }) }); });
        await page.locator('#connexion-client-secret').blur();
        const popup = page.waitForEvent('popup');
        await page.locator('#connexion-open').click();
        const tab = await popup; await tab.close();
        assert.deepEqual(asked.consent, { provider: 'google', user: USER, kinds: ['files', 'mail', 'calendar', 'contacts'], clientId: OWN_ID, clientSecret: 'GOCSPX-a-secret' });
        await page.fill('#connexion-code', 'http://127.0.0.1:47813/?code=c&state=s');
        await page.locator('#connexion-code').blur();
        await page.locator('#connexion-connect').click();
        await me.until('the drives listed', async () => (await page.locator('#connexion-drives-list input[type="checkbox"]').count()) === 3);
        assert.deepEqual(asked.drives, { pick: 'pick-1' });
        assert.equal(await page.locator('#connexion-own').isVisible(), false, 'the fold put away while picking');
        assert.deepEqual(await page.locator('#connexion-drives-list input[type="checkbox"]').evaluateAll((xs) => xs.map((x) => x.checked)), [false, false, false]);
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            assert.ok(await fits(page), 'fits the screen');
            await shot(page, `g-drives-${screen}-${dark ? 'dark' : 'light'}`);
        }
        await page.emulateMedia({ colorScheme: 'light' });
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(0).check();
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(1).check();
        await page.locator('#connexion-drives-add').click();
        await me.until('made: the form put away', async () => !(await form.isVisible()), 15_000);
        assert.deepEqual(asked.files, { pick: 'pick-1', drives: ['mydrive', '0AAteam'] });
        await me.until('My Drive listed', async () => (await page.locator(`#assets-rows .as-row[data-asset="connexion:${MADE[0].id}"]`).count()) === 1, 15_000);
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}
