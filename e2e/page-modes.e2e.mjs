/* THE TWO MODES OF A FRAME AND THE SCREEN THAT UPDATES ITSELF, in a real browser with its scroll bars shown
 * (a headless browser hides them by default: bench option showScrollbars).
 *   1. A data update redraws a component IN PLACE: no node leaves the DOM, the height never dips (it used to be emptied and rebuilt).
 *   2. scroll mode: a steady thin bar, the position kept through 40 data updates, the bar never comes or goes.
 *   3. fit mode: no bar, the content is scaled to the place at 390, 1100 and 2560x720, and again after an update.
 *   4. The real page: a new page_send keeps the scroll position; the tab and the session survive an update of the server's build,
 *      the screen reloads once per build (and not at all for the same one).
 * CLAVARIUM_SHOTS: where the pictures are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { buildSrcdoc } from '../web/page/page-core.js';
import { Pages } from '../server/pages.mjs';
import { handlePage, handlePagesApi, attachPages } from '../server/pagehttp.mjs';
import { pagesConnector } from '../server/pagetools.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const THEME = { bg: '#ffffff', text: '#1d2330', accent: '#2f6fed', calm: '#1a7a50', important: '#9c5b00', alert: '#c0392b', border: '#dfe4ee', font: 'sans-serif', style: 'sober' };
const rows = (n, i = 0) => JSON.stringify(Array.from({ length: n }, (_, k) => [`Room ${k + 1}`, `${(i * 3 + k * 7) % 100} %`, k % 5 === 0 ? 'warn' : 'ok']));
/* The same content in both modes: a heading, a stat, a long list of rows. */
const content = (n = 30, i = 0) => `<body style="padding:.6rem"><h1 style="margin:0">House</h1><div data-c="stat" id="s" data-label="Power" data-value="${i}" data-unit="W"></div><div data-c="rows" id="r" data-rows='${rows(n, i)}'></div><div data-c="bars" id="b" data-values="[1,4,2,8]"></div></body>`;
const metrics = (p) => p.evaluate(() => { const de = document.documentElement; return { top: de.scrollTop, bar: innerWidth - de.clientWidth, width: Math.round(document.body.getBoundingClientRect().width), height: de.scrollHeight, over: de.scrollHeight > innerHeight + 1 || de.scrollWidth > innerWidth + 1, zoom: de.style.zoom }; });
const loose = async (b, html, opts, size = { width: 700, height: 500 }) => {
    const p = await b.browser.newPage({ viewport: size });
    p.errors = []; p.on('pageerror', (e) => p.errors.push(String(e)));
    await p.setContent(buildSrcdoc(html, THEME, opts));
    await p.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    return p;
};
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, name) }); } };

