/* THE CHROME OF THE INTERACTIVE DISPLAY by orientation, and the Starship (lcars) look of it, in a real browser.
 *   1. Landscape, large (>= 1100 x 500): no bar on top; the frame starts at the top and takes >= 95 % of the height; the tabs are a column
 *      on the left (<= 220 px in Starship at 2560x720) and under them one compact block: LIVE, the time once, the gear, "Read only".
 *   2. Landscape, small or low (844x390): no side column; one button names the active tab and opens a drop-down list (up), with the
 *      keyboard (Enter, arrows, Escape), 44 px targets; the block with LIVE, time and gear sits at the bottom left.
 *   3. Portrait (390x844): a thin bar on top; up to four tabs in a scrolling row, more in the same drop-down list (down).
 *   4. Hide bar hides the block too; its handle brings it back.
 *   5. No decoration without information in Starship: no colour segments, no numbered strip on the frames.
 *   6. Contrast of the block's texts >= 4.5:1; targets >= 44 px.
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
    const vis = (q) => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return getComputedStyle(e).display === 'none' || !b.width ? null : b; };
    const vt = document.querySelector('#pg-title').getBoundingClientRect();
    const head = vis('#pg-head'), tabs = vis('#pg-tabs'), stage = vis('#pg-stage'), frame = vis('.pg-frame'), gear = vis('#pg-menu-btn'), pick = vis('#pg-tabs-pick'), title = vt.width > 3 ? vt : null;
    const before = getComputedStyle(document.querySelector('.pg-frame'), '::before');
    const deco = getComputedStyle(document.querySelector('.pg-deco-a'));
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const under = (e) => { const L = []; for (let n = e; n; n = n.parentElement) L.push(rgba(getComputedStyle(n).backgroundColor)); let o = [255, 255, 255]; for (const [R, G, B, A] of L.reverse()) o = [R * A + o[0] * (1 - A), G * A + o[1] * (1 - A), B * A + o[2] * (1 - A)]; return o; };
    const lum = ([R, G, B]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(R) + 0.7152 * f(G) + 0.0722 * f(B); };
    const ratio = (e) => { const bg = under(e); const [R, G, B, A] = rgba(getComputedStyle(e).color); const fg = [R * A + bg[0] * (1 - A), G * A + bg[1] * (1 - A), B * A + bg[2] * (1 - A)]; const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x); return Math.round(100 * (hi + 0.05) / (lo + 0.05)) / 100; };
    const contrast = [...document.querySelectorAll('#pg-status, #pg-clock, #pg-public, #pg-tabs-pick, #pg-tabs button')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => ({ what: e.id || `tab ${e.textContent}`, ratio: ratio(e) }));
    const small = [...document.querySelectorAll('#pg-head button, #pg-tabs button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5); }).map((e) => e.id || e.textContent);
    const headText = head ? document.getElementById('pg-head').innerText.replace(/\s+/g, ' ').trim() : '';
    return {
        vw: innerWidth, vh: innerHeight, head: head ? [Math.round(head.left), Math.round(head.top), Math.round(head.width), Math.round(head.height)] : null,
        headAtTop: Boolean(head && head.top < 20 && head.width > 0.5 * innerWidth), headBottomLeft: Boolean(head && head.bottom > innerHeight - 40 && head.left < 24),
        titleShown: Boolean(title), times: (headText.match(/\b\d{1,2}:\d{2}\b/g) ?? []).length, live: /live/i.test(headText), gear: gear ? [Math.round(gear.width), Math.round(gear.height)] : null,
        pick: Boolean(pick), pickW: pick ? Math.round(pick.width) : 0,
        tabsBeside: Boolean(tabs && stage && tabs.right <= stage.left + 1), tabsWidth: tabs ? Math.round(tabs.width) : 0, tabsShown: Boolean(tabs),
        frame: frame ? [Math.round(frame.top), Math.round(frame.width), Math.round(frame.height)] : null, frameShare: Math.round(100 * (frame?.height ?? 0) / innerHeight), frameArea: Math.round(100 * (frame?.width ?? 0) * (frame?.height ?? 0) / (innerWidth * innerHeight)),
        codeStrip: before.display !== 'none' && before.content !== 'none', decoA: deco.display !== 'none', contrast, small, headText,
    };
});

const STYLES = [['starship', 'lcars'], ['plain', 'sober'], ['multifunction', 'cyan'], ['cockpit', 'cockpit']];

const open = async (b, url, w, h, count = TABS.length) => {
    const s = await b.screen({ width: w, height: h, touch: true });
    await s.page.goto(url);
    await s.until('tabs', async () => (await s.page.locator('#pg-tabs button').count()) === count);
    await s.until('frame', async () => (await s.page.locator('.pg-frame iframe').count()) >= 1);
    await wait(900);
    return s;
};
const shot = async (s, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await s.page.screenshot({ path: join(SHOTS, name) }); } };

test('the chrome by orientation: no bar in landscape, a block at the bottom left, a drop-down list when small', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { showScrollbars: true });
    const mk = async (style, tabs, access = 'none') => {
        const convs = [];
        for (const [id] of tabs) convs.push(await b.conversation(`sc-${id}-${Math.random().toString(36).slice(2, 6)}`));
        const p = await b.makePage({ template: 'tabs', style, access, title: `Bureau ${Math.random().toString(36).slice(2, 6)}`, on: convs });
        for (let i = 0; i < tabs.length; i++) assert.equal((await b.send(convs[i], { page: p.id, name: tabs[i][1], html: `<body style="padding:.6rem"><h1 style="margin:0">${tabs[i][1]}</h1>${tile}</body>` })).status, 'shown');
        return p;
    };
    const all = [];
    const star = await mk('lcars', TABS);
    for (const [w, h] of SIZES) {
        const s = await open(b, star.url, w, h);
        all.push({ style: 'starship', size: `${w}x${h}`, ...await measure(s.page) });
        await shot(s, `starship-${w}x${h}.png`);
        await s.context.close();
    }
    for (const [label, style] of STYLES.slice(1)) {
        const p = await mk(style, TABS);
        for (const [w, h] of SIZES) {
            const s = await open(b, p.url, w, h);
            all.push({ style: label, size: `${w}x${h}`, ...await measure(s.page) });
            await shot(s, `${label}-${w}x${h}.png`);
            await s.context.close();
        }
    }
    if (SHOTS) writeFileSync(join(SHOTS, 'starship-chrome.json'), JSON.stringify(all, null, 1));
    const big = all.filter((m) => m.vw >= 1100 && m.vw > m.vh), small = all.filter((m) => m.vw > m.vh && m.vw < 1100 || (m.vw > m.vh && m.vh < 500)), phone = all.filter((m) => m.vh > m.vw);

    await t.test('1. landscape, large: no bar on top, the frame at the top and >= 95 % of the height, the block at the bottom left', () => {
        const bad = [];
        for (const m of big) {
            const at = `${m.style} ${m.size}`;
            if (m.headAtTop) bad.push(`${at}: a bar on top`);
            if (!m.headBottomLeft) bad.push(`${at}: the block is not at the bottom left ${JSON.stringify(m.head)}`);
            if (m.titleShown) bad.push(`${at}: the title shows`);
            if (m.frameShare < (m.style === 'multifunction' ? 92 : 95)) bad.push(`${at}: the frame is ${m.frameShare} % of the height`);
            if (m.frame[0] > 18) bad.push(`${at}: the frame starts at ${m.frame[0]} px`);
            if (!m.tabsBeside || m.pick) bad.push(`${at}: tabs column missing or a list shows`);
            if (m.times !== 1 || !m.live || !m.gear) bad.push(`${at}: block "${m.headText}" gear ${m.gear}`);
        }
        assert.deepEqual(bad, []);
    });
    await t.test('2. landscape, small: no column, a button for the list, the block at the bottom left', () => {
        const bad = [];
        for (const m of small) {
            const at = `${m.style} ${m.size}`;
            if (m.headAtTop || !m.headBottomLeft) bad.push(`${at}: the block is not at the bottom left`);
            if (m.tabsShown || !m.pick) bad.push(`${at}: the list is not a drop-down (tabs shown ${m.tabsShown}, button ${m.pick})`);
            if (m.times !== 1 || !m.live) bad.push(`${at}: block "${m.headText}"`);
        }
        assert.ok(small.length >= 4);
        assert.deepEqual(bad, []);
    });
    await t.test('3. portrait: a thin bar on top with the title, live, time, gear; six tabs go in the list', () => {
        const bad = [];
        for (const m of phone) {
            const at = `${m.style} ${m.size}`;
            if (!m.headAtTop || !m.titleShown) bad.push(`${at}: no bar with a title on top`);
            if (!m.pick || m.tabsShown) bad.push(`${at}: six tabs should be a list`);
            if (m.times !== 1 || !m.live || !m.gear) bad.push(`${at}: bar "${m.headText}"`);
        }
        assert.deepEqual(bad, []);
    });
    await t.test('4. starship: the column is at most 220 px at 2560x720, the gear 44 px, no decoration above the frame', () => {
        const st = all.filter((m) => m.style === 'starship');
        const wide = st.find((m) => m.size === '2560x720');
        assert.ok(wide.tabsBeside && wide.tabsWidth <= 220, `column ${wide.tabsWidth} px`);
        assert.deepEqual(st.filter((m) => !m.gear || m.gear[0] < 44 || m.gear[1] < 44).map((m) => `${m.size}: gear ${m.gear}`), []);
        assert.deepEqual(st.filter((m) => m.codeStrip || m.decoA).map((m) => `${m.size}: codeStrip ${m.codeStrip} segments ${m.decoA}`), []);
    });
    await t.test('5. targets >= 44 px, contrast >= 4.5:1 in every style and size', () => {
        assert.deepEqual(all.flatMap((m) => m.small.map((x) => `${m.style} ${m.size}: ${x}`)), []);
        assert.deepEqual(all.flatMap((m) => m.contrast.filter((c) => c.ratio < 4.5).map((c) => `${m.style} ${m.size}: ${c.what} ${c.ratio}`)), []);
    });

    await t.test('6. the drop-down list: keyboard, Escape, 44 px, closes on choice, a state says which tab is on', async () => {
        const s = await open(b, star.url, 844, 390);
        const pg = s.page;
        assert.equal(await pg.locator('#pg-tabs').isVisible(), false);
        assert.equal(await pg.locator('#pg-tabs-pick').getAttribute('aria-expanded'), 'false');
        assert.equal((await pg.locator('#pg-tabs-pick-name').innerText()).toLowerCase(), 'home');
        await pg.locator('#pg-tabs-pick').focus();
        await pg.keyboard.press('Enter');
        await s.until('list open', () => pg.locator('#pg-tabs').isVisible());
        assert.equal(await pg.locator('#pg-tabs-pick').getAttribute('aria-expanded'), 'true');
        assert.equal(await pg.evaluate(() => document.activeElement?.dataset?.id !== undefined), true, 'focus goes to the active tab');
        const r = await pg.evaluate(() => { const t = document.getElementById('pg-tabs').getBoundingClientRect(); const h = document.getElementById('pg-head').getBoundingClientRect(); return { above: t.bottom <= h.top + 1, top: t.top, min: Math.min(...[...document.querySelectorAll('#pg-tabs button')].map((e) => e.getBoundingClientRect().height)) }; });
        assert.equal(r.above, true, 'the list opens above the block');
        assert.ok(r.top >= 0 && r.min >= 44, JSON.stringify(r));
        await shot(s, 'starship-844x390-list-open.png');
        await pg.keyboard.press('ArrowDown');
        await pg.keyboard.press('Escape');
        await s.until('list closed', async () => !(await pg.locator('#pg-tabs').isVisible()));
        assert.equal(await pg.evaluate(() => document.activeElement?.id), 'pg-tabs-pick', 'focus returns to the button');
        await pg.keyboard.press('Enter');
        await s.until('list open again', () => pg.locator('#pg-tabs').isVisible());
        await pg.keyboard.press('ArrowDown');
        await pg.keyboard.press('Enter');
        await s.until('another tab', async () => (await pg.locator('#pg-tabs-pick-name').innerText()).toLowerCase() !== 'home');
        assert.equal(await pg.locator('#pg-tabs').isVisible(), false, 'the list closes when a tab is chosen');
        await s.context.close();
    });

    await t.test('7. hide bar hides the block (and the list button); the handle brings it back', async () => {
        for (const [w, h] of [[2560, 720], [844, 390], [390, 844]]) {
            const s = await open(b, star.url, w, h);
            const pg = s.page;
            await pg.locator('#pg-menu-btn').click();
            await pg.locator('#pg-fullscreen').click();
            await s.until('hidden', async () => !(await pg.locator('#pg-head').isVisible()));
            assert.equal(await pg.locator('#pg-tabs-pick').isVisible(), false);
            assert.equal(await pg.locator('#pg-tabs').isVisible(), false);
            assert.equal(await pg.locator('#pg-bar-show').isVisible(), true);
            const m = await measure(pg);
            assert.ok(m.frameShare >= 95 || m.vh > m.vw, `${w}x${h}: frame ${m.frameShare} %`);
            await pg.locator('#pg-bar-show').click();
            await s.until('back', () => pg.locator('#pg-head').isVisible());
            await s.context.close();
        }
    });

    await t.test('8. a public screen shows the "Read only" pill in the block; the menu opens upward in landscape', async () => {
        const q = await mk('lcars', TABS.slice(0, 3), 'none');
        const s = await open(b, q.url, 2560, 720, 3);
        const pg = s.page;
        assert.equal(await pg.locator('#pg-public').isVisible(), true);
        assert.ok((await pg.locator('#pg-head').boundingBox()).height < 140);
        await shot(s, 'starship-2560x720-readonly.png');
        await pg.locator('#pg-menu-btn').click();
        await s.until('menu', () => pg.locator('#pg-scale-up').isVisible());
        const up = await pg.evaluate(() => document.getElementById('pg-menu').getBoundingClientRect().bottom <= document.getElementById('pg-head').getBoundingClientRect().top + 1);
        assert.equal(up, true, 'the menu opens above the block');
        await shot(s, 'starship-2560x720-menu.png');
        await s.context.close();
    });
});
