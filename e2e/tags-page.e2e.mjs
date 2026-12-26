import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bench, SKIP } from './bench.mjs';

/* THE TAGS ON THE PAGE (26-12, lot 3 of the optional sorting, Binder card 767; the operator chose variant A): the sorting is
   OFF unless it is turned on -- then the conversation is a plain one: no row, no button, no label on a message. Turned on
   (a quiet item of the « ⋯ » menu, or the AI's `parley tags on`): a row « Étiquettes · Tout · a · b… », a tap on one or
   several keeps only the messages that carry any of them, each message wears its tags as small pills, the owner corrects the
   tags of a message of the person with one touch (take one off, add one, a new one), what is written under a filter carries
   its tag. The AI places the tags; nothing is closed, nothing has a mission.
   CLAVARIUM_SHOTS=dir: each screen is also photographed, light and dark (et- files). */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const SCREENS = { desktop: { width: 1280, height: 800 }, tablet: { width: 1056, height: 660 }, phone: { width: 390, height: 844 } };
/* WITH THE PARLEY THE BETA PINS, AND WITH THE ONE THAT CARRIES TAGS (26-12): a Parley before the tags (0.17.130) hands over a
   message's `topic` only when it is plain ASCII, never its `tags`. The tests of the full behaviour (several tags, accents, the
   AI's or the owner's filing) run when the installed Parley hands tags over; with the older one, the test at the end says what
   the page really does (the sorting stays off unless turned on; turned on, it keeps to the old plain subjects, and breaks nothing). */
const PARLEY_HOST = readFileSync(fileURLToPath(new URL('../node_modules/clavarium-parley/host/parley-host.mjs', import.meta.url)), 'utf8');
const FULL = /Array\.isArray\(m\?\.tags\)/.test(PARLEY_HOST);
const full = (name, options, fn) => { if (FULL) test(name, options, fn); };
const at = (s) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const row = (n, s, rest) => `${JSON.stringify({ id: id(n), at: at(s), ...rest })}\n`;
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
/* A thread as the bridges really write it: old lines (a topic only), new ones (tags and topic, the first), a message of the
   person the AI filed (a retag event), one the person wrote under a tag, and free ones. */
const AGENT = row(1, 0, { kind: 'say', text: 'Un mot sans étiquette.' })
    + row(2, 1, { kind: 'say', text: 'Le billet pour Lisbonne est réservé.', topic: 'voyage', tags: ['voyage'] })
    + row(3, 2, { kind: 'ask', text: 'Quel jour pour le vélo ?', topic: 'vélo', tags: ['vélo'], choices: ['Lundi', 'Mardi'] })
    + row(4, 3, { kind: 'say', text: 'Le boîtier répond sur le Wi-Fi.', topic: 'boîtier', tags: ['boîtier', 'accueil'] })
    + row(5, 4, { kind: 'say', text: 'Les impôts sont payés.', topic: 'impots' })
    + '';
/* The person's lines are written the real way (the server writes them); the AI then files the first, by its event. */
const PERSON = [['Et pour le boîtier ?'], ['Merci beaucoup.'], ['Je pars en mai.', 'voyage']];
const ORDER = ['voyage', 'boîtier', 'impots', 'accueil', 'vélo'];

