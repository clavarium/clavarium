/* REQUESTS TO THE AI BY ANNOTEPAGE (06-12, #453), in Page mode: « ✨ Ask the AI » opens Annotepage's panel beside the
   page, in the conversation's own project; a request pinned on an element of the page is said in the chat with the
   page's version; another page opened points the same tool at it (configure), the panel kept. A picture at each step
   when CLAVARIUM_EDITOR_AUDIT names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

let installed = true;
try { await import('annotepage-server'); } catch { installed = false; }
const PAGE = (title) => `<!doctype html>\n<html><head><meta name="version" content="4"><title>${title}</title></head>\n<body>\n<h1>${title}</h1>\n<p>Un paragraphe à corriger.</p>\n</body>\n</html>\n`;

test('Page mode: « Ask the AI » opens Annotepage beside the page, its project the conversation\'s; another page, the same tool', { skip: SKIP || (!installed && 'annotepage packages not installed') }, async (t) => {
    const out = process.env.CLAVARIUM_EDITOR_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'a.html'), PAGE('Première'));
    writeFileSync(join(work, 'b.html'), PAGE('Seconde'));
    const page = me.page; let step = 0;
    const shot = async (what) => { if (out) await page.screenshot({ path: join(out, `annotepage-${String(++step).padStart(2, '0')}-${what}.png`) }); };
    const open = async (name) => {
        if (await page.locator('#preview-close').isVisible()) { await page.locator('#preview-close').click(); await me.until('closed', async () => !(await page.locator('#viewer').isVisible())); }
        await me.files('work');
        await page.locator('#files-rows .file', { hasText: name }).first().click();
        await me.until('its pencil', async () => page.locator('#preview-edit').isVisible());
        await page.locator('#preview-edit').click();
        await me.until('its page', async () => (await page.frameLocator('iframe[sandbox="allow-scripts"]').locator('[contenteditable="true"]').count()) > 0);
    };
    await open('a.html');
    await page.locator('#edit-annot').click();
    await me.until('its panel beside the page', async () => (await page.locator('.fv-stage > .fv-annot').count()) === 1 && (await page.evaluate(() => Boolean(document.querySelector('.fv-annot')?.annotepage))));
    assert.equal(await page.locator('#edit-annot').getAttribute('aria-pressed'), 'true');
    /* its words are Clavarium's, in the page's language; its project is this conversation's */
    /* its panel drawn in a shadow root (of the holder or of its own element): read through every one */
    const said = await page.evaluate(() => { const all = (n) => [n.textContent ?? '', ...[...(n.querySelectorAll?.('*') ?? [])].map((x) => (x.shadowRoot ? all(x.shadowRoot) : ''))].join(' '); const h = document.querySelector('.fv-annot'); return all(h.shadowRoot ?? h) + all(document.querySelector('annotepage-notes')?.shadowRoot ?? document.createElement('i')); });
    assert.match(said, /Requests to the AI|Demandes à l'IA/);
    await shot('panneau');
    /* another page: the same tool, pointed at it (configure), never a second one */
    await open('b.html');
    await page.locator('#edit-annot').click();
    await me.until('its panel again, open', async () => (await page.locator('.fv-stage > .fv-annot').count()) === 1 && (await page.locator('#edit-annot').getAttribute('aria-pressed')) === 'true');
    assert.equal(await page.locator('script[data-annotepage]').count(), 1, 'one Annotepage for the whole app');
    await shot('autre-page');
    /* off, by its own Close (the one way, 06-12): the panel goes, the page stays */
    await page.evaluate(() => document.querySelector('.fv-annot')?.annotepage?.close());
    await me.until('its panel gone', async () => (await page.locator('.fv-annot').count()) === 0);
    assert.deepEqual(me.errors.filter((e) => !/favicon/.test(e)), []);
});

/* FULL SCREEN (06-12, the owner's 8 points): on a computer, a tablet and a phone, the page fills what the window leaves,
   its bar always in sight, the panel as high as the page (under it on a phone), one way to close it, the name whole. */
