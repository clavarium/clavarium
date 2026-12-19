/* A LIST ITS AI OFFERS, WHOEVER LOOKS (19-12, the operator on préprod: an administrator in a family member's
   conversation saw « Classeur introuvable » on the card its AI offered, under "the list now opens on the family
   tree" -- the Lists tab of that conversation showing that list fine). The chip sees exactly what the Lists tab
   sees: its name, how many cards, and it opens -- plain, on a card, or in a view, the family tree (/tree) included,
   a view Binder 0.1.72 gives a People list. For the administrator in the member's conversation, the member in its
   own, the administrator in its own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const ADMIN = 'admin@example.com'; const DAD = 'dad@example.com';
const said = (id, text) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: new Date().toISOString(), kind: 'say', text })}\n`;

test('a list its AI offers shows its count and opens, the family tree too: admin in a member\'s conversation, the member in its own, admin in its own', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [ADMIN, DAD], members: [DAD] });
    const admin = await b.person({ as: ADMIN });
    const dad = await b.person({ as: DAD });
    /* The member's own conversation, a People list given to it (as on préprod: "main Dad", Classeur des proches; a member
       makes no list by hand: its AI, or an administrator, does). */
    assert.equal((await admin.api(`/api/operators/${encodeURIComponent(DAD)}/quota`, { mb: 4096, diskGb: 40, cpus: 2 })).status, 200);
    const made = await dad.api('/api/conversations', { title: 'dad-main', tool: 'shell' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.name, 'dad-main');
    await admin.until('its chat on', async () => existsSync(join(b.dir, 'data', 'work', 'dad-main', '.parley')) || ((await admin.api('/api/conversations/dad-main/talk', { on: true })).status === 200 && existsSync(join(b.dir, 'data', 'work', 'dad-main', '.parley'))), 90_000);
    const asked = await admin.api('/api/binder', { op: 'create-list', args: { template: 'people', title: 'Classeur des proches' } });
    const kin = asked.body?.data;
    assert.ok(kin?.id, JSON.stringify(asked.body));
    await admin.api('/api/binder', { op: 'grant', args: { list: kin.id, to: 'conversation:dad-main', access: 'write' } });
    await admin.api('/api/binder', { op: 'add', args: { list: kin.id, title: 'Albéric' } });
    await admin.api('/api/binder', { op: 'add', args: { list: kin.id, title: 'Nadine' } });
    const viewed = await admin.api('/api/binder', { op: 'edit-list', args: { list: kin.id, view: 'tree' } });
    assert.equal(viewed.body?.ok, true, JSON.stringify(viewed.body));
    /* The administrator's own conversation and list. */
    await admin.create('mine');
    await admin.api('/api/conversations/mine/talk', { on: true });
    const own = (await admin.api('/api/binder', { op: 'create-list', args: { template: 'people', title: 'Mes proches' } })).body.data;
    await admin.api('/api/binder', { op: 'grant', args: { list: own.id, to: 'conversation:mine', access: 'write' } });
    await admin.api('/api/binder', { op: 'add', args: { list: own.id, title: 'Moi' } });
    const offer = (name, l) => writeFileSync(join(b.dir, 'data', 'work', name, '.parley', 'from-agent.jsonl'),
        said('a1', `Vue arbre :\n\n[${l.title}](list:${l.id}/tree)\n\nOu bien : [${l.title}](list:${l.id})`));
    offer('dad-main', kin); offer('mine', own);

    for (const [who, me, name, l, count] of [['admin in the member\'s conversation', admin, 'dad-main', kin, '2'], ['the member in its own', dad, 'dad-main', kin, '2'], ['admin in its own', admin, 'mine', own, '1']]) {
        const { page } = me;
        await page.goto(`${b.origin}/?c=${name}`);
        const chatTab = page.locator('#view-chat');
        await me.until(`${who}: its chat`, async () => page.locator('#simple-thread').isVisible() || chatTab.isVisible(), 30_000);
        if (await chatTab.isVisible().catch(() => false) && (await chatTab.getAttribute('aria-pressed')) !== 'true') await chatTab.click();
        const chips = page.locator('#simple-thread .parley-said[data-from=agent] .parley-refchip[data-scheme="list"]');
        await me.until(`${who}: its two chips`, async () => (await chips.count()) === 2, 30_000);
        const sub = (i) => chips.nth(i).locator('.list-sub').innerText().catch(() => '');
        await me.until(`${who}: counted`, async () => /\d/.test(await sub(0)) && /\d/.test(await sub(1)), 20_000).catch(() => {});
        for (const i of [0, 1]) assert.match(await sub(i), new RegExp(`^${count} `), `${who}, chip ${i}: « ${await sub(i)} »`);
        /* Opened on the family tree: that list alone, its Relations view. */
        /* Tapped as a person does; a machine the bench cannot build for the member (its work folder « could not be shown
           in the machine ») keeps its notice over the page: there, the chip's own tap. */
        if (await page.locator('#notice').isVisible().catch(() => false)) await chips.nth(0).dispatchEvent('click');
        else await chips.nth(0).click();
        await me.until(`${who}: the list in the window`, async () => (await page.locator('#preview-body .binder-seg [data-view="tree"][aria-pressed="true"]').count()) === 1, 20_000);
        assert.equal(await page.locator('#preview-name').textContent(), l.title, who);
        await page.locator('#preview-close').dispatchEvent('click');
        assert.deepEqual(me.errors, [], who);
    }
});
