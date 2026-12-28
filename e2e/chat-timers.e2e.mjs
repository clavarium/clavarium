/* THE TIMERS IN THE CHAT (#720, mockup C): a pill in the conversation's bar while something runs (the soonest one, its time
   going down), a drawer above the box on a phone and a panel on the right on a tablet or a desktop (the same tiles as the
   Assets page), a one-line alert above the box only while one rings (Stop; « Stop all » from two), the box never covered,
   the focus never taken. Phone, tablet and desktop; English and French; light and dark.
   CLAVARIUM_SHOTS: its pictures (names ending with CLAVARIUM_SHOT_TAG). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
/* tablette: upright, its list of conversations open (the room is 560 px: the drawer); paysage: on its side (the panel) */
const SIZES = { tel: { width: 390, height: 780 }, tablette: { width: 820, height: 1180 }, paysage: { width: 1180, height: 820 }, ordi: { width: 1280, height: 860 } };
const DRAWER = new Set(['tel', 'tablette']);
const at = (s) => new Date(Date.now() - 120_000 + s * 1000).toISOString();
const line = (n, s, rest) => `${JSON.stringify({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, at: at(s), ...rest })}\n`;
const DINNER = [{ name: 'Prepare', seconds: 600 }, { name: 'Sauce', seconds: 1200 }, { name: 'Pasta', seconds: 720 }];

async function scene(t, { screen, locale }) {
    const phone = DRAWER.has(screen);
    const touch = screen === 'tel';
    const clock = { offset: 0 };
    const b = await bench(t, { timersNow: () => Date.now() + clock.offset, timersEveryMs: 150, timersPollMs: 500, ringGraceMs: 250 });
    const me = await b.person({ phone: touch, ...(locale ? { locale } : {}) });
    const { page } = me;
    await page.setViewportSize(SIZES[screen]);
    await me.create('cuisine');
    assert.equal((await me.api('/api/conversations/cuisine/talk', { on: true })).status, 200);
    let rows = '';
    for (let i = 0; i < 14; i++) rows += line(10 + i, i, { kind: 'say', text: `Note ${i}: nothing else is waiting, the sauce is on the stove and the pasta water is ready. `.repeat(2) });
    writeFileSync(join(b.dir, 'data', 'work', 'cuisine', '.parley', 'from-agent.jsonl'), rows);
    await page.goto(`${b.origin}/?c=cuisine`);
    const box = page.locator('#simple-thread textarea.parley-box');
    await me.until('the chat is there', async () => (await box.isVisible().catch(() => false)) && (await page.locator('#simple-thread .parley-said').count()) >= 10);
    const book = b.server.timers;
    const state = async () => (await me.api('/api/conversations/cuisine/timers')).body;
    const advance = (seconds) => { clock.offset += seconds * 1000; };
    const pill = page.locator('#timer-pill');
    const sheet = page.locator('#timers-sheet');
    const alert = page.locator('#timers-alert');
    const shown = async (loc) => loc.isVisible().catch(() => false);
    const last = () => page.locator('#simple-thread .parley-said').last();
    /* a thing is on screen: inside the window and not under the box */
    const geo = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
    const shoot = async (name) => {
        if (!SHOTS) return;
        mkdirSync(SHOTS, { recursive: true });
        for (const [scheme, word] of [['light', 'clair'], ['dark', 'sombre']]) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
            await page.waitForTimeout(300);
            await page.screenshot({ path: join(SHOTS, `chat-${name}-${screen}-${word}${TAG}.png`) });
        }
    };
    return { b, me, page, clock, box, book, state, advance, pill, sheet, alert, shown, last, geo, shoot, phone, screen };
}

