/* THE TOP BAR HOLDS WHATEVER THE NAME IS (25-12): a long name (60 letters at most as a name, 80 forced; accents, an emoji, one word with no space) and a
   long subject under it never push « Chat » and « ⋯ » off the screen, never make the bar taller, never wrap on two lines,
   never overlap the subject picker -- on a phone (320, 390), a tablet and a computer, with the dot of « ⋯ » lit or not,
   and with larger system fonts. The name is cut by « … » on one line.
   TOPBAR_SHOTS=dir: each case is also photographed (light and dark). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.TOPBAR_SHOTS;
const SCREENS = { p320: { width: 320, height: 640 }, p390: { width: 390, height: 844 }, tablet: { width: 1056, height: 660 }, desktop: { width: 1280, height: 800 } };
/* A name is 60 characters at most (TITLE_MAX); the 80 ones are forced into the page, as an older name or a device's could be. */
const NAMES = {
    n12: 'Maison Été 🏠',
    n40: 'Réunion équipe énergie à la maison ☀️ été',
    n60: 'Évaluation générale des équipements électriques résidence 🏠',
    word60: 'Anticonstitutionnellement'.repeat(3).slice(0, 60),
    n58nospace: 'É'.repeat(56) + '🏠🏠',
};
const FORCED = { n80: 'Évaluation générale des équipements électriques et énergétiques de la résidence 🏠🔌', n80nospace: 'É'.repeat(78) + '🏠🏠' };
const LONG_TOPIC = 'Un-sujet-au-nom-tres-long-pour-la-pastille-de-sous'.slice(0, 40); // 40 = the longest a subject may be

/* What the bar looks like, in rectangles. */
const measure = (page) => page.evaluate(() => {
    const r = (e) => { const x = e?.getBoundingClientRect(); return x && x.width ? { left: x.left, right: x.right, top: x.top, bottom: x.bottom, width: x.width, height: x.height } : null; };
    const bar = document.querySelector('#room > header');
    const name = document.getElementById('name');
    return {
        vw: document.documentElement.clientWidth, scrollW: document.documentElement.scrollWidth,
        bar: r(bar), name: r(name), pick: r(document.getElementById('topic-pick')), chat: r(document.getElementById('view-chat')), more: r(document.getElementById('views-more')),
        nameClipped: name.scrollWidth > name.clientWidth, nameLines: Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight || 20)),
        nameStyle: { overflow: getComputedStyle(name).overflow, ellipsis: getComputedStyle(name).textOverflow, nowrap: getComputedStyle(name).whiteSpace },
        barScrollH: bar.scrollHeight, barClientH: bar.clientHeight,
    };
});
const overlap = (a, b) => a && b && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

