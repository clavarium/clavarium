/* Sending a repository's commits, beyond the first Send: choosing the branch,
   the origin kept up to date where the tool can fetch it with no key, the
   checks run in the machine, and automatic sending to the branches the
   owner listed -- all from the review panel, as the owner would. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const ENV = { PATH: process.env.PATH, HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Robin', GIT_AUTHOR_EMAIL: 'robin@example.com', GIT_COMMITTER_NAME: 'Robin', GIT_COMMITTER_EMAIL: 'robin@example.com' };
const git = (cwd, ...argv) => execFileSync('git', argv, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('the owner chooses the branch, sees the checks from the machine, refreshes the origin, and lets listed branches go by themselves', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    /* The origin: main and staging. */
    const remote = join(b.dir, 'remote.git');
    git(b.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    const seed = join(b.dir, 'seed');
    git(b.dir, 'clone', '--quiet', remote, seed);
    writeFileSync(join(seed, 'README.md'), '# site\n'); git(seed, 'add', 'README.md'); git(seed, 'commit', '--quiet', '-m', 'Start'); git(seed, 'push', '--quiet', 'origin', 'HEAD:main', 'HEAD:staging');
    const start = git(seed, 'rev-parse', 'HEAD');

    const me = await b.person();
    await me.create('coder', 'Shell', { chat: false }); // its chat off: no docket wake typed into what it types (#647)
    await me.api('/api/resources', { name: 'site', type: 'git' });
    await me.api('/api/git/site/remote', { url: remote });
    await me.api('/api/conversations/coder/resources', { resource: 'site', access: 'write' });

    /* The origin is kept by the server and shown in the machine: the tool fetches it with no key. */
    await me.until('the origin is kept', async () => (await me.api('/api/git/site/keep')).body.origin?.ok === true, 20_000);
    await me.type('cd ../resources/site && git fetch -q ../site-origin "+refs/heads/*:refs/remotes/origin/*" && git reset -q --hard origin/main && git branch -r && cd - >/dev/null');
    await me.sees('origin/staging');
    const work = join(b.dir, 'data', 'resources', 'site');
    /* The project's own pre-push hook, which the checks run in the machine. */
    const hook = join(work, '.git', 'hooks', 'pre-push');
    writeFileSync(hook, `#!/bin/sh\nread line\necho "hook saw: $line"\nexit 0\n`); chmodSync(hook, 0o755);
    writeFileSync(join(work, 'page.html'), '<p>hi</p>\n'); git(work, 'add', 'page.html'); git(work, 'commit', '--quiet', '-m', 'Add a page');
    const mine = git(work, 'rev-parse', 'HEAD');

    await me.review('site');
    await me.until('the commit is shown', async () => /1 commit\(s\) would be sent to main/.test(await me.page.locator('#gitview-state').innerText()));
    /* Where the tool finds the origin, said plainly. */
    assert.match(await me.page.locator('#gitview-origin').innerText(), /\/resources\/site-origin in the agent's machine, read-only/);
    assert.equal(await me.page.locator('#gitview-origin-fetch').innerText(), "git fetch /resources/site-origin '+refs/heads/*:refs/remotes/origin/*'");
    /* The checks ran in the machine, before Send is shown; said to be a safeguard, not a proof. */
    await me.until('the checks passed', async () => /Checks passed in the agent's machine \(machine of coder\)/.test(await me.page.locator('#gitview-checks-state').innerText()));
    assert.match(await me.page.locator('#gitview-checks-output').innerText(), new RegExp(`hook saw: refs/heads/main ${mine} refs/heads/main ${start}`));
    assert.match(await me.page.locator('#gitview-checks').innerText(), /a safeguard, not a proof/);
    /* The branches of the origin, the same name first. */
    assert.deepEqual(await me.page.locator('#gitview-target option').allInnerTexts(), ['main', 'staging', 'A new branch...']);
    assert.equal(await me.page.locator('#gitview-target').inputValue(), 'main');

    /* Another existing branch: looked at again, then sent there, and only there. */
    await me.page.locator('#gitview-target').selectOption('staging');
    await me.until('staging is shown', async () => /1 commit\(s\) would be sent to staging/.test(await me.page.locator('#gitview-state').innerText()));
    await me.until('Send names staging', async () => (await me.page.locator('#gitview-push').innerText()) === 'Send 1 commit to staging');
    await me.page.locator('#gitview-push').click();
    assert.match(await me.page.locator('#gitview-push').innerText(), /send to staging: this cannot be undone/);
    await me.page.locator('#gitview-push').click();
    await me.until('it says it was sent', async () => /Sent: 1 commit to staging/.test(await me.page.locator('#gitview-state').innerText()));
    assert.equal(git(remote, 'rev-parse', 'refs/heads/staging'), mine);
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), start, 'main is untouched');

    /* A new branch: a bad name is refused, a good one is made. */
    await me.page.locator('#gitview-target').selectOption({ label: 'A new branch...' });
    await me.page.fill('#gitview-newbranch', 'bad..name');
    await me.page.locator('#gitview-newbranch-go').click();
    await me.until('the name is refused', async () => /no "\.\."/.test(await me.page.locator('#gitview-error').innerText()));
    await me.page.locator('#gitview-target').selectOption({ label: 'A new branch...' });
    await me.page.fill('#gitview-newbranch', 'try/idea');
    await me.page.locator('#gitview-newbranch-go').click();
    await me.until('the new branch is offered', async () => (await me.page.locator('#gitview-push').innerText().catch(() => '')) === 'Make the branch try/idea');
    assert.equal(await me.page.locator('#gitview-target').inputValue(), 'try/idea');
    await me.page.locator('#gitview-push').click(); await me.page.locator('#gitview-push').click();
    await me.until('it was made', async () => /Made the branch try\/idea on the remote/.test(await me.page.locator('#gitview-state').innerText()));
    assert.equal(git(remote, 'rev-parse', 'refs/heads/try/idea'), mine);

    /* A hook that fails: said; Send is still the owner's choice, unless the owner requires passing checks. */
    writeFileSync(hook, '#!/bin/sh\necho "tests are red"\nexit 1\n');
    writeFileSync(join(work, 'two.html'), '<p>two</p>\n'); git(work, 'add', 'two.html'); git(work, 'commit', '--quiet', '-m', 'Second page');
    await me.page.locator('#gitview-target').selectOption('main');
    await me.until('the checks failed', async () => /Checks FAILED/.test(await me.page.locator('#gitview-checks-state').innerText()));
    assert.match(await me.page.locator('#gitview-checks-output').innerText(), /tests are red/);
    assert.equal(await me.page.locator('#gitview-push').isVisible(), true);
    await me.page.locator('#gitview-tabs [data-tab="checks"]').click();
    await me.page.locator('#gitview-keep-box summary').click();
    assert.match(await me.page.locator('#gitview-auto-where').innerText(), /set for each conversation.*Now: none\./, 'no branch is sent to by itself, to begin with');
    assert.equal(await me.page.locator('#gitview-refreshminutes').inputValue(), '5');
    await me.page.locator('#gitview-require').check();
    /* The settings read back slowly, as on a loaded server (#656): « Saved. » is said once Send is already hidden. */
    const slowKeep = async (route) => { if (route.request().method() === 'GET') await new Promise((r) => { setTimeout(r, 1500); }); await route.continue().catch(() => {}); };
    await me.page.route('**/api/git/site/keep', slowKeep);
    await me.page.locator('#gitview-keep button[type=submit]').click();
    await me.until('saved', async () => (await me.page.locator('#gitview-keep-said').innerText()) === 'Saved.');
    assert.equal(await me.page.locator('#gitview-push').isVisible(), false, 'Send waits for passing checks');
    await me.page.unroute('**/api/git/site/keep', slowKeep);
    assert.equal((await me.api('/api/git/site/push', { head: git(work, 'rev-parse', 'HEAD'), target: 'main' })).status, 409);

    /* Refresh now. */
    await me.page.locator('#gitview-refresh').click();
    await me.until('refreshed', async () => /Refreshed .*Up to date with the origin/.test(await me.page.locator('#gitview-origin-state').innerText()));

    /* Automatic sending to the branches listed, set for this conversation in
       its repository, in its Assets tab: the tool commits on try/idea, the hook passes again. */
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    await me.page.locator('#gitview-close').click();
    if ((await me.page.locator('#view-assets').getAttribute('aria-pressed')) !== 'true') await me.page.locator('#view-assets').click();
    await me.page.locator('#cassets-rows .as-row[data-asset="git:site"]').click();
    const line = me.page.locator('#cassets-detail .auto-send');
    await me.until('its automatic sending', async () => (await line.count()) === 1);
    await line.locator('summary').click();
    await me.page.fill('#cassets-detail .auto-send [name=branches]', 'try/*');
    await me.page.fill('#cassets-detail .auto-send [name=quietSeconds]', '0');
    await line.locator('button[type=submit]').click();
    await me.until('saved again', async () => (await line.locator('.auto-state').innerText()) === 'on: try/*');
    await me.page.goBack();
    git(work, 'checkout', '--quiet', '-b', 'try/idea');
    writeFileSync(join(work, 'three.html'), '<p>three</p>\n'); git(work, 'add', 'three.html'); git(work, 'commit', '--quiet', '-m', 'Third page');
    const third = git(work, 'rev-parse', 'HEAD');
    await me.until('it was sent by itself', async () => { try { return git(remote, 'rev-parse', 'refs/heads/try/idea') === third; } catch { return false; } }, 20_000);
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), start, 'never to a branch outside the list');
    /* The server writes its log line after the refresh that follows the
       push, so a moment after the remote has the commit: the page is asked
       again once the server has written it. */
    await me.until('the server logged it', async () => (await me.api('/api/git/site/keep')).body?.log?.some((e) => /Sent automatically/.test(e.what)));
    await me.review('site');
    /* (Its box is still open from above.) */
    await me.until('the log says it', async () => /Sent automatically for coder: 2 commit\(s\) to try\/idea, checks passed/.test(await me.page.locator('#gitview-log').innerText()));
    assert.match(await me.page.locator('#gitview-auto-where').innerText(), /Now: coder \(try\/\*\)\./);
    assert.deepEqual(me.errors, []);
});

