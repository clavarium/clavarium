/* THE MARKDOWN TEXT IN A REAL BROWSER (data-md on the text component: web/page/markdown.js, components.js, components-css.js).
 *   1. A hostile frame: no request, no link, no script, no handler, whatever the markdown says.
 *   2. It lives: a change of data-text or of the content redraws in place.
 *   3. The real page, four styles at two widths: normal case even in Starship, text never under 20 px, nothing past the edge.
 * CLAVARIUM_SHOTS: where the pictures of 3 are written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SKIP, wait } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { buildSrcdoc } from '../web/page/page-core.js';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const inFrame = (page, id) => page.frameLocator(`.pg-frame[data-id="${id}"] iframe`);
const THEME = { bg: '#ffffff', text: '#1d2330', accent: '#2f6fed', calm: '#1a7a50', important: '#9c5b00', alert: '#c0392b', border: '#dfe4ee', font: 'sans-serif', style: 'sober' };
const SAMPLE = `# Greenhouse report

All is **calm** this morning. The *north vent* opened at \`07:30\`, and the tank is at 64%.
Second line of the same paragraph.

## To do
- Check **pump 2**, it is slow
  - start with the filter
  - then the hose
- Order seeds
1. Water the beds
2. Close the vents

> Tomato plants like warmth, not heat.

---
See [the manual](https://example.com/manual) for more.`;

test('markdown text: hostile frame, live change, four styles', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const requests = [];
    const loose = async (style = 'sober') => {
        const p = await b.browser.newPage();
        p.on('request', (r) => { if (!/^(data|about|blob):/.test(r.url())) requests.push(r.url()); });
        p.errors = [];
        p.on('pageerror', (e) => p.errors.push(String(e)));
        await p.setContent(buildSrcdoc('<div id="r"></div>', { ...THEME, style }));
        return p;
    };
    const settle = (p) => p.evaluate(() => new Promise((r) => setTimeout(r, 250)));

    await t.test('hostile markdown: no request, no link, no script, no handler, the words stay words', async () => {
        const p = await loose();
        const out = await p.evaluate(async () => {
            const EVIL = ['<script>window.__pwn=1</script>', '<img src=x onerror=window.__pwn=1>', '[x](javascript:window.__pwn=1)', '![p](http://evil.example/p.png)', '<a href="http://evil.example">x</a>', '<http://evil.example>', '[x](http://evil.example/a)', '<iframe src="http://evil.example"></iframe>', '&lt;script&gt;window.__pwn=1&lt;/script&gt;', '**<b onmouseover=window.__pwn=1>x</b>**', '`<svg onload=window.__pwn=1>`', '> <style>*{display:none}</style>', '- [a](data:text/html,<script>window.__pwn=1</script>)', '# <link rel=stylesheet href=http://evil.example/x.css>', '*'.repeat(1e6), '[x]('.repeat(5000), '- x\n'.repeat(5000)];
            const host = document.getElementById('r');
            for (const src of EVIL) {
                const a = document.createElement('div'); a.setAttribute('data-c', 'text'); a.setAttribute('data-md', '1'); a.setAttribute('data-text', src.slice(0, 19000)); host.appendChild(a);
                const b = document.createElement('p'); b.setAttribute('data-c', 'text'); b.setAttribute('data-md', '1'); b.textContent = src; host.appendChild(b);
            }
            await new Promise((r) => setTimeout(r, 400));
            const bad = [];
            for (const e of host.querySelectorAll('[data-md] *')) {
                if (!/^(P|STRONG|EM|CODE|H3|H4|H5|UL|OL|LI|BLOCKQUOTE|PRE|HR|BR|SPAN)$/.test(e.tagName)) bad.push(e.tagName);
                for (const at of e.attributes) if (!['class', 'start'].includes(at.name)) bad.push(`${e.tagName}@${at.name}`);
            }
            return { bad, links: host.querySelectorAll('a, [href], [src], script, img, iframe, style, link, svg').length, pwn: window.__pwn === 1, nodes: host.querySelectorAll('[data-md] *').length, texts: [...host.querySelectorAll('[data-md]')].map((e) => e.textContent).slice(0, 2) };
        });
        assert.deepEqual(out.bad, []);
        assert.equal(out.links, 0, 'no link, no source, no script');
        assert.equal(out.pwn, false);
        assert.ok(out.nodes < 17 * 2 * 205, `bounded (${out.nodes})`);
        assert.equal(out.texts[0], '<script>window.__pwn=1</script>', 'markup is shown as words');
        await settle(p);
        assert.deepEqual(p.errors, []);
        assert.deepEqual(requests, []);
        await p.close();
    });

    await t.test('each construction is a real element, the words of a link are text with the address after them', async () => {
        const p = await loose();
        await p.evaluate(() => { const a = document.createElement('div'); a.id = 'm'; a.setAttribute('data-c', 'text'); a.setAttribute('data-md', '1'); a.setAttribute('data-text', '# T\n\nA **b** *i* `c` [l](https://example.com/x)\n\n- a\n  - b\n1. x\n\n> q\n\n---\n\n```\ncode\n```'); document.getElementById('r').appendChild(a); });
        await settle(p);
        const got = await p.evaluate(() => { const m = document.getElementById('m'); return { tags: [...m.querySelectorAll('*')].map((e) => e.tagName).join(' '), text: m.innerText.replace(/\s+/g, ' ') }; });
        assert.match(got.tags, /H3 .*P .*STRONG.*EM.*CODE.*SPAN.*UL LI.*UL LI.*OL LI.*BLOCKQUOTE P.*HR.*PRE CODE/);
        assert.match(got.text, /A b i c l \(https:\/\/example\.com\/x\)/);
        assert.deepEqual(p.errors, []);
        await p.close();
    });

    await t.test('it lives: data-text, the content, and the switch on and off redraw in place', async () => {
        const p = await loose();
        await p.evaluate(() => { const a = document.createElement('p'); a.id = 'm'; a.setAttribute('data-c', 'text'); a.setAttribute('data-md', '1'); a.textContent = 'one **two**'; document.getElementById('r').appendChild(a); });
        await settle(p);
        assert.equal(await p.locator('#m strong').innerText(), 'two');
        await p.evaluate(() => { window.__first = document.querySelector('#m p'); document.getElementById('m').textContent = 'three *four*'; });
        await settle(p);
        assert.equal(await p.locator('#m em').innerText(), 'four', 'a rewritten content is read again');
        assert.equal(await p.locator('#m strong').count(), 0);
        await settle(p);
        assert.equal(await p.locator('#m em').innerText(), 'four', 'and stays, our own drawing is not taken for a change');
        await p.evaluate(() => document.getElementById('m').setAttribute('data-text', '- a\n- b\n- c'));
        await settle(p);
        assert.equal(await p.locator('#m li').count(), 3, 'data-text wins over the content');
        await p.evaluate(() => { window.__ul = document.querySelector('#m ul'); document.getElementById('m').setAttribute('data-text', '- a\n- b\n- d'); });
        await settle(p);
        assert.equal(await p.evaluate(() => window.__ul === document.querySelector('#m ul')), true, 'the list element is the same node: nothing blinks');
        assert.equal(await p.locator('#m li').nth(2).innerText(), 'd');
        await p.evaluate(() => { const m = document.getElementById('m'); m.removeAttribute('data-text'); m.removeAttribute('data-md'); });
        await settle(p);
        assert.equal(await p.locator('#m ul').count(), 0, 'without data-md it is plain text again');
        assert.ok((await p.locator('#m').innerText()).includes('three'), 'with its own words');
        assert.deepEqual(p.errors, []);
        await p.close();
    });

    await t.test('the real page: four styles, two widths: normal case, 20 px, nothing past the edge, no link', async () => {
        await b.conversation('md');
        if (SHOTS) mkdirSync(SHOTS, { recursive: true });
        const found = [];
        const html = `<div data-c="text" data-role="title">Greenhouse</div><div data-c="text" data-md="1" id="md1">${SAMPLE.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div><div data-c="group" data-dir="col"><div data-c="text" data-md="1" data-text="Inside a **column** group: still a *paragraph* in normal case, not a label."></div></div><div data-c="stat" data-label="Battery" data-value="81" data-unit="%"></div>`;
        for (const style of ['sober', 'lcars', 'cyan', 'cockpit']) {
            const p = await b.makePage({ template: 'full', style, access: 'account', on: ['md'] });
            for (const [name, width, height] of [['phone', 390, 844], ['tablet', 1100, 800]]) {
                const s = await b.screen({ width, height });
                await s.page.goto(p.url);
                await b.send('md', { page: p.id, html: `<!-- ${style} ${name} -->${html}`, mode: 'scroll' });
                const frame = inFrame(s.page, 'f1');
                await s.until('drawn', async () => (await frame.locator('[data-md] li').count()) >= 4);
                await wait(400);
                const m = await frame.locator('body').evaluate((body) => {
                    const small = [], upper = [];
                    for (const e of body.querySelectorAll('[data-md], [data-md] *')) {
                        if (!e.getClientRects().length) continue;
                        const cs = getComputedStyle(e);
                        if (cs.textTransform !== 'none') upper.push(e.tagName);
                        if (cs.letterSpacing !== 'normal' && parseFloat(cs.letterSpacing) > 0) upper.push(`${e.tagName}:spacing`);
                    }
                    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
                    for (let n = w.nextNode(); n; n = w.nextNode()) {
                        const e = n.parentElement; if (!n.nodeValue.trim() || !e.closest('[data-md]') || !e.getClientRects().length) continue;
                        const px = parseFloat(getComputedStyle(e).fontSize); if (px < 19.5) small.push(`${n.nodeValue.trim().slice(0, 20)}:${px}`);
                    }
                    const lower = /[a-z]/.test(document.getElementById('md1').innerText) && document.getElementById('md1').innerText !== document.getElementById('md1').innerText.toUpperCase();
                    return { small, upper, lower, links: document.querySelectorAll('a, [href]').length, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, shown: document.getElementById('md1').innerText };
                });
                assert.deepEqual(m.upper, [], `${style} ${name}: no capitals forced`);
                assert.ok(m.lower && /Tomato plants like warmth/.test(m.shown), `${style} ${name}: the words come out as written`);
                assert.deepEqual(m.small, [], `${style} ${name}: no text under 20 px`);
                assert.equal(m.links, 0, `${style} ${name}: no link`);
                assert.ok(m.overflow <= 1, `${style} ${name}: nothing past the edge (${m.overflow})`);
                if (SHOTS) await s.page.screenshot({ path: join(SHOTS, `md-${style}-${name}.png`), fullPage: false });
                found.push(...s.errors);
                await s.context.close();
            }
            b.pages.remove(p.id);
        }
        assert.deepEqual(found, []);
        assert.deepEqual(requests, []);
    });
});
