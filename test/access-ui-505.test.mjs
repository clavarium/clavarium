/* #505: the access block's words and layout, owner-approved (wording and layout only, no rights change). Read from
   the page's own code, as the other page tests here do: the ONE shared block (accessBlock, kit AccessList), the
   Accounts page (paintOperators, paintGroups), and their French. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const kit = readFileSync(new URL('../web/kit.js', import.meta.url), 'utf8');
const between = (from, to) => { const i = app.indexOf(from); const j = app.indexOf(to, i + 1); assert.ok(i >= 0 && j > i, `${from} … ${to}`); return app.slice(i, j); };
const block = between('function accessBlock(', 'function reachLine(');
const operators = between('async function paintOperators(', '/* WHO HAS ACCESS (#431)');
const groups = between('async function paintGroups(', '/* API KEYS');

test('#505 1: « Used by (conversations) » and « People with access », in English and French, never the old two', () => {
    assert.match(kit, /say\('set-acc-title', 'Used by \(conversations\)'\)/);
    assert.match(block, /uiSaid\('set-who', 'People with access'\)/);
    assert.doesNotMatch(`${app}\n${kit}`, /(uiSaid|say)\('[a-z-]+', 'Who has (it|access)'\)/);
    assert.equal(SETTINGS_WORDS_FR['set-acc-title'], 'Utilisé par (conversations)');
    assert.equal(SETTINGS_WORDS_FR['set-who'], 'Personnes ayant accès');
});

test('#505 2: « Other people » with a real Add button beside the picker; Enter still picks', () => {
    assert.match(block, /uiSaid\('set-who-besides', 'Other people'\)/);
    assert.match(block, /uiSaid\('set-who-add-go', 'Add'\)/);
    assert.match(block, /pickIt\.pickNow\(\)/);
    assert.match(app, /wrap\.pickNow = \(\) =>/);
    assert.match(app, /event\.key === 'Enter'\) \{ event\.preventDefault\(\); if \(!list\.hidden && shown\[at\]\) pick\(shown\[at\]\)/);
    assert.equal(SETTINGS_WORDS_FR['set-who-besides'], 'Autres personnes');
    assert.equal(SETTINGS_WORDS_FR['set-who-add-go'], 'Ajouter');
});

test('#505 3: who can reach it, one row each with its reason, the last « Everyone else — no access »; no grey summary lines', () => {
    for (const gone of ["'set-who-others'", "'set-who-through'", "'set-who-all'", 'access-who-said', 'access-who-through']) assert.ok(!block.includes(gone), gone);
    for (const [key, en] of [['set-who-why', 'Who can reach it, and why'], ['set-who-r-admins', 'administrators'], ['set-who-r-owner', 'owner'], ['set-who-r-group', 'access group'],
        ['set-who-r-named', 'named'], ['set-who-r-else', 'Everyone else'], ['set-who-r-none', 'no access']]) {
        assert.ok(block.includes(`'${key}', '${en}'`), key);
        assert.ok(SETTINGS_WORDS_FR[key], `${key} in French`);
    }
    for (const key of ['set-who-r-both', 'set-who-r-chat', 'set-who-r-terminal']) assert.ok(block.includes(`'${key}'`) && SETTINGS_WORDS_FR[key].includes('{name}'), key);
    assert.ok(block.lastIndexOf("'set-who-r-else'") > block.lastIndexOf("'set-who-r-terminal'"), 'Everyone else is the last row');
});

test('#505 4: an account\'s Remove on its own row, asked in the page naming what it loses; a person out of a group asked too', () => {
    assert.doesNotMatch(operators, /\['remove', 'Remove'\]/, 'never among New password / Disable');
    assert.match(operators, /el\('div', 'op-remove'\)/);
    assert.match(operators, /KIT\.InlineConfirm\(gone,/);
    for (const key of ['set-op-remove', 'set-op-remove-q', 'set-op-loses', 'set-op-loses-conv-1', 'set-op-loses-conv-n', 'set-op-loses-groups', 'set-op-remove-yes', 'set-op-cancel']) {
        assert.ok(operators.includes(`'${key}'`), key);
        assert.ok(SETTINGS_WORDS_FR[key], `${key} in French`);
    }
    assert.match(groups, /KIT\.InlineConfirm\(chip,/);
    assert.ok(SETTINGS_WORDS_FR['set-group-out-q'] && SETTINGS_WORDS_FR['set-group-out']);
    assert.doesNotMatch(`${operators}\n${groups}`, /\bconfirm\(/, 'never the browser\'s own window');
});
