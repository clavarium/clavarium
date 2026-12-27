/* THE PROGRAMS OF THE VOICE BOXES = THE PLATFORM'S ADMINISTRATION (card #734, 23-12): Settings > Voice boxes (an administrator's; never
   Access). A program is a NAME + a repository + a BRANCH; the same repository may be listed again with another branch; one is the
   default (Gambeli's to begin with). Real people: an administrator adds one (three fields, a green line of what the repository
   holds), duplicates it for another branch, makes one the default, removes one (asked in place, Gambeli's too); a member sees none of it
   and the server refuses it too; a box takes one BY NAME (the sheet of a new box, the page of a box: « Update » with its line A -> B);
   an AI that names a program gets it, or a readable refusal. Local git repositories (no network).
   CLAVARIUM_SHOTS: the pictures (phone 390, tablet 820, desktop 1280; light and dark), CLAVARIUM_SHOT_TAG their ending. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { bench, SKIP, openView } from './bench.mjs';

const SHOTS = process.env.CLAVARIUM_SHOTS ?? '';
const TAG = process.env.CLAVARIUM_SHOT_TAG ?? '';
const SIZES = [['phone', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 860 }]];
const programImage = (version, fill = 7) => { const b = Buffer.alloc(4096, fill); b[0] = 0xe9; b.writeUInt32LE(0xabcd5432, 32); b.write(version, 48, 'latin1'); b[48 + version.length] = 0; return b; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main', ...a], { cwd, env: GIT_ENV, stdio: 'pipe' });
/* A repository of programs: the main branch offers 0.2.0, the branch `dev` 0.3.0; its address. */
function sourceRepo(root, name, title = 'Radio') {
    const dir = join(root, name); mkdirSync(join(dir, 'releases'), { recursive: true });
    const a = programImage('0.2.0'); const b = programImage('0.3.0', 9);
    const desc = (v, bytes) => JSON.stringify({ name: title, kind: 'voicebox', models: ['waveshare-esp32s3'], releases: [{ version: v, channel: 'stable', file: `releases/${v}.bin`, sha256: sha(bytes), size: bytes.length }] });
    writeFileSync(join(dir, 'releases/0.2.0.bin'), a); writeFileSync(join(dir, 'box-program.json'), desc('0.2.0', a));
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'x');
    git(dir, 'checkout', '-q', '-b', 'dev');
    writeFileSync(join(dir, 'releases/0.3.0.bin'), b); writeFileSync(join(dir, 'box-program.json'), desc('0.3.0', b));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'dev'); git(dir, 'checkout', '-q', 'main');
    return `file://${dir}`;
}
async function online(origin, key) {
    const ws = new WebSocket(`${origin.replace('http', 'ws')}/c/api/box/ws`, { headers: { authorization: `Bearer ${key}` } });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.otas = [];
    ws.on('message', (data, binary) => { if (binary) return; const m = JSON.parse(String(data)); if (m.t === 'ota') ws.otas.push(m); if (m.id) ws.send(JSON.stringify({ t: 'ack', id: m.id, ok: true })); });
    ws.send(JSON.stringify({ t: 'hello', firmware: '0.1.60', firmware_state: 'valid', capabilities: ['wifi'], rssi: -50, volume: 60, muted: false, cutoff: 0.94, model: 'builtin' }));
    return ws;
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
/* Pictures of what the page shows now: three sizes, light and dark. `target`: what is brought into view. */
const shoot = async (page, name, target = '#box-sources') => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const was = page.viewportSize();
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        for (const scheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.waitForTimeout(250);
            await page.locator(target).first().scrollIntoViewIfNeeded().catch(() => {});
            assert.ok(await fits(page), `${name} fits at ${screen} ${scheme}`);
            await page.screenshot({ path: join(SHOTS, `${name}-${screen}-${scheme}${TAG}.png`), fullPage: true });
        }
    }
    await page.setViewportSize(was);
    await page.emulateMedia({ colorScheme: 'dark' });
};
const GIT = 'git' + '@';
const OWNER = 'owner@example.com'; const MEMBER = 'mum@example.com';
async function open(t, { members = false, locale = 'fr-FR' } = {}) {
    const b = await bench(t, { boxOrigin: 'https://clavarium.example.org', ...(members ? { operators: [OWNER, MEMBER], members: [MEMBER] } : {}) });
    const root = mkdtempSync(join(tmpdir(), 'box-prog-e2e-')); t.after(() => rmSync(root, { recursive: true, force: true }));
    const me = await b.person({ locale, ...(members ? { as: OWNER } : {}) });
    const page = me.page;
    await page.context().addInitScript(() => { try { localStorage.setItem('clavarium-theme', 'system'); } catch { /* */ } });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await me.create('home');
    return { b, me, page, root };
}
/* Settings, the tab « Advanced », the chapter of the voice boxes open. */
async function settings(me, page) {
    await me.nav('settings');
    await page.locator('#settings-nav button[data-group="advanced"]').click();
    const chapter = page.locator('#settings-ch-boxes');
    await me.until('the chapter of the voice boxes', async () => chapter.isVisible());
    if (!(await chapter.evaluate((d) => d.open))) await chapter.locator('> summary').click();
    await me.until('its list', async () => (await page.locator('#box-sources .bsrc-row').count()) >= 1);
    return page.locator('#box-sources');
}
const rowOf = (list, name) => list.locator(`.bsrc-row[data-name="${name}"]`);
const menu = async (list, name, act) => { await rowOf(list, name).locator('[data-act="program-more"]').click(); await list.locator(`[data-act="${act}"]`).click(); };
const add = async (me, list, { name, repo, branch = '', found }) => {
    await list.locator('[data-act="program-add"]').click();
    const form = list.locator('.bsrc-form');
    assert.equal(await text(form.locator('.bsrc-hint')), 'Dépôt : propriétaire/dépôt ou lien GitHub. Branche : main si vous hésitez.', 'the help line says the repository form too');
    await form.locator('[data-act="program-repo"]').fill(repo);
    if (branch) await form.locator('[data-act="program-branch"]').fill(branch);
    await me.until('what the repository holds', async () => /Trouvé|Rien trouvé/.test(await text(form.locator('[data-act="program-found"]'))));
    if (found) assert.equal(await text(form.locator('[data-act="program-found"]')), found);
    if (name) await form.locator('[data-act="program-name"]').fill(name);
    await form.locator('[data-act="program-save"]').click();
};

