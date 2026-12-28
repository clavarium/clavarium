import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE QUESTION BESIDE ITS ANSWERS (#718, 22-12): a card waiting for an answer, scrolled out of sight, puts its choices
   in the bar above the box -- and the person saw buttons with no question. Now one line of the question sits right
   above them, on the same screen; a tap on it goes back to the card in the thread and lights it for a moment. */
const at = (s) => new Date(Date.now() - 120_000 + s * 1000).toISOString();
const line = (n, s, rest) => `${JSON.stringify({ id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, at: at(s), ...rest })}\n`;
const QUESTION = 'Which lawyer is this about: the one of the file of the 6th, or another?';

for (const phone of [true, false]) {
    test(`the question is beside the answers in the bar, and a tap reaches the card (${phone ? 'phone' : 'desktop'})`, { skip: SKIP }, async (t) => {
        const b = await bench(t);
        const me = await b.person({ phone });
        await me.create('lawyer');
        assert.equal((await me.api('/api/conversations/lawyer/talk', { on: true })).status, 200);
        const work = join(b.dir, 'data', 'work', 'lawyer');
        let rows = line(1, 0, { kind: 'ask', text: QUESTION, choices: ['The one of the 6th', 'Another lawyer', 'Not now'] });
        for (let i = 0; i < 9; i++) rows += line(10 + i, 1 + i, { kind: 'say', text: `Note ${i}: I read the whole thread again and nothing else is waiting for an answer, so nothing is closed. `.repeat(3) });
        writeFileSync(join(work, '.parley', 'from-agent.jsonl'), rows);
        const { page } = me;
        await page.goto(`${b.origin}/?c=lawyer`);
        const thread = page.locator('#simple-thread');
        await me.until('its messages', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 10);
        const chips = thread.locator('.parley-quick .parley-answer');
        await me.until('its answers in the bar', async () => (await chips.first().isVisible().catch(() => false)));
        /* The card itself is out of sight (above): only its answers are in the bar. */
        const ask = thread.locator('.parley-said[data-asking=true]');
        const inView = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); const th = document.getElementById('simple-thread').querySelector('.parley-thread').getBoundingClientRect(); return r.bottom > th.top && r.top < th.bottom; });
        assert.equal(await inView(ask.locator('.parley-choices')), false, 'its own buttons are scrolled away');
        /* The question, on a line, above the answers, in the same screen. */
        const q = page.locator('.ask-line');
        assert.equal(await q.isVisible(), true, 'a line of the question above the answers');
        assert.match(await q.innerText(), /Which lawyer is this about/);
        const geo = await page.evaluate(() => {
            const a = document.querySelector('.ask-line').getBoundingClientRect(); const c = document.querySelector('.parley-quick .parley-answer').getBoundingClientRect();
            return { above: a.bottom <= c.top + 1, onScreen: a.top >= 0 && c.bottom <= innerHeight, oneLine: a.height < 60 };
        });
        assert.deepEqual(geo, { above: true, onScreen: true, oneLine: true });
        /* A tap: the card is reached and lit for a moment, its whole question readable. */
        await q.click();
        await me.until('the card is in sight', async () => inView(ask));
        assert.equal(await ask.evaluate((n) => n.classList.contains('parley-flash')), true, 'lit');
        assert.match(await ask.innerText(), /Which lawyer is this about: the one of the file of the 6th, or another\?/);
        /* Its own buttons now in sight: the line is gone, the choices are not shown twice. */
        await me.until('no line beside choices already shown', async () => !(await q.isVisible()));
    });
}
