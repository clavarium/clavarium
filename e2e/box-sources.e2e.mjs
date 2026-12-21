/* WHERE A VOICE BOX'S PROGRAM COMES FROM (#711): Access > Voice boxes, « Box programs ». The list of git sources (here small
   local repositories: no network), an addition after its warning, a wrong address said calmly, « Check now » (the newest
   version and its state; a box in automatic mode is offered it by itself), a removal asked in place (Gambeli's too), and
   what happened noted. CLAVARIUM_SHOTS: its pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];
const programImage = (version) => { const b = Buffer.alloc(4096, 7); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });
/* A repository of programs, committed; its address. */
function sourceRepo(root, name, version) {
    const dir = join(root, name); mkdirSync(join(dir, 'releases'), { recursive: true });
    const bytes = programImage(version);
    writeFileSync(join(dir, 'releases', `${version}.bin`), bytes);
    writeFileSync(join(dir, 'box-program.json'), JSON.stringify({ name: 'Garden program', kind: 'voicebox', models: ['waveshare-esp32s3'], releases: [{ version, channel: 'stable', file: `releases/${version}.bin`, sha256: sha(bytes), size: bytes.length }] }));
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    return `file://${dir}`;
}
async function online(origin, key) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.otas = [];
    ws.on('message', (data, binary) => { if (binary) return; const m = JSON.parse(String(data)); if (m.t === 'ota') ws.otas.push(m); if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true })); });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.54', firmware_state: 'valid', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return ws;
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);
const shoot = async (page, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForTimeout(200);
            await page.locator('#box-sources').scrollIntoViewIfNeeded().catch(() => {});
            assert.ok(await fits(page), `${name} fits at ${screen} ${scheme}`);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize(was);
    await page.emulateMedia({ colorScheme: 'dark' });
};
async function open(t, { stub = null } = {}) {
    const b = await bench(t, { boxOrigin: 'https://clavarium.example.org' });
    const root = mkdtempSync(join(tmpdir(), 'box-src-e2e-')); t.after(() => rmSync(root, { recursive: true, force: true }));
    const me = await b.person({});
    const page = me.page;
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('home');
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.54' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    if (stub) await page.route('**/api/boxes/sources', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { sources: stub } }) : route.continue()));
    await me.nav('access');
    await page.locator('#map-boxes').click();
    await me.until('the sources', async () => (await page.locator('#box-sources .bsrc-row').count()) === (stub?.length ?? 1));
    return { b, me, page, root, ws };
}

