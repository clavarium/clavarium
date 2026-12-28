/* WHO CAN REACH IT, AND WHY, folded (19-12, the owner on an asset's panel): information, not a setting -- behind a
   discreet « Why? » that opens it, the levels' line with it; and that line in the page's language, never English on a
   French page. Read from the page's own code, as access-ui-505 does. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
const between = (from, to) => { const i = app.indexOf(from); const j = app.indexOf(to, i + 1); assert.ok(i >= 0 && j > i, `${from} … ${to}`); return app.slice(i, j); };
const block = between('function accessBlock(', 'function reachLine(');

test('the levels\' line is said in the page\'s language: a key, its French, never a bare English sentence', () => {
    assert.doesNotMatch(app, /el\('p', 'hint', 'A level is:/, 'a bare English sentence on a French page');
    const keys = ['set-levels-what', 'set-level-watch-is', 'set-level-propose-is', 'set-level-frame-is', 'set-level-free-is'];
    for (const key of keys) assert.match(app, new RegExp(`uiSaid\\('${key}', '`), key);
    const fr = keys.map((key) => SETTINGS_WORDS_FR[key]);
    assert.ok(fr.every(Boolean), 'each in French');
    assert.doesNotMatch(fr.join(' '), /\b(level is|read only|asks before|kept in the journal)\b/i, 'French, not English');
    assert.match(fr.join(' '), /Surveiller.*Proposer.*Encadrer.*Libre/);
});

test('who can reach it, and why: folded behind a discreet « Why? », kept open across a repaint', () => {
    assert.match(block, /el\('details', 'access-who-why'\)/, 'a fold, closed at first');
    assert.match(block, /el\('summary', 'access-who-why-open', uiSaid\('set-who-why-open', 'Why\?'\)\)/);
    assert.equal(SETTINGS_WORDS_FR['set-who-why-open'], 'Pourquoi ?');
    assert.match(block, /whyOpen/, 'its state kept when the block paints again');
    assert.match(css, /\.access-who-why-open\{[^}]*color:var\(--ink2\)/, 'secondary, greyed');
});

test('the levels\' line goes in the same fold, under who can reach it', () => {
    assert.match(block, /function accessBlock\(type, name, \{ more \} = \{\}\)/);
    assert.match(block, /if \(more\) why\.append\(el\('p', 'hint access-who-levels', more\)\)/);
    assert.match(app, /accessBlock\('box', t\.config\.box, \{ more: levelsWhat \}\)/);
    assert.match(app, /accessBlock\('access', t\.id, \{ more: t\.kind === 'mcp' \|\| t\.kind === 'files' \? '' : levelsWhat \}\)/);
});