test('the administrator: the page is in Settings (not in Access); adds a program, duplicates it for another branch, makes one the default, removes one; Gambeli too', { skip: SKIP }, async (t) => {
    const { me, page, root, b } = await open(t);
    const url = sourceRepo(root, 'radio');
    /* Not in Access any more. */
    await me.nav('access'); await page.locator('#map-boxes').click();
    await me.until('the boxes page', async () => page.locator('#boxes').isVisible());
    assert.equal(await page.locator('#boxes #box-sources').count(), 0, 'nothing of the programs in Access');
    const list = await settings(me, page);
    assert.equal(await text(page.locator('#settings-ch-boxes > summary .chapter-title')), 'Boîtiers vocaux');
    assert.equal((await list.locator('h4').textContent()).trim(), 'Programmes');
    assert.match(await text(rowOf(list, 'Gambeli')), /Gambeli Par défaut/);
    assert.match(await text(rowOf(list, 'Gambeli')), /clavarium-gambeli · main/);
    assert.equal(await list.locator('.bsrc-form').count(), 0);
    /* A wrong address: said calmly, nothing added. */
    await list.locator('[data-act="program-add"]').click();
    const form = list.locator('.bsrc-form');
    assert.equal(await form.locator('label').count(), 3, 'three fields: name, repository, branch');
    assert.deepEqual(await form.locator('label > span').allInnerTexts(), ['Nom', 'Dépôt GitHub', 'Branche']);
    assert.equal(await form.locator('summary, details').count(), 0, 'no « Avancé »: the start and the end of the writing are automatic');
    await form.locator('[data-act="program-repo"]').fill('http://example.org/x.git');
    await form.locator('[data-act="program-name"]').fill('Mauvais');
    await form.locator('[data-act="program-save"]').click();
    await me.until('its line', async () => form.locator('.bsrc-err').isVisible());
    assert.match(await text(form.locator('.bsrc-err')), /Format : propriétaire\/dépôt ou lien GitHub/);
    assert.equal(await list.locator('.bsrc-row').count(), 1);
    await form.locator('[data-act="program-cancel"]').click();
    /* A good one: the green line, the name taken from the repository, added. */
    await add(me, list, { repo: url, found: 'Trouvé : Radio 0.2.0' });
    await me.until('two programs', async () => (await list.locator('.bsrc-row').count()) === 2);
    await list.locator('[data-act="sources-check"]').click();
    await me.until('its version', async () => /0\.2\.0 Prêt/.test(await text(rowOf(list, 'Radio'))));
    assert.match(await text(rowOf(list, 'Gambeli')), /Injoignable/, 'Gambeli is nowhere here: a word, not an alert');
    assert.equal(await list.locator('[role="alert"]:visible').count(), 0, 'nothing red');
    assert.ok(await fits(page));
    await shoot(page, 'programmes-liste');
    /* The menu never hides « + Add a program »: opened afresh at each size. */
    for (const [screen, size] of SIZES) {
        await page.setViewportSize(size);
        await rowOf(list, 'Radio').locator('[data-act="program-more"]').click();
        await list.locator('[data-act="program-add"]').scrollIntoViewIfNeeded();
        const m = await list.locator('.bsrc-menu').boundingBox(); const ad = await list.locator('[data-act="program-add"]').boundingBox();
        assert.ok(m.y + m.height <= ad.y + 1 || m.y >= ad.y + ad.height - 1, `the menu does not cover « Add a program » at ${screen}`);
        await list.locator('h4').click();
    }
    await page.setViewportSize(SIZES[0][1]);
    await rowOf(list, 'Radio').locator('[data-act="program-more"]').click();
    assert.deepEqual(await list.locator('.bsrc-menu button').allInnerTexts(), ['Modifier', 'Dupliquer', 'Par défaut', 'Retirer']);
    await shoot(page, 'programmes-menu');
    await list.locator('h4').click();
    /* The same name again: refused in a few words. */
    await add(me, list, { name: 'radio', repo: url, branch: 'dev' });
    await me.until('the name is taken', async () => /existe déjà/.test(await text(list.locator('.bsrc-form .bsrc-err'))));
    await list.locator('[data-act="program-cancel"]').click();
    /* Duplicated for another branch: the repository filled in, the branch asked. */
    await menu(list, 'Radio', 'program-dup');
    const dup = list.locator('.bsrc-form');
    assert.equal(await dup.locator('[data-act="program-repo"]').inputValue(), url);
    assert.equal(await dup.locator('[data-act="program-name"]').inputValue(), 'Radio 2');
    await dup.locator('[data-act="program-branch"]').fill('dev');
    await me.until('the dev branch holds 0.3.0', async () => (await text(dup.locator('[data-act="program-found"]'))) === 'Trouvé : Radio 0.3.0');
    await dup.locator('[data-act="program-name"]').fill('Radio dev');
    await shoot(page, 'programmes-ajout', '.bsrc-form');
    await dup.locator('[data-act="program-save"]').evaluate((b) => b.scrollIntoView({ block: 'center' }));
    await dup.locator('[data-act="program-save"]').click();
    await me.until('three programs', async () => (await list.locator('.bsrc-row').count()) === 3);
    await list.locator('[data-act="sources-check"]').click();
    await me.until('both read', async () => /0\.3\.0 Prêt/.test(await text(rowOf(list, 'Radio dev'))) && /0\.2\.0 Prêt/.test(await text(rowOf(list, 'Radio'))));
    assert.match(await text(rowOf(list, 'Radio')), /Ancienne version : la plus récente est 0\.3\.0 sur dev/, 'the line behind another branch says so, in one line');
    assert.equal(await rowOf(list, 'Radio dev').locator('[data-act="program-old"]').count(), 0, 'the newest says nothing');
    assert.match(await text(rowOf(list, 'Radio dev')), /· dev/); assert.match(await text(rowOf(list, 'Radio')), /· main/);
    /* Edited: its name; the branch; not into a duplicate. */
    await menu(list, 'Radio dev', 'program-edit');
    const edit = list.locator('.bsrc-form');
    assert.equal(await edit.locator('[data-act="program-name"]').inputValue(), 'Radio dev');
    await edit.locator('[data-act="program-name"]').fill('Radio essai');
    await edit.locator('[data-act="program-save"]').click();
    await me.until('renamed', async () => (await rowOf(list, 'Radio essai').count()) === 1);
    /* The default one. */
    await menu(list, 'Radio essai', 'program-set-default');
    await me.until('the default moved', async () => /Par défaut/.test(await text(rowOf(list, 'Radio essai'))) && !/Par défaut/.test(await text(rowOf(list, 'Gambeli'))));
    assert.deepEqual((await me.api('/api/boxes/sources')).body.sources.map((s) => [s.name, s.default]), [['Gambeli', false], ['Radio', false], ['Radio essai', true]]);
    await rowOf(list, 'Radio essai').locator('[data-act="program-more"]').click();
    assert.equal(await list.locator('[data-act="program-set-default"]').count(), 0, 'the default one is not offered « Par défaut » again');
    await list.locator('h4').click();
    await shoot(page, 'programmes-liste-defaut');
    /* Removed: asked in place, cancelled, then done; the default goes back to Gambeli. */
    await menu(list, 'Radio essai', 'program-remove');
    assert.match(await text(rowOf(list, 'Radio essai')), /Retirer « Radio essai » \?/);
    await shoot(page, 'programmes-retirer');
    await rowOf(list, 'Radio essai').getByRole('button', { name: 'Annuler' }).click();
    assert.equal(await list.locator('.bsrc-row').count(), 3);
    await menu(list, 'Radio essai', 'program-remove');
    await rowOf(list, 'Radio essai').locator('.bsrc-confirm .danger, .bsrc-confirm button.danger').click();
    await me.until('two programs', async () => (await list.locator('.bsrc-row').count()) === 2);
    assert.match(await text(rowOf(list, 'Gambeli')), /Par défaut/, 'Gambeli is the default again');
    /* Gambeli, the one delivered: the same question, and it goes. */
    await menu(list, 'Gambeli', 'program-remove');
    assert.match(await text(rowOf(list, 'Gambeli')), /Retirer « Gambeli », le programme livré \?/);
    await rowOf(list, 'Gambeli').locator('.bsrc-confirm .danger, .bsrc-confirm button.danger').click();
    await me.until('Radio alone', async () => (await list.locator('.bsrc-row').count()) === 1);
    assert.match(await text(rowOf(list, 'Radio')), /Par défaut/, 'the first one takes over');
    const said = JSON.stringify((await me.api('/api/events?limit=80')).body);
    assert.match(said, /Box program source added/); assert.match(said, /Box program source removed/); assert.match(said, /Box program by default/); assert.match(said, /Box program source edited/);
    assert.equal(b.errors?.length ?? 0, 0);
    assert.deepEqual(me.errors, []);
});