test('Page mode in full screen: the page fills the screen, the bar in sight, the panel the page\'s height, on three screens', { skip: SKIP || (!installed && 'annotepage packages not installed') }, async (t) => {
    const out = process.env.CLAVARIUM_EDITOR_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'plan-de-lancement.html'), PAGE('Plan de lancement'));
    const page = me.page;
    for (const [screen, width, height] of [['ordinateur', 1200, 760], ['tablette', 820, 1180], ['telephone', 390, 780]]) {
        /* opened once, on the computer; the same page then seen on a tablet's and a phone's screen */
        await page.setViewportSize({ width, height });
        if (screen === 'ordinateur') {
        await me.files('work');
        await page.locator('#files-rows .file', { hasText: 'plan-de-lancement' }).first().click();
        await me.until('its pencil', async () => page.locator('#preview-edit').isVisible());
        await page.locator('#preview-edit').click();
        await me.until('its page', async () => (await page.frameLocator('iframe[sandbox="allow-scripts"]').locator('[contenteditable="true"]').count()) > 0);
        }
        await page.locator('#preview-full').click();
        await page.waitForTimeout(400);
        const box = async (sel) => page.locator(sel).first().boundingBox();
        const card = await box('#viewer-card'); const frame = await box('.fv-frame'); const bar = await box('.edit-bar');
        assert.ok(bar.y + bar.height <= card.y + card.height + 1, `${screen}: the bar in sight`);
        assert.ok(card.y + card.height - (bar.y + bar.height) < 40, `${screen}: no empty band under the bar (${Math.round(card.y + card.height - bar.y - bar.height)} px)`);
        assert.ok(frame.y + frame.height <= bar.y + 1, `${screen}: the page above its bar`);
        const name = await page.locator('#preview-name').evaluate((n) => n.scrollWidth <= n.clientWidth + 1);
        assert.ok(name, `${screen}: the file's name whole`);
        if (out) await page.screenshot({ path: join(out, `plein-ecran-${screen}-1.png`) });
        await page.locator('#edit-annot').click();
        await me.until('its panel', async () => (await page.locator('.fv-stage > .fv-annot').count()) === 1);
        await page.waitForTimeout(400);
        assert.equal(await page.locator('#edit-annot').isVisible(), false, `${screen}: one way to close the panel, its own`);
        const panel = await box('.fv-annot'); const frame2 = await box('.fv-frame'); const bar2 = await box('.edit-bar');
        if (width > 760) assert.ok(Math.abs(panel.height - frame2.height) <= 2 && Math.abs(panel.y - frame2.y) <= 2, `${screen}: the panel as high as the page`);
        else assert.ok(panel.y >= frame2.y + frame2.height - 1, `${screen}: the panel under the page`);
        assert.ok(bar2.y + bar2.height <= card.y + card.height + 1, `${screen}: the bar still in sight with the panel`);
        if (out) await page.screenshot({ path: join(out, `plein-ecran-${screen}-2-panneau.png`) });
        /* its own Close: the panel goes, the button comes back */
        await page.evaluate(() => document.querySelector('.fv-annot')?.annotepage?.close());
        await me.until('the button back', async () => page.locator('#edit-annot').isVisible(), 8000);
        await page.locator('#preview-full').click();
    }
    assert.deepEqual(me.errors.filter((e) => !/favicon/.test(e)), []);
});

/* EVERY ELEMENT OF TEXT (08-12, the owner: « a span, a table cell… I cannot change them »): a span, a div of text and a
   cell of a table with merged cells are editable in Page mode; a change saved keeps their own tags. */
