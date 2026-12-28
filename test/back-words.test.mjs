/* The way back of a sheet in Assets was written in English on a French screen ('‹ Assets', '‹ Access' in app.js, outside the word system). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SETTINGS_WORDS_FR } from '../server/settingswords.mjs';

test('the way back of the Assets sheets goes through a word, French and English', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    assert.doesNotMatch(app, /'‹ (Assets|Access)'(?!\s*\))/, 'no literal back label');
    assert.match(app, /uiSaid\('as-back-assets', '‹ Assets'\)/);
    assert.match(app, /uiSaid\('as-back-access', '‹ Access'\)/);
    assert.equal(SETTINGS_WORDS_FR['as-back-assets'], '‹ Ressources');
    assert.equal(SETTINGS_WORDS_FR['as-back-access'], '‹ Accès');
});
