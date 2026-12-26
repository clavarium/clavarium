import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE SUBJECTS IN VIEW (variant P of the welcome trial, 26-12): under the conversation's name a row of visible chips --
   « Sujets », « Tout », one chip per open subject, « + Nouveau sujet » -- and, in the bar, « Une seule conversation, qui
   continue » where the « Tout ▾ » pill was. Closed subjects stay behind a quiet « Fermés » link. No subject: only « +
   Nouveau sujet ». One word, « sujet », everywhere; names shown without their technical dash; targets of 40 px on a phone.
   CLAVARIUM_SHOTS=dir: each screen is also photographed, light and dark (pj- files). */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const SCREENS = { desktop: { width: 1280, height: 800 }, tablet: { width: 1056, height: 660 }, phone: { width: 390, height: 844 }, small: { width: 320, height: 640 } };
const at = (s) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
const AGO = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const row = (n, s, rest) => `${JSON.stringify({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, at: at(s), ...rest })}\n`;
const shot = async (me, name, show = async () => {}) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const theme of ['light', 'dark']) {
        await me.page.emulateMedia({ colorScheme: theme });
        await me.page.waitForTimeout(400);
        await show();
        await me.page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
    }
};
const LONG = 'Preparation-voyage-famille-Lisbonne-2027';
const OPEN = ['Voyage-Lisbonne', 'Impots', 'Velo', 'Boitier', 'Cuisine', 'Blog-de-janvier', 'Cadeaux-de-Noel', LONG].slice(0, 6);
const DECLARED = [
    ...OPEN.map((name) => ({ name, mission: `Mission de ${name}.` })),
    { name: LONG, mission: 'Un nom tres long.' },
    { name: 'Revue-de-mardi', mission: 'La revue.', closed: true, closedAt: AGO(2) },
    { name: 'Vieux-dossier', mission: 'Fini.', closed: true, closedAt: AGO(20) },
    { name: 'Ancien', mission: 'Fini avant la date.', closed: true },
];

async function setup(t, { device, topics, locale = 'fr-FR', lines = true }) {
    const b = await bench(t);
    const me = await b.person({ phone: device === 'phone' || device === 'small', locale });
    if (device !== 'phone' && device !== 'small') await me.create('maison');
    await me.create('clavarium');
    assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
    const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
    if (topics) writeFileSync(join(bridge, 'topics.json'), JSON.stringify(topics));
    writeFileSync(join(bridge, 'from-agent.jsonl'), lines
        ? row(1, 0, { kind: 'say', text: 'Un mot sans sujet.' })
          + row(2, 1, { kind: 'say', text: 'Le billet pour Lisbonne est reserve.', topic: 'Voyage-Lisbonne' })
          + row(3, 2, { kind: 'ask', text: 'Quel jour pour le velo ?', topic: 'Velo', choices: ['Lundi', 'Mardi'] })
        : row(1, 0, { kind: 'say', text: 'Un mot sans sujet.' }));
    const { page } = me;
    await page.setViewportSize(SCREENS[device]);
    await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
    await page.goto(`${b.origin}/?c=clavarium`);
    await me.until('the thread', async () => (await page.locator('#simple-thread .parley-said').count()) > 0);
    return { b, me, page, bridge };
}