test('the top bar keeps Chat and ⋯ whole, its height and one line for the name, whatever the name and the subject', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('clavarium');
    assert.equal((await me.api('/api/conversations/clavarium/talk', { on: true })).status, 200);
    const bridge = join(b.dir, 'data', 'work', 'clavarium', '.parley');
    writeFileSync(join(bridge, 'topics.json'), JSON.stringify([{ name: LONG_TOPIC, mission: 'Long.' }]));
    writeFileSync(join(bridge, 'from-agent.jsonl'), `${JSON.stringify({ id: '00000001-0000-4000-8000-000000000000', at: new Date().toISOString(), kind: 'say', text: 'Hello.' })}\n`);
    const { page } = me;
    await page.evaluate(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
    const heights = new Map();
    const failures = [];
    for (const [key, title] of [...Object.entries(NAMES), ...Object.entries(FORCED)]) {
        assert.equal((await me.api('/api/conversations/clavarium/title', { title: key in FORCED ? 'Maison' : title })).status, 200, `the name ${key}`);
        await page.goto(`${b.origin}/?c=clavarium`);
        if (key in FORCED) await page.evaluate((x) => { document.getElementById('name').textContent = x; }, title);
        await me.until(`the picker (${key})`, async () => page.locator('#topic-pick').isVisible().catch(() => false));
        for (const [screen, size] of Object.entries(SCREENS)) {
            await page.setViewportSize(size);
            for (const topic of ['all', 'long']) {
                if (topic === 'long') {
                    await page.locator('#topic-pick').click();
                    await page.locator('.topic-menu .topic-row', { hasText: 'Un sujet' }).click();
                    await me.until('the subject chosen', async () => /Un sujet/.test(await page.locator('#topic-pick').innerText()));
                } else if (/Un sujet/.test(await page.locator('#topic-pick').innerText())) {
                    await page.locator('#topic-pick').click();
                    await page.locator('.topic-menu .topic-row').first().click();
                    await me.until('all again', async () => /^All/.test(await page.locator('#topic-pick').innerText()));
                }
                for (const waiting of [false, true]) {
                    for (const scale of [1, 1.5]) {
                        await page.evaluate(([w, s]) => { document.getElementById('views-more').toggleAttribute('data-attention', w); document.getElementById('more-count').textContent = w ? '12' : ''; document.documentElement.style.fontSize = `${16 * s}px`; }, [waiting, scale]);
                        await page.waitForTimeout(60);
                        const m = await measure(page);
                        const where = `${key} ${screen} topic=${topic} wait=${waiting} x${scale}`;
                        const bad = [];
                        for (const [what, box] of [['Chat', m.chat], ['⋯', m.more]]) {
                            if (!box) bad.push(`${what} not shown`);
                            else if (box.left < 0 || box.right > m.vw + 0.5 || box.top < m.bar.top - 0.5 || box.bottom > m.bar.bottom + 0.5) bad.push(`${what} leaves the screen or the bar (${Math.round(box.left)}..${Math.round(box.right)} of ${m.vw}; ${Math.round(box.top)}..${Math.round(box.bottom)} in ${Math.round(m.bar.top)}..${Math.round(m.bar.bottom)})`);
                        }
                        if (m.scrollW > m.vw) bad.push(`the page is wider than the screen (${m.scrollW} > ${m.vw})`);
                        if (m.name && m.chat && m.name.right > m.chat.left + 0.5) bad.push('the name reaches Chat');
                        if (m.pick && m.chat && m.pick.right > m.chat.left + 0.5) bad.push('the subject reaches Chat');
                        if (overlap(m.name, m.pick)) bad.push('the name and the subject overlap');
                        if (overlap(m.name, m.chat) || overlap(m.name, m.more) || overlap(m.pick, m.chat) || overlap(m.pick, m.more)) bad.push('the name or the subject overlaps a button');
                        if (m.name && m.nameLines > 1) bad.push(`the name is on ${m.nameLines} lines`);
                        if (m.name && m.pick && m.pick.top < m.name.bottom - 0.5) bad.push('the subject starts above the end of the name');
                        if (m.pick && (m.pick.bottom > m.bar.bottom + 0.5 || m.pick.top < m.bar.top - 0.5)) bad.push(`the subject leaves the bar (${Math.round(m.pick.top)}..${Math.round(m.pick.bottom)} in ${Math.round(m.bar.top)}..${Math.round(m.bar.bottom)})`);
                        if (m.name && (m.name.top < m.bar.top - 0.5 || m.name.bottom > m.bar.bottom + 0.5)) bad.push('the name leaves the bar');
                        if (m.barScrollH > m.barClientH + 1) bad.push(`the bar's content is taller than the bar (${m.barScrollH} > ${m.barClientH})`);
                        /* The bar's height does not depend on the name (per screen, font scale, subject). */
                        const hk = `${screen} ${topic} x${scale}`;
                        if (!heights.has(hk)) heights.set(hk, Math.round(m.bar.height * 10) / 10);
                        else if (Math.abs(heights.get(hk) - m.bar.height) > 0.5) bad.push(`the bar is ${m.bar.height}px high, ${heights.get(hk)}px with another name`);
                        if (bad.length) failures.push(`${where}: ${bad.join('; ')}`);
                        if (SHOTS && scale === 1 && waiting && (topic === 'long' || key === 'n12') && ['n12', 'n60', 'word60', 'n80', 'n80nospace'].includes(key)) {
                            mkdirSync(SHOTS, { recursive: true });
                            for (const theme of ['light', 'dark']) {
                                await page.emulateMedia({ colorScheme: theme });
                                await page.waitForTimeout(300);
                                await page.evaluate((w) => { document.getElementById('views-more').toggleAttribute('data-attention', w); document.getElementById('more-count').textContent = w ? '12' : ''; }, waiting);
                                await page.screenshot({ path: join(SHOTS, `tl-${screen}-${theme}-${key}-${topic}.png`), clip: { x: 0, y: 0, width: size.width, height: 110 } });
                            }
                        }
                    }
                }
            }
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    }
    assert.deepEqual(failures, [], `${failures.length} cases:\n${failures.slice(0, 12).join('\n')}`);
    assert.deepEqual(me.errors, []);
});
