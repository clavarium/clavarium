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
    assert.ok(ENGINE_JS.length < 36 * 1024, `about 350 lines plus the small markdown parser, not a library (${ENGINE_JS.length} bytes)`);
});

test('the sheets: the base is the plain look, a style adds variables and shapes only, nothing is fetched', () => {
    assert.ok(BASE_CSS.length < 16 * 1024, `${BASE_CSS.length} bytes`);
    for (const id of ['sober', 'lcars', 'cyan', 'cockpit']) {
        const css = STYLE_CSS[id];
        assert.ok(typeof css === 'string' && css.length > 100 && css.length < 4 * 1024, `${id}: ${css?.length}`);
        assert.ok(!/url\(|@import|expression|javascript:|<|behavior/i.test(css), `${id} fetches nothing`);
    }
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

/* ---------- one source: the table of components, page_describe, the engine ---------- */
import { readFileSync } from 'node:fs';
import * as templates from '../server/pagetemplates.mjs';
const { COMPONENTS, describeTemplate } = templates;
const engine = readFileSync(new URL('../web/page/components.js', import.meta.url), 'utf8');
const engineAttrs = JSON.parse(/var ATTRS = (\[[^\]]*\])/s.exec(engine)[1].replace(/'/g, '"').replace(/\s+/g, ' '));

test('the table of components is the engine\'s list: the same 14 names (13 components and the group), the words the engine or the sheet knows', () => {
    const named = new Set([...engine.matchAll(/^ {4}R\.(\w+) = /gm)].map((m) => m[1]).concat([...engine.matchAll(/R\.(\w+) = R\./g)].map((m) => m[1])));
    for (const n of ['text', 'button', 'group']) named.add(n);
    assert.deepEqual(COMPONENTS.map((c) => c.c).sort(), [...named].sort());
    assert.equal(named.size, 14);
    const told = new Set(COMPONENTS.flatMap((c) => Object.keys(c.attrs)));
    for (const a of engineAttrs) assert.ok(told.has(a), `the engine reads data-${a}: the table says it`);
    for (const a of told) if (!engineAttrs.includes(a)) assert.ok(BASE_CSS.includes(`[data-${a}`), `data-${a} is read by the sheet`);
    for (const c of COMPONENTS) for (const [name, type] of Object.entries(c.attrs)) {
        assert.ok(['text', 'number', 'json', 'date'].includes(type) || Array.isArray(type), `${c.c}.${name}`);
        if (Array.isArray(type)) for (const w of type) assert.ok(engine.includes(`'${w}'`) || BASE_CSS.includes(`[data-${name}="${w}"]`), `${c.c}.${name}: "${w}" is known`);
    }
});

test('page_describe gives each component one short line of markup that uses only what the table allows', () => {
    const d = describeTemplate('full', 'X').html.components;
    assert.equal(d.list.length, 14);
    assert.ok(JSON.stringify(d).length < 7000, `short: ${JSON.stringify(d).length} bytes`);
    for (const c of d.list) {
        assert.ok(c.example.includes(`data-c="${c.c}"`), c.c);
        const table = COMPONENTS.find((x) => x.c === c.c).attrs;
        for (const m of c.example.matchAll(/ data-([a-z]+)=(?:"([^"]*)"|'([^']*)')/g)) {
            const [, name, v1, v2] = m; const v = v1 ?? v2;
            if (['c', 'press', 'text', 'tab', 'size'].includes(name)) continue;
            assert.ok(name in table, `${c.c} example: data-${name} is in the table`);
            if (table[name] === 'json') assert.ok(Array.isArray(JSON.parse(v.replace(/&#39;/g, "'"))), `${c.c}: ${name} is JSON`);
            if (Array.isArray(table[name])) assert.ok(table[name].includes(v), `${c.c}: ${name}=${v}`);
        }
    }
    assert.match(d.size, /data-size/);
    assert.equal(templates.TABS_COMPONENT, undefined, 'the paste-ready tabs are the tabs component now');
});

test('starship: the elbows frame the data components and the tallest bar has a mark that is not a colour', () => {
    const css = STYLE_CSS.lcars;
    assert.match(css, /\.c-stat, \.c-time, \.c-gauge, \.c-meter, \.c-spark, \.c-chart, \.c-bars, \.c-rows \{[^}]*border-radius: 1\.7em 0 0 0[^}]*linear-gradient/, 'one elbow with a closed foot on every data component');
    assert.match(css, /\.c-col\[data-top\]::before \{ content: "\\25B2"/, 'a triangle above the top bar, not only its colour');
    assert.ok(!/font-size:\s*[\d.]+px/.test(css) && !/font-size:\s*\.?\d+(\.\d+)?em/.test(css), 'the sheet never sets a font size under the 20 px floor');
});

test('starship: the flag keeps the 20 px floor, the empty track is visible, a phone gets tighter panels in two columns', () => {
    const css = STYLE_CSS.lcars;
    assert.match(css, /\.c-flag \{ font-size: max\(var\(--fmin\), \.55em\); \}/);
    const track = /--c-track: #([0-9a-f]{6})/.exec(css)[1];
    const lum = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    assert.ok((lum(track) + 0.05) / (lum('05070d') + 0.05) >= 3, 'the empty part of a gauge is 3:1 against the screen');
    assert.match(css, /@media \(max-width: 600px\)[^]*repeat\(2, minmax\(0, 1fr\)\)/);
    assert.ok(css.length < 4 * 1024, `${css.length} bytes`);
});

test('starship: the boxes of a group row share one height and centre their content; the description tells the AI one component per cell', () => {
    const css = STYLE_CSS.lcars;
    assert.match(css, /\.c-group > \.c \{ align-self: stretch; \}/);
    assert.match(css, /\.c-group > \.c-stat[^}]*\{ display: flex; flex-direction: column; justify-content: center; \}/);
    assert.match(css, /\.c-group > \.c-group \{ align-content: center; \}/);
    const group = COMPONENTS.find((c) => c.c === 'group');
    assert.match(group.about, /ONE component in each cell/);
    assert.match(group.example, /data-dir="col"/);
});

test('multifunction: every data component is a framed tile with corner marks, the empty track is 3:1 against the screen, the flag keeps 20 px, tiles of a row share one height', () => {
    const css = STYLE_CSS.cyan;
    assert.match(css, /\.c-stat, \.c-time, \.c-gauge, \.c-meter, \.c-spark, \.c-chart, \.c-bars, \.c-rows, \.c-led, \.c-group > \.c-group \{[^}]*border: 1px solid var\(--border\)[^}]*linear-gradient[^}]*right bottom/, 'one tile frame with brackets on every data component');
    assert.match(css, /\.c-col\[data-top\]::before \{ content: "\\25B2"/, 'the tallest bar has a triangle, not only a colour');
    assert.match(css, /\.c-tab\[aria-selected="true"\]::before \{ content: "\\25B8"/, 'the chosen tab has a mark that is not a colour');
    assert.match(css, /\.c-flag \{ font-size: max\(var\(--fmin\), \.55em\); \}/);
    assert.match(css, /\.c-group > \.c \{ align-self: stretch; \}/);
    const track = /--c-track: #([0-9a-f]{6})/.exec(css)[1];
    const lum = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const mix = (a, b, k) => [0, 2, 4].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
    const tile = lum(mix('06141c', '5fd8ff', Number(/accent\) (\d+)%, var\(--bg\)\)/.exec(css)[1]) / 100)); /* the tile tint, mixed in sRGB like the browser */
    assert.ok((lum(track) + 0.05) / (tile + 0.05) >= 3, 'the empty part of a gauge or a bar is 3:1 against the tile');
    assert.ok(!/font-size:\s*[\d.]+px/.test(css) && !/font-size:\s*\.?\d+(\.\d+)?em/.test(css), 'the sheet never sets a font size under the 20 px floor');
    assert.ok(css.length < 4 * 1024, `${css.length} bytes`);
});

test('cockpit: every data component is a bezelled panel with corner screws, the empty track is 3:1 against the panel, the flag keeps 20 px, panels of a row share one height and a group never leaves a hole', () => {
    const css = STYLE_CSS.cockpit;
    assert.match(css, /\.c-stat, \.c-time, \.c-gauge, \.c-meter, \.c-spark, \.c-chart, \.c-bars, \.c-rows, \.c-led, \.c-group > \.c-group\[data-cols\] \{[^}]*border: 2px solid var\(--border\)/, 'one panel frame with screws');
    assert.match(css, /\.c-col\[data-top\]::before \{ content: "\\25B2"/, 'the tallest bar has a triangle, not only a colour');
    assert.match(css, /\.c-flag \{ font-size: max\(var\(--fmin\), \.55em\); \}/);
    assert.match(css, /\.c-group > \.c \{ align-self: stretch; \}/, 'panels of a row share one height');
    assert.match(css, /\.c-group \{ display: flex; flex-wrap: wrap; justify-content: center;/, 'a last short row is filled, not left with a hole');
    assert.match(css, /@media \(max-width: 600px\)[^]*flex-basis: calc\(50% - \.3em\)/, 'the phone has two columns that wrap');
    const theme = readFileSync(new URL('../web/page/styles/cockpit.css', import.meta.url), 'utf8'); /* the colours come from the style itself */
    const bg = /--bg: #([0-9a-f]{6})/.exec(theme)[1], accent = /--accent: #([0-9a-f]{6})/.exec(theme)[1];
    const track = /--c-track: #([0-9a-f]{6})/.exec(css)[1];
    const lum = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const mix = (a, b, k) => [0, 2, 4].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
    assert.match(css, /\.c-head \{ justify-content: center; \}/, 'the name and the value of a meter (Tank) sit together in the middle, like every other panel');
    assert.match(css, /\.c-group\[data-dir="col"\] > \.c-text \{[^}]*text-align: center/, 'a title above a panel in a column cell is centred');
    assert.match(css, /\.c-button:focus-visible[^}]*box-shadow: inset/, 'a clipped button keeps a visible focus ring inside its shape');
    const panel = lum(mix(bg, accent, Number(/--pn: color-mix\(in srgb, var\(--accent\) (\d+)%, var\(--bg\)\)/.exec(css)[1]) / 100)); /* the lightest end of the panel, mixed in sRGB like the browser */
    assert.ok((lum(track) + 0.05) / (panel + 0.05) >= 3, 'the empty part of a gauge or a bar is 3:1 against the panel');
    assert.ok(!/font-size:\s*[\d.]+px/.test(css) && !/font-size:\s*\.?\d+(\.\d+)?em/.test(css), 'the sheet never sets a font size under the 20 px floor');
    assert.ok(css.length < 4 * 1024, `${css.length} bytes`);
});

test('plain: in the light AND the dark scheme of the system, text is 4.5:1, the empty track 3:1, state colours and the danger button 4.5:1, cards are equal-height and centred', () => {
    const css = STYLE_CSS.sober;
    const theme = readFileSync(new URL('../web/page/styles/sober.css', import.meta.url), 'utf8');
    const [lightCss, darkCss] = [theme.split('@media (prefers-color-scheme: dark)')[0], /@media \(prefers-color-scheme: dark\) \{\s*:root[^{]*\{([^}]*)\}/.exec(theme)[1]];
    const pal = (src) => Object.fromEntries([...src.matchAll(/--(bg|text|accent|calm|important|alert): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
    const light = pal(lightCss), dark = { ...light, ...pal(darkCss) };
    /* a tiny evaluator of what the sheet says: var() and color-mix(in srgb, A p%, B), mixed like the browser */
    const decl = Object.fromEntries([...css.slice(0, css.indexOf('}')).matchAll(/--([\w-]+):\s*((?:[^;(]|\([^)]*(?:\([^)]*\))?[^)]*\))*);/g)].map((m) => [m[1], m[2].trim()]));
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const val = (x, p) => { x = x.trim(); let m;
        if ((m = /^var\(--([\w-]+)\)$/.exec(x))) return p[m[1]] ? rgb(p[m[1]]) : val(decl[m[1]], p);
        if ((m = /^color-mix\(in srgb,\s*(.+?) (\d+)%,\s*(.+)\)$/.exec(x))) { const a = val(m[1], p), b = val(m[3], p), k = m[2] / 100; return a.map((v, i) => Math.round(v * k + b[i] * (1 - k))); }
        throw new Error(`cannot read ${x}`); };
    const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    for (const [name, p] of [['light', light], ['dark', dark]]) {
        const card = val('var(--cd)', p), bg = rgb(p.bg);
        assert.ok(ratio(val('var(--c-track)', p), card) >= 3, `${name}: the empty track is 3:1 against the card (${ratio(val('var(--c-track)', p), card).toFixed(2)})`);
        assert.ok(ratio(val('var(--dim)', { ...p }), card) >= 4.5, `${name}: the grey text is 4.5:1 on the card`);
        for (const v of ['ac', 'ok', 'wn', 'al']) assert.ok(ratio(val(`var(--${v})`, p), card) >= 4.6, /* a little margin: the browser rounds each channel */ `${name}: ${v} text on the card ${ratio(val(`var(--${v})`, p), card).toFixed(2)}`);
        assert.ok(ratio(val('var(--al)', p), bg) >= 4.6, `${name}: the danger button text (the page colour) on its fill`);
        assert.ok(ratio(rgb(p.text), card) >= 7, `${name}: the main text is 7:1`);
    }
    assert.match(css, /\.c-col\[data-top\]::before\s*\{\s*content:\s*"\\25B2"/, 'the tallest bar has a triangle, not only a colour');
    assert.match(css, /data-kind="quiet"\][^}]*color:\s*var\(--ac\)/, 'the quiet button text is the 4.5:1 accent, not the raw one');
    assert.match(css, /\.c-flag\s*\{\s*font-size:\s*max\(var\(--fmin\),\s*\.55em\);\s*\}/);
    assert.match(css, /\.c-group > \.c\s*\{\s*align-self:\s*stretch;\s*\}/, 'cards of a row share one height');
    assert.match(css, /\.c-group\s*\{\s*display:\s*flex;\s*flex-wrap:\s*wrap;\s*justify-content:\s*center;/, 'a short last row is filled, not left with a hole');
    assert.match(css, /@media \(max-width:\s*600px\)[^]*flex-basis:\s*calc\(50% - \.3em\)/, 'two columns on a phone');
    assert.ok(!/font-size:\s*[\d.]+px/.test(css) && !/font-size:\s*\.?\d+(\.\d+)?em/.test(css), 'the sheet never sets a font size under the 20 px floor');
    assert.ok(css.length < 4 * 1024, `${css.length} bytes`);
});
