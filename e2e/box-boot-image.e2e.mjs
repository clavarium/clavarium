/* THE PICTURE OF THE BOOT BUTTON, GIVEN BY THE PROGRAM (24-12): when the box is not found, the sheet of the new box shows the picture
   the CHOSEN program names in its box-program.json (`bootImage`), served by this server; a program without one: no picture (none of
   Clavarium's own); a picture that is not one (its type, its path): left out, and the page of the programs says so in a line.
   The box's writing is a stand-in that says « not found ». CLAVARIUM_SHOTS: a folder for the pictures (phone 390, desktop 1280, light
   and dark, French and English); CLAVARIUM_SHOT_TAG their ending; CLAVARIUM_BOOT_PICTURE: a real picture for them (else a made-up one). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1'); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0); return Buffer.concat([head, data, tail]); };
/* A made-up PNG, 360 x 228, a gradient with two round marks. */
function madeUpPng() {
    const w = 360; const h = 228; const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const at = y * (w * 3 + 1) + 1 + x * 3; const dx1 = x - 120; const dy1 = y - 110; const dx2 = x - 240; const dy2 = y - 110;
        const ring = (dx, dy) => { const d = Math.hypot(dx, dy); return d > 26 && d < 32; };
        const [r, g, b] = ring(dx1, dy1) ? [240, 160, 30] : ring(dx2, dy2) ? [230, 30, 30] : [20 + (x * 40) / w, 70 + (y * 60) / h, 140];
        raw[at] = r; raw[at + 1] = g; raw[at + 2] = b;
    }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PICTURE = process.env.CLAVARIUM_BOOT_PICTURE ? readFileSync(process.env.CLAVARIUM_BOOT_PICTURE) : madeUpPng();
