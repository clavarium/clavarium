/* A FILE SHOWN AS TEXT, COLOURED BY ITS LANGUAGE (web/code-lang.js, 18-12): its language by its name, or by its #! line
   when it has no extension; plain when too long; and its colours those of the chat's code, readable on the window (AA). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { TextEncoder };
vm.runInNewContext(readFileSync(new URL('../web/code-lang.js', import.meta.url), 'utf8'), box);
const { langOf, fits, MAX_BYTES, MAX_LINES } = box.clavariumCodeLang;

test('the language by the extension', () => {
    for (const [name, lang] of [['a.py', 'python'], ['deploy/x.SH', 'bash'], ['p.json', 'json'], ['c.yml', 'yaml'], ['Cargo.toml', 'toml'], ['i.html', 'markup'],
        ['r.md', 'markdown'], ['app.mjs', 'javascript'], ['t.tsx', 'typescript'], ['m.rs', 'rust'], ['f.patch', 'diff'], ['.bashrc', 'bash'], ['x.c', 'c'], ['q.sql', 'sql']]) assert.equal(langOf(name, ''), lang, name);
    for (const name of ['notes.txt', 'data.csv', 'run.log', 'x.unknown']) assert.equal(langOf(name, '#!/bin/sh\n'), '', `${name}: plain, its #! not read`);
});

test('no extension: the language by its #! line', () => {
    for (const [first, lang] of [['#!/bin/sh', 'bash'], ['#!/bin/bash -e', 'bash'], ['#!/usr/bin/env python3', 'python'], ['#! /usr/bin/python3.12', 'python'], ['#!/usr/bin/env -S node --no-warnings', 'javascript'],
        ['#!/usr/bin/env zsh', 'bash'], ['#!/usr/bin/ruby', 'ruby'], ['#!/usr/bin/env deno', 'typescript']]) assert.equal(langOf('deploy/run', `${first}\necho hi\n`), lang, first);
    for (const text of ['', 'hello\n', '#!/usr/bin/env awk\n', ' #!/bin/sh\n', '# a title\n']) assert.equal(langOf('README', text), '', JSON.stringify(text));
});

test('too long to colour: over the bytes or over the lines', () => {
    assert.equal(fits('print(1)\n'), true);
    assert.equal(fits('x'.repeat(MAX_BYTES)), true);
    assert.equal(fits('x'.repeat(MAX_BYTES + 1)), false);
    assert.equal(fits('é'.repeat(MAX_BYTES / 2 + 1)), false, 'bytes, not characters');
    assert.equal(fits('a\n'.repeat(MAX_LINES - 1)), true);
    assert.equal(fits('a\n'.repeat(MAX_LINES + 1)), false);
});

/* Contrast of a colour on a ground (WCAG 2). */
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const tokens = (block) => Object.fromEntries([...block.matchAll(/--parley-tok-([a-z]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));

test('the colours: the chat\'s, each readable on the window in its theme', () => {
    const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
    const parley = readFileSync(new URL('../node_modules/clavarium-parley/ui/parley-ui.css', import.meta.url), 'utf8');
    const dark = tokens(/\n#preview-body pre\.source \{([^}]*)\}/.exec(css)[1]);
    const light = tokens(/:root\[data-theme="light"\] #preview-body pre\.source \{([^}]*)\}/.exec(css)[1]);
    assert.deepEqual(light, tokens(/^\.parley \{([^}]*)\}/m.exec(parley)[1]), 'light: the chat\'s');
    assert.deepEqual(dark, tokens(/\.parley\[data-theme="dark"\] \{([^}]*)\}/.exec(parley)[1]), 'dark: the chat\'s');
    const panel = (block) => /--panel:\s*(#[0-9a-f]{6})/.exec(block)[1];
    const grounds = { dark: panel(/^:root \{([^}]*)\}/m.exec(css)[1]), light: panel(/^:root\[data-theme="light"\] \{([^}]*)\}/m.exec(css)[1]) };
    for (const [theme, set] of [['dark', dark], ['light', light]]) {
        assert.equal(Object.keys(set).length, 9);
        for (const [name, colour] of Object.entries(set)) assert.ok(ratio(colour, grounds[theme]) >= 4.5, `${theme} ${name} ${colour} on ${grounds[theme]}: ${ratio(colour, grounds[theme]).toFixed(2)}`);
    }
});
