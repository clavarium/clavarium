/* TETHER'S PAGE MODULES ARE ALL SERVED (24-12): the AI's reading of a box's journal (device-log) failed on the
   owner's phone with « Failed to fetch dynamically imported module .../vendor/tether/device-log.js »: the server
   lists the files it serves by name, and the two new modules of Tether 0.1.10 were not in the list. Every module
   Tether ships for the page (ui/*.js) has its route; so has each of its own imports. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ui = fileURLToPath(new URL('../node_modules/clavarium-tether/ui', import.meta.url));
const main = readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8');

test('every module of Tether\'s ui/ has its /vendor/tether route, and nothing it imports is missing', () => {
    const modules = readdirSync(ui).filter((f) => f.endsWith('.js') && f !== 'ui.js');
    assert.ok(modules.includes('device-log.js') && modules.includes('device-talk.js'), `the modules: ${modules.join(', ')}`);
    for (const f of modules) {
        assert.match(main, new RegExp(`'/vendor/tether/${f.replace('.', '\\.')}': \\[packageFile\\('clavarium-tether', 'ui/${f.replace('.', '\\.')}'\\)`), `${f} is served`);
        for (const m of readFileSync(join(ui, f), 'utf8').matchAll(/(?:from|import\()\s*'\.\/([\w.-]+\.js)'/g)) assert.ok(modules.includes(m[1]) || m[1] === 'ui.js', `${f} imports ${m[1]}`);
    }
});
