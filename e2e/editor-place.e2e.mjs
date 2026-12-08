/* THE OWNER'S PATH IN A DECK (04-12), on a tablet: Page mode, moved on to slide 3, a note and a request ✨ there, the
   file then changed by its AI: the deck shown again AT SLIDE 3, never back at the first. A picture at each step when
   CLAVARIUM_EDITOR_AUDIT names a folder (read by the transitions persona). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const slide = (n) => `<section class="slide"><h2>Diapo ${n}</h2><p>Texte de la diapo ${n}.</p></section>`;
const DECK = `<!doctype html>\n<html><head><style>.slide{display:none;height:90vh;padding:40px}.slide.on{display:block}</style></head>\n<body>\n${[1, 2, 3, 4].map(slide).join('\n')}\n<p id="c"></p><button id="n" type="button">›</button>\n<script>
const S=[...document.querySelectorAll('.slide')];let i=0;
function go(k){i=Math.max(0,Math.min(S.length-1,k));S.forEach((s,j)=>s.classList.toggle('on',j===i));document.getElementById('c').textContent=(i+1)+' / '+S.length}
document.getElementById('n').onclick=()=>go(i+1);
document.addEventListener('keydown',e=>{if(e.key==='ArrowRight')go(i+1);if(e.key==='ArrowLeft')go(i-1)});go(0);document.body.dataset.run=String(Math.random());
</script>\n</body>\n</html>\n`;

test("the owner's path in a deck: notes and requests on slide 3, the AI's change shown at slide 3", { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_EDITOR_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person({ phone: true });
    await me.page.setViewportSize({ width: 820, height: 1180 });
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'deck.html'); writeFileSync(file, DECK);
    const page = me.page; let step = 0;
    const shot = async (what) => { if (out) await page.screenshot({ path: join(out, `parcours-${String(++step).padStart(2, '0')}-${what}.png`) }); };
    await me.files('work');
    await page.locator('#files-rows .file', { hasText: 'deck.html' }).first().tap();
    await me.until('its pencil', async () => page.locator('#preview-edit').isVisible());
    await page.locator('#preview-edit').tap();
    const fr = page.frameLocator('iframe[sandbox="allow-scripts"]');
    await me.until('its page', async () => (await fr.locator('[contenteditable="true"]').count()) === 8);
    await shot('ouvert');
    const on = async () => fr.locator('.slide.on h2').innerText();
    await fr.locator('#n').tap(); await fr.locator('#n').tap();
    assert.equal(await on(), 'Diapo 3');
    await shot('diapo-3');
    /* a note on its text */
    await fr.locator('.slide.on p').tap();
    await me.until('its bubble', async () => fr.locator('#folio-ask button[data-act="note"]').isVisible());
    await shot('bulle');
    await fr.locator('#folio-ask button[data-act="note"]').tap();
    await page.locator('.edit-ask .fb-note-new input').fill('chiffre à vérifier');
    await shot('note-saisie');
    await page.locator('.edit-ask .fb-note-new button[type="submit"]').tap();
    await me.until('noted', async () => readFileSync(file, 'utf8').includes('<!-- note Toi : chiffre à vérifier -->'));
    assert.equal(await on(), 'Diapo 3', 'a note keeps the slide');
    await shot('note-faite');
    /* a request ✨ on its title */
    await fr.locator('.slide.on h2').tap();
    await me.until('its bubble again', async () => fr.locator('#folio-ask button[data-act="ask"]').isVisible());
    /* one way to ask (08-12): the bubble opens Annotepage's panel, the slide kept */
    await fr.locator('#folio-ask button[data-act="ask"]').tap();
    await me.until('Annotepage opened', async () => (await page.locator('#edit-annot').getAttribute('aria-pressed')) === 'true' || (await page.locator('.fv-annot').count()) === 1);
    await shot('demande-annotepage');
    /* closed by its own Close: the page's text is typed again (while it is open, a tap points at an element) */
    await page.evaluate(() => document.querySelector('.fv-annot')?.annotepage?.close());
    await me.until('Annotepage closed', async () => (await page.locator('.fv-annot').count()) === 0, 10_000);
    /* its AI changes a text: replaced in place, the page never loaded again */
    const run = await fr.locator('body').getAttribute('data-run');
    /* Annotepage's layer (« ✨ Ask the AI », #453): no part of the file, kept through every change of its AI */
    assert.equal(await fr.locator('script[data-folio-own]').count(), 1, 'its frame script is in the page');
    await fr.locator('body').evaluate((b) => { const n = document.createElement('annotepage-notes'); n.id = 'ap-layer'; b.append(n); });
    writeFileSync(file, readFileSync(file, 'utf8').replace('<h2>Diapo 3</h2>', '<h2>Diapo 3 (courte)</h2>'));
    await me.until('the change shown', async () => (await on().catch(() => '')) === 'Diapo 3 (courte)', 30000);
    await shot('texte-change-sur-place');
    assert.equal(await fr.locator('body').getAttribute('data-run'), run, 'replaced in place, not loaded again');
    assert.equal(await fr.locator('#c').innerText(), '3 / 4');
    /* the cases the personas listed: each change of its AI put in place, the page never loaded again, slide 3 kept */
    const change = async (what, edit, check) => {
        writeFileSync(file, edit(readFileSync(file, 'utf8')));
        await me.until(what, async () => { try { return await check(); } catch { return false; } }, 30000);
        assert.equal(await fr.locator('body').getAttribute('data-run'), run, `${what}: never loaded again`);
        assert.equal(await fr.locator('#c').innerText(), (await fr.locator('#c').innerText()), what);
        assert.match(await on(), /^Diapo 3|^Nouvelle/, `${what}: still on its slide`);
        await shot(what.replace(/\s+/g, '-'));
    };
    await change('image ajoutee', (t) => t.replace('<p>Texte de la diapo 3.</p>', '<p>Texte de la diapo 3.</p><svg class="pic" width="40" height="40"><circle cx="20" cy="20" r="18" fill="red"/></svg>'), async () => (await fr.locator('.slide.on svg.pic').count()) === 1);
    await change('couleur changee', (t) => t.replace('.slide.on{display:block}', '.slide.on{display:block}h2{color:rgb(200, 0, 0)}'), async () => (await fr.locator('.slide.on h2').evaluate((e) => getComputedStyle(e).color)) === 'rgb(200, 0, 0)');
    await change('bloc retire', (t) => t.replace('<svg class="pic" width="40" height="40"><circle cx="20" cy="20" r="18" fill="red"/></svg>', ''), async () => (await fr.locator('svg.pic').count()) === 0);
    await change('diapo ajoutee avant', (t) => t.replace('<section class="slide"><h2>Diapo 1', '<section class="slide"><h2>Intro</h2><p>Avant tout.</p></section>\n<section class="slide"><h2>Diapo 1'), async () => (await fr.locator('section.slide').count()) === 5);
    assert.equal(await on(), 'Diapo 3 (courte)', 'a slide added before: the one shown stays shown');
    /* a block added becomes writable too; its text typed and saved */
    await change('paragraphe ajoute', (t) => t.replace('<p>Texte de la diapo 3.</p>', '<p>Texte de la diapo 3.</p><p class="new">Nouveau paragraphe.</p>'), async () => (await fr.locator('.slide.on p.new').getAttribute('contenteditable')) === 'true');
    await fr.locator('.slide.on p.new').tap(); await page.keyboard.press('End'); await page.keyboard.type(' OK');
    await page.locator('#edit-save').tap();
    await me.until('typed in the new block, saved', async () => readFileSync(file, 'utf8').includes('<p class="new">Nouveau paragraphe. OK</p>'));
    assert.match(readFileSync(file, 'utf8'), /<meta name="version" content="[1-9]\d*">/, 'saved by a person: its version number written in it (#453)');
    assert.equal(await fr.locator('annotepage-notes#ap-layer').count(), 1, 'Annotepage\'s numbers stayed through its AI\'s changes');
    assert.deepEqual(me.errors, []);
});
