import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* BACKUPS (#609), as a person meets them in Settings, Backup: set up (each kind of storage), the recovery sheet,
   the copies and what is not in them, the alerts, the checks, a whole restore (from Settings and from a fresh
   install's welcome) and its end, the machines built again after it. Every screen is checked; with
   CLAVARIUM_SHOTS=dir each one is also photographed on a desktop, a tablet and a phone, light and dark (the whole
   screen, as a person sees it: the page's bar, the tab bar). Without CLAVARIUM_SHOTS: the desktop alone. */
const SHOTS = process.env.CLAVARIUM_SHOTS;
const DEVICES = process.env.CLAVARIUM_DEVICES?.split(',') ?? (SHOTS ? ['desktop', 'tablet', 'phone'] : ['desktop']);
const SIZES = { desktop: { viewport: { width: 1200, height: 760 } }, tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }, phone: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } };

/* A person on a device; the theme follows the device's (emulated), so both are seen without a click. */
async function on(b, device, { camera = false } = {}) {
    /* `camera`: true (it reads), or 'refused' (the person said no to the camera). */
    const context = await b.browser.newContext({ ...SIZES[device], acceptDownloads: true });
    await context.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* none */ } });
    /* A device whose browser reads QR codes (as a phone's does): its camera a drawn picture, the code read once
       the test says so (window.qrShown). */
    if (camera) {
        await context.addInitScript(() => {
            window.BarcodeDetector = class { async detect() { return window.qrShown === 'other' ? [{ rawValue: 'https://example.org/menu' }] : window.qrShown ? [{ rawValue: 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23' }] : []; } };
            const getUserMedia = async () => {
                if (window.cameraRefused) throw new DOMException('Permission denied', 'NotAllowedError');
                const c = document.createElement('canvas'); c.width = 240; c.height = 240;
                const g = c.getContext('2d'); g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, 240, 240); g.fillStyle = '#fff'; g.fillRect(50, 50, 140, 140);
                g.fillStyle = '#111'; for (const [x, y] of [[60, 60], [140, 60], [60, 140]]) g.fillRect(x, y, 40, 40);
                return c.captureStream(5);
            };
            try { Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true }); } catch { /* none */ }
        });
    }
    const me = await b.person({ context });
    me.device = device;
    return me;
}
/* The screen as it is, light then dark: from `at`'s top, and the end of `end` (the chapter's, by default) whenever
   it is not all in sight -- brought above the tab bar. The chapter's dot given its time to be painted. */
const CHAPTER = 'details.chapter[data-chapter="s-backup"]';
const ONLY = process.env.CLAVARIUM_SHOT_ONLY?.split(',');
const wanted = (name) => !ONLY || ONLY.includes(String(Number.parseInt(name, 10)));
async function shoot(me, name, at = CHAPTER, end = at === CHAPTER ? CHAPTER : at) {
    if (!SHOTS || !wanted(name)) return;
    mkdirSync(SHOTS, { recursive: true });
    /* No focus ring nor hover left on what was just clicked. */
    await me.page.evaluate(() => document.activeElement?.blur?.());
    await me.page.mouse.move(1, 1).catch(() => {});
    await me.page.waitForTimeout(500);
    /* One theme per device (CLAVARIUM_SHOT_THEMES=both for the two each): the phone and the tablet light, the desktop dark. */
    /* The screens new since round two (32 on) in both, for the reviewers. */
    const both = process.env.CLAVARIUM_SHOT_THEMES === 'both' || Number.parseInt(name, 10) >= 32;
    const themes = both ? ['light', 'dark'] : [me.device === 'desktop' ? 'dark' : 'light'];
    for (const theme of themes) {
        await me.page.emulateMedia({ colorScheme: theme });
        await me.page.locator(at).first().evaluate((e) => { const was = e.style.scrollMarginTop; e.style.scrollMarginTop = '120px'; e.scrollIntoView({ block: 'start' }); e.style.scrollMarginTop = was; });
        await me.page.waitForTimeout(250);
        await me.page.screenshot({ path: join(SHOTS, `${name}-${me.device}-${theme}.png`) });
        const below = await me.page.locator(end).first().evaluate((e) => e.getBoundingClientRect().bottom > window.innerHeight - 72);
        if (below) {
            await me.page.locator(end).first().evaluate((e) => { const was = e.style.scrollMarginBottom; e.style.scrollMarginBottom = '88px'; e.scrollIntoView({ block: 'end' }); e.style.scrollMarginBottom = was; });
            await me.page.waitForTimeout(250);
            await me.page.screenshot({ path: join(SHOTS, `${name}-${me.device}-${theme}-end.png`) });
        }
    }
    await me.page.emulateMedia({ colorScheme: 'dark' });
}
/* The folded chapter says what the status line says, in its colour. */
async function folded(me) {
    return me.page.locator(`${CHAPTER} > summary .chapter-about`).evaluate((e) => [e.textContent, e.dataset.tone ?? '', e.closest('details').getAttribute('data-attention')]);
}
const status = (b, s) => { mkdirSync(join(b.dir, 'backup'), { recursive: true }); writeFileSync(join(b.dir, 'backup', 'status.json'), JSON.stringify(s)); };
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const SET = { configured: true, where: 's3.example.org/family', kind: 's3', every: 'day', secrets: true, host: 'clv-0123456789ab', recoveryAt: ago(72), setAt: ago(72) };
const OK = { ...SET, local: { lastAt: ago(0.2), lastOkAt: ago(0.2), ok: true, bytes: 4.2e9 }, remote: { lastAt: ago(9), lastOkAt: ago(9), ok: true, bytes: 4.2e9 }, verify: { checkedAt: ago(30), checkOk: true, triedAt: ago(200), trialOk: true } };
async function chapter(me) {
    if (!(await me.page.locator('#settings').isVisible())) await me.page.locator('#nav-settings').click();
    await me.until('Settings are shown', async () => me.page.locator('#settings').isVisible());
    await me.chapter('s-backup');
    await me.until('the backups chapter', async () => me.page.locator('#backups').isVisible());
}
/* Seen again from the server's word (a status changed under it): the chapter painted anew. */
async function again(me) { await me.page.reload(); await chapter(me); }
const text = (me, id) => me.page.locator(`#${id}`).innerText();

