/* PICTURES OF THE BLOCK EDITOR (03-12): the page of the approved mockup, opened in the editor, on a computer, a tablet
   and a phone, light and dark, to set beside the mockup batch after batch. Only when CLAVARIUM_EDITOR_SHOTS names a
   folder; it checks too that the page opens by blocks with no error. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const PAGE = ['## Projet Boussole', '', '<!-- note Toi : source, les statuts 2024 (article 3) -->',
    "Le site d'une association et sa **gestion**, chez l'hébergeur qu'elle a déjà.", '',
    '- Site public : pages, agenda', '- Espace membres : inscriptions', '- Espaces de travail : comités', '',
    '> Un logiciel gratuit, sans technicien.', '', '---', '', '| Version | Date |', '|---|---|', '| 1.0 | mars |', '',
    '```chiffres', '12 | espaces', '340 | membres', '4 | sorties par mois', '```', '',
    '```frise', 'Janv. | Lancement du site', 'Mars | Version 1', '```', '',
    '```cartes', '🧭 | Site public | Pages, agenda | /site', '👥 | Membres | Inscriptions aux sorties', '```', '',
    '![Le graphique](graphique-ventes.png)', '', '$$', '\\frac{340}{12} \\approx 28', '$$', '', '```', 'npm install', '```', ''].join('\n');

test('the block editor, pictured on three screens, light and dark', { skip: SKIP || (!process.env.CLAVARIUM_EDITOR_SHOTS && 'set CLAVARIUM_EDITOR_SHOTS to a folder') }, async (t) => {
    const shots = process.env.CLAVARIUM_EDITOR_SHOTS; mkdirSync(shots, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'projet.md'), PAGE);
    await me.files('work');
    const open = async () => {
        await me.page.locator('#files-rows .file', { hasText: 'projet.md' }).click();
        await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
        await me.page.locator('#preview-edit').click();
        await me.until('its blocks', async () => (await me.page.locator('.fb-doc .fb-blk').count()) > 8);
    };
    for (const scheme of ['light', 'dark']) {
        await me.page.emulateMedia({ colorScheme: scheme });
        /* the page keeps its own choice of theme: set it, and open the files again */
        await me.page.evaluate((x) => localStorage.setItem('clavarium-theme', x), scheme);
        await me.page.reload(); await me.files('work');
        for (const [device, width, height] of [['ordi', 1280, 900], ['tablette', 820, 1180], ['telephone', 390, 844]]) {
            await me.page.setViewportSize({ width, height });
            await open();
            await me.page.locator('.fb-doc .fb-blk').nth(1).click({ position: { x: 40, y: 10 } });
            await me.page.waitForTimeout(400);
            const tag = scheme === 'light' ? 'clair' : 'sombre';
            await me.page.screenshot({ path: join(shots, `editeur-${device}-${tag}.png`) });
            /* batch 5: words chosen, their bubble */
            await me.page.evaluate(() => { const f = document.querySelector('.fb-blk.on .fb-live'); const r = document.createRange(); r.setStart(f.firstChild, 4); r.setEnd(f.firstChild, 20); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
            await me.page.waitForTimeout(500);
            await me.page.screenshot({ path: join(shots, `editeur-${device}-${tag}-bulle.png`) });
            await me.page.locator('.fb-bubble button', { hasText: 'Ask the AI' }).click();
            await me.page.keyboard.type('Dire plutôt « association loi 1901 »');
            await me.page.waitForTimeout(200);
            await me.page.screenshot({ path: join(shots, `editeur-${device}-${tag}-demande.png`) });
            await me.page.keyboard.press('Escape');
            /* batch 3: the « ＋ » under the block opened; the table written in its cells */
            await me.page.locator('.fb-plus .fb-plus-btn').click();
            await me.page.waitForTimeout(200);
            await me.page.screenshot({ path: join(shots, `editeur-${device}-${tag}-plus.png`) });
            await me.page.locator('.fb-doc .fb-blk', { has: me.page.locator('table') }).first().click();
            await me.page.locator('.fb-blk.on .fb-grid').scrollIntoViewIfNeeded();
            await me.page.waitForTimeout(300);
            await me.page.screenshot({ path: join(shots, `editeur-${device}-${tag}-tableau.png`) });
            await me.page.locator('#edit-cancel').click();
            await me.page.locator('.edit-ask button', { hasText: /Discard|Drop|Leave/ }).click().catch(() => {});
            await me.page.locator('#preview-close').click().catch(() => {});
        }
    }
    assert.deepEqual(me.errors, []);
});