test('the address of a program, the base one too, is changed in the form as one writes it anywhere: owner/repo, a GitHub link, an ssh address; what is refused says the format (27-12)', { skip: SKIP }, async (t) => {
    const { me, page } = await open(t);
    const list = await settings(me, page);
    await menu(list, 'Gambeli', 'program-edit');
    const form = list.locator('.bsrc-form');
    assert.equal(await form.locator('[data-act="program-repo"]').evaluate((i) => i.readOnly), false, 'the address of the base program can be changed');
    await form.locator('[data-act="program-repo"]').fill('hello');
    await form.locator('[data-act="program-save"]').click();
    await me.until('the format said', async () => form.locator('.bsrc-err').isVisible());
    assert.equal(await text(form.locator('.bsrc-err')), 'Format : propriétaire/dépôt ou lien GitHub');
    await form.locator('[data-act="program-repo"]').fill(`${GIT}github.com:octo/hello.git`);
    await form.locator('[data-act="program-save"]').click();
    await me.until('its line', async () => (await list.locator('.bsrc-form').count()) === 0);
    /* the line is painted again once the answer is in: waited for, not read the instant the form closes */
    await me.until('its line says the new address', async () => /octo\/hello · main/.test(await text(rowOf(list, 'Gambeli'))));
    assert.match(await text(rowOf(list, 'Gambeli')), /octo\/hello · main/);
    const got = (await me.api('/api/boxes/sources')).body.sources.find((s) => s.id === 'gambeli');
    assert.equal(got.url, 'https://github.com/octo/hello.git');
    await menu(list, 'Gambeli', 'program-edit');
    assert.equal(await list.locator('.bsrc-form [data-act="program-repo"]').inputValue(), 'octo/hello', 'given back as owner/repo');
});

