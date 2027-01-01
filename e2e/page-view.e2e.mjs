/* THE SIZE A SCREEN SAYS, in a real browser: an open signed-in screen tells the size of its frame, page_list shows it rounded, a resize
   is told again, and a public screen changes nothing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

const area = async (b, conv) => (await b.tool(conv, 'page_list')).pages[0].frame.area;

test('a screen tells its size; the AI reads it rounded; a public screen says nothing', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const conv = await b.conversation('view-a');
    const mine = await b.makePage({ template: 'full', access: 'account', on: [conv] });
    const s = await b.screen({ width: 1100, height: 800, touch: false });
    await s.page.goto(mine.url);
    await b.send(conv, { page: mine.id, html: '<p>hello</p>' });
    await s.until('the size arrives', async () => (await area(b, conv))?.length === 1);
    const first = (await area(b, conv))[0];
    assert.ok(first.w % 100 === 0 && first.h % 100 === 0 && first.w >= 800 && first.w <= 1200, JSON.stringify(first));
    assert.equal(first.scale, 100);
    assert.deepEqual(Object.keys(first).sort(), ['age_s', 'h', 'scale', 'w']);
    await s.page.setViewportSize({ width: 600, height: 800 });
    await s.until('the new size arrives', async () => (await area(b, conv))?.[0]?.w <= 600);
    await s.page.locator('#pg-menu-btn').click();
    await s.page.locator('#pg-scale-up').click();
    await s.until('the scale arrives', async () => (await area(b, conv))?.[0]?.scale === 110);

    const conv2 = await b.conversation('view-b');
    const open = await b.makePage({ template: 'full', access: 'none', on: [conv2] });
    const p = await b.screen({ width: 1100, height: 800, touch: false });
    await p.page.goto(open.url);
    await b.send(conv2, { page: open.id, html: '<p>hi</p>' });
    await p.until('drawn', async () => (await p.page.frameLocator('.pg-frame iframe').locator('p').count()) === 1);
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(await area(b, conv2), undefined, 'a public screen tells nothing');
    assert.deepEqual([...s.errors, ...p.errors], []);
});