test('frame modes and self-update in a real browser', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { showScrollbars: true });

    await t.test('1. a data update redraws in place: no node leaves the DOM, the height never dips', async () => {
        const p = await loose(b, content(30), { mode: 'scroll' });
        const out = await p.evaluate(async (src) => {
            const mk = eval(src);
            const de = document.documentElement; const start = de.scrollHeight;
            let removed = 0; const dips = [];
            new MutationObserver((recs) => recs.forEach((r) => { removed += r.removedNodes.length; })).observe(document.body, { subtree: true, childList: true });
            /* a layout read at each change of the DOM, as a script of the AI or a resize would make: an emptied component would show */
            for (const m of ['appendChild', 'insertBefore', 'removeChild', 'replaceChild', 'replaceChildren']) { const o = Element.prototype[m]; Element.prototype[m] = function (...a) { const r = o.apply(this, a); if (de.scrollHeight < start - 40) dips.push(de.scrollHeight); return r; }; }
            const o = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
            Object.defineProperty(Element.prototype, 'textContent', { set(v) { o.set.call(this, v); if (de.scrollHeight < start - 40) dips.push(de.scrollHeight); }, get() { return o.get.call(this); }, configurable: true });
            for (let i = 1; i <= 10; i++) { document.getElementById('r').dataset.rows = mk(30, i); document.getElementById('s').dataset.value = String(i * 11); document.getElementById('b').dataset.values = JSON.stringify([i, 3, 5, 9]); await new Promise((r) => setTimeout(r, 90)); }
            return { removed, dips: dips.length, start, end: de.scrollHeight, value: document.querySelector('#s .c-value').textContent };
        }, `(${rows.toString()})`);
        assert.equal(out.dips, 0, 'the component is never emptied while the page could be laid out');
        assert.equal(out.removed, 0, 'a redraw with the same shape removes no node');
        assert.equal(out.end, out.start);
        assert.equal(out.value, '110', 'and the new value is there');
        assert.deepEqual(p.errors, []);
        await p.close();
    });

    await t.test('2. scroll mode: a steady thin bar, the position and the width never move through 40 updates', async () => {
        const p = await loose(b, content(30), { mode: 'scroll' });
        const before = await metrics(p);
        assert.ok(before.over && before.bar > 0 && before.bar <= 12, `a thin bar is there: ${before.bar}px`);
        await p.evaluate(() => { document.documentElement.scrollTop = 300; });
        await wait(250);
        const seen = await p.evaluate(async () => {
            const de = document.documentElement; const s = new Set(); let stop = false;
            const loop = () => { s.add(`${de.scrollTop}/${Math.round(document.body.getBoundingClientRect().width)}/${de.scrollHeight}`); if (!stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
            for (let i = 1; i <= 40; i++) { document.getElementById('s').dataset.value = String(i * 13); document.getElementById('b').dataset.values = JSON.stringify([i % 9, 3, 5, 9]); await new Promise((r) => setTimeout(r, 70)); }
            stop = true; return [...s];
        });
        assert.equal(seen.length, 1, `scrollTop, layout width and height stay one value through every frame drawn: ${seen.join(' ')}`);
        assert.ok(seen[0].startsWith('300/'));
        /* the bar keeps its room when the content shrinks below the window and grows again */
        await p.evaluate(() => { document.getElementById('r').dataset.rows = '[]'; });
        await wait(200);
        const small = await metrics(p);
        assert.equal(small.width, before.width, 'the same room for the bar with a short content: the layout width does not jump');
        await shot(p, 'modes-scroll-700.png');
        await p.close();
    });

    await t.test('3. fit mode: no bar, everything in the place at 390, 1100 and 2560x720, and again after an update', async () => {
        for (const [width, height] of [[390, 700], [1100, 700], [2560, 720]]) {
            const p = await loose(b, content(9), { mode: 'fit' }, { width, height });
            const m = await metrics(p);
            assert.equal(m.bar, 0, `${width}x${height}: no bar`);
            assert.equal(m.over, false, `${width}x${height}: nothing past the place (zoom ${m.zoom})`);
            assert.ok(Number(m.zoom) < 1 && Number(m.zoom) >= 0.6, `${width}x${height}: scaled down, ${m.zoom}`);
            await wait(1200);
            assert.equal((await metrics(p)).zoom, m.zoom, `${width}x${height}: the scale settles (the bars' redraw does not fight the fit)`);
            await shot(p, `modes-fit-${width}.png`);
            await p.evaluate(() => { document.getElementById('r').dataset.rows = JSON.stringify(Array.from({ length: 14 }, (_, k) => [`Room ${k}`, '5 %', 'ok'])); });
            await wait(400);
            const after = await metrics(p);
            assert.equal(after.over, false, `${width}x${height}: still fits after a longer list`);
            assert.ok(Number(after.zoom) < Number(m.zoom), 'and scaled further');
            await p.setViewportSize({ width: width === 390 ? 390 : width, height: height + 300 });
            await wait(300);
            const taller = await metrics(p);
            assert.equal(taller.over, false);
            assert.ok(Number(taller.zoom) > Number(after.zoom) - 1e-9, 'a taller window gives some of the size back');
            await p.close();
        }
        /* short content is not scaled at all */
        const p = await loose(b, '<body style="padding:.6rem"><h1>Hi</h1></body>', { mode: 'fit' });
        assert.ok(['1', ''].includes((await metrics(p)).zoom));
        await p.close();
    });

    await t.test('4. the real page: a new page_send keeps the scroll position of a scroll frame', async () => {
        const conv = await b.conversation('modes-a');
        const pg = await b.makePage({ template: 'full', access: 'none', on: [conv] });
        const s = await b.screen({ width: 1100, height: 700, touch: false });
        await s.page.goto(pg.url);
        assert.equal((await b.send(conv, { page: pg.id, html: content(30, 1), mode: 'scroll' })).status, 'shown');
        const frame = () => s.page.frameLocator('.pg-frame iframe').locator('html');
        await s.until('drawn', async () => (await s.page.locator('.pg-frame iframe').count()) === 1 && (await frame().evaluate((e) => e.scrollHeight > innerHeight).catch(() => false)));
        await frame().evaluate((e) => { e.scrollTop = 350; });
        await wait(400);
        assert.equal((await b.send(conv, { page: pg.id, html: content(30, 2) })).status, 'shown');
        await s.until('replaced', async () => (await frame().evaluate(() => document.querySelector('#s .c-value')?.textContent).catch(() => '')) === '2');
        await wait(400);
        assert.ok(Math.abs((await frame().evaluate((e) => e.scrollTop)) - 350) <= 2, 'the same place after the send');
        assert.deepEqual(s.errors, []);
        await s.context.close();
        b.pages.remove(pg.id);
    });

    await t.test('6. the same content in fit and in scroll on the real page, at 390, 1100 and 2560x720; a data update in the frame moves nothing', async () => {
        const conv = await b.conversation('modes-b');
        const pg = await b.makePage({ template: 'full', access: 'none', title: 'House', on: [conv] });
        for (const [width, height] of [[390, 780], [1100, 700], [2560, 720]]) {
            const s = await b.screen({ width, height, touch: false });
            await s.page.goto(pg.url);
            const html = () => s.page.frameLocator('.pg-frame iframe').locator('html');
            /* one content, 12 rooms: sent in fit (the default), then in scroll */
            await b.send(conv, { page: pg.id, html: content(8, 1), mode: 'fit' });
            await s.until('fit drawn', async () => (await html().evaluate(() => document.querySelector('#r .c-row') !== null && document.documentElement.style.zoom !== undefined).catch(() => false)));
            await wait(700);
            const f = await html().evaluate((de) => ({ over: de.scrollHeight > innerHeight + 1, bar: innerWidth - de.clientWidth, zoom: de.style.zoom }));
            assert.deepEqual([f.over, f.bar], [false, 0], `fit ${width}x${height}: ${JSON.stringify(f)}`);
            await shot(s.page, `real-fit-${width}.png`);
            await b.send(conv, { page: pg.id, html: content(8, 1), mode: 'scroll' });
            await s.until('scroll drawn', async () => (await html().evaluate((e) => getComputedStyle(e).overflowY === 'auto' && document.querySelector('#r .c-row') !== null).catch(() => false)));
            await wait(700);
            const sc = await html().evaluate((de) => ({ can: de.scrollHeight > innerHeight + 1, bar: innerWidth - de.clientWidth }));
            await shot(s.page, `real-scroll-${width}.png`);
            if (sc.can) {
                /* 120, or half of what there is to scroll when the frame is taller (a thin top bar leaves it more room) */
                const at = await html().evaluate((de) => { de.scrollTop = Math.min(120, Math.floor((de.scrollHeight - innerHeight) / 2)); return de.scrollTop; });
                await wait(300);
                const seen = await html().evaluate(async (de) => {
                    const set = new Set(); let stop = false;
                    const loop = () => { set.add(`${de.scrollTop}/${Math.round(document.body.getBoundingClientRect().width)}/${de.scrollHeight}`); if (!stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
                    for (let i = 1; i <= 30; i++) { document.getElementById('s').dataset.value = String(i * 17); await new Promise((r) => setTimeout(r, 70)); }
                    stop = true; return [...set];
                });
                assert.equal(seen.length, 1, `scroll ${width}x${height}: position, width and height stay put through 30 updates: ${seen.join(' ')}`);
                assert.ok(seen[0].startsWith(`${at}/`), `scrolled to ${at}, seen ${seen[0]}`);
            }
            await s.context.close();
        }
        b.pages.remove(pg.id);
    });

    await t.test('7. fit never cuts in silence: too tall at 60 %, the frame scrolls (thin steady bar), the bottom is reachable, the position stays', async () => {
        for (const [width, height] of [[390, 700], [1100, 700], [2560, 720]]) {
            const p = await loose(b, content(60), { mode: 'fit' }, { width, height });
            await wait(400);
            const m = await p.evaluate(async () => {
                const de = document.documentElement;
                const last = () => document.querySelector('#r .c-row:last-child').getBoundingClientRect();
                const before = { zoom: de.style.zoom, scrolls: getComputedStyle(de).overflowY, bar: innerWidth - de.clientWidth };
                de.scrollTop = 1e6; await new Promise((r) => setTimeout(r, 200));
                const atEnd = { bottom: Math.round(last().bottom), inner: innerHeight };
                de.scrollTop = 150; await new Promise((r) => setTimeout(r, 200));
                const seen = new Set(); let stop = false;
                const loop = () => { seen.add(`${de.scrollTop}/${Math.round(document.body.getBoundingClientRect().width)}`); if (!stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
                for (let i = 1; i <= 15; i++) { document.getElementById('s').dataset.value = String(i * 9); await new Promise((r) => setTimeout(r, 70)); }
                stop = true;
                return { before, atEnd, seen: [...seen] };
            });
            assert.equal(m.before.zoom, '0.6', `${width}x${height}: at the floor`);
            assert.equal(m.before.scrolls, 'auto', `${width}x${height}: it scrolls instead of cutting`);
            assert.ok(m.before.bar > 0 && m.before.bar <= 12, `a thin bar: ${m.before.bar}`);
            assert.ok(m.atEnd.bottom <= m.atEnd.inner + 1, `${width}x${height}: the last row is reachable: ${JSON.stringify(m.atEnd)}`);
            assert.equal(m.seen.length, 1, `position and width stay through updates: ${m.seen.join(' ')}`);
            await shot(p, `after-fit-toscroll-${width}.png`);
            /* what it was before: the same frame with the fallback taken away is cut at the bottom */
            await p.evaluate(() => { const st = document.createElement('style'); st.id = 'before'; st.textContent = 'html{overflow:hidden!important}'; document.head.append(st); document.documentElement.scrollTop = 0; });
            await shot(p, `before-fit-cut-${width}.png`);
            await p.evaluate(() => document.getElementById('before').remove());
            /* and a content that fits has no bar, and comes back to it when the list gets short */
            await p.evaluate(() => { document.getElementById('r').dataset.rows = '[["a","1","ok"]]'; });
            await wait(500);
            const back = await p.evaluate(() => ({ scrolls: getComputedStyle(document.documentElement).overflowY, bar: innerWidth - document.documentElement.clientWidth }));
            assert.deepEqual(back, { scrolls: 'hidden', bar: 0 }, `${width}x${height}: back to fit`);
            await p.close();
        }
    });

    await t.test('5. the screen reloads itself when the server\'s build changed: once, tab and session kept, not for the same build', async () => {
        const pages = new Pages({ file: '', exists: () => true, build: 'v1' });
        const server = createServer(async (request, response) => { if (await handlePage(request, response, pages, { build: process.env.__SHELL_BUILD || '' })) return; if (await handlePagesApi(request, response, pages, { headers: {} })) return; response.writeHead(404).end(); });
        attachPages(server, pages, WebSocketServer);
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        t.after(() => { server.closeAllConnections(); server.close(); });
        const url = `http://127.0.0.1:${server.address().port}`;
        const page = pages.create({ title: 'Upd', template: 'tabs', style: 'sober', access: 'none', share: true }).page;
        pages.attach(page.id, 'one', { share: true }); pages.attach(page.id, 'two', { share: true });
        const tool = (c, args) => pagesConnector(() => pages).run('mcp.call', 'page', { tool: 'page_send', arguments: args }, { agent: `conversation:${c}` });
        await tool('one', { page: page.id, name: 'One', html: '<p id="w">one</p>' }); await tool('two', { page: page.id, name: 'Two', html: '<p id="w">two</p>' });
        const s = await b.screen({ width: 1100, height: 700, touch: false });
        let loads = 0; s.page.on('load', () => { loads++; });
        await s.page.goto(`${url}/c/page/${page.id}`);
        await s.until('two tabs', async () => (await s.page.locator('#pg-tabs button').count()) === 2);
        await s.page.locator('#pg-tabs button[data-id="f2"]').click();
        await s.until('tab two', async () => (await s.page.frameLocator('.pg-frame iframe').locator('#w').innerText().catch(() => '')) === 'two');
        const session = await s.page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('clavarium-page-session'))?.[1]);
        assert.ok(session);
        const cut = () => s.page.evaluate(() => window.__sockets.forEach((w) => w.close()));
        /* same build: the connection comes back, nothing reloads */
        const n0 = loads; await cut(); await wait(3500);
        assert.equal(loads, n0, 'same build: no reload');
        /* a new build */
        pages.build = 'v2'; await cut();
        await s.until('reloaded', async () => loads === n0 + 1, 20000);
        await s.until('back on tab two', async () => (await s.page.locator('#pg-tabs button[aria-selected="true"]').getAttribute('data-id').catch(() => '')) === 'f2', 20000);
        assert.equal(await s.page.evaluate(() => document.querySelector('meta[name="clavarium-build"]').content), 'v2', 'the new shell');
        assert.equal(await s.page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('clavarium-page-session'))?.[1]), session, 'same session: no new code asked');
        await cut(); await wait(3500);
        assert.equal(loads, n0 + 1, 'and no second reload');
        /* a shell that stays old after the reload (a cache in front of it) does not make a loop */
        process.env.__SHELL_BUILD = 'v1';
        pages.build = 'v3'; await cut();
        await s.until('one more', async () => loads === n0 + 2, 20000);
        await cut(); await wait(4000); await cut(); await wait(4000);
        assert.equal(loads, n0 + 2, 'the guard: one reload for v3, whatever the shell says');
        delete process.env.__SHELL_BUILD;
        assert.deepEqual(s.errors, []);
        await s.context.close();
    });
});