test('a member: nothing of it in Settings, and the server refuses every route too (one decision for the whole API)', { skip: SKIP }, async (t) => {
    const { b } = await open(t, { members: true });
    const member = await b.person({ as: MEMBER, locale: 'fr-FR' });
    await member.page.locator('#nav-settings').click().catch(() => {});
    await member.page.waitForTimeout(600);
    assert.equal(await member.page.locator('#settings-ch-boxes').isVisible(), false, 'no chapter of the voice boxes');
    assert.equal(await member.page.locator('#box-sources').isVisible(), false);
    const ask = (path, body) => member.page.evaluate(async ([p, bd]) => (await fetch(p, bd === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bd) })).status, [path, body]);
    for (const path of ['/api/boxes/sources']) assert.equal(await ask(path), 403, `GET ${path}`);
    for (const [path, body] of [['/api/boxes/sources', { url: 'https://example.org/a.git', confirm: true }], ['/api/boxes/sources/edit', { id: 'gambeli', name: 'x', confirm: true }], ['/api/boxes/sources/default', { id: 'gambeli' }], ['/api/boxes/sources/probe', { url: 'https://example.org/a.git' }], ['/api/boxes/sources/remove', { id: 'gambeli', confirm: true }], ['/api/boxes/sources/check', {}], ['/api/boxes/11111111-1111-4111-8111-111111111111/program', { program: 'gambeli' }]]) {
        assert.equal(await ask(path, body), 403, `POST ${path}`);
    }
    assert.deepEqual(member.errors.filter((e) => !/403/.test(e)), []);
});

