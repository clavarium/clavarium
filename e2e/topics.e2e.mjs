import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* SEVERAL SUBJECTS IN ONE CONVERSATION (#751): a picker under the conversation's name (« All », its open subjects, the
   closed ones apart, a new one), the thread filtered to the subject chosen, what is written there carrying its label,
   its mission in one line, and a point on the conversation in the list when another subject has news.
   CLAVARIUM_SHOTS=dir: each screen is also photographed, light and dark. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const SCREENS = { desktop: { width: 1280, height: 800 }, tablet: { width: 1056, height: 660 }, phone: { width: 390, height: 844 } };
const at = (s) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
const row = (n, s, rest) => `${JSON.stringify({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, at: at(s), ...rest })}\n`;
/* A theme changed repaints the page (a menu open is closed): `show` puts the screen as it must be seen, after each change. */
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

for (const device of ['desktop', 'tablet', 'phone']) {
    test(`subjects in one conversation: pick, write, new, close, reopen, news in the list (${device})`, { skip: SKIP }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone: device === 'phone' });
        if (device !== 'phone') await me.create('maison');
        await me.create('clavarium');
        assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
        const work = join(b.dir, 'data', 'work', 'clavarium');
        const bridge = join(work, '.parley');
        writeFileSync(join(bridge, 'topics.json'), JSON.stringify([
            { name: 'Test-de-la-version', mission: 'Verifier la version avant de publier.' },
            { name: 'Boitier', mission: 'Le boitier de la cuisine.' },
            { name: 'Ancien', mission: 'Fini', closed: true },
        ]));
        writeFileSync(join(bridge, 'from-agent.jsonl'),
            row(1, 0, { kind: 'say', text: 'A word with no subject.' })
            + row(2, 1, { kind: 'say', text: 'The test of the version is launched.', topic: 'Test-de-la-version' })
            + row(3, 2, { kind: 'say', text: 'The box answers on the Wi-Fi.', topic: 'Boitier' })
            + row(4, 3, { kind: 'say', text: 'The old one was settled.', topic: 'Ancien' }));
        const { page } = me;
        await page.setViewportSize(SCREENS[device]);
        await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
        await page.goto(`${b.origin}/?c=clavarium`);
        const thread = page.locator('#simple-thread');
        const said = () => thread.locator('.parley-said').evaluateAll((n) => n.map((x) => x.textContent));
        await me.until('the four messages', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 4);
        /* « All »: everything, each message tagged with its subject, the picker says « All », no mission line. */
        const pick = page.locator('#topic-pick');
        await me.until('the picker', async () => pick.isVisible().catch(() => false));
        assert.match(await pick.innerText(), /^All/);
        assert.deepEqual(await thread.locator('.parley-topic-tag').allInnerTexts(), ['Test-de-la-version', 'Boitier', 'Ancien']);
        assert.equal(await page.locator('#topic-mission').isVisible(), false);
        await shot(me, `sujets-n46-${device}-tout`);
        /* The menu: All, the open subjects, the closed ones apart, a new one. */
        await pick.click();
        const menu = page.locator('.topic-menu');
        assert.deepEqual((await menu.locator('.topic-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean), ['All', 'Test de la version', 'Boitier', '+ New topic']);
        assert.equal(await menu.locator('details.topic-closed .topic-row').count(), 1, 'the closed one, apart');
        assert.equal(await menu.locator('details.topic-closed').getAttribute('open'), null, 'the closed ones folded');
        const box = await menu.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= SCREENS[device].width, 'the menu is on the screen');
        await shot(me, `sujets-n46-${device}-menu`, async () => { if (!(await page.locator('.topic-menu').isVisible().catch(() => false))) await pick.click(); });
        /* One subject: only its messages, its mission on one line, the tags gone. */
        await menu.getByText('Test de la version').click();
        await me.until('filtered', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 1);
        assert.match((await said()).join('|'), /test of the version is launched/);
        assert.doesNotMatch((await said()).join('|'), /Wi-Fi|no subject|old one/);
        assert.equal(await thread.locator('.parley-topic-tag').count(), 0);
        const mission = page.locator('#topic-mission');
        assert.equal(await mission.isVisible(), true);
        assert.match(await mission.innerText(), /Mission\s+Verifier la version/);
        assert.ok((await mission.locator('.topic-mission-text').boundingBox()).height < 24, 'the mission on one line');
        assert.match(await pick.innerText(), /^Test de la version/);
        /* A message written there carries its label; the tool reads it with that subject. */
        const box1 = thread.locator('.parley-box');
        await box1.fill('Run it again on 0.3.3');
        await thread.locator('.parley-form').evaluate((f) => f.requestSubmit());
        await me.until('written with its subject', async () => /"topic":"Test-de-la-version"/.test(readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8')));
        await shot(me, `sujets-n46-${device}-sujet`);
        /* News in another subject: a point on the picker, and on the conversation in the list. */
        writeFileSync(join(bridge, 'from-agent.jsonl'), readFileSync(join(bridge, 'from-agent.jsonl'), 'utf8') + row(5, 400, { kind: 'say', text: 'The box restarted by itself.', topic: 'Boitier' }));
        await me.until('the count on the picker', async () => /\b1\b/.test(await pick.innerText()), 30_000);
        if (device !== 'phone') {
            const rowOf = page.locator('#list .item[data-name="clavarium"]');
            await me.until('the point in the list', async () => (await rowOf.locator('.kit-chip[data-tone="count"]').count()) > 0, 30_000);
            await shot(me, `sujets-n46-${device}-point`);
        } else {
            await page.locator('#back').click();
            await me.until('the point in the list', async () => (await page.locator('.item[data-name="clavarium"] .kit-chip[data-tone="count"]').count()) > 0, 30_000);
            await shot(me, `sujets-n46-${device}-point`);
            await page.locator('.item[data-name="clavarium"]').first().click();
            await me.until('the picker again', async () => pick.isVisible().catch(() => false));
        }
        /* Looking at the subject with news clears it. */
        await pick.click();
        await page.locator('.topic-menu').getByText('Boitier').click();
        await me.until('its message', async () => /restarted by itself/.test((await said()).join('|')));
        await me.until('no count left', async () => !/\b\d\b/.test(await pick.innerText()), 30_000);
        if (device !== 'phone') await me.until('no point left in the list', async () => (await page.locator('#list .item[data-name="clavarium"] .kit-chip[data-tone="count"]').count()) === 0, 30_000);
        /* A new subject: a name and a mission; it is chosen at once, empty. */
        await pick.click();
        await page.locator('.topic-menu .topic-add').click();
        await page.locator('.topic-menu input[type=text]').first().fill('Café du matin');
        await page.locator('.topic-menu input[type=text]').nth(1).fill('Choose the beans');
        await shot(me, `sujets-n46-${device}-nouveau`, async () => { if (!(await page.locator('.topic-menu').isVisible().catch(() => false))) { await pick.click(); await page.locator('.topic-menu .topic-add').click(); await page.locator('.topic-menu input[type=text]').first().fill('Café du matin'); await page.locator('.topic-menu input[type=text]').nth(1).fill('Choose the beans'); } });
        await page.locator('.topic-menu button[type=submit]').click();
        await me.until('the new subject chosen', async () => /^Cafe du matin/.test(await pick.innerText()));
        assert.deepEqual(JSON.parse(readFileSync(join(bridge, 'topics.json'), 'utf8')).at(-1), { name: 'Cafe-du-matin', mission: 'Choose the beans' });
        /* Closing: read only (no box), shown among the closed ones; reopening brings the box back. */
        await page.locator('.topic-act', { hasText: 'Close' }).click();
        await me.until('read only', async () => (await thread.locator('.parley-form').isVisible().catch(() => false)) === false);
        await me.until('Reopen offered', async () => page.locator('.topic-act', { hasText: 'Reopen' }).isVisible());
        assert.equal(JSON.parse(readFileSync(join(bridge, 'topics.json'), 'utf8')).at(-1).closed, true);
        /* The AI was asked for ten lines (a line of the person, in the subject); none written yet: said. */
        assert.match(readFileSync(join(bridge, 'to-agent.jsonl'), 'utf8'), /sujets\/Cafe-du-matin\/resume\.md/);
        const sum = page.locator('#topic-summary');
        await me.until('no summary said', async () => /No summary/.test(await sum.innerText().catch(() => '')));
        mkdirSync(join(work, 'sujets', 'Cafe-du-matin'), { recursive: true });
        writeFileSync(join(work, 'sujets', 'Cafe-du-matin', 'resume.md'), 'Three beans compared.\nThe second one won.\n');
        await me.until('its summary shown', async () => /The second one won/.test(await sum.innerText().catch(() => '')), 30_000);
        await shot(me, `sujets-n46-${device}-ferme`);
        await page.locator('.topic-act', { hasText: 'Reopen' }).click();
        await me.until('the box is back', async () => thread.locator('.parley-form').isVisible().catch(() => false));
        /* Back to « All »: everything again, with the tags. */
        await pick.click();
        await page.locator('.topic-menu .topic-row').first().click();
        await me.until('all again', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 5);
        /* « New time »: the same subject again, its name and the date, the summary of the last at its head. */
        await pick.click();
        await page.locator('.topic-menu').getByText('Cafe du matin', { exact: true }).click();
        await page.locator('.topic-act', { hasText: 'Close' }).click();
        await me.until('closed again', async () => page.locator('.topic-act', { hasText: 'New time' }).isVisible().catch(() => false));
        await page.locator('.topic-act', { hasText: 'New time' }).click();
        await me.until('the new time chosen', async () => /^Cafe du matin \d{4} \d{2} \d{2}/.test(await pick.innerText()));
        await me.until('the summary at its head', async () => /Last time[\s\S]*The second one won/.test((await said()).join('|')));
        assert.equal(await thread.locator('.parley-form').isVisible(), true, 'open, to write in');
        await shot(me, `sujets-n46-${device}-nouvelle-fois`);
        assert.deepEqual(me.errors, []);
    });
}

/* A REALISTIC THREAD (25-12): the machine's own lines carry a `topic` too -- the label that groups them (Sent, Checking,
   Restarted...) -- and that is NOT a subject. The shapes below are those the server really makes (gitkeeper.mjs, dockets.mjs,
   linewords.mjs). The picker lists only the declared subjects; no system line wears a subject tag. */
const lineOf = (n, s, event, level, topic, text, extra = {}) => ({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-0000000000aa`, at: at(s), from: 'system', kind: 'system', choices: [], event, text, level, ...(topic ? { topic } : {}), actions: [], ...extra });
const SYSTEM_LINES = [
    lineOf(1, 4, 'sent', 'news', 'Sent', 'Sent: clavarium → next, 2 commits.', { brief: 'next' }),
    lineOf(2, 5, 'checking', 'trace', 'Checking', 'Not online yet: clavarium → next (abc1234) is being checked before it is sent.', { brief: 'next' }),
    lineOf(3, 6, 'refused', 'needs-you', 'Not sent', 'Not sent to next of clavarium: checks failed.', { tone: 'bad' }),
    lineOf(4, 7, 'origin', 'trace', 'Origin updated', 'Origin of clavarium updated: 1 new commit (next).'),
    lineOf(5, 8, 'sent-by-hand', 'news', 'Sent', 'Sent by hand: clavarium → next, 1 commit.'),
    lineOf(6, 9, 'docket-done', 'trace', 'Handled', 'Handled: a sign-in.', { brief: 'Sign-in' }),
    lineOf(7, 10, 'docket-failed', 'needs-you', 'Not handled', 'Could not be handled: a thing -- no.', { tone: 'warn' }),
    lineOf(8, 11, 'docket-unhandled', 'needs-you', 'Not handled', 'Not handled, told 3 times: a thing.', { tone: 'warn' }),
    lineOf(9, 12, 'docket-reminder', 'trace', 'Reminder', 'Reminder set: at 09:00, call.'),
    lineOf(10, 13, 'restarted', 'news', 'Restarted', 'Its machine was restarted: the tool started again.'),
    lineOf(11, 14, 'tools-updated', 'news', 'Tools', 'New tools in its machine: restart recommended.'),
    lineOf(12, 15, 'signin-help', 'news', 'Sign-in', 'Signed in through another conversation.'),
    lineOf(13, 16, 'room-hops', 'news', 'Room', 'A room passed the baton.'),
    lineOf(14, 17, 'machine-ok', 'news', 'Machine', 'Disk 85 % → 70 %: settled.'),
];
const SYSTEM_TOPICS = ['Sent', 'Checking', 'Not sent', 'Origin updated', 'Handled', 'Not handled', 'Reminder', 'Restarted', 'Tools', 'Sign-in', 'Room', 'Machine'];

test('subjects: the machine\'s own lines (Sent, Checking, Restarted...) are not subjects and wear no subject tag (realistic thread)', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person({});
    await me.create('maison');
    await me.create('clavarium');
    assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
    const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
    writeFileSync(join(bridge, 'topics.json'), JSON.stringify([{ name: 'boitier', mission: 'Le boitier.' }, { name: 'sujets', mission: 'La revue des fils.' }]));
    writeFileSync(join(bridge, 'from-agent.jsonl'),
        row(1, 0, { kind: 'say', text: 'A word with no subject.' })
        + row(2, 1, { kind: 'say', text: 'The box answers on the Wi-Fi.', topic: 'boitier' })
        + row(3, 2, { kind: 'say', text: 'The review of the threads.', topic: 'sujets' })
        + row(4, 3, { kind: 'ask', text: 'Which one first?', topic: 'sujets', choices: ['A', 'B'] }));
    const { page } = me;
    await page.route('**/api/conversations/clavarium/talk*', async (route) => {
        const response = await route.fetch();
        let json; try { json = await response.json(); } catch { await route.fulfill({ response }); return; }
        if (Array.isArray(json?.messages)) json.messages = [...json.messages, ...SYSTEM_LINES].sort((x, y) => String(x.at).localeCompare(String(y.at)));
        await route.fulfill({ response, json });
    });
    await page.setViewportSize(SCREENS.phone);
    await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
    await page.goto(`${b.origin}/?c=clavarium`);
    const thread = page.locator('#simple-thread');
    await me.until('the four messages', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 4);
    const pick = page.locator('#topic-pick');
    await me.until('the picker', async () => pick.isVisible().catch(() => false));
    await pick.click();
    const rows = (await page.locator('.topic-menu .topic-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/ \d+$/, '')).filter(Boolean);
    await shot(me, 'sujets-realiste-menu', async () => { if (!(await page.locator('.topic-menu').isVisible().catch(() => false))) await pick.click(); });
    assert.deepEqual(rows, ['All', 'boitier', 'sujets', '+ New topic'], 'only the declared subjects');
    await pick.click();
    const tags = await thread.locator('.parley-topic-tag').allInnerTexts();
    for (const x of SYSTEM_TOPICS) assert.ok(!tags.includes(x), `no system label as a subject tag: ${x}`);
    assert.deepEqual([...new Set(tags)].sort(), ['boitier', 'sujets'], 'only the subjects of the real messages are tagged');
    assert.equal(await thread.locator('.parley-system .parley-topic-tag, .parley-issue .parley-topic-tag').count(), 0);
    assert.deepEqual(me.errors, []);
});

/* THE « CLOSED » SECTION, ONE WEEK (25-12): a conversation with open subjects and subjects closed 2 days ago, 10 days ago
   and before the closing carried a date. The menu lists the first and the last (nothing vanishes by mistake), not the
   10-day-old one -- still readable by its own link in the thread; when every closed subject is old, no section. */
const AGO = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
for (const device of ['desktop', 'phone']) {
    test(`subjects: « Closed » shows only what closed less than a week ago (${device})`, { skip: SKIP }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone: device === 'phone' });
        if (device !== 'phone') await me.create('maison');
        await me.create('clavarium');
        assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
        const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
        const declared = [
            { name: 'Boitier', mission: 'Le boitier de la cuisine.' },
            { name: 'Revue-de-mardi', mission: 'La revue des fils.', closed: true, closedAt: AGO(2) },
            { name: 'Blog-de-novembre', mission: 'Le billet de novembre.', closed: true, closedAt: AGO(10) },
            { name: 'Ancien', mission: 'Fini avant la date.', closed: true },
        ];
        writeFileSync(join(bridge, 'topics.json'), JSON.stringify(declared));
        writeFileSync(join(bridge, 'from-agent.jsonl'),
            row(1, 0, { kind: 'say', text: 'A word with no subject.' })
            + row(2, 1, { kind: 'say', text: 'The box answers on the Wi-Fi.', topic: 'Boitier' })
            + row(3, 2, { kind: 'say', text: 'The review is done.', topic: 'Revue-de-mardi' })
            + row(4, 3, { kind: 'say', text: 'The post is published.', topic: 'Blog-de-novembre' }));
        const { page } = me;
        await page.setViewportSize(SCREENS[device]);
        await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
        await page.goto(`${b.origin}/?c=clavarium`);
        const pick = page.locator('#topic-pick');
        await me.until('the picker', async () => pick.isVisible().catch(() => false));
        const closedRows = async () => (await page.locator('.topic-menu details.topic-closed .topic-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
        await pick.click();
        await page.locator('.topic-menu details.topic-closed summary').click();
        assert.deepEqual(await closedRows(), ['Revue de mardi', 'Ancien'], 'closed 2 days ago, and closed without a date; not the one of 10 days');
        assert.equal(await page.locator('.topic-menu').getByText('Blog de novembre').count(), 0, 'the 10-day-old one left the menu');
        await shot(me, `ferme-semaine-${device}`, async () => { if (!(await page.locator('.topic-menu').isVisible().catch(() => false))) await pick.click(); if ((await page.locator('.topic-menu details.topic-closed').getAttribute('open')) === null) await page.locator('.topic-menu details.topic-closed summary').click(); });
        await pick.click();
        /* Every closed one is old: the section is not there at all. */
        writeFileSync(join(bridge, 'topics.json'), JSON.stringify([declared[0], { ...declared[1], closedAt: AGO(8) }, declared[2]]));
        await page.goto(`${b.origin}/?c=clavarium`);
        await me.until('the picker again', async () => pick.isVisible().catch(() => false));
        await pick.click();
        assert.deepEqual((await page.locator('.topic-menu .topic-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim().replace(/ \d+$/, '')).filter(Boolean), ['All', 'Boitier', '+ New topic']);
        assert.equal(await page.locator('.topic-menu details.topic-closed').count(), 0, 'no « Closed » section when all are old');
        await shot(me, `ferme-semaine-${device}-vide`, async () => { if (!(await page.locator('.topic-menu').isVisible().catch(() => false))) await pick.click(); });
        assert.deepEqual(me.errors, []);
    });
}

/* ESCAPE CLOSES THE OPEN MENU, AND ONLY IT (#761): with the subject menu (« All ▾ ») open, Escape shut the menu AND took
   the person out of the conversation. Now the first Escape closes the menu and the conversation stays; the next one,
   with no menu, does what it always did (the phone goes back to the list). */
for (const device of ['desktop', 'phone']) {
    test(`subjects: Escape with the menu open closes the menu only, not the conversation (${device})`, { skip: SKIP }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone: device === 'phone' });
        if (device !== 'phone') await me.create('maison');
        await me.create('clavarium');
        assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
        const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
        writeFileSync(join(bridge, 'topics.json'), JSON.stringify([{ name: 'Boitier', mission: 'Le boitier de la cuisine.' }]));
        writeFileSync(join(bridge, 'from-agent.jsonl'), row(1, 0, { kind: 'say', text: 'The box answers on the Wi-Fi.', topic: 'Boitier' }));
        const { page } = me;
        await page.setViewportSize(SCREENS[device]);
        await page.goto(`${b.origin}/?c=clavarium`);
        const pick = page.locator('#topic-pick');
        await me.until('the picker', async () => pick.isVisible().catch(() => false));
        await pick.click();
        assert.equal(await page.locator('.topic-menu').isVisible(), true, 'the menu is open');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.topic-menu').count(), 0, 'the menu is closed');
        await page.waitForTimeout(400);
        assert.equal(await pick.isVisible(), true, 'the conversation is still there');
        assert.equal(await page.locator('#simple-thread .parley-said').count() > 0, true, 'its thread too');
        /* No menu now: Escape does what it did. */
        await pick.focus();
        await page.keyboard.press('Escape');
        if (device === 'phone') await me.until('back to the list', async () => !(await pick.isVisible().catch(() => false)));
        assert.deepEqual(me.errors, []);
    });
}
