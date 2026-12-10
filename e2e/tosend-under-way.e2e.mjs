/* To send: a send still under way when the page comes back (left, reloaded) is said "Sending…" on its row, joined,
   and what became of it is said when it ends -- as when the page never left. With CLAVARIUM_SHOTS set to a directory,
   each page is also saved there as a picture. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const ENV = { PATH: process.env.PATH, HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Robin', GIT_AUTHOR_EMAIL: 'robin@example.com', GIT_COMMITTER_NAME: 'Robin', GIT_COMMITTER_EMAIL: 'robin@example.com' };
const git = (cwd, ...argv) => execFileSync('git', argv, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const SHOTS = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

test('To send: a send under way is said and joined when the page comes back', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.create('coder');
    const remote = join(b.dir, 'site.git');
    git(b.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    const seed = join(b.dir, 'site-seed');
    git(b.dir, 'clone', '--quiet', remote, seed);
    writeFileSync(join(seed, 'README.md'), '# site\n'); git(seed, 'add', 'README.md'); git(seed, 'commit', '--quiet', '-m', 'Start'); git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
    await me.api('/api/resources', { name: 'site', type: 'git' });
    await me.api('/api/git/site/remote', { url: remote });
    await me.api('/api/conversations/coder/resources', { resource: 'site', access: 'write' });
    await me.until('the origin is kept', async () => (await me.api('/api/git/site/keep')).body.origin?.ok === true, 20_000);
    const work = join(b.dir, 'data', 'resources', 'site');
    git(work, 'fetch', '-q', join(b.dir, 'data', 'resources', 'site-origin'), '+refs/heads/*:refs/remotes/origin/*');
    git(work, 'reset', '-q', '--hard', 'origin/main');
    writeFileSync(join(work, 'contact.html'), 'contact\n'); git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', 'Add contact');
    /* The remote takes its time: the push is under way for a while. */
    writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\nsleep 8\nexit 0\n', { mode: 0o755 });

    const page = me.page;
    for (const [w, h, label] of [[1024, 768, 'desktop'], [390, 844, 'phone']]) {
        if (label === 'phone') {
            /* Once more, something new to send. */
            writeFileSync(join(work, `${label}.txt`), `${label}\n`); git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', `Add ${label}`);
        }
        await page.setViewportSize({ width: w, height: h });
        const open = async () => {
            await page.locator('#view-assets').click();
            const entry = page.locator('#cassets-rows .as-row[data-asset="send:all"]');
            await me.until('To send is offered', async () => await entry.isVisible());
            await entry.click();
        };
        await open();
        const row = page.locator('#cassets-detail .ts-row[data-repo="site"]');
        const go = page.locator('#cassets-detail [data-act="send-all"]');
        await me.until('read', async () => /all read$/.test(await page.locator('#cassets-detail .ts-progress').innerText().catch(() => '')), 30_000);
        await go.click();   /* the checks */
        await me.until('checked', async () => /^Send/.test(await go.innerText()), 30_000);
        await go.click(); await go.click();   /* Send, then yes */
        await me.until('sending', async () => /Sending/.test(await row.innerText().catch(() => '')), 10_000);
        /* The page leaves and comes back. */
        await page.reload();
        await me.until('the page is back', async () => await page.locator('#view-assets').isVisible(), 20_000);
        await open();
        await me.until('still said: Sending…', async () => /Sending/.test(await row.innerText().catch(() => '')), 15_000);
        await shot(page, `${label}-to-send-under-way`);
        await me.until('what became of it', async () => /✓ Sent to main/.test(await row.innerText().catch(() => '')), 40_000);
        assert.doesNotMatch(await row.innerText(), /Sending/);
        await me.until('what went, not offered again', async () => page.evaluate(() => !document.querySelector('#cassets-detail .ts-row[data-repo="site"] input[type=checkbox]')?.checked), 10_000);
        await shot(page, `${label}-to-send-sent`);
    }
});