test('a new box takes a program BY NAME: one program, its name; several, a choice with the default chosen; the code carries it', { skip: SKIP }, async (t) => {
    const { me, page, root } = await open(t);
    const url = sourceRepo(root, 'radio');
    for (const [name, branch] of [['Radio', ''], ['Radio dev', 'dev']]) await me.api('/api/boxes/sources', { url, name, follow: branch, confirm: true });
    await me.api('/api/boxes/sources/check', {});
    await me.until('both read', async () => (await me.api('/api/boxes/sources')).body.sources.filter((s) => s.state === 'ok').length === 2);
    await me.api('/api/boxes/sources/remove', { id: 'gambeli', confirm: true });
    await me.api('/api/boxes/sources/default', { id: (await me.api('/api/boxes/sources')).body.sources[0].id });
    const asked = [];
    await page.route('**/api/boxes/firmware-about*', (route) => { asked.push(new URL(route.request().url()).searchParams.get('program')); route.fulfill({ json: { present: true, name: 'Radio', version: '0.2.0', source: 'x' } }); });
    const codes = [];
    await page.route('**/api/boxes/code', (route) => { codes.push(route.request().postDataJSON()); route.continue(); });
    await page.reload();
    await me.nav('assets'); await page.locator('#assets-new').click(); await page.locator('.as-kinds button[data-kind="box"]').click();
    const sheet = page.locator('.bo-sheet'); await sheet.waitFor({ state: 'visible' });
    const pick = sheet.locator('[data-act="program"]');
    await me.until('the choice', async () => (await pick.count()) === 1);
    assert.deepEqual(await pick.locator('option').allInnerTexts(), ['Radio', 'Radio dev'], 'by name');
    assert.equal(await pick.locator('option:checked').innerText(), 'Radio', 'the default is chosen already');
    assert.equal(asked.at(-1), null, 'the default one is not pinned');
    await pick.selectOption({ label: 'Radio dev' });
    await me.until('asked for the other one', async () => asked.at(-1) !== null);
    assert.equal(asked.at(-1), (await me.api('/api/boxes/sources')).body.sources.find((s) => s.name === 'Radio dev').id);
    /* The choice is seen BEFORE « Install »: first in the document and higher on the screen, on every size. */
    for (const [, size] of SIZES) {
        await page.setViewportSize(size);
        const at = async (loc) => (await loc.boundingBox()).y;
        const install = sheet.locator('[data-act="install"]');
        assert.ok(await pick.evaluate((n, btn) => !!(n.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING), await install.elementHandle()), 'the choice precedes « Install » in the document');
        assert.ok(await at(pick) < await at(install), `the choice is above « Install » at ${size.width}`);
    }
    await page.setViewportSize(SIZES[0][1]);
    await shoot(page, 'programmes-nouveau-boitier', '.bo-sheet');
    assert.equal(codes.length, 0, 'nothing asked of the server before the cable');
    assert.deepEqual(me.errors, []);
});