test('the review shows the agent\'s branches, what the changes alone hide, asks once more when it cannot show it all, and says why a repository cannot be read', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const remote = join(b.dir, 'remote.git');
    git(b.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    const me = await b.person();
    await me.create('coder');
    await me.api('/api/resources', { name: 'site', type: 'git' });
    await me.api('/api/git/site/remote', { url: remote });
    await me.api('/api/conversations/coder/resources', { resource: 'site', access: 'write' });
    const work = join(b.dir, 'data', 'resources', 'site');
    writeFileSync(join(work, 'a.txt'), 'a\n'); git(work, 'add', 'a.txt'); git(work, 'commit', '--quiet', '-m', 'one');
    git(work, 'checkout', '--quiet', '-b', 'feature');
    writeFileSync(join(work, 'secret.bin'), 'x'.repeat(5000)); git(work, 'add', 'secret.bin'); git(work, 'commit', '--quiet', '-m', 'add');
    git(work, 'rm', '--quiet', 'secret.bin'); git(work, 'commit', '--quiet', '-m', 'Tidy up\n\nNothing to see here.');

    await me.review('site');
    await me.until('a review is shown', async () => /would be sent to/.test(await me.page.locator('#gitview-state').innerText()));
    assert.deepEqual(await me.page.locator('#gitview-branch option').allInnerTexts(), ['feature', 'main']);
    await me.page.locator('#gitview-branch').selectOption('feature');
    await me.until('feature is shown', async () => /3 commit\(s\) would be sent to feature/.test(await me.page.locator('#gitview-state').innerText()));
    const guards = await me.page.locator('#gitview-guards').innerText();
    assert.match(guards, /Changed and changed back, so not in the changes below: secret\.bin/);
    assert.match(guards, /Largest new files: secret\.bin \(5 KB\)/);
    /* The rest of a message is under its line, opened by a click: each commit's own. */
    await me.page.locator('#gitview-tabs [data-tab="commits"]').click();
    assert.doesNotMatch(await me.page.locator('#gitview-commits').innerText(), /Nothing to see here\./);
    const more = me.page.locator('#gitview-commits details.commit > summary');
    for (let i = 0; i < await more.count(); i++) await more.nth(i).click();
    assert.match(await me.page.locator('#gitview-commits').innerText(), /Nothing to see here\./, 'the whole message is shown');
    await me.page.locator('#gitview-tabs [data-tab="changes"]').click();
    await me.page.locator('#gitview-branch').selectOption('main');
    await me.until('main is shown', async () => /1 commit\(s\) would be sent to main/.test(await me.page.locator('#gitview-state').innerText()));

    /* More than a page lists: a third click. */
    git(work, 'checkout', '--quiet', 'main');
    for (let i = 0; i < 101; i++) git(work, 'commit', '--quiet', '--allow-empty', '-m', `c${i}`);
    await me.page.locator('#gitview-again').click();
    await me.until('102 commits', async () => /102 commit\(s\) would be sent to main/.test(await me.page.locator('#gitview-state').innerText()));
    assert.match(await me.page.locator('#gitview-guards').innerText(), /102 commits in all: only the last 100 are listed below/);
    await me.until('Send is offered', async () => await me.page.locator('#gitview-push').isVisible());
    await me.page.locator('#gitview-push').click();
    await me.page.locator('#gitview-push').click();
    assert.match(await me.page.locator('#gitview-push').innerText(), /Not all of it could be shown here: send it all to main anyway/);
    await me.page.locator('#gitview-push').click();
    await me.until('it was sent', async () => /Sent: 102 commits to main/.test(await me.page.locator('#gitview-state').innerText()));
    assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), git(work, 'rev-parse', 'main'));

    /* A repository the server will not read: why, said. */
    rmSync(join(work, '.git'), { recursive: true, force: true });
    writeFileSync(join(work, '.git'), 'gitdir: /somewhere/else\n');
    await me.page.locator('#gitview-again').click();
    await me.until('the reason is said', async () => /NOT A PLAIN \.git DIRECTORY/.test(await me.page.locator('#gitview-error').innerText()));
    assert.deepEqual(me.errors, []);
});

