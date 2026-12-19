/* ACCOUNTS AND RIGHTS in a browser (#419): an administrator makes an account a member and gives it one
   conversation; the member's page shows that one only. With SHOTS set (a folder), pictures of both, on a desktop
   and a phone, light and dark. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHome } from '../server/main.mjs';

const PW = process.env.CLAVARIUM_E2E_PLAYWRIGHT;
const SKIP = PW ? false : 'set CLAVARIUM_E2E_PLAYWRIGHT to a playwright-core folder';
const OWNER = 'owner@example.com'; const KID = 'kid@example.com';
const SHOTS = process.env.SHOTS ?? '';

test('an administrator gives a member one conversation; the member sees that one and nothing else', { skip: SKIP }, async (t) => {
    const { chromium } = await import(`${PW}/index.mjs`);
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-e2e-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([
        { name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', chatName: 'Family' },
        { name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', chatName: 'Work' }]));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID] });
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    const as = async (who, viewport = { width: 1280, height: 800 }, colorScheme = 'light') => {
        const context = await browser.newContext({ viewport, colorScheme, extraHTTPHeaders: { 'x-forwarded-email': who } });
        const page = await context.newPage();
        const errors = []; page.on('pageerror', (e) => errors.push(e.message));
        return { page, errors };
    };
    const until = async (what, fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { if (await fn().catch(() => false)) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await new Promise((r) => { setTimeout(r, 200); }); } };

    /* The administrator: the account made a member, then given Family's chat. */
    const admin = await as(OWNER);
    await admin.page.goto(`${base}/?open=settings&at=operators`);
    const kidRow = admin.page.locator(`#operators-rows [data-email="${KID}"]`);
    await until('the accounts listed', async () => (await kidRow.count()) === 1);
    assert.equal(await kidRow.locator('select.op-role').inputValue(), 'admin', 'as before: every account an administrator');
    await kidRow.locator('select.op-role').selectOption('member');
    await until('made a member, given nothing yet', async () => /Nothing shared yet/.test(await admin.page.locator('#operators-rows').innerText()));
    await admin.page.locator('#operators-rows select.op-give-add').selectOption('family');
    await until('given Family', async () => (await admin.page.locator('#operators-rows .op-given-line').count()) === 1);
    assert.match(await admin.page.locator('#operators-rows .op-given-line').innerText(), /Family/);
    assert.equal(await admin.page.locator('#operators-rows .op-given-line select').inputValue(), 'rw');
    assert.equal(await admin.page.locator('#operators-role').inputValue(), 'member', 'a new account comes as a member');
    await until('the head counts the member', async () => /1 administrator · 1 member/.test(await admin.page.locator('#settings-ch-operators summary').innerText()));
    /* ITS ADDRESS, READABLE beside its menus (#643, seen on a tablet: « kid@ / e.com »): on a computer, a tablet and a
       phone, broken nowhere but after its @ or before a dot -- whole on one line when the row has room. */
    const breaks = () => kidRow.locator('.set-what > b').evaluate((b) => {
        const cuts = []; let last = null; let at = '';
        const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (let i = 0; i < n.data.length; i += 1) {
                const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
                const top = Math.round(r.getBoundingClientRect().top);
                if (last !== null && top > last + 2) cuts.push(`${at.slice(-1)}|${n.data[i]}`);
                last = top; at += n.data[i];
            }
        }
        return cuts;
    });
    /* As seen: the list of conversations open beside Settings, the page narrower. */
    await admin.page.evaluate(() => localStorage.setItem('clavarium-list', 'open'));
    await admin.page.goto(`${base}/?open=settings&at=operators`);
    await until('the accounts listed again', async () => (await kidRow.count()) === 1);
    for (const [width, height] of [[820, 1180], [900, 1180], [1280, 800], [390, 844]]) {
        await admin.page.setViewportSize({ width, height });
        await admin.page.waitForTimeout(200);
        const cuts = await breaks();
        assert.ok(cuts.every((c) => c.startsWith('@|') || c.endsWith('|.')), `${width}px: the address broken mid-word (${cuts.join(', ')})`);
        if (width >= 820) assert.deepEqual(cuts, [], `${width}px: the address whole on its line`);
    }
    await admin.page.setViewportSize({ width: 1280, height: 800 });
    await admin.page.evaluate(() => localStorage.setItem('clavarium-list', 'folded'));
    await admin.page.goto(`${base}/?open=settings&at=operators`);
    await until('the accounts listed, as before', async () => (await kidRow.count()) === 1);
    if (SHOTS) await admin.page.locator('#settings-ch-operators').screenshot({ path: join(SHOTS, 'accounts-admin.png') });
    assert.deepEqual(admin.errors, []);

    /* The member, on a desktop and a phone, light and dark. */
    /* Its chat on, so that the pictures show what a member really uses (28-11). */
    if (SHOTS) await admin.page.evaluate(async () => fetch('/api/conversations/family/talk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) }));
    /* Every screen, both themes (28-11): computer, tablet, phone. */
    const screens = [{ width: 1280, height: 800 }, { width: 820, height: 1100 }, { width: 390, height: 800 }];
    for (const [viewport, scheme] of screens.flatMap((v) => [[v, 'light'], [v, 'dark']])) {
        const kid = await as(KID, viewport, scheme);
        if (SHOTS) await kid.page.addInitScript((t) => { try { localStorage.setItem('clavarium-theme', t); } catch { /* none */ } }, scheme);
        await kid.page.goto(`${base}/`);
        /* Since #431: the administrators' page, filtered -- its list, then its conversation. */
        await until('its page, told it is a member\'s', async () => (await kid.page.evaluate(() => document.documentElement.dataset.role)) === 'member');
        /* Its one conversation opens at start (16-12, 0.3.2-next.107), on every screen: Family, at once. */
        const where = () => kid.page.evaluate(() => ({ view: document.getElementById('app')?.dataset.view, c: new URLSearchParams(location.search).get('c') ?? '' }));
        await until('Family opened at start', async () => { const w = await where(); return w.view === 'room' && w.c === 'family'; });
        await until('Family shown', async () => /family|Family/.test(await kid.page.locator('#name').innerText()));
        assert.equal(await kid.page.locator('#nav-settings').isVisible(), false, 'no settings of the administrators');
        const text = await kid.page.locator('body').innerText();
        assert.doesNotMatch(text, /\bWork\b/, 'nothing of what it was not given');
        assert.equal(await kid.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'nothing wider than the screen');
        /* The administrators' page is not its own, even asked for by its address. */
        /* The administrators' routes: refused, but those of the members' table, filtered (#431). */
        const refused = await kid.page.request.get(`${base}/api/operators`);
        assert.equal(refused.status(), 403);
        const listed = await (await kid.page.request.get(`${base}/api/conversations`)).json();
        assert.deepEqual(listed.map((c) => c.name), ['family'], 'its list: what it was given only');
        if (SHOTS) await kid.page.screenshot({ path: join(SHOTS, `accounts-member-${viewport.width}-${scheme}.png`) });
        /* Its Access (#506): the same entry as the administrators', on every screen (in the list's places on a wide one, the
           bottom bar on a phone); the same page, kept to what it may read -- Family there, never « No conversation yet »; nothing to make. */
        await kid.page.goto(`${base}/`);
        /* The list folded by the conversation opened (as for anybody, kept on this device): opened again, its places under it. */
        await until('its page again', async () => (await kid.page.evaluate(() => document.documentElement.dataset.role)) === 'member');
        /* In Family again at start; its list, with the places, one Back away. */
        await until('Family opened at start again', async () => { const w = await where(); return w.view === 'room' && w.c === 'family'; });
        await kid.page.goBack();
        await until('Back, its list', async () => { const w = await where(); return w.view === 'list' && w.c === ''; });
        await kid.page.evaluate(() => { if (document.getElementById('app')?.dataset.list === 'folded' && innerWidth > 700) document.getElementById('fold').click(); });
        /* Owning nothing, no Access entry (first-glance audit 19-12, item 4: what it cannot use is not shown); the places
           there, Settings among them. Its Access page, reached anyway, stays kept to what it may read. */
        await until('its places, on this screen', async () => kid.page.locator('#nav-settings').isVisible());
        assert.equal(await kid.page.locator('#nav-access').isVisible(), false, 'no Access entry while it owns nothing');
        if (SHOTS) { await kid.page.waitForTimeout(600); } if (SHOTS) await kid.page.screenshot({ path: join(SHOTS, `access-entry-member-${viewport.width}-${scheme}.png`) });
        await kid.page.evaluate(() => document.getElementById('nav-access').click());
        await until('its Access', async () => (await kid.page.locator('#access-board .ab-row[data-id="conversation:family"]').count()) === 1);
        assert.doesNotMatch(await kid.page.locator('#access-board').innerText(), /\bWork\b|No conversation yet/);
        assert.equal(await kid.page.locator('#access-board [data-add]:visible, #map-boxes:visible').count(), 0, 'nothing to make there');
        if (SHOTS) await kid.page.screenshot({ path: join(SHOTS, `access-member-${viewport.width}-${scheme}.png`) });
        assert.deepEqual(kid.errors, [], `${viewport.width} ${scheme}`);
        await kid.page.context().close();
    }
});