test('backups: set up, the recovery sheet, the copies, the alerts, the checks, a whole restore and its ends', { skip: SKIP, timeout: 1_800_000 }, async (t) => {
    const b = await bench(t);
    const first = await on(b, 'desktop');
    await first.create('alpha');
    /* A conversation whose work is on its machine's disk, for each round ("Keep it here" moves one). */
    for (const device of DEVICES) await first.create(`beta-${device}`, 'Shell', { onDisk: true });
    for (const device of DEVICES) {
        const me = device === 'desktop' ? first : await on(b, device);
        status(b, {});
        rmSync(join(b.dir, 'backup', 'given.json'), { force: true });
        await chapter(me);
        await me.until('the backups are offered', async () => me.page.locator('#backups-start').isVisible());
        assert.equal(await text(me, 'backups-state'), 'Not set up');
        await shoot(me, '01-not-set-up');

        /* The storage: S3 first; a wrong key said under Test, then a right one ticked. */
        await me.page.locator('#backups-start').click();
        await me.until('the storage is asked', async () => me.page.locator('#bk-endpoint').isVisible());
        assert.equal(await me.page.locator('#bk-kind button[aria-checked="true"]').getAttribute('data-k'), 's3', 'S3 first');
        await me.page.fill('#bk-endpoint', 's3.example.org');
        await me.page.fill('#bk-bucket', 'family');
        await me.page.fill('#bk-access', 'wrong');
        await me.page.fill('#bk-secret', 'very-secret-value');
        await shoot(me, '02-wizard-s3');
        await me.page.locator('#bk-test').click();
        /* Test's answer: one line under the buttons, failed or not; the buttons where they were. */
        const buttonsAt = await me.page.locator('#bk-test').boundingBox();
        await me.until('a refusal is said under Test', async () => /^✗ Not reached: .*access key was refused/.test(await text(me, 'bk-test-said')));
        assert.equal(await me.page.evaluate(() => document.getElementById('bk-test-said').previousElementSibling?.classList.contains('bk-acts')), true, 'right under the buttons');
        assert.deepEqual(await me.page.locator('#bk-test').boundingBox(), buttonsAt, 'the buttons not moved');
        await shoot(me, '03-test-failed');
        await me.page.fill('#bk-access', 'AKIA-TEST');
        await me.page.locator('#bk-test').click();
        await me.until('the storage is ready', async () => (await text(me, 'bk-test-said')) === '✓ Storage reached');
        assert.equal(await me.page.locator('#backups-error').isVisible(), false);
        await shoot(me, '04-test-ok');
        /* SFTP: this server's key, folded until asked for. */
        await me.page.locator('#bk-kind button[data-k="sftp"]').click();
        assert.equal(await me.page.locator('#bk-pubkey').isVisible(), false, 'folded');
        await me.page.locator('#bk-pubkey-show').click();
        await me.until('its key is shown', async () => /^ssh-ed25519 /.test(await text(me, 'bk-pubkey')));
        await shoot(me, '05-wizard-sftp');
        await me.page.locator('#bk-kind button[data-k="webdav"]').click();
        await me.until('the WebDAV address is asked', async () => me.page.locator('#bk-dav-url').isVisible());
        await shoot(me, '06-wizard-webdav');
        /* FTP: encrypted until a person turns it off; then its risk is said. */
        await me.page.locator('#bk-kind button[data-k="ftp"]').click();
        await me.until('the FTP server is asked', async () => me.page.locator('#bk-ftp-host').isVisible());
        assert.equal(await me.page.locator('#bk-ftp-tls').getAttribute('aria-checked'), 'true', 'TLS on by default');
        assert.equal(await me.page.locator('#bk-ftp-plain').isVisible(), false);
        await shoot(me, '07-wizard-ftp');
        await me.page.locator('#bk-ftp-tls').click();
        await me.until('plain FTP is said less safe', async () => me.page.locator('#bk-ftp-plain').isVisible());
        await shoot(me, '08-wizard-ftp-plain');
        await me.page.locator('#bk-kind button[data-k="s3"]').click();
        await me.page.locator('#bk-next').click();

        /* The recovery sheet: shown once, its QR, typed back; four wrong characters said at once. */
        await me.until('the recovery sheet is shown', async () => me.page.locator('#bk-step-key').isVisible());
        const key = await text(me, 'bk-key');
        assert.match(key, /^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/);
        assert.equal(await me.page.locator('#bk-qr svg').count(), 1);
        assert.match(await me.page.locator('#bk-sheet').innerText(), /Lost key = backups lost forever\.[^]*Save as PDF/);
        /* Cut between its groups only: no line of it starts with a dash. */
        const lines = await me.page.locator('#bk-key .bk-key-g').evaluateAll((gs) => { const rows = new Map(); for (const g of gs) { const top = Math.round(g.getBoundingClientRect().top); rows.set(top, (rows.get(top) ?? '') + g.textContent); } return [...rows.values()]; });
        assert.ok(lines.every((l) => !l.startsWith('-')) && lines.join('') === key, lines.join(' / '));
        await shoot(me, '09-recovery-sheet');
        /* Printed: a page of its own, the key and its QR, no buttons. */
        if (SHOTS && (wanted('33') || wanted('46'))) {
            /* The browser's print dialog would hold the page: its window kept, the dialog not opened. */
            await me.page.evaluate(() => { const open = window.open; window.open = (...a) => { const w = open.apply(window, a); if (w) w.print = () => {}; return w; }; });
            const [sheet] = await Promise.all([me.page.context().waitForEvent('page'), me.page.locator('#bk-print').click()]);
            await sheet.waitForLoadState().catch(() => {});
            assert.match(await sheet.locator('body').innerText(), /Lost key = backups lost forever[^]*Install Clavarium on a server\.[^]*Restore from a backup[^]*this key\.[^]*Storage access:/);
            assert.equal(await sheet.locator('button').count(), 0);
            /* Its full date, never "Today": two sheets told apart. */
            assert.match(await sheet.locator('body').innerText(), /Made (\d{1,2} [A-Z][a-z]{2} \d{4}|[A-Z][a-z]{2} \d{1,2}, \d{4}), \d\d:\d\d/);
            assert.doesNotMatch(await sheet.locator('body').innerText(), /Today/);
            if (wanted('33')) await sheet.screenshot({ path: join(SHOTS, `33-printed-sheet-${me.device}.png`), fullPage: true });
            /* Saved as PDF: what the browser's own print to PDF writes, A4. */
            if (me.device === 'desktop' && wanted('46')) await sheet.pdf({ path: join(SHOTS, '46-saved-sheet.pdf'), format: 'A4', printBackground: true });
            await sheet.close();
        }
        await me.page.fill('#bk-retype', 'ZZZZ' === key.slice(-4) ? 'YYYY' : 'ZZZZ');
        await me.until('the wrong characters are said', async () => me.page.locator('#bk-retype-said').isVisible());
        assert.equal(await me.page.locator('#bk-done').isDisabled(), true);
        await shoot(me, '10-wrong-last-4');
        await me.page.fill('#bk-retype', key.replace(/-/g, '').slice(-4).toLowerCase());
        assert.equal(await me.page.locator('#bk-done').isDisabled(), false);
        await me.page.locator('#bk-done').click();
        await me.until('the sheet is gone, the key with it', async () => (await text(me, 'bk-key')) === '' && !(await me.page.locator('#bk-step-key').isVisible()));
        const given = JSON.parse(readFileSync(join(b.dir, 'backup', 'given.json'), 'utf8'));
        assert.deepEqual(given, { place: { kind: 's3', endpoint: 's3.example.org', bucket: 'family', path: '', accessKey: 'AKIA-TEST', secretKey: 'very-secret-value' }, every: 'day', secrets: true });
        assert.equal(await me.page.locator('#bk-secret').inputValue(), '', 'the secret not left in the page');

        /* One copy made, not the other: never "OK" yet. */
        await me.until('the off-site copy is made', async () => /Off-site[^]*4\.2 GB/.test(await text(me, 'backups-rows')), 60_000)
            .catch(async (error) => { throw new Error(`${error.message}: ${readFileSync(join(b.dir, 'backup', 'status.json'), 'utf8')} | ${await text(me, 'backups').catch(() => '')}`); });
        assert.equal(await text(me, 'backups-state'), 'First backup to come');
        assert.equal(await me.page.locator('#backups-line').getAttribute('data-tone'), 'warn');
        assert.match(await text(me, 'backups-rows'), /On this server[^]*Storage[^]*s3\.example\.org\/family[^]*Not backed up[^]*beta/);
        await shoot(me, '11-first-backup-to-come');
        const moved = (await me.page.locator('#backups-rows .bk-home', { hasText: 'Keep it here' }).first().innerText()).split('\n')[0].trim();
        const outward = join(b.dir, 'vms', `clv-${moved}`, 'root', 'work', 'outward');
        symlinkSync('/etc', outward);
        await me.page.locator('#backups-rows button', { hasText: 'Keep it here' }).first().click();
        const refused = me.page.locator('#backups-rows .bk-home', { hasText: moved });
        await me.until('not moved, said on its line', async () => /Not moved: some links in this project point outside it\. It stays on its machine\./.test(await refused.innerText()));
        assert.equal(await refused.locator('details.bk-why small').isVisible(), false, 'the paths folded');
        assert.doesNotMatch(await refused.locator('small[data-tone="bad"]').innerText(), /\//, 'no path in the line');
        assert.equal(await refused.getByRole('button', { name: 'Keep it here' }).isEnabled(), true, 'tried again once fixed');
        await shoot(me, '47-keep-it-here-failed', '#backups-rows .set-row:has-text("Not backed up")', CHAPTER);
        rmSync(outward);
        await me.page.locator('#backups-rows button', { hasText: 'Keep it here' }).first().click();
        await me.until('its work is being moved', async () => (await me.page.locator('#backups-rows button', { hasText: 'Moving...' }).count()) === 1);
        await shoot(me, '12-keep-it-here');
        /* Moved: its line goes; it is backed up with the others. */
        await me.until('its work is kept here', async () => !(await me.page.evaluate(async () => (await (await fetch('/api/backup')).json()).notSaved.map((c) => c.name))).includes(moved), 60_000);
        await again(me);
        assert.match(await text(me, 'backups-rows'), new RegExp(`Conversations' settings[^]*${moved}`));
        await shoot(me, '34-keep-it-here-done');

        /* Both made: OK, green. */
        status(b, OK); await again(me);
        await me.until('all is well', async () => (await text(me, 'backups-state')) === 'OK');
        assert.equal(await me.page.locator('#backups-line').getAttribute('data-tone'), 'ok');
        assert.equal(await me.page.locator('#backups-banner').isVisible(), false);
        assert.match((await folded(me))[0], /^OK · /);
        await shoot(me, '13-all-ok');
        /* How safe the copies are from being erased: its own row. */
        const protection = me.page.locator('#backups-rows .set-row', { hasText: 'Protection' });
        assert.match(await protection.innerText(), /Unknown: check versions at the provider/);
        assert.doesNotMatch(await text(me, 'backups-rows'), /bucket/i);
        await shoot(me, '35-protection-unknown', '#backups-rows .set-row:has-text("Protection")', CHAPTER);
        for (const [name, s, said] of [
            ['48-protection-on', { ...OK, protection: { state: 'on' } }, /Protected: the provider keeps old versions/],
            ['49-protection-off-s3', { ...OK, protection: { state: 'off' } }, /Not protected: erasable if this server is hacked\s+Turn on versions at the provider\./],
            ['50-protection-off-sftp', { ...OK, kind: 'sftp', where: 'backup@nas.example.org:clavarium', protection: { state: 'off' } }, /Not protected: erasable if this server is hacked\s+An S3 storage with versions would protect them\./],
        ]) {
            status(b, s); await again(me);
            await me.until(name, async () => said.test(await protection.innerText()));
            await shoot(me, name, '#backups-rows .set-row:has-text("Protection")', CHAPTER);
        }
        status(b, OK); await again(me);
        /* Back up now: under way, then done. */
        status(b, { ...OK, remote: { ...OK.remote, running: { since: ago(0.05), percent: 40 } } }); await again(me);
        await me.until('under way', async () => /Under way · 40 %/.test(await text(me, 'backups-rows')));
        assert.equal(await me.page.locator('#backups-now').isDisabled(), true, 'held while it runs');
        assert.equal(await text(me, 'backups-now-said'), 'Backing up...');
        await shoot(me, '36-backup-now-running');
        status(b, OK); await again(me);
        const offBefore = await me.page.locator('#backups-rows .set-row', { hasText: 'Off-site' }).locator('small').first().innerText();
        await me.page.locator('#backups-now').click();
        await me.until('made now', async () => /^✓ Backed up \d\d:\d\d$/.test(await text(me, 'backups-now-said')), 60_000);
        assert.equal(await me.page.locator('#backups-now').isEnabled(), true);
        assert.notEqual(await me.page.locator('#backups-rows .set-row', { hasText: 'Off-site' }).locator('small').first().innerText(), offBefore, 'the off-site time is new');
        await shoot(me, '37-backup-now-done');
        /* Check now: under way, then its answer. */
        status(b, { ...OK, verify: { ...OK.verify, checking: true } }); await again(me);
        await me.until('checking', async () => /Checking\.\.\./.test(await text(me, 'backups-rows')));
        await shoot(me, '38-check-running', '#backups-rows .set-row:has-text("Last check")', CHAPTER);
        status(b, OK); await again(me);
        await me.page.locator('#backups-rows .set-row', { hasText: 'Last check' }).getByRole('button', { name: 'Check now' }).click();
        await me.until('checked', async () => /Checked Today/.test(await text(me, 'backups-rows')));
        await shoot(me, '39-check-done', '#backups-rows .set-row:has-text("Last check")', CHAPTER);
        writeFileSync(join(b.dir, 'check-fails'), '');
        await me.page.locator('#backups-rows .set-row', { hasText: 'Last check' }).getByRole('button', { name: 'Check now' }).click();
        await me.until('the check fails', async () => (await text(me, 'backups-state')) === 'The backup check failed', 30_000);
        assert.match(await text(me, 'backups-rows'), /Check failed: a part of the backups could not be read back/);
        await shoot(me, '51-check-failed-live');
        rmSync(join(b.dir, 'check-fails'));
        /* The disk getting full: a warning, orange, before the copies stop. */
        status(b, { ...OK, local: { ...OK.local, spaceLow: 14 } }); await again(me);
        await me.until('the disk is said', async () => (await text(me, 'backups-state')) === 'This server\'s disk is nearly full');
        assert.equal(await me.page.locator('#backups-line').getAttribute('data-tone'), 'warn');
        assert.deepEqual((await folded(me)).slice(0, 2), ['This server\'s disk is nearly full', 'warn']);
        assert.match(await text(me, 'backups-banner-do'), /Free space \(Resources\)/);
        await shoot(me, '40-storage-nearly-full');
        status(b, OK); await again(me);
        /* A new key, asked once more; its sheet. */
        await me.page.locator('#backups-rows button', { hasText: 'New key...' }).click();
        await shoot(me, '14-new-key-ask');
        await me.page.locator('#backups-rows button', { hasText: 'Make a new key' }).click();
        await me.until('a new sheet', async () => me.page.locator('#bk-step-key').isVisible());
        assert.notEqual(await text(me, 'bk-key'), key);
        await shoot(me, '15-new-key-sheet');
        const key2 = await text(me, 'bk-key');
        await me.page.fill('#bk-retype', key2.replace(/-/g, '').slice(-4));
        await me.page.locator('#bk-done').click();
        /* Change the storage: the same steps, Cancel to leave them. */
        await me.until('the rows again', async () => me.page.locator('#backups-rows').isVisible());
        await me.page.locator('#backups-rows button', { hasText: 'Change' }).click();
        await me.until('the storage is asked', async () => me.page.locator('#bk-step-where').isVisible());
        assert.equal(await text(me, 'bk-change-said'), 'Old backups stay at s3.example.org/family; a new storage gets a new sheet.');
        assert.equal(await me.page.locator('#bk-endpoint').inputValue(), '', 'an example, not a value');
        await shoot(me, '16-change-storage');
        await me.page.locator('#bk-cancel').click();

        /* What goes wrong: red, said at the top with what to do -- never a green dot over it. */
        for (const [name, s, title] of [
            ['17-failed-disk-full', { ...OK, local: { ...OK.local, lastAt: ago(0.1), ok: false, why: 'less than 10 % free on this server\'s disk' } }, 'Backup on this server failed'],
            ['18-late', { ...OK, remote: { ...OK.remote, lastAt: ago(80), lastOkAt: ago(80) } }, 'No backup off-site for 3 days'],
            ['19-disappeared', { ...OK, remote: { ...OK.remote, goneAt: ago(1), gone: 3 } }, 'Backups have disappeared'],
            ['20-check-failed', { ...OK, verify: { ...OK.verify, triedAt: ago(1), trialOk: false, trialWhy: 'a test file came back different' } }, 'The test restore failed'],
        ]) {
            status(b, s); await again(me);
            await me.until(`${name} is said`, async () => (await text(me, 'backups-state')) === title);
            assert.equal(await me.page.locator('#backups-line').getAttribute('data-tone'), 'bad', name);
            assert.equal(await me.page.locator('#backups-banner').isVisible(), true, name);
            assert.ok((await text(me, 'backups-banner-do')).length > 10, `${name}: what to do`);
            if (name === '17-failed-disk-full') assert.match(await text(me, 'backups-banner-do'), /^Free space \(Resources\), then Back up now\./);
            if (name === '18-late') assert.doesNotMatch(await text(me, 'backups-banner'), /look at Settings/);
            /* Folded or not, the chapter says the same, red, its dot red. */
            await me.until(`${name}: the chapter's dot`, async () => (await folded(me))[2] === 'bad');
            assert.deepEqual(await folded(me), [title, 'bad', 'bad'], name);
            await shoot(me, name);
        }
        const check = me.page.locator('#backups-rows .set-row', { hasText: 'Last check' });
        assert.match(await check.innerText(), /Checked .*Test restore failed: a test file came back different/);
        await check.getByRole('button', { name: 'Check now' }).click();
        await me.until('checked again', async () => /Checked Today/.test(await check.innerText()));

        /* A whole restore from Settings: which backup (its day, its size), then asked on a screen of its own. */
        status(b, OK); await again(me);
        await me.page.locator('#backups-rows button', { hasText: 'Choose a backup...' }).click();
        /* The same night here and off-site: one line, where it is kept said under it, no version. */
        await me.until('the backups are listed', async () => (await me.page.locator('#bk-snaps .bk-snap').count()) === 2);
        assert.match(await me.page.locator('#bk-snaps .bk-snap').first().innerText(), /^Yesterday \d\d:30 · 4\.2 GB\s+On this server and off-site$/);
        assert.equal(await me.page.locator('#bk-restore').isDisabled(), true);
        await me.page.locator('#bk-snaps .bk-snap').first().click();
        await shoot(me, '21-restore-pick');
        await me.page.locator('#bk-restore').click();
        await me.until('asked once more', async () => me.page.locator('#bk-step-confirm').isVisible());
        assert.match(await me.page.locator('#bk-step-confirm').innerText(), /Restore all of this server\?[^]*Yesterday[^]*set aside: nothing is lost[^]*offline for a few minutes: everyone is disconnected/);
        assert.equal(await me.page.locator('#bk-confirm-old').isVisible(), false, 'no old server to turn off: this is it');
        await shoot(me, '22-restore-confirm');
        await me.page.locator('#bk-confirm-yes').click();
        await me.until('the restore is followed', async () => (await me.page.locator('#bk-run-steps li[data-state="now"]').innerText().catch(() => '')) === 'Reading the backup');
        assert.equal(await me.page.locator('#bk-run-close').isVisible(), true, 'the page may be closed');
        assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'backup', 'restored.json'), 'utf8')), ['local', 'a1b2c3d4e5f6a7b8'], 'the newest, from here');
        assert.deepEqual((await folded(me)).slice(0, 2), ['Restoring', 'warn']);
        await shoot(me, '23-restore-running');
        status(b, { ...OK, restore: { state: 'running', step: 'Putting the files back' } });
        await me.until('a later step', async () => (await me.page.locator('#bk-run-steps li[data-state="done"]').count()) === 4);
        await shoot(me, '24-restore-step');
        /* Its ends: undone and put back, not done, done. */
        for (const [name, end, said] of [
            ['25-restore-rolled-back', { state: 'rolled-back', why: 'caddy does not hold', step: 'Starting the services' }, /^Clavarium did not restart with this backup\. Nothing changed\. Try an older backup\.$/],
            ['26-restore-failed', { state: 'failed', why: 'the backup could not be read: the key does not open it', step: 'Reading the backup' }, /^This backup could not be put back\. Nothing changed\. Try an older backup\.$/],
            ['27-restore-done', { state: 'done' }, /Everything is back/],
        ]) {
            status(b, { ...OK, restore: { state: 'running', step: 'Starting the services' } }); await again(me);
            await me.until('followed', async () => me.page.locator('#bk-step-run').isVisible());
            status(b, { ...OK, restore: end });
            await me.until(`${name} is said`, async () => said.test(await text(me, 'bk-run-said')));
            assert.equal(await me.page.locator('#bk-run-close').isVisible(), false);
            assert.equal(await me.page.locator('#bk-run-ok').isVisible(), true);
            if (end.step) {
                assert.equal(await me.page.locator('#bk-run-steps li[data-state="failed"]').innerText(), end.step, 'where it stopped');
                /* The reason folded under Details; an older backup one click away; the chapter says it, red. */
                assert.equal(await me.page.locator('#bk-run-why').isVisible(), true);
                assert.equal(await me.page.locator('#bk-run-why-text').isVisible(), false, 'folded');
                assert.equal(await me.page.locator('#bk-run-older').isVisible(), true);
                assert.deepEqual((await folded(me)).slice(0, 2), ['Not restored', 'bad']);
            }
            await shoot(me, name);
            if (end.state !== 'done') { await me.page.locator('#bk-run-ok').click(); await me.until('the rows again', async () => me.page.locator('#backups-rows').isVisible()); }
        }
        status(b, OK);
        assert.deepEqual(me.errors, []);
    }
});