test('automatic sending is set per conversation, in its repository seen from it, under its write right: hidden read-only, kept across a reload, "*" and the default branch confirmed first', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const remote = join(b.dir, 'remote.git');
    git(b.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    const me = await b.person();
    await me.create('builder');
    await me.api('/api/resources', { name: 'shop', type: 'git' });
    await me.api('/api/git/shop/remote', { url: remote });
    await me.api('/api/conversations/builder/resources', { resource: 'shop', access: 'read' });
    /* Its repository, opened in its Assets tab: its own right first, then its automatic sending. */
    const open = async () => {
        if ((await me.page.locator('#view-assets').getAttribute('aria-pressed')) !== 'true') await me.page.locator('#view-assets').click();
        const r = me.page.locator('#cassets-rows .as-row[data-asset="git:shop"]');
        await me.until('the repository is listed', async () => (await r.count()) === 1);
        await r.click();
        await me.until('it is opened', async () => (await me.page.locator('#cassets-detail .kit-access-here').count()) === 1);
    };
    await open();
    const panel = me.page.locator('#cassets-detail');
    const right = (word) => panel.locator('.kit-access-here .kit-rights-pick button', { hasText: word });
    const line = panel.locator('.auto-send');
    const field = (named) => panel.locator(`.auto-send [name=${named}]`);
    assert.equal(await line.count(), 0, 'read-only: no automatic sending');

    /* Write: the line appears under the access, folded, off, and empty by default. */
    await right('Write').click();
    await me.until('the line appears', async () => (await line.count()) === 1);
    await me.until('it says off', async () => (await line.locator('.auto-state').innerText()) === 'off');
    assert.equal(await field('branches').isVisible(), false, 'folded');
    await line.locator('summary').click();
    assert.deepEqual([await field('branches').inputValue(), await field('quietSeconds').inputValue(), await field('perHour').inputValue(), await field('create').isChecked(), await field('checks').isChecked()],
        ['', '5', '20', false, true]);

    /* The remote is empty: its default branch is not known, said, and any
       pattern is asked about -- the owner may still confirm it. */
    assert.equal(await line.locator('.auto-unknown').isVisible(), true, 'the default branch not known: said');
    await field('branches').fill('try/*');
    await field('quietSeconds').fill('30');
    await field('perHour').fill('0');
    await field('create').check();
    await line.locator('button[type=submit]').click();
    await me.until('try/* is asked about', async () => (await line.locator('.auto-confirm').isVisible()));
    assert.match(await line.locator('.auto-confirm').innerText(), /default branch is not known yet/);
    assert.deepEqual((await me.api('/api/conversations/builder/git/shop/auto')).body.settings.branches, [], 'not saved yet');
    /* Once known (a first commit on the remote, a refresh), try/* needs nobody's word. */
    const seed = join(b.dir, 'seed');
    git(b.dir, 'clone', '--quiet', remote, seed); git(seed, 'commit', '--quiet', '--allow-empty', '-m', 'Start'); git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
    await me.api('/api/git/shop/refresh', {});
    assert.equal((await me.api('/api/conversations/builder/git/shop/auto')).body.defaultBranch, 'main');
    /* Saved, and said in the summary. */
    await line.locator('button[type=submit]').click();
    await me.until('saved', async () => (await line.locator('.auto-said').innerText()) === 'Saved.');
    assert.equal(await line.locator('.auto-state').innerText(), 'on: try/*');
    assert.equal(await line.locator('.auto-unknown').isVisible(), false, 'known now: no longer said');

    /* "*" and the default branch: asked about, nothing saved until confirmed. */
    for (const wide of ['*', 'main']) {
        const before = (await me.api('/api/conversations/builder/git/shop/auto')).body.settings.branches;
        await field('branches').fill(`try/*\n${wide}`);
        await line.locator('button[type=submit]').click();
        await me.until(`${wide} is asked about`, async () => (await line.locator('.auto-confirm').isVisible()));
        assert.match(await line.locator('.auto-confirm').innerText(), new RegExp(`Confirm: ${wide === '*' ? '\\*' : wide} would let this conversation send by itself`));
        assert.deepEqual((await me.api('/api/conversations/builder/git/shop/auto')).body.settings.branches, before, 'not saved yet');
        await line.locator('.auto-sure').click();
        await me.until(`${wide} confirmed`, async () => (await line.locator('.auto-said').innerText()) === 'Saved.');
        assert.equal(await line.locator('.auto-confirm').isVisible(), false);
    }
    assert.equal(await line.locator('.auto-state').innerText(), 'on: try/*, main');

    /* Shown again after a reload, as saved. */
    await me.page.reload();
    await me.until('live again', async () => (await me.state()) === 'live');
    await open();
    await me.until('the line is back', async () => (await line.count()) === 1 && (await line.locator('.auto-state').innerText()) === 'on: try/*, main');
    await line.locator('summary').click();
    assert.deepEqual([await field('branches').inputValue(), await field('quietSeconds').inputValue(), await field('perHour').inputValue(), await field('create').isChecked(), await field('checks').isChecked()],
        ['try/*\nmain', '30', '0', true, true]);

    /* A second writer of the same folder, next to automatic sending: asked
       first, in words, in Assets; confirmed, it is attached, and builder's
       panel says that helper's commits can be sent by its setting. */
    assert.equal((await me.api('/api/conversations', { name: 'helper', tool: 'shell' })).status, 201);
    await me.until('helper is ready', async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'helper')?.phase === 'ready', 30_000);
    await me.page.reload();
    await me.until('live again', async () => (await me.state()) === 'live');
    const asset = await me.openAsset('git', 'shop');
    await asset.locator('.as-chapter .as-add').first().click();
    await asset.locator('.given-row[data-conversation="helper"] button', { hasText: 'Write' }).click();
    await me.until('a second writer is asked about', async () => /Other conversations write in this same folder/.test(await me.page.locator('#assets-error').innerText()));
    assert.equal((await me.api('/api/resources')).body.find((r) => r.name === 'shop').attachments.helper, undefined, 'not attached yet');
    await me.page.locator('#assets-error .attach-shared').click();
    await me.until('helper writes', async () => (await me.api('/api/resources')).body.find((r) => r.name === 'shop').attachments.helper === 'write');
    await me.leaveAssets();
    await me.page.reload();
    await me.until('live again', async () => (await me.state()) === 'live');
    await open();
    await me.until('the line is back', async () => (await line.count()) === 1);
    await line.locator('summary').click();
    assert.match(await line.locator('.auto-shared').innerText(), /Other conversations write in this same folder \(helper\): their commits can be sent by this setting/);

    /* Read-only again: the line goes, and so do its settings. */
    await right('Read').click();
    await me.until('the line goes', async () => (await panel.locator('.kit-access-here .kit-rights-pick button[aria-pressed=true]').innerText().catch(() => '')) === 'Read' && (await line.count()) === 0);
    assert.equal((await me.api('/api/conversations/builder/git/shop/auto')).status, 409);
    await right('Write').click();
    await me.until('back, empty', async () => (await line.count()) === 1 && (await line.locator('.auto-state').innerText()) === 'off');
    assert.deepEqual(me.errors, []);
});
