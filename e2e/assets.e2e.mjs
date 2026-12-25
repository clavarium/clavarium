/* The bar of a conversation (Chat | Terminal | Assets N, its settings), its
   own Assets, the server's Assets, the branch diagram and the review page --
   as the owner uses them, on a tablet and on a phone. With CLAVARIUM_SHOTS
   set to a directory, each page is also saved there as a picture. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP, openView, viewOn, hasView } from './bench.mjs';

const ENV = { PATH: process.env.PATH, HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Robin', GIT_AUTHOR_EMAIL: 'robin@example.com', GIT_COMMITTER_NAME: 'Robin', GIT_COMMITTER_EMAIL: 'robin@example.com' };
const git = (cwd, ...argv) => execFileSync('git', argv, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const SHOTS = process.env.CLAVARIUM_SHOTS;
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

/* A repository with a remote (main), the agent's main one commit ahead, and a branch dev. */
async function setUp(b, me) {
    const remote = join(b.dir, 'remote.git');
    git(b.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    const seed = join(b.dir, 'seed');
    git(b.dir, 'clone', '--quiet', remote, seed);
    writeFileSync(join(seed, 'README.md'), '# site\n'); git(seed, 'add', 'README.md'); git(seed, 'commit', '--quiet', '-m', 'Start'); git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
    await me.create('coder');
    await me.api('/api/resources', { name: 'site', type: 'git' });
    await me.api('/api/git/site/remote', { url: remote });
    await me.api('/api/resources', { name: 'notes' });
    await me.api('/api/conversations/coder/resources', { resource: 'site', access: 'write' });
    await me.api('/api/conversations/coder/resources', { resource: 'notes', access: 'read' });
    await me.until('the origin is kept', async () => (await me.api('/api/git/site/keep')).body.origin?.ok === true, 20_000);
    const work = join(b.dir, 'data', 'resources', 'site');
    git(work, 'fetch', '-q', join(b.dir, 'data', 'resources', 'site-origin'), '+refs/heads/*:refs/remotes/origin/*');
    git(work, 'reset', '-q', '--hard', 'origin/main');
    /* What the agent wrote is text: a subject and a file that look like markup stay text. */
    writeFileSync(join(work, 'light.js'), 'export function lightFor(job) {\n  const late = 10 * 60_000;\n  return job.age > late ? "orange" : "green";\n}\n');
    writeFileSync(join(work, 'page.html'), '<img src=x onerror="document.title=\'pwned\'">\n');
    git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', 'Adaptive <b>threshold</b> for the light');
    git(work, 'checkout', '--quiet', '-b', 'dev');
    writeFileSync(join(work, 'dev.txt'), 'dev\n'); git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', 'Work on dev');
    git(work, 'checkout', '--quiet', 'main');
    return { work, head: git(work, 'rev-parse', 'main') };
}

test('a conversation\'s bar, its Assets, the branch diagram and the review page', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const { head } = await setUp(b, me);
    const page = me.page;
    await page.setViewportSize({ width: 1024, height: 768 });
    /* The bar: no tool badge, no "live" in words, no pills, no Files; Chat | Terminal | Assets N; its settings. */
    for (const gone of ['#tool', '#chips', '#files-open', '#menu']) assert.equal(await page.locator(gone).isVisible(), false, gone);
    await me.until('Assets counts what it was given', async () => (await page.locator('#assets-count').innerText()) === '3', 'its work folder, a repository, a folder');
    assert.equal(await page.locator('#view-terminal').getAttribute('aria-pressed'), 'true');
    assert.equal(await (await hasView(page, 'folders')), true, 'its settings, at the end of the bar');
    /* Chat, then Terminal again. */
    await openView(page, 'chat');
    await me.until('the chat is shown', async () => (await viewOn(page, 'chat')) && await page.locator('#simple').isVisible());
    await openView(page, 'terminal');
    await me.until('the terminal is back', async () => !(await page.locator('#simple').isVisible()));
    /* Its Assets: by kind, the repository first; nothing opened until one is chosen. */
    await openView(page, 'assets');
    const rows = page.locator('#cassets-rows .as-row');
    /* (No USB device: given on purpose only since 19-12, not to every conversation.) */
    await me.until('its assets are listed', async () => (await rows.count()) === 4);
    /* To send first, once it has a repository: every one of them at once. */
    assert.match(await rows.first().innerText(), /To send\s*every repository, reviewed and sent at once/);
    assert.equal(await rows.first().getAttribute('data-asset'), 'send:all');
    assert.match(await page.locator('#cassets-rows .as-row[data-asset="folder:work"]').innerText(), /where its tool works/);
    assert.deepEqual(await page.locator('#cassets-rows .kit-aslist-sec h3').allTextContents(), ['Git repositories', 'Folders']);
    assert.equal(await page.locator('#cassets-rows .as-row[data-asset="git:site"] .kit-rights').getAttribute('data-level'), 'write');
    assert.equal(await page.locator('#cassets-rows .as-row[data-asset="folder:notes"] .kit-rights').getAttribute('data-level'), 'read');
    /* Searched, its own list: only what is found, To send set aside meanwhile. */
    await page.fill('#cassets-search', 'NOT');
    await me.until('its search', async () => (await rows.count()) === 1 && (await rows.first().getAttribute('data-asset')) === 'folder:notes');
    await page.fill('#cassets-search', '');
    await me.until('all again', async () => (await rows.count()) === 4);
    assert.equal(await page.locator('#cassets-detail .as-none').innerText(), 'Select an asset to see its detail.');
    assert.equal(await page.locator('#cassets-rows .as-row[aria-current="true"]').count(), 0, 'no row chosen');
    await page.locator('#cassets-rows .as-row[data-asset="git:site"]').click();
    await me.until('the repository is opened, its branches drawn', async () => (await page.locator('#cassets-detail .gg-row').count()) >= 3, 20_000);
    assert.match(await page.locator('#cassets-detail .as-line').innerText(), /Its agent works on dev; you send to dev\./);
    assert.match(await page.locator('#cassets-detail .as-cards').innerText(), /To send\s*2 commits/);
    const subjects = await page.locator('#cassets-detail .gg-subject').allInnerTexts();
    assert.ok(subjects.includes('Adaptive <b>threshold</b> for the light'), 'a subject is text, never markup');
    assert.equal(await page.locator('#cassets-detail .gg-row b').count(), 0);
    assert.deepEqual((await page.locator('#cassets-detail .gg-ref').allInnerTexts()).sort(), ['dev', 'main', 'main'], 'the agent\'s branches, and the remote\'s main');
    await shot(page, 'tablet-conversation-assets');
    /* A commit of the diagram opens the review on it. */
    await page.locator('#cassets-detail .gg-row', { hasText: 'Adaptive' }).click();
    await me.until('the review of that commit', async () => (await page.locator('#gitview-from').innerText()) === head.slice(0, 7));
    await me.until('its diff is drawn', async () => (await page.locator('#gitview-diff .d2h-file-wrapper').count()) === 2);
    assert.equal(await page.locator('#gitview-diff img').count(), 0, 'no markup from the diff');
    assert.match(await page.locator('#gitview-diff').innerText(), /<img src=x onerror=/);
    assert.notEqual(await page.title(), 'pwned');
    assert.deepEqual(await page.locator('#gitview-tree button .rv-path').allInnerTexts(), ['light.js', 'page.html']);
    assert.equal(await page.locator('#gitview-push').isVisible(), false, 'a commit looked at is never sent from here');
    assert.equal(await page.locator('#gitview-diff .d2h-file-side-diff').count() > 0, true, 'side by side');
    await page.locator('#gitview-layout button[data-layout="line-by-line"]').click();
    await me.until('unified', async () => (await page.locator('#gitview-diff .d2h-file-side-diff').count()) === 0 && (await page.locator('#gitview-diff .d2h-file-diff').count()) > 0);
    await page.locator('#gitview-layout button[data-layout="side-by-side"]').click();
    /* The device's Back (a phone's gesture, the browser's button) closes the review, and only it. */
    await page.goBack();
    await me.until('Back closes the review', async () => !(await page.locator('#gitview').isVisible()) && await page.locator('#cassets').isVisible());
    /* "Open the review": what would go, with its checks, Send to main. */
    await me.until('the detail is drawn again', async () => (await page.locator('#cassets-detail button[data-act="review"]').count()) === 1, 20_000);
    await page.locator('#cassets-detail button[data-act="review"]').click();
    await me.until('what would go', async () => /2 commit\(s\) would be sent to dev, a new branch/.test(await page.locator('#gitview-state').innerText()), 20_000);
    await me.until('Send is offered', async () => /Send 2 commits to dev/.test(await page.locator('#gitview-push').innerText()));
    assert.match(await page.locator('#gitview-numbers').innerText(), /2 commits\s*· 4 files/);
    await page.locator('#gitview-tabs [data-tab="commits"]').click();
    assert.match(await page.locator('#gitview-commits').innerText(), /Adaptive <b>threshold<\/b> for the light/);
    await page.locator('#gitview-tabs [data-tab="changes"]').click();
    await shot(page, 'tablet-review');
    /* Inside the page, never over it: the conversations and the bar stay, Assets chosen; Chat leaves it. */
    for (const kept of ['#list', '#room > header', '#view-chat']) assert.equal(await page.locator(kept).isVisible(), true, kept);
    for (const kept of ['terminal', 'assets']) assert.equal(await hasView(page, kept), true, `in the menu: ${kept}`);
    assert.equal(await page.locator('#view-assets').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#cassets #gitview').isVisible(), true, 'in the Assets view');
    assert.equal(await page.locator('#cassets-rows').isVisible(), false, 'the review has the room');
    await openView(page, 'chat');
    await me.until('Chat leaves the review', async () => !(await page.locator('#gitview').isVisible()) && !(await page.locator('#cassets').isVisible()));
    await openView(page, 'assets');
    await me.until('Assets again, without the review', async () => await page.locator('#cassets-rows').isVisible() && !(await page.locator('#gitview').isVisible()));
    /* A folder: its files, here. */
    await page.locator('#cassets-rows .as-row[data-asset="folder:notes"]').click();
    await me.until('its files are shown in the detail', async () => await page.locator('#cassets-detail #files').isVisible());
    assert.equal(await page.locator('#files-tabs').isVisible(), false);
    /* Chat again: the Assets view gives way, the files go back to their sheet. */
    await openView(page, 'terminal');
    await me.until('the Assets view is shut', async () => !(await page.locator('#cassets').isVisible()) && !(await page.locator('#files').isVisible()));

    /* THE SERVER'S ASSETS: a place of its own; Access is the map alone. */
    await page.locator('#nav-assets').click();
    await me.until('the Assets place', async () => await page.locator('#assets').isVisible());
    /* Every kind, an access too (Tether's USB device: listed by type as well now, not only by group). */
    await me.until('everything is listed', async () => (await page.locator('#assets-rows .as-row').count()) === 3);
    assert.equal(await page.locator('#assets-rows .as-row[data-asset="git:site"] .kit-holders .kit-av').count(), 1, 'who uses it, by its initial');
    assert.deepEqual(await page.locator('#assets-rows .kit-aslist-sec').evaluateAll((s) => s.map((x) => x.dataset.kind)), ['git', 'folder', 'acces'], 'an empty type is not shown');
    assert.equal(await page.locator('#assets-detail .as-none').innerText(), 'Select an asset to see its detail.', 'nothing opened by itself');
    await shot(page, 'tablet-assets-none-chosen');
    await page.fill('#assets-search', 'not');
    await me.until('searched', async () => (await page.locator('#assets-rows .as-row').count()) === 1);
    await page.fill('#assets-search', '');
    await page.locator('#assets-new').click();
    await page.locator('#assets-detail .as-kinds button[data-kind="folder"]').click();
    await page.fill('#folder-name', 'seeds');
    await page.locator('#folder-new button[type=submit]').click();
    await me.until('the new folder is opened', async () => /seeds/.test(await page.locator('#assets-detail h2').innerText()));
    assert.match(await page.locator('#assets-detail').innerText(), /No conversation uses it/);
    await page.locator('#assets-detail .as-chapter .as-add').click();
    await page.locator('#assets-detail .as-picker .given-row[data-conversation="coder"] button', { hasText: 'Read' }).click();
    await me.until('it is used by coder', async () => (await page.locator('#assets-rows .as-row[data-asset="folder:seeds"] .kit-holders .kit-av').count()) === 1);
    await me.until('Delete waits until nobody uses it', async () => await page.locator('#assets-detail .danger-link').isDisabled());
    await page.locator('#assets-rows .as-row[data-asset="git:site"]').click();
    await me.until('the repository: its settings', async () => /Remote/.test(await page.locator('#assets-detail .as-settings').innerText()));
    await me.until('its branches, here too', async () => (await page.locator('#assets-detail .gg-row').count()) >= 3, 20_000);
    await shot(page, 'tablet-server-assets');
    /* Its review, in the place: the header of Assets and the conversations stay; "< site" goes back. */
    await page.locator('#assets-detail button[data-act="review"]').click();
    await me.until('the review in Assets', async () => /would be sent to/.test(await page.locator('#gitview-state').innerText()), 20_000);
    /* The header of Assets: the one top bar of every page (kit TopBar, 06-11), in place of its .panel-top.
       The list of conversations was folded by the click on Assets (14-11: foldOnOpen), and stays so. */
    for (const kept of ['#assets > .kit-topbar', '#assets #gitview']) assert.equal(await page.locator(kept).isVisible(), true, kept);
    assert.equal(await page.locator('#gitview-back').innerText(), 'site');
    await page.locator('#gitview-close').click();
    await me.until('the repository again', async () => !(await page.locator('#gitview').isVisible()) && await page.locator('#assets-detail').isVisible());
    await me.nav('access');
    await me.until('Access', async () => await page.locator('#access-board').isVisible());
    for (const gone of ['#tab-devices', '#tab-assets', '#flows-export']) assert.equal(await page.locator(gone).isVisible(), false, gone);
    assert.equal(await page.locator('#map-boxes').isVisible(), true);
    await shot(page, 'tablet-access');

    /* A PHONE: the list, then one asset with "All assets"; the review unified, file by file. */
    const phone = await b.person({ phone: true, at: '/?c=coder' });
    await openView(phone.page, 'assets');
    await phone.until('the list first', async () => (await phone.page.locator('#cassets-rows .as-row').count()) === 5 && !(await phone.page.locator('#cassets-detail').isVisible()));
    await shot(phone.page, 'phone-conversation-assets-list');
    await phone.page.locator('#cassets-rows .as-row[data-asset="git:site"]').tap();
    await phone.until('then the repository', async () => (await phone.page.locator('#cassets-detail .gg-row').count()) >= 3, 20_000);
    assert.equal(await phone.page.locator('#cassets-detail .as-back').isVisible(), true);
    await shot(phone.page, 'phone-conversation-assets-git');
    await phone.page.locator('#cassets-detail .gg-row', { hasText: 'Adaptive' }).tap();
    await phone.until('one file at a time', async () => (await phone.page.locator('#gitview-picker-at').innerText()) === '1 / 2');
    assert.equal(await phone.page.locator('#gitview-layout').isVisible(), false, 'unified only');
    assert.equal(await phone.page.locator('#gitview-diff .d2h-file-wrapper:visible').count(), 1);
    await shot(phone.page, 'phone-review');
    assert.equal(await phone.page.locator('#view-chat').isVisible(), true, 'on a phone too: chat');
    for (const kept of ['terminal', 'assets']) assert.equal(await hasView(phone.page, kept), true, `on a phone too, in the menu: ${kept}`);
    await phone.page.locator('#gitview-picker button[data-step="1"]').tap();
    await phone.until('the second file', async () => (await phone.page.locator('#gitview-picker-at').innerText()) === '2 / 2');
    await phone.page.locator('#gitview-close').tap();
    await phone.page.locator('#cassets-detail .as-back').tap();
    await phone.until('the list again', async () => await phone.page.locator('#cassets-rows').isVisible());
    await phone.page.locator('#back').tap();
    await phone.page.locator('#nav-assets').tap();
    await phone.until('the server\'s assets, on a phone', async () => (await phone.page.locator('#assets-rows .as-row').count()) === 4, 'site, notes, seeds, the USB device');
    await shot(phone.page, 'phone-server-assets');
    assert.deepEqual(me.errors, []);
    assert.deepEqual(phone.errors, []);
});

test('the last checks of a repository are kept and shown in its detail: their result, the commit, "outdated" once the branch moved, run again, the output as text', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    const { work, head } = await setUp(b, me);
    const page = me.page;
    await page.setViewportSize({ width: 1024, height: 768 });
    const hook = join(work, '.git', 'hooks', 'pre-push');
    writeFileSync(hook, '#!/bin/sh\necho "<img src=x onerror=\\"document.title=1\\"> red"\nexit 1\n'); chmodSync(hook, 0o755);
    /* Checks run once for main, before anything is shown. */
    assert.equal((await me.api('/api/git/site/outgoing?branch=main&target=main')).body.head, head);
    assert.equal((await me.api('/api/git/site/check', { head, target: 'main' })).body.status, 'failed');
    const kept = JSON.parse(readFileSync(join(b.dir, 'data', 'git-checks.json'), 'utf8'));
    assert.deepEqual([kept[0].name, kept[0].targets.main.status, kept[0].targets.main.head], ['site', 'failed', head], 'kept in the data folder');
    /* In the conversation's Assets. */
    await openView(page, 'assets');
    await page.locator('#cassets-rows .as-row[data-asset="git:site"]').click();
    const card = page.locator('#cassets-detail .as-lastchecks');
    await me.until('the last checks are shown', async () => await card.isVisible(), 20_000);
    assert.match(await card.innerText(), new RegExp(`Last checks\\s*Failed[\\s\\S]*on ${head.slice(0, 7)} · just now · to main`));
    assert.equal(await card.locator('.outdated').count(), 0);
    /* Its output: the Checks tab of the review, as text. */
    await card.locator('[data-act="checks-output"]').click();
    await me.until('the review on its Checks tab', async () => await page.locator('#gitview-pane-checks').isVisible() && /red/.test(await page.locator('#gitview-checks-output').innerText()), 20_000);
    assert.match(await page.locator('#gitview-checks-output').innerText(), /<img src=x onerror="document\.title=1"> red/);
    assert.equal(await page.locator('#gitview-checks-output img').count(), 0, 'never markup');
    assert.notEqual(await page.title(), '1');
    await page.locator('#gitview-close').click();
    /* The branch moves: outdated. */
    writeFileSync(join(work, 'more.txt'), 'more\n'); git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', 'More');
    const next = git(work, 'rev-parse', 'main');
    await me.until('it is said outdated', async () => {
        await me.api('/api/git/site/outgoing?branch=main&target=main');
        await page.locator('#cassets-rows .as-row[data-asset="folder:notes"]').click();
        await page.locator('#cassets-rows .as-row[data-asset="git:site"]').click();
        await me.until('the detail is drawn', async () => (await page.locator('#cassets-detail .as-facts .busy').count()) === 0 && (await page.locator('#cassets-detail .as-facts').count()) === 1, 20_000);
        return (await card.locator('.outdated').count().catch(() => 0)) === 1;
    }, 40_000);
    /* Run again: on the tip now, and it passes. */
    writeFileSync(hook, '#!/bin/sh\necho fine\nexit 0\n');
    await card.locator('[data-act="checks-again"]').click();
    await me.until('run again, passed', async () => /Passed/.test(await page.locator('#cassets-detail .as-lastchecks').innerText().catch(() => '')), 20_000);
    assert.match(await page.locator('#cassets-detail .as-lastchecks').innerText(), new RegExp(`on ${next.slice(0, 7)}`));
    assert.equal(await page.locator('#cassets-detail .as-lastchecks .outdated').count(), 0);
    /* The server's Assets show it too. */
    await page.locator('#nav-assets').click();
    await me.until('the Assets place', async () => await page.locator('#assets').isVisible());
    await page.locator('#assets-rows .as-row[data-asset="git:site"]').click();
    await me.until('the last checks there too', async () => /Last checks\s*Passed/.test(await page.locator('#assets-detail .as-lastchecks').innerText().catch(() => '')), 20_000);
    assert.deepEqual(me.errors, []);
});
