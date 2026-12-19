/* A MESSAGE STAYS WHOLE WHILE IT IS READ (02-12, then Parley 0.17.121 on 16-12): it folded 15 s after a newer one
   came, while the owner was still reading it; then once the reader's own scroll took it off the screen. Now:
   what is new (the agent's latest turn) stays whole, on screen or scrolled past -- a long message folds only
   when the person comes back to the chat, never under their eyes -- and what they read does not move. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const at = (s) => new Date(Date.now() - 120_000 + s * 1000).toISOString();
const id = (x) => `${x}-0000-4000-8000-000000000000`.slice(0, 36);
const line = (x, s, rest) => `${JSON.stringify({ id: id(x), at: at(s), ...rest })}\n`;
const para = (n, w) => Array.from({ length: n }, (_, i) => `${w} ${i + 1}: a line long enough to take some room on a tablet, so that the message is tall.`).join('\n\n');

test('a message stays whole while it is read, on screen or scrolled past, the reading kept in place', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('fold'); await me.api('/api/conversations/fold/talk', { on: true });
    const file = join(b.dir, 'data', 'work', 'fold', '.parley', 'from-agent.jsonl');
    writeFileSync(file, line('f1', 0, { kind: 'say', short: 'The first, in short.', text: para(6, 'First') }));
    const context = await me.page.context().browser().newContext({ viewport: { width: 660, height: 900 }, hasTouch: true, isMobile: true });
    await context.addCookies(await me.page.context().cookies());
    const page = await context.newPage(); await page.setExtraHTTPHeaders(me.headers ?? {});
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${b.origin}/?c=fold`);
    const thread = page.locator('#simple-thread .parley-thread');
    const first = page.locator(`#simple-thread .parley-said[data-id="${id('f1')}"]`);
    const whole = async () => (await first.locator('.parley-md').count()) > 0;
    await first.waitFor({ state: 'visible', timeout: 30_000 });
    /* A short newer one: the first stays on screen, and whole -- past the old 15 s. */
    appendFileSync(file, line('f2', 1, { kind: 'say', text: 'A newer message.' }));
    await page.locator(`#simple-thread .parley-said[data-id="${id('f2')}"]`).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(17_000);
    assert.equal(await whole(), true, 'on screen 17 s after a newer one: still whole');
    /* A tall newest pushes it up and off, the thread following by itself: still whole. */
    appendFileSync(file, line('f3', 2, { kind: 'say', text: para(14, 'Third') }));
    const third = page.locator(`#simple-thread .parley-said[data-id="${id('f3')}"]`);
    await third.waitFor({ timeout: 30_000 }); await page.waitForTimeout(800);
    assert.equal(await whole(), true, 'moved off by the thread, not by the reader: whole');
    /* The reader goes up to it, then scrolls down past it with the wheel: still whole, and the third does not jump. */
    await first.scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    const box = await thread.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const firstBox = await first.boundingBox();
    const before = (await third.boundingBox()).y;
    const scrollWas = await thread.evaluate((e) => e.scrollTop);
    await page.mouse.wheel(0, firstBox.y + firstBox.height - box.y + 40); await page.waitForTimeout(800);
    const moved = await thread.evaluate((e, was) => e.scrollTop - was, scrollWas);
    const after = (await third.boundingBox()).y;
    assert.equal(await whole(), true, 'scrolled past by the reader: still whole, never folded under their eyes');
    /* Where the third is: only where the reader's scroll took it -- nothing above it moved it. */
    const wheelBy = firstBox.y + firstBox.height - box.y + 40;
    assert.ok(Math.abs(before - wheelBy - after) < 30, `the third moved by the reader's scroll only (${before} - ${wheelBy} -> ${after}; scrollTop ${moved})`);
    const y1 = (await third.boundingBox()).y; await page.waitForTimeout(600); const y2 = (await third.boundingBox()).y;
    assert.ok(Math.abs(y1 - y2) < 2, `what is read stays where it is (${y1} then ${y2})`);
    const top = await page.evaluate(() => { const t = document.querySelector('#simple-thread .parley-thread'); const r = t.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return el?.closest('.parley-said')?.dataset.id ?? ''; });
    assert.notEqual(top, id('f1'), 'the one scrolled past is not pulled back on screen');
    /* Writing in the chat on a touch screen: the sizes seen are told once, and taken (02-12, the tablet's keyboard). */
    const told = page.waitForResponse((r) => r.url().endsWith('/api/seen-size'), { timeout: 10_000 });
    await page.locator('#simple-thread textarea:visible').last().tap();
    assert.equal((await told).status(), 204, 'the sizes seen, taken');
    if (process.env.CLAVARIUM_E2E_SHOTS) await page.screenshot({ path: join(process.env.CLAVARIUM_E2E_SHOTS, 'fold-tablet.png') });
    assert.deepEqual(errors, []); await context.close();
});