test('an administrator gives a member room; the member makes its own conversation, marked with its name for the administrator', { skip: SKIP }, async (t) => {
    const { chromium } = await import(`${PW}/index.mjs`);
    const dir = mkdtempSync(join(tmpdir(), 'clv-members-own-e2e-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'work', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', chatName: 'Work' }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID] }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID] });
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    const as = async (who, viewport = { width: 1280, height: 800 }, colorScheme = 'light') => {
        const context = await browser.newContext({ viewport, colorScheme, extraHTTPHeaders: { 'x-forwarded-email': who } });
        const page = await context.newPage();
        const errors = []; page.on('pageerror', (e) => errors.push(e.message));
        if (SHOTS) await page.addInitScript((th) => { try { localStorage.setItem('clavarium-theme', th); } catch { /* none */ } }, colorScheme);
        return { page, errors };
    };
    const until = async (what, fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { if (await fn().catch(() => false)) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };

    /* Nothing given, no room: the older page /m/ sends to the page, which opens (15-12). */
    const first = await as(KID);
    await first.page.goto(`${base}/m/`);
    await until('sent to the page', async () => new URL(first.page.url()).pathname === '/' && (await first.page.locator('#list').count()) === 1);
    assert.deepEqual(first.errors, []);
    await first.page.context().close();

    /* The administrator gives it 4 GB, 40 GB, 2 cores. */
    const admin = await as(OWNER);
    await admin.page.goto(`${base}/?open=settings&at=operators`);
    const row = admin.page.locator('#operators-rows .op-room');
    await until('its room offered', async () => (await row.count()) === 1);
    assert.equal(await row.locator('select.op-room-mb').inputValue(), '0');
    assert.equal(await row.locator('select.op-room-disk').isVisible(), false, 'disk and cores only once it has memory');
    await row.locator('select.op-room-mb').selectOption('4096');
    await until('disk shown', async () => admin.page.locator('#operators-rows .op-room select.op-room-disk').isVisible());
    await admin.page.locator('#operators-rows .op-room select.op-room-cpus').selectOption('2');
    await until('kept', async () => (await (await admin.page.request.get(`${base}/api/operators`)).json()).operators.find((o) => o.email === KID).quota?.cpus === 2);
    if (SHOTS) await admin.page.locator('#settings-ch-operators').screenshot({ path: join(SHOTS, 'own-admin-room.png') });

    /* The member makes its own from the common page (#431): its « + », the administrators' form without folder nor
       shared machine; on every screen it fits. On a phone its list is the first screen (on a computer its desk is). */
    const screens = [{ width: 1280, height: 800 }, { width: 820, height: 1100 }, { width: 390, height: 800 }];
    for (const [viewport, scheme] of screens.flatMap((v) => [[v, 'light'], [v, 'dark']])) {
        const kid = await as(KID, viewport, scheme);
        await kid.page.goto(`${base}/`);
        /* On a computer its desk comes first, the list folded: opened, as a person does. */
        await until('its « + »', async () => {
            await kid.page.evaluate(() => { const app = document.getElementById('app'); if (app?.dataset.list === 'folded' && innerWidth > 700) document.getElementById('fold').click(); });
            return kid.page.locator('#new').isVisible();
        });
        await kid.page.locator('#new').click();
        await until('the form', async () => kid.page.locator('#newconv-name').isVisible());
        assert.equal(await kid.page.locator('#newconv-where-card').isVisible(), false, 'no shared machine for a member');
        assert.equal(await kid.page.locator('#newconv-group').isVisible(), false, 'no folder of the administrators');
        assert.equal(await kid.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'nothing wider than the screen');
        if (SHOTS) await kid.page.screenshot({ path: join(SHOTS, `own-member-new-${viewport.width}-${scheme}.png`) });
        assert.deepEqual(kid.errors, [], `${viewport.width} ${scheme}`);
        await kid.page.context().close();
    }
    const kid2 = await as(KID, { width: 390, height: 800 });
    await kid2.page.goto(`${base}/`);
    await until('its « + »', async () => kid2.page.locator('#new').isVisible());
    await kid2.page.locator('#new').click();
    await until('the form', async () => kid2.page.locator('#newconv-name').isVisible());
    await kid2.page.locator('#newconv-name').fill('Lessons');
    await kid2.page.locator('#newconv-tools').getByText('Shell', { exact: true }).click();
    await kid2.page.locator('#newconv-create').click();
    await until('in its list', async () => (await kid2.page.locator('#list').getByText(/lessons/i).count()) > 0, 30_000);
    if (SHOTS) await kid2.page.screenshot({ path: join(SHOTS, 'own-member-common-390.png') });
    assert.deepEqual(kid2.errors, []);

    /* The administrator sees it, with the member's name. */
    await admin.page.goto(`${base}/`);
    const mark = admin.page.locator('.kit-chip', { hasText: 'kid' });
    await until('marked with its name', async () => (await mark.count()) > 0, 20_000);
    if (SHOTS) await admin.page.screenshot({ path: join(SHOTS, 'own-admin-list.png') });
    assert.deepEqual(admin.errors, []);
    /* Built before the bench goes. */
    await until('built', async () => (await (await admin.page.request.get(`${base}/api/conversations`)).json()).every((c) => c.phase === 'ready' || c.phase === 'failed'), 30_000);
});

