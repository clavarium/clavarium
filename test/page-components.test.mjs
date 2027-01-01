/* THE COMPONENTS ENGINE, as the host injects it into a frame (web/page/components.js, components-css.js, page-core.js buildSrcdoc).
   What is checked without a browser: where it sits in the srcdoc, what it may not contain, what a style adds. What is checked
   in a browser (forged attributes, drawing, redraw): e2e/page-components*.e2e.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../web/page/page-core.js';
import { ENGINE_JS } from '../web/page/components.js';
import { BASE_CSS, STYLE_CSS } from '../web/page/components-css.js';

test('the engine is host code in the frame: after the CSP and the press helper, before the content, in the one script tag', () => {
    const doc = core.buildSrcdoc('<div data-c="stat" data-value="3"></div>', { bg: '#000', style: 'sober' });
    assert.ok(doc.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${core.FRAME_CSP}">`), 'the policy stays first');
    assert.ok(doc.includes(ENGINE_JS));
    assert.ok(doc.indexOf(core.PRESS_HELPER) < doc.indexOf(ENGINE_JS), 'the press helper keeps its place');
    assert.ok(doc.indexOf(ENGINE_JS) < doc.indexOf('<div data-c'), 'the engine is before the content');
    assert.equal(doc.split('<script>').length, 2, 'one script tag: the content cannot close it');
    assert.equal(core.buildSrcdoc('</script><p>x</p>', {}).split('<script>').length, 2);
    assert.ok(doc.includes(BASE_CSS));
});

test('the engine only reads attributes and builds nodes: no markup parsing, no code from text, no network, no storage', () => {
    for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'Function(', 'setTimeout("', 'fetch', 'XMLHttp', 'WebSocket', 'sendBeacon', 'postMessage', 'localStorage', 'sessionStorage', 'cookie', 'import(', 'importScripts', 'location', 'href', 'srcdoc', 'setAttribute("style"', "setAttribute('style'", '.style.cssText', 'createContextualFragment', 'DOMParser'])
        assert.ok(!ENGINE_JS.includes(bad), `the engine does not use ${bad}`);
    assert.ok(!/<\/script/i.test(ENGINE_JS), 'it cannot end its own tag');
    assert.ok(!/\bon[a-z]+\s*=/.test(ENGINE_JS.replace(/\bonce\b/g, '')), 'no handler attribute is written');
    assert.ok(ENGINE_JS.length < 26 * 1024, `about 350 lines, not a library (${ENGINE_JS.length} bytes)`);
});

test('the sheets: the base is the plain look, a style adds variables and shapes only, nothing is fetched', () => {
    assert.ok(BASE_CSS.length < 16 * 1024, `${BASE_CSS.length} bytes`);
    for (const id of ['lcars', 'cyan', 'cockpit']) {
        const css = STYLE_CSS[id];
        assert.ok(typeof css === 'string' && css.length > 100 && css.length < 4 * 1024, `${id}: ${css?.length}`);
        assert.ok(!/url\(|@import|expression|javascript:|<|behavior/i.test(css), `${id} fetches nothing`);
    }
    assert.equal(STYLE_CSS.sober, undefined, 'the base is the plain look: no sheet on top');
    const doc = (s) => core.buildSrcdoc('', { style: s });
    assert.ok(doc('lcars').includes(STYLE_CSS.lcars) && !doc('lcars').includes(STYLE_CSS.cyan));
    assert.ok(doc('cyan').includes(STYLE_CSS.cyan) && doc('cockpit').includes(STYLE_CSS.cockpit));
    assert.ok(!doc('sober').includes(STYLE_CSS.lcars));
    for (const odd of [undefined, 'nope', '__proto__', 'constructor', 'toString', 5, {}]) assert.equal(doc(odd), doc('sober'), `an unknown style is the plain one: ${String(odd)}`);
});

test('readTheme says which style the page wears, and only a known one', async () => {
    const { readTheme } = await import('../web/page/page-frame.js');
    const win = { getComputedStyle: () => ({ getPropertyValue: () => '#fff' }) };
    assert.equal(readTheme(win, { dataset: { style: 'lcars' } }).style, 'lcars');
    assert.equal(readTheme(win, { dataset: { style: 'nope' } }).style, 'sober');
    assert.equal(readTheme(win, { dataset: {} }).style, 'sober');
});
