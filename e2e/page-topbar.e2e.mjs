/* THE TOP BAR of the interactive display (header + tabs), in a real browser: how much room it takes, in the four styles at four
 * sizes, and how it behaves.
 *   1. Height: at most 64 px on a low screen (one line), at most 12 % of the height everywhere; the part outside the frame at most
 *      25 % at 844x390. Same method as the study: header + the tab row when it sits above the frame (tabs beside count 0).
 *   2. One line: the title is never cut in the middle of a word (one line, ellipsis), the time shows once, no decoration without
 *      information (codes, the function name, an empty bottom bar), tabs beside the frame as soon as the width allows.
 *   3. A public screen says so with a small pill in the header, never a banner.
 *   4. The size (- / 100 % / +) and "Hide bar" live in a small settings menu, reachable by keyboard.
 *   5. "Hide bar" hides the whole bar; a tap on the handle, or Escape, brings it back; kept on this device.
 *   6. No target under 44 px on a touch screen.
 * CLAVARIUM_SHOTS: where the pictures and measures.json are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const STYLES = [['plain', 'sober'], ['starship', 'lcars'], ['multifunction', 'cyan'], ['cockpit', 'cockpit']];
const SIZES = [[390, 844], [844, 390], [1100, 800], [2560, 720]];
const TABS = [['maison', 'Maison'], ['cuisine', 'Cuisine'], ['energie', 'Energie']];
const tile = '<div data-c="stat" data-label="Now" data-value="18:25"></div><div data-c="gauge" data-value="59" data-unit="%" data-label="Battery"></div><div data-c="stat" data-label="Power" data-value="12358" data-unit="W"></div><div data-c="chart" data-label="CPU"></div>';
const doc = (name) => `<body style="padding:.6rem"><h1 style="margin:0">${name}</h1>${tile}</body>`;

/* What the bar takes, in CSS px, read from the boxes as drawn. */
const measure = (page) => page.evaluate(() => {
    const box = (q) => { const e = document.querySelector(q); if (!e) return null; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 ? null : r; };
    const head = box('#pg-head'), tabs = box('#pg-tabs'), stage = box('#pg-stage'), frame = box('.pg-frame'), pub = box('#pg-public');
    const tabsAbove = tabs && stage && tabs.bottom <= stage.top + 1;
    /* a tab row that shares its line with the header counts once: the larger of the two */
    const sameLine = tabsAbove && head && Math.abs(tabs.top - head.top) < 4;
    /* a bar is what sits above the frame: in landscape the head is a block at the bottom left and costs no height */
    const headOnTop = Boolean(head && stage && head.top < stage.top - 1);
    const bar = (headOnTop ? head.height : 0) + (tabsAbove && !sameLine ? tabs.height : 0);
    const title = document.getElementById('pg-title'); const tcs = getComputedStyle(title);
    const lineH = parseFloat(tcs.lineHeight) || parseFloat(tcs.fontSize) * 1.3;
    const small = [...document.querySelectorAll('#pg-head button, #pg-tabs button, #pg-bar-show')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && (r.height < 43.5 || r.width < 43.5); }).map((e) => `${e.id || e.dataset.id} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
    const headText = head ? head.width && document.getElementById('pg-head').innerText : '';
    /* contrast of the bar's texts against what they sit on (colours resolved by a canvas, layers composited from the page down) */
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const under = (e) => { const layers = []; for (let n = e; n; n = n.parentElement) layers.push(rgba(getComputedStyle(n).backgroundColor)); let out = [255, 255, 255]; for (const [r, g, b, a] of layers.reverse()) out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)]; return out; };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const ratio = (e) => { const bg = under(e); const [r, g, b, a] = rgba(getComputedStyle(e).color); const fg = [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)]; const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x); return Math.round(100 * (hi + 0.05) / (lo + 0.05)) / 100; };
    const contrast = [...document.querySelectorAll('#pg-title, #pg-status, #pg-clock, #pg-public, #pg-tabs button, #pg-menu-btn')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => ({ what: e.id || `tab ${e.dataset.on === 'true' ? 'on' : 'off'} ${e.textContent}`, ratio: ratio(e) }));
    return {
        contrast, vw: innerWidth, vh: innerHeight, bar: Math.round(bar), head: Math.round(head?.height ?? 0), tabsRow: tabsAbove && !sameLine ? Math.round(tabs.height) : 0,
        tabsBeside: Boolean(tabs && stage && tabs.right <= stage.left + 1 && tabs.left < stage.left), outer: Math.round(stage?.top ?? 0), headOnTop, fw: Math.round(frame?.width ?? 0),
        frame: Math.round(frame?.height ?? 0), outside: Math.round(100 - 100 * (frame?.height ?? 0) / innerHeight), pub: pub ? { w: Math.round(pub.width), h: Math.round(pub.height), inHead: head && pub.top >= head.top - 1 && pub.bottom <= head.bottom + 1 } : null,
        titleOneLine: title.getBoundingClientRect().height < lineH * 1.5, titleNoBreak: tcs.whiteSpace === 'nowrap' && tcs.textOverflow === 'ellipsis' && tcs.overflowWrap !== 'anywhere', titleText: title.textContent,
        times: (headText.match(/\b\d{1,2}:\d{2}\b/g) ?? []).length, headText: headText.replace(/\s+/g, ' ').trim(),
        decor: { brand: Boolean(document.getElementById('pg-brand')), codes: /\b\d\d-\d{6}\b/.test(document.body.innerText), name: /interactive display/i.test(document.body.innerText) },
        signalShown: (box('#pg-signal')?.height ?? 0) > 2, small,
    };
});

const shotTo = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, name) }); } };
const start = async (b, { style, access = 'none', title, tabs = TABS } = {}) => {
    const convs = [];
    for (const [id] of tabs) convs.push(await b.conversation(`tb-${id}-${Math.random().toString(36).slice(2, 6)}`));
    const p = await b.makePage({ template: 'tabs', style, access, title, on: convs });
    for (let i = 0; i < tabs.length; i++) await b.send(convs[i], { page: p.id, name: tabs[i][1], html: doc(tabs[i][1]) });
    return { p, convs };
};
const open = async (b, url, width, height, touch = true) => {
    const s = await b.screen({ width, height, touch });
    await s.page.goto(url);
    await s.until('tabs drawn', async () => (await s.page.locator('#pg-tabs button').count()) === TABS.length);
    await s.until('frame drawn', async () => (await s.page.locator('.pg-frame iframe').count()) >= 1);
    await wait(900);
    return s;
};

test('the top bar: room, one line, pill, settings menu, hide and bring back', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { showScrollbars: true });
    const all = [];

    for (const [label, style] of STYLES) {
        const { p } = await start(b, { style, title: `House ${label}` });
        for (const [w, h] of SIZES) {
            const s = await open(b, p.url, w, h);
            const m = { style: label, size: `${w}x${h}`, ...await measure(s.page) };
            all.push(m);
            if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await s.page.screenshot({ path: join(SHOTS, `topbar-${label}-${w}x${h}.png`) }); }
            await s.context.close();
        }
    }
    if (SHOTS) writeFileSync(join(SHOTS, 'measures.json'), JSON.stringify(all, null, 1));

    await t.test('1. height: <= 64 px on a low screen, <= 12 % everywhere, outside the frame <= 25 % at 844x390', () => {
        const bad = [];
        for (const m of all) {
            if (m.vh <= 500 && m.bar > 64) bad.push(`${m.style} ${m.size}: bar ${m.bar} px > 64`);
            if (m.bar > 0.12 * m.vh) bad.push(`${m.style} ${m.size}: bar ${m.bar} px = ${Math.round(100 * m.bar / m.vh)} % > 12 %`);
            if (m.size === '844x390' && m.outside > 25) bad.push(`${m.style} ${m.size}: outside the frame ${m.outside} % > 25 %`);
        }
        assert.deepEqual(bad, []);
    });

    await t.test('2. one line, title never cut mid-word, time once, no decoration without information, tabs beside the frame when wide', () => {
        const bad = [];
        for (const m of all) {
            const at = `${m.style} ${m.size}`;
            if (m.headOnTop && (!m.titleOneLine || !m.titleNoBreak)) bad.push(`${at}: the title wraps or is not cut by an ellipsis`);
            if (m.times !== 1) bad.push(`${at}: the time shows ${m.times} times in "${m.headText}"`);
            if (m.decor.brand || m.decor.codes || m.decor.name) bad.push(`${at}: decoration ${JSON.stringify(m.decor)}`);
            if (m.signalShown) bad.push(`${at}: an empty bottom bar is drawn`);
            /* a column beside the frame: landscape and at least 1100 x 500, or portrait and at least 700 wide; otherwise a row or a list */
            const column = m.vw > m.vh ? m.vw >= 1100 && m.vh >= 500 : m.vw >= 700;
            if (column && !m.tabsBeside) bad.push(`${at}: the tabs are not beside the frame`);
            if (!column && m.tabsBeside) bad.push(`${at}: the tabs are beside the frame on a small screen`);
        }
        assert.deepEqual(bad, []);
    });

    await t.test('3. a public screen: a small pill in the header, no banner; a private one has none', async () => {
        const bad = [];
        for (const m of all) {
            if (!m.pub) { bad.push(`${m.style} ${m.size}: no pill`); continue; }
            if (!m.pub.inHead) bad.push(`${m.style} ${m.size}: the pill is not in the header`);
            if (m.pub.h > 40 || m.pub.w > 0.3 * m.vw + 40) bad.push(`${m.style} ${m.size}: the pill is ${m.pub.w}x${m.pub.h}`);
        }
        assert.deepEqual(bad, []);
        const { p } = await start(b, { style: 'sober', access: 'account' });
        const s = await b.screen({ width: 1100, height: 800, touch: false });
        await s.page.goto(p.url);
        await wait(600);
        assert.equal(await s.page.locator('#pg-public').isVisible(), false);
        assert.equal(await s.page.locator('#pg-public').getAttribute('aria-label'), null, 'hidden, nothing to say');
        await s.context.close();
    });

    await t.test('3b. contrast of the bar\'s texts is at least 4.5:1 in every style', () => {
        const bad = all.flatMap((m) => m.contrast.filter((c) => c.ratio < 4.5).map((c) => `${m.style} ${m.size}: ${c.what} ${c.ratio}:1`));
        assert.deepEqual([...new Set(bad.map((x) => x.replace(/ \d+x\d+:/, ':')))], []);
    });

    await t.test('4. no target under 44 px on a touch screen (bar, tabs, menu)', () => {
        assert.deepEqual(all.flatMap((m) => m.small.map((x) => `${m.style} ${m.size}: ${x}`)), []);
    });

    await t.test('5. the size and "Hide bar" sit in a menu: closed at first, keyboard, Escape, 44 px', async () => {
        const { p } = await start(b, { style: 'sober', title: 'Kitchen' });
        const s = await open(b, p.url, 844, 390);
        const page = s.page;
        assert.equal(await page.locator('#pg-scale-up').isVisible(), false, 'the size buttons are folded away');
        assert.equal(await page.locator('#pg-menu-btn').getAttribute('aria-expanded'), 'false');
        assert.ok((await page.locator('#pg-menu-btn').getAttribute('aria-label')).length > 0, 'the button is named');
        await page.locator('#pg-menu-btn').focus();
        await page.keyboard.press('Enter');
        await s.until('menu open', () => page.locator('#pg-scale-up').isVisible());
        assert.equal(await page.locator('#pg-menu-btn').getAttribute('aria-expanded'), 'true');
        await shotTo(page, 'menu-open-plain-844x390.png');
        const sizes = await page.evaluate(() => [...document.querySelectorAll('#pg-menu button')].map((e) => Math.round(Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height))));
        assert.ok(sizes.length >= 4 && sizes.every((n) => n >= 44), `menu buttons ${sizes}`);
        await page.locator('#pg-scale-up').focus();
        await page.keyboard.press('Enter');
        await s.until('scale 110', async () => (await page.locator('#pg-scale-reset').innerText()).includes('110'));
        await page.keyboard.press('Escape');
        await s.until('menu closed', async () => !(await page.locator('#pg-scale-up').isVisible()));
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'pg-menu-btn', 'focus returns to the button');
        await page.locator('#pg-menu-btn').click();
        await page.locator('#pg-scale-reset').click();
        await s.until('scale back', async () => (await page.locator('#pg-scale-reset').innerText()).includes('100'));
        await s.context.close();
    });

    await t.test('6. hide bar: the whole bar goes, a tap on the handle or Escape brings it back, kept on this device, never the AI\'s', async () => {
        const { p, convs } = await start(b, { style: 'lcars', title: 'Wall' });
        const s = await open(b, p.url, 1100, 800);
        const page = s.page;
        const before = await measure(page);
        await page.locator('#pg-menu-btn').click();
        await page.locator('#pg-fullscreen').click();
        await s.until('bar hidden', async () => !(await page.locator('#pg-head').isVisible()));
        assert.equal(await page.locator('#pg-tabs').isVisible(), false, 'the tabs go too');
        assert.equal(await page.locator('#pg-public').isVisible(), false);
        const hid = await measure(page);
        await shotTo(page, 'bar-hidden-starship-1100x800.png');
        assert.ok(hid.frame * hid.fw > before.frame * before.fw + 2000, `the frame grows: ${before.fw}x${before.frame} -> ${hid.fw}x${hid.frame}`);
        assert.equal(await page.locator('#pg-bar-show').isVisible(), true, 'a handle is visible');
        assert.ok((await page.locator('#pg-bar-show').getAttribute('aria-label')).length > 0);
        assert.equal(await page.evaluate(() => localStorage.getItem('clavarium-page-bar')), 'hidden');
        await page.reload();
        await s.until('still hidden after a reload', async () => (await page.locator('.pg-frame iframe').count()) >= 1);
        await wait(600);
        assert.equal(await page.locator('#pg-head').isVisible(), false, 'kept on this device');
        await page.keyboard.press('Escape');
        await s.until('bar back by Escape', () => page.locator('#pg-head').isVisible());
        assert.equal(await page.locator('#pg-tabs').isVisible(), true);
        assert.equal(await page.evaluate(() => localStorage.getItem('clavarium-page-bar')), null, 'shown: nothing kept');
        /* by a touch on the handle */
        await page.locator('#pg-menu-btn').click();
        await page.locator('#pg-fullscreen').click();
        await s.until('hidden again', async () => !(await page.locator('#pg-head').isVisible()));
        await page.locator('#pg-bar-show').tap();
        await s.until('bar back by a tap', () => page.locator('#pg-head').isVisible());
        /* the AI cannot hide it: nothing in the page tools speaks of it, and a frame's message does not */
        const out = await b.send(convs[0], { page: p.id, name: 'Maison', html: '<script>parent.postMessage({bar:"hide"},"*")</script><p>x</p>' });
        assert.ok(out);
        await wait(800);
        assert.equal(await page.locator('#pg-head').isVisible(), true, 'a frame cannot hide the bar');
        await s.context.close();
    });

    await t.test('7. many tabs: the row (phone) and the column (beside the frame) scroll, fade where they go on, keep 44 px targets and the height of the bar', async () => {
        const eight = [['a', 'Living room'], ['b', 'Kitchen'], ['c', 'Garden'], ['d', 'Workshop'], ['e', 'Energy'], ['f', 'Garage'], ['g', 'Attic'], ['h', 'Cellar'], ['i', 'Study'], ['j', 'Loft'], ['k', 'Porch'], ['l', 'Pool']];
        const four = [['a', 'Living room one'], ['b', 'Kitchen and pantry'], ['c', 'Garden shed'], ['d', 'Workshop bench']];
        for (const [w, h, wide, many] of [[390, 844, false, four], [1100, 520, true, eight]]) {
            const { p } = await start(b, { style: 'lcars', title: `Many ${w}`, tabs: many });
            const s = await b.screen({ width: w, height: h, touch: true });
            await s.page.goto(p.url);
            await s.until('eight tabs', async () => (await s.page.locator('#pg-tabs button').count()) === many.length);
            await s.until('frame drawn', async () => (await s.page.locator('.pg-frame iframe').count()) >= 1);
            await wait(700);
            const m = await measure(s.page);
            const r = await s.page.evaluate(() => { const t = document.getElementById('pg-tabs'); return { over: t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1, end: t.dataset.end, start: t.dataset.start, min: Math.min(...[...t.children].map((c) => Math.round(Math.min(c.getBoundingClientRect().height, c.getBoundingClientRect().width)))) }; });
            assert.equal(r.over, true, `${w}x${h}: the tabs overflow`);
            assert.equal(r.end, 'true', `${w}x${h}: the end fades`);
            assert.equal(r.start, 'false');
            assert.ok(r.min >= 44, `${w}x${h}: a tab is ${r.min} px`);
            assert.ok(m.bar <= (wide ? 46 : 90) && m.bar <= 0.12 * h, `${w}x${h}: the bar stays ${m.bar} px`);
            assert.equal(m.tabsBeside, wide);
            await shotTo(s.page, `many-tabs-${w}x${h}.png`);
            /* the keyboard reaches the last one and it comes into view */
            await s.page.locator('#pg-tabs button').first().focus();
            for (let i = 0; i < many.length - 1; i++) await s.page.keyboard.press('ArrowDown');
            await wait(400);
            const last = await s.page.evaluate(() => { const t = document.getElementById('pg-tabs'); const b = document.activeElement.getBoundingClientRect(); const r = t.getBoundingClientRect(); return { id: document.activeElement.dataset.id, b: [b.left, b.right, b.top, b.bottom], r: [r.left, r.right, r.top, r.bottom], inside: b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1 }; });
            assert.equal(last.id, `f${many.length}`);
            assert.equal(last.inside, true, `${w}x${h}: the focused tab is in view ${JSON.stringify(last)}`);
            await s.context.close();
        }
    });
});
