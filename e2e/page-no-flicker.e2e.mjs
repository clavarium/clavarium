/* A FRAME SENT AGAIN MUST NOT BLINK: while a new html replaces the old one, every picture of the frame (taken as fast as the
   browser allows) holds the old or the new content, never the bare background, and the visible frame stays at full opacity.
   A same html sent again does nothing at all (the document is not reloaded). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { SKIP } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

const doc = (bg, extra = '') => `<body style="margin:0;background:${bg};color:#fff"><h1 style="margin:0;padding:2em">Hello ${extra}</h1><div style="height:60vh"></div></body>`;
const RED = [170, 0, 0], BLUE = [0, 60, 190];
/* a pixel belongs to the old content, the new one, or a blend of the two (a soft crossing), text included */
const fits = (p) => {
    const dist = (a) => Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]);
    if (dist(RED) < 40 || dist(BLUE) < 40) return true;
    if (p[0] > 200 && p[1] > 200 && p[2] > 200) return true; // the white text
    for (let k = 0; k <= 1; k += .05) if (Math.hypot(p[0] - (RED[0] * (1 - k) + BLUE[0] * k), p[1] - (RED[1] * (1 - k) + BLUE[1] * k), p[2] - (RED[2] * (1 - k) + BLUE[2] * k)) < 40) return true;
    return false;
};
const badShare = (buf) => {
    const png = PNG.sync.read(buf);
    let bad = 0, n = 0;
    for (let i = 0; i < png.data.length; i += 16) { n++; if (!fits([png.data[i], png.data[i + 1], png.data[i + 2]])) bad++; }
    return bad / n;
};

test('a frame sent again never shows a hole, never dims', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const conv = await b.conversation('flick');
    const mine = await b.makePage({ template: 'full', access: 'none', on: [conv] });
    const s = await b.screen({ width: 900, height: 700, touch: false });
    await s.page.goto(mine.url);
    await b.send(conv, { page: mine.id, html: doc('rgb(170,0,0)') });
    const inner = s.page.frameLocator('.pg-frame iframe').locator('h1');
    await s.until('first drawn', async () => (await inner.count()) === 1);
    await s.page.waitForTimeout(800);

    /* nothing at all for the same html: the document stays the same one */
    await s.page.evaluate(() => { document.querySelector('.pg-frame iframe').__same = true; });
    await b.send(conv, { page: mine.id, html: doc('rgb(170,0,0)') });
    await s.page.waitForTimeout(700);
    assert.equal(await s.page.evaluate(() => document.querySelector('.pg-frame iframe').__same === true && document.querySelectorAll('.pg-frame iframe').length), 1, 'the same html is not reloaded');

    /* an in-page recorder, one line per animation frame */
    await s.page.evaluate(() => {
        window.__rec = []; window.__go = true;
        const step = () => {
            const fr = [...document.querySelectorAll('.pg-frame iframe')].map((f) => ({ o: Number(getComputedStyle(f).opacity), v: getComputedStyle(f).visibility, w: f.getBoundingClientRect().width, h: f.getBoundingClientRect().height }));
            window.__rec.push(fr);
            if (window.__go) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    });
    const shots = [];
    let stop = false;
    const loop = (async () => { const el = s.page.locator('.pg-frame').first(); while (!stop) { shots.push(await el.screenshot({ animations: 'allow', timeout: 5000 })); } })();
    await b.send(conv, { page: mine.id, html: doc('rgb(0,60,190)', '<i>again</i>') });
    await s.until('second drawn', async () => (await s.page.frameLocator('.pg-frame iframe').last().locator('i').count()) === 1);
    await s.page.waitForTimeout(900);
    stop = true; await loop;
    const rec = await s.page.evaluate(() => { window.__go = false; return window.__rec; });

    const shares = shots.map(badShare);
    t.diagnostic(`pictures ${shots.length}, worst hole share ${Math.max(...shares).toFixed(3)}`);
    assert.ok(shots.length >= 5, `enough pictures (${shots.length})`);
    assert.ok(Math.max(...shares) < 0.05, `a picture with a hole: worst share ${Math.max(...shares).toFixed(2)} of ${shots.length}`);
    for (const fr of rec) {
        assert.ok(fr.length >= 1, 'a frame is always there');
        assert.ok(fr.some((f) => f.o === 1 && f.v === 'visible' && f.w > 300 && f.h > 300), `one iframe is always whole: ${JSON.stringify(fr)}`);
    }
    assert.deepEqual(s.errors, []);
});
