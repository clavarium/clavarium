/* THE STARSHIP (lcars) CHROME, in a real browser: a thin bar with no decoration, a slim tab column, more room for the frame.
 *   1. Top bar at most 48 px high at 2560x720 (and at every size >= 700 px wide), one line, a 44 px gear.
 *   2. No decoration without information: no colour segments under the bar, no numbered code strip on the frame.
 *   3. Tabs: at most 220 px wide column at 2560x720, every tab 44 px high, long names cut by an ellipsis.
 *   4. The texts of the bar read at 4.5:1 at least.
 * CLAVARIUM_SHOTS: where the pictures and starship-chrome.json are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const SIZES = [[2560, 720], [1100, 800], [844, 390], [390, 844]];
const TABS = [['a', 'Home'], ['b', 'assistant-garden-x'], ['c', 'main-kitchen-demo'], ['d', 'workshop'], ['e', 'Greenhouse'], ['f', 'assistant-garage-os']];
const tile = '<div data-c="stat" data-label="Now" data-value="18:25"></div><div data-c="gauge" data-value="59" data-unit="%" data-label="Battery"></div><div data-c="chart" data-label="CPU"></div>';

const measure = (page) => page.evaluate(() => {
    const r = (q) => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return getComputedStyle(e).display === 'none' || !b.width ? null : b; };
    const head = r('#pg-head'), tabs = r('#pg-tabs'), stage = r('#pg-stage'), frame = r('.pg-frame'), gear = r('#pg-menu-btn');
    const beside = Boolean(tabs && stage && tabs.right <= stage.left + 1);
    const before = getComputedStyle(document.querySelector('.pg-frame'), '::before');
    const deco = getComputedStyle(document.querySelector('.pg-deco-a'));
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const under = (e) => { const L = []; for (let n = e; n; n = n.parentElement) L.push(rgba(getComputedStyle(n).backgroundColor)); let o = [255, 255, 255]; for (const [R, G, B, A] of L.reverse()) o = [R * A + o[0] * (1 - A), G * A + o[1] * (1 - A), B * A + o[2] * (1 - A)]; return o; };
    const lum = ([R, G, B]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(R) + 0.7152 * f(G) + 0.0722 * f(B); };
    const ratio = (e) => { const bg = under(e); const [R, G, B, A] = rgba(getComputedStyle(e).color); const fg = [R * A + bg[0] * (1 - A), G * A + bg[1] * (1 - A), B * A + bg[2] * (1 - A)]; const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x); return Math.round(100 * (hi + 0.05) / (lo + 0.05)) / 100; };
    const contrast = [...document.querySelectorAll('#pg-title, #pg-status, #pg-clock, #pg-public, #pg-tabs button')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => ({ what: e.id || `tab ${e.textContent}`, ratio: ratio(e) }));
    const tabBtns = [...document.querySelectorAll('#pg-tabs button')].map((e) => e.getBoundingClientRect());
    const longTab = [...document.querySelectorAll('#pg-tabs button')].find((e) => /assistant-garden-x/.test(e.textContent));
    const label = longTab?.querySelector('span') ?? longTab;
    return {
        vw: innerWidth, vh: innerHeight, head: Math.round(head.height), gear: gear ? [Math.round(gear.width), Math.round(gear.height)] : null,
        tabsBeside: beside, tabsWidth: beside ? Math.round(tabs.width) : 0, tabMinH: Math.round(Math.min(...tabBtns.map((b) => b.height))),
        frame: frame ? [Math.round(frame.width), Math.round(frame.height)] : null, frameShare: Math.round(100 * frame.width * frame.height / (innerWidth * innerHeight)),
        codeStrip: before.display !== 'none' && before.content !== 'none', decoA: deco.display !== 'none', contrast,
        ellipsis: label ? { over: label.scrollWidth > label.clientWidth, css: getComputedStyle(label).textOverflow, fits: longTab.scrollWidth <= longTab.clientWidth + 1 } : null,
    };
});

test('starship chrome: thin bar, no decoration, slim tabs', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { showScrollbars: true });
    const convs = [];
    for (const [id] of TABS) convs.push(await b.conversation(`sc-${id}-${Math.random().toString(36).slice(2, 6)}`));
    const p = await b.makePage({ template: 'tabs', style: 'lcars', access: 'none', title: 'Contrôle bureau', on: convs });
    for (let i = 0; i < TABS.length; i++) assert.equal((await b.send(convs[i], { page: p.id, name: TABS[i][1], html: `<body style="padding:.6rem"><h1 style="margin:0">${TABS[i][1]}</h1>${tile}</body>` })).status, 'shown');
    const all = [];
    for (const [w, h] of SIZES) {
        const s = await b.screen({ width: w, height: h, touch: true });
        await s.page.goto(p.url);
        await s.until('tabs', async () => (await s.page.locator('#pg-tabs button').count()) === TABS.length);
        await s.until('frame', async () => (await s.page.locator('.pg-frame iframe').count()) >= 1);
        await wait(900);
        all.push({ size: `${w}x${h}`, ...await measure(s.page) });
        if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await s.page.screenshot({ path: join(SHOTS, `starship-${w}x${h}.png`) }); }
        await s.context.close();
    }
    if (SHOTS) writeFileSync(join(SHOTS, 'starship-chrome.json'), JSON.stringify(all, null, 1));

    await t.test('1. the bar is at most 48 px high, the gear is 44 px', () => {
        assert.deepEqual(all.filter((m) => m.head > 48).map((m) => `${m.size}: bar ${m.head} px`), []);
        assert.deepEqual(all.filter((m) => !m.gear || m.gear[0] < 44 || m.gear[1] < 44).map((m) => `${m.size}: gear ${m.gear}`), []);
    });
    await t.test('2. no decoration without information above the frame', () => {
        assert.deepEqual(all.filter((m) => m.codeStrip || m.decoA).map((m) => `${m.size}: codeStrip ${m.codeStrip} segments ${m.decoA}`), []);
    });
    await t.test('3. tabs: column <= 220 px at 2560x720, every tab >= 44 px high, long names cut cleanly', () => {
        const wide = all.find((m) => m.size === '2560x720');
        assert.ok(wide.tabsBeside && wide.tabsWidth <= 220, `column ${wide.tabsWidth} px`);
        assert.deepEqual(all.filter((m) => m.tabMinH < 44).map((m) => `${m.size}: tab ${m.tabMinH} px high`), []);
        assert.deepEqual(all.filter((m) => m.tabsBeside && m.ellipsis && !m.ellipsis.fits).map((m) => `${m.size}: a tab overflows`), []);
    });
    await t.test('4. contrast of the bar texts >= 4.5:1', () => {
        assert.deepEqual(all.flatMap((m) => m.contrast.filter((c) => c.ratio < 4.5).map((c) => `${m.size}: ${c.what} ${c.ratio}`)), []);
    });
});
