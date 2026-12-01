/* THE SEARCH OF A CONVERSATION, OPENED FROM ITS MENU (01-12): closing the menu closed the search at once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('Search, from the menu: its field stays, takes the words, and Back closes it alone', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('notes'); await me.api('/api/conversations/notes/talk', { on: true });
    for (const [name, viewport, mobile] of [['phone', { width: 390, height: 780 }, true], ['tablet', { width: 660, height: 720 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
        const context = await me.page.context().browser().newContext({ viewport, hasTouch: mobile, isMobile: mobile });
        await context.addCookies(await me.page.context().cookies());
        const page = await context.newPage(); await page.setExtraHTTPHeaders(me.headers ?? {});
        const errors = []; page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${b.origin}/?c=notes`);
        await page.locator('#simple-thread textarea:visible').last().waitFor({ state: 'visible', timeout: 30_000 });
        const touch = (sel) => page.locator(sel).last()[mobile ? 'tap' : 'click']();
        const box = page.locator('.parley-search-box').last();
        for (const round of [1, 2]) {
            await touch('#simple-thread .parley-prefs-open:visible');
            await touch('.parley-search-open:visible');
            await page.waitForTimeout(2000);   /* a step given back late would have closed it by now */
            assert.equal(await box.isVisible(), true, `${name}, ${round}: the field stays`);
            assert.equal(await box.evaluate((e) => document.activeElement === e), true, `${name}, ${round}: ready to write in`);
            await page.keyboard.type('hello'); assert.equal(await box.inputValue(), 'hello');
            await page.goBack(); await page.waitForTimeout(500);
            assert.equal(await box.isVisible(), false, `${name}, ${round}: Back closes it`);
            assert.ok(page.url().includes('c=notes'), `${name}, ${round}: and nothing else (${page.url()})`);
        }
        assert.deepEqual(errors, []); await context.close();
    }
});
