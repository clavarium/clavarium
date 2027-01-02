/* THE PLAIN LOOK FILLS ITS CARDS (web/page/components-css.js, sober): on the wall the "Controls" title sits inside its card and the
   buttons fill it, a Tank meter spreads its name and bar over the card; on a phone a clock or timer title does not wrap. Measured in a real browser. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SKIP } from './bench.mjs';
import { pageBench } from './pagebench.mjs';
import { buildSrcdoc } from '../web/page/page-core.js';
import { CATALOGUE, WALL } from './page-components-demo.mjs';

const THEME = { bg: '#ffffff', text: '#1d2330', accent: '#2f6fed', calm: '#1a7a50', important: '#9c5b00', alert: '#c0392b', border: '#dfe4ee', font: 'sans-serif', style: 'sober' };

test('plain look: Controls is inside its card and filled, Tank is spread, phone titles stay on one line', { skip: SKIP }, async (t) => {
    const b = await pageBench(t);
    const wall = await b.browser.newPage({ viewport: { width: 2560, height: 720 } });
    await wall.setContent(buildSrcdoc(WALL, THEME));
    const m = await wall.evaluate(() => {
        const title = [...document.querySelectorAll('.c-text')].find((e) => e.textContent === 'Controls').getBoundingClientRect();
        const btn = document.querySelector('.c-button').getBoundingClientRect();
        const card = [...document.querySelectorAll('.c-group')].find((g) => g.dataset.dir === 'col' && g.querySelector('.c-button')).getBoundingClientRect();
        const meter = document.querySelector('.c-meter'); const mr = meter.getBoundingClientRect();
        const kids = [...meter.children].filter((k) => k.getBoundingClientRect().height);
        const first = kids[0].getBoundingClientRect(), last = kids[kids.length - 1].getBoundingClientRect();
        return { inside: title.top >= card.top && title.bottom <= card.bottom, card: card.height, btn: btn.height, borderAround: getComputedStyle(document.querySelector('.c-button').closest('[data-dir="col"]')).borderTopWidth,
            gapTop: first.top - mr.top, gapMid: kids.length > 1 ? kids[1].getBoundingClientRect().top - first.bottom : 0, gapBottom: mr.bottom - last.bottom };
    });
    assert.ok(parseFloat(m.borderAround) >= 1, 'the Controls group is a card');
    assert.ok(m.inside, 'the title is inside the card');
    assert.ok(m.btn >= m.card * 0.5, `the buttons fill the card: ${m.btn} of ${m.card}`);
    assert.ok(Math.abs(m.gapTop - m.gapBottom) < 4 && m.gapMid > 8, `the Tank name and bar are spread evenly: ${JSON.stringify(m)}`);
    const phone = await b.browser.newPage({ viewport: { width: 390, height: 844 } });
    await phone.setContent(buildSrcdoc(CATALOGUE, THEME, { mode: 'scroll' }));
    const wrapped = await phone.evaluate(() => [...document.querySelectorAll('.c-time .c-label, .c-time .c-value')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects().length > 1; }).map((e) => e.textContent));
    assert.deepEqual(wrapped, [], 'no clock or timer title wraps on a phone');
});
