import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* A NEXTCLOUD ACCOUNT FROM THE CONNECT FORM (#521): its server instead of an email, files, calendar and contacts
   ticked; Sign in opens the Nextcloud's page in a tab in the click itself, then the page asks the server until the
   account is made (the server and the Nextcloud are stood in for by the page's routes: the Login Flow itself is
   proved in test/accounts.test.mjs). An app password typed, on a server that does not answer: said, nothing kept,
   the password field emptied. On a desktop and a phone, light and dark, nothing wider than the screen. */
const ACCOUNT = 'alice@cloud.example.com';
const MADE = ['files', 'calendar', 'contacts'].map((k) => ({ id: `${k}-nextcloud-alice-cloud-example-com`, kind: k, title: `${{ files: 'Files', calendar: 'Agenda', contacts: 'Contacts' }[k]} — ${ACCOUNT} (Nextcloud)` }));
const shots = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name) => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.locator('#connexion-box').screenshot({ path: join(shots, `${name}.png`) }); };

for (const phone of [false, true]) {
    test(`a Nextcloud account from Connect (${phone ? 'phone' : 'desktop'}): signed in in its own tab, or an app password`, { skip: SKIP }, async (t) => {
        const b = await bench(t, { tetherTargets: MADE.map((m) => ({ id: m.id, title: m.title, kind: m.kind, connector: m.kind === 'files' ? 'webdav' : m.kind, config: {} })) });
        const me = await b.person({ phone });
        const { page } = me;
        const form = page.locator('#connexion-box');
        /* The theme as the device says, so that light and dark are both seen. */
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();
        await me.addAsset('agenda');
        await me.until('the Connect form', async () => form.isVisible());
        await page.locator('#connexion-provider button[data-provider="nextcloud"]').click();
        assert.equal(await page.locator('#connexion-email').isVisible(), false, 'no email asked');
        assert.equal(await page.locator('#connexion-server').isVisible(), true, 'its server asked');
        assert.equal(await page.locator('#connexion-mail').isVisible(), false, 'no mail');
        for (const k of ['files', 'calendar', 'contacts']) assert.equal(await page.locator(`#connexion-${k}`).isChecked(), true, `${k} ticked`);
        assert.equal(await page.locator('#connexion-open').isVisible(), false, 'not the Google sign-in');
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            await shot(page, `nc-form-${phone ? 'phone' : 'desktop'}-${dark ? 'dark' : 'light'}`);
        }
        await page.emulateMedia({ colorScheme: 'light' });

        /* Nothing typed: said. */
        await page.locator('#connexion-nc-signin').click();
        await me.until('the server asked for', async () => /server address/.test(await page.locator('#connexion-error').innerText().catch(() => '')));

        /* The sign-in: a tab opened in the click, the Nextcloud's page in it; asked again until made. */
        const asked = []; let polls = 0;
        await page.context().route('https://cloud.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Nextcloud</title><p>Log in</p>' }));
        await page.route('**/api/accounts/nextcloud/start', (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'flow-1', login: 'https://cloud.example.com/login/v2/flow/x' }) }); });
        await page.route('**/api/accounts/nextcloud/poll', (r) => { polls += 1; return r.fulfill({ status: polls < 2 ? 200 : 201, contentType: 'application/json', body: JSON.stringify(polls < 2 ? { state: 'waiting' } : { state: 'done', provider: 'nextcloud', user: ACCOUNT, targets: MADE, authorized: ['files', 'calendar', 'contacts'], denied: [] }) }); });
        await page.fill('#connexion-server', 'cloud.example.com');
        await page.locator('#connexion-contacts').uncheck();
        const popup = page.waitForEvent('popup');
        await page.locator('#connexion-nc-signin').click();
        const tab = await popup;
        await me.until('the Nextcloud page in its tab', async () => tab.url().startsWith('https://cloud.example.com/login/v2/flow/'), 10_000);
        assert.deepEqual(asked[0], { server: 'cloud.example.com', kinds: ['files', 'calendar'] }, 'only the kinds ticked');
        await me.until('waiting shown', async () => page.locator('#connexion-nc-wait').isVisible());
        assert.equal(await page.locator('#connexion-nc-link').getAttribute('href'), 'https://cloud.example.com/login/v2/flow/x');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'fits the screen');
        await shot(page, `nc-waiting-${phone ? 'phone' : 'desktop'}-light`);
        await me.until('made: the form put away', async () => polls >= 2 && !(await form.isVisible()), 15_000);
        await tab.close();
        await me.until('its Files listed', async () => (await page.locator(`#assets-rows .as-row[data-asset="connexion:${MADE[0].id}"]`).count()) === 1, 15_000);
        await page.unroute('**/api/accounts/nextcloud/start'); await page.unroute('**/api/accounts/nextcloud/poll');

        /* By hand, on a server that does not answer (the real server, the real WebDAV connector): said, nothing kept. */
        await page.goto(`${b.origin}/`);
        await me.addAsset('agenda');
        await me.until('the Connect form again', async () => form.isVisible());
        await page.locator('#connexion-provider button[data-provider="nextcloud"]').click();
        assert.equal(await page.locator('#connexion-contacts').isChecked(), true, 'all three ticked again');
        await page.fill('#connexion-server', 'https://nextcloud.invalid');
        await page.locator('#connexion-nc-manual summary').click();
        await page.fill('#connexion-nc-user', 'alice');
        await page.fill('#connexion-nc-password', 'app-pass-never-in-the-page');
        await page.emulateMedia({ colorScheme: 'dark' });
        await shot(page, `nc-manual-${phone ? 'phone' : 'desktop'}-dark`);
        /* The keyboard put away first, as a finger does by leaving the field: the bar under it comes back. */
        await page.locator('#connexion-nc-password').blur();
        await page.locator('#connexion-nc-connect').click();
        await me.until('the failure said', async () => /Files: no answer from this server/.test(await page.locator('#connexion-error').innerText().catch(() => '')), 30_000);
        assert.equal(await page.locator('#connexion-nc-password').inputValue(), '', 'the password field emptied');
        assert.ok(!(await page.content()).includes('app-pass-never-in-the-page'));
        const tether = (await me.api('/api/tether')).body;
        assert.ok(!JSON.stringify(tether).includes('nextcloud.invalid'), 'nothing kept');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'fits the screen');
        await shot(page, `nc-error-${phone ? 'phone' : 'desktop'}-dark`);
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}