/* A SERVER LOST, this one installed again: "Restore from a backup" on the welcome; the storage and the recovery key
   (a wrong one said right under it); its backups listed. */
test('backups: a fresh install restores a backup from its welcome', { skip: SKIP, timeout: 900_000 }, async (t) => {
    for (const device of DEVICES) {
        const b = await bench(t, { welcome: true });
        const me = await on(b, device, { camera: device !== 'desktop' });
        await me.until('the welcome offers a restore', async () => me.page.locator('#ft-restore').isVisible());
        /* The welcome from its top, then down to its restore. */
        await shoot(me, '28-welcome', 'h2:has-text("Welcome home.")', '#ft-restore');
        await me.page.locator('#ft-restore').click();
        await me.until('the storage and the key are asked', async () => me.page.locator('#bk-recovery').isVisible());
        assert.equal(await me.page.locator('#bk-every-row').isVisible(), false, 'how often comes with the backup');
        await me.page.fill('#bk-endpoint', 's3.example.org');
        await me.page.fill('#bk-bucket', 'family');
        await me.page.fill('#bk-access', 'AKIA-TEST');
        await me.page.fill('#bk-secret', 'very-secret-value');
        await shoot(me, '29-restore-where');
        /* The key's shape said here first, before the storage is blamed. */
        await me.page.fill('#bk-recovery', 'ABCD-EFGH-JK');
        await me.page.locator('#bk-next').click();
        await me.until('a short key is said', async () => (await text(me, 'backups-error')) === 'Key incomplete: 26 characters expected, 10 typed.');
        assert.equal(await me.page.evaluate(() => document.getElementById('backups-error').previousElementSibling?.id), 'bk-recovery-row', 'right under the key');
        assert.equal(await me.page.locator('#bk-step-where').isVisible(), true);
        await shoot(me, '30-restore-wrong-key');
        /* A phone or a tablet: its QR scanned with the camera; a desktop's browser here reads none, the button not shown. */
        assert.equal(await me.page.locator('#bk-scan').isVisible(), device !== 'desktop');
        if (device !== 'desktop') {
            await me.page.fill('#bk-recovery', '');
            /* The camera refused: said, and the key typed instead. */
            await me.page.evaluate(() => { window.cameraRefused = true; });
            await me.page.locator('#bk-scan').click();
            await me.until('the camera refused is said', async () => (await text(me, 'backups-error')) === 'No camera allowed: type the key instead.');
            assert.equal(await me.page.locator('#bk-scan-view').isVisible(), false);
            await shoot(me, '52-camera-refused', '#bk-recovery-row', CHAPTER);
            await me.page.evaluate(() => { window.cameraRefused = false; });
            await me.page.locator('#bk-scan').click();
            await me.until('the camera is shown', async () => me.page.locator('#bk-scan-view').isVisible());
            assert.equal(await me.page.locator('#backups-error').isVisible(), false);
            await shoot(me, '41-scan-qr', '#bk-recovery-row', CHAPTER);
            /* Another QR code (a menu's): said, the camera still looking. */
            await me.page.evaluate(() => { window.qrShown = 'other'; });
            await me.until('not a key is said', async () => (await text(me, 'bk-test-said')) === '✗ This QR code is not a recovery key.');
            assert.equal(await me.page.locator('#bk-scan-view').isVisible(), true);
            await shoot(me, '53-qr-not-a-key', '#bk-recovery-row', CHAPTER);
            await me.page.evaluate(() => { window.qrShown = true; });
            await me.until('the key is read', async () => (await me.page.locator('#bk-recovery').inputValue()) === 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23');
            assert.equal(await me.page.locator('#bk-scan-view').isVisible(), false, 'the camera stopped');
            await shoot(me, '42-scan-read', '#bk-recovery-row', CHAPTER);
        }
        await me.page.fill('#bk-recovery', 'abcd efgh jkmn pqrs tvwx yz01 23');
        await me.page.locator('#bk-next').click();
        await me.until('its backups are listed', async () => (await me.page.locator('#bk-snaps .bk-snap').count()) === 2);
        await me.page.locator('#bk-snaps .bk-snap').first().click();
        await me.page.locator('#bk-restore').click();
        /* A new install taking a lost server's place: the old one, if it still runs, turned off first. */
        await me.until('asked once more', async () => me.page.locator('#bk-step-confirm').isVisible());
        assert.equal(await me.page.locator('#bk-confirm-old').isVisible(), true);
        await shoot(me, '43-fresh-restore-confirm');
        await me.page.locator('#bk-confirm-yes').click();
        await me.until('the restore is followed', async () => me.page.locator('#bk-run-steps').isVisible());
        assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'backup', 'restored.json'), 'utf8')), ['remote', 'a1b2c3d4e5f6a7b8']);
        assert.equal(JSON.parse(readFileSync(join(b.dir, 'backup', 'given.json'), 'utf8')).recovery, 'abcd efgh jkmn pqrs tvwx yz01 23');
        assert.deepEqual(me.errors, []);
    }
});

