/* REQUESTS TO THE AI (04-12, batch 5 of the approved mockups): words chosen in a block show a bubble; « ✨ » sends what
   the AI should do there: kept beside the file (never in it), written in the conversation's chat, shown under the
   block, marked done then opened again. « 📌 » on words: a note quoting them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

test('requests: words chosen, sent to the AI, kept beside the file, marked done', { skip: SKIP }, async (t) => {
    const b = await bench(t); const me = await b.person();
    await me.create('pages');
    const work = join(b.dir, 'kept-work', 'pages', 'work'); mkdirSync(work, { recursive: true });
    const file = join(work, 'note.md'); const md = '## Titre\n\nUn paragraphe assez long.\n';
    writeFileSync(file, md);
    await me.files('work');
    await me.page.locator('#files-rows .file', { hasText: 'note.md' }).click();
    await me.until('its pencil', async () => me.page.locator('#preview-edit').isVisible());
    await me.page.locator('#preview-edit').click();
    const page = me.page; const blk = page.locator('.fb-doc .fb-blk');
    await me.until('its blocks', async () => (await blk.count()) === 2);
    await blk.nth(1).click();
    const choose = () => page.evaluate(() => {
        const f = document.querySelector('.fb-blk.on .fb-live'); const n = f.firstChild; const r = document.createRange();
        r.setStart(n, 3); r.setEnd(n, 13); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await choose();
    await me.until('its bubble', async () => page.locator('.fb-bubble').isVisible());
    await page.locator('.fb-bubble button', { hasText: 'Ask the AI' }).click();
    assert.match(await page.locator('.fb-ask-new').innerText(), /« paragraphe »/);
    await page.keyboard.type('plus court'); await page.keyboard.press('Enter');
    await me.until('shown under it', async () => (await page.locator('.fb-ask').count()) === 1);
    assert.match(await page.locator('.fb-ask').innerText(), /plus court[\s\S]*« paragraphe »[\s\S]*Sent to the AI/);
    const journal = JSON.parse(readFileSync(join(work, '.note.md.asks.json'), 'utf8'));
    assert.equal(journal.length, 1); assert.equal(journal[0].block, 1); assert.equal(journal[0].quote, 'paragraphe'); assert.equal(journal[0].done, false);
    assert.equal(readFileSync(file, 'utf8'), md, 'never in the file');
    /* written in the chat */
    const said = await page.evaluate(async () => (await (await fetch('/api/conversations/pages/talk?last=5')).json()));
    assert.match(JSON.stringify(said), /Request on work\/note.md, block 2 « paragraphe »: plus court/);
    /* marked done, kept so when opened again */
    await page.locator('.fb-ask button', { hasText: 'Mark done' }).click();
    await me.until('done', async () => /Done/.test(await page.locator('.fb-ask').innerText()));
    assert.equal(JSON.parse(readFileSync(join(work, '.note.md.asks.json'), 'utf8'))[0].done, true);
    /* 📌 on words: a note quoting them */
    await blk.nth(1).click({ position: { x: 20, y: 8 } });
    await choose();
    await me.until('its bubble again', async () => page.locator('.fb-bubble').isVisible());
    await page.locator('.fb-bubble button', { hasText: 'Note' }).click();
    await page.keyboard.type('à sourcer'); await page.keyboard.press('Enter');
    await page.locator('#edit-save').click();
    await me.until('saved', async () => /Saved/.test(await page.locator('#edit-info').innerText()));
    assert.equal(readFileSync(file, 'utf8'), '## Titre\n\n<!-- note Toi : « paragraphe » à sourcer -->\nUn paragraphe assez long.\n');
    assert.equal(await page.locator('.fb-ask.done').count(), 1, 'the request still shown, done');
    assert.deepEqual(me.errors, []);
});
