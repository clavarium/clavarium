/* A PANE LEFT IN COPY MODE BY A SCREEN GONE (19-12, #646): a double click on the terminal puts its pane in copy
   mode and leaves it 0.3 s later, from that screen. The machine put to sleep within those 0.3 s, the screen was
   gone before: the pane woke still in the mode, and every key typed after the wake went to copy mode -- the
   terminal looked live and nothing reached the tool (touch.e2e « with the lock on », 1 run in 4 under load).
   The screen that comes alone to it now has the mode left (server/tmux.mjs). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { bench, tmuxOf, SKIP } from './bench.mjs';

test('a double click, the machine asleep within 0.3 s, then woken: what is typed reaches the tool', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('clicked', 'Shell', { chat: false });
    const inMode = () => spawnSync('tmux', ['-L', tmuxOf('clicked'), 'display-message', '-p', '-t', '=main:', '#{pane_in_mode}'], { encoding: 'utf8' }).stdout.trim();
    /* The double click, and the sleep asked at once: the pane is left in copy mode, its screen gone (tried
       again if the 0.3 s ran out first on a loaded host -- what is checked is the pane left so). */
    let left = false;
    for (let round = 0; round < 3 && !left; round++) {
        if (round > 0) {
            await me.page.reload();
            await me.page.locator('#notice-action', { hasText: 'Wake it' }).click();
            await me.until('awake', async () => (await me.state()) === 'live', 30_000);
        }
        await me.page.locator('#terminal').dblclick();
        await me.until('in copy mode by the double click', async () => inMode() === '1', 5_000);
        const asleep = await me.api('/api/conversations/clicked/machine', { action: 'sleep' });
        assert.ok([200, 202].includes(asleep.status), `put to sleep (${asleep.status})`);
        await me.until('asleep', async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'clicked')?.asleep === true, 30_000);
        left = inMode() === '1';
    }
    assert.ok(left, 'the pane was left in copy mode when its screen went away');
    await me.page.reload();
    await me.page.locator('#notice-action', { hasText: 'Wake it' }).click();
    await me.until('awake', async () => (await me.state()) === 'live', 30_000);
    await me.until('the mode was left for the screen alone there', async () => inMode() === '0', 10_000);
    await me.type('echo typed-$((40 + 2))');
    await me.printed('typed-42', 20_000);
    assert.deepEqual(me.errors, []);
});