/* Plain FTP chosen on purpose: kept as such, its risk on the storage's row after. */
test('backups: an FTP storage set up without TLS keeps its warning', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await on(b, 'desktop');
    await chapter(me);
    await me.page.locator('#backups-start').click();
    await me.page.locator('#bk-kind button[data-k="ftp"]').click();
    await me.page.locator('#bk-ftp-tls').click();
    await me.page.fill('#bk-ftp-host', 'files.example.org');
    await me.page.fill('#bk-login-user', 'ann');
    await me.page.fill('#bk-login-pass', 'pw-123456');
    await me.page.fill('#bk-login-path', 'clv');
    await me.page.locator('#bk-next').click();
    await me.until('the recovery sheet is shown', async () => me.page.locator('#bk-step-key').isVisible());
    const key = await text(me, 'bk-key');
    await me.page.fill('#bk-retype', key.replace(/-/g, '').slice(-4));
    await me.page.locator('#bk-done').click();
    assert.deepEqual(JSON.parse(readFileSync(join(b.dir, 'backup', 'given.json'), 'utf8')).place, { kind: 'ftp', host: 'files.example.org', port: 21, user: 'ann', password: 'pw-123456', path: 'clv' });
    assert.equal(await me.page.locator('#bk-login-pass').inputValue(), '', 'the password not left in the page');
    await me.until('the storage and its risk', async () => /ftp:\/\/ann@files\.example\.org\/clv[^]*Less safe/.test(await text(me, 'backups-rows')));
    assert.deepEqual(me.errors, []);
});

