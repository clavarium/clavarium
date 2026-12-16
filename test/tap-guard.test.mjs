/* A TAP THAT MOVED A LITTLE (16-12, the owner: « vérifier tout le côté tactile »): the page is pressed through Parley's
   kit (tapTolerant), installed once by kit.js on the whole document -- its own buttons, Parley's chat, Binder's lists
   -- so a bare 'click' is covered by itself. What could escape it fails here: a page that loads scripts without the
   kit, or something that acts at the press itself (pointerdown, touchstart, touchend) without saying why
   (tap-ok: ...) or being marked off (tap-exempt, data-tap="off"). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../web/', import.meta.url);
const read = (name) => readFileSync(new URL(name, WEB), 'utf8');
function unmarkedPresses(source) {
    const lines = source.split('\n'); const out = [];
    lines.forEach((line, i) => {
        if (!/addEventListener\('(pointerdown|touchstart|touchend)'/.test(line)) return;
        const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
        if (!/tap-ok:|tap-exempt|dataset\.tap = 'off'/.test(near)) out.push(`${i + 1}: ${line.trim().slice(0, 120)}`);
    });
    return out;
}

test('installed once for the whole page, by kit.js; every page with scripts loads the kit first', () => {
    assert.match(read('kit.js'), /globalThis\.parleyKit\?\.tapTolerant\?\.\(document\);/);
    for (const page of readdirSync(WEB).filter((n) => n.endsWith('.html'))) {
        const html = read(page);
        if (!/<script src=/.test(html)) continue;
        const kit = html.indexOf('/vendor/parley-kit.js'); const own = html.indexOf('src="/kit.js"');
        assert.ok(kit > 0 && own > kit, `${page}: Parley's kit, then kit.js`);
    }
    assert.match(read('style.css'), /:where\(button, \[role="button"\], a\[href\], summary, label\) \{ touch-action: manipulation; \}/);
});

test('nothing acts at a press without saying why, in any script of the page; the guard catches a new one', () => {
    for (const name of readdirSync(WEB).filter((n) => n.endsWith('.js'))) assert.deepEqual(unmarkedPresses(read(name)), [], name);
    assert.equal(unmarkedPresses("b.addEventListener('pointerdown', go);").length, 1);
    assert.equal(unmarkedPresses("/* tap-ok: why */\nb.addEventListener('pointerdown', go);").length, 0);
});