for (const screen of ['tel', 'tablette', 'paysage', 'ordi']) {
    test(`timers in the chat: pill, ${DRAWER.has(screen) ? 'drawer' : 'panel'}, alert, Stop all, the box kept (${screen})`, { skip: SKIP }, async (t) => {
        const s = await scene(t, { screen });
        const { me, page, box, book, state, advance, pill, sheet, alert, shown, last, geo, shoot, phone } = s;  // phone: the drawer layout

        /* nothing runs: no pill, no panel, no alert */
        assert.equal(await shown(pill), false, 'no pill without a timer');
        assert.equal(await shown(sheet), false);
        assert.equal(await shown(alert), false);
        assert.equal(await alert.count() === 0 || (await alert.getAttribute('role')) === 'alert', true);
        await shoot('vide');

        /* one timer: the pill says its time, named with its state */
        book.start('cuisine', { name: 'Sauce', seconds: 200 });
        await me.until('the pill', async () => shown(pill));
        assert.match(await pill.innerText(), /^\s*3 min/, 'minutes, whole, above two minutes');
        assert.match(await pill.getAttribute('aria-label'), /^Timers, 1 running, next in 3 min/);
        assert.equal(await pill.evaluate((n) => n.tagName), 'BUTTON', 'a button: keyboard');
        const pg = await geo(pill);
        assert.ok(pg.height >= 44, `pill ${pg.height}px high`);
        if (screen === 'tel') assert.ok((await geo(page.locator('#name'))).width >= 64, `the conversation's name keeps room beside the pill (${(await geo(page.locator('#name'))).width}px)`);
        assert.equal(await shown(alert), false, 'a running timer is not an alert');
        advance(90);
        await me.until('under two minutes: seconds', async () => /^\s*\d:\d\d/.test(await pill.innerText()), 5000);
        assert.match(await pill.getAttribute('aria-label'), /next in 1 min \d+|next in \d+ s/);
        await shoot('pastille');
        if (phone) assert.equal(await shown(sheet), false, 'a phone: the drawer waits for a tap');

        /* open: a drawer above the box (phone), a panel on the right already open (tablet, desktop) */
        if (phone) {
            await pill.click();
        } else {
            assert.equal(await shown(sheet), true, 'open from the start when something runs');
            assert.equal(await pill.getAttribute('aria-expanded'), 'true');
        }
        await me.until('the sheet', async () => shown(sheet));
        const sg = await geo(sheet);
        const bg = await geo(box);
        const view = page.viewportSize();
        if (phone) {
            assert.ok(sg.bottom <= bg.top + 1, `above the box (${sg.bottom} <= ${bg.top})`);
            assert.ok(sg.height <= view.height * 0.5, `capped: ${sg.height} of ${view.height}`);
        } else {
            assert.ok(sg.left >= (await geo(last())).right - 1 || sg.left > view.width / 2, 'on the right of the thread');
            assert.ok(sg.height > 200, 'a column');
        }
        assert.ok(bg.top >= 0 && bg.bottom <= view.height && (await shown(box)), 'the box is in sight');
        await box.fill('still typing');
        assert.equal(await box.inputValue(), 'still typing', 'and usable');
        if (phone) await me.until('typing closes the drawer', async () => !(await shown(sheet)), 3000);
        else assert.equal(await shown(sheet), true, 'a panel stays');
        await box.fill('');
        if (phone) { await pill.click(); await me.until('open again', async () => shown(sheet)); }

        /* the same tiles as the Assets page: big targets */
        const tile = sheet.locator('.tm-tile').first();
        assert.equal(await tile.locator('.tm-name').innerText(), 'Sauce');
        for (const sel of ['.tm-more', '.tm-stop']) {
            const g = await geo(tile.locator(sel));
            assert.ok(g.width >= 76 && g.height >= 48, `${sel}: ${g.width}x${g.height}`);
        }
        assert.ok((await geo(tile)).height >= 56, 'a row of 56 px at least');
        await shoot('ouvert');

        /* the planning above the timers; its step in the pill */
        for (const x of (await state()).timers) await me.api(`/api/conversations/cuisine/timers/${x.id}/stop`, {});
        book.start('cuisine', { name: 'Tea', seconds: 3000 });
        await me.until('Tea alone', async () => (await sheet.locator('.tm-tile .tm-name').allInnerTexts()).join() === 'Tea');
        book.planner.start('cuisine', { name: 'Dinner', minutesFromNow: 40, steps: DINNER });
        await me.until('the planning in the sheet', async () => (await sheet.locator('.pl').count()) === 1 && (await sheet.locator('.pl').isVisible()));
        assert.match(await sheet.locator('.pl-title').innerText(), /Dinner/);
        assert.ok((await geo(sheet.locator('.pl'))).top < (await geo(sheet.locator('.tm-tile').first())).top, 'the planning first');
        await shoot('planning');
        assert.equal((await me.api('/api/conversations/cuisine/plan/delay', { seconds: 300 })).status, 200);
        await me.until('the planning is late: its accent', async () => (await sheet.locator('.pl.pl-late').count()) === 1);
        assert.ok(await sheet.locator('.pl-shift:visible').count() > 0, 'by how much');
        await shoot('planning-retard');
        advance(30 * 60);
        await me.until('a step runs: its name in the pill', async () => /^(Pasta|Sauce|Prepare) \d+:\d\d$/.test((await pill.innerText()).trim()), 8000);
        await shoot('planning-en-cours');
        await me.api('/api/conversations/cuisine/plan/cancel', {});
        await me.until('the planning gone', async () => (await sheet.locator('.pl:visible').count()) === 0);

        /* it rings: a one-line alert above the box, Stop; the pill turns to a bell; the drawer does not open by itself; the focus stays in the box */
        if (phone) { await pill.click(); await me.until('closed', async () => !(await shown(sheet))); }
        for (const x of (await state()).timers) await me.api(`/api/conversations/cuisine/timers/${x.id}/stop`, {});
        await me.until('quiet again', async () => !(await shown(pill)));
        book.start('cuisine', { name: 'Sauce', seconds: 60 });
        await me.until('the pill', async () => shown(pill));
        await box.click();
        await page.evaluate(() => { document.querySelector('#simple-thread textarea.parley-box').scrollIntoView(); });
        const before = await geo(last());
        advance(61);
        await me.until('it rings: the alert', async () => shown(alert), 8000);
        assert.equal(await alert.getAttribute('role'), 'alert');
        assert.match(await alert.innerText(), /Sauce/);
        assert.equal(await alert.locator('button').count(), 1);
        assert.equal(await alert.locator('button').innerText(), 'Stop');
        const ag = await geo(alert);
        const bx = await geo(box);
        assert.ok(ag.bottom <= bx.top + 1, 'above the box, never over it');
        assert.ok(ag.height <= 80, `one line (${ag.height})`);
        if (screen === 'tel') assert.ok(ag.width >= view.width - 40, 'full width on a phone'); else assert.ok(ag.width <= 500 && ag.width >= 300, `narrow and centred on a wide screen (${ag.width})`);
        if (!phone) assert.ok(Math.abs((ag.left + ag.right) / 2 - (bx.left + bx.right) / 2) < 40, 'centred above the box');
        assert.ok((await geo(alert.locator('button'))).height >= 44);
        assert.equal(await pill.getAttribute('data-ringing'), 'true');
        assert.match(await pill.getAttribute('aria-label'), /ring/i, 'the state is said, not only coloured');
        assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('parley-box')), true, 'the ring does not take the focus');
        if (phone) assert.equal(await shown(sheet), false, 'the drawer never opens by itself');
        /* the thread shrinks from the top: the last message is still in sight */
        const after = await geo(last());
        assert.ok(after.bottom <= ag.top + 1 && after.bottom > 0, `the last message stays visible (${after.bottom} <= ${ag.top})`);
        assert.ok(before.bottom > 0);
        await shoot('sonne');
        await alert.locator('button').click();
        await me.until('Stop silences it', async () => !(await shown(alert)) && (await state()).timers.length === 0, 8000);
        assert.equal(await shown(pill), false, 'nothing left: nothing shown');

        /* two ring: « Stop all », one button; three: a count */
        await box.click();
        book.start('cuisine', { name: 'Sauce', seconds: 30 });
        book.start('cuisine', { name: 'Pasta', seconds: 31 });
        await me.until('two on the page', async () => /2 running/.test((await pill.getAttribute('aria-label').catch(() => '')) ?? ''));
        advance(40);
        await me.until('two ring', async () => shown(alert), 8000);
        await me.until('both names', async () => /Sauce · Pasta/.test(await alert.innerText()));
        assert.equal(await alert.locator('button').count(), 1);
        assert.equal(await alert.locator('button').innerText(), 'Stop all');
        assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('parley-box')), true, 'still in the box');
        await shoot('sonne-deux');
        book.start('cuisine', { name: 'Rice', seconds: 1 });
        advance(3);
        await me.until('three: a count', async () => /3 timers/.test(await alert.innerText()), 8000);
        assert.equal(await alert.locator('button').innerText(), 'Stop all');
        await shoot('sonne-trois');
        await alert.locator('button').click();
        await me.until('all silenced at once', async () => !(await shown(alert)) && (await state()).timers.length === 0, 8000);

        /* six at once, in a short list that scrolls */
        for (const [i, n] of ['Sauce', 'Pasta', 'Oven', 'Soup', 'Tea', 'Rice'].entries()) book.start('cuisine', { name: n, seconds: 300 + i * 200 });
        await me.until('six', async () => /6 running/.test((await pill.getAttribute('aria-label').catch(() => '')) ?? ''));
        if (phone) await pill.click();
        await me.until('the sheet', async () => shown(sheet));
        assert.equal(await sheet.locator('.tm-tile').count(), 6);
        await shoot('six');
        const cap = await geo(sheet);
        assert.ok(cap.height <= view.height * (phone ? 0.5 : 1), 'capped');
        /* Esc closes the drawer; a click on the pill the panel, remembered */
        await pill.focus();
        await page.keyboard.press('Escape');
        await me.until('closed', async () => !(await shown(sheet)), 3000);
        assert.equal(await pill.getAttribute('aria-expanded'), 'false');
        if (!phone) {
            await page.reload();
            await me.until('the pill again', async () => shown(pill));
            assert.equal(await shown(sheet), false, 'the last choice is remembered');
            await pill.click();
            await me.until('open', async () => shown(sheet));
            await page.reload();
            await me.until('the pill again', async () => shown(pill));
            await me.until('and open, as chosen', async () => shown(sheet));
        }
        assert.deepEqual(me.errors, []);
    });
}