test('a box in place: « Program: Radio », several programs, a choice by name and « Update » with its line A -> B; the box installs it', { skip: SKIP }, async (t) => {
    const { me, page, root, b } = await open(t);
    const url = sourceRepo(root, 'radio');
    for (const [name, branch] of [['Radio', ''], ['Radio dev', 'dev']]) await me.api('/api/boxes/sources', { url, name, follow: branch, confirm: true });
    await me.api('/api/boxes/sources/check', {});
    await me.until('both read', async () => (await me.api('/api/boxes/sources')).body.sources.filter((s) => s.state === 'ok').length === 2);
    await me.api('/api/boxes/sources/default', { id: (await me.api('/api/boxes/sources')).body.sources.find((s) => s.name === 'Radio').id });
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.60' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    await me.until('its program offered by itself', async () => ws.otas.length >= 1);
    await me.nav('assets');
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${box.id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const panel = page.locator('#assets-detail');
    await me.until('its settings', async () => (await panel.locator('.box-settings').count()) === 1);
    const line = panel.locator('[data-act="program-row"]');
    await me.until('the choice', async () => (await line.locator('select').count()) === 1);
    assert.equal(await line.locator('select option:checked').innerText(), 'Radio', 'the program it follows, by name');
    assert.equal(await panel.locator('[data-act="program-update"]').isVisible(), false, 'nothing to update before a change');
    await line.locator('select').selectOption({ label: 'Radio dev' });
    assert.match(await text(line.locator('.box-prog-line')), /^Radio 0\.1\.60 → Radio dev 0\.3\.0$/);
    await shoot(page, 'programmes-fiche-boitier', '[data-act="program-row"]');
    ws.otas.length = 0;
    await panel.locator('[data-act="program-update"]').click();
    await me.until('the box is told to fetch it', async () => ws.otas.length === 1);
    assert.equal(ws.otas[0].sha256, sha(programImage('0.3.0', 9)));
    await me.until('it says so', async () => /Fait/.test(await text(line.locator('.box-prog-line'))));
    assert.equal((await me.api('/api/boxes')).body.find((x) => x.id === box.id).program, (await me.api('/api/boxes/sources')).body.sources.find((s) => s.name === 'Radio dev').id);
    assert.deepEqual(me.errors, []);
});

test('a box in place, a member\'s view (or only one program): the line « Program: name », nothing to change', { skip: SKIP }, async (t) => {
    const { me, page, b } = await open(t);
    const { code } = (await me.api('/api/boxes/code', { conversation: 'home', name: 'Salon' })).body;
    const box = (await me.api('/c/api/box/pair', { code, firmware: '0.1.60' })).body;
    const ws = await online(b.origin, box.key); t.after(() => ws.terminate());
    await page.route('**/api/boxes/sources', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 403, json: { error: 'This is for administrators.' } }) : route.continue()));
    await me.nav('assets');
    const row = page.locator(`#assets-rows .as-row[data-asset="connexion:voicebox-${box.id.slice(0, 8)}"]`);
    await me.until('the box among the assets', async () => (await row.count()) === 1);
    await row.click();
    const line = page.locator('#assets-detail [data-act="program-row"]');
    await me.until('its program line', async () => (await line.count()) === 1);
    assert.match(await text(line), /^Programme Gambeli/);
    await page.waitForTimeout(400);
    assert.equal(await line.locator('select, button').count(), 0, 'read only');
    assert.deepEqual(me.errors, []);
});

