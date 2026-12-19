/* THE AI PROPOSES, THE PERSON DECIDES (#618, server/proposals.mjs). Its AI cannot change its settings: it proposes,
   through Tether (`tether propose settings machine memory=2G`), and the proposal is a card in its chat -- the approval
   card of every Tether call: what it is now -> what it becomes, Refuse / Apply, « Change... » to Settings with the
   value already picked there. Applied: its machine is made larger by the very path of Settings; refused: the AI told.
   A picture of the card on a computer, a tablet and a phone, light and dark, when CLAVARIUM_PROPOSE_AUDIT names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SCREENS = [['desk', 1280, 800], ['tablet', 820, 1180], ['phone', 390, 844]];

test('a setting its AI proposes: a card in its chat, « Change... » opens Settings with it picked, Apply makes it so, Refuse tells the AI', { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_PROPOSE_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t);
    const me = await b.person();
    await me.create('asker');
    assert.equal((await me.api('/api/conversations/asker/talk', { on: true })).status, 200);
    const side = join(b.dir, 'kept-work', 'asker', 'work', '.tether');
    mkdirSync(side, { recursive: true });
    const ask = (id, args) => appendFileSync(join(side, 'asks.jsonl'), `${JSON.stringify({ id, op: 'propose', args: { target: 'settings', ...args }, at: new Date().toISOString() })}\n`);
    const answers = join(side, 'answers.jsonl');
    const answerOf = (id) => (existsSync(answers) ? readFileSync(answers, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((a) => a.ask === id && a.held !== true) : undefined);
    const memoryNow = (await me.api('/api/conversations')).body.find((c) => c.name === 'asker').memoryMb;
    const want = memoryNow >= 2048 ? memoryNow * 2 : 2048;
    ask('p1', { item: 'machine', values: { memory: `${want}M`, tried: 'ran the tests one file at a time' }, why: 'the build was killed at 97 % memory' });
    const page = me.page;
    await page.locator('#view-chat').click();
    const card = page.locator('#simple-thread .parley-request:not([data-state])').first();
    await me.until('the proposal is a card in the thread', async () => (await card.count()) > 0, 30_000);
    assert.match(await card.locator('.parley-request-title').innerText(), /Bigger machine/);
    assert.match(await card.locator('.parley-request-sub').innerText(), /Memory .+ → .+GB/);
    assert.match(await card.locator('.parley-request-yes').innerText(), /^Yes|Apply/);
    assert.equal(await card.locator('.parley-request-always').count(), 0, 'never « Always »');
    const sizeWords = (mb) => (mb >= 1024 ? `${Number.isInteger(mb / 1024) ? mb / 1024 : (mb / 1024).toFixed(1)} GB` : `${mb} MB`);

    /* Its pictures: every screen, light and dark, unfolded. */
    const screens = out ? SCREENS : [SCREENS[0]];
    for (const scheme of out ? ['light', 'dark'] : ['light']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await page.reload(); await page.locator('#view-chat').click();
        await me.until('the card again', async () => (await card.count()) > 0, 20_000);
        for (const [name, width, height] of screens) {
            await page.setViewportSize({ width, height });
            /* The thread may draw the card again meanwhile (a refresh): unfolded and in view, tried until it holds. */
            await me.until('the card unfolded, in view', async () => { try {
                if (await card.locator('.parley-request-head').getAttribute('aria-expanded', { timeout: 2000 }) !== 'true') await card.locator('.parley-request-head').click({ timeout: 2000 });
                await card.scrollIntoViewIfNeeded({ timeout: 2000 });
                return await card.locator('.parley-request-head').getAttribute('aria-expanded', { timeout: 2000 }) === 'true';
            } catch { return false; } }, 20_000);
            const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            assert.equal(wide, false, `${name}: nothing wider than the screen`);
            if (out) await page.screenshot({ path: join(out, `propose-${name}-${scheme}.png`) });
        }
    }
    await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
    const last = out ? 'dark' : 'light';

    /* « Change... »: Settings › Machine, the proposed memory already picked; nothing applied by opening it. */
    const change = card.getByRole('button', { name: /Change/ });
    if (await change.count()) {
        await change.click();
        await me.until('its memory picked in Settings', async () => (await page.locator('#machine-memory').isVisible()) && (await page.locator('#machine-memory').inputValue()) === String(want), 15_000);
        if (out) await page.screenshot({ path: join(out, `propose-change-desk-${last}.png`) });
        assert.equal((await me.api('/api/conversations')).body.find((c) => c.name === 'asker').memoryMb, memoryNow, 'not applied by opening Settings');
        await page.keyboard.press('Escape');
        await page.goto(`${b.origin}/?c=asker`); await page.locator('#view-chat').click();
        await me.until('the card again', async () => (await card.count()) > 0, 20_000);
    }

    /* Apply: its size made so by the path of Settings; the AI hears it. */
    await card.locator('.parley-request-yes').click();
    await me.until('the AI is told it was applied', async () => Boolean(answerOf('p1')), 30_000);
    assert.equal(answerOf('p1').ok, true, answerOf('p1').text);
    assert.match(answerOf('p1').text, new RegExp(`memory ${sizeWords(want)}`));
    await me.until('its memory is the new one', async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'asker').memoryMb === want, 30_000);

    /* Refuse: the card closes, the AI is told, nothing changes. */
    ask('p2', { item: 'machine', values: { memory: `${want * 2}M`, tried: 'stopped the idle database' }, why: 'still short' });
    const second = page.locator('#simple-thread .parley-request:not([data-state])').first();
    await me.until('a second card', async () => (await second.count()) > 0, 30_000);
    await second.locator('.parley-request-no').click();
    await me.until('the AI is told it was refused', async () => Boolean(answerOf('p2')), 30_000);
    assert.equal(answerOf('p2').ok, false);
    assert.equal((await me.api('/api/conversations')).body.find((c) => c.name === 'asker').memoryMb, want);
    /* The refused card offers Undo for a few minutes (server/proposals.mjs, LIMITS.undoMinutes). */
    const undo = page.locator('#simple-thread button', { hasText: 'Undo' }).last();
    await me.until('Undo offered', async () => (await undo.count()) > 0 && await undo.isVisible(), 30_000);
    await page.waitForTimeout(1000);
    if (out) await page.screenshot({ path: join(out, `propose-decided-desk-${last}.png`) });
});
