/* THE INSTALL STEP OFFERS THE PROGRAM OF THE LIST (0.4.0-next.22): « Install the box's software » says which program it will
   write -- the one a source of the administration's list brings as a full image (its name and version, one short line) -- and
   when no source has one (and no file is kept in the server's folder), the step says so as before. The sources here are small
   local git repositories. CLAVARIUM_SHOTS: a folder for the pictures (phone 390, desktop 1280; light and dark; the tag in
   CLAVARIUM_SHOT_TAG; English and French). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const APP_AT = 0x20000;
const appImage = (version) => { const b = Buffer.alloc(4096, 7); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const fullImage = (version) => { const b = Buffer.alloc(APP_AT + 4096, 5); b[0] = 0xe9; appImage(version).copy(b, APP_AT); return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });
function sourceRepo(root, name, version, { full = true } = {}) {
    const dir = join(root, name); mkdirSync(join(dir, 'releases'), { recursive: true });
    const app = appImage(version); const all = fullImage(version);
    writeFileSync(join(dir, 'releases', `${version}.bin`), app); writeFileSync(join(dir, 'releases', `${version}-full.bin`), all);
    writeFileSync(join(dir, 'box-program.json'), JSON.stringify({ name: 'Garden program', kind: 'voicebox', models: ['waveshare-esp32s3'], releases: [{ version, channel: 'stable', file: `releases/${version}.bin`, sha256: sha(app), size: app.length,
        ...(full ? { full: { file: `releases/${version}-full.bin`, sha256: sha(all), size: all.length } } : {}) }] }));
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    return `file://${dir}`;
}
const SIZES = [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 860 }]];
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate((x) => { document.documentElement.dataset.theme = x; }, scheme);
            await page.waitForTimeout(250);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name} fits at ${screen} ${scheme}`);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`) });
        }
    }
    await page.setViewportSize(was); await page.emulateMedia({ colorScheme: 'light' });
};
async function toPlug(t, { source = null, locale = 'en-US' } = {}) {
    const b = await bench(t);
    const root = mkdtempSync(join(tmpdir(), 'box-install-e2e-')); t.after(() => rmSync(root, { recursive: true, force: true }));
    const me = await b.person({ locale });
    const page = me.page;
    await page.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    if (source) {
        const url = sourceRepo(root, 'garden', '0.2.0', source);
        const added = await me.api('/api/boxes/sources', { url, confirm: true }); assert.equal(added.status, 201);
        await me.api('/api/boxes/sources/check', {});
    }
    await me.create('home');
    await page.locator('#nav-assets').click();
    await page.locator('#assets-new').click();
    await page.locator('.as-kinds button[data-kind="box"]').click();
    await page.locator('.bo-sheet [data-act="expert"]').click();
    await me.until('where', async () => page.locator('#box-conversation').isVisible());
    await page.locator('#box-conversation').selectOption('home');
    await page.locator('#box-next').click();
    await page.locator('.box-step[data-step="plug"]').waitFor({ state: 'visible' });
    return { b, me, page };
}

test('a source with a full image: the step says which program it installs, in one short line, with its version', { skip: SKIP }, async (t) => {
    const { me, page } = await toPlug(t, { source: { full: true } });
    await me.until('its button', async () => page.locator('#box-program').isVisible());
    assert.equal(await page.locator('#box-program-none').isVisible(), false);
    assert.equal(await page.locator('#box-image').innerText(), 'Garden program 0.2.0');
    const about = await page.evaluate(async () => (await fetch('/api/boxes/firmware-about')).json());
    assert.deepEqual({ present: about.present, version: about.version, name: about.name }, { present: true, version: '0.2.0', name: 'Garden program' });
    await shoot(page, 'installer-avec-image-en');
    assert.deepEqual(me.errors, []);
});

test('a source with a full image, in French: the same line', { skip: SKIP }, async (t) => {
    const { me, page } = await toPlug(t, { source: { full: true }, locale: 'fr-FR' });
    await me.until('its button', async () => page.locator('#box-program').isVisible());
    assert.equal(await page.locator('#box-image').innerText(), 'Garden program 0.2.0');
    assert.equal(await page.locator('#box-program').innerText(), 'Installer le logiciel du boîtier');
    await shoot(page, 'installer-avec-image-fr');
    assert.deepEqual(me.errors, []);
});

test('a source with the program only, or none: the step says this server has no software, as before', { skip: SKIP }, async (t) => {
    const { me, page } = await toPlug(t, { source: { full: false } });
    await me.until('no software here: said', async () => page.locator('#box-program-none').isVisible());
    assert.equal(await page.locator('#box-program').isVisible(), false);
    assert.equal(await page.locator('#box-image').isVisible(), false);
    assert.match(await page.locator('#box-program-none').innerText(), /This server does not have the box's software\./);
    await shoot(page, 'installer-sans-image-en');
    assert.deepEqual(me.errors, []);
});

test('no image, in French', { skip: SKIP }, async (t) => {
    const { me, page } = await toPlug(t, { locale: 'fr-FR' });
    await me.until('no software here: said', async () => page.locator('#box-program-none').isVisible());
    assert.match(await page.locator('#box-program-none').innerText(), /Ce serveur n'a pas le logiciel du boîtier\./);
    await shoot(page, 'installer-sans-image-fr');
    assert.deepEqual(me.errors, []);
});