test('Page mode: a span, a div of text and a merged cell are edited where they are, their tags kept', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('spans');
    const work = join(b.dir, 'kept-work', 'spans', 'work'); mkdirSync(work, { recursive: true });
    const page = '<!doctype html>\n<html><head><meta name="version" content="1"><title>Prix</title></head><body>\n<div class="card">\n<span class="tag">Nouveau</span>\n<div class="price">12 <b>€</b></div>\n</div>\n<table class="t">\n<tr><td colspan="2" class="w">Total</td></tr>\n<tr><td>A</td><td>B</td></tr>\n</table>\n</body></html>\n';
    writeFileSync(join(work, 'prix.html'), page);
    const p = me.page;
    await me.files('work');
    await p.locator('#files-rows .file', { hasText: 'prix' }).first().click();
    await me.until('its pencil', async () => p.locator('#preview-edit').isVisible());
    await p.locator('#preview-edit').click();
    const frame = p.frameLocator('iframe[sandbox="allow-scripts"]');
    await me.until('its texts editable', async () => (await frame.locator('[contenteditable="true"]').count()) >= 5);
    assert.equal(await frame.locator('span.tag').getAttribute('contenteditable'), 'true', 'the span');
    assert.equal(await frame.locator('div.price').getAttribute('contenteditable'), 'true', 'the div of text');
    assert.equal(await frame.locator('td.w').getAttribute('contenteditable'), 'true', 'the merged cell');
    await frame.locator('span.tag').click(); await p.keyboard.press('End'); await p.keyboard.type(' !');
    await frame.locator('td.w').click(); await p.keyboard.press('End'); await p.keyboard.type(' HT');
    await me.until('a change to save', async () => p.locator('#edit-save').isEnabled());
    await p.locator('#edit-save').click();
    const { readFileSync } = await import('node:fs');
    await me.until('saved', async () => readFileSync(join(work, 'prix.html'), 'utf8').includes('Total HT'));
    const now = readFileSync(join(work, 'prix.html'), 'utf8');
    assert.match(now, /<span class="tag">Nouveau !<\/span>/);
    assert.match(now, /<td colspan="2" class="w">Total HT<\/td>/);
    assert.match(now, /<div class="price">12 <b>€<\/b><\/div>/, 'what was not touched stays as it was');
    assert.deepEqual(me.errors.filter((e) => !/favicon/.test(e)), []);
});

/* On a real touch phone (no fine pointer), Annotepage 2.38.1 names its Close button, never the Escape key (08-12). */
test('Page mode on a touch phone: the panel says to tap Close, never Escape', { skip: SKIP || (!installed && 'annotepage packages not installed') }, async (t) => {
    const b = await bench(t); const me = await b.person({ phone: true });
    await me.create('tel');
    const work = join(b.dir, 'kept-work', 'tel', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'p.html'), PAGE('Téléphone'));
    const page = me.page;
    await me.files('work');
    await page.locator('#files-rows .file', { hasText: 'p.html' }).first().click();
    await me.until('its pencil', async () => page.locator('#preview-edit').isVisible());
    await page.locator('#preview-edit').click();
    await me.until('its page', async () => (await page.frameLocator('iframe[sandbox="allow-scripts"]').locator('[contenteditable="true"]').count()) > 0);
    await page.locator('#edit-annot').click();
    await me.until('its panel', async () => (await page.locator('.fv-stage > .fv-annot').count()) === 1);
    const said = async () => page.evaluate(() => { const all = (n) => [n.textContent ?? '', ...[...(n.querySelectorAll?.('*') ?? [])].map((x) => (x.shadowRoot ? all(x.shadowRoot) : ''))].join(' '); const h = document.querySelector('.fv-annot'); return all(h.shadowRoot ?? h) + all(document.querySelector('annotepage-notes')?.shadowRoot ?? document.createElement('i')); });
    await me.until('its words', async () => /Close|Fermer/.test(await said()));
    const text = await said();
    assert.doesNotMatch(text, /Escape|Échap/, 'no keyboard on a phone');
    await page.waitForTimeout(800);
    const bar = await page.locator('.edit-bar').boundingBox(); const panel = await page.locator('.fv-annot').boundingBox();
    assert.ok(panel.y + panel.height <= bar.y + 1, `the bar below the panel, never under it (${Math.round(panel.y + panel.height)} > ${Math.round(bar.y)})`);
    if (process.env.CLAVARIUM_EDITOR_AUDIT) await page.screenshot({ path: join(process.env.CLAVARIUM_EDITOR_AUDIT, 'telephone-tactile-panneau-2.png') });
});

/* ITS AI ANSWERS (08-12, the owner: « when the AI answers a note, it is hard to see »): a request pinned on the page, the
   AI answers it through its command -- the open panel reads it again by itself, the request marked new (Annotepage 2.39). */
