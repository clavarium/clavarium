import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webdav } from 'clavarium-tether/connectors/webdav';
import { bench, SKIP } from './bench.mjs';
import { davFake } from './davfake.mjs';

/* WHAT IS OPEN OR HALF-TYPED IN ASSETS SURVIVES THE AUTOMATIC REFRESH (28-12): the page asks for Tether's change counter every
   2.5 s and paints Assets again when it moved. A list unfolded, a form being typed (every kind of asset), a name being changed,
   a picker open, a scroll, a focus: six seconds (two polls, the counter moved every second on purpose), and all of it is intact. */
const PASSWORD = 'app-password-for-this-test-only-not-real';
const WAIT = 6000;

test('Assets: what is open or half-typed is intact after two automatic refreshes', { skip: SKIP }, async (t) => {
    const dav = await davFake({ password: PASSWORD, files: { '/Shared/Clients/a.txt': { buf: Buffer.from('a'), type: 'text/plain' }, '/Shared/Clients/sub/b.txt': { buf: Buffer.from('b'), type: 'text/plain' } } });
    t.after(() => dav.close());
    const b = await bench(t, { tetherConnectors: { webdav: webdav({ fetch: dav.viaFetch }) } });
    const me = await b.person();
    await me.create('coder');
    const page = me.page;
    await page.setViewportSize({ width: 1280, height: 500 });
    await me.nav('assets');
    /* One Nextcloud folder, made through the page: its id moves the counter at each files-list. */
    await page.locator('#assets-new').click();
    await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
    await page.locator('#folder-where button[data-where="nextcloud"]').click();
    await page.fill('#folder-nc-server', 'https://cloud.example.com'); await page.fill('#folder-nc-user', 'alice'); await page.fill('#folder-nc-password', PASSWORD); await page.fill('#folder-nc-start', '/Shared/Clients'); await page.fill('#folder-nc-name', 'Clients');
    await page.locator('#folder-nc-create').click();
    await me.until('the Nextcloud folder is made', async () => /Clients/.test(await page.locator('#assets-detail h2').innerText()), 20_000);
    const id = await page.evaluate(async () => (await (await fetch('/api/tether')).json()).targets.find((x) => x.kind === 'files').id);
    const changes = () => page.evaluate(async () => (await (await fetch('/api/tether')).json()).changes);
    /* The counter moves every second from now on. */
    await page.evaluate((target) => { window.__ping = setInterval(() => { void fetch('/api/tether/files-list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target, path: '' }) }); }, 1000); }, id);
    const c0 = await changes(); await page.waitForTimeout(1500); assert.ok(await changes() > c0, 'the counter moves');

    const problems = [];
    const state = () => page.evaluate(() => {
        const d = document.querySelector('#assets-detail');
        const fields = [...document.querySelectorAll('#assets-detail input, #assets-detail textarea, #assets-detail select, #assets-search')].filter((e) => e.type !== 'hidden' && e.offsetParent !== null)
            .map((e) => `${e.id || e.name || e.getAttribute('aria-label') || e.tagName}=${e.type === 'checkbox' ? e.checked : e.value}`);
        const a = document.activeElement;
        return { fields, focus: a && a !== document.body ? (a.id || a.name || a.getAttribute?.('aria-label') || a.tagName) : '', open: [...d.querySelectorAll('details[open]')].length,
            fb: d.querySelectorAll('.as-fb .fb-row').length, picker: d.querySelectorAll('.as-picker').length, scroll: Math.round(d.scrollTop), listScroll: Math.round(document.querySelector('#assets-rows')?.scrollTop ?? 0),
            heading: d.querySelector('h2, h3')?.textContent ?? '' };
    });
    const scenario = async (name, setup) => {
        await setup();
        await page.waitForTimeout(300);
        const before = await state();
        await page.waitForTimeout(WAIT);
        const after = await state();
        if (JSON.stringify(before) !== JSON.stringify(after)) problems.push(`${name}\n   before ${JSON.stringify(before)}\n   after  ${JSON.stringify(after)}`);
    };
    const toList = async () => { await page.locator('#assets-detail').evaluate((e) => { e.scrollTop = 0; }); };

    /* 1. every kind of asset: the form of "New", every field typed, the last one focused. */
    await page.locator('#assets-new').click();
    await me.until('the kinds', async () => (await page.locator('#assets-detail .as-kinds button[data-kind]').count()) >= 4);
    const kinds = await page.locator('#assets-detail .as-kinds button[data-kind]').evaluateAll((bs) => bs.map((x) => x.dataset.kind));
    assert.ok(kinds.length >= 4, `kinds: ${kinds}`);
    for (const kind of kinds) {
        await scenario(`new ${kind}: form being typed`, async () => {
            if (!(await page.locator('#assets-detail .as-kinds button[data-kind]').count())) await page.locator('#assets-new').click();
            await page.locator(`#assets-detail .as-kinds button[data-kind="${kind}"]`).click();
            await page.waitForTimeout(400);
            const fields = page.locator('#assets-detail input:not([type=hidden]):not([type=checkbox]):not([type=radio]), #assets-detail textarea');
            const n = await fields.count();
            for (let i = 0; i < n; i++) { const f = fields.nth(i); if (await f.isVisible()) await f.fill(`typed-${i}`).catch(() => {}); }
            if (n) await fields.last().focus().catch(() => {});
        });
        await page.locator('#assets-new').click().catch(() => {}); /* back to the choice of kinds */
        await page.waitForTimeout(200);
        if (!(await page.locator('#assets-detail .as-kinds button[data-kind]').count())) { await page.reload(); await me.nav('assets'); await page.locator('#assets-new').click(); await page.evaluate((target) => { window.__ping = setInterval(() => { void fetch('/api/tether/files-list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target, path: '' }) }); }, 1000); }, id); }
    }

    /* 2. the folder opened: a name being changed, the list of its files unfolded and entered, a picker open. */
    await page.locator('#assets-rows .as-row[data-asset^="connexion:files-"]').click();
    await me.until('its panel', async () => /Clients/.test(await page.locator('#assets-detail h2').innerText()));
    await scenario('panel: a name being typed (not saved)', async () => { await page.locator('#assets-detail .fb-rename input').fill('Clients (typing)'); await page.locator('#assets-detail .fb-rename input').focus(); });
    await page.locator('#assets-detail .fb-rename input').fill('Clients');
    await scenario('panel: Browse unfolded and a subfolder entered', async () => {
        await page.locator('#assets-detail button[data-act="files-online"]').click();
        await me.until('its files', async () => (await page.locator('#assets-detail .as-fb .fb-row').count()) === 2);
        await page.locator('#assets-detail .as-fb button[data-act="enter"]').first().click();
        await me.until('inside', async () => /b\.txt/.test(await page.locator('#assets-detail .as-fb').innerText()));
    });
    await scenario('panel: the picker of conversations open', async () => { await page.locator('#assets-detail .as-chapter .as-add').click(); await page.waitForTimeout(300); });
    await scenario('panel: the detail scrolled down', async () => { await page.locator('#assets-detail').evaluate((e) => { e.scrollTop = e.scrollHeight; }); });
    await toList();
    /* 3. the list: a search typed. */
    await scenario('list: a search typed and focused', async () => { await page.locator('#assets-search').fill('cli'); await page.locator('#assets-search').focus(); });

    assert.deepEqual(problems, [], `what was lost after the refresh:\n${problems.join('\n')}`);
});