const programImage = (version) => { const b = Buffer.alloc(4096, 7); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });
function sourceRepo(root, name, { boot = null, bytes = PICTURE } = {}) {
    const dir = join(root, name); mkdirSync(join(dir, 'releases'), { recursive: true }); mkdirSync(join(dir, 'docs'), { recursive: true });
    const app = programImage('0.2.0'); writeFileSync(join(dir, 'releases/0.2.0.bin'), app);
    writeFileSync(join(dir, 'box-program.json'), JSON.stringify({ name: 'Garden program', kind: 'voicebox', models: ['waveshare-esp32s3'],
        ...(boot ? { bootImage: boot } : {}), releases: [{ version: '0.2.0', channel: 'stable', file: 'releases/0.2.0.bin', sha256: sha(app), size: app.length }] }));
    if (boot && bytes && !boot.startsWith('..')) writeFileSync(join(dir, boot), bytes);
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    return `file://${dir}`;
}
const fakeCable = () => {
    const port = { readable: new ReadableStream({ start() {} }), writable: new WritableStream({ write() {} }), open: async () => {}, close: async () => {} };
    Object.defineProperty(Navigator.prototype, 'serial', { configurable: true, get: () => ({ requestPort: async () => port, getPorts: async () => [] }) });
};
const NOT_FOUND = `
export async function run(args, { root }) { root.replaceChildren(document.createElement('p')); return { ok: false, text: 'no device was chosen' }; }`;
const SIZES = [['phone', { width: 390, height: 800 }], ['desktop', { width: 1280, height: 800 }]];
const shoot = async (page, name, target = '') => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate((x) => { document.documentElement.dataset.theme = x; }, scheme);
            await page.waitForTimeout(250);
            if (target) await page.locator(target).scrollIntoViewIfNeeded();
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`) });
        }
    }
    await page.setViewportSize(was);
};
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
async function rig(t, { locale = 'en-US', repos = {} } = {}) {
    const b = await bench(t);
    const root = mkdtempSync(join(tmpdir(), 'box-boot-e2e-')); t.after(() => rmSync(root, { recursive: true, force: true }));
    const me = await b.person({ locale, context: await b.browser.newContext({ viewport: SIZES[0][1], locale, hasTouch: true }) });
    const page = me.page;
    await page.addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.addInitScript(fakeCable);
    await page.route('**/vendor/tether/device-flash.js', (r) => r.fulfill({ contentType: 'text/javascript', body: NOT_FOUND }));
    await page.route('**/api/boxes/firmware-about*', (r) => r.fulfill({ json: { present: true, name: 'Garden program', version: '0.2.0', source: 'github' } }));
    for (const [name, opts] of Object.entries(repos)) { const added = await me.api('/api/boxes/sources', { url: sourceRepo(root, name, opts), confirm: true }); assert.equal(added.status, 201, name); }
    await me.api('/api/boxes/sources/check', {});
    await page.reload();
    await me.create('home');
    return { b, me, page, root };
}
async function notFound(r) {
    const { me, page } = r;
    if (await page.locator('#back').isVisible()) await page.locator('#back').click();
    await page.locator('#nav-assets').click();
    await page.locator('#assets-new').click();
    await page.locator('.as-kinds button[data-kind="box"]').click();
    await page.locator('.bo-sheet').waitFor({ state: 'visible' });
    await page.locator('.bo-sheet .bo-main:visible').click();
    await me.until('not found', async () => (await page.locator('.bo-sheet').getAttribute('data-kind')) === 'notfound');
}

test('a program that names a picture of the boot button: it is shown when the box is not found, from this server, small and whole', { skip: SKIP }, async (t) => {
    const r = await rig(t, { repos: { garden: { boot: 'docs/boot-button.png' } } });
    await notFound(r);
    const img = r.page.locator('.bo-sheet .bo-bootimg img');
    await img.waitFor({ state: 'visible' });
    assert.match(await img.getAttribute('src'), /^\/api\/boxes\/sources\/[0-9a-z_-]+\/boot-image$/i);
    await r.me.until('loaded', async () => img.evaluate((i) => i.complete && i.naturalWidth > 0));
    assert.ok((await img.getAttribute('alt'))?.length > 0 && (await img.getAttribute('alt')).length <= 40, 'a short alt');
    const box = await img.boundingBox();
    assert.ok(box.width <= 390 && box.height <= 260, `not huge: ${box.width}x${box.height}`);
    assert.ok(await fits(r.page), 'nothing sticks out');
    assert.equal(await r.page.locator('.bo-sheet .bo-bootimg').count(), 1);
    await shoot(r.page, 'boot-image-avec-en');
    assert.deepEqual(r.me.errors, []);
});

test('the same in French', { skip: SKIP }, async (t) => {
    const r = await rig(t, { locale: 'fr-FR', repos: { garden: { boot: 'docs/boot-button.png' } } });
    await notFound(r);
    await r.page.locator('.bo-sheet .bo-bootimg img').waitFor({ state: 'visible' });
    await shoot(r.page, 'boot-image-avec-fr');
    assert.deepEqual(r.me.errors, []);
});

test('a program without one: no picture at all, nothing of Clavarium\'s in its place', { skip: SKIP }, async (t) => {
    const r = await rig(t, { repos: { plain: {} } });
    await notFound(r);
    assert.equal(await r.page.locator('.bo-sheet img').count(), 0);
    assert.equal(await r.page.locator('.bo-sheet .bo-bootimg').count(), 0);
    assert.match(await r.page.locator('.bo-sheet').innerText(), /Box not found/);
    await shoot(r.page, 'boot-image-sans-en');
    assert.deepEqual(r.me.errors, []);
});

test('a picture that is not one (a script named .png) or a path out of the repository: left out, the programs page says so in a line', { skip: SKIP }, async (t) => {
    const r = await rig(t, { repos: { svg: { boot: 'docs/boot-button.png', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') }, out: { boot: '../boot.png' } } });
    await notFound(r);
    assert.equal(await r.page.locator('.bo-sheet img').count(), 0, 'no picture');
    const rows = await r.page.evaluate(async () => (await (await fetch('/api/boxes/sources')).json()).sources.filter((s) => !s.builtin));
    assert.equal(rows.length, 2); for (const s of rows) { assert.equal(s.bootImage ?? false, false); assert.ok(s.bootProblem, 'a reason'); }
    await r.me.nav('settings');
    await r.page.locator('#settings-nav button[data-group="advanced"]').click();
    const chapter = r.page.locator('#settings-ch-boxes');
    await r.me.until('the chapter of the voice boxes', async () => chapter.isVisible());
    if (!(await chapter.evaluate((d) => d.open))) await chapter.locator('> summary').click();
    await r.me.until('the rows', async () => (await r.page.locator('#box-sources .bsrc-row').count()) >= 3);
    const lines = await r.page.locator('#box-sources .bsrc-boot-bad').allInnerTexts();
    assert.equal(lines.length, 2, 'one line for each');
    for (const l of lines) assert.equal(l.trim(), 'Boot button picture left out');
    assert.equal(await r.page.locator('#box-sources img').count(), 0);
    assert.ok(await fits(r.page));
    await shoot(r.page, 'boot-image-programmes-refuse-en', '#box-sources .bsrc-row:last-child');
    assert.deepEqual(r.me.errors, []);
});