async function setup(t, { device, on = true, locale = 'fr-FR', agent = AGENT, storage = {} }) {
    const b = await bench(t);
    const me = await b.person({ phone: device === 'phone', locale });
    if (device !== 'phone') await me.create('maison');
    await me.create('clavarium');
    assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
    const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
    writeFileSync(join(bridge, 'from-agent.jsonl'), agent);
    for (const [text, topic] of PERSON) assert.equal((await me.api('/api/conversations/clavarium/talk', { text, quick: true, ...(topic ? { topic } : {}) })).status, 201);
    const sent = readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8');
    const ids = Object.fromEntries(sent.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.text, m.id]));
    writeFileSync(join(bridge, 'from-agent.jsonl'), readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8') + row(8, 8, { kind: 'retag', text: '', retag: ids['Et pour le boîtier ?'], topic: 'boîtier', tags: ['boîtier'], by: 'ai' }));
    if (on) writeFileSync(join(bridge, 'tags.json'), JSON.stringify({ on: true, at: at(9) }));
    const { page } = me;
    await page.setViewportSize(SCREENS[device]);
    await page.evaluate((s) => { try { localStorage.setItem('clavarium-theme', 'system'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } catch { /* none */ } }, storage);
    await page.goto(`${b.origin}/?c=clavarium`);
    await me.until('the thread', async () => (await page.locator('#simple-thread .parley-said').count()) > 0);
    return { b, me, page, bridge, ids, sent };
}
const names = async (chips) => (await chips.locator('.topic-btn').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/ \d+$/, ''));
const saidTexts = (page) => page.locator('#simple-thread .parley-said').evaluateAll((n) => n.map((x) => x.textContent));
const lastEvent = (bridge) => readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
const personLast = (bridge) => readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);

for (const device of ['desktop', 'tablet', 'phone']) {
    test(`tags: sorting off (the default) -- a conversation as a plain one: no row, no subject button, no label; a quiet way to turn it on (${device})`, { skip: SKIP }, async (t) => {
        /* A filter a device kept from the old days must not hide anything. */
        const { me, page } = await setup(t, { device, on: false, storage: { 'clavarium-topic': JSON.stringify({ clavarium: 'voyage' }), 'clavarium-tags-filter': JSON.stringify({ clavarium: ['voyage'] }) } });
        await me.until('all the messages', async () => (await page.locator('#simple-thread .parley-said').count()) >= 8);
        assert.equal(await page.locator('#topic-chips').isVisible(), false, 'no row');
        assert.equal(await page.locator('#topic-box').isVisible(), false, 'no sub-title');
        assert.equal(await page.locator('.topic-btn, .topic-add, .tag-marks, .tag-edit, .parley-topic-tag').count(), 0, 'no button, no mark, no label');
        assert.doesNotMatch(await page.evaluate(() => document.getElementById('room').innerText), /Sujet|Étiquette|Mission|Fermer|Rouvrir/);
        await shot(me, `et-${device}-desactive`);
        /* The quiet gesture: an item of the « ⋯ » menu, off. */
        await page.locator('#views-more').click();
        const item = page.locator('#tags-toggle');
        assert.equal(await item.isVisible(), true);
        assert.equal((await item.innerText()).trim(), 'Étiquettes');
        assert.equal(await item.getAttribute('aria-pressed'), 'false');
        assert.ok((await item.boundingBox()).height >= (device === 'phone' ? 40 : 30));
        await shot(me, `et-${device}-menu`, async () => { if (!(await item.isVisible().catch(() => false))) await page.locator('#views-more').click(); });
        assert.deepEqual(me.errors, []);
    });
}