for (const device of ['desktop', 'tablet', 'phone', 'small']) {
    test(`subjects in view: chips, sub-title, closed link, one vocabulary (${device})`, { skip: SKIP }, async (t) => {
        const { me, page } = await setup(t, { device, topics: DECLARED });
        const chips = page.locator('#topic-chips');
        await me.until('the chips', async () => chips.isVisible().catch(() => false));
        /* The pill « Tout ▾ » is gone; the sub-title says the conversation goes on. */
        assert.equal(await page.locator('#topic-pick').count(), 0, 'no « Tout ▾ » pill');
        assert.match(await page.locator('#topic-box').innerText(), /^Une seule conversation, qui continue$/);
        assert.equal(await page.locator('#topic-box').isVisible(), true);
        /* The row: label, « Tout » (current), a chip per open subject without its technical dash, then the new one. */
        const names = (await chips.locator('.topic-btn').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/ \d+$/, ''));
        assert.equal(names[0], 'Tout');
        assert.equal(await chips.locator('.topic-btn').first().getAttribute('aria-current'), 'true');
        assert.deepEqual(names.slice(1, 7), ['Voyage Lisbonne', 'Impots', 'Velo', 'Boitier', 'Cuisine', 'Blog de janvier']);
        assert.equal(names.at(-1), '+ Nouveau sujet');
        assert.match(await chips.innerText(), /^Sujets/);
        assert.ok(!names.some((x) => /-/.test(x.replace('+ ', ''))), 'no dash in a name shown');
        assert.ok(!names.includes('Revue de mardi'), 'closed ones stay behind « Fermés »');
        await shot(me, `pj-${device}-puces`);
        /* Closed: a quiet link; the one of 20 days is not offered, the other two are, once opened. */
        const link = chips.locator('.topic-closed-link');
        assert.match(await link.innerText(), /^Fermés/);
        assert.equal(await chips.locator('.topic-btn[data-closed]').count(), 0);
        await link.click();
        assert.deepEqual((await chips.locator('.topic-btn[data-closed]').allInnerTexts()).map((x) => x.trim()), ['Revue de mardi', 'Ancien']);
        /* Vocabulary: one word. */
        const words = await page.evaluate(() => (document.getElementById('room')?.innerText ?? '') + ' ' + (document.getElementById('list')?.innerText ?? ''));
        assert.doesNotMatch(words, /\bfils?\b|thread|topic|\bTous\b/i, 'no « fil », « thread », « topic », « Tous » on the screen');
        /* Targets: 40 px on a phone; the row scrolls sideways, the page does not. */
        if (device === 'phone' || device === 'small') {
            for (const el of await chips.locator('.topic-row button').all()) {
                if (!(await el.isVisible())) continue;
                const box = await el.boundingBox();
                assert.ok(box.height >= 40, `a target of ${Math.round(box.height)} px: ${(await el.innerText()).trim()}`);
            }
            const scroll = await chips.locator('.topic-row').evaluate((n) => ({ s: n.scrollWidth, c: n.clientWidth, o: getComputedStyle(n).overflowX }));
            assert.ok(scroll.s > scroll.c && /auto|scroll/.test(scroll.o), 'the row scrolls sideways');
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page has no sideways scroll');
        const edge = await chips.boundingBox();
        assert.ok(edge.x >= 0 && edge.x + edge.width <= SCREENS[device].width + 1, 'the row is on the screen');
        /* A subject: only its messages, its mission, « Fermer ce sujet » (sober). */
        await chips.locator('.topic-btn', { hasText: 'Voyage Lisbonne' }).click();
        await me.until('filtered', async () => (await page.locator('#simple-thread .parley-said[data-from=agent]').count()) === 1);
        assert.equal(await chips.locator('.topic-btn[aria-current=true]').innerText().then((x) => x.trim()), 'Voyage Lisbonne');
        const close = page.locator('.topic-act', { hasText: 'Fermer ce sujet' });
        assert.equal(await close.isVisible(), true);
        await shot(me, `pj-${device}-sujet`);
        await close.click();
        const reopen = page.locator('.topic-act', { hasText: 'Rouvrir' });
        await me.until('Reopen offered', async () => reopen.isVisible().catch(() => false));
        await shot(me, `pj-${device}-ferme`);
        assert.deepEqual(me.errors, []);
    });
}

test('subjects in view: « Fermer ce sujet » is sober, « Rouvrir » wears the accent', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop', topics: DECLARED });
    await me.until('chips', async () => page.locator('#topic-chips').isVisible().catch(() => false));
    await page.locator('#topic-chips .topic-btn', { hasText: 'Impots' }).click();
    const close = page.locator('.topic-act', { hasText: 'Fermer ce sujet' });
    await me.until('the close link', async () => close.isVisible().catch(() => false));
    const closeColor = await close.evaluate((n) => getComputedStyle(n).color);
    await close.click();
    const reopen = page.locator('.topic-act', { hasText: 'Rouvrir' });
    await me.until('the reopen link', async () => reopen.isVisible().catch(() => false));
    assert.notEqual(await reopen.evaluate((n) => getComputedStyle(n).color), closeColor);
    assert.equal(await page.locator('.topic-act', { hasText: /^Nouvelle fois$/ }).count(), 0, 'no obscure « Nouvelle fois »');
    assert.equal(await page.locator('.topic-act').count(), 2);
    assert.deepEqual(me.errors, []);
});

for (const device of ['desktop', 'phone']) {
    test(`subjects in view: no subject, only « + Nouveau sujet » (${device})`, { skip: SKIP }, async (t) => {
        const { me, page } = await setup(t, { device, topics: [], lines: false });
        const chips = page.locator('#topic-chips');
        await me.until('the chips', async () => chips.isVisible().catch(() => false));
        assert.deepEqual((await chips.locator('.topic-row button').allInnerTexts()).map((x) => x.trim()), ['+ Nouveau sujet']);
        assert.doesNotMatch(await chips.innerText(), /Tout|Sujets|Fermés/);
        assert.equal(await page.locator('#topic-pick').count(), 0, 'no empty « Tout ▾ »');
        assert.match(await page.locator('#topic-box').innerText(), /Une seule conversation, qui continue/);
        await shot(me, `pj-${device}-aucun`);
        assert.deepEqual(me.errors, []);
    });
}

