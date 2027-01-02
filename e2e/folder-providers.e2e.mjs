import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* NEW FOLDER, WHERE: "Microsoft" and "Google" next to "This machine" and "Nextcloud / WebDAV". The accounts already
   signed in (Files allowed) are listed and their drives ticked in the connection form's own step; an account signed in
   before files says to sign in again; with no account the button opens the connection form on that provider with Files
   ticked. Microsoft, Google and the server's answers are stood in for by the page's routes (the server side is proved in
   test/accounts.test.mjs). On a desktop, a tablet and a phone, light and dark, nothing wider than the screen, the
   keyboard reaching every button. */
const MS = 'alice@example.com';
const OLD = 'old@example.com';
const GG = 'gail@example.com';
const account = (provider, user, id, authorizedKinds) => ({ id, title: `Mail — ${user}`, kind: 'mail', connector: 'mail', config: { provider, user, authorizedKinds } });
const WITH_ACCOUNTS = [
    account('microsoft', MS, 'mail-microsoft-alice-example-com', ['mail', 'files']),
    account('microsoft', OLD, 'mail-microsoft-old-example-com', ['mail', 'calendar', 'contacts']),
    account('google', GG, 'mail-google-gail-example-com', ['mail', 'files']),
];
const DRIVES = {
    microsoft: [{ id: 'b!own', title: `OneDrive — ${MS}`, kind: 'onedrive' }, { id: 'b!team', title: 'SharePoint · Team · Documents', kind: 'sharepoint' }],
    google: [{ id: 'mydrive', title: `Google Drive — ${GG}`, kind: 'mydrive' }, { id: '0AAteam', title: 'Shared drive · Team', kind: 'shared' }],
};
const shots = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name, what = '#folder-box') => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.locator(what).screenshot({ path: join(shots, `${name}.png`) }); };
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const both = async (page, name, what) => {
    for (const dark of [false, true]) {
        await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
        assert.ok(await fits(page), `${name}: fits the screen`);
        await shot(page, `${name}-${dark ? 'dark' : 'light'}`, what);
    }
    await page.emulateMedia({ colorScheme: 'light' });
};
const json = (r, status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

for (const screen of ['desktop', 'tablet', 'phone']) {
    test(`New folder, Microsoft and Google (${screen}): accounts listed, drives added, sign in again, no account`, { skip: SKIP }, async (t) => {
        const b = await bench(t, { tetherTargets: WITH_ACCOUNTS });
        const me = await b.person({ phone: screen === 'phone' });
        const { page } = me;
        if (screen === 'tablet') await page.setViewportSize({ width: 820, height: 1180 });
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();
        const asked = {};
        await page.route('**/api/accounts/files-of', (r) => { asked.of = r.request().postDataJSON(); const google = asked.of.id.includes('google'); return json(r, 200, { provider: google ? 'google' : 'microsoft', user: google ? GG : MS, files: 'pick-1' }); });
        for (const p of ['microsoft', 'google']) {
            await page.route(`**/api/accounts/${p}/drives`, (r) => json(r, 200, { user: p === 'google' ? GG : MS, drives: DRIVES[p] }));
            await page.route(`**/api/accounts/${p}/files`, (r) => { asked[`${p}Files`] = r.request().postDataJSON(); return json(r, 201, { provider: p, user: p === 'google' ? GG : MS, targets: [{ id: `files-${p}-x`, kind: 'files', title: DRIVES[p][1].title }], authorized: ['files'], denied: [] }); });
        }

        /* The choices: four, keyboard reachable, nothing past the screen. */
        await me.addAsset('folder');
        const where = page.locator('#folder-where button');
        await me.until('four places', async () => (await where.count()) === 4);
        assert.deepEqual(await where.allInnerTexts(), ['This machine', 'Nextcloud / WebDAV', 'Microsoft', 'Google']);
        await both(page, `fp-where-${screen}`);

        /* Microsoft: its two accounts; one with Files to choose, one to sign in again. */
        await page.locator('#folder-where button[data-where="microsoft"]').click();
        const rows = page.locator('#folder-online-list .folder-account');
        await me.until('the accounts listed', async () => (await rows.count()) === 2);
        assert.match(await rows.nth(0).innerText(), new RegExp(MS));
        assert.match(await rows.nth(1).innerText(), /Files: sign in again to add them\./);
        assert.equal(await rows.nth(0).locator('button').innerText(), 'Choose');
        assert.equal(await rows.nth(1).locator('button').innerText(), 'Sign in again');
        assert.ok(await page.evaluate(() => document.activeElement?.closest('#folder-online-list') !== null), 'the keyboard lands on the list');
        assert.equal(await page.locator('#folder-new').isVisible(), false);
        assert.equal(await page.locator('#folder-online').textContent().then((x) => /token|refresh/i.test(x)), false, 'no token in the page');
        await both(page, `fp-ms-accounts-${screen}`);

        /* Choose: the drives of the account (the connection form's step), one added. */
        await rows.nth(0).locator('button').click();
        const boxes = page.locator('#connexion-drives-list input[type="checkbox"]');
        await me.until('the drives listed', async () => (await boxes.count()) === 2);
        assert.deepEqual(asked.of, { id: 'mail-microsoft-alice-example-com' });
        assert.equal(await page.locator('#connexion-open').isVisible(), false, 'no sign-in again');
        await both(page, `fp-ms-drives-${screen}`, '#connexion-box');
        await boxes.nth(1).check();
        await page.locator('#connexion-drives-add').click();
        await me.until('made: the form put away', async () => !(await page.locator('#connexion-box').isVisible()), 15_000);
        assert.deepEqual(asked.microsoftFiles, { pick: 'pick-1', drives: ['b!team'] });

        /* Sign in again: the connection form, Microsoft, Files ticked, the address filled. */
        await me.addAsset('folder');
        await page.locator('#folder-where button[data-where="microsoft"]').click();
        await me.until('the accounts listed', async () => (await rows.count()) === 2);
        await rows.nth(1).locator('button').click();
        await me.until('the connection form', async () => page.locator('#connexion-box').isVisible());
        assert.equal(await page.locator('#connexion-new').getAttribute('data-provider'), 'microsoft');
        assert.equal(await page.locator('#connexion-files').isChecked(), true, 'Files ticked');
        assert.equal(await page.locator('#connexion-mail').isChecked(), false, 'Files alone');
        assert.equal(await page.locator('#connexion-email').inputValue(), OLD);
        await both(page, `fp-ms-again-${screen}`, '#connexion-box');

        /* Google: its account, its drives, one added. */
        await page.goto(`${b.origin}/`);
        await me.addAsset('folder');
        await page.locator('#folder-where button[data-where="google"]').click();
        await me.until('its account listed', async () => (await rows.count()) === 1);
        assert.match(await rows.nth(0).innerText(), new RegExp(GG));
        await both(page, `fp-google-accounts-${screen}`);
        await rows.nth(0).locator('button').click();
        await me.until('the drives listed', async () => (await boxes.count()) === 2);
        assert.deepEqual(asked.of, { id: 'mail-google-gail-example-com' });
        await boxes.nth(0).check();
        await both(page, `fp-google-drives-${screen}`, '#connexion-box');
        await page.locator('#connexion-drives-add').click();
        await me.until('made: the form put away', async () => !(await page.locator('#connexion-box').isVisible()), 15_000);
        assert.deepEqual(asked.googleFiles, { pick: 'pick-1', drives: ['mydrive'] });

        /* Another account: the connection form, with nothing filled. */
        await page.goto(`${b.origin}/`);
        await me.addAsset('folder');
        await page.locator('#folder-where button[data-where="google"]').click();
        await me.until('its account listed', async () => (await rows.count()) === 1);
        await page.locator('#folder-online-list > button').click();
        await me.until('the connection form', async () => page.locator('#connexion-box').isVisible());
        assert.equal(await page.locator('#connexion-new').getAttribute('data-provider'), 'google');
        assert.equal(await page.locator('#connexion-files').isChecked(), true);
        assert.equal(await page.locator('#connexion-email').inputValue(), '');
        assert.deepEqual(me.errors, [], 'no error in the page');
    });

    test(`New folder, Microsoft and Google (${screen}): no account, the sign-in with Files ticked`, { skip: SKIP }, async (t) => {
        const b = await bench(t, {});
        const me = await b.person({ phone: screen === 'phone' });
        const { page } = me;
        if (screen === 'tablet') await page.setViewportSize({ width: 820, height: 1180 });
        for (const p of ['microsoft', 'google']) {
            await me.addAsset('folder');
            await page.locator(`#folder-where button[data-where="${p}"]`).click();
            await me.until('the connection form', async () => page.locator('#connexion-box').isVisible());
            assert.equal(await page.locator('#connexion-new').getAttribute('data-provider'), p);
            assert.equal(await page.locator('#connexion-files').isChecked(), true, 'Files already ticked');
            if (screen !== 'phone') assert.ok(await page.evaluate(() => document.activeElement?.id === 'connexion-email'), 'the address is asked first (a phone keeps its keyboard away)');
            await both(page, `fp-none-${p}-${screen}`, '#connexion-box');
            await page.goto(`${b.origin}/`);
        }
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}
