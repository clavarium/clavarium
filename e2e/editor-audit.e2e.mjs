/* AUDIT OF THE EDITOR (04-12): every feature tried on every format and mode, on a tablet (touch), a picture at each
   step; a table of what works and what is missing. Only when CLAVARIUM_EDITOR_AUDIT names a folder. */
import { test } from 'node:test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const MD = '## Titre\n\n<!-- note Toi : vérifier la date -->\nUn paragraphe à relire.\n\n- un\n- deux\n\n| A | B |\n|---|---|\n| 1 | 2 |\n';
const TEX = '\\documentclass{article}\n\\begin{document}\n% note Toi : vérifier la date\n\\section{Titre}\n\nUn paragraphe à relire.\n\n\\begin{itemize}\n\\item un\n\\item deux\n\\end{itemize}\n\n\\begin{tabular}{ll}\nA & B \\\\\n1 & 2 \\\\\n\\end{tabular}\n\n\\end{document}\n';
const PAGE_NOTES = JSON.stringify({ a1: [{ author: 'Toi', text: 'vérifier la date' }] });
const JSON_PAGE = JSON.stringify({ time: 1, version: '2.28.0', blocks: [
    { id: 'a1', type: 'header', data: { text: 'Titre', level: 2 } },
    { id: 'a2', type: 'paragraph', data: { text: 'Un paragraphe à relire.' } },
    { id: 'a3', type: 'list', data: { style: 'unordered', items: ['un', 'deux'] } },
    { id: 'a4', type: 'table', data: { withHeadings: true, content: [['A', 'B'], ['1', '2']] } }] }, null, 2);
const HTML = '<!doctype html>\n<html><head><style>.cards{display:flex;gap:8px}.card{border:1px solid #ccc;padding:8px}</style></head>\n<body>\n<!-- note Toi : vérifier la date -->\n<h2>Titre</h2>\n<p>Un paragraphe à relire.</p>\n<ul><li>un</li><li>deux</li></ul>\n<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>\n<div class="cards">\n  <div class="card"><h3>Un</h3><p>premier</p></div>\n  <div class="card"><h3>Deux</h3><p>second</p></div>\n</div>\n</body>\n</html>\n';
const FILES = [['note.md', MD, ['Blocks']], ['doc.tex', TEX, ['Blocks']], ['page.json', JSON_PAGE, ['Blocks']], ['page.html', HTML, ['Page', 'Blocks']]];

