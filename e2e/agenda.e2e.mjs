import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';
import { todayIn, addDays } from '../server/agenda.mjs';

/* A CALENDAR'S AGENDA (16-11): Settings > Assets, a calendar opened: under who has it, its week -- days, times,
   titles, places, « now » on today; an event opened says its place, link and organiser; next week, Today. On a
   phone too, nothing wider than the screen. The calendar is a connector of this test (Tether's own is proved in
   Tether): it answers calendar.list with events as data. example.com only. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const CAL = { id: 'work-calendar', title: 'Agenda — someone@example.com (Microsoft)', kind: 'calendar', connector: 'calendar', config: { provider: 'microsoft', user: 'someone@example.com' } };

test('a calendar asset shows its agenda: its week, an event opened, next week and back; on a phone too', { skip: SKIP }, async (t) => {
    const today = todayIn();
    const reads = [];
    const connector = { run: async (verb, target, a, ctx) => {
        if (verb !== 'calendar.list') throw new Error(`${verb} is not done here`);
        reads.push({ verb, from: a.from, by: ctx.person?.id });
        /* A calendar takes a moment to answer: the page shows it is reading (17-11). */
        await new Promise((ok) => setTimeout(ok, 1500));
        const at = (n, hm) => `${addDays(today, n)}T${hm}`;
        return { text: 'listed', size: 6, events: [
            { id: 'e1', title: 'Early call', start: at(0, '00:05'), end: at(0, '00:35'), location: 'Room 2', show: 'busy' },
            { id: 'e2', title: 'Team review', start: at(0, '23:30'), end: at(0, '23:55'), organizer: 'lead@example.com', online: 'https://meet.example.com/abc', attendees: 5, show: 'tentative', notes: 'Ordre du jour <img src=x onerror="window.pwned=1"> <script>window.pwned=2</script>\nRejoindre : https://teams.example.com/l/meetup-join/abc' },
            { id: 'e4', title: 'Annulé: Grooming', start: at(0, '09:00'), end: at(0, '10:00'), location: 'Teams', show: 'free', cancelled: true },
            { id: 'e3', title: 'Conference', start: addDays(today, 2), end: addDays(today, 4), allDay: true },
        ] };
    } };
    const b = await bench(t, { tetherTargets: [CAL], tetherConnectors: { calendar: connector } });
    const me = await b.person();
    const page = me.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${b.origin}/`);
    await page.locator('#nav-assets').click();
    await me.until('the Assets place', async () => page.locator('#assets').isVisible());
    await page.locator('#assets-rows .as-row[data-asset="connexion:work-calendar"]').click();
    const agenda = page.locator('#assets-detail .as-agenda');
    await me.until('reading, seen', async () => (await agenda.locator('.as-reading[role="status"] .as-spin').count()) === 1 && (await agenda.locator('.as-reading .as-skel').count()) === 4);
    assert.match(await agenda.locator('.as-reading').innerText(), /Reading/);
    await shot(page, 'desktop-agenda-reading');
    await me.until('its week', async () => (await agenda.locator('.ag-event').count()) === 5, 20_000);
    assert.equal(await agenda.locator('.as-reading').count(), 0, 'the reading sign gone');
    assert.equal(await agenda.locator('.ag-day[data-today] .ag-now').count(), 1, 'now, once, on today');
    assert.deepEqual(await agenda.locator('.ag-day[data-today] .ag-title').allInnerTexts(), ['Early call', 'Annulé: Grooming', 'Team review']);
    /* A cancelled meeting stays shown, struck out, and said in words (17-11). */
    const gone = agenda.locator('.ag-event[data-cancelled]');
    assert.equal(await gone.count(), 1);
    assert.match(await gone.locator('.ag-title').evaluate((n) => getComputedStyle(n).textDecorationLine), /line-through/);
    assert.match(await gone.locator('.ag-cancelled').innerText(), /cancelled/i);
    assert.equal(await agenda.locator('.ag-day').count(), 3, 'today, and the two days of the conference');
    assert.equal(reads.filter((r) => r.verb === 'calendar.list').length, 1, 'one read');
    assert.match(String(reads[0].by), /^person:/, 'a person\'s own read, never an agent\'s');
    /* An event opened: its facts. */
    await agenda.locator('.ag-event', { hasText: 'Team review' }).locator('summary').click();
    const facts = agenda.locator('.ag-event[open] .ag-facts');
    assert.match(await facts.innerText(), /lead@example\.com/);
    assert.equal(await facts.locator('a').first().getAttribute('href'), 'https://meet.example.com/abc');
    /* Its invitation's text: shown as text, nothing in it runs; its web address alone is a link. */
    const notes = facts.locator('.ag-notes');
    assert.match(await notes.innerText(), /<img src=x onerror=/);
    assert.equal(await notes.locator('img, script').count(), 0);
    assert.equal(await page.evaluate(() => window.pwned ?? null), null);
    assert.equal(await notes.locator('a').getAttribute('href'), 'https://teams.example.com/l/meetup-join/abc');
    await shot(page, 'desktop-agenda');
    /* Painted again (Tether's count moved with the read): no second read. */
    await page.waitForTimeout(3000);
    assert.equal(reads.length, 1, 'kept, not read again by a paint');
    assert.equal(await agenda.locator('.ag-event[open]').count(), 1, 'the event stays open');
    /* Next week: read from 7 days on; Today: back. */
    await page.locator('#assets-detail .ag-bar button').nth(2).click();
    /* Read again over what is shown: busy, its bar moving on top, the old week dimmed. */
    await me.until('busy over the old week', async () => (await agenda.getAttribute('aria-busy')) === 'true');
    assert.notEqual(await agenda.evaluate((n) => getComputedStyle(n, '::before').content), 'none', 'the bar on top');
    await me.until('next week read', async () => reads.length === 2);
    await me.until('no today there', async () => (await agenda.locator('.ag-day[data-today]').count()) === 0);
    await page.locator('#assets-detail .ag-bar button').nth(1).click();
    await me.until('this week again', async () => (await agenda.locator('.ag-day[data-today]').count()) === 1);
    /* A date to go to (08-12): the week line is a button; its calendar's day chosen, that week is read */
    assert.match(await agenda.locator('.ag-range-go').innerText(), /📅/);
    assert.equal(await agenda.locator('.ag-range-go').getAttribute('type'), 'button');
    const before = reads.length;
    await agenda.locator('.ag-date').evaluate((d) => { d.value = '2031-03-10'; d.dispatchEvent(new Event('change', { bubbles: true })); });
    await me.until('that week read and shown', async () => reads.length > before && /Mar 10/.test(await agenda.locator('.ag-range').innerText()));
    await page.locator('#assets-detail .ag-bar button').nth(1).click();
    await me.until('this week again, by Today', async () => (await agenda.locator('.ag-day[data-today]').count()) === 1);

    /* A phone, light: the same, nothing wider than the screen. */
    await page.evaluate(() => localStorage.setItem('clavarium-theme', 'light'));
    await page.setViewportSize({ width: 375, height: 760 });
    await page.reload();
    await me.until('the Assets place', async () => page.locator('#assets').isVisible());
    const row = page.locator('#assets-rows .as-row[data-asset="connexion:work-calendar"]');
    if (await row.isVisible()) await row.click();
    await me.until('its week on a phone', async () => (await page.locator('#assets-detail .as-agenda .ag-event').count()) === 5, 20_000);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
    await shot(page, 'phone-agenda-light');
});

/* WHICH CALENDAR (29-11): the account's calendars in a menu (its own, one shared with it); one chosen is read; one
   that cannot be read says so ONCE -- never read again and again by each paint (the page froze, 29-11). */
test('a calendar asset with several calendars: chosen in a menu; one that fails is said once, never read in a loop', { skip: SKIP }, async (t) => {
    const today = todayIn();
    const reads = [];
    const connector = { run: async (verb, target, a) => {
        reads.push({ verb, calendar: a.calendar ?? '' });
        if (verb === 'calendar.calendars') return { text: 'listed', size: 6, data: { calendars: [{ id: 'me@example.com', name: 'Me', main: true }, { id: 'flat@example.org', name: 'Flat', owner: 'dad@example.com' }, { id: 'broken@example.org', name: 'Broken' }] } };
        if (a.calendar === 'broken@example.org') throw new Error('the calendar could not be read (403)');
        const title = a.calendar ? 'Painting works' : 'My meeting';
        return { text: 'listed', size: 6, events: [{ id: 'x', title, start: `${today}T10:00`, end: `${today}T11:00` }] };
    } };
    const b = await bench(t, { tetherTargets: [CAL], tetherConnectors: { calendar: connector } });
    const me = await b.person();
    const page = me.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${b.origin}/`);
    await page.locator('#nav-assets').click();
    await me.until('the Assets place', async () => page.locator('#assets').isVisible());
    await page.locator('#assets-rows .as-row[data-asset="connexion:work-calendar"]').click();
    const agenda = page.locator('#assets-detail .as-agenda');
    const pick = page.locator('#assets-detail .ag-cal');
    await me.until('its own calendar', async () => (await agenda.locator('.ag-title').allInnerTexts()).includes('My meeting'), 20_000);
    await me.until('the menu', async () => pick.isVisible());
    assert.equal(await pick.locator('option').count(), 3);
    await pick.selectOption('flat@example.org');
    await me.until('the shared one', async () => (await agenda.locator('.ag-title').allInnerTexts()).includes('Painting works'), 20_000);
    await pick.selectOption('broken@example.org');
    await me.until('its failure said', async () => (await agenda.locator('.error').count()) === 1, 20_000);
    const before = reads.filter((r) => r.calendar === 'broken@example.org').length;
    await page.waitForTimeout(4000);
    assert.equal(reads.filter((r) => r.calendar === 'broken@example.org').length, before, 'not read again by the paints');
    assert.ok(before <= 2, `read ${before} times`);
    assert.equal(reads.filter((r) => r.verb === 'calendar.calendars').length, 1, 'the calendars listed once');
    assert.ok(await pick.isVisible(), 'the menu stays, to choose another one');
    await pick.selectOption('');
    await me.until('back to its own', async () => (await agenda.locator('.ag-title').allInnerTexts()).includes('My meeting'), 20_000);
});

