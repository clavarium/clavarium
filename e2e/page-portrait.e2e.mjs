/* A PAGE TURNED UPRIGHT: a group asked for 3 columns on a tablet held in portrait (wide enough not to be a phone) shows 2, not 3 cramped
 * ones above a blank page; held in landscape it keeps 3. The four styles. An author who wants one column on a portrait screen
 * still can (data-cols="1" and its own media query). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { buildSrcdoc } from '../web/page/page-core.js';

const THEME = { bg: '#ffffff', text: '#1d2330', accent: '#2f6fed', calm: '#1a7a50', important: '#9c5b00', alert: '#c0392b', border: '#dfe4ee', font: 'sans-serif' };
const HTML = '<div data-c="group" data-cols="3"><div data-c="stat" data-label="A" data-value="1"></div><div data-c="stat" data-label="B" data-value="2"></div><div data-c="stat" data-label="C" data-value="3"></div></div>';
const STYLES = ['sober', 'lcars', 'cyan', 'cockpit'];
const SIZES = { portrait: [820, 1280, 2], landscape: [1280, 820, 3] };

test('portrait: a 3-column group shows 2 columns upright, 3 in landscape, in every style', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    for (const style of STYLES) for (const [name, [w, h, want]] of Object.entries(SIZES)) {
        await t.test(`${style} ${name} ${w}x${h}: ${want} columns`, async () => {
            const p = await b.browser.newPage({ viewport: { width: w, height: h } });
            await p.setContent(buildSrcdoc(HTML, { ...THEME, style }));
            await p.waitForTimeout(400);
            const lefts = await p.evaluate(() => [...document.querySelectorAll('.c-group > *')].map((e) => Math.round(e.getBoundingClientRect().left)));
            await p.close();
            assert.equal(new Set(lefts).size, want, `lefts ${JSON.stringify(lefts)}`);
        });
    }
});