test('audit: every feature, every format, every mode, on a tablet', { skip: SKIP || (!process.env.CLAVARIUM_EDITOR_AUDIT && 'set CLAVARIUM_EDITOR_AUDIT') }, async (t) => {
    const out = process.env.CLAVARIUM_EDITOR_AUDIT; mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person({ phone: true });
    await me.page.setViewportSize({ width: 820, height: 1180 });
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    for (const [n, text] of FILES) writeFileSync(join(work, n), text);
    writeFileSync(join(work, '.page.json.notes.json'), PAGE_NOTES);
    const page = me.page; const rows = [];
    const shot = async (n) => page.screenshot({ path: join(out, `${n}.png`) });
    const ok = async (f) => { try { return Boolean(await f()); } catch { return false; } };
    await me.files('work');
    for (const [name, , modes] of FILES) {
        for (const mode of modes) {
            const tag = `${name.replace('.', '-')}-${mode.toLowerCase()}`; const r = { file: name, mode };
            await page.locator('#files-rows .file', { hasText: name }).first().tap();
            await me.until('pencil', async () => page.locator('#preview-edit').isVisible());
            await page.locator('#preview-edit').tap();
            await page.waitForTimeout(1500);
            if (mode === 'Blocks' && name.endsWith('.html')) { await page.locator('.mode-switch button, [data-mode]', { hasText: /Blocks|Blocs/ }).first().tap(); await page.waitForTimeout(1500); }
            await shot(`${tag}-1-ouvert`);
            if (mode === 'Blocks') {
                const blk = page.locator('.fb-doc .fb-blk');
                r.blocks = await blk.count();
                const para = blk.filter({ hasText: 'paragraphe' }).first();
                await para.tap({ position: { x: 30, y: 8 } }); await page.waitForTimeout(300);
                r.write = await ok(async () => { await page.keyboard.press('End'); await page.keyboard.type(' X'); return /X/.test(await para.innerText()); });
                r.plus = await ok(() => page.locator('.fb-plus .fb-plus-btn').isVisible());
                r.type = await ok(() => page.locator('.fb-blk.on .fb-type').isVisible());
                r.grip = await ok(() => page.locator('.fb-blk.on .fb-grip').isVisible());
                r.noteTool = await ok(() => page.locator('.fb-blk.on .fb-tool', { hasText: '📌' }).isVisible());
                r.notesShown = await page.locator('.fb-note').count();
                await page.evaluate(() => { const f = document.querySelector('.fb-blk.on .fb-live'); const n = f?.firstChild; if (!n) return; const g = document.createRange(); g.setStart(n, 3); g.setEnd(n, 12); const s = getSelection(); s.removeAllRanges(); s.addRange(g); });
                await page.waitForTimeout(600);
                r.bubble = await ok(() => page.locator('.fb-bubble').isVisible());
                r.bubbleNote = await page.locator('.fb-bubble button', { hasText: '📌' }).count() > 0;
                await shot(`${tag}-2-bloc-choisi`);
                const table = blk.filter({ has: page.locator('table') }).first();
                if (await table.count()) { await table.tap({ position: { x: 20, y: 10 } }); await page.waitForTimeout(300); r.tableGrid = await ok(() => page.locator('.fb-blk.on .fb-grid').isVisible()); await shot(`${tag}-3-tableau`); }
                else r.tableGrid = 'no table read';
            } else {
                const fr = page.frameLocator('iframe[sandbox="allow-scripts"]');
                await me.until('page', async () => (await fr.locator('[contenteditable="true"]').count()) > 0);
                r.blocks = await fr.locator('[contenteditable="true"]').count();
                const p = fr.locator('p', { hasText: 'paragraphe' }).first();
                await p.tap(); await page.waitForTimeout(200);
                r.write = await ok(async () => { await page.keyboard.press('End'); await page.keyboard.type(' X'); return /X/.test(await p.innerText()); });
                r.tableEditable = await ok(async () => (await fr.locator('td[contenteditable="true"], th[contenteditable="true"]').count()) > 0);
                await p.evaluate((e) => { const n = e.firstChild; const g = document.createRange(); g.setStart(n, 3); g.setEnd(n, 12); const s = getSelection(); s.removeAllRanges(); s.addRange(g); });
                await page.waitForTimeout(700);
                r.bubble = await ok(() => fr.locator('#folio-ask button[data-act="ask"]').isVisible());
                r.bubbleNote = await ok(() => fr.locator('#folio-ask button[data-act="note"]').isVisible());
                await shot(`${tag}-2-mots-choisis`);
                await fr.locator('.card p', { hasText: 'premier' }).tap(); await page.waitForTimeout(400);
                r.boxBar = await ok(() => fr.locator('#folio-bar').isVisible());
                r.notesShown = await page.locator('.fv-notes').isVisible() ? await page.locator('.fv-notes').innerText() : 0;
                r.notedMark = await fr.locator('.folio-noted').count();
                await shot(`${tag}-3-carte`);
            }
            rows.push(r);
            await page.locator('#edit-cancel').tap();
            await page.locator('.edit-ask button', { hasText: /Discard|Drop|Leave|Abandon/ }).first().tap({ timeout: 3000 }).catch(() => {});
            await page.locator('#preview-close').tap({ timeout: 3000 }).catch(() => {});
            await page.waitForTimeout(800);
        }
    }
    writeFileSync(join(out, 'matrice.json'), JSON.stringify(rows, null, 1));
    console.log(JSON.stringify(rows));
});
