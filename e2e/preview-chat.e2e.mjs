import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* THE CHAT BESIDE A FILE (18-12, web/chatdock.js): a file opened from a conversation whose chat is on brings the chat
   along -- the very chat, moved, never a copy: its draft, its bar, its settings button. Wide and on its side, the whole
   chat on the right; upright, its bar under the file, its AI's last words on one line, the thread on demand. Closed,
   the chat is back exactly where it was. */
const at = (s) => new Date(Date.now() - 60_000 + s * 1000).toISOString();
const line = (id, s, rest) => `${JSON.stringify({ id: `${id}-0000-4000-8000-000000000000`.slice(0, 36), at: at(s), ...rest })}\n`;
const sentOf = (work) => { try { return readFileSync(join(work, '.parley', 'to-agent.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

/* Where the chat is, and whether it is the one marked before the move. */
const place = (page) => page.evaluate(() => { const c = document.getElementById('simple-thread'); return { parent: c.parentElement.id, next: c.nextElementSibling?.id ?? '', marked: c.dataset.e2eMark === 'same', box: c.querySelector('textarea.parley-box')?.value ?? null, modal: document.getElementById('viewer').getAttribute('aria-modal'), chats: document.querySelectorAll('.parley-composer').length }; });

test('a file opened from the chat: the same chat beside it (wide), or its bar under it (upright); turned while open; put back on close', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('reader');
    assert.equal((await me.api('/api/conversations/reader/talk', { on: true })).status, 200);
    const work = join(b.dir, 'data', 'work', 'reader');
    writeFileSync(join(work, 'report.md'), '# Report\n\nSales grew by 12 %.\n');
    writeFileSync(join(work, '.parley', 'from-agent.jsonl'), line('r1', 0, { kind: 'say', text: 'The report is in /work/report.md.' }) + line('r2', 1, { kind: 'say', text: 'I read along with you.' }));
    const { page } = me;
    await page.goto(`${b.origin}/?c=reader`);
    const thread = page.locator('#simple-thread');
    await me.until('its messages', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 2);
    await page.evaluate(() => { document.getElementById('simple-thread').dataset.e2eMark = 'same'; });
    await thread.locator('textarea.parley-box').fill('half written');
    const home = await place(page);
    assert.deepEqual([home.parent, home.next], ['simple', 'chat-turn']);

    /* WIDE (1200 x 760): the whole chat on the right of the file, the window not modal. */
    await thread.locator('.parley-pathlink', { hasText: '/work/report.md' }).click();
    await me.until('the file is shown', async () => (await page.locator('#preview-body').innerText().catch(() => '')).includes('Sales grew'));
    let p = await place(page);
    assert.deepEqual(p, { parent: 'viewer-chat', next: '', marked: true, box: 'half written', modal: 'false', chats: 1 }, 'the same chat, its draft, moved');
    const side = await page.evaluate(() => { const body = document.getElementById('preview-body').getBoundingClientRect(); const chat = document.getElementById('viewer-chat').getBoundingClientRect(); return { right: chat.left >= body.right - 1, wide: body.width > chat.width * 1.5, thread: getComputedStyle(document.querySelector('#viewer-chat .parley-main')).display }; });
    assert.deepEqual(side, { right: true, wide: true, thread: 'flex' });
    assert.equal(await page.locator('#viewer-last').isVisible(), false, 'no last-words line: the thread is there');
    /* Written in and sent from there: it reaches the tool. */
    await thread.locator('textarea.parley-box').fill('half written, then finished');
    await thread.locator('.parley-send').click();
    await me.until('it reached the tool', async () => sentOf(work).some((m) => m.text === 'half written, then finished'));
    /* Escape in the chat is the chat's: the file stays open. */
    await thread.locator('textarea.parley-box').press('Escape');
    assert.equal(await page.locator('#viewer').isVisible(), true);

    /* TURNED UPRIGHT while open (820 x 1180): nothing moves; its bar and settings under the file, the thread folded. */
    await page.setViewportSize({ width: 820, height: 1180 });
    await me.until('its last words on one line', async () => (await page.locator('#viewer-last-text').innerText().catch(() => '')) === 'I read along with you.');
    p = await place(page);
    assert.deepEqual([p.parent, p.marked], ['viewer-chat', true]);
    const upright = await page.evaluate(() => { const body = document.getElementById('preview-body').getBoundingClientRect(); const bar = document.querySelector('#viewer-chat .parley-composer').getBoundingClientRect(); return { under: bar.top >= body.bottom - 1, thread: getComputedStyle(document.querySelector('#viewer-chat .parley-main')).display }; });
    assert.deepEqual(upright, { under: true, thread: 'none' });
    /* Its settings button, there: the dictation modes in reach while reading. */
    await thread.locator('.parley-prefs-open').click();
    assert.equal(await thread.locator('.parley-prefs-menu .parley-dictation').isVisible(), true);
    await thread.locator('.parley-prefs-open').click();
    /* The thread on demand, and folded again. */
    await page.locator('#viewer-last').click();
    assert.equal(await page.locator('#viewer-last').getAttribute('aria-expanded'), 'true');
    assert.equal(await thread.locator('.parley-main').isVisible(), true);
    await page.locator('#viewer-last').click();
    assert.equal(await thread.locator('.parley-main').isVisible(), false);

    /* Its last words cite a file (#662, 19-12): its path read as text on the line, never "The page is ." */
    appendFileSync(join(work, '.parley', 'from-agent.jsonl'), line('r3', 2, { kind: 'say', text: 'The page is /work/report.md.' }));
    /* With CLAVARIUM_SHOTS: the line upright on a tablet and a phone, light and dark (before the check: a failing run shows it too). */
    if (process.env.CLAVARIUM_SHOTS) {
        await me.until('its third message', async () => (await thread.locator('.parley-said[data-from=agent]').count()) === 3);
        await page.waitForTimeout(800);
        for (const [width, height, screen] of [[820, 1180, 'tablet'], [390, 844, 'phone']]) {
            for (const scheme of ['light', 'dark']) {
                await page.setViewportSize({ width, height });
                await page.evaluate((s) => document.querySelector(`#theme [data-theme="${s}"]`)?.click(), scheme);
                await page.waitForTimeout(400);
                await page.screenshot({ path: join(process.env.CLAVARIUM_SHOTS, `last-words-${process.env.CLAVARIUM_SHOTS_TAG ?? 'run'}-${screen}-${scheme}.png`) });
            }
        }
        await page.setViewportSize({ width: 820, height: 1180 });
    }
    await me.until('the path on the last-words line', async () => (await page.locator('#viewer-last-text').innerText().catch(() => '')) === 'The page is /work/report.md.');

    /* Closed: back exactly where it was, the window modal again. */
    await page.locator('#preview-close').click();
    p = await place(page);
    assert.deepEqual(p, { parent: 'simple', next: 'chat-turn', marked: true, box: '', modal: 'true', chats: 1 });
    assert.equal(await page.locator('#viewer-chat').isVisible(), false);

    assert.deepEqual(me.errors, []);
});
