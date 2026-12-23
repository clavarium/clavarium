/* THE « ADD A VOICE BOX » WIZARD, answering at once and in plain words (20-12): a click on Next or Back changes the
   screen before any answer of the server (the form and its step bar are drawn again, not the whole page); the
   step's title takes the focus; step 3 has ONE big button; its words are the everyday ones, in English and French.
   CLAVARIUM_SHOTS: a folder for the pictures (phone 390; light and dark; the tag in CLAVARIUM_SHOT_TAG). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SHOT_TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(SHOTS, `etape-${name}-${scheme === 'light' ? 'clair' : 'sombre'}${SHOT_TAG}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
};
const firmware = (page, present) => page.route('**/api/boxes/firmware-about', (r) => r.fulfill({ json: present ? { present: true, version: '0.1.54' } : { present: false } }));
const noCable = (page) => page.addInitScript(() => { try { delete Navigator.prototype.serial; delete Navigator.prototype.usb; } catch { /* */ } });
const system = (page) => page.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
async function openForm(me, { phone = false } = {}) {
    const page = me.page;
    await me.create('home');
    if (phone) { await page.locator('#back').tap(); await page.locator('#nav-assets').tap(); } else await page.locator('#nav-assets').click();
    await page.locator('#assets-new').click();
    await page.locator('.as-kinds button[data-kind="box"]').click();
    await page.locator('.bo-sheet [data-act="expert"]').click();
    await me.until('where', async () => page.locator('#box-conversation').isVisible());
}
const visibleSteps = (page) => page.evaluate(() => [...document.querySelectorAll('.box-step:not([hidden])')].map((s) => s.dataset.step));
const focusedTitle = (page) => page.evaluate(() => (document.activeElement?.classList.contains('box-title') ? document.activeElement.textContent.trim() : ''));
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const height = async (loc) => (await loc.boundingBox())?.height ?? 0;

test('a click on Next or Back changes the screen at once, the server slow, without reading it again; the title takes the focus', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const page = me.page;
    await firmware(page, true);
    await openForm(me);
    await page.waitForTimeout(400);
    /* Every answer of the server now takes a second and a half (a slow mobile network). */
    const late = [];
    await page.route('**/api/**', async (r) => { await new Promise((x) => setTimeout(x, 1500)); r.fallback(); });
    await page.locator('#box-conversation').selectOption('home');
    let counting = true;
    page.on('request', (r) => { if (counting && r.url().includes('/api/') && !/firmware-about|\/tether/.test(r.url())) late.push(r.url()); });
    assert.ok(await height(page.locator('#box-next')) >= 44, 'Next: a finger can hit it');
    await page.locator('#box-next').click();
    await page.locator('.box-step[data-step="plug"]').waitFor({ state: 'visible', timeout: 500 });
    assert.ok(await height(page.locator('#box-back')) >= 44, 'Back: a finger can hit it');
    assert.deepEqual(await visibleSteps(page), ['plug']);
    assert.equal(await focusedTitle(page), 'Plug the box into this device.');
    assert.equal(await page.locator('#box-next').isVisible(), false, 'no redundant Next here');
    await page.locator('#box-back').click();
    await page.locator('.box-step[data-step="where"]').waitFor({ state: 'visible', timeout: 500 });
    assert.equal(await focusedTitle(page), 'In which conversation will it talk?');
    assert.equal(await page.locator('#box-conversation').inputValue(), 'home', 'what was chosen is kept');
    counting = false;
    assert.deepEqual(late, [], 'no reading of the server on a click');
    assert.deepEqual(me.errors, []);
});

