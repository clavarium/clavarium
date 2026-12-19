/* ITS AI TOOL'S OWN WORKING LOG (18-12, server/retention.mjs, its tool's tidy in config/launch): in its Machine
   chapter, after how long it is archived and deleted (a week, 3 months by default), what it uses and how much is
   archived, and Restore -- the tool's own tidy run in its machine. A picture on a computer, a tablet and a phone, light and dark, when
   CLAVARIUM_HISTORY_SHOTS names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SCREENS = [['desk', 1280, 800], ['tablet', 820, 1180], ['phone', 390, 844]];
const SHELL = { id: 'shell', label: 'Shell', instructions: '.tool/RULES.md', state: { keep: ['.bash_history'] }, tidy: 'claude-code-tidy.sh', command: ['bash', '--norc', '--noprofile', '-c', 'exec env "$@" bash --norc --noprofile', 'tool', 'PS1=ready> '], memoryMb: 768, install: [] };

test("The AI tool's history: archived after a week, deleted after 3 months, what it uses, Restore", { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_HISTORY_SHOTS; if (out) mkdirSync(out, { recursive: true });
    const OTHER = { id: 'other', label: 'Other tool', instructions: '.other/RULES.md', command: ['env', 'PS1=other> ', 'bash', '--norc', '--noprofile'], memoryMb: 768, install: [] };
    const b = await bench(t, { tools: [SHELL, OTHER] }); const me = await b.person();
    await me.create('talky', 'Shell', { chat: false });
    /* Its sessions, in its machine's home: one of today, one archived two months ago (with its sub-agents). */
    const sessions = join(b.dir, 'vms', 'clv-talky', 'root', 'home', 'ubuntu', '.claude', 'projects', '-work');
    mkdirSync(join(sessions, 'old', 'subagents'), { recursive: true });
    writeFileSync(join(sessions, 'today.jsonl'), `${'{"line":"today"}\n'.repeat(40_000)}`);
    writeFileSync(join(sessions, 'old.jsonl'), `${'{"line":"old"}\n'.repeat(400_000)}`);
    writeFileSync(join(sessions, 'old', 'subagents', 'a.jsonl'), '{"agent":1}\n');
    execFileSync('gzip', [join(sessions, 'old.jsonl'), join(sessions, 'old', 'subagents', 'a.jsonl')]);
    const ago = new Date(Date.now() - 60 * 24 * 60 * 60_000);
    for (const f of ['old.jsonl.gz', 'old/subagents/a.jsonl.gz']) utimesSync(join(sessions, f), ago, ago);
    const page = me.page;
    const open = async () => {
        await page.locator('#folders').click();
        await me.chapter('machine');
        await me.until('its history row', async () => page.locator('#history-box').isVisible());
        await me.until('what it uses', async () => /archived/.test(await page.locator('#history-used').innerText()));
    };
    await open();
    assert.equal(await page.locator('#history-archive').inputValue(), '1w');
    assert.equal(await page.locator('#history-keep').inputValue(), '3m');
    assert.equal(await page.locator('#history-archive option:checked').innerText(), '1 week');
    assert.equal(await page.locator('#history-keep option:checked').innerText(), '3 months');
    assert.match(await page.locator('#history-box').innerText(), /Its own working log, not the chat/);
    assert.match(await page.locator('#history-used').innerText(), /^Uses \d+(\.\d)? (MB|GB) · \d+(\.\d)? (MB|GB) archived$/);
    assert.equal(await page.locator('#history-restore').isVisible(), true);
    assert.equal(await page.getByRole('button', { name: 'Restore archived' }).count(), 1);
    /* Each select says what it is: its label. */
    assert.equal(await page.getByLabel('Archive history after').count(), 1);
    assert.equal(await page.getByLabel('Delete history after').count(), 1);
    for (const scheme of out ? ['light', 'dark'] : []) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
        await page.reload(); await open();
        for (const [name, width, height] of SCREENS) {
            await page.setViewportSize({ width, height });
            await page.locator('#history-box').scrollIntoViewIfNeeded();
            const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            assert.equal(wide, false, `${name}: nothing wider than the screen`);
            await page.screenshot({ path: join(out, `history-${name}-${scheme}.png`) });
        }
    }
    await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
    /* An AI whose tool has no tidy: said, never silently; no choice offered for it. */
    await me.create('quiet', 'Other tool', { chat: false });
    await page.locator('#folders').click();
    await me.chapter('machine');
    await me.until('its line', async () => /History of Other tool: not managed yet/.test(await page.locator('#history-box').innerText().catch(() => '')));
    assert.equal(await page.locator('#history-archive-row').isVisible(), false);
    if (out) for (const [name, width, height] of [SCREENS[0], SCREENS[2]]) {
        await page.setViewportSize({ width, height });
        await page.locator('#history-box').scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(out, `history-unmanaged-${name}.png`) });
    }
    await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
    await page.goto(`${b.origin}/?c=talky`);
    await page.locator('#folders').click();
    await me.chapter('machine');
    await me.until('its history again', async () => page.locator('#history-keep').isVisible());
    /* Deleted after 2 years: kept with it. */
    await page.locator('#history-keep').selectOption('2y');
    await me.until('kept', async () => (await me.api('/api/conversations/talky/history')).body.keep === '2y');
    /* Restore: the archived session plain again in its machine, nothing archived left, the button gone. */
    await page.locator('#history-restore').click();
    await me.until('restored', async () => existsSync(join(sessions, 'old.jsonl')) && !existsSync(join(sessions, 'old.jsonl.gz')));
    assert.ok(existsSync(join(sessions, 'old', 'subagents', 'a.jsonl')));
    await me.until('nothing archived said', async () => !/archived/.test(await page.locator('#history-used').innerText()));
    assert.equal(await page.locator('#history-restore').isVisible(), false);
    if (out) { await page.locator('#history-box').scrollIntoViewIfNeeded(); await page.screenshot({ path: join(out, 'history-desk-after-restore.png') }); }
    assert.deepEqual(me.errors, []);
});