for (const device of ['desktop', 'phone']) {
    test(`subjects in view: a new subject from its chip; Escape closes the field only (${device})`, { skip: SKIP }, async (t) => {
        const { me, page, bridge } = await setup(t, { device, topics: [{ name: 'Boitier', mission: 'Le boitier.' }] });
        const chips = page.locator('#topic-chips');
        await me.until('the chips', async () => chips.isVisible().catch(() => false));
        await chips.locator('.topic-add').click();
        const field = page.locator('#topic-chips .topic-new input[type=text]').first();
        assert.equal(await field.isVisible(), true);
        assert.equal(await field.getAttribute('placeholder'), 'Nom du sujet');
        /* The help line: same assistant, same memory; never « isolé » / « séparé ». */
        assert.equal((await page.locator('#topic-chips .topic-help').innerText()).trim(), 'Même assistant, même mémoire : un sujet sert à ranger.');
        assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /isolé|séparé/i);
        await shot(me, `pj-${device}-nouveau`);
        /* Escape: the field closes, the conversation stays. */
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#topic-chips .topic-new input[type=text]').isVisible().catch(() => false), false, 'the field is closed');
        await page.waitForTimeout(400);
        assert.equal(await chips.isVisible(), true, 'the conversation is still there');
        assert.equal(await page.locator('#simple-thread .parley-said').count() > 0, true);
        /* Create it. */
        await chips.locator('.topic-add').click();
        await field.fill('Café du matin');
        await page.locator('#topic-chips .topic-new button[type=submit]').click();
        await me.until('the new subject chosen', async () => /^Cafe du matin$/.test((await chips.locator('.topic-btn[aria-current=true]').innerText().catch(() => '')).trim()));
        assert.equal(JSON.parse(readFileSync(join(bridge, 'topics.json'), 'utf8')).at(-1).name, 'Cafe-du-matin');
        /* Escape with nothing open: what it always did (the phone goes back to the list). */
        await page.locator('#topic-chips .topic-btn').first().focus();
        await page.keyboard.press('Escape');
        if (device === 'phone') await me.until('back to the list', async () => !(await chips.isVisible().catch(() => false)));
        assert.deepEqual(me.errors, []);
    });
}

test('subjects in view: a very long name is cut inside its chip, the row stays tidy (phone)', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'phone', topics: [{ name: LONG, mission: 'Long.' }, { name: 'Velo', mission: 'Velo.' }] });
    const chips = page.locator('#topic-chips');
    await me.until('the chips', async () => chips.isVisible().catch(() => false));
    const long = chips.locator('.topic-btn', { hasText: 'Preparation voyage famille' });
    const box = await long.boundingBox();
    assert.ok(box.width <= 390 * 0.8, `the long chip is capped (${Math.round(box.width)} px)`);
    assert.ok(await long.locator('.topic-btn-name').evaluate((n) => n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis'), 'cut with an ellipsis');
    await long.click();
    const bar = await page.locator('#room > header').boundingBox();
    assert.ok(bar.height < 90, `the bar stays low (${Math.round(bar.height)} px)`);
    await shot(me, 'pj-phone-nom-long');
    assert.deepEqual(me.errors, []);
});

test('subjects in view: English words', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop', topics: [{ name: 'Boitier', mission: 'The box.' }], locale: 'en-US', lines: false });
    const chips = page.locator('#topic-chips');
    await me.until('the chips', async () => chips.isVisible().catch(() => false));
    assert.match(await page.locator('#topic-box').innerText(), /^One conversation, that keeps going$/);
    assert.deepEqual((await chips.locator('.topic-btn').allInnerTexts()).map((x) => x.trim()), ['All', 'Boitier', '+ New topic']);
    assert.equal(await page.locator('#new').getAttribute('title'), 'New assistant');
    await chips.locator('.topic-add').click();
    assert.equal((await page.locator('#topic-chips .topic-help').innerText()).trim(), 'Same assistant, same memory: a subject is for tidying.');
    assert.deepEqual(me.errors, []);
});

test('the « + » of the list says « Nouvel assistant »', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop', topics: [] });
    assert.equal(await page.locator('#new').getAttribute('title'), 'Nouvel assistant');
    assert.equal(await page.locator('#new').getAttribute('aria-label'), 'Nouvel assistant');
    assert.deepEqual(me.errors, []);
});