test('step 3: ONE big button; Already installed? as a small link; a finger-sized link; the step bar on one line without a count', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true });
    const page = me.page;
    await system(page);
    await firmware(page, true);
    await openForm(me, { phone: true });
    await shoot(page, '2-ou-vide');
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').tap();
    await page.locator('.box-step[data-step="plug"]').waitFor({ state: 'visible' });
    await me.until('the software is kept: its button', async () => page.locator('#box-program').isVisible());
    const plug = page.locator('.box-step[data-step="plug"]');
    assert.equal(await page.locator('.box-step[data-step="plug"] .box-title').innerText(), 'Plug the box into this device.');
    assert.equal(await plug.locator('.box-sub').innerText(), 'With a USB cable.');
    assert.equal(await page.locator('#box-program').innerText(), 'Install the box\'s software');
    assert.equal(await plug.locator('button.primary:visible').count(), 1, 'one big button');
    assert.equal(await page.locator('#box-next').isVisible(), false);
    assert.equal(await page.locator('#box-no-cable-go').isVisible(), false, 'a cable is possible here: no way around it on this step');
    assert.equal(squash(await page.locator('#box-installed').innerText()), 'Already installed? Go on');
    assert.ok(await height(page.locator('#box-to-wifi')) >= 44, 'a link a finger can hit');
    assert.match(await plug.locator('.box-once').innerText(), /Needed once\. It takes about a minute\./);
    const steps = await page.locator('.kit-steps-list > li').allInnerTexts();
    assert.deepEqual(steps.map((s) => s.replace(/^\S+\s+/, '').trim()), ['Kind', 'Where', 'Install', 'Wi-Fi', 'Name']);
    assert.equal(await page.locator('.kit-na-head .kit-steps-count').count(), 0, 'no « 3 / 5 » beside the bar');
    assert.ok(await height(page.locator('.kit-na-head .kit-steps-list')) < 40, 'the bar holds on one line');
    await shoot(page, '3-installer-avec-logiciel');
    assert.deepEqual(me.errors, []);
});

test('step 3, no software kept here: said in a line', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true });
    const page = me.page;
    await system(page);
    await firmware(page, false);
    await openForm(me, { phone: true });
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').tap();
    const plug = page.locator('.box-step[data-step="plug"]');
    await me.until('no software here: said', async () => page.locator('#box-program-none').isVisible());
    assert.equal(await page.locator('#box-program').isVisible(), false);
    assert.match(await page.locator('#box-program-none').innerText(), /This server does not have the box's software\.\s+Ask the person who runs Clavarium\./);
    assert.equal(await plug.locator('button.primary:visible').count(), 0);
    await shoot(page, '3-installer-sans-logiciel');
    assert.deepEqual(me.errors, []);
});

test('no cable on this device: its one big button is « Continue without a cable »; then two short screens, the key and the code folded', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true });
    const page = me.page;
    await system(page);
    await noCable(page);
    await page.reload();
    await firmware(page, true);
    await openForm(me, { phone: true });
    const plug = page.locator('.box-step[data-step="plug"]');
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').tap();
    await me.until('no cable: said', async () => page.locator('#box-no-cable').isVisible());
    assert.equal((await page.locator('#box-no-cable').innerText()).trim(), 'No cable from this device.');
    assert.equal(await plug.locator('button.primary:visible').count(), 1, 'one big button');
    assert.equal(await page.locator('#box-no-cable-go').innerText(), 'Continue without a cable');
    assert.equal(await page.locator('#box-program').isVisible(), false);
    await shoot(page, '3-installer-sans-cable-possible');
    /* Without a cable, in two short screens: the box's Wi-Fi first, then its page; the key and the code folded. */
    await page.locator('#box-no-cable-go').tap();
    const pair = page.locator('.box-step[data-step="pair"]');
    await pair.waitFor({ state: 'visible', timeout: 500 });
    assert.equal(await focusedTitle(page), 'Without a cable, it takes a bit longer.');
    assert.equal(await page.locator('#box-pair-a li').count(), 3);
    for (const id of ['#box-pair-done']) assert.ok(await height(page.locator(id)) >= 44, `${id} a finger can hit`);
    assert.equal(await page.locator('#box-pair-b').isVisible(), false);
    await shoot(page, '4-wifi-sans-cable-a');
    await page.locator('#box-pair-done').tap();
    await me.until('screen B: its page', async () => page.locator('#box-link').isVisible());
    assert.equal((await page.locator('#box-link').innerText()).trim(), 'Open the page');
    assert.equal(await focusedTitle(page), 'Open the box\'s page.');
    assert.equal(await page.locator('#box-other').evaluate((d) => d.open), false, 'key and code folded');
    assert.equal(await page.locator('#box-key').isVisible(), false);
    await me.until('a code', async () => (await page.locator('#box-code-shown').textContent()).length > 0);
    await shoot(page, '4-wifi-sans-cable-b');
    await page.locator('#box-other summary').tap();
    assert.equal(await page.locator('#box-key').isVisible(), true);
    await shoot(page, '4-wifi-sans-cable-b-autre');
    const made = await me.api('/c/api/box/pair', { code: await page.locator('#box-code-shown').textContent(), firmware: '0.1.54' });
    assert.equal(made.status, 200);
    const name = page.locator('.box-step[data-step="name"]');
    await name.waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(await name.locator('.box-title').innerText(), 'Which room is it in?');
    assert.equal(await page.locator('#box-save').innerText(), 'Finish');
    assert.ok(await height(page.locator('#box-save')) >= 44 && await height(page.locator('#box-rooms button').first()) >= 44, 'Finish and the rooms: a finger can hit them');
    await shoot(page, '5-nommer');
    await page.locator('#box-rooms button', { hasText: 'Kitchen' }).tap();
    await page.locator('#box-save').tap();
    await me.until('made', async () => (await page.locator('.kit-na-made').count()) === 1);
    await shoot(page, '6-fini');
    assert.deepEqual(me.errors, []);
});