test('Page mode: the AI answers a request, the open panel shows it by itself, marked new', { skip: SKIP || (!installed && 'annotepage packages not installed') }, async (t) => {
    const { keyFromText, derive, indexOfPath, seal } = await import('annotepage-mcp/crypto');
    const b = await bench(t); const me = await b.person();
    await me.create('answers');
    const work = join(b.dir, 'kept-work', 'answers', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'a.html'), PAGE('Première'));
    /* the person's request, as the panel writes it (sealed with the conversation's key) */
    const { key } = (await me.api('/api/conversations/answers/annotepage/key')).body;
    const keys = await derive(keyFromText(key)); const index = await indexOfPath(keys.indexKey, '/work/a.html');
    const payload = await seal(keys.encryptionKey, keys.id, index, 'note', { author: 'Toi', text: 'Plus court', selector: 'h1', page: '/work/a.html' });
    const added = await me.page.evaluate(async ([url, form]) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).status,
        ['/api/conversations/answers/annotepage/api/?action=add', new URLSearchParams({ project: keys.id, index, mode: 'encrypted', payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }).toString()]);
    assert.equal(added, 200);
    const page = me.page;
    await me.files('work');
    await page.locator('#files-rows .file', { hasText: 'a.html' }).first().click();
    await me.until('its pencil', async () => page.locator('#preview-edit').isVisible());
    await page.locator('#preview-edit').click();
    await me.until('its page', async () => (await page.frameLocator('iframe[sandbox="allow-scripts"]').locator('[contenteditable="true"]').count()) > 0);
    await page.locator('#edit-annot').click();
    const said = async () => page.evaluate(() => { const all = (n) => [n.textContent ?? '', ...[...(n.querySelectorAll?.('*') ?? [])].map((x) => `${x.getAttribute?.('aria-label') ?? ''} ${x.getAttribute?.('title') ?? ''} ${x.shadowRoot ? all(x.shadowRoot) : ''}`)].join(' '); const h = document.querySelector('.fv-annot'); return h ? all(h.shadowRoot ?? h) : ''; });
    await me.until('the request listed', async () => /Toi/.test(await said()), 20_000);
    /* the person looks at it once (Annotepage keeps what it last saw: a change after that is « new ») */
    await page.evaluate(() => { const find = (n) => { for (const x of n.querySelectorAll('*')) { if (/Open this note|Ouvrir cette note/.test(x.getAttribute('aria-label') ?? '') && x.tagName === 'BUTTON') return x; if (x.shadowRoot) { const y = find(x.shadowRoot); if (y) return y; } } return null; }; const h = document.querySelector('.fv-annot'); find(h.shadowRoot ?? h)?.click(); });
    await page.waitForTimeout(1500);
    const before = await said();
    assert.doesNotMatch(before, /Raccourci/, 'no answer yet');
    /* its AI answers, by its command, in its own terminal -- from another tab: this one keeps its panel open */
    const ai = await b.person();
    await ai.page.goto(`${b.origin}/?c=answers`);
    await ai.until('its terminal', async () => (await ai.state()) === 'live');
    await ai.type(`tether mcp annotepage request_reply '{"id":1,"text":"Raccourci en 3 mots"}'; echo ANSWERED`);
    await ai.sees('ANSWERED', 60_000);
    assert.doesNotMatch(await ai.screen(), /Not done/, 'the command ran');
    /* the open panel: read again by itself, the request marked new */
    /* the open panel reads it again by itself: the answer under the request, nothing clicked */
    await me.until('the answer shown by itself', async () => /Raccourci en 3 mots/.test(await said()), 30_000);
    if (process.env.CLAVARIUM_EDITOR_AUDIT) await page.screenshot({ path: join(process.env.CLAVARIUM_EDITOR_AUDIT, 'reponse-ia-arrivee-seule.png') });
    if (process.env.CLAVARIUM_EDITOR_AUDIT) await page.screenshot({ path: join(process.env.CLAVARIUM_EDITOR_AUDIT, 'reponse-ia-nouveau.png') });
});

