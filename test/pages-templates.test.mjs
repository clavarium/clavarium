/* The ONE choice of a template (shape + look together) when a remote display is made or changed, and the confirmation
   before anything is shared with a code or with everybody. The engine keeps (layout, style): the table of templates
   (pagetemplates.mjs, KITS) is the one place to add a template; an older (layout, style) pair is still read. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pages } from '../server/pages.mjs';
import { KITS, TEMPLATE_IDS, STYLE_IDS, kitOf } from '../server/pagetemplates.mjs';
import { handlePagesApi } from '../server/pagehttp.mjs';
import { FILES } from '../server/main.mjs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const refused = (fn, status) => assert.throws(fn, (e) => e.status === status, `expected ${status}`);
const mem = () => new Pages({ file: '', exists: () => true });

test('the table of templates: id, name, layout, style, description; the four defaults pair a shape with a look', () => {
    assert.deepEqual(KITS.map((k) => [k.id, k.name, k.layout, k.style]), [
        ['plain', 'Plain', 'full', 'sober'], ['starship', 'Starship', 'tabs', 'lcars'],
        ['multifunction', 'Multifunction', 'boxes', 'cyan'], ['cockpit', 'Cockpit', 'focus', 'cockpit']]);
    assert.equal(new Set(KITS.map((k) => k.id)).size, KITS.length, 'ids are unique');
    for (const k of KITS) {
        assert.ok(TEMPLATE_IDS.includes(k.layout) && STYLE_IDS.includes(k.style), `${k.id} points to an engine layout and style`);
        assert.ok(typeof k.about === 'string' && k.about.length > 5 && k.about.length < 60, `${k.id} has a short line`);
        assert.equal(kitOf(k.layout, k.style), k.id);
        /* The preview is a real screenshot of the real rendering (tools/page-previews.mjs), light, served like any file. */
        assert.match(k.preview, /^\/page-previews\/[a-z0-9-]+\.jpg$/, `${k.id} names its screenshot`);
        const size = statSync(new URL(`../web${k.preview}`, import.meta.url)).size;
        assert.ok(size > 2000 && size < 150 * 1024, `${k.id}: ${size} bytes`);
        assert.deepEqual(FILES[k.preview], [`web${k.preview}`, 'image/jpeg'], `${k.id} is served`);
    }
    assert.ok(!KITS.some((k) => /star ?trek|enterprise|lcars/i.test(`${k.id} ${k.name} ${k.about}`)), 'no name of a work');
    assert.equal(kitOf('tabs', 'sober'), '', 'a pair no template names stays a pair');
});

test('creation by template: the engine gets its layout and style, the view says which template it is', () => {
    const p = mem();
    const made = p.create({ template: 'starship', access: 'account' }).page;
    assert.deepEqual([made.template, made.style, made.kit], ['tabs', 'lcars', 'starship']);
    assert.equal(made.title, 'Tabs', 'the default name is the layout\'s, as before');
    for (const k of KITS) { const v = p.create({ template: k.id, title: `n-${k.id}` }).page; assert.deepEqual([v.template, v.style, v.kit], [k.layout, k.style, k.id]); }
    refused(() => p.create({ template: 'starship', style: 'sober', title: 'x1' }), 400);
    assert.equal(p.create({ template: 'cockpit', style: 'cockpit', title: 'x2' }).page.kit, 'cockpit', 'a style that agrees is harmless');
    refused(() => p.create({ template: 'nothing' }), 400);
});

test('the older pair (layout + style) is still read: made by it, and stored by it', () => {
    const p = mem();
    const old = p.create({ template: 'tabs', style: 'lcars', title: 'Old' }).page;
    assert.deepEqual([old.template, old.style, old.kit], ['tabs', 'lcars', 'starship']);
    const odd = p.create({ template: 'boxes', style: 'sober', title: 'Odd' }).page;
    assert.deepEqual([odd.template, odd.style, odd.kit], ['boxes', 'sober', '']);
    const dir = mkdtempSync(join(tmpdir(), 'clv-pgkit-'));
    const file = join(dir, 'pages.json');
    writeFileSync(file, JSON.stringify({ seq: 1, secret: 'a'.repeat(64), sessions: {}, pages: { abc: { id: 'abc', title: 'Kitchen', template: 'focus', style: 'cockpit', access: 'account', codeHash: '', rev: 3, seq: 0, active: '', frames: [], signals: [], events: [], created: 1 } } }));
    const again = new Pages({ file, exists: () => true });
    assert.deepEqual([again.view('abc').template, again.view('abc').style, again.view('abc').kit], ['focus', 'cockpit', 'cockpit']);
});

