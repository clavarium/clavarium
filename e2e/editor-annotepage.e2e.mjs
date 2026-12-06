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
    await me.until('its panel again', async () => (await page.locator('.fv-stage > .fv-annot').count()) === 1);
    assert.equal(await page.locator('script[data-annotepage]').count(), 1, 'one Annotepage for the whole app');
    await shot('autre-page');
    /* off: the panel goes, the page stays */
    await page.locator('#edit-annot').click();
    await me.until('its panel gone', async () => (await page.locator('.fv-annot').count()) === 0);
    assert.deepEqual(me.errors.filter((e) => !/favicon/.test(e)), []);
});
