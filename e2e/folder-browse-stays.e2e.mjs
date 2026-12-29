import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { webdav } from 'clavarium-tether/connectors/webdav';
import { bench, SKIP } from './bench.mjs';
import { davFake } from './davfake.mjs';

/* BROWSING A NEXTCLOUD FOLDER STAYS (28-12, VM trial of #778): every files-list moves Tether's change counter, the page asks
   for it every 2.5 s and paints Assets again -- the open list must survive that, and the console must stay clean (no failed
   request, no error). example.com only. */
const PASSWORD = 'app-password-for-this-test-only-not-real';

test('Browse: the list is still there after the change counter was polled; the console and the requests are clean', { skip: SKIP }, async (t) => {
    const dav = await davFake({ password: PASSWORD, files: {
        '/Shared/Clients/contracts/c1.bin': { buf: randomBytes(300), type: 'application/octet-stream' },
        '/Shared/Clients/notes.txt': { buf: Buffer.from('hello'), type: 'text/plain' },
    } });
    t.after(() => dav.close());
    const b = await bench(t, { tetherConnectors: { webdav: webdav({ fetch: dav.viaFetch }) } });
    const me = await b.person();
    await me.create('coder');
    const page = me.page;
    const bad = [];
    page.on('console', (m) => { if (m.type() === 'error') bad.push(`console: ${m.text()}`); });
    page.on('response', (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) { bad.push(`${r.status()} ${new URL(r.url()).pathname}`); } });
    await me.nav('assets');
    await page.locator('#assets-new').click();
    await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
    await page.locator('#folder-where button[data-where="nextcloud"]').click();
    await page.fill('#folder-nc-server', 'https://cloud.example.com'); await page.fill('#folder-nc-user', 'alice'); await page.fill('#folder-nc-password', PASSWORD); await page.fill('#folder-nc-start', '/Shared/Clients'); await page.fill('#folder-nc-name', 'Clients');
    await page.locator('#folder-nc-create').click();
    await me.until('the Nextcloud folder is made and opened', async () => /Clients/.test(await page.locator('#assets-detail h2').innerText()), 20_000);
    const fb = page.locator('#assets-detail .as-fb');
    await page.locator('#assets-detail button[data-act="files-online"]').click();
    await me.until('its files', async () => (await fb.locator('.fb-row').count()) === 2);
    /* The change counter is polled every 2.5 s: wait past two polls, and the list is still there. */
    await page.waitForTimeout(6000);
    assert.equal(await fb.locator('.fb-row').count(), 2, 'the list is still there after the polls');
    assert.equal(await page.locator('#assets-detail button[data-act="files-online"]').isDisabled(), true, 'Browse stays off while the list is open');
    await fb.locator('button[data-act="enter"]', { hasText: 'contracts' }).click();
    await me.until('inside', async () => /c1\.bin/.test(await fb.innerText()));
    await page.waitForTimeout(4000);
    assert.match(await fb.innerText(), /c1\.bin/, 'the folder entered is still shown after the polls');
    assert.deepEqual(bad, [], 'no failed request, no console error');
    assert.deepEqual(me.errors, [], 'no page error');
});