for (const device of ['desktop', 'tablet', 'phone']) {
    full(`tags: sorting on, no filter -- the row, the pills on every message, nothing of subjects left (${device})`, { skip: SKIP }, async (t) => {
        const { me, page } = await setup(t, { device });
        const chips = page.locator('#topic-chips');
        await me.until('the row', async () => chips.isVisible().catch(() => false));
        assert.match(await page.locator('#topic-box').innerText(), /^Une seule conversation, qui continue$/);
        assert.match(await chips.innerText(), /^Étiquettes/);
        assert.deepEqual(await names(chips), ['Tout', ...ORDER, '+ Étiquette'], 'the tags the messages carry, the most recent first; old topics are tags too');
        assert.equal(await chips.locator('.topic-btn').first().getAttribute('aria-pressed'), 'true', 'Tout is the one chosen');
        /* No subject left: no mission, no closing. */
        assert.equal(await page.locator('#topic-mission, #topic-summary, .topic-act, .topic-closed-link').count() > 0 ? await page.locator('#topic-mission, #topic-summary, .topic-act, .topic-closed-link').evaluateAll((n) => n.filter((x) => x.offsetParent !== null).length) : 0, 0);
        assert.doesNotMatch(await page.evaluate(() => document.getElementById('room').innerText), /Sujet|Mission|Fermer|Rouvrir|Fermés/);
        /* Pills: each message its own, accents shown, the AI's filing of a message of the person included; free ones none. */
        const pills = (text) => page.locator('#simple-thread .parley-said', { hasText: text }).locator('.tag-marks .kit-chip').allInnerTexts();
        assert.deepEqual(await pills('boîtier répond'), ['boîtier', 'accueil']);
        assert.deepEqual(await pills('Lisbonne'), ['voyage']);
        assert.deepEqual(await pills('impôts'), ['impots'], 'an old line: its topic as one tag');
        assert.deepEqual(await pills('Et pour le boîtier'), ['boîtier'], 'filed by the AI');
        assert.deepEqual(await pills('Je pars en mai'), ['voyage'], 'written under a tag');
        assert.deepEqual(await pills('Un mot sans'), []);
        assert.deepEqual(await pills('Merci beaucoup'), []);
        assert.equal(await page.locator('.parley-topic-tag').count(), 0, 'only our pills');
        /* The line that repeats the open question says its words, never the pills of the card. */
        for (const x of await page.locator('.ask-line-text').allInnerTexts()) assert.equal(x.trim(), 'Quel jour pour le vélo ?');
        await shot(me, `et-${device}-active`);
        /* Screen: the row inside it, nothing sideways. */
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll of the page');
        const edge = await chips.boundingBox();
        assert.ok(edge.x >= 0 && edge.x + edge.width <= SCREENS[device].width + 1);
        if (device === 'phone') {
            for (const el of await chips.locator('.topic-row button').all()) {
                if (!(await el.isVisible())) continue;
                assert.ok((await el.boundingBox()).height >= 40, `a target under 40 px: ${(await el.innerText()).trim()}`);
            }
        }
        assert.deepEqual(me.errors, []);
    });
}

for (const device of ['desktop', 'tablet', 'phone']) {
    full(`tags: a tap keeps the messages with that tag, a second one adds (any of them), Tout clears, the choice stays after a reload (${device})`, { skip: SKIP }, async (t) => {
        const { b, me, page } = await setup(t, { device });
        const chips = page.locator('#topic-chips');
        await me.until('the row', async () => chips.isVisible().catch(() => false));
        const chip = (label) => chips.locator('.topic-btn', { hasText: new RegExp(`^${label}`) });
        await chip('boîtier').click();
        await me.until('two messages', async () => (await page.locator('#simple-thread .parley-said').count()) === 2);
        assert.match((await saidTexts(page)).join('|'), /boîtier répond[\s\S]*Et pour le boîtier/);
        assert.equal(await chip('boîtier').getAttribute('aria-pressed'), 'true');
        assert.equal(await chips.locator('.topic-btn').first().getAttribute('aria-pressed'), 'false');
        await shot(me, `et-${device}-filtre`);
        await chip('vélo').click();
        await me.until('three messages', async () => (await page.locator('#simple-thread .parley-said').count()) === 3);
        assert.match((await saidTexts(page)).join('|'), /Quel jour pour le vélo/);
        assert.doesNotMatch((await saidTexts(page)).join('|'), /Lisbonne|impôts|Merci/);
        await shot(me, `et-${device}-plusieurs`);
        /* Kept on this device: a reload comes back to it. */
        await page.reload();
        await me.until('still filtered', async () => (await page.locator('#simple-thread .parley-said').count()) === 3);
        assert.equal(await chip('vélo').getAttribute('aria-pressed'), 'true');
        /* Taking one off; then Tout. */
        await chip('vélo').click();
        await me.until('two again', async () => (await page.locator('#simple-thread .parley-said').count()) === 2);
        await chips.locator('.topic-btn').first().click();
        await me.until('everything', async () => (await page.locator('#simple-thread .parley-said').count()) >= 8);
        assert.equal(await chips.locator('.topic-btn').first().getAttribute('aria-pressed'), 'true');
        assert.deepEqual(me.errors, []);
    });
}