test('the sources: Gambeli by default; a source added after its warning, read now, offered to a box; removed in place; Gambeli too, asked first', { skip: SKIP }, async (t) => {
    const { me, page, root, ws } = await open(t);
    const list = page.locator('#box-sources');
    assert.match(await list.locator('.bsrc-row').first().innerText(), /Gambeli/);
    assert.equal(await list.locator('[data-act="sources-remove"]').count(), 1);
    const field = list.locator('[data-act="sources-url"]');
    assert.equal(await field.isVisible(), false, 'the field is folded away at first');
    await list.locator('.bsrc-add > summary').click();
    assert.equal(await list.locator('.callout').innerText(), 'This program will run on your boxes', 'the warning in plain sight, with the field');
    const near = async () => { const f = await field.boundingBox(); const g = await list.locator('[data-act="sources-add"]').boundingBox(); return Math.abs(f.y - g.y) < 40 && g.x - (f.x + f.width) < 24; };
    assert.ok(await near(), 'the button is next to its field');
    /* A wrong address: a calm line, nothing added. */
    await field.fill('http://example.org/box.git'); await list.locator('[data-act="sources-add"]').click();
    await me.until('its line', async () => (await list.locator('.bsrc-err').isVisible()));
    assert.match(await list.locator('.bsrc-err').innerText(), /https/);
    assert.equal(await list.locator('.bsrc-row').count(), 1);
    assert.ok(await fits(page));
    /* A good one: added, read when asked, its version shown, the box offered it. */
    const url = sourceRepo(root, 'garden', '0.2.0');
    await field.fill(url); await list.locator('[data-act="sources-add"]').click();
    await me.until('two sources', async () => (await list.locator('.bsrc-row').count()) === 2);
    await list.locator('[data-act="sources-check"]').click();
    await me.until('its version', async () => /Version 0\.2\.0 · Ready/.test(await list.locator('.bsrc-row').nth(1).innerText()));
    assert.match(await list.locator('.bsrc-row').nth(0).innerText(), /Not reached/, 'Gambeli is nowhere here: a word, not an alert');
    assert.equal(await list.locator('.error, [role="alert"]:visible').count(), 0, 'nothing red');
    await me.until('offered by itself', async () => ws.otas.length === 1);
    assert.equal(ws.otas[0].size, 4096);
    assert.ok(await fits(page));
    await shoot(page, 'boitier-sources');
    /* Removal asked in place: cancelled, then done. */
    const row = list.locator('.bsrc-row').nth(1);
    await row.locator('[data-act="sources-remove"]').click();
    assert.match(await row.innerText(), /Remove this source\?/);
    await row.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await list.locator('.bsrc-row').count(), 2);
    await row.locator('[data-act="sources-remove"]').click();
    await row.locator('.bsrc-confirm button.danger, .bsrc-confirm .danger').click();
    await me.until('one source', async () => (await list.locator('.bsrc-row').count()) === 1);
    /* Gambeli: not without its question. */
    const gambeli = list.locator('.bsrc-row').first();
    await gambeli.locator('[data-act="sources-remove"]').click();
    assert.match(await gambeli.innerText(), /Remove Gambeli, the base source\?/);
    await shoot(page, 'boitier-sources-retirer');
    await gambeli.locator('.bsrc-confirm button.danger, .bsrc-confirm .danger').click();
    await me.until('none', async () => (await list.locator('.bsrc-row').count()) === 0);
    assert.equal((await me.api('/api/boxes/sources')).body.sources.length, 0, 'kept by the server');
    const said = (await me.api('/api/events?limit=50')).body;
    const texts = JSON.stringify(said);
    assert.match(texts, /Box program source added/); assert.match(texts, /Box program source removed/);
    await me.until('it fits again', async () => fits(page));
    assert.deepEqual(me.errors, []);
});

/* The pictures only (CLAVARIUM_SHOTS): the list as a real one reads, with the public address of Gambeli and a source that cannot be reached. */
test('pictures: the list with Gambeli, another source, one not reached', { skip: SKIP || !SHOTS }, async (t) => {
    const stub = [
        { id: 'gambeli', name: 'Gambeli', url: 'https://github.com/clavarium/clavarium-gambeli.git', builtin: true, state: 'ok', version: '0.1.55', problem: '' },
        { id: 'a1b2c3d4e5', name: 'Garden program', url: 'https://example.org/garden/box-program.git', builtin: false, state: 'ok', version: '0.3.0-beta.2', problem: '' },
        { id: 'f6e5d4c3b2', name: 'kitchen-box', url: 'https://example.net/kitchen/kitchen-box.git', builtin: false, state: 'failed', version: '', problem: 'not reached' }];
    const { page, me } = await open(t, { stub });
    await page.locator('#box-sources .bsrc-add > summary').click();
    await shoot(page, 'boitier-sources-liste');
    await me.until('it fits again (the layout settles after the picture sizes)', async () => fits(page));
    assert.deepEqual(me.errors, []);
});

/* WHAT A SOURCE FOLLOWS (#714): « Options » folded under the address, one field « Follow : »; what is followed shown on the source's own line,
   changed in place; a wrong value said calmly; a version that is not there is a line, not an alert; every change noted in What happened. */