test('by the cable: its Wi-Fi step has its own title, a way to go on without a cable, and the other steps say the same in French', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({ phone: true, locale: 'fr-FR' });
    const page = me.page;
    await system(page);
    await firmware(page, true);
    await openForm(me, { phone: true });
    assert.equal(await page.locator('.box-step[data-step="where"] .box-title').innerText(), 'Dans quelle conversation parlera-t-il ?');
    assert.equal(await page.locator('.box-step[data-step="where"] .box-help').innerText(), 'C\'est là qu\'il répond quand on lui parle.');
    await page.locator('#box-next').tap();
    assert.equal((await page.locator('#box-error').innerText()).trim(), 'Choisissez une conversation pour continuer.');
    await page.locator('#box-conversation').selectOption('home');
    assert.equal(await page.locator('#box-error').isVisible(), false, 'a conversation chosen: the reminder goes');
    await page.locator('#box-next').tap();
    await me.until('its button', async () => page.locator('#box-program').isVisible());
    assert.equal(await page.locator('.box-step[data-step="plug"] .box-title').innerText(), 'Branchez le boîtier à cet appareil.');
    assert.equal(await page.locator('#box-program').innerText(), 'Installer le logiciel du boîtier');
    assert.equal(squash(await page.locator('#box-installed').innerText()), 'Déjà installé ? Passer à la suite');
    assert.deepEqual((await page.locator('.kit-steps-list > li').allInnerTexts()).map((s) => s.replace(/^\S+\s+/, '').trim()), ['Type', 'Où', 'Installer', 'Wi-Fi', 'Nommer']);
    await shoot(page, '3-installer-fr');
    await page.locator('#box-to-wifi').tap();
    const wifi = page.locator('.box-step[data-step="wifi"]');
    await wifi.waitFor({ state: 'visible', timeout: 500 });
    assert.equal(await focusedTitle(page), 'Choisissez le Wi-Fi de la maison.');
    assert.equal(await page.locator('#box-cable-go').innerText(), 'Chercher les Wi-Fi autour du boîtier');
    assert.ok(await height(page.locator('#box-cable-none')) >= 44);
    assert.equal(squash(await page.locator('#box-cable-none').innerText()), 'Pas de câble ? Continuer sans câble');
    await shoot(page, '4-wifi-cable');
    await page.locator('#box-cable-none').tap();
    await page.locator('#box-pair-a').waitFor({ state: 'visible', timeout: 500 });
    assert.equal(await focusedTitle(page), 'Sans câble, c\'est un peu plus long.');
    assert.equal(await page.locator('#box-pair-done').innerText(), 'C\'est fait');
    await shoot(page, '4-wifi-sans-cable-a-fr');
    assert.deepEqual(me.errors, []);
});