/* An updated server whose update could not fetch restic: said first, set up or not, with « Try again ». */
test('backups: the programs missing are said, and tried again from the page', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    status(b, { programs: { ok: false, at: ago(1), restic: 'failed', rclone: 'present', why: 'restic could not be downloaded (ENOTFOUND)' } });
    writeFileSync(join(b.dir, 'programs-fail'), '');
    for (const device of ['phone', 'desktop']) {
        const me = await on(b, device);
        await chapter(me);
        await me.until('the banner says what is missing', async () => me.page.locator('#backups-banner').isVisible());
        assert.equal(await text(me, 'backups-banner-title'), 'Backup programs not installed');
        assert.equal(await text(me, 'backups-banner-body'), 'A program backups need could not be downloaded.');
        assert.equal(await text(me, 'backups-state'), 'Not ready', 'the title said once, in the banner');
        await shoot(me, '54-programs-missing');
        await me.page.locator('#backups-banner-why summary').click();
        assert.match(await text(me, 'backups-banner-why-text'), /^restic could not be downloaded \(ENOTFOUND\)$/);
        assert.ok(await me.page.locator('#backups-banner-retry').isVisible());
        assert.equal((await folded(me))[1], 'bad', 'the folded line in red');
        await shoot(me, '56-programs-details');
        if (device === 'desktop') {
            /* Still failing: the reason said again. Then the network back: the banner goes. */
            await me.page.locator('#backups-banner-retry').click();
            await me.until('said again', async () => /ENOTFOUND/.test(await me.page.locator('#backups-banner-why-text').textContent()) && await me.page.locator('#backups-banner-retry').isEnabled());
            rmSync(join(b.dir, 'programs-fail'));
            await me.page.locator('#backups-banner-retry').click();
            await me.until('the banner gone', async () => !(await me.page.locator('#backups-banner').isVisible()));
            assert.equal(await text(me, 'backups-state'), 'Not set up');
            await shoot(me, '55-programs-back');
        }
        assert.deepEqual(me.errors.filter((e) => !/502|Not installed/.test(e)), []);
    }
});

