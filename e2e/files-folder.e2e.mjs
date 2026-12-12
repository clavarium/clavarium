import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* ONE FOLDER, NOT THE WHOLE DRIVE (#521): an optional Folder under Nextcloud's files, under a classic account's WebDAV
   address, and under each Microsoft or Google drive once ticked; what is typed is sent, nothing typed sends nothing.
   The targets made say their folder in their title, in Assets. The server's answers are stood in for by the page's
   routes (the folder itself is proved in test/accounts.test.mjs and test/tether-files-folder.test.mjs). On a
   desktop, a tablet and a phone, light and dark, nothing wider than the screen. */
const USER = 'alice@example.com';
const NC = 'alice@cloud.example.com';
const TARGETS = [
    { id: 'files-nextcloud-alice-cloud-example-com-3f2a1b', title: `Files — ${NC} (Nextcloud) · /Shared/Clients`, kind: 'files', connector: 'webdav', config: { root: '/Shared/Clients' } },
    { id: 'files-nextcloud-alice-cloud-example-com-9c8d7e', title: `Files — ${NC} (Nextcloud) · /Shared/Suppliers`, kind: 'files', connector: 'webdav', config: { root: '/Shared/Suppliers' } },
    { id: 'files-microsoft-alice-example-com-1a2b3c', title: `OneDrive — ${USER} · /Clients`, kind: 'files', connector: 'graph', config: { provider: 'microsoft', user: USER, root: '/Clients' } },
];
const DRIVES = [
    { id: 'b!own', title: `OneDrive — ${USER}`, kind: 'onedrive' },
    { id: 'b!sales', title: 'SharePoint · Sales and customer contracts · Signed contracts 2026', kind: 'sharepoint' },
];
const shots = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name, what = '#connexion-box') => { if (!shots) return; mkdirSync(shots, { recursive: true }); await page.locator(what).screenshot({ path: join(shots, `${name}.png`) }); };
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const both = async (page, name, what) => {
    for (const dark of [false, true]) {
        await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
        assert.ok(await fits(page), `${name}: fits the screen`);
        await shot(page, `${name}-${dark ? 'dark' : 'light'}`, what);
    }
    await page.emulateMedia({ colorScheme: 'light' });
};