test('follow: given when adding (a branch), shown on the line, changed in place, a missing version said calmly', { skip: SKIP }, async (t) => {
    const { me, page, root } = await open(t);
    const list = page.locator('#box-sources');
    assert.match(await list.locator('.bsrc-row').first().innerText(), /Follow: main/, 'Gambeli follows the main branch by default, said on its line');
    await list.locator('.bsrc-add > summary').click();
    const follow = list.locator('[data-act="sources-follow-new"]');
    assert.equal(await follow.isVisible(), false, 'the option is folded away at first');
    await list.locator('.bsrc-opts > summary').click();
    assert.equal(await follow.isVisible(), true);
    /* A source with a branch other than the main one. */
    const url = sourceRepo(root, 'garden', '0.2.0');
    const dir = url.replace('file://', '');
    git(dir, 'checkout', '-q', '-b', 'next');
    const bytes = programImage('0.3.0'); writeFileSync(join(dir, 'releases', '0.3.0.bin'), bytes);
    writeFileSync(join(dir, 'box-program.json'), JSON.stringify({ name: 'Garden program', kind: 'voicebox', models: ['waveshare-esp32s3'], releases: [{ version: '0.3.0', channel: 'stable', file: 'releases/0.3.0.bin', sha256: sha(bytes), size: bytes.length }] }));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'next'); git(dir, 'checkout', '-q', 'main');
    /* A wrong value: a calm line, nothing added. */
    await list.locator('[data-act="sources-url"]').fill(url); await follow.fill('--upload-pack=x');
    await list.locator('[data-act="sources-add"]').click();
    await me.until('its line', async () => (await list.locator('.bsrc-err').isVisible()));
    assert.match(await list.locator('.bsrc-err').innerText(), /branch, a version/i);
    assert.equal(await list.locator('.bsrc-row').count(), 1);
    await follow.fill('next'); await list.locator('[data-act="sources-add"]').click();
    await me.until('two sources', async () => (await list.locator('.bsrc-row').count()) === 2);
    const mine = list.locator('.bsrc-row').nth(1);
    await list.locator('[data-act="sources-check"]').click();
    await me.until('the branch\'s version', async () => /Version 0\.3\.0 · Ready/.test(await mine.innerText()));
    assert.match(await mine.innerText(), /Follow: next/);
    assert.ok(await fits(page));
    await shoot(page, 'boitier-sources-suivre');
    /* Changed in place: the warning with it; a version that does not exist is a line. */
    await mine.locator('[data-act="sources-follows"]').click();
    assert.equal(await mine.locator('.callout').innerText(), 'This program will run on your boxes');
    await mine.locator('[data-act="sources-follow-edit"]').fill('9.9.9');
    await mine.locator('[data-act="sources-follow-save"]').click();
    await me.until('the line says it', async () => /Version 9\.9\.9 not found/.test(await list.locator('.bsrc-row').nth(1).innerText()));
    assert.equal(await list.locator('.error, [role="alert"]:visible').count(), 0, 'nothing red');
    assert.match(await list.locator('.bsrc-row').nth(1).innerText(), /Follow: 9\.9\.9/);
    await shoot(page, 'boitier-sources-absente');
    await list.locator('.bsrc-row').nth(1).locator('[data-act="sources-follows"]').click();
    await list.locator('.bsrc-row').nth(1).locator('[data-act="sources-follow-edit"]').fill('');
    await list.locator('.bsrc-row').nth(1).locator('[data-act="sources-follow-save"]').click();
    await me.until('back to main', async () => /Version 0\.2\.0 · Ready/.test(await list.locator('.bsrc-row').nth(1).innerText()));
    assert.match(await list.locator('.bsrc-row').nth(1).innerText(), /Follow: main/);
    const texts = JSON.stringify((await me.api('/api/events?limit=50')).body);
    assert.match(texts, /follows next/); assert.match(texts, /Box program source followed/);
    assert.deepEqual(me.errors, []);
});

/* The pictures only: the options open, a source followed, one followed to a version that is not there, the change in place. */
test('pictures: follow, the option open, a branch followed, a version not found, the change in place', { skip: SKIP || !SHOTS }, async (t) => {
    const stub = [
        { id: 'gambeli', name: 'Gambeli', url: 'https://github.com/clavarium/clavarium-gambeli.git', builtin: true, follow: '', state: 'ok', version: '0.1.55', problem: '', missing: '' },
        { id: 'a1b2c3d4e5', name: 'Garden program', url: 'https://example.org/garden/box-program.git', builtin: false, follow: 'next', state: 'ok', version: '0.3.0', problem: '', missing: '' },
        { id: 'f6e5d4c3b2', name: 'kitchen-box', url: 'https://example.net/kitchen/kitchen-box.git', builtin: false, follow: '0.1.54-beta.1', state: 'none', version: '', problem: 'no version', missing: 'version' }];
    const { page, me } = await open(t, { stub });
    const list = page.locator('#box-sources');
    await list.locator('.bsrc-add > summary').click();
    await list.locator('.bsrc-opts > summary').click();
    await list.locator('[data-act="sources-follows"]').nth(1).click();
    await shoot(page, 'boitier-sources-options');
    await me.until('it fits again', async () => fits(page));
    assert.deepEqual(me.errors, []);
});
