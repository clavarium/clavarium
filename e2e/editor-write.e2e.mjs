/* WRITING IN THE BLOCK (03-12, batch 2 of the approved mockups): a paragraph is written where it reads, bold seen as
   bold; Ctrl+B marks; Enter cuts it in two; Backspace at its start joins it back; a paste keeps only bold, italic and
   safe links; a star written stays a star. What is saved is the file's own Markdown. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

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
