/* A CONVERSATION'S ASSETS ARE ITS PEOPLE'S (16-12, the owner's bug then his rule: "exactly like when I'm
   administrator: I go into a conversation and see its different assets"): a member who has the conversation sees in
   its Assets tab what the administrator sees there, and opens each in the panel -- a mailbox's mail (his own), its
   Work folder (a file opened), a list, a folder of the administrators' given to it -- as far as it has the
   conversation: the writer gets it as given, the reader reads. Giving stays the administrators' (and an owner's).
   The mailbox is a connector of this test. example.com only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com'; const MUM = 'mum@example.com';
const MAILBOX = { id: 'dad-mail', title: 'Dad mailbox', kind: 'mail', connector: 'mail', config: { provider: 'microsoft', user: 'dad@example.com' }, grants: { 'conversation:main-dad': { level: 'propose' } } };

test('a member of a conversation sees its assets as the administrator does, and opens them: mail, Work folder, a list; a reader reads', { skip: SKIP }, async (t) => {
    const connector = { run: async (verb) => {
        if (verb === 'mail.list') return { text: 'listed', size: 6, messages: [{ id: 'm1', from: 'Doctor <doc@example.com>', subject: 'Your appointment', date: new Date().toISOString() }] };
        if (verb === 'mail.read') return { text: 'read', size: 4, message: { id: 'm1', from: 'Doctor <doc@example.com>', subject: 'Your appointment', date: new Date().toISOString(), text: 'Tuesday at ten.' } };
        throw new Error(`${verb} is not done here`);
    } };
    const b = await bench(t, { operators: [OWNER, DAD, MUM], members: [DAD, MUM], tetherTargets: [MAILBOX], tetherConnectors: { mail: connector } });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    /* Its Work folder, a file in it; a list given to it. */
    const work = join(b.dir, 'kept-work', 'main-dad', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'shopping.txt'), 'bread, milk\n');
    const plan = (await me.api('/api/binder', { op: 'create-list', args: { template: 'simple', title: 'Holidays' } })).body.data;
    await me.api('/api/binder', { op: 'grant', args: { list: plan.id, to: 'conversation:main-dad', access: 'write' } });
    await me.api('/api/binder', { op: 'add', args: { list: plan.id, title: 'Book the train' } });
    assert.equal(await me.page.evaluate(async () => (await fetch('/api/assets/access/dad-mail/owner', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: 'dad@example.com' }) })).status), 200);
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write' })).status, 200);
    assert.equal((await me.api('/api/operators/mum%40example.com/give', { conversation: 'main-dad', chat: 'read' })).status, 200);

    /* What the administrator's Assets tab lists for it. */
    const rowsOf = async (who) => {
        const page = who.page;
        await who.until('its Assets tab', async () => page.locator('#view-assets').isVisible(), 20_000);
        await page.locator('#view-assets').click();
        await who.until(`its assets (${await page.locator('#cassets-rows .as-row').evaluateAll((rows) => rows.map((r) => r.dataset.asset)).catch(() => '?')})`, async () => (await page.locator('#cassets-rows .as-row').count()) >= 3, 20_000);
        return (await page.locator('#cassets-rows .as-row').evaluateAll((rows) => rows.map((r) => r.dataset.asset))).sort();
    };
    await me.page.goto(`${b.origin}/?c=main-dad`);
    const adminRows = await rowsOf(me);
    for (const key of ['connexion:dad-mail', 'folder:work', `list:${plan.id}`]) assert.ok(adminRows.includes(key), `the administrator sees ${key}: ${adminRows}`);

    for (const [who, writes] of [[DAD, true], [MUM, false]]) {
        const member = await b.person({ as: who, at: '/?c=main-dad' });
        const page = member.page;
        const refused = [];
        /* What uses its assets, never refused (the administration -- who has access -- is: its block hides, as designed). */
        const USE = /^\/api\/(tether\/|files|resources|mailboxes|conversations|binder$)/;
        page.on('response', (r) => { const path = new URL(r.url()).pathname; if (USE.test(path) && r.status() === 403) refused.push(`${r.request().method()} ${path}`); });
        /* The same rows as the administrator -- but the USB device of one's own browser, when an administrator gave it
           (no conversation has it by default since 19-12): no asset of anyone's (not in the one check: left as it was). */
        assert.deepEqual(await rowsOf(member), adminRows.filter((k) => k !== 'connexion:usb-device'), `${who}: what the administrator sees`);
        assert.equal(await page.locator('#cassets-attach').isVisible(), writes, `${who}: giving there only for one who writes in it`);
        const open = async (key) => { await page.locator(`#cassets-rows .as-row[data-asset="${key}"]`).click(); };
        /* Its mail. */
        await open('connexion:dad-mail');
        const mail = page.locator('#cassets-detail .as-mail');
        await member.until(`${who}: its mail`, async () => (await mail.locator('.mv-msg').count()) === 1, 20_000);
        assert.doesNotMatch(await page.locator('#cassets-detail').innerText(), /for administrators/i);
        await mail.locator('.mv-msg').first().locator('summary').click();
        await member.until(`${who}: its words`, async () => /Tuesday at ten/.test(await mail.innerText()), 10_000);
        /* Its Work folder: a file, opened. */
        await open('folder:work');
        const file = page.locator('#files-rows .file', { hasText: 'shopping.txt' });
        await member.until(`${who}: its work folder`, async () => (await file.count()) === 1, 20_000);
        await file.click();
        await member.until(`${who}: the file opened`, async () => /bread, milk/.test(await page.locator('#preview-body').innerText().catch(() => '')), 10_000);
        assert.equal(await page.locator('#preview-edit').isVisible(), writes, `${who}: written only by one who writes in it`);
        await page.keyboard.press('Escape');
        /* A list. */
        await open(`list:${plan.id}`);
        /* (As the administrator's: its cards counted there, opened in its Lists tab.) */
        const opener = page.locator('#cassets-detail [data-act="open-list"]');
        await member.until(`${who}: its list`, async () => /1 card/.test(await page.locator('#cassets-detail').innerText()) && opener.isVisible(), 20_000);
        await opener.click();
        await member.until(`${who}: its cards`, async () => /Book the train/.test(await page.locator('#clists-binder').innerText().catch(() => '')), 20_000);
        assert.deepEqual(refused, [], `${who}: nothing refused on the way`);
        assert.deepEqual(member.errors, []);
        await page.context().close();
    }
});