for (const screen of ['desktop', 'tablet', 'phone']) {
    test(`one folder of the files given (${screen}): Nextcloud, WebDAV, a drive; shown in Assets`, { skip: SKIP }, async (t) => {
        const b = await bench(t, { tetherTargets: TARGETS });
        const me = await b.person({ phone: screen === 'phone' });
        const { page } = me;
        if (screen === 'tablet') await page.setViewportSize({ width: 820, height: 1180 });
        const form = page.locator('#connexion-box');
        await page.evaluate(() => localStorage.setItem('clavarium-theme', 'system'));
        await page.reload();

        /* Nextcloud: the folder under its files, gone when files are not ticked; sent as typed. */
        await me.addAsset('agenda');
        await me.until('the Connect form', async () => form.isVisible());
        await page.locator('#connexion-provider button[data-provider="nextcloud"]').click();
        assert.equal(await page.locator('#connexion-nc-root').isVisible(), true, 'the folder offered');
        assert.equal(await page.locator('#connexion-nc-root').getAttribute('placeholder'), '/Shared/Clients');
        await page.locator('#connexion-files').uncheck();
        assert.equal(await page.locator('#connexion-nc-root').isVisible(), false, 'no files, no folder');
        await page.locator('#connexion-files').check();
        await page.fill('#connexion-server', 'cloud.example.com');
        await page.fill('#connexion-nc-root', 'Shared/Clients');
        await page.locator('#connexion-nc-root').blur();
        await both(page, `nc-folder-${screen}`);
        const asked = {};
        await page.route('**/api/accounts/nextcloud', (r) => { asked.nc = r.request().postDataJSON(); return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'No such folder: /Shared/Clients' }) }); });
        await page.locator('#connexion-nc-manual summary').click();
        await page.fill('#connexion-nc-user', 'alice');
        await page.fill('#connexion-nc-password', 'app-pass');
        await page.locator('#connexion-nc-password').blur();
        await page.locator('#connexion-nc-connect').click();
        await me.until('a wrong folder said', async () => /^No such folder: \/Shared\/Clients$/.test(await page.locator('#connexion-error').innerText().catch(() => '')));
        assert.equal(asked.nc.folder, 'Shared/Clients');
        await both(page, `nc-nofolder-${screen}`);

        /* A classic account's WebDAV: the folder under its address, only while files are ticked. */
        await page.locator('#connexion-provider button[data-provider="classic"]').click();
        assert.equal(await page.locator('#connexion-webdav-root').isVisible(), false, 'files not ticked: no folder');
        await page.locator('#connexion-mail').uncheck();
        await page.locator('#connexion-files').check();
        assert.equal(await page.locator('#connexion-webdav-root').isVisible(), true);
        await page.fill('#connexion-email', 'drive-user');
        await page.fill('#connexion-password', 'pw');
        await page.fill('#connexion-webdav', 'https://dav.example.net/files');
        await page.fill('#connexion-webdav-root', '/Projects');
        await page.locator('#connexion-webdav-root').blur();
        await both(page, `webdav-folder-${screen}`);
        await page.route('**/api/accounts/classic', (r) => { asked.classic = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'classic', user: 'drive-user', targets: [{ id: 'files-classic-drive-user-0a0b0c', kind: 'files', title: 'Files — drive-user · /Projects' }], authorized: ['files'], denied: [] }) }); });
        await page.locator('#connexion-classic-connect').click();
        await me.until('made: the form put away', async () => !(await form.isVisible()), 15_000);
        assert.equal(asked.classic.folder, '/Projects');

        /* A Microsoft drive: its folder under it once ticked; only what is typed is sent. */
        await page.goto(`${b.origin}/`);
        await me.addAsset('agenda');
        await me.until('the Connect form again', async () => form.isVisible());
        await page.locator('#connexion-provider button[data-provider="microsoft"]').click();
        await me.until('Files offered', async () => page.locator('#connexion-files').isVisible());
        await page.fill('#connexion-email', USER);
        await page.locator('#connexion-mail').uncheck();
        await page.locator('#connexion-files').check();
        await page.context().route('https://login.microsoftonline.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Sign in</title>' }));
        await page.route('**/api/accounts/consent', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1' }) }));
        await page.route('**/api/accounts/connect', (r) => r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'microsoft', user: USER, targets: [], authorized: ['files'], denied: [], files: 'pick-1' }) }));
        await page.route('**/api/accounts/microsoft/drives', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: USER, drives: DRIVES }) }));
        await page.route('**/api/accounts/microsoft/files', (r) => { asked.files = r.request().postDataJSON(); return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ provider: 'microsoft', user: USER, targets: [TARGETS[2]], authorized: ['files'], denied: [] }) }); });
        const popup = page.waitForEvent('popup');
        await page.locator('#connexion-open').click();
        await (await popup).close();
        await page.fill('#connexion-code', 'http://127.0.0.1:47813/?code=c&state=s');
        await page.locator('#connexion-code').blur();
        await page.locator('#connexion-connect').click();
        const boxes = page.locator('#connexion-drives-list input[type="checkbox"]');
        const folders = page.locator('#connexion-drives-list input.drive-root');
        await me.until('the drives listed', async () => (await boxes.count()) === 2);
        assert.equal(await folders.nth(0).isVisible(), false, 'not ticked: no folder');
        await boxes.nth(0).check();
        await boxes.nth(1).check();
        assert.equal(await folders.nth(0).isVisible(), true, 'ticked: its folder');
        await folders.nth(0).fill('/Clients');
        await folders.nth(0).blur();
        await both(page, `drive-folder-${screen}`);
        await page.locator('#connexion-drives-add').click();
        await me.until('made: the form put away', async () => !(await form.isVisible()), 15_000);
        assert.deepEqual(asked.files, { pick: 'pick-1', drives: ['b!own', 'b!sales'], folders: { 'b!own': '/Clients' } }, 'only the folder typed');

        /* Assets: the same account twice, two folders, each said in its title. */
        await page.goto(`${b.origin}/`);
        await me.openAccess('assets');
        for (const x of TARGETS) await me.until(`${x.title} listed`, async () => (await page.locator(`#assets-rows .as-row[data-asset="connexion:${x.id}"]`).count()) === 1, 15_000);
        /* Said under the title too: a phone cuts the title before its end. */
        for (const x of TARGETS) assert.match(await page.locator(`#assets-rows .as-row[data-asset="connexion:${x.id}"]`).innerText(), new RegExp(`online folder · ${x.config.root}`));
        await both(page, `assets-folders-${screen}`, '#assets-rows');
        await page.locator(`#assets-rows .as-row[data-asset="connexion:${TARGETS[0].id}"]`).click();
        await me.until('its detail', async () => /\/Shared\/Clients/.test(await page.locator('#assets-detail').innerText().catch(() => '')), 15_000);
        await both(page, `asset-folder-detail-${screen}`, '#assets-detail');
        assert.deepEqual(me.errors, [], 'no error in the page');
    });
}
