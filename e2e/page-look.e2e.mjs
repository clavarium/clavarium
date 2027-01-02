/* WHAT THE AI SEES OF ITS FRAME, in a real browser: a known page is measured (a forced overflow, a big empty band and a tiny text are
   found, and no text of the page is in the report), and a picture of the frame comes back as an image that shows what the frame draws. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { pagesConnector, PAGE_TARGET } from '../server/pagetools.mjs';

const HTML = '<div data-c="stat" data-label="Secret label" data-value="42"></div>'
    + '<div id="o" style="width:120px;white-space:nowrap;font-size:20px">SECRETWORD a very long line that cannot fit in a box of 120 pixels</div>'
    + '<div style="height:500px"></div>'
    + '<p style="font-size:8px">tiny</p><div id="red" style="height:120px;background:#ff0000"></div>';
const layout = async (b, conv) => (await b.tool(conv, 'page_list')).pages[0].frame.layout;

test('the AI reads a layout of a known page: overflow, a big gap, a tiny text, and none of its words', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const conv = await b.conversation('look-a');
    const mine = await b.makePage({ template: 'full', access: 'account', on: [conv] });
    const s = await b.screen({ width: 1100, height: 800, touch: false });
    await s.page.goto(mine.url);
    await b.send(conv, { page: mine.id, html: HTML, mode: 'scroll' });
    await s.until('the layout arrives', async () => (await layout(b, conv))?.length === 1);
    const [l] = await layout(b, conv);
    assert.equal(l.mode, 'scroll'); assert.ok(l.w >= 800 && l.scrolls === true, JSON.stringify({ w: l.w, scrolls: l.scrolls }));
    const over = l.items.find((i) => i.c === 'text' && i.overflow);
    assert.ok(over, 'the forced overflow is found: ' + JSON.stringify(l.items));
    assert.ok(l.items.some((i) => i.tooSmall), 'the tiny text is found');
    assert.ok(l.items.some((i) => i.c === 'stat'), 'the component is named');
    assert.ok(l.gap >= 450, `the empty band is found: ${l.gap}`);
    assert.ok(l.fill > 0 && l.fill < 70, `fill ${l.fill}`);
    const said = JSON.stringify(await b.tool(conv, 'page_list'));
    for (const word of ['SECRETWORD', 'Secret label', 'tiny']) assert.equal(said.includes(word), false, `no text of the page: ${word}`);
    /* fit mode: content too tall is scaled down, and a child cut by its parent is flagged clipped */
    await b.send(conv, { page: mine.id, html: '<div style="width:100px;overflow:hidden"><div style="width:400px">CUT</div></div><div style="height:1500px;background:#eee">tall</div>', mode: 'fit' });
    await s.until('the fit layout arrives', async () => { const x = (await layout(b, conv))?.[0]; return x?.mode === 'fit'; });
    const [f] = await layout(b, conv);
    assert.ok(f.zoom < 100 && f.zoom >= 60, `fit scaled the tall content: ${f.zoom}`);
    assert.ok(f.items.some((i) => i.clipped), 'the cut child is flagged: ' + JSON.stringify(f.items));
    assert.deepEqual([...s.errors], []);
    await wait(1500);   /* the conversations settle before the bench is taken down */
});

test('the AI asks for a picture: it comes back as an image that shows the frame; a public page and no screen are refused', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const conv = await b.conversation('look-b');
    const mine = await b.makePage({ template: 'full', access: 'account', on: [conv] });
    const run = () => pagesConnector(() => b.server.pages).run('mcp.call', PAGE_TARGET, { tool: 'page_look', arguments: {} }, { agent: `conversation:${conv}` });
    await b.send(conv, { page: mine.id, html: '<div id="red" style="position:fixed;inset:0;background:#ff0000"></div>', mode: 'scroll' });
    const none = JSON.parse((await run()).content[0].text);
    assert.equal(none.status, 'refused'); assert.match(none.reason, /no screen/);
    const s = await b.screen({ width: 1000, height: 700, touch: false });
    await s.page.goto(mine.url);
    await s.until('drawn', async () => (await s.page.frameLocator('.pg-frame iframe').locator('#red').count()) === 1);
    const out = await run();
    const said = JSON.parse(out.content[0].text);
    assert.equal(said.status, 'shown', JSON.stringify(said));
    assert.equal(out.content[1].type, 'image'); assert.equal(out.content[1].mimeType, 'image/webp');
    assert.ok(said.bytes <= 300 * 1024 && said.w <= 1600 && said.h <= 1600, JSON.stringify(said));
    const px = await s.page.evaluate(async (data) => {
        const img = new Image(); img.src = `data:image/webp;base64,${data}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        return [...x.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data];
    }, out.content[1].data);
    assert.ok(px[0] > 200 && px[1] < 60 && px[2] < 60, `the picture shows the red frame: ${px}`);
    assert.deepEqual([...s.errors], []);

    const conv2 = await b.conversation('look-c');
    const open = await b.makePage({ template: 'full', access: 'none', on: [conv2] });
    await b.send(conv2, { page: open.id, html: '<p>hi</p>' });
    assert.match((await b.tool(conv2, 'page_look')).reason, /signed-in/);
    await wait(1500);
});