/* A pass waiting for memory: what it needs, what is free, which try -- never a frozen "Under way". */
test('backups: a pass waiting for memory says how much and which try', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    status(b, { ...OK, remote: { ...OK.remote, running: { since: ago(0.3), percent: 0, waiting: 'memory', needMiB: 894, freeMiB: 684, tryNo: 2, tries: 4 } } });
    for (const device of ['phone', 'desktop']) {
        const me = await on(b, device);
        await chapter(me);
        await me.until('the off-site row says it', async () => /Waiting for memory \(needs 0\.9 GB free, 0\.7 free now\) · try 2 of 4/.test(await text(me, 'backups-rows')));
        assert.equal(await text(me, 'backups-state'), 'Waiting for free memory');
        assert.match(await text(me, 'backups-rows'), /Put a conversation to sleep, or wait: next try in 15 min/);
        await shoot(me, '57-memory-wait');
        assert.deepEqual(me.errors, []);
    }
});

/* « Reconstruire » (3.16): after a restore, the machines built again; each one left with why and its one action. */
test('backups: after a restore, the machines built again -- each one left with its action', { skip: SKIP, timeout: 900_000 }, async (t) => {
    for (const device of DEVICES) {
        const at = ago(0.2);
        const b = await bench(t, { launchSeconds: '5', dataFiles: { 'backups.json': [{ name: 'rebuild', startedAt: at, endedAt: ago(0.1), forRestore: at, total: 3, done: 3, current: null,
            items: [{ name: 'den', state: 'ready' }, { name: 'lab', state: 'reconnect', why: 'no home in the backup' }, { name: 'box', state: 'failed', why: 'not enough memory' }] }] } });
        const desk = await on(b, 'desktop');
        await desk.create('lab');
        await desk.create('box');
        const me = device === 'desktop' ? desk : await on(b, device);
        status(b, { ...OK, restore: { state: 'done', endedAt: at } });
        await chapter(me);
        const row = me.page.locator('#backups-rows .set-row', { hasText: 'Machines' });
        await me.until('the machines row', async () => (await row.count()) === 1);
        /* As many lines as counted: the ready one too. */
        assert.match(await row.innerText(), /1 ready · 1 to reconnect · 1 not built[^]*den\s+Ready[^]*lab[^]*sign in to its tool again[^]*box[^]*Not enough memory/);
        assert.equal(await row.locator('.bk-home').count(), 3);
        assert.deepEqual(await row.locator('.bk-home button').allInnerTexts(), ['Open', 'Build again'], 'one action each');
        await shoot(me, '31-machines', '#backups-rows .set-row:has-text("Machines")', CHAPTER);
        /* Its machine gone (the stand-in's), built again from here: under way; the host cannot (its disk full): said on its line. */
        const box = row.locator('.bk-home', { hasText: 'box' });
        rmSync(join(b.dir, 'vms', 'clv-box'), { recursive: true, force: true });
        writeFileSync(join(b.dir, 'launch-fails'), '');
        await box.getByRole('button', { name: 'Build again' }).click();
        await me.until('under way', async () => /Building: box/.test(await row.innerText()), 30_000);
        await shoot(me, '45-rebuild-running', '#backups-rows .set-row:has-text("Machines")', CHAPTER);
        await me.until('not built', async () => /Not built: this server's disk is full\. Free space \(Resources\), then Build again\./.test(await box.innerText()), 90_000);
        assert.equal(await box.locator('details.bk-why small').isVisible(), false, 'the host\'s words folded');
        assert.match(await row.innerText(), /1 ready · 1 to reconnect · 1 not built/);
        await shoot(me, '44-rebuild-failed', '#backups-rows .set-row:has-text("Machines")', CHAPTER);
        /* Room made: built again, its line follows. */
        rmSync(join(b.dir, 'launch-fails'), { force: true });
        rmSync(join(b.dir, 'vms', 'clv-box'), { recursive: true, force: true });
        await box.getByRole('button', { name: 'Build again' }).click();
        await me.until('built again', async () => /2 ready|1 ready · 2 to reconnect/.test(await row.innerText()), 90_000);
        await me.until('no failure left by the list', async () => !(await me.page.locator('#jobs-open').isVisible()) || !/failed/.test(await text(me, 'jobs-open')), 30_000);
        await shoot(me, '32-build-again', '#backups-rows .set-row:has-text("Machines")', CHAPTER);
        await row.locator('.bk-home', { hasText: 'lab' }).getByRole('button', { name: 'Open' }).click();
        await me.until('its conversation is opened', async () => !(await me.page.locator('#settings').isVisible()));
        assert.deepEqual(me.errors, []);
    }
});
