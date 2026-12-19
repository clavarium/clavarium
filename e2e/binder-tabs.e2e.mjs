/* A BINDER IN ASSETS, TWO TABS (first-glance audit 19-12, the owner's choice): « Réglages » first, chosen -- every
   setting of it, none lost --, « Fiches (3) » its cards; a tab a finger's size; the English words of an English page.
   On a computer and a phone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

/* EVERY SETTING OF A BINDER, never one lost (the owner, 19-12): its group (« Rangé dans »), its kind, the conversations
   that use it and their « + », its owner, its access group, other people and « Ajouter », « Supprimer… ». */
const SETTINGS = {
    'Rangé dans': '.kit-groupchip-sel',
    'its kind': '.kit-aspanel-top .kit-chip:text-matches("Classeur|Binder")',
    'used by (conversations)': '.kit-access',
    'used by +': '.kit-access .as-add',
    'owner': '.access-who[data-kind="list"] select[aria-label^="Owner of"]',
    'access group': '.access-who[data-kind="list"] select[aria-label^="Access group of"]',
    'other people': '.access-who[data-kind="list"] input',
    'Ajouter': '.access-who[data-kind="list"] .access-who-add-go',
    'Supprimer…': '.kit-asdelete',
};
const missing = async (detail) => {
    const out = [];
    for (const [name, sel] of Object.entries(SETTINGS)) if ((await detail.locator(sel).count()) === 0 || !(await detail.locator(sel).first().isVisible())) out.push(name);
    return out;
};

test('a binder in Assets: two tabs, « Réglages » first with every setting, « Fiches (3) » its cards', { skip: SKIP }, async (t) => {
    const OWNER = 'owner@example.com'; const DAD = 'papa@example.com';
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('coder', 'Shell', { chat: false });
    const op = async (o, args) => (await me.api('/api/binder', { op: o, args })).body;
    const home = (await op('create-list', { template: 'development', title: 'Projets maison' })).data;
    for (const title of ['Repeindre la chambre', 'Réparer la fuite', 'Trier le grenier']) assert.equal((await op('add', { list: home.id, title })).ok, true);
    const words = { fr: ['Réglages', 'Fiches (3)'], en: ['Settings', 'Cards (3)'] };
    for (const [phone, lang] of [[false, 'fr'], [true, 'fr'], [false, 'en'], [true, 'en']]) {
        const who = await b.person({ as: OWNER, phone, at: '/?open=assets', ...(lang === 'fr' ? { locale: 'fr-FR' } : {}) });
        const p = who.page; const at = `${phone ? 'phone' : 'computer'} ${lang}`;
        const row = p.locator('#assets-rows .as-row').filter({ hasText: 'Projets maison' }).first();
        await who.until(`${at}: Assets`, async () => (await row.count()) === 1 && await row.isVisible(), 20_000);
        await row.click();
        const detail = p.locator('#assets-detail');
        const tab = (v) => detail.locator(`.as-tabs [data-value="${v}"]`);
        await who.until(`${at}: its tabs`, async () => (await tab('settings').count()) === 1 && (await tab('cards').count()) === 1, 20_000);
        /* The tabs, in the page's words; « Settings » chosen first. */
        assert.equal((await tab('settings').innerText()).trim(), words[lang][0]);
        assert.equal((await tab('cards').innerText()).trim(), words[lang][1]);
        assert.equal(await tab('settings').getAttribute('aria-pressed'), 'true');
        assert.doesNotMatch(await detail.innerText(), /^(CARDS|Cards|Open|Close)$/m, `${at}: no old « Cards / Open »`);
        /* Settings: every one of them, at once; no card. */
        await who.until(`${at}: every setting`, async () => (await missing(detail)).length === 0, 20_000).catch(async () => assert.deepEqual(await missing(detail), [], `${at}: settings missing`));
        assert.equal(await detail.locator('.as-binder .binder-bar').count(), 0, `${at}: no card on Settings`);
        /* A big target: a finger's. */
        const box = await tab('cards').boundingBox();
        assert.ok(box && box.height >= (phone ? 44 : 32), `${at}: the tab is a finger's size (${box?.height})`);
        /* Cards: its cards, the settings out of the way. */
        await tab('cards').click();
        await who.until(`${at}: its cards`, async () => /Trier le grenier/.test(await detail.locator('.as-binder').innerText().catch(() => '')), 20_000);
        assert.equal(await tab('cards').getAttribute('aria-pressed'), 'true');
        assert.equal(await detail.locator('.kit-access').count(), 0, `${at}: settings out of the way on Cards`);
        assert.equal(await detail.locator('.kit-asdelete').count(), 0, `${at}: Delete with the settings`);
        /* Back to Settings: one tap, all there again. */
        await tab('settings').click();
        await who.until(`${at}: settings again`, async () => (await missing(detail)).length === 0, 20_000).catch(async () => assert.deepEqual(await missing(detail), [], `${at}: settings missing, back`));
        assert.equal(await detail.locator('.as-binder .binder-bar').count(), 0);
        assert.deepEqual(who.errors, []);
        await p.context().close();
    }
});
