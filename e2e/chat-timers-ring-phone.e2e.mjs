/* THE TIMERS PILL WHILE ONE RINGS, ON A PHONE (#733): the pill shows the bell and the chevron only (the name is in the alert above the
   box), so the conversation's name keeps its room in every state. Its words stay whole for a screen reader.
   CLAVARIUM_SHOTS: its pictures (names ending with CLAVARIUM_SHOT_TAG). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const at = (s) => new Date(Date.now() - 120_000 + s * 1000).toISOString();
const line = (n, s, rest) => `${JSON.stringify({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, at: at(s), ...rest })}\n`;
const LONG = { en: 'Pasta for the whole family', fr: 'Pâtes pour toute la famille' };

for (const locale of ['en-US', 'fr-FR']) {
    const lang = locale.slice(0, 2);
    test(`timers pill on a phone: the conversation's name keeps its room while they ring (${lang})`, { skip: SKIP }, async (t) => {
        const clock = { offset: 0 };
        const b = await bench(t, { timersNow: () => Date.now() + clock.offset, timersEveryMs: 150, timersPollMs: 500, ringGraceMs: 250 });
        const me = await b.person({ phone: true, locale });
        const { page } = me;
        await page.setViewportSize({ width: 390, height: 780 });
        await me.create('cuisine');
        assert.equal((await me.api('/api/conversations/cuisine/talk', { on: true })).status, 200);
        let rows = '';
        for (let i = 0; i < 6; i++) rows += line(10 + i, i, { kind: 'say', text: `Note ${i}: the sauce is on the stove. ` });
        writeFileSync(join(b.dir, 'data', 'work', 'cuisine', '.parley', 'from-agent.jsonl'), rows);
        await page.goto(`${b.origin}/?c=cuisine`);
        const box = page.locator('#simple-thread textarea.parley-box');
        await me.until('the chat is there', async () => (await box.isVisible().catch(() => false)) && (await page.locator('#simple-thread .parley-said').count()) >= 3);
        const book = b.server.timers;
        const pill = page.locator('#timer-pill');
        const alert = page.locator('#timers-alert');
        const shown = async (loc) => loc.isVisible().catch(() => false);
        const geo = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; });
        const shoot = async (name) => {
            if (!SHOTS) return;
            mkdirSync(SHOTS, { recursive: true });
            for (const [scheme, word] of [['light', 'clair'], ['dark', 'sombre']]) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate((s) => { document.documentElement.dataset.theme = s; }, scheme);
                await page.waitForTimeout(300);
                await page.screenshot({ path: join(SHOTS, `pastille-${name}-${lang}-tel-${word}${TAG}.png`) });
            }
        };
        const room = async (what) => {
            const name = (await geo(page.locator('#name'))).width;
            const head = await geo(page.locator('#room > header'));
            const pg = await geo(pill);
            assert.ok(name >= 64, `${what}: the conversation's name is ${name}px wide`);
            assert.ok(pg.width <= head.width * 0.25, `${what}: the pill is ${pg.width}px of a ${head.width}px header`);
            assert.ok(pg.right <= head.right + 1 && pg.left >= head.left, `${what}: the pill stays in the header`);
        };

        book.start('cuisine', { name: LONG[lang], seconds: 300 });
        await me.until('the pill', async () => shown(pill));
        await room('one running');
        await shoot('un-en-cours');

        clock.offset += 301_000;
        await me.until('it rings', async () => shown(alert), 8000);
        assert.equal(await pill.getAttribute('data-ringing'), 'true');
        await room('one rings, long name');
        assert.equal((await pill.locator('.tp-text').evaluate((n) => getComputedStyle(n).display)), 'none', 'no name in the pill on a phone');
        assert.equal(await pill.locator('.tp-icon').evaluate((n) => getComputedStyle(n).display !== 'none'), true, 'the bell stays');
        const kept = (await me.api('/api/conversations/cuisine/timers')).body.timers[0].name;  // the server keeps 24 characters
        assert.ok(kept.length >= 20 && LONG[lang].startsWith(kept), `the name as kept: ${kept}`);
        assert.ok((await pill.getAttribute('aria-label')).includes(kept), 'its words stay whole for a screen reader');
        assert.match(await pill.getAttribute('aria-label'), lang === 'fr' ? /sonne/ : /ring/i);
        assert.ok((await alert.innerText()).includes(kept), 'the name is in the alert');
        await shoot('sonne-nom-long');

        book.start('cuisine', { name: lang === 'fr' ? 'Riz' : 'Rice', seconds: 1 });
        clock.offset += 3000;
        await me.until('two ring', async () => (await alert.locator('button').innerText()) === (lang === 'fr' ? 'Tout arrêter' : 'Stop all'), 8000);
        await room('two ring');
        await shoot('sonnent-deux');
        await alert.locator('button').click();
        await me.until('quiet', async () => !(await shown(alert)) && !(await shown(pill)), 8000);

        for (const [i, n] of ['Sauce', 'Pasta', 'Oven', 'Soup', 'Tea', 'Rice'].entries()) book.start('cuisine', { name: n, seconds: 300 + i * 200 });
        await me.until('six', async () => /6/.test((await pill.getAttribute('aria-label').catch(() => '')) ?? ''));
        await room('six running');
        await shoot('six');
        assert.deepEqual(me.errors, []);
    });
}