full('tags: news under a tag not looked at is a count on its chip and a point on the conversation in the list; looking at it clears them', { skip: SKIP }, async (t) => {
    const { me, page, bridge } = await setup(t, { device: 'desktop' });
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    await chips.locator('.topic-btn', { hasText: /^boîtier/ }).click();
    await me.until('filtered', async () => (await page.locator('#simple-thread .parley-said').count()) === 2);
    writeFileSync(join(bridge, 'from-agent.jsonl'), readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8') + row(31, 500, { kind: 'say', text: 'Le vélo est réparé.', topic: 'vélo', tags: ['vélo'] }));
    await me.until('the count on the chip', async () => /\b1\b/.test(await chips.locator('.topic-btn', { hasText: /^vélo/ }).innerText()), 40_000);
    await me.until('the point in the list', async () => (await page.locator('#list .item[data-name="clavarium"] .kit-chip[data-tone="count"]').count()) > 0, 40_000);
    await chips.locator('.topic-btn', { hasText: /^vélo/ }).click();
    await me.until('its message', async () => /vélo est réparé/.test((await saidTexts(page)).join('|')));
    await me.until('no count left', async () => !/\b\d\b/.test(await chips.locator('.topic-row').innerText()), 40_000);
    await me.until('no point left', async () => (await page.locator('#list .item[data-name="clavarium"] .kit-chip[data-tone="count"]').count()) === 0, 40_000);
    assert.deepEqual(me.errors, []);
});

full('tags: the owner turns the sorting on and off from the « ⋯ » menu; the AI turning it on is seen too', { skip: SKIP }, async (t) => {
    const { me, page, bridge } = await setup(t, { device: 'desktop', on: false });
    const chips = page.locator('#topic-chips');
    /* The keyboard reaches it too: Enter opens the menu, the arrows go down its lines (Terminal, Assets, Tags). */
    await page.locator('#views-more').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'tags-toggle', 'the arrows reach the item');
    await page.keyboard.press('Escape');
    await page.locator('#views-more').click();
    await page.locator('#tags-toggle').click();
    await me.until('the row', async () => chips.isVisible().catch(() => false), 20_000);
    assert.equal(JSON.parse(readFileSync(join(bridge, 'tags.json'), 'utf8')).on, true);
    assert.deepEqual(await names(chips), ['Tout', ...ORDER, '+ Étiquette']);
    assert.ok((await page.locator('.tag-marks .kit-chip').count()) >= 6);
    await page.locator('#views-more').click();
    assert.equal(await page.locator('#tags-toggle').getAttribute('aria-pressed'), 'true');
    await page.locator('#tags-toggle').click();
    await me.until('no row', async () => !(await chips.isVisible().catch(() => false)), 20_000);
    assert.equal(JSON.parse(readFileSync(join(bridge, 'tags.json'), 'utf8')).on, false);
    assert.equal(await page.locator('.tag-marks .kit-chip, .topic-btn').count(), 0);
    /* The AI says `parley tags on` (the file): the page, open, follows. */
    writeFileSync(join(bridge, 'tags.json'), JSON.stringify({ on: true, at: new Date().toISOString() }));
    writeFileSync(join(bridge, 'from-agent.jsonl'), readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8') + row(30, 20, { kind: 'say', text: 'Un nouveau mot.', tags: ['neuf'], topic: 'neuf' }));
    await me.until('the row, by itself', async () => chips.isVisible().catch(() => false), 40_000);
    assert.ok((await names(chips)).includes('neuf'));
    assert.deepEqual(me.errors, []);
});

for (const device of ['desktop', 'phone']) {
    full(`tags: the owner corrects the tags of a message of his -- take one off, add a known one, make a new one with an accent; the AI's messages and his own choices are left (${device})`, { skip: SKIP }, async (t) => {
        const { me, page, bridge, ids, sent } = await setup(t, { device });
        const mine = page.locator('#simple-thread .parley-said', { hasText: 'Et pour le boîtier' });
        await me.until('the message', async () => mine.isVisible().catch(() => false));
        /* Not on a message of the AI, not on one he wrote under a tag himself. */
        assert.equal(await page.locator('#simple-thread .parley-said', { hasText: 'boîtier répond' }).locator('.tag-edit').count(), 0);
        assert.equal(await page.locator('#simple-thread .parley-said', { hasText: 'Je pars en mai' }).locator('.tag-edit').count(), 0);
        /* The « + » of a message with no tag shows only when touched. */
        const free = page.locator('#simple-thread .parley-said', { hasText: 'Merci beaucoup' });
        assert.equal(await free.locator('.tag-edit').isVisible(), false, 'quiet until touched');
        await free.locator('p, .parley-text').first().click();
        await me.until('its plus', async () => free.locator('.tag-edit').isVisible().catch(() => false));
        assert.ok((await free.locator('.tag-edit').boundingBox()).height >= (device === 'phone' ? 40 : 24));
        /* Take one off. */
        await mine.locator('.tag-edit').click();
        const editor = mine.locator('.tag-editor');
        await me.until('the editor', async () => editor.isVisible().catch(() => false));
        await shot(me, `et-${device}-corriger`, async () => { if (!(await editor.isVisible().catch(() => false))) await mine.locator('.tag-edit').click(); });
        if (device === 'phone') for (const el of await editor.locator('button:visible').all()) assert.ok((await el.boundingBox()).height >= 40, `a target under 40 px: ${(await el.innerText()).trim()}`);
        await editor.locator('.tag-x', { hasText: 'boîtier' }).click();
        await me.until('written', async () => { const e = lastEvent(bridge); return e.kind === 'retag' && e.by === 'person' && e.tags?.length === 0; });
        assert.equal(lastEvent(bridge).retag, ids['Et pour le boîtier ?']);
        await me.until('no tag left', async () => (await editor.locator('.tag-x').count()) === 0);
        /* Add a known one. */
        await editor.locator('.tag-more', { hasText: 'voyage' }).click();
        await me.until('written', async () => JSON.stringify(lastEvent(bridge).tags) === '["voyage"]');
        await me.until('its tag', async () => (await editor.locator('.tag-x').allInnerTexts()).map((x) => x.replace(/\s*✕\s*$/, '').trim()).join() === 'voyage');
        /* A new one, with an accent and spaces: its name is plain words joined by dashes, composed; shown without the dashes. */
        await editor.locator('.tag-new').click();
        await editor.locator('input').fill('Café du matin');
        await page.keyboard.press('Enter');
        await me.until('written', async () => JSON.stringify(lastEvent(bridge).tags) === JSON.stringify(['voyage', 'Café-du-matin'.normalize('NFC')]));
        await me.until('its tag', async () => (await editor.locator('.tag-x').allInnerTexts()).map((x) => x.replace(/\s*✕\s*$/, '').trim()).join() === 'voyage,Café du matin');
        await page.keyboard.press('Escape');
        await me.until('the editor closed', async () => !(await editor.isVisible().catch(() => false)));
        await me.until('the pills are back', async () => (await mine.locator('.tag-marks .kit-chip').allInnerTexts()).join() === 'voyage,Café du matin');
        assert.equal(await page.locator('#topic-chips').isVisible(), true, 'the conversation is still there');
        /* The row learns the new tag. */
        await me.until('the row learns it', async () => (await names(page.locator('#topic-chips'))).includes('Café du matin'), 30_000);
        assert.equal(readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8'), sent, 'his words are never touched');
        assert.deepEqual(me.errors, []);
    });
}

for (const device of ['desktop', 'phone']) {
    full(`tags: what is written under a filter carries its tag; with none chosen, none; a new tag from the row is chosen at once (${device})`, { skip: SKIP }, async (t) => {
        const { me, page, bridge } = await setup(t, { device });
        const chips = page.locator('#topic-chips');
        await me.until('the row', async () => chips.isVisible().catch(() => false));
        const send = async (text) => { await page.locator('#simple-thread .parley-box').fill(text); await page.locator('#simple-thread .parley-form').evaluate((f) => f.requestSubmit()); };
        /* The first thing written answers the open question (the vélo card): it keeps the card's tag. */
        await send('Lundi');
        await me.until('written', async () => personLast(bridge).text === 'Lundi');
        assert.equal(personLast(bridge).topic, 'vélo', 'an answer to a tagged card keeps its tag');
        await send('Sans filtre');
        await me.until('written', async () => personLast(bridge).text === 'Sans filtre');
        assert.equal('topic' in personLast(bridge), false, 'no filter, no tag');
        await chips.locator('.topic-btn', { hasText: /^boîtier/ }).click();
        await me.until('filtered', async () => (await page.locator('#simple-thread .parley-said').count()) === 2);
        await send('Dans le boîtier');
        await me.until('written', async () => personLast(bridge).text === 'Dans le boîtier');
        assert.equal(personLast(bridge).topic, 'boîtier');
        await me.until('shown with its pill', async () => (await page.locator('#simple-thread .parley-said', { hasText: 'Dans le boîtier' }).locator('.tag-marks .kit-chip').allInnerTexts()).join() === 'boîtier');
        /* A new tag from the row, accents and spaces: chosen, empty, what is written there is in it. */
        await chips.locator('.topic-add').click();
        await chips.locator('.topic-new input[type=text]').fill('Idées de Noël');
        await shot(me, `et-${device}-nouvelle`);
        assert.equal((await chips.locator('.topic-help').innerText()).trim(), 'Une étiquette sert à retrouver.');
        await chips.locator('.topic-new input[type=text]').fill('Idées de Noël');
        await chips.locator('.topic-new button[type=submit]').click();
        await me.until('chosen', async () => (await chips.locator('.topic-btn[aria-pressed=true]').allInnerTexts()).map((x) => x.trim()).join() === 'boîtier,Idées de Noël');
        await send('Un cadeau');
        await me.until('written', async () => personLast(bridge).text === 'Un cadeau');
        assert.equal(personLast(bridge).topic, 'boîtier', 'the first of the tags chosen');
        assert.deepEqual(me.errors, []);
    });
}

test('tags: the sorting off writes no tag, whatever filter a device kept', { skip: SKIP }, async (t) => {
    const { me, page, bridge } = await setup(t, { device: 'desktop', on: false, storage: { 'clavarium-tags-filter': JSON.stringify({ clavarium: ['voyage'] }) } });
    await me.until('the thread', async () => (await page.locator('#simple-thread .parley-said').count()) >= 8);
    await page.locator('#simple-thread .parley-box').fill('Un mot');
    await page.locator('#simple-thread .parley-form').evaluate((f) => f.requestSubmit());
    await me.until('written', async () => personLast(bridge).text === 'Un mot');
    assert.equal('topic' in personLast(bridge), false);
    assert.deepEqual(me.errors, []);
});

test('tags: Escape closes the new-tag field only, not the conversation (desktop)', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop' });
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    await chips.locator('.topic-add').click();
    const field = chips.locator('.topic-new input[type=text]');
    assert.equal(await field.isVisible(), true);
    assert.equal(await field.getAttribute('placeholder'), 'Nom de l’étiquette');
    await page.keyboard.press('Escape');
    assert.equal(await field.isVisible().catch(() => false), false);
    await page.waitForTimeout(400);
    assert.equal(await chips.isVisible(), true);
    assert.deepEqual(me.errors, []);
});

full('tags: a very long name is cut inside its chip, the row stays tidy (phone)', { skip: SKIP }, async (t) => {
    const long = 'Préparation-voyage-famille-Lisbonne-2027';
    const { me, page } = await setup(t, { device: 'phone', agent: AGENT + row(6, 9, { kind: 'say', text: 'Un long nom.', topic: long, tags: [long] }) });
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    const one = chips.locator('.topic-btn', { hasText: 'Préparation voyage famille' });
    assert.ok((await one.boundingBox()).width <= 390 * 0.8, 'capped');
    assert.ok(await one.locator('.topic-btn-name').evaluate((n) => n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis'), 'cut with an ellipsis');
    await one.click();
    assert.ok((await page.locator('#room > header').boundingBox()).height < 90, 'the bar stays low');
    await shot(me, 'et-phone-nom-long');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(me.errors, []);
});

full('tags: the machine\'s own lines (Sent, Checking, Restarted...) are not tags and wear no pill (realistic thread)', { skip: SKIP }, async (t) => {
    const lines = ['Sent', 'Checking', 'Not sent', 'Restarted', 'Machine'].map((topic, i) => ({ id: `${String(40 + i).padStart(8, '0')}-0000-4000-8000-0000000000aa`, at: at(10 + i), from: 'system', kind: 'system', choices: [], event: 'sent', text: `${topic} line.`, level: 'news', topic }));
    const { me, page } = await setup(t, { device: 'phone' });
    await page.route('**/api/conversations/clavarium/talk*', async (route) => {
        const response = await route.fetch();
        let json; try { json = await response.json(); } catch { await route.fulfill({ response }); return; }
        if (Array.isArray(json?.messages) && !new URL(route.request().url()).searchParams.has('tag')) json.messages = [...json.messages, ...lines].sort((x, y) => String(x.at).localeCompare(String(y.at)));
        await route.fulfill({ response, json });
    });
    await page.reload();
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    assert.deepEqual(await names(chips), ['Tout', ...ORDER, '+ Étiquette'], 'the machine\'s groups are not tags');
    assert.equal(await page.locator('#simple-thread .parley-system .tag-marks, #simple-thread .parley-issue .tag-marks').count(), 0);
    assert.deepEqual(me.errors, []);
});

full('tags: English words', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop', locale: 'en-US' });
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    assert.match(await page.locator('#topic-box').innerText(), /^One conversation, that keeps going$/);
    assert.match(await chips.innerText(), /^Tags/);
    assert.deepEqual(await names(chips), ['All', ...ORDER, '+ Tag']);
    await chips.locator('.topic-add').click();
    assert.equal((await chips.locator('.topic-help').innerText()).trim(), 'A tag helps you find things.');
    await page.locator('#views-more').click();
    assert.equal((await page.locator('#tags-toggle').innerText()).trim(), 'Tags');
    assert.deepEqual(me.errors, []);
});

test('the « + » of the list says « Nouvel assistant »', { skip: SKIP }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop', on: false });
    assert.equal(await page.locator('#new').getAttribute('title'), 'Nouvel assistant');
    assert.equal(await page.locator('#new').getAttribute('aria-label'), 'Nouvel assistant');
    assert.deepEqual(me.errors, []);
});

test('tags with a Parley that does not hand tags over: turned on, the page keeps to the plain subjects and breaks nothing', { skip: SKIP || FULL }, async (t) => {
    const { me, page } = await setup(t, { device: 'desktop' });
    const chips = page.locator('#topic-chips');
    await me.until('the row', async () => chips.isVisible().catch(() => false));
    /* Only the names Parley still hands over (plain ASCII topics); the accented ones and the second tags are not there, and nothing is invented. */
    assert.deepEqual(await names(chips), ['Tout', 'voyage', 'impots', '+ Étiquette']);
    assert.ok((await page.locator('#simple-thread .parley-said').count()) >= 8, 'every message is still shown');
    await chips.locator('.topic-btn', { hasText: 'voyage' }).click();
    await me.until('the filter', async () => (await page.locator('#simple-thread .parley-said').count()) < 8);
    await chips.locator('.topic-btn').first().click();
    await me.until('all again', async () => (await page.locator('#simple-thread .parley-said').count()) >= 8);
    assert.equal(await page.locator('.parley-error, #error:not([hidden])').count(), 0, 'no error shown');
});