test('changing the template of one made: layout and style follow, frames are kept in their new places', () => {
    const p = new Pages({ file: '', exists: () => true });
    const { page } = p.create({ template: 'plain', title: 'Wall' });
    p.attach(page.id, 'alpha');
    let v = p.update(page.id, { template: 'multifunction' }).page;
    assert.deepEqual([v.template, v.style, v.kit], ['boxes', 'cyan', 'multifunction']);
    assert.equal(v.frames[0].size, 'M');
    v = p.update(page.id, { template: 'cockpit' }).page;
    assert.deepEqual([v.template, v.style, v.frames[0].zone, v.frames[0].size], ['focus', 'cockpit', 'main', undefined]);
    p.attach(page.id, 'beta');
    refused(() => p.update(page.id, { template: 'plain' }), 409);
    assert.equal(p.view(page.id).template, 'focus', 'refused: nothing changed');
    p.detach(page.id, 'beta');
    assert.equal(p.update(page.id, { template: 'starship' }).page.frames.length, 1);
    refused(() => p.update(page.id, { template: 'nothing' }), 400);
    assert.equal(p.update(page.id, { style: 'sober' }).page.kit, '', 'an older PUT of a style alone still works');
});

async function bench(t) {
    const pages = mem();
    const server = createServer(async (request, response) => { if (!(await handlePagesApi(request, response, pages, { headers: {} }))) response.writeHead(404).end(); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
    return { pages, call };
}

test('the API: it lists the templates (one list), accepts `template`, and still accepts the older pair', async (t) => {
    const b = await bench(t);
    const listed = (await b.call('GET', '/api/pages')).body;
    assert.deepEqual(listed.templates.map((x) => [x.id, x.name, x.layout, x.style, x.preview]), KITS.map((k) => [k.id, k.name, k.layout, k.style, k.preview]));
    assert.ok(listed.templates.every((x) => x.about));
    const made = (await b.call('POST', '/api/pages', { template: 'cockpit', access: 'account' })).body.page;
    assert.deepEqual([made.template, made.style, made.kit], ['focus', 'cockpit', 'cockpit']);
    const old = (await b.call('POST', '/api/pages', { template: 'tabs', style: 'cyan', access: 'account', title: 'Older' })).body.page;
    assert.deepEqual([old.template, old.style], ['tabs', 'cyan']);
    assert.equal((await b.call('PUT', `/api/pages/${made.id}`, { template: 'plain' })).body.page.kit, 'plain');
    assert.equal((await b.call('POST', '/api/pages', { template: 'wall' })).status, 400);
});

test('sharing is confirmed: code and public need `share`, account does not (made and changed)', async (t) => {
    const b = await bench(t);
    assert.equal((await b.call('POST', '/api/pages', { template: 'plain', access: 'account', title: 'a' })).status, 200, 'account: nothing to confirm');
    assert.equal((await b.call('POST', '/api/pages', { template: 'plain', title: 'b' })).status, 200, 'no access given: account');
    for (const access of ['code', 'none']) {
        const r = await b.call('POST', '/api/pages', { template: 'plain', access, title: `c-${access}` });
        assert.equal(r.status, 409, `${access} made without confirmation`);
        assert.match(r.body.error, /confirm/i);
        assert.equal((await b.call('POST', '/api/pages', { template: 'plain', access, share: true, title: `d-${access}` })).status, 200);
    }
    assert.equal(b.pages.list().length, 4, 'the refused ones were not made');
    const mine = (await b.call('POST', '/api/pages', { template: 'plain', title: 'e' })).body.page;
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { access: 'code' })).status, 409, 'no frame on it: still confirmed');
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { access: 'none' })).status, 409);
    assert.equal(b.pages.view(mine.id).access, 'account');
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { access: 'code', share: true })).status, 200);
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { access: 'none' })).status, 409, 'code to public is opening further');
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { access: 'account' })).status, 200, 'back to account: nothing to confirm');
    assert.equal((await b.call('PUT', `/api/pages/${mine.id}`, { title: 'Renamed' })).status, 200, 'a change that is not an access');
});

test('the form: ONE selector of templates with a thumbnail and a line each; the confirmation is the creation\'s', () => {
    const ui = read('web/pages-ui.js');
    assert.equal(/set-pg-layout|set-pg-style|TEMPLATE_NOTE|STYLE_NOTE/.test(ui), false, 'no separate layout and style choice any more');
    assert.match(ui, /set-pg-template/);
    assert.match(ui, /pages-thumb/, 'a picture on each card');
    assert.match(ui, /src: t\.preview/, 'the picture is the template\'s screenshot');
    assert.match(read('tools/page-previews.mjs'), /KITS/, 'the script that makes them reads the table');
    assert.match(ui, /state\.templates/, 'the cards come from the server\'s list');
    assert.match(ui, /data-act': 'create'[\s\S]{0,200}onclick: ask/, 'Create asks first');
    assert.match(ui, /share: true/);
    const css = read('web/style.css');
    assert.match(css, /\.pages-thumb/);
});

test('words: a French label for the selector and for each default template, in the label file', () => {
    assert.equal(SETTINGS_WORDS_FR['set-pg-template'], 'Modèle');
    for (const k of KITS) { assert.ok(SETTINGS_WORDS_FR[`set-pg-k-${k.id}`], `name of ${k.id}`); assert.ok(SETTINGS_WORDS_FR[`set-pg-kd-${k.id}`], `line of ${k.id}`); }
    assert.ok(SETTINGS_WORDS_FR['set-pg-share-code'] && SETTINGS_WORDS_FR['set-pg-share-none']);
});
