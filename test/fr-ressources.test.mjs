// French says « ressource(s) », never « asset(s) »; the English page keeps « Assets » (11-12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

test('no French word says asset: it says ressource', () => {
    const left = Object.entries(SETTINGS_WORDS_FR).filter(([, v]) => /\bassets?\b/i.test(v));
    assert.deepEqual(left, []);
});

test('every "Assets" title of the page can be said in French', () => {
    const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
    const bare = html.match(/<(span|b)>Assets<\/\1>/g) ?? [];
    assert.deepEqual(bare, []);
    for (const k of ['set-nav-assets', 'set-tab-assets', 'set-lk-assets', 'set-as-assets']) assert.equal(SETTINGS_WORDS_FR[k], 'Ressources', k);
});
