import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* MICROSOFT FILES FROM THE CONNECT FORM (#521): Files next to mail, calendar and contacts, not ticked at first; after
   the sign-in, the drives the account reaches, none ticked when several; Add makes them, the form put away. A drive that
   refuses: said, the list kept. An account connected before files: "sign in again". Microsoft and the server's
   answers are stood in for by the page's routes (the server side is proved in test/accounts.test.mjs and
   test/tether-msfiles.test.mjs). On a desktop, a tablet and a phone, light and dark, nothing wider than the screen. */
const USER = 'alice@example.com';
const MAIL = { id: 'mail-microsoft-alice-example-com', kind: 'mail', title: `Mail — ${USER} (Microsoft)` };
const DRIVES = [
    { id: 'b!own', title: `OneDrive — ${USER}`, kind: 'onedrive' },
    { id: 'b!team', title: 'SharePoint · Team · Documents', kind: 'sharepoint' },
    { id: 'b!sales', title: 'SharePoint · Sales and customer contracts · Signed contracts 2026', kind: 'sharepoint' },
];
const MADE = [{ id: 'files-microsoft-alice-example-com', kind: 'files', title: DRIVES[0].title }, { id: 'files-sharepoint-team-documents-a1b2c3', kind: 'files', title: DRIVES[1].title }];
const shots = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name, what = '#connexion-box') => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.locator(what).screenshot({ path: join(shots, `${name}.png`) }); };
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

for (const screen of ['desktop', 'tablet', 'phone']) {
    const phone = screen === 'phone';
    test(`Microsoft files from Connect (${screen}): signed in, the drives picked`, { skip: SKIP }, async (t) => {
        const b = await bench(t, { tetherTargets: [
            ...[MAIL, ...MADE].map((m) => ({ id: m.id, title: m.title, kind: m.kind, connector: m.kind === 'files' ? 'graph' : m.kind, config: { provider: 'microsoft', user: USER } })),
            { id: 'mail-microsoft-old-example-com', title: 'Mail — old@example.com (Microsoft)', kind: 'mail', connector: 'mail', config: { provider: 'microsoft', user: 'old@example.com', authorizedKinds: ['mail', 'calendar', 'contacts'] } },
        ] });
        const me = await b.person({ phone });
        const { page } = me;
        if (screen === 'tablet') await page.setViewportSize({ width: 820, height: 1180 });
        const form = page.locator('#connexion-box');
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();
        await me.addAsset('agenda');
        await me.until('the Connect form', async () => form.isVisible());
        await page.locator('#connexion-provider button[data-provider="microsoft"]').click();
        await me.until('Files offered', async () => page.locator('#connexion-files').isVisible());
        assert.equal(await page.locator('#connexion-files').isChecked(), false, 'not ticked at first');
        await page.fill('#connexion-email', USER);
        await page.locator('#connexion-files').check();
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            await shot(page, `ms-form-${screen}-${dark ? 'dark' : 'light'}`);
        }
        await page.emulateMedia({ colorScheme: 'light' });

        /* The sign-in: its page in a tab, the address pasted back. */
        const asked = {};
        await page.context().route('https://login.microsoftonline.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Sign in</title>' }));
        await page.route('**/api/accounts/consent', (r) => { asked.consent = r.request().postDataJSON(); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1' }) }); });
        await page.route('**/api/accounts/connect', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'microsoft', user: USER, targets: [MAIL], authorized: ['mail', 'files'], denied: [], files: 'pick-1' }) }));
        let listed = 0;
        await page.route('**/api/accounts/microsoft/drives', async (r) => { asked.drives = r.request().postDataJSON(); listed += 1; await new Promise((x) => setTimeout(x, 400)); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: USER, drives: DRIVES }) }); });
        let tries = 0;
        await page.route('**/api/accounts/microsoft/files', (r) => { asked.files = r.request().postDataJSON(); tries += 1;
            return tries === 1 ? r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: `${DRIVES[2].title}: not allowed.` }) })
                : r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'microsoft', user: USER, targets: MADE, authorized: ['files'], denied: [] }) }); });
        const popup = page.waitForEvent('popup');
        await page.locator('#connexion-open').click();
        const tab = await popup; await tab.close();
        assert.deepEqual(asked.consent, { provider: 'microsoft', user: USER, kinds: ['files', 'mail'] });
        await page.fill('#connexion-code', 'http://127.0.0.1:47813/?code=c&state=s');
        await page.locator('#connexion-code').blur();
        await page.locator('#connexion-connect').click();
        await me.until('reading the drives', async () => /Reading your files/.test(await page.locator('#connexion-drives-said').innerText().catch(() => '')));
        await me.until('the drives listed', async () => (await page.locator('#connexion-drives-list input[type="checkbox"]').count()) === 3);
        assert.deepEqual(asked.drives, { pick: 'pick-1' });
        assert.equal(await page.locator('#connexion-open').isVisible(), false, 'no second sign-in button');
        assert.deepEqual(await page.locator('#connexion-drives-list input[type="checkbox"]').evaluateAll((xs) => xs.map((x) => x.checked)), [false, false, false], 'nothing ticked for the person: several to choose from');
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            assert.ok(await fits(page), 'fits the screen');
            await shot(page, `ms-drives-${screen}-${dark ? 'dark' : 'light'}`);
        }
        /* One that refuses: said, the list kept as it was. */
        await page.locator('#connexion-drives-add').click();
        await me.until('one asked for', async () => /Choose at least one/.test(await page.locator('#connexion-error').innerText().catch(() => '')));
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(0).check();
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(2).check();
        await page.locator('#connexion-drives-add').click();
        await me.until('the refusal said', async () => /Signed contracts 2026: not allowed/.test(await page.locator('#connexion-error').innerText().catch(() => '')));
        assert.deepEqual(asked.files, { pick: 'pick-1', drives: ['b!own', 'b!sales'] });
        assert.equal(await page.locator('#connexion-drives-list input[type="checkbox"]').count(), 3, 'the list kept');
        await shot(page, `ms-refused-${screen}-dark`);
        await page.emulateMedia({ colorScheme: 'light' });
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(2).uncheck();
        await page.locator('#connexion-drives-list input[type="checkbox"]').nth(1).check();
        await page.locator('#connexion-drives-add').click();
        await me.until('made: the form put away', async () => !(await form.isVisible()), 15_000);
        assert.deepEqual(asked.files.drives, ['b!own', 'b!team']);
        assert.equal(listed, 1);
        await me.until('the OneDrive listed', async () => (await page.locator(`#assets-rows .as-row[data-asset="connexion:${MADE[0].id}"]`).count()) === 1, 15_000);

        /* An account connected before files: its permissions say to sign in again. */
        await page.goto(`${b.origin}/`);
        await me.openAccess('assets');
        await page.locator('#assets-rows .as-row[data-asset="connexion:mail-microsoft-old-example-com"]').click();
        const detail = page.locator('#assets-detail');
        await me.until('sign in again said', async () => /Files: sign in again to add them\./.test(await detail.innerText().catch(() => '')), 15_000);
        assert.match(await detail.innerText(), /files ✗/);
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            await shot(page, `ms-old-account-${screen}-${dark ? 'dark' : 'light'}`, '#assets-detail');
        }
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}
