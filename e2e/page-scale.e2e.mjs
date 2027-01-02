/* THE SCALE AND THE ZOOM of the interactive display, in a real browser with its scroll bars shown.
 *   1. The person's - / + / reset in the header: steps of 10 % from 70 to 200, kept on this device, the page's rem and the frame's base
 *      size both follow, a fit frame fits again, a scroll frame keeps its place, buttons 48 px at least.
 *   2. Nothing overlaps and nothing leaves the window, at 100, 150 and 200 %, at 390 and 2560x720 (the overlap detector).
 *   3. The browser's own zoom (the same page in fewer CSS pixels at a higher density) and the native pinch (a visual viewport scale,
 *      over the frame as well) still work: what the page does not take from the person.
 * CLAVARIUM_SHOTS: where the pictures are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const rows = (n) => JSON.stringify(Array.from({ length: n }, (_, k) => [`Room ${k + 1}`, `${(k * 7) % 100} %`, k % 5 === 0 ? 'warn' : 'ok']));
const content = (n) => `<body style="padding:.6rem"><h1 style="margin:0">House</h1><div data-c="stat" id="s" data-label="Power" data-value="120" data-unit="W"></div><div data-c="rows" id="r" data-rows='${rows(n)}'></div></body>`;
const small = '<body style="padding:.6rem"><h1 style="margin:0">House</h1><div data-c="stat" id="s" data-label="Power" data-value="120" data-unit="W"></div></body>';
const inside = (s) => s.page.frameLocator('.pg-frame iframe:not([data-next])').locator('html');
const shotTo = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, name) }); } };
/* The size buttons are folded under the header's settings button: open it to use them, closed to look at the layout. */
const menu = (page, open = true) => page.evaluate((o) => { const m = document.getElementById('pg-menu'); if (m.hidden === o) document.getElementById('pg-menu-btn').click(); }, open);
const scaleText = (page) => page.evaluate(() => document.getElementById('pg-scale-reset').textContent);
/* every box that is drawn by the page (not the frames' insides), and every pair that overlaps */
const geometry = async (page) => {
    await menu(page);
    const touch = await page.evaluate(() => [...document.querySelectorAll('#pg-scale button')].map((e) => Math.round(e.getBoundingClientRect().height)));
    await menu(page, false);
    return { ...(await boxes(page)), touch };
};
const boxes = (page) => page.evaluate(() => {
    const sel = ['#pg-title', '#pg-menu-btn', '#pg-public', '#pg-status', '#pg-clock', '#pg-tabs button', '.pg-frame', '#pg-signal'];
    const boxes = [];
    for (const q of sel) for (const e of document.querySelectorAll(q)) { let r = e.getBoundingClientRect();
        /* a frame in a stage that scrolls is seen only where the stage shows it */
        /* a tab of a row that scrolls is seen only where the row shows it */
        if (q === '#pg-tabs button') { const row = document.getElementById('pg-tabs').getBoundingClientRect(); r = { left: Math.max(r.left, row.left), right: Math.min(r.right, row.right), top: Math.max(r.top, row.top), bottom: Math.min(r.bottom, row.bottom), width: 1, height: 1 }; }
        if (q === '.pg-frame') { const st = document.getElementById('pg-stage').getBoundingClientRect(); r = { left: Math.max(r.left, st.left), right: Math.min(r.right, st.right), top: Math.max(r.top, st.top), bottom: Math.min(r.bottom, st.bottom), width: 1, height: 1 }; }
        if (r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden') boxes.push({ q, id: e.id || e.dataset?.id || '', l: r.left, t: r.top, r: r.right, b: r.bottom }); }
    const bad = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], c = boxes[j]; if (a.l < c.r - 1 && c.l < a.r - 1 && a.t < c.b - 1 && c.t < a.b - 1) bad.push(`${a.q}${a.id} x ${c.q}${c.id}`); }
    const out = boxes.filter((x) => x.r > innerWidth + 1 || x.l < -1).map((x) => `${x.q}${x.id} leaves the window`);
    /* the alert marker of a tab has its own room: the label ends before it */
    for (const bt of document.querySelectorAll('#pg-tabs button[data-signal]')) {
        const lab = bt.querySelector('.pg-tab-label').getBoundingClientRect(); const box = bt.getBoundingClientRect(); const em = parseFloat(getComputedStyle(bt).fontSize);
        const pos = getComputedStyle(bt, '::after').position;
        if (pos === 'absolute' && lab.right > box.right - 1.25 * em - 1) bad.push(`tab ${bt.dataset.id}: the marker overlaps the label`);
    }
    return { bad, out, scrollsSideways: document.documentElement.scrollWidth > innerWidth + 1, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
});

test('the scale and the zoom in a real browser', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { showScrollbars: true });
    const conv = await b.conversation('scale-a'); const conv2 = await b.conversation('scale-b');

    await t.test('1. - / + / reset: steps, limits, kept on this device, the page and the frame follow, fit fits again, scroll keeps its place', async () => {
        const pg = await b.makePage({ template: 'full', access: 'none', on: [conv] });
        const s = await b.screen({ width: 1100, height: 700, touch: false });
        await s.page.goto(pg.url);
        await b.send(conv, { page: pg.id, html: small, mode: 'fit' });
        await s.until('drawn', async () => (await inside(s).evaluate(() => document.querySelector('#s .c-value') !== null).catch(() => false)));
        /* The frame is replaced when the scale changes: a read that lands on the old one ("Frame was detached") is made again. */
        const again = async (read) => { for (let i = 0; ; i++) { try { return await read(); } catch (e) { if (i >= 20 || !/detached|destroyed|closed/i.test(String(e))) throw e; await wait(100); } } };
        const px = () => again(() => inside(s).evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)));
        const fit = () => again(() => inside(s).evaluate(() => { const de = document.documentElement; return { over: de.scrollHeight > innerHeight + 1 || de.scrollWidth > innerWidth + 1, zoom: de.style.zoom }; }));
        const g0 = await geometry(s.page); const f0 = await px();
        await menu(s.page);
        assert.equal(await scaleText(s.page), '100 %');
        for (let i = 0; i < 5; i++) await s.page.locator('#pg-scale-up').click();
        assert.equal(await scaleText(s.page), '150 %');
        await s.until('the frame took 150 %', async () => Math.abs((await px()) / f0 - 1.5) < 0.02);
        const g1 = await geometry(s.page);
        await menu(s.page);
        assert.ok(Math.abs(g1.rem / g0.rem - 1.5) < 0.02, `the page's rem ${g0.rem} -> ${g1.rem}`);
        await wait(400);
        assert.equal((await fit()).over, false, 'fit fits again at 150 %');
        assert.ok(g1.touch.every((h) => h >= 48), `touch targets: ${g1.touch}`);
        assert.equal(await s.page.evaluate(() => localStorage.getItem('clavarium-page-scale')), '150');
        await s.page.reload();
        await menu(s.page);
        await s.until('back at 150 after a reload', async () => (await scaleText(s.page)) === '150 %');
        for (let i = 0; i < 20; i++) await s.page.locator('#pg-scale-up').click({ force: true }).catch(() => {});
        assert.equal(await scaleText(s.page), '200 %');
        assert.equal(await s.page.locator('#pg-scale-up').isDisabled(), true, 'no more than 200');
        for (let i = 0; i < 20; i++) await s.page.locator('#pg-scale-down').click({ force: true }).catch(() => {});
        assert.equal(await scaleText(s.page), '70 %');
        assert.equal(await s.page.locator('#pg-scale-down').isDisabled(), true, 'no less than 70');
        await s.page.locator('#pg-scale-reset').click();
        assert.equal(await scaleText(s.page), '100 %');
        await s.until('the frame is back to 100 %', async () => Math.abs((await px()) / f0 - 1) < 0.02);
        /* a scroll frame keeps its place through a change of scale */
        await b.send(conv, { page: pg.id, html: content(40), mode: 'scroll' });
        await s.until('scroll frame', async () => (await inside(s).evaluate((e) => getComputedStyle(e).overflowY === 'auto' && e.scrollHeight > innerHeight).catch(() => false)));
        await inside(s).evaluate((e) => { e.scrollTop = 250; }); await wait(400);
        await menu(s.page);
        await s.page.locator('#pg-scale-up').click();
        await s.until('scaled', async () => (await px()) / f0 > 1.05);
        await wait(500);
        const top = await inside(s).evaluate((e) => e.scrollTop);
        assert.ok(Math.abs(top - 250) <= 2, `the scroll position after a change of scale: ${top}`);
        assert.deepEqual(s.errors, []);
        await s.context.close(); b.pages.remove(pg.id);
    });

    await t.test('2. nothing overlaps and nothing leaves the window at 100, 150 and 200 %, at 390 and 2560x720', async () => {
        const pg = await b.makePage({ template: 'tabs', access: 'none', title: 'Kitchen', on: [conv, conv2] });
        await b.send(conv, { page: pg.id, name: 'Power', html: small, mode: 'fit', signal: { level: 'attention', text: 'Oven is on' } });
        await b.send(conv2, { page: pg.id, name: 'Rooms', html: content(8), mode: 'scroll' });
        for (const [width, height] of [[390, 780], [2560, 720]]) {
            const s = await b.screen({ width, height, touch: true });
            await s.page.goto(pg.url);
            await s.until('drawn', async () => (await inside(s).evaluate(() => document.querySelector('#s .c-value') !== null).catch(() => false)));
            for (const scale of [100, 150, 200]) {
                await s.page.evaluate((n) => localStorage.setItem('clavarium-page-scale', String(n)), scale);
                await s.page.reload();
                await s.until(`drawn at ${scale}`, async () => (await scaleText(s.page)) === `${scale} %` && (await inside(s).evaluate(() => document.querySelector('#s .c-value') !== null).catch(() => false)));
                await wait(600);
                const g = await geometry(s.page);
                assert.deepEqual(g.bad, [], `${width}x${height} at ${scale} %: overlaps`);
                assert.deepEqual(g.out, [], `${width}x${height} at ${scale} %`);
                assert.equal(g.scrollsSideways, false, `${width}x${height} at ${scale} %: the page scrolls sideways`);
                assert.ok(g.touch.every((h) => h >= 48), `touch: ${g.touch}`);
                const f = await inside(s).evaluate(() => { const de = document.documentElement; return { over: de.scrollHeight > innerHeight + 1 || de.scrollWidth > innerWidth + 1, zoom: de.style.zoom, h: de.scrollHeight, w: de.scrollWidth, ih: innerHeight, iw: innerWidth }; });
                await shotTo(s.page, `scale-${width}-${scale}.png`);
                /* it fits, or it is at the floor of 60 % (what does not fit is cut, as page_describe says) */
                assert.ok(f.over === false || f.zoom === '0.6', `${width}x${height} at ${scale} %: ${JSON.stringify(f)}`);
                if (scale <= 150) assert.equal(f.over, false, `${width}x${height} at ${scale} %: the fit frame fits`);
                await shotTo(s.page, `scale-${width}-${scale}.png`);
            }
            await s.context.close();
        }
        b.pages.remove(pg.id);
    });

    await t.test('3. the browser\'s zoom (fewer CSS pixels, more density) and the native pinch, over the page and over a frame', async () => {
        const pg = await b.makePage({ template: 'full', access: 'none', on: [conv] });
        await b.send(conv, { page: pg.id, html: small, mode: 'fit' });
        /* 200 % of the browser on a 1100x700 window is the same window in 550x350 CSS pixels at twice the density */
        for (const [label, width, height, dpr] of [['100', 1100, 700, 1], ['150', 733, 467, 1.5], ['200', 550, 350, 2]]) {
            const context = await b.browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
            const page = await context.newPage();
            await page.goto(pg.url);
            await page.waitForFunction(() => document.querySelector('.pg-frame iframe:not([data-next])'));
            await wait(900);
            const g = await geometry(page);
            assert.deepEqual([g.bad, g.out, g.scrollsSideways], [[], [], false], `browser zoom ${label} %: ${JSON.stringify(g)}`);
            const f = await page.frameLocator('.pg-frame iframe:not([data-next])').locator('html').evaluate((de) => ({ over: de.scrollHeight > innerHeight + 1, w: innerWidth, zoom: de.style.zoom }));
            assert.equal(f.over, false, `browser zoom ${label} %: the fit frame fits again (${JSON.stringify(f)})`);
            await shotTo(page, `zoom-browser-${label}.png`);
            await context.close();
        }
        /* a scroll frame stays usable at 200 % */
        await b.send(conv, { page: pg.id, html: content(30), mode: 'scroll' });
        const ctx = await b.browser.newContext({ viewport: { width: 550, height: 350 }, deviceScaleFactor: 2 });
        const pz = await ctx.newPage(); await pz.goto(pg.url); await pz.waitForFunction(() => document.querySelector('.pg-frame iframe:not([data-next])')); await wait(900);
        const sc = await pz.frameLocator('.pg-frame iframe:not([data-next])').locator('html').evaluate(async (de) => { de.scrollTop = 200; await new Promise((r) => setTimeout(r, 200)); return { top: de.scrollTop, can: de.scrollHeight > innerHeight }; });
        assert.deepEqual([sc.can, sc.top], [true, 200], 'the scroll frame scrolls at 200 % of browser zoom');
        await ctx.close();
        /* the native pinch: the viewport of the page does not forbid it, the page's touch rule lets it through */
        await b.send(conv, { page: pg.id, html: small, mode: 'fit' });
        const html = await (await fetch(pg.url)).text();
        const vp = /<meta name="viewport" content="([^"]*)"/.exec(html)[1];
        assert.ok(!/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(vp), `viewport: ${vp}`);
        const mobile = await b.browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
        const pm = await mobile.newPage(); await pm.goto(pg.url); await pm.waitForFunction(() => document.querySelector('.pg-frame iframe:not([data-next])')); await wait(900);
        /* A real two-finger gesture cannot be made by this headless browser (Input.synthesizePinchGesture changes nothing even on a blank
           page), so what is checked is what stops a pinch: the touch rule of every ancestor of a touch point, in the page and in the frame,
           and that a page that IS pinched (the visual viewport at 2) stays whole: the layout does not move, the frame still answers. */
        const chain = async (root) => root.evaluate((start) => { const out = []; for (let e = start; e; e = e.parentElement) out.push(getComputedStyle(e).touchAction); return out; });
        const allow = (ta) => ta === 'auto' || ta === 'manipulation' || /pinch-zoom/.test(ta);
        const inner = await pm.frameLocator('.pg-frame iframe:not([data-next])').locator('body').evaluate((start) => { const out = []; for (let e = start; e; e = e.parentElement) out.push(getComputedStyle(e).touchAction); return out; });
        const outer = await pm.locator('.pg-frame iframe:not([data-next])').evaluate((start) => { const out = []; for (let e = start; e; e = e.parentElement) out.push(getComputedStyle(e).touchAction); return out; });
        assert.ok([...inner, ...outer].every(allow), `touch-action allows a pinch in the page and in the frame: ${JSON.stringify({ outer, inner })}`);
        const cdp = await mobile.newCDPSession(pm);
        const layout = () => pm.evaluate(() => ({ w: innerWidth, frame: JSON.stringify(document.querySelector('.pg-frame').getBoundingClientRect()), head: JSON.stringify(document.getElementById('pg-head').getBoundingClientRect()) }));
        const fits = () => pm.frameLocator('.pg-frame iframe:not([data-next])').locator('html').evaluate((de) => ({ over: de.scrollHeight > innerHeight + 1, h: de.scrollHeight, ih: innerHeight, zoom: de.style.zoom }));
        const before = await layout(); const fit0 = await fits();
        await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
        await wait(300);
        assert.equal(await pm.evaluate(() => visualViewport.scale), 2);
        assert.deepEqual(await layout(), before, 'pinched: the layout does not move, the visual viewport pans over it');
        const fit1 = await fits();
        assert.deepEqual([fit0.over, fit1.over], [false, false], `the fit frame is fitted, and still when pinched: ${JSON.stringify({ fit0, fit1 })}`);
        await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
        await mobile.close();
        b.pages.remove(pg.id);
    });

    await t.test('4. the scale buttons: the disabled one stays 3:1 against the header in the four styles, and every one has a visible shape', async () => {
        for (const style of ['sober', 'lcars', 'cyan', 'cockpit']) {
            const pg = await b.makePage({ template: 'full', style, access: 'none', on: [conv] });
            await b.send(conv, { page: pg.id, html: small, mode: 'fit' });
            const s = await b.screen({ width: 1100, height: 700, touch: false });
            await s.page.goto(pg.url);
            await s.page.evaluate(() => localStorage.setItem('clavarium-page-scale', '200'));
            await s.page.reload();
            await s.until('200', async () => (await scaleText(s.page)) === '200 %');
            await menu(s.page);
            const r = await s.page.evaluate(() => {
                const rgb = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); return m ? m[1].split(/[ ,\/]+/).filter(Boolean).slice(0, 3).map(Number) : null; };
                const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
                const probe = document.createElement('div'); probe.style.background = 'var(--pg-head-bg)'; document.body.append(probe);
                const bg = rgb(getComputedStyle(probe).backgroundColor); probe.remove();
                const up = document.getElementById('pg-scale-up'); const cs = getComputedStyle(up);
                const fg = rgb(cs.color); const o = Number(cs.opacity);
                const mixed = fg.map((v, i) => v * o + bg[i] * (1 - o));
                const [a, c] = [lum(mixed), lum(bg)].sort((x, y) => y - x);
                const down = getComputedStyle(document.getElementById('pg-scale-down'));
                return { ratio: (a + 0.05) / (c + 0.05), disabled: up.disabled, border: cs.borderTopWidth, fill: down.backgroundColor, dborder: down.borderTopStyle };
            });
            await s.page.locator('#pg-scale-up').isDisabled();
            assert.ok(r.ratio >= 3, `${style}: disabled button ${r.ratio.toFixed(2)}:1`);
            assert.ok(parseFloat(r.border) >= 1 && r.dborder !== 'none' && r.fill !== 'rgba(0, 0, 0, 0)', `${style}: a button has an outline and a fill ${JSON.stringify(r)}`);
            await s.context.close(); b.pages.remove(pg.id);
        }
    });
});
