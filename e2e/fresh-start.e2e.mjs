/* ITS FRESH START (18-12, server/freshstart.mjs): in its Machine chapter, under « When its tool starts », whether its AI
   is suggested a fresh start once a week (on by default), and « Start fresh now », asked first. Done: its tool starts
   again in a new session (its last one not taken up), said. A picture on a computer, a tablet and a phone, light and
   dark, when CLAVARIUM_FRESH_SHOTS names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { bench, SKIP, tmuxOf, openView } from './bench.mjs';

const SCREENS = [['desk', 1280, 800], ['tablet', 820, 1180], ['phone', 390, 844]];

test('Fresh start: weekly suggestion on by default and turned off; Start fresh now, asked first, starts a new session', { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_FRESH_SHOTS; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('talky', 'Shell', { chat: false });
    const page = me.page;
    const started = () => spawnSync('tmux', ['-L', tmuxOf('talky'), 'list-panes', '-a', '-F', '#{pane_start_command}'], { encoding: 'utf8' }).stdout;
    const open = async () => {
        await openView(page, 'folders');
        await me.chapter('machine');
        await me.until('its fresh start row', async () => page.locator('#fresh-weekly-row').isVisible());
    };
    await open();
    const weekly = page.getByRole('switch', { name: 'Weekly fresh start' });
    assert.equal(await weekly.count(), 1);
    assert.equal(await weekly.getAttribute('aria-checked'), 'true', 'on by default');
    assert.equal(await page.getByRole('button', { name: 'Start fresh now' }).count(), 1);
    /* The confirmation, in the page, under its row: Cancel first. */
    await page.locator('#fresh-now').click();
    await me.until('asked first', async () => page.getByText('New session now? What runs stops.').isVisible());
    for (const scheme of out ? ['light', 'dark'] : []) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
        await page.reload(); await open();
        await page.locator('#fresh-now').click();
        await me.until('asked first', async () => page.getByText('New session now? What runs stops.').isVisible());
        for (const [name, width, height] of SCREENS) {
            await page.setViewportSize({ width, height });
            await page.locator('#resume-box').scrollIntoViewIfNeeded();
            const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            assert.equal(wide, false, `${name}: nothing wider than the screen`);
            await page.screenshot({ path: join(out, `fresh-${name}-${scheme}.png`) });
        }
    }
    await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
    if (!(await page.getByText('New session now?').isVisible())) await page.locator('#fresh-now').click();
    /* Cancel: nothing done. */
    await page.locator('#fresh-confirm-no').click();
    await me.until('closed', async () => !(await page.getByText('New session now?').isVisible()));
    /* Weekly: off, kept. */
    await weekly.click();
    await me.until('kept', async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'talky')?.weeklyFresh === false);
    assert.equal(await weekly.getAttribute('aria-checked'), 'false');
    /* Now: a new session, its last one not taken up -- even after a restart that would have taken it up. */
    await page.locator('#fresh-now').click();
    await page.locator('#fresh-confirm-yes').click();
    await me.until('said', async () => /^Started fresh at \S+/.test(await page.locator('#fresh-said').innerText()));
    assert.equal(await page.getByText('New session now?').isVisible(), false, 'the question closed once done');
    assert.equal(await page.locator('#fresh-now').isVisible(), true, 'its button back');
    await me.until('its tool started again', async () => /PS1=ready>/.test(started()));
    assert.doesNotMatch(started(), /RESUMED=1/, 'not its last session');
    assert.equal((await me.api('/api/conversations')).body.find((c) => c.name === 'talky')?.freshNext, undefined, 'for that start only');
    /* Done, in each theme and on each screen: the question closed, its line said. */
    for (const scheme of out ? ['light', 'dark'] : []) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
        await page.reload(); await open();
        await page.locator('#fresh-now').click();
        await page.locator('#fresh-confirm-yes').click();
        await me.until('said', async () => /^Started fresh at /.test(await page.locator('#fresh-said').innerText()));
        for (const [name, width, height] of SCREENS) {
            await page.setViewportSize({ width, height });
            await page.locator('#resume-box').scrollIntoViewIfNeeded();
            await page.screenshot({ path: join(out, `fresh-${name}-${scheme}-done.png`) });
        }
    }
    assert.deepEqual(me.errors, []);
});
