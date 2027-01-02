/* page_look full: true, in a real browser: the picture holds a pixel of the top bar (a known colour) AND a pixel of the frame (a known
   red), and the tour has no name of another conversation (its tab, its frame name, its signal). */
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { pagesConnector, PAGE_TARGET } from '../server/pagetools.mjs';

const NEIGHBOUR = 'NEIGHBOURNAME';
for (const [width, height] of [[1000, 700], [420, 820], [1700, 900]]) test(`the AI looks at the whole screen (${width}x${height}): the bar and the frame are both in one picture, and no other conversation is`, { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const mine = await b.conversation('full-a'), twin = await b.conversation('full-b'), other = await b.conversation('full-c');
    const p = await b.makePage({ template: 'tabs', access: 'account', on: [mine, twin, other] });
    const run = (args = {}) => pagesConnector(() => b.server.pages).run('mcp.call', PAGE_TARGET, { tool: 'page_look', arguments: args }, { agent: `conversation:${mine}` });
    await b.send(mine, { page: p.id, name: 'Mine', html: '<div style="position:fixed;inset:0;background:#ff0000"></div>', mode: 'scroll' });
    /* a neighbour with the SAME name as mine and a signal: a name is no proof of who said it */
    await b.send(twin, { page: p.id, name: 'Mine', html: '<p>x</p>', signal: { level: 'urgent', text: 'NEIGHBOURSIGNAL' } });
    await b.send(other, { page: p.id, name: NEIGHBOUR, html: '<p>x</p>' });
    const s = await b.screen({ width, height, touch: false });
    await s.page.goto(p.url);
    await s.until('tabs drawn', async () => (await s.page.locator('#pg-tabs button').count()) === 3);
    await s.until('frame drawn', async () => (await s.page.frameLocator('.pg-frame iframe').locator('div').count()) >= 1);
    await wait(900);
    /* the bar's own colour, read from the page itself */
    const probe = await s.page.evaluate(() => {
        const c = document.createElement('canvas').getContext('2d'), h = document.getElementById('pg-head').getBoundingClientRect(), f = document.querySelector('.pg-frame iframe').getBoundingClientRect();
        c.fillStyle = getComputedStyle(document.getElementById('pg-head')).backgroundColor; c.fillRect(0, 0, 1, 1);
        return { colour: [...c.getImageData(0, 0, 1, 1).data], bar: [(h.left + h.width / 2) / innerWidth, (h.top + 3) / innerHeight], frame: [(f.left + f.width / 2) / innerWidth, (f.top + f.height / 2) / innerHeight] };
    });
    /* what the tour is made of: no name of the other conversation */
    const { svg, others } = await s.page.evaluate(async () => {
        const own = document.querySelector('#pg-tabs [data-on="true"]').dataset.id, m = await import('/c/page/_/page-full.js');
        return { svg: m.tourSvg(document, window, { id: own }), others: [...document.querySelectorAll('#pg-tabs [data-id]')].map((e) => e.dataset.id).filter((x) => x !== own) };
    });
    assert.equal(others.length, 2);
    for (const word of [NEIGHBOUR, 'NEIGHBOURSIGNAL', ...others.map((x) => `data-id="${x}"`)]) assert.equal(svg.includes(word), false, `nothing of a neighbour in the tour: ${word}`);
    assert.equal((svg.match(/pg-tab-label">Mine</g) ?? []).length, 1, 'my own tab is named once, the twin is not');
    assert.deepEqual(svg.match(/<(button|div)[^>]*(data-signal|data-level="(attention|urgent)"|min-width)[^>]*>/g) ?? [], [], 'no signal level, no width that follows a name');
    assert.equal(/id="pg-sig-text"[^>]*>[^<]/.test(svg), false, 'the banner says nothing');
    const out = await run({ full: true });
    const said = JSON.parse(out.content[0].text);
    assert.equal(said.status, 'shown', JSON.stringify(said));
    assert.equal(out.content[1].mimeType, 'image/webp');
    assert.ok(said.bytes <= 300 * 1024 && said.w <= 1600 && said.h <= 1600, JSON.stringify(said));
    assert.ok(said.h >= height * 0.9, `the whole screen, not the frame alone: ${said.w}x${said.h}`);
    if (process.env.LOOK_FULL_SHOT) writeFileSync(process.env.LOOK_FULL_SHOT, Buffer.from(out.content[1].data, 'base64'));
    const at = await s.page.evaluate(async ({ data, bar, frame }) => {
        const img = new Image(); img.src = `data:image/webp;base64,${data}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const px = (u, v) => [...x.getImageData(Math.floor(img.width * u), Math.floor(img.height * v), 1, 1).data];
        return { bar: px(...bar), frame: px(...frame), w: img.width, h: img.height };
    }, { data: out.content[1].data, bar: probe.bar, frame: probe.frame });
    const near = (a, c, d) => Math.abs(a[0] - c[0]) <= d && Math.abs(a[1] - c[1]) <= d && Math.abs(a[2] - c[2]) <= d;
    assert.ok(near(at.bar, probe.colour, 40), `a pixel of the top bar: ${at.bar} vs ${probe.colour}`);
    assert.ok(at.frame[0] > 200 && at.frame[1] < 60 && at.frame[2] < 60, `a pixel of the frame is red: ${at.frame}`);
    assert.deepEqual([...s.errors], []);
    await wait(1500);
});
