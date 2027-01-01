/* The contract of the interactive display is in English (CONVENTIONS 1): the statuses an AI reads, the theme variables a frame
   uses, the keys of the contract, in the code, the style sheets and the templates alike. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Pages, PAGE_NAME } from '../server/pages.mjs';
import * as templates from '../server/pagetemplates.mjs';
import * as core from '../web/page/page-core.js';

const FRENCH_VARS = ['fond', 'texte', 'police', 'calme', 'alerte', 'bord', 'taille'];
const FRENCH_STATUS = ['affiche', 'masque', 'limite', 'refuse'];
const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the theme variables, the contract and the styles use English names only', () => {
    assert.deepEqual(core.THEME_VARS, ['bg', 'text', 'accent', 'font', 'calm', 'important', 'alert', 'border', 'radius', 'segments', 'button', 'button-text', 'button-radius', 'button-clip', 'button-border']);
    const d = templates.describeTemplate('full', PAGE_NAME);
    const asked = JSON.stringify(d);
    for (const w of FRENCH_VARS) assert.ok(!new RegExp(`--${w}\\b`).test(asked), `the contract names --${w}`);
    assert.ok(d.html.variables.includes('--bg') && d.html.variables.includes('--size'));
    const files = ['web/page/page.css', 'web/page/page-core.js', 'web/page/page.js', 'server/pagetemplates.mjs', ...readdirSync(new URL('web/page/styles/', root)).map((f) => `web/page/styles/${f}`)];
    for (const f of files) for (const w of FRENCH_VARS) assert.ok(!new RegExp(`--${w}\\b`).test(read(f)), `${f} still has --${w}`);
    assert.equal(core.normalizeLevel('alerte'), null, 'a French alias is not kept: nothing stored has it');
});

test('the statuses an AI and a screen read are English: shown, hidden, limited, refused', () => {
    const clock = { t: 1_800_000_000_000 };
    const pages = new Pages({ now: () => clock.t, authOf: () => 'me' });
    const { page } = pages.create({ template: 'tabs', access: 'account' });
    pages.attach(page.id, 'one');
    pages.attach(page.id, 'two');
    assert.equal(pages.send('one', { name: 'A', html: '<p>a</p>' }).status, 'shown');
    assert.equal(pages.send('one', { name: 'A', html: '<p>a</p>' }).status, 'limited');
    clock.t += 3000;
    assert.equal(pages.send('two', { name: 'B', html: '<p>b</p>' }).status, 'hidden');
    assert.equal(pages.send('nobody', { html: '<p>x</p>' }).status, 'refused');
    assert.equal(pages.events('nobody', page.id, 0).status, 'refused');
    const text = ['server/pages.mjs', 'server/pagetools.mjs', 'web/page/page.js'].map(read).join('\n');
    for (const w of FRENCH_STATUS) assert.ok(!new RegExp(`['"\`]${w}['"\`]|${w}\\|`).test(text), `a status '${w}' is left`);
});
