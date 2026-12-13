import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageVersion, withVersion, savedByPerson } from '../server/pageversion.mjs';

/* A page's version number, in the page itself (#453, the owner's choice « C »): Annotepage moves a request corrected
   in version N to the history once the page is at N or more. */
test('a page\'s number is read from its tag, whatever its quotes or the order of its attributes; none is 0', () => {
    assert.equal(pageVersion('<head><meta name="version" content="7"></head>'), 7);
    assert.equal(pageVersion("<meta content='12' name='version'/>"), 12);
    assert.equal(pageVersion('<META NAME=version CONTENT=3>'), 3);
    assert.equal(pageVersion('<meta name="viewport" content="width=device-width"><p>x</p>'), 0);
    assert.equal(pageVersion('<meta name="version" content="beta">'), 0);
    assert.equal(pageVersion(''), 0);
});

test('its number set where the tag is, else first in its head, after <html>, or at the start of a fragment', () => {
    assert.equal(withVersion('<head><meta name="version" content="7"><title>t</title></head>', 8), '<head><meta name="version" content="8"><title>t</title></head>');
    assert.equal(withVersion('<html lang="fr"><head><title>t</title></head><body>b</body></html>', 1), '<html lang="fr"><head><meta name="version" content="1"><title>t</title></head><body>b</body></html>');
    assert.equal(withVersion('<html><body>b</body></html>', 1), '<html><meta name="version" content="1"><body>b</body></html>');
    assert.equal(withVersion('<p>y</p>', 1), '<meta name="version" content="1"><p>y</p>');
    assert.equal(withVersion('<!doctype html><p>y</p>', 2), '<!doctype html><meta name="version" content="2"><p>y</p>', 'never before its doctype');
});

test('a person\'s save raises it by one; a higher number they wrote themselves is kept; nothing else is touched', () => {
    const before = '<head><meta name="version" content="4"></head><body><p>a</p></body>';
    assert.equal(savedByPerson(before, before.replace('<p>a<', '<p>b<')), '<head><meta name="version" content="5"></head><body><p>b</p></body>');
    assert.equal(pageVersion(savedByPerson(before, before.replace('content="4"', 'content="9"'))), 9);
    assert.equal(pageVersion(savedByPerson('<p>a</p>', '<p>b</p>')), 1, 'a page without one: written at 1');
    /* its AI raised it to 5 while it corrected; a person then saves: 6, never back to 5 */
    const byAI = before.replace('content="4"', 'content="5"');
    assert.equal(pageVersion(savedByPerson(byAI, byAI.replace('<p>a<', '<p>c<'))), 6);
});
