/* WRITING IN THE BLOCK (03-12, batch 2 of the approved mockups): a paragraph is written where it reads, bold seen as
   bold; Ctrl+B marks; Enter cuts it in two; Backspace at its start joins it back; a paste keeps only bold, italic and
   safe links; a star written stays a star. What is saved is the file's own Markdown. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

/* a page saved by a person carries its version number (#453): compared without it */
const plain = (t) => t.replace(/<meta name="version" content="\d+">/, '');

test('a paragraph written in place: bold, Enter, Backspace, a clean paste, saved as Markdown', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'note.md');
    writeFileSync(file, "## Titre\n\nLe site et sa **gestion**, chez l'hébergeur.\n\nFin.\n");
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'note.md' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    await me.until('its blocks', async () => (await me.page.locator('.fb-doc .fb-blk').count()) === 3);
    const page = me.page;
    /* tapped: written in place, the bold seen as bold, the caret in it */
    await page.locator('.fb-doc .fb-blk').nth(1).click();
    const live = page.locator('.fb-blk.on .fb-live');
    await me.until('written in place', async () => (await live.count()) === 1);
    assert.equal(await live.locator('strong').innerText(), 'gestion');
    assert.equal(await page.locator('.fb-blk.on textarea').count(), 0, 'no box to write in');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('fb-live')), true, 'the caret is in it');
    /* typed at its end, a word made bold with Ctrl+B, a star written as itself */
    await page.keyboard.press('End');
    await page.keyboard.type(' Vite ');
    await page.keyboard.press('Control+b'); await page.keyboard.type('fort'); await page.keyboard.press('Control+b');
    await page.keyboard.type(' a*b');
    /* Enter: what follows goes to a new paragraph */
    for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await me.until('cut in two', async () => (await page.locator('.fb-doc .fb-blk').count()) === 4);
    assert.equal(await page.locator('.fb-blk.on .fb-live').innerText(), 'a*b');
    /* Backspace at its start: joined back */
    await page.keyboard.press('Home'); await page.keyboard.press('Backspace');
    await me.until('joined back', async () => (await page.locator('.fb-doc .fb-blk').count()) === 3);
    /* a paste from a web page: only bold, italic and safe links; nothing of it runs */
    await page.keyboard.press('End');
    await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text/html', '<p>Collé <b>gras</b> <a href="javascript:alert(1)">piège</a> <a href="https://exemple.org/x">lien</a><img src=x onerror="window.ran=1"><script>window.ran=2</script></p>');
        data.setData('text/plain', 'Collé gras piège lien');
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.ran), undefined, 'nothing pasted ran');
    await page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved|Enregistré/.test(await page.locator('#edit-info').innerText()));
    const text = readFileSync(file, 'utf8');
    assert.match(text, /^## Titre\n\nLe site et sa \*\*gestion\*\*, chez l'hébergeur\. Vite \*\*fort\*\* a\\\*b ?Collé \*\*gras\*\* piège \[lien\]\(https:\/\/exemple\.org\/x\)\n\nFin\.\n$/, text);
    assert.doesNotMatch(text, /javascript|onerror|script/);
    assert.deepEqual(me.errors, []);
});