/* THE MENU OF THE CALENDARS NEVER WIDENS THE PANEL (01-12, a tablet held upright: long addresses pushed the page aside). */
test('a calendar with long names: nothing wider than its panel, on a tablet and a phone; its own address is not repeated', { skip: SKIP }, async (t) => {
    const me0 = 'someone.with-a-rather-long-name@a-long-domain.example.com';
    const connector = { run: async (verb) => (verb === 'calendar.calendars'
        ? { text: 'x', size: 1, data: { calendars: [{ id: 'm', name: 'Calendar', main: true, owner: me0 }, { id: 'h', name: 'Public holidays of somewhere', owner: me0 }, { id: 'o', name: 'Planning of the whole family and the house', owner: `other.${me0}` }] } }
        : { text: 'x', size: 1, events: [] }) };
    const b = await bench(t, { tetherTargets: [{ ...CAL, title: `Agenda — ${me0} (Microsoft)` }], tetherConnectors: { calendar: connector } });
    const me = await b.person(); const page = me.page;
    for (const [w, h] of [[1280, 800], [1056, 660], [660, 1056], [390, 844], [320, 700]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(`${b.origin}/?open=assets`);
        const row = page.locator('#assets-rows .as-row[data-asset="connexion:work-calendar"]');
        await me.until('its row', async () => (await row.count()) === 1, 20_000);
        if (await row.isVisible()) await row.click();
        const pick = page.locator('#assets-detail .ag-cal');
        await me.until(`the menu ${w}`, async () => pick.isVisible(), 20_000);
        await shot(page, `agenda-long-${w}`);
        const wide = await page.evaluate(() => { const out = []; for (let n = document.querySelector('#assets-detail .ag-bar'); n && n !== document.body; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 1) out.push(`${n.id || n.className} ${n.scrollWidth}>${n.clientWidth}`); return out; });
        assert.deepEqual(wide, [], `${w}: wider than its box`);
        /* ‹ Today › on one line, together (08-12) */
        const navBox = await page.locator('#assets-detail .ag-nav').boundingBox(); const btns = await page.locator('#assets-detail .ag-nav button').all();
        const ys = await Promise.all(btns.map(async (x) => Math.round((await x.boundingBox()).y)));
        assert.ok(ys.every((y) => Math.abs(y - ys[0]) <= 1) && navBox.height < 50, `‹ Today › on one line (${ys.join(',')})`);
        for (const x of await page.locator('#assets-detail .ag-bar > :not([hidden])').all()) { const r = await x.boundingBox(); assert.ok(r.x >= 0 && r.x + r.width <= w + 1, `${w}: all in sight`); }
        assert.deepEqual((await pick.locator('option').allInnerTexts()).map((x) => x.includes(me0)), [false, false, true], 'another\'s address only');
    }
});
