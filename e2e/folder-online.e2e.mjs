import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { webdav } from 'clavarium-tether/connectors/webdav';
import { VERBS } from 'clavarium-tether/verbs';
import { bench, SKIP } from './bench.mjs';
import { davFake } from './davfake.mjs';

/* A FOLDER ON NEXTCLOUD, LIKE ANY FOLDER (28-12): Assets > New > Folder, "Where?" at the top (this machine, or Nextcloud /
   WebDAV), the name chosen and changed after, one list with the folders of this machine; opened, "Browse": the trail, a click
   to enter, "Up", a file downloaded byte for byte; an error said, never a blank. The Nextcloud is a WebDAV server of this
   test (davfake.mjs); the password never appears on the page. example.com only. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const SUFFIX = process.env.CLAVARIUM_SHOTS_SUFFIX ?? '2';
const PASSWORD = 'app-password-for-this-test-only-not-real';
const REPORT = randomBytes(84_000);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const SIZES = [['390', 390, 800], ['820', 820, 1100], ['1280', 1280, 800]];

test('a Nextcloud folder: made in Assets > New > Folder, named, listed with the others, browsed, a file downloaded, renamed', { skip: SKIP }, async (t) => {
    const dav = await davFake({ password: PASSWORD, files: {
        '/Shared/Clients/contracts/2026/c1.bin': { buf: randomBytes(1500), type: 'application/octet-stream' },
        '/Shared/Clients/report-annual.pdf': { buf: REPORT, type: 'application/pdf' },
        '/Shared/Clients/notes.txt': { buf: Buffer.from('hello'), type: 'text/plain' },
        '/Shared/Clients/locked/x.txt': { buf: Buffer.from('x'), type: 'text/plain' },
        '/Shared/other/secret.txt': { buf: Buffer.from('not in the start folder'), type: 'text/plain' },
    }, broken: ['/Shared/Clients/locked'] });
    t.after(() => dav.close());
    const b = await bench(t, { tetherConnectors: { webdav: webdav({ fetch: dav.viaFetch }) } });
    const me = await b.person();
    await me.create('coder');
    let cur = me;
    let page = me.page;
    const shot = async (name, w, scheme) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `dossier-ecran-${name}-${w}-${scheme}-${SUFFIX}.png`) }); };
    const look = async (w, h, scheme) => { await page.setViewportSize({ width: w, height: h }); await page.emulateMedia({ colorScheme: scheme }); await page.context().addInitScript((s) => { try { localStorage.setItem('clavarium-theme', s); } catch { /* none */ } }, scheme); };
    let phone = false;
    const openAssets = async () => { await page.goto(`${b.origin}/${phone ? "?c=coder" : ""}`); if (phone) { await page.locator('#back').tap(); await page.locator('#nav-assets').tap(); } else await me.nav('assets'); await me.until('the Assets place', async () => page.locator('#assets').isVisible()); };

    await look(1280, 800, 'light');
    await openAssets();
    /* A local folder first: the same list holds both. */
    await page.locator('#assets-new').click();
    await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
    assert.equal(await page.locator('#folder-where button[aria-pressed="true"]').getAttribute('data-where'), 'local', 'this machine first');
    assert.equal(await page.locator('#folder-nc').isVisible(), false);
    await page.fill('#folder-name', 'archives');
    await page.locator('#folder-new button[type=submit]').click();
    await me.until('the local folder is made', async () => (await page.locator('#assets-rows .as-row[data-asset="folder:archives"]').count()) === 1);

    /* The same screen, the place chosen at the top: Nextcloud. */
    await page.locator('#assets-new').click();
    await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
    await page.locator('#folder-where button[data-where="nextcloud"]').click();
    assert.equal(await page.locator('#folder-nc').isVisible(), true); assert.equal(await page.locator('#folder-new').isVisible(), false);
    assert.equal(await page.locator('#folder-nc-password').getAttribute('type'), 'password', 'the password is masked');
    /* A wrong password is said, the form stays. */
    await page.fill('#folder-nc-server', 'https://cloud.example.com'); await page.fill('#folder-nc-user', 'alice'); await page.fill('#folder-nc-password', 'wrong'); await page.fill('#folder-nc-start', '/Shared/Clients'); await page.fill('#folder-nc-name', 'Clients');
    await page.locator('#folder-nc-create').click();
    await me.until('a wrong password is said', async () => (await page.locator('#assets-error').isVisible()) && /app password|not authorized/i.test(await page.locator('#assets-error').innerText()));
    assert.equal(await page.locator('#folder-nc').isVisible(), true, 'the form stays');
    await page.fill('#folder-nc-password', PASSWORD);
    await page.locator('#folder-nc-create').click();
    await me.until('the Nextcloud folder is made and opened', async () => /Clients/.test(await page.locator('#assets-detail h2').innerText()), 20_000);
    assert.equal(await page.content().then((h) => h.includes(PASSWORD)), false, 'the password is nowhere on the page');

    /* One list: the local folder and the Nextcloud one, in Folders. */
    const sections = await page.locator('#assets-rows .kit-aslist-sec').evaluateAll((s) => s.map((x) => [x.dataset.kind, x.querySelectorAll('.as-row').length]));
    assert.deepEqual(sections.find(([k]) => k === 'folder'), ['folder', 2], `both folders in one list: ${JSON.stringify(sections)}`);
    assert.equal(await page.locator('#assets-rows .kit-aslist-sec[data-kind="acces"] .as-row[data-asset^="connexion:files-"]').count(), 0, 'not among the « Accesses »');
    const row = page.locator('#assets-rows .as-row[data-asset^="connexion:files-"]');
    assert.equal(await row.count(), 1);
    assert.match(await row.innerText(), /Clients/); assert.match(await row.innerText(), /localhost|cloud/i);

    /* Browse: the start folder, its trail, enter, up, a file downloaded, an error said. */
    const fb = page.locator('#assets-detail .as-fb');
    await page.locator('#assets-detail button[data-act="files-online"]').click();
    await me.until('its files', async () => (await fb.locator('.fb-row').count()) === 4);
    assert.deepEqual(await fb.locator('.fb-row .fb-text b').allInnerTexts(), ['contracts', 'locked', 'notes.txt', 'report-annual.pdf'], 'folders first');
    assert.equal(await fb.locator('.fb-up').count(), 0, 'nothing above the start');
    assert.match(await fb.locator('.fb-row', { hasText: 'report-annual.pdf' }).innerText(), /82 KB/);
    await page.locator('#assets-detail .as-fb .fb-row[data-dir="1"] button', { hasText: 'contracts' }).click();
    await me.until('the 2026 folder', async () => (await fb.locator('.fb-row').count()) === 1);
    await fb.locator('button[data-act="enter"]').click();
    await me.until('its file', async () => /c1\.bin/.test(await fb.innerText()));
    assert.deepEqual(await fb.locator('.fb-trail .fb-step').allInnerTexts(), ['Clients', 'contracts', '2026']);
    await shot('sub', 1280, 'light');
    await fb.locator('.fb-up').click();
    await me.until('back in contracts', async () => /2026/.test(await fb.innerText()) && !/c1\.bin/.test(await fb.innerText()));
    await fb.locator('.fb-trail button', { hasText: 'Clients' }).click();
    await me.until('at the start again', async () => (await fb.locator('.fb-row').count()) === 4);
    /* A file, downloaded as it comes: exact bytes (a Tether that hands one: files.download, 0.1.13). */
    if (VERBS['files.download']) {
        /* A file, downloaded as it comes: exact bytes. */
        const [download] = await Promise.all([page.waitForEvent('download'), fb.locator('.fb-row', { hasText: 'report-annual.pdf' }).locator('a.fb-dl').click()]);
        assert.equal(download.suggestedFilename(), 'report-annual.pdf');
        const chunks = []; for await (const c of await download.createReadStream()) chunks.push(c);
        assert.equal(sha(Buffer.concat(chunks)), sha(REPORT), 'byte for byte');
    }
    /* An error, said, with a way to try again. */
    await fb.locator('button[data-act="enter"]', { hasText: 'locked' }).click();
    await me.until('the error is said', async () => (await fb.locator('p.error[role="alert"]').count()) === 1);
    assert.match(await fb.locator('p.error').innerText(), /^Clients could not be read: 500 /i);
    await shot('panelerr', 1280, 'light');
    await fb.locator('button', { hasText: 'Try again' }).click();
    await me.until('asked again', async () => (await dav.seen.propfinds.filter((p) => p === '/Shared/Clients/locked').length) >= 2);
    /* Nothing outside the start folder is reachable. */
    const outside = await page.evaluate(async (id) => { const r = await fetch('/api/tether/files-list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: id, path: '../other' }) }); return r.status; }, (await row.getAttribute('data-asset')).slice('connexion:'.length));
    assert.equal(outside, 400);

    /* Given to an assistant: None, Read, Write with your OK -- as a folder of this machine, Tether's watch and propose under it. */
    await page.locator('#assets-detail .as-chapter .as-add').click();
    const pick = page.locator('#assets-detail .as-picker .given-row[data-conversation="coder"]');
    assert.deepEqual(await pick.locator('button').allInnerTexts(), ['None', 'Read', 'Write with your OK']);
    await pick.locator('button', { hasText: 'Write with your OK' }).click();
    await me.until('it is used by coder, as Write with your OK', async () => (await page.locator('#assets-detail .kit-rights-pick button[aria-pressed="true"]').allInnerTexts()).includes('Write with your OK'));
    await page.waitForTimeout(800); /* the panel is painted again after a change: what is typed next is kept */
    assert.equal(await page.evaluate(async () => (await (await fetch('/api/tether')).json()).targets.find((x) => x.kind === 'files')?.grants?.['conversation:coder']?.level), 'propose');
    /* Renamed after: the name changes in the list, the folder stays the same. */
    await page.locator('#assets-detail .fb-rename input').fill('My clients');
    await page.locator('#assets-detail .fb-rename button[type=submit]').click();
    await me.until('renamed', async () => /My clients/.test(await page.locator('#assets-rows .as-row[data-asset^="connexion:files-"]').innerText()));

    /* THE SCREENS, three sizes, light and dark. */
    for (const [w, width, height] of SIZES) for (const scheme of ['light', 'dark']) {
        phone = w === '390';
        if (phone && cur === me) { cur = await b.person({ phone: true, at: '/?c=coder' }); page = cur.page; }
        if (!phone && cur !== me) { cur = me; page = me.page; }
        await look(width, height, scheme);
        await openAssets();
        await page.locator('#assets-new').click();
        await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
        await me.until('the form', async () => page.locator('#folder-where').isVisible());
        await shot('place', w, scheme);
        await page.locator('#folder-where button[data-where="nextcloud"]').click();
        await page.fill('#folder-nc-name', 'Documents'); await page.fill('#folder-nc-server', 'https://cloud.example.org'); await page.fill('#folder-nc-user', 'marie'); await page.fill('#folder-nc-password', 'xxxxxxxxxxxxxxxx'); await page.fill('#folder-nc-start', '/Shared/Clients');
        await shot('formnc', w, scheme);
        await openAssets();
        await me.until('the list is drawn', async () => (await page.locator('#assets-rows .as-row').count()) >= 3);
        await shot('list', w, scheme);
        await page.locator('#assets-rows .as-row[data-asset^="connexion:files-"]').click();
        await me.until('its panel', async () => /My clients/.test(await page.locator('#assets-detail h2').innerText()));
        await shot('panel-closed', w, scheme);
        await page.locator('#assets-detail button[data-act="files-online"]').click();
        await me.until('its files', async () => (await page.locator('#assets-detail .as-fb .fb-row').count()) === 4);
        const toList = () => page.locator('#assets-detail .as-fb').evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await toList(); await shot('panel', w, scheme);
        /* Enter a folder and come back up. */
        await page.locator('#assets-detail .as-fb button[data-act="enter"]', { hasText: 'contracts' }).click();
        await me.until('inside contracts', async () => (await page.locator('#assets-detail .as-fb .fb-up').count()) === 1);
        await toList(); await shot('sub', w, scheme);
        await page.locator('#assets-detail .as-fb .fb-up').click();
        await me.until('back at the start', async () => (await page.locator('#assets-detail .as-fb .fb-row').count()) === 4);
        await page.locator('#assets-detail').evaluate((e) => e.scrollIntoView());
        await shot('rename', w, scheme);
        await page.locator('#assets-detail .as-fb button[data-act="enter"]', { hasText: 'locked' }).click();
        await me.until('the error', async () => (await page.locator('#assets-detail .as-fb p.error').count()) === 1);
        await page.waitForTimeout(600); await toList(); await shot('panelerr', w, scheme);
        /* The state of loading (a slow answer), then a Tether too old to list: said, with a way to try again. */
        await page.route('**/api/tether/files-list', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
        await page.locator('#assets-detail .as-fb button', { hasText: 'Try again' }).click();
        await me.until('loading', async () => (await page.locator('#assets-detail .as-fb[data-state="loading"]').count()) === 1);
        await toList(); await shot('loading', w, scheme);
        await me.until('the answer', async () => (await page.locator('#assets-detail .as-fb[data-state="loading"]').count()) === 0, 8000);
        await page.unroute('**/api/tether/files-list');
        await page.route('**/api/tether/files-list', (route) => route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ error: "This server's Tether is too old for that: update it.", kind: 'old-tether' }) }));
        await page.locator('#assets-detail .as-fb button', { hasText: 'Try again' }).click();
        await me.until('too old, said', async () => /too old/.test(await page.locator('#assets-detail .as-fb').innerText()));
        await page.waitForTimeout(600); await toList(); await shot('tether-old', w, scheme);
        await page.unroute('**/api/tether/files-list');
        /* never wider than the screen */
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, `${w} ${scheme}: nothing wider than the screen`);
    }
    assert.deepEqual(me.errors, [], 'no page error');
});