/* #431, 08-12: THE ONE BLOCK « WHO HAS ACCESS », the same for every type, read from /api/assets/<type>/<name>/access:
   its access group set by the name of its level, someone besides, the fixed lines; never a letter on the screen. */
test('the one "People with access" block: a folder\'s access group and someone besides, by the levels\' names', { skip: SKIP }, async (t) => {
    const { chromium } = await import(`${PW}/index.mjs`);
    const dir = mkdtempSync(join(tmpdir(), 'clv-access-e2e-'));
    writeFileSync(join(dir, 'conversations.json'), JSON.stringify([{ name: 'family', tool: 'shell', memoryMb: 768, phase: 'ready', work: 'kept', chatName: 'Family' }]));
    mkdirSync(join(dir, 'resources', 'photos'), { recursive: true });
    writeFileSync(join(dir, 'resources.json'), JSON.stringify([{ name: 'photos', type: 'folder', attachments: { family: 'read' } }]));
    writeFileSync(join(dir, 'people.json'), JSON.stringify({ admins: [OWNER], members: [KID], groups: { fam: [KID] } }));
    const server = await startHome({ port: 0, host: ['true'], dataDir: dir, operators: [OWNER, KID] });
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); });
    const until = async (what, fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { if (await fn().catch(() => false)) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await new Promise((r) => { setTimeout(r, 200); }); } };
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { 'x-forwarded-email': OWNER } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const state = async () => (await page.request.get(`${base}/api/assets/folder/photos/access`)).json();
    await page.goto(`${base}/?open=assets&a=folder:photos`);
    const block = page.locator('.access-who[data-kind="folder"]');
    await until('the block', async () => /Access group/.test(await block.innerText()));
    assert.match(await block.innerText(), /Administrators: always have access/);
    /* Who can reach it, and why: folded behind « Why? » (19-12), opened on demand. */
    assert.doesNotMatch(await block.innerText(), /Everyone else/, 'folded at first');
    await block.locator('summary.access-who-why-open').click();
    assert.match(await block.innerText(), /Everyone else\s+no access/);
    await block.locator('select[aria-label="Access group of photos"]').selectOption('fam');
    await until('its group set', async () => (await state()).group === 'fam');
    await until('its level shown', async () => !(await block.locator('select[aria-label="What its access group may do in photos"]').isHidden()));
    await block.locator('select[aria-label="What its access group may do in photos"]').selectOption('write');
    await until('written by its name', async () => (await state()).groupLevel === 'write');
    /* Reached through the conversation it is attached to. */
    await page.request.post(`${base}/api/operators/${encodeURIComponent(KID)}/give`, { data: { conversation: 'family', chat: 'write', terminal: true }, headers: { origin: base } });
    await page.goto(`${base}/?open=assets&a=folder:photos`);
    await until('its fold', async () => (await block.locator('summary.access-who-why-open').count()) === 1);
    await block.locator('summary.access-who-why-open').click();
    await until('the way through Family', async () => /chat \+ terminal on (Family|family)/.test(await block.innerText()));
    const text = await block.innerText();
    assert.doesNotMatch(text, /\b(rw|rwx|rx)\b/, 'no letters on the screen');
    /* The same block in Access (#506): photos touched there, its group and the way through Family, said the same. */
    await page.goto(`${base}/?open=access`);
    const row = page.locator('#access-board .ab-row[data-id="folder:photos"]');
    await until('photos in Access', async () => (await row.count()) === 1);
    await row.click();
    const there = page.locator('#ab-detail .access-who[data-kind="folder"]');
    await until('its fold there', async () => (await there.locator('summary.access-who-why-open').count()) === 1);
    await there.locator('summary.access-who-why-open').click();
    await until('the same block there', async () => /chat \+ terminal on (Family|family)/.test(await there.innerText()));
    assert.match(await page.locator('#access-board .ab-row[data-id="group:fam"] .ab-why').innerText(), /access group · Write/);
    assert.deepEqual(errors, []);
});