test('timers in the chat: a phone with its keyboard open: the drawer is capped, the box in sight, typing closes it', { skip: SKIP }, async (t) => {
    const s = await scene(t, { screen: 'tel' });
    const { me, page, box, book, pill, sheet, shown, geo, shoot } = s;
    for (const [i, n] of ['Sauce', 'Pasta', 'Oven', 'Soup', 'Tea', 'Rice'].entries()) book.start('cuisine', { name: n, seconds: 300 + i * 200 });
    await me.until('the pill', async () => shown(pill));
    await pill.click();
    await me.until('the drawer', async () => shown(sheet));
    await page.setViewportSize({ width: 390, height: 440 });
    await page.waitForTimeout(400);
    const g = await geo(sheet);
    const bg = await geo(box);
    assert.ok(g.height <= 440 * 0.5, `capped at half the window (${g.height})`);
    assert.ok(bg.top >= 0 && bg.bottom <= 440 && g.bottom <= bg.top + 1, 'the box in sight, under the drawer');
    assert.equal(await sheet.locator('.tm-sheet-body').evaluate((n) => n.scrollHeight > n.clientHeight), true, 'the list scrolls inside');
    await shoot('clavier');
    await page.keyboard.press('Tab');
    await box.click();
    await page.keyboard.type('a');
    await me.until('typing closes it', async () => !(await shown(sheet)), 3000);
    assert.equal(await shown(box), true);
});

test('timers in the chat: a French page says it in French (pill, alert, Stop all)', { skip: SKIP }, async (t) => {
    const s = await scene(t, { screen: 'ordi', locale: 'fr-FR' });
    const { me, book, advance, pill, alert, shown, shoot } = s;
    book.start('cuisine', { name: 'Sauce', seconds: 30 });
    await me.until('the pill', async () => shown(pill));
    assert.match(await pill.getAttribute('aria-label'), /^Minuteurs, 1 en cours, le plus proche dans/);
    advance(31);
    await me.until('rings', async () => shown(alert), 8000);
    assert.equal(await alert.locator('button').innerText(), 'Stop');
    book.start('cuisine', { name: 'Pâtes', seconds: 1 });
    advance(3);
    await me.until('two', async () => (await alert.locator('button').innerText()) === 'Tout arrêter', 8000);
    assert.match(await pill.getAttribute('aria-label'), /sonne/);
    await shoot('fr');
});