test('the AI names a program: the card names it (name, version, repository · branch); an unknown name is a readable refusal with the names known', { skip: SKIP }, async (t) => {
    const { me, page, root } = await open(t);
    const url = sourceRepo(root, 'radio');
    for (const [name, branch] of [['Radio', ''], ['Radio dev', 'dev']]) await me.api('/api/boxes/sources', { url, name, follow: branch, confirm: true });
    await me.api('/api/boxes/sources/check', {});
    await me.until('both read', async () => (await me.api('/api/boxes/sources')).body.sources.filter((s) => s.state === 'ok').length === 2);
    const done = [];
    await page.route('**/api/tether/job-done', (route) => { done.push(route.request().postDataJSON()); route.fulfill({ json: { ok: true } }); });
    let jobs = [{ id: 'job-1', agent: 'conversation:home', verb: 'device.flash', module: 'device-flash.js', args: { name: 'Salon', program: 'radio DEV', wifi: false } }];
    await page.route('**/api/tether', async (route) => { const real = await (await route.fetch()).json(); await route.fulfill({ json: { ...real, jobs } }); });
    await page.reload();
    const openRequest = async () => { await openView(page, 'assets'); await me.until('the request is among its assets', async () => (await page.locator('#cassets-rows [data-asset="demandes:mine"]').count()) === 1); await page.locator('#cassets-rows [data-asset="demandes:mine"]').click(); };
    const card = () => page.locator('.bo-sheet').first();
    await openRequest();
    await me.until('its card', async () => (await card().count()) === 1, 30_000);
    assert.match(await text(card()), /Programme : Radio dev 0\.3\.0/);
    assert.match(await text(card()), /radio · dev$|· dev/);
    assert.equal(done.length, 0, 'nothing is said to the AI before it is done');
    await shoot(page, 'programmes-demande-ia', '.bo-sheet');
    /* An unknown one. */
    done.length = 0;
    jobs = [{ id: 'job-2', agent: 'conversation:home', verb: 'device.flash', module: 'device-flash.js', args: { name: 'Salon', program: 'Cuisine', wifi: false } }];
    await page.reload();
    await openRequest();
    await me.until('the refusal', async () => (await page.locator('.bo-refused').count()) === 1, 30_000);
    const said = await text(page.locator('.bo-refused'));
    assert.match(said, /Programme inconnu/); assert.match(said, /« Cuisine » : inconnu/); assert.match(said, /Connus : Gambeli, Radio, Radio dev/);
    await me.until('the AI is told', async () => done.length === 1);
    assert.equal(done[0].ok, false); assert.match(done[0].text, /No program named “Cuisine”\. Known: Gambeli, Radio, Radio dev\./);
    await shoot(page, 'programmes-demande-refusee', '.bo-refused');
    /* No dead end: the refusal has its button, « Fermer »; the AI was told once already, closing tells it nothing more. */
    const closeIt = page.locator('.bo-refused [data-act="close"]');
    assert.equal(await closeIt.count(), 1, 'a button to close the refusal');
    assert.equal(await text(closeIt), 'Fermer');
    jobs = [];
    await closeIt.click();
    await me.until('the refusal is gone', async () => (await page.locator('.bo-refused').count()) === 0);
    assert.equal(done.length, 1, 'the AI is not told a second time');
    assert.deepEqual(me.errors, []);
});

/* ONE TAP, THE SHEET, THE NAME THAT FITS (28-12, the owner's choice of 27-12): « + Gambeli beta » and « + Gambeli next » make their line with one
   tap (no form, no second tap, no double); a tap on a program opens its sheet (name, repository, branch, newest version, channel, check, boxes;
   fingerprint, size and models one level down; what the repository holds folded in it); the repository name wraps at a / or a -, never
   cut in a word, at 360, 390 and 820. */
test('« + Gambeli beta » and « + Gambeli next »: one tap makes the line (name, repository, branch); never twice; the buttons go once the line is there', { skip: SKIP }, async (t) => {
    const { me, page } = await open(t);
    const list = await settings(me, page);
    assert.deepEqual(await list.locator('[data-act="program-add-gambeli"]').allInnerTexts(), ['+ Gambeli beta', '+ Gambeli next']);
    await list.locator('[data-act="program-add-gambeli"][data-follow="beta"]').click();
    await me.until('its line', async () => (await rowOf(list, 'Gambeli beta').count()) === 1);
    assert.equal(await list.locator('.bsrc-form').count(), 0, 'no form: one tap');
    assert.match(await text(rowOf(list, 'Gambeli beta')), /clavarium\/clavarium-gambeli · beta/);
    assert.equal(await list.locator('[data-act="program-add-gambeli"][data-follow="beta"]').count(), 0, 'the beta button goes');
    await list.locator('[data-act="program-add-gambeli"][data-follow="next"]').click();
    await me.until('the next line', async () => (await rowOf(list, 'Gambeli next').count()) === 1);
    assert.equal(await list.locator('[data-act="program-add-gambeli"]').count(), 0, 'both lines there: both buttons gone');
    const got = (await me.api('/api/boxes/sources')).body.sources.map((s) => [s.name, s.url, s.follow, s.default]);
    assert.deepEqual(got.map((g, i) => (i ? g : [g[0], g[2], g[3]])), [['Gambeli', '', true], ['Gambeli beta', 'https://github.com/clavarium/clavarium-gambeli.git', 'beta', false], ['Gambeli next', 'https://github.com/clavarium/clavarium-gambeli.git', 'next', false]]);
    await page.reload(); await settings(me, page);
    assert.equal(await page.locator('#box-sources [data-act="program-add-gambeli"]').count(), 0, 'still none after a reload');
    await shoot(page, 'programmes-gambeli-un-tap');
    assert.deepEqual(me.errors, []);
});

