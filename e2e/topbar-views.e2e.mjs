/* THE TOP BAR OF A CONVERSATION (25-12, variant A): one visible button, « Chat », and « ⋯ » that opens a menu --
   Terminal, Assets (with its count), Binders (once given one), then a rule and Settings.
   Two retouches: (1) when a view other than the chat is open, the bar says where we are (the main button takes
   its icon and its name) and one touch brings the chat back; (2) the dot of « ⋯ » carries only what waits for the
   person (binders to approve, a secret near its expiry), never the count of assets, which is in the menu.
   Droits: no Terminal line for a member given the chat alone; no « ⋯ » when the menu has nothing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP, openView, hasView, viewOn } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';
const shown = (page, sel) => page.locator(sel).isVisible();
const label = (page) => page.locator('#view-chat').evaluate((e) => ({ text: e.innerText.trim(), here: e.dataset.here ?? '', pressed: e.getAttribute('aria-pressed') }));

test('the bar of a conversation: Chat and a menu; the place shown when a view is open; the dot only for what waits; Escape closes', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('clavarium-dev');
    const page = me.page;
    for (const phone of [false, true]) {
        await page.setViewportSize(phone ? { width: 390, height: 780 } : { width: 1180, height: 820 });
        const where = phone ? 'phone' : 'computer';
        await openView(page, 'chat');
        await me.until(`the chat (${where})`, async () => shown(page, '#simple'));
        /* One main button and « ⋯ »: the other views are not on the bar. */
        assert.equal(await shown(page, '#view-chat'), true, `Chat on the bar (${where})`);
        assert.equal(await shown(page, '#views-more'), true, `« ⋯ » on the bar (${where})`);
        for (const hidden of ['#view-terminal', '#view-assets', '#folders']) assert.equal(await shown(page, hidden), false, `${hidden} is in the menu, not on the bar (${where})`);
        assert.equal(await page.locator('#views-more').getAttribute('aria-expanded'), 'false');
        assert.equal(await shown(page, '#views-menu'), false, 'the menu is closed');
        assert.equal(await shown(page, '#views-more .count'), false, `nothing waits: no dot on « ⋯ » (${where})`);
        assert.equal(await (await page.locator('#view-chat').innerText()).trim() === 'Chat' || phone, true, 'the word Chat, on a computer');
        /* Open: Terminal, Assets, then the rule and Settings, in that order. */
        await page.locator('#views-more').click();
        assert.equal(await page.locator('#views-more').getAttribute('aria-expanded'), 'true');
        assert.equal(await shown(page, '#views-menu'), true, 'the menu opens');
        const order = await page.locator('#views-menu').evaluate((m) => [...m.children].filter((e) => !e.hidden).map((e) => (e.tagName === 'HR' ? '---' : e.id)));
        assert.deepEqual(order, ['view-terminal', 'view-assets', '---', 'folders'], `the menu's lines (${where})`);
        /* The count of assets is in its line, never on « ⋯ ». */
        await page.evaluate(() => { document.getElementById('assets-count').textContent = '32'; });
        assert.equal(await shown(page, '#view-assets .count'), true, 'the 32 is in the menu');
        assert.equal(await shown(page, '#views-more .count'), false, 'and not on « ⋯ »');
        /* The menu lines are touchable. */
        const box = await page.locator('#view-terminal').boundingBox();
        assert.ok(box.height >= 40, `a line of the menu is ${box.height}px high`);
        /* Escape closes it, focus back on « ⋯ ». */
        await page.keyboard.press('Escape');
        assert.equal(await shown(page, '#views-menu'), false, 'Escape closes the menu');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'views-more', 'focus back on « ⋯ »');
        /* Keyboard: Enter opens, the arrows move, Enter chooses. */
        await page.keyboard.press('Enter');
        assert.equal(await shown(page, '#views-menu'), true, 'Enter opens the menu');
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'view-terminal', 'the arrows go down the lines');
        await page.keyboard.press('Escape');
        /* Retouch 1: a view other than the chat: the bar says where we are, one touch back. */
        await openView(page, 'assets');
        await me.until(`its assets (${where})`, async () => shown(page, '#cassets'));
        assert.equal(await shown(page, '#views-menu'), false, 'the menu closes once a view is chosen');
        const here = await label(page);
        assert.equal(here.here, 'assets', `the main button says where we are (${where})`);
        assert.equal(here.pressed, 'false', 'and is not the chat');
        if (!phone) assert.match(here.text, /Assets/);
        assert.equal(await viewOn(page, 'assets'), true, 'its line is the one marked');
        assert.match(await page.locator('#view-chat').getAttribute('aria-label'), /chat/i, 'its name says it goes back to the chat');
        await page.locator('#view-chat').click();
        await me.until(`back in the chat (${where})`, async () => (await shown(page, '#simple')) && !(await shown(page, '#cassets')));
        assert.equal((await label(page)).here, '', 'the chat again: the bar says Chat');
        for (const view of ['terminal', 'folders']) {
            await openView(page, view);
            await me.until(`${view} open (${where})`, async () => (await label(page)).here !== '');
            assert.equal((await label(page)).here, view === 'folders' ? 'settings' : view);
            await page.locator('#view-chat').click();
            await me.until(`chat after ${view} (${where})`, async () => (await label(page)).here === '');
        }
        assert.equal(await hasView(page, 'terminal'), true);
        /* Nothing in the menu: no « ⋯ ». */
        await page.evaluate(() => { for (const id of ['view-terminal', 'view-assets', 'view-lists', 'folders']) document.getElementById(id).hidden = true; });
        await me.until(`no « ⋯ » when its menu is empty (${where})`, async () => !(await shown(page, '#views-more')));
        await page.evaluate(() => { for (const id of ['view-terminal', 'view-assets', 'folders']) document.getElementById(id).hidden = false; });
        await me.until(`« ⋯ » is back (${where})`, async () => shown(page, '#views-more'));
    }
    assert.deepEqual(me.errors, []);
});

test('a member given the chat alone: no Terminal line in the menu', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('chat-only');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'chat-only', chat: 'write', terminal: false })).status, 200);
    const dad = await b.person({ as: DAD, at: '/?c=chat-only' });
    await dad.until('its chat', async () => shown(dad.page, '#simple-thread'), 20_000);
    assert.equal(await shown(dad.page, '#view-chat'), true);
    await dad.page.locator('#views-more').click();
    const lines = await dad.page.locator('#views-menu').evaluate((m) => [...m.children].filter((e) => !e.hidden && e.tagName === 'BUTTON').map((e) => e.id));
    assert.equal(lines.includes('view-terminal'), false, `no Terminal for the chat alone: ${lines}`);
    assert.deepEqual(dad.errors, []);
});
