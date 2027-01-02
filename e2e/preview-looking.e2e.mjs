import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE FILE OPEN, TOLD TO THE AI (preview context): a chip "Looking at: name" above the chat's box while a file of its
   folders is shown; the message carries it to the AI (its `about`, read by `parley read`), the person's bubble does not;
   the cross leaves it out of that one message; gone when the file is closed. */
const at = (s) => new Date(Date.now() - 60_000 + s * 1000).toISOString();
const line = (id, s, rest) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: at(s), ...rest })}\n`;
const sentOf = (work) => { try { return readFileSync(join(work, '.parley', 'to-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('a file open: its chip, its line to the AI, the cross for one message, gone on close', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('reader');
    assert.equal((await me.api('/api/conversations/reader/talk', { on: true })).status, 200);
    const work = join(b.dir, 'data', 'work', 'reader');
    writeFileSync(join(work, 'report.md'), '# Report\n\nSales grew by 12 %.\n');
    writeFileSync(join(work, '.parley', 'from-agent.jsonl'), line('r1', 0, { kind: 'say', text: 'The report is in /work/report.md.' }));
    const { page } = me;
    await page.goto(`${b.origin}/?c=reader`);
    const thread = page.locator('#simple-thread');
    await me.until('its message', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 1);
    assert.equal(await page.locator('#looking-chip').count(), 0, 'no file open: no chip');

    await thread.locator('.parley-pathlink', { hasText: '/work/report.md' }).click();
    await me.until('the file is shown', async () => (await page.locator('#preview-body').innerText().catch(() => '')).includes('Sales grew'));
    const chip = page.locator('#viewer-chat #looking-chip');
    await me.until('the chip', async () => (await chip.count()) === 1);
    assert.equal(await chip.locator('.looking-text').innerText(), 'Looking at: report.md');
    assert.equal(await chip.evaluate((c) => c.nextElementSibling?.className.includes('parley-') ?? false), true, 'above the box, inside the composer');

    /* Sent with it open: the AI's input has the line; the bubble does not. */
    await thread.locator('textarea.parley-box').fill('what is on page one?');
    await thread.locator('.parley-send').click();
    await me.until('it reached the tool', async () => sentOf(work).some((m) => m.text === 'what is on page one?'));
    assert.equal(sentOf(work).find((m) => m.text === 'what is on page one?').about?.label, 'Open on screen: report.md');
    assert.equal((await thread.locator('.parley-said[data-from=person]').last().innerText()).includes('Open on screen'), false, 'not in the bubble');

    /* The cross: this message goes without it, the chip is back for the next. */
    await chip.locator('.looking-drop').click();
    assert.equal(await page.locator('#looking-chip').count(), 0);
    await thread.locator('textarea.parley-box').fill('and without the file');
    await thread.locator('.parley-send').click();
    await me.until('it reached the tool', async () => sentOf(work).some((m) => m.text === 'and without the file'));
    assert.equal(sentOf(work).find((m) => m.text === 'and without the file').about, undefined);
    await me.until('the chip is back', async () => (await page.locator('#looking-chip').count()) === 1);

    /* Closed: gone. */
    await page.locator('#preview-close').click();
    await me.until('the file is closed', async () => !(await page.locator('#viewer').isVisible()));
    assert.equal(await page.locator('#looking-chip').count(), 0);
});