test('the sheet of a program: a tap opens it (the short facts), « Plus d\'infos » the fingerprint, size and models, « Disponible dans ce dépôt » what the repository holds; the state says which version it speaks of', { skip: SKIP }, async (t) => {
    const { me, page, root } = await open(t);
    const url = sourceRepo(root, 'radio');
    const list = await settings(me, page);
    await add(me, list, { repo: url, found: 'Trouvé : Radio 0.2.0' });
    await me.until('two programs', async () => (await list.locator('.bsrc-row').count()) === 2);
    await list.locator('[data-act="sources-check"]').click();
    await me.until('its version', async () => /0\.2\.0 Prêt/.test(await text(rowOf(list, 'Radio'))));
    const row = rowOf(list, 'Radio');
    assert.equal(await row.locator('.bsrc-sheet').isVisible(), false, 'folded to begin with');
    await row.locator('[data-act="program-sheet"]').click();
    const sheet = row.locator('.bsrc-sheet');
    assert.equal(await sheet.isVisible(), true);
    assert.deepEqual(await sheet.locator('> dl > dt').allInnerTexts(), ['Nom', 'Dépôt', 'Branche', 'Plus récente', 'Canal', 'Vérifié', 'Boîtiers']);
    const dd = await sheet.locator('> dl > dd').allInnerTexts();
    assert.equal(dd[0], 'Radio'); assert.match(dd[1], /radio$/); assert.equal(dd[2], 'main'); assert.equal(dd[3], '0.2.0'); assert.equal(dd[4], 'stable');
    assert.match(dd[5], /^Prêt · 0\.2\.0 · /, 'the state says which version it speaks of'); assert.equal(dd[6], 'Aucun');
    const more = sheet.locator('details[data-act="program-more-info"]'); const avail = sheet.locator('details[data-act="program-available"]');
    assert.equal(await more.evaluate((d) => d.open), false); assert.equal(await avail.evaluate((d) => d.open), false);
    assert.equal(await text(more.locator('summary')), 'Plus d\'infos'); assert.equal(await text(avail.locator('summary')), 'Disponible dans ce dépôt');
    await more.locator('summary').click();
    const sum = (await me.api('/api/boxes/sources')).body.sources.find((s) => s.name === 'Radio');
    assert.match(await text(more), new RegExp(`Empreinte ${sum.sha256.slice(0, 8)}`)); assert.match(await text(more), /Taille 4 Ko/); assert.match(await text(more), /Modèles waveshare-esp32s3/);
    await avail.locator('summary').click();
    assert.match(await text(avail), /0\.2\.0 · stable/);
    await shoot(page, 'programmes-fiche', '.bsrc-sheet');
    await row.locator('[data-act="program-sheet"]').click();
    assert.equal(await sheet.isVisible(), false, 'a second tap folds it');
    assert.deepEqual(me.errors, []);
});

test('the repository name never breaks in the middle of a word on a phone: it goes to the next line at a / or a -, at 360, 390 and 820', { skip: SKIP }, async (t) => {
    const { me, page } = await open(t);
    const list = await settings(me, page);
    await list.locator('[data-act="program-add-gambeli"][data-follow="beta"]').click();
    await me.until('its line', async () => (await rowOf(list, 'Gambeli beta').count()) === 1);
    for (const width of [360, 390, 820]) {
        await page.setViewportSize({ width, height: 844 });
        for (const name of ['Gambeli', 'Gambeli beta']) {
            const bad = await rowOf(list, name).locator('.bsrc-url').evaluate((el) => {
                const out = []; const box = el.getBoundingClientRect(); const row = el.closest('.bsrc-row').getBoundingClientRect();
                if (box.right > row.right + 1 || el.scrollWidth > el.clientWidth + 1) out.push('clipped');
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let prev = null; let n;
                while ((n = walker.nextNode())) for (let i = 0; i < n.length; i++) {
                    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const rect = r.getClientRects()[0]; if (!rect) continue;
                    if (prev && rect.top > prev.top + 4 && !/[\/\-\s·]/.test(prev.ch)) out.push(`cut after « ${prev.ch} » (${n.data.slice(Math.max(0, i - 6), i + 6)})`);
                    prev = { top: rect.top, ch: n.data[i] };
                }
                return out;
            });
            assert.deepEqual(bad, [], `${name} at ${width}`);
        }
        assert.ok(await fits(page), `the page fits at ${width}`);
    }
    assert.deepEqual(me.errors, []);
});