test('a file sent in the chat, edited: a copy at the top of the folder, the one sent left as it was', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work');
    const id = '7f959a21-4899-43ab-b49e-f71a96c67ecb';
    mkdirSync(join(work, '.parley', 'files', id), { recursive: true });
    writeFileSync(join(work, '.parley', 'files', id, 'vision.md'), '## Vision\n\nVoir tôt.\n');
    await me.files('work');
    const got = await me.page.evaluate(async (p) => { const r = await fetch(`/api/files/keep?${new URLSearchParams({ c: 'pages', r: 'work', p })}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return [r.status, await r.json()]; }, `.parley/files/${id}/vision.md`);
    assert.deepEqual(got, [201, { name: 'vision.md' }]);
    const hidden = await me.page.evaluate(async () => (await fetch(`/api/files/keep?${new URLSearchParams({ c: 'pages', r: 'work', p: '.parley/to-agent.jsonl' })}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
    assert.equal(hidden, 400);
    assert.equal(readFileSync(join(work, 'vision.md'), 'utf8'), '## Vision\n\nVoir tôt.\n');
    assert.equal(readFileSync(join(work, '.parley', 'files', id, 'vision.md'), 'utf8'), '## Vision\n\nVoir tôt.\n');
    assert.deepEqual(me.errors, []);
});

test('an HTML page edited where it is seen: it runs as it is (its button, its keys), its scripts are nobody, a paragraph and a list written in it, saved by its blocks', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'deck.html');
    const deck = '<!doctype html>\n<html><head><style>.slide{display:none}.slide.on{display:flex}</style></head>\n<body>\n<section class="slide on">\n<h1>Vision <span class="k">produit</span></h1>\n<p class="sub">Où on va</p>\n</section>\n<section class="slide">\n<h2>Le problème</h2>\n<ul class="big">\n<li><b>Hybride</b> : intrusion</li>\n<li>Droits</li>\n</ul>\n</section>\n<button id="next">Suivant</button>\n<script>\nvar n=0,s=document.querySelectorAll(".slide");function go(d){s[n].classList.remove("on");n=(n+d+s.length)%s.length;s[n].classList.add("on");}\ndocument.getElementById("next").onclick=function(){go(1)};\ndocument.addEventListener("keydown",function(e){if(e.key==="ArrowRight"||e.key===" ")go(1)});\ntry{parent.document.title;document.body.dataset.reach="yes"}catch(e){document.body.dataset.reach="no"}\ndocument.body.dataset.ran=1;\n</script>\n</body>\n</html>\n';
    writeFileSync(file, deck);
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'deck.html' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const view = me.page.frameLocator('.fv-frame');
    await me.until('the page, its blocks writable', async () => (await view.locator('[contenteditable=true]').count().catch(() => 0)) === 4);
    assert.equal(await me.page.locator('.edit-mode button[data-mode=view]').getAttribute('aria-pressed'), 'true');
    /* the page ran, as it is; its scripts could not reach this site's page */
    assert.equal(await view.locator('body').getAttribute('data-ran'), '1');
    assert.equal(await view.locator('body').getAttribute('data-reach'), 'no');
    /* the title holds a coloured word: written, the word keeping its look */
    await view.locator('h1 .k').click();
    await view.locator('h1 .k').evaluate((e) => { const d = e.ownerDocument; const r = d.createRange(); r.selectNodeContents(e.firstChild); r.collapse(false); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); });
    await me.page.keyboard.type(' neuf');
    /* typed in: a space or an arrow stays in the text, the page's own keys do not turn the slide */
    await view.locator('p.sub').click(); await me.page.keyboard.press('End'); await me.page.keyboard.type(' demain'); await me.page.keyboard.press('ArrowRight');
    assert.equal(await view.locator('p.sub').isVisible(), true);
    /* its own button turns it */
    await view.locator('#next').click();
    await me.until('its second slide', async () => view.locator('h2').isVisible());
    await view.locator('ul.big li').nth(1).click(); await me.page.keyboard.press('End'); await me.page.keyboard.type(' valides');
    await me.until('three blocks changed', async () => /3 blocks changed/.test(await me.page.locator('#edit-info').innerText()));
    await me.page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved/.test(await me.page.locator('#edit-info').innerText()));
    const text = plain(readFileSync(file, 'utf8'));
    assert.equal(text, deck.replace('<h1>Vision <span class="k">produit</span></h1>', '<h1>Vision <span class="k">produit neuf</span></h1>').replace('<p class="sub">Où on va</p>', '<p class="sub">Où on va demain</p>').replace('<ul class="big">\n<li><b>Hybride</b> : intrusion</li>\n<li>Droits</li>\n</ul>', '<ul class="big">\n  <li><strong>Hybride</strong> : intrusion</li>\n  <li>Droits valides</li>\n</ul>'));
    /* saved, the page stays where it was: its second slide */
    assert.equal(await view.locator('h2').isVisible(), true);
    /* Ctrl+S from inside the page saves too */
    await view.locator('ul.big li').nth(1).click(); await me.page.keyboard.press('End'); await me.page.keyboard.type('!');
    await me.until('one block changed', async () => /1 block changed/.test(await me.page.locator('#edit-info').innerText()));
    await me.page.keyboard.press('Control+s');
    await me.until('saved again', async () => readFileSync(file, 'utf8').includes('Droits valides!'));
    /* the Blocks view keeps the coloured word too: shown as its text, written back as it was */
    await me.page.locator('.edit-mode button[data-mode=blocks]').click();
    await me.until('its blocks', async () => (await me.page.locator('.fb-doc .fb-blk').count()) > 3);
    await me.page.locator('.fb-doc .fb-blk').first().click();
    const title = me.page.locator('.fb-blk.on .fb-live');
    assert.equal(await title.innerText(), 'Vision produit neuf');
    await title.press('End'); await me.page.keyboard.type(' 2027');
    await me.page.locator('#edit-save').click();
    await me.until('the title saved, its word kept', async () => /<h1>Vision <span class="k">produit neuf(<\/span> 2027| 2027<\/span>)<\/h1>/.test(readFileSync(file, 'utf8')));
    assert.deepEqual(me.errors, []);
});
