/* A FILE SHOWN AS TEXT, COLOURED BY ITS LANGUAGE (18-12): a script, a JSON, a script with no extension (by its #! line) and
   a Markdown file in « Text » are coloured as the chat's code is -- its words still its text, nothing else; a file too
   long stays plain and says so; the editor (the pencil) is the plain text as before.
   A picture of each, on a computer, a tablet and a phone, light and dark, when CLAVARIUM_COLOUR_AUDIT names a folder. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench, SKIP } from './bench.mjs';

const FILES = {
    'report.py': '#!/usr/bin/env python3\n"""Sum the sizes of a folder."""\nimport os\n\n\ndef total(folder: str) -> int:\n    # every file, once\n    return sum(os.path.getsize(os.path.join(folder, n)) for n in os.listdir(folder))\n\n\nif __name__ == "__main__":\n    print(f"{total(\'.\')} bytes", 42, True)\n',
    'settings.json': '{\n  "name": "clavarium",\n  "port": 8443,\n  "debug": false,\n  "folders": ["work", "photos"],\n  "owner": null\n}\n',
    'deploy': '#!/bin/bash\n# copy the site, then reload\nset -euo pipefail\nTARGET="${1:-/srv/site}"\nfor f in *.html; do\n  cp "$f" "$TARGET/"\ndone\nif [ -d "$TARGET" ]; then echo "done: $TARGET"; fi\n',
    'notes.md': '# Release notes\n\n**Bold** words, *italic* ones and `code`.\n\n- a list\n- of [links](https://example.org)\n\n```js\nconst x = 1;\n```\n',
};
const SCREENS = [['desk', 1280, 800], ['tablet', 820, 1180], ['phone', 390, 844]];

test('A file shown as text: coloured by its language, plain when too long, the editor untouched', { skip: SKIP }, async (t) => {
    const out = process.env.CLAVARIUM_COLOUR_AUDIT; if (out) mkdirSync(out, { recursive: true });
    const b = await bench(t); const me = await b.person();
    await me.create('notes');
    const work = join(b.dir, 'kept-work', 'notes', 'work'); mkdirSync(work, { recursive: true });
    for (const [name, text] of Object.entries(FILES)) writeFileSync(join(work, name), text);
    writeFileSync(join(work, 'long.py'), 'x = 1  # a line\n'.repeat(6000));
    const page = me.page;
    const shown = page.locator('#preview-body pre.source');
    const open = async (name) => {
        await page.locator('#files-rows .file', { hasText: name }).first().click();
        await me.until(`${name} shown`, async () => (await shown.count()) === 1 || (await page.locator('#preview-body .md-mode').count()) === 1);
    };
    const close = async () => { await page.locator('#preview-close').click(); await me.until('closed', async () => !(await page.locator('#viewer').isVisible())); };
    const screens = out ? SCREENS : [SCREENS[0]];
    for (const scheme of out ? ['light', 'dark'] : ['light']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.evaluate((x) => { localStorage.setItem('clavarium-theme', x); localStorage.setItem('clavarium-md-show', 'formatted'); }, scheme);
        await page.setViewportSize({ width: SCREENS[0][1], height: SCREENS[0][2] });
        await page.reload(); await me.files('work');
        for (const [screen, width, height] of screens) {
            await page.setViewportSize({ width, height });
            for (const [name, lang, kinds] of [['report.py', 'python', ['keyword', 'string', 'comment', 'function', 'number']], ['settings.json', 'json', ['property', 'string', 'number', 'boolean']],
                ['deploy', 'bash', ['shebang', 'comment', 'string', 'variable', 'keyword']], ['notes.md', 'markdown', ['title', 'bold', 'code']]]) {
                if (name === 'notes.md') await page.evaluate(() => localStorage.setItem('clavarium-md-show', 'formatted'));
                await open(name);
                if (name === 'notes.md') {
                    /* Formatted: as before, not this; « Text »: its source, coloured */
                    assert.equal(await shown.count(), 0, 'formatted at first');
                    await page.locator('#preview-body .md-mode button', { hasText: 'Text' }).click();
                }
                await me.until(`${name} coloured`, async () => (await page.locator('#preview-body pre.source.coloured').count()) === 1);
                assert.equal(await shown.getAttribute('data-lang'), lang);
                assert.equal(await shown.getAttribute('tabindex'), '0', 'its sideways scroll in reach of the keyboard');
                assert.equal(await shown.getAttribute('aria-label'), `Text of ${name}`);
                assert.equal(await shown.innerText(), FILES[name], `${name}: its text, whole and unchanged`);
                for (const k of kinds) assert.ok(await shown.locator(`.parley-tok-${k}`).count() > 0, `${name}: a ${k} token`);
                /* a colour of its own, not the text's */
                const [ink, tok] = await shown.evaluate((pre) => [getComputedStyle(pre).color, getComputedStyle(pre.querySelector('.parley-tok-keyword, .parley-tok-property, .parley-tok-title')).color]);
                assert.notEqual(tok, ink, `${name}: coloured`);
                const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
                assert.equal(wide, false, `${screen} ${name}: nothing wider than the screen`);
                /* its lines kept whole: a long one scrolls sideways in its box, never wrapped back to the margin */
                if (screen === 'phone' && name === 'report.py') assert.ok(await shown.evaluate((pre) => getComputedStyle(pre).whiteSpace === 'pre' && pre.scrollWidth > pre.clientWidth), 'a long line scrolls');
                if (out) await page.screenshot({ path: join(out, `${screen}-${scheme}-${name.replace(/\./g, '_')}.png`) });
                await close();
            }
            /* too long: plain, said so, no wait */
            const started = Date.now();
            await open('long.py');
            await me.until('its note', async () => /Too long to colour/.test(await page.locator('#preview-note').innerText()));
            assert.equal(await page.locator('#preview-body pre.source .parley-tok').count(), 0, 'not coloured');
            assert.ok(Date.now() - started < 5000, 'shown at once');
            if (out) await page.screenshot({ path: join(out, `${screen}-${scheme}-long_py.png`) });
            await close();
            /* the pencil: the plain editor, its text as it is */
            await open('report.py');
            await me.until('coloured', async () => (await page.locator('#preview-body pre.source.coloured').count()) === 1);
            await page.locator('#preview-edit').click();
            await me.until('the editor', async () => (await page.locator('#preview-body textarea.editor').count()) === 1);
            assert.equal(await page.locator('#preview-body textarea.editor').inputValue(), FILES['report.py']);
            if (out) await page.screenshot({ path: join(out, `${screen}-${scheme}-editor.png`) });
            await page.locator('#edit-cancel').click();
            await me.until('back to the view', async () => (await page.locator('#preview-body pre.source.coloured').count()) === 1);
            await close();
        }
    }
});