/* ANY WEBDAV FOLDER, from the classic form (#521): Files ticked alone asks a user name and the folder's address, no mail
   server; on a server that does not answer, said, nothing kept. */
for (const phone of [false, true]) {
    test(`a WebDAV folder from the classic form (${phone ? 'phone' : 'desktop'})`, { skip: SKIP }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone });
        const { page } = me;
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();
        await me.addAsset('agenda');
        await me.until('the Connect form', async () => page.locator('#connexion-box').isVisible());
        await page.locator('#connexion-provider button[data-provider="classic"]').click();
        assert.equal(await page.locator('#connexion-files').isChecked(), false, 'not ticked at first');
        assert.equal(await page.locator('#connexion-webdav').isVisible(), false);
        await page.locator('#connexion-mail').uncheck();
        await page.locator('#connexion-files').check();
        assert.equal(await page.locator('#connexion-webdav').isVisible(), true, 'its address asked');
        assert.equal(await page.locator('#connexion-imap').isVisible(), false, 'no mail server');
        assert.equal(await page.locator('#connexion-email-label').innerText(), 'User name');
        await page.fill('#connexion-email', 'drive-user');
        await page.fill('#connexion-password', 'webdav-pass-never-in-the-page');
        await page.fill('#connexion-webdav', 'https://webdav.invalid/files');
        for (const dark of [false, true]) {
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            await shot(page, `webdav-form-${phone ? 'phone' : 'desktop'}-${dark ? 'dark' : 'light'}`);
        }
        /* The keyboard put away first (the field last typed in left), as a finger does: the bar under it comes back. */
        await page.locator('#connexion-webdav').blur();
        await page.locator('#connexion-classic-connect').click();
        await me.until('the failure said', async () => /^Files: no answer from this server/.test(await page.locator('#connexion-error').innerText().catch(() => '')), 30_000);
        assert.ok(!(await page.content()).includes('webdav-pass-never-in-the-page'));
        assert.ok(!JSON.stringify((await me.api('/api/tether')).body).includes('webdav.invalid'), 'nothing kept');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'fits the screen');
        await shot(page, `webdav-error-${phone ? 'phone' : 'desktop'}-dark`);
        /* Back to Google: an email again, its Drive offered but not ticked (#521). */
        await page.locator('#connexion-provider button[data-provider="google"]').click();
        assert.equal(await page.locator('#connexion-email-label').innerText(), 'Email address');
        assert.equal(await page.locator('#connexion-files').isChecked(), false);
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}
