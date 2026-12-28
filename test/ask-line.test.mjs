/* THE QUESTION BESIDE ITS ANSWERS (#718, web/askline.js): the words of a card on one line; served, loaded, worded. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { SETTINGS_WORDS_FR, settingsWords } from '../server/settingswords.mjs';

const root = { document: null };
vm.runInNewContext(readFileSync(new URL('../web/askline.js', import.meta.url), 'utf8'), root);
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('a question on one line: spaces and line breaks folded, nothing else changed', () => {
    assert.equal(root.clavariumAskLine.questionOf('  Which lawyer\n\n is this  about?  '), 'Which lawyer is this about?');
    assert.equal(root.clavariumAskLine.questionOf(undefined), '');
});

test('served, loaded before the page, worded in French, and its line cut with an ellipsis', () => {
    assert.match(read('../server/main.mjs'), /'\/askline\.js': \['web\/askline\.js', 'text\/javascript; charset=utf-8'\]/);
    const html = read('../web/index.html');
    assert.ok(html.indexOf('<script src="/askline.js"></script>') > 0 && html.indexOf('<script src="/askline.js"></script>') < html.indexOf('<script src="/app.js"></script>'));
    assert.equal(SETTINGS_WORDS_FR['ask-line-go'], 'Voir la carte dans le fil');
    assert.equal(settingsWords('en')['ask-line-go'], undefined);
    assert.match(read('../web/app.js'), /clavariumAskLine\?\.setWords/);
    assert.match(read('../web/style.css'), /\.ask-line-text \{[^}]*text-overflow: ellipsis/);
});
