/* THE COMPONENTS ENGINE IN A REAL BROWSER (web/page/components.js, components-css.js).
 *   1. Forged attributes: thousands of components with hostile values, drawn under the frame's own CSP. Nothing may be thrown,
 *      injected or requested, and the time stays bounded.
 *   2. Regressions, one per defect the reviews found (each was red before its fix).
 *   3. The real page: the four styles at phone, tablet and wall sizes, inside the sandboxed frame; text never under 20 px,
 *      touch targets 48 px, nothing past the edge, a press reaches the conversation.
 * CLAVARIUM_SHOTS: where the pictures of 3 are written (and the frames' documents, for the overlap detector). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { buildSrcdoc } from '../web/page/page-core.js';
import { CATALOGUE, WRONG, WALL } from './page-components-demo.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const inFrame = (page, id) => page.frameLocator(`.pg-frame[data-id="${id}"] iframe`);
const THEME = { bg: '#ffffff', text: '#1d2330', accent: '#2f6fed', calm: '#1a7a50', important: '#9c5b00', alert: '#c0392b', border: '#dfe4ee', font: 'sans-serif', style: 'sober' };

test('components: forged attributes, regressions, the four styles on the real page', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const requests = [];
    const loose = async () => {
        const p = await b.browser.newPage();
        p.on('request', (r) => { if (!/^(data|about|blob):/.test(r.url())) requests.push(r.url()); });
        p.errors = [];
        p.on('pageerror', (e) => p.errors.push(String(e)));
        await p.setContent(buildSrcdoc('<div id="r"></div>', THEME));
        return p;
    };
    const settle = (p) => p.evaluate(() => new Promise((r) => setTimeout(r, 200)));

    await t.test('forged attributes on every component: nothing thrown, injected or requested, bounded time', async () => {
        const p = await loose();
        const out = await p.evaluate(async () => {
            const NASTY = ['', ' ', 'NaN', 'Infinity', '-1e999', '1e999', '0', '-5', '1e15', '1e16', '<img src=x onerror=window.__pwn=1>', '"><script>window.__pwn=1</script>', 'javascript:window.__pwn=1', 'url(http://evil.example/x)', '__proto__', 'constructor', '9'.repeat(5000),
                ',,,,,', ';;;;;', '1,2,,3;4,5', ' \u202e\u200b', '[1,2,null,"x",[3]]', '[[1,2],[3,4],[5,6],[7,8],[9,1],[2,3],[4,5],[6,7]]', '{"a":1}', '[["a","<img src=x onerror=window.__pwn=1>","alert"],["b"],null,5]', '[' .repeat(50000), '[1,'.repeat(100000), '["a",'.repeat(5000), '2027-13-45', '0001-01-01', '9999-12-31', 'x'.repeat(100000), '{"__proto__":{"x":1}}', '1e308', '[1e999,-1e999]'];
            const ATTRS = ['value', 'min', 'max', 'unit', 'label', 'trend', 'delta', 'warn', 'alert', 'digits', 'shape', 'orient', 'segments', 'values', 'names', 'labels', 'points', 'fill', 'rows', 'mode', 'at', 'seconds', 'format', 'state', 'blink', 'level', 'kind', 'cols', 'dir', 'role', 'size'];
            const TYPES = ['text', 'stat', 'time', 'meter', 'gauge', 'spark', 'chart', 'bars', 'rows', 'led', 'banner', 'button', 'group', 'tabs', 'nope', '__proto__', 'constructor', 'hasOwnProperty'];
            let seed = 12345; const rnd = (n) => (seed = (seed * 1664525 + 1013904223) >>> 0) % n;
            const host = document.getElementById('r'); const t0 = performance.now(); let worst = 0, errs = 0, drawn = 0, made = 0;
            const watch = 'script,img,iframe,a,style,link,object,embed,form';
            const before = document.querySelectorAll(watch).length;
            for (let i = 0; i < 4000; i++) {
                const type = TYPES[rnd(TYPES.length)]; const el = document.createElement(type === 'button' ? 'button' : 'div');
                el.setAttribute('data-c', type);
                for (let k = 1 + rnd(8); k > 0; k--) el.setAttribute('data-' + ATTRS[rnd(ATTRS.length)], NASTY[rnd(NASTY.length)]);
                if (type === 'tabs') for (let k = 0; k < 12; k++) { const q = document.createElement('section'); q.setAttribute('data-tab', NASTY[rnd(NASTY.length)]); el.appendChild(q); }
                const s = performance.now(); host.appendChild(el); await Promise.resolve(); worst = Math.max(worst, performance.now() - s);
                if (el._err) errs++;
                if (el.classList.contains('c')) drawn++;
                if (['text', 'stat', 'time', 'meter', 'gauge', 'spark', 'chart', 'bars', 'rows', 'led', 'banner', 'group', 'tabs'].includes(type) || type === 'button') made++;
                if (host.children.length > 50) host.textContent = '';
            }
            await new Promise((r) => setTimeout(r, 300));
            const after = document.querySelectorAll(watch).length;
            const onattrs = [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length;
            return { ms: Math.round(performance.now() - t0), worstMs: Math.round(worst), errs, injected: after - before, onattrs, pwn: window.__pwn || 0, drawn, made };
        });
        assert.equal(out.errs, 0, 'no component failed');
        assert.equal(out.injected, 0, 'no script, image, frame, link or form appeared');
        assert.equal(out.onattrs, 0);
        assert.equal(out.pwn, 0);
        assert.ok(out.drawn > 2000, `the known types were drawn (${out.drawn} of ${out.made})`);
        assert.ok(out.worstMs < 250 && out.ms < 30_000, `bounded: worst ${out.worstMs} ms, total ${out.ms} ms`);
        assert.deepEqual(p.errors, []);
        assert.deepEqual(requests, [], 'not one request');
        await p.close();
    });

    await t.test('regressions: each defect the reviews found stays fixed', async () => {
        const p = await loose();
        const r = await p.evaluate(async () => {
            const wait = (ms) => new Promise((x) => setTimeout(x, ms));
            const make = (html) => { const w = document.getElementById('r'); w.insertAdjacentHTML('beforeend', html); return w.lastElementChild; };
            const out = {};
            /* a component added later is drawn, inside a group too */
            const g = make('<div data-c="group"></div>'); const n = document.createElement('div'); n.setAttribute('data-c', 'stat'); n.setAttribute('data-value', '7'); g.appendChild(n); await wait(100);
            out.added = n.textContent;
            /* a touch comes from a real button only */
            const passive = make('<div data-c="stat" data-press="x" data-value="1"></div>'); const real = make('<button data-c="button" data-press="y">Go</button>'); const fake = make('<div data-c="button" data-press="z">Go</div>'); await wait(100);
            out.press = [passive.hasAttribute('data-press'), real.hasAttribute('data-press'), fake.hasAttribute('data-press'), fake.className];
            /* min over max is "no data"; a missing value is a dash; out of bounds keeps the number and an arrow */
            const bad = make('<div data-c="meter" data-value="5" data-min="10" data-max="2"></div>'); await wait(100);
            out.minmaxText = bad.querySelector('.c-value').textContent; out.minmaxNow = bad.getAttribute('data-lv');
            const over = make('<div data-c="gauge" data-value="140" data-unit="%"></div>'); const miss = make('<div data-c="stat" data-label="W"></div>'); await wait(100);
            out.over = over.querySelector('.c-value').textContent; out.miss = miss.querySelector('.c-value').textContent + '/' + miss.getAttribute('data-lv');
            /* a low value is bad when the alert is under the warn (a battery) */
            const bat = [10, 25, 80].map((v) => { const e = make(`<div data-c="stat" data-value="${v}" data-warn="30" data-alert="15"></div>`); return e; }); await wait(100);
            out.levels = bat.map((e) => e.getAttribute('data-lv'));
            /* invisible signs and stacked accents are cleaned */
            const ink = make('<div data-c="stat" data-label="a\u202eb\u200bc\u0301\u0301\u0301\u0301d" data-value="1"></div>'); await wait(100);
            out.label = ink.querySelector('.c-label').textContent;
            /* hidden stays hidden */
            const hid = make('<div data-c="stat" data-value="1" hidden></div>'); await wait(100);
            out.hidden = getComputedStyle(hid).display;
            /* lists are JSON: rows cut at 40, series at 6, a null breaks the line, the old comma form says no data */
            const rows = make(`<div data-c="rows" data-rows='${JSON.stringify(Array.from({ length: 60 }, (_, i) => ['r' + i, String(i), 'ok']))}'></div>`);
            const ch = make(`<div data-c="chart" data-values='${JSON.stringify(Array.from({ length: 9 }, (_, i) => [i, i + 1, i + 2]))}'></div>`);
            const gap = make('<div data-c="chart" data-values="[[1,2,null,3,4]]"></div>'); const old = make('<div data-c="spark" data-values="1,2,3"></div>'); await wait(100);
            out.lists = [rows.querySelectorAll('.c-row').length, ch.querySelectorAll('polyline').length, gap.querySelectorAll('polyline').length, old.querySelector('.c-nodata')?.textContent ?? ''];
            /* a countdown is not restarted by a redraw of something else about it */
            const cd = make('<div data-c="time" data-mode="countdown" data-seconds="600" data-label="A"></div>'); await wait(1300);
            const first = cd.querySelector('.c-value').textContent; cd.setAttribute('data-label', 'B'); await wait(200);
            out.countdown = [first, cd.querySelector('.c-value').textContent];
            /* an unknown component and free HTML stay as they are */
            const free = make('<div data-c="nope" data-value="1">free</div>'); await wait(100);
            out.free = [free.textContent, free.className];
            /* a live change redraws */
            const live = make('<div data-c="stat" data-value="1"></div>'); await wait(100);
            live.dataset.value = '42'; await wait(200);
            out.live = live.querySelector('.c-value').textContent;
            /* a still screen is still: no redraw loop (the clock and countdown tick on their own, so they are left out) */
            const still = make('<div><div data-c="stat" data-value="3" data-warn="2"></div><div data-c="gauge" data-shape="dial" data-value="3"></div><div data-c="led" data-state="alert" data-blink="1"></div><div data-c="banner" data-level="urgent">x</div><div data-c="meter" data-value="3"></div></div>'); await wait(300);
            let moves = 0; const mo = new MutationObserver((l) => { moves += l.length; }); mo.observe(still, { attributes: true, childList: true, subtree: true });
            await wait(800); out.still = moves; mo.disconnect();
            /* at most 200 are drawn */
            const many = document.createElement('div'); document.getElementById('r').appendChild(many);
            for (let i = 0; i < 260; i++) { const e = document.createElement('div'); e.setAttribute('data-c', 'led'); many.appendChild(e); }
            await wait(300);
            out.cap = [document.querySelectorAll('.c').length, [...many.children].filter((e) => !e.classList.contains('c') && e.textContent === '\u2014').length];
            out.more = rows.lastElementChild.textContent;
            /* a flood: 30000 components added and changed at once must not freeze the frame */
            const t0 = performance.now(); const flood = document.createElement('div'); document.getElementById('r').appendChild(flood);
            for (let i = 0; i < 30000; i++) { const e = document.createElement('div'); e.setAttribute('data-c', 'stat'); flood.appendChild(e); }
            await wait(100); flood.querySelectorAll('[data-c]').forEach((e) => e.setAttribute('data-value', '1')); await wait(300);
            out.flood = Math.round(performance.now() - t0);
            return out;
        });
        assert.equal(r.added, '7', 'a component added later is drawn');
        assert.deepEqual(r.press, [false, true, false, ''], 'data-press is kept on a <button> only; <div data-c=button> is left alone');
        assert.equal(r.minmaxText, '\u2014', 'min over max is no data');
        assert.equal(r.minmaxNow, 'off');
        assert.match(r.over, /140/);
        assert.match(r.over, /\u25b2/, 'the true number with an arrow');
        assert.equal(r.miss, '\u2014/off');
        assert.deepEqual(r.levels, ['alert', 'warn', 'ok'], 'low is bad when the alert is under the warn');
        assert.equal(r.label, 'a b c\u0301\u0301d', 'signs out, at most two accents kept');
        assert.equal(r.hidden, 'none', 'hidden stays hidden');
        assert.deepEqual(r.lists.slice(0, 3), [40, 6, 2], 'rows cut at 40, series at 6, a null breaks the line');
        assert.equal(r.lists[3], 'No data', 'the comma form is not a list');
        assert.equal(r.countdown[0].slice(0, 3), '09:');
        assert.equal(r.countdown[1].slice(0, 3), '09:', 'a redraw does not start it again');
        assert.deepEqual(r.free, ['free', '']);
        assert.equal(r.live, '42');
        assert.equal(r.still, 0, 'nothing moves on a still screen');
        assert.equal(r.cap[0], 200, 'the ceiling holds');
        assert.ok(r.cap[1] >= 50, `what is over the ceiling shows a dash: ${r.cap[1]}`);
        assert.equal(r.more, '+21 more', 'rows that are cut are said');
        assert.ok(r.flood < 3000, `a flood does not freeze the frame: ${r.flood} ms`);
        assert.deepEqual(p.errors, []);
        assert.deepEqual(requests, []);
        await p.close();
    });

    await t.test('the real page: four styles, three screens and a wall, inside the sandboxed frame', async () => {
        await b.conversation('comp');
        if (SHOTS) mkdirSync(SHOTS, { recursive: true });
        const sizes = [['phone360', 360, 740], ['phone390', 390, 844], ['tablet', 1100, 800], ['wall', 2560, 720]];
        const found = [];
        for (const style of ['sober', 'lcars', 'cyan', 'cockpit']) {
            const p = await b.makePage({ template: 'full', style, access: 'account', on: ['comp'] });
            for (const [name, width, height] of sizes) {
                const s = await b.screen({ width, height });
                await s.page.goto(p.url);
                const html = name === 'wall' ? WALL : `${CATALOGUE}${WRONG}`;
                await b.send('comp', { page: p.id, html: `<!-- ${style} ${name} -->${html}`, mode: 'scroll' });
                await s.until('drawn', async () => (await inFrame(s.page, 'f1').locator('.c').count()) > 8);
                await wait(400);
                const frame = inFrame(s.page, 'f1');
                const m = await frame.locator('body').evaluate((body) => {
                    const small = []; const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
                    for (let n = w.nextNode(); n; n = w.nextNode()) {
                        const e = n.parentElement; if (!n.nodeValue.trim() || !e.getClientRects().length) continue;
                        const px = parseFloat(getComputedStyle(e).fontSize); if (px < 19.5 && !e.closest('.c-flag')) small.push(`${n.nodeValue.trim().slice(0, 20)}:${px}`);
                    }
                    const touch = [...document.querySelectorAll('button')].filter((x) => x.getClientRects().length).map((x) => { const r = x.getBoundingClientRect(); return Math.min(r.width, r.height); });
                    return { small, touchMin: Math.min(...touch), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, comps: document.querySelectorAll('.c').length, errs: document.querySelectorAll('[data-lv]').length };
                });
                assert.deepEqual(m.small, [], `${style} ${name}: no text under 20 px`);
                assert.ok(m.touchMin >= 47.5, `${style} ${name}: buttons are 48 px (${m.touchMin})`);
                assert.ok(m.overflow <= 1, `${style} ${name}: nothing past the right edge (${m.overflow})`);
                assert.ok(m.comps >= 8, `${style} ${name}: drawn`);
                if (SHOTS) {
                    /* the whole screen, and the frame's own document at the same width (a frame scrolls inside the page) */
                    await s.page.screenshot({ path: join(SHOTS, `${style}-${name}-screen.png`) });
                    const srcdoc = await s.page.locator('.pg-frame[data-id="f1"] iframe').evaluate((f) => f.getAttribute('srcdoc'));
                    writeFileSync(join(SHOTS, `${style}-${name}.html`), srcdoc);
                    if (name !== 'wall') {
                        const only = await b.browser.newPage({ viewport: { width, height } });
                        await only.setContent(srcdoc);
                        await wait(1200);
                        await only.screenshot({ path: join(SHOTS, `${style}-${name}.png`), fullPage: true });
                        await only.close();
                    }
                }
                found.push(...s.errors);
                await s.context.close();
            }
            b.pages.remove(p.id);
        }
        assert.deepEqual(found, [], 'no error in any screen');
        assert.deepEqual(requests, []);
    });

    await t.test('a component button is a press: the conversation is told, the button says sent, a tab switch sends nothing', async () => {
        const p = await b.makePage({ template: 'full', access: 'account', on: ['comp'] });
        const s = await b.screen({ touch: false });
        await s.page.goto(p.url);
        await b.send('comp', { page: p.id, html: CATALOGUE });
        await s.until('drawn', async () => (await inFrame(s.page, 'f1').locator('.c-button').count()) === 3);
        await inFrame(s.page, 'f1').locator('.c-tab').nth(1).click();
        assert.equal(await inFrame(s.page, 'f1').locator('.c-tab[aria-selected="true"]').innerText(), 'Week');
        await wait(300);
        assert.equal(b.pages.events('comp', p.id, 0).events.filter((e) => e.kind === 'press').length, 0, 'the tabs sent nothing');
        await inFrame(s.page, 'f1').locator('.c-button').first().click();
        await s.until('press told', async () => b.pages.events('comp', p.id, 0).events.some((e) => e.kind === 'press' && e.id === 'start'));
        assert.equal(await inFrame(s.page, 'f1').locator('.c-button').first().getAttribute('data-state'), 'sent');
        assert.deepEqual(s.errors, []);
        await s.context.close();
        b.pages.remove(p.id);
    });
});
