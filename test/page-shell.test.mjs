/* The interactive display's shell as files: no colour is written outside a custom property in the style sheets, the shell is
   noindex and never sets allow-same-origin. The pure part is in test/page-core.test.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as core from '../web/page/page-core.js';

/* ---------- the shell as files ---------- */
const dir = new URL('../web/page/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');

test('no colour is written outside a custom property in the page sheets', () => {
    const sheets = ['page.css', ...readdirSync(new URL('styles/', dir)).map((n) => `styles/${n}`)];
    const colour = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:black|white|red|green|blue|yellow|orange|gray|grey)\b/;
    for (const sheet of sheets) {
        const plain = read(sheet).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
        plain.split('\n').forEach((code, i) => {
            if (colour.test(code)) assert.match(code, /^\s*--[\w-]+\s*:/, `${sheet}:${i + 1} has a colour outside a variable`);
        });
    }
});

test('the shell never names the function and keeps the frame rules', () => {
    const html = read('index.html');
    assert.match(html, /name="viewport"/);
    assert.match(html, /name="robots" content="noindex/);
    const js = read('page.js') + read('page-frame.js') + html;
    assert.ok(!/allow-same-origin/.test(js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')), 'allow-same-origin is never set');
    assert.match(read('page-frame.js'), /sandbox/);
    assert.match(read('page-frame.js'), /FRAME_SANDBOX/);
    assert.equal(core.FRAME_SANDBOX, 'allow-scripts');
});

test('the screen\'s title is one line, cut by a clean ellipsis and never in the middle of a word by a wrap (the bar is one line: 0.4.1 top bar)', () => {
    const css = readFileSync(new URL('../web/page/page.css', import.meta.url), 'utf8');
    const rule = /^#pg-title \{([^}]*)\}/m.exec(css)?.[1] ?? '';
    assert.ok(rule, 'the sheet says how the title behaves');
    assert.match(rule, /text-wrap:\s*nowrap/);
    assert.match(rule, /text-overflow:\s*ellipsis/);
    assert.ok(!/overflow-wrap:\s*anywhere/.test(rule), 'no wrap in the middle of a word');
});
