/* A FILE SHOWN AS TEXT, COLOURED BY ITS LANGUAGE (18-12): which of the languages the page's Prism knows
 * (server/main.mjs, /vendor/prism.js) a file is written in -- by its name, else, for a script with no
 * extension, by its first line (#!/usr/bin/env python3, #!/bin/sh...). And when a text is too long to be
 * coloured without holding the page: then it is shown plain.
 *
 * Pure (read by test/code-lang.test.mjs): `langOf(name, text)` -> a Prism language, or '' (plain);
 * `fits(text)` -> true when it may be coloured. */
((root) => {
    const MAX_BYTES = 200 * 1024;
    const MAX_LINES = 5000;
    /* By extension, or by the whole name (a dot file). */
    const BY_EXT = {
        js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
        ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
        json: 'json', jsonc: 'json', webmanifest: 'json',
        py: 'python', pyw: 'python',
        sh: 'bash', bash: 'bash', zsh: 'bash', ksh: 'bash', bashrc: 'bash', zshrc: 'bash', profile: 'bash', bash_profile: 'bash', env: 'bash',
        html: 'markup', htm: 'markup', xhtml: 'markup', xml: 'markup', svg: 'markup', vue: 'markup',
        css: 'css', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini',
        md: 'markdown', markdown: 'markdown',
        sql: 'sql', php: 'php', diff: 'diff', patch: 'diff',
        c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
        go: 'go', rs: 'rust', java: 'java', rb: 'ruby', htaccess: 'apacheconf',
    };
    /* By the program a first line #! names (its version dropped: python3 -> python). */
    const BY_PROGRAM = { sh: 'bash', bash: 'bash', zsh: 'bash', ksh: 'bash', dash: 'bash', ash: 'bash', python: 'python', node: 'javascript', nodejs: 'javascript', deno: 'typescript', bun: 'javascript', ruby: 'ruby', php: 'php' };
    function langOf(name, text) {
        const base = String(name ?? '').split('/').pop().toLowerCase();
        const dot = base.lastIndexOf('.');
        if (dot !== -1) return BY_EXT[base.slice(dot + 1)] ?? '';
        const first = /^#![ \t]*(\S+)(?:[ \t]+(?:-\S+[ \t]+)*(\S+))?/.exec(String(text ?? '').slice(0, 200));
        if (!first) return '';
        let program = first[1].split('/').pop();
        if (program === 'env' && first[2]) program = first[2].split('/').pop();
        return BY_PROGRAM[program.replace(/[\d.]+$/, '')] ?? '';
    }
    /* Counted without copying: the text's length in UTF-16 units is at most its bytes, so the byte count is only made near the limit. */
    function fits(text) {
        const s = String(text ?? '');
        if (s.length > MAX_BYTES) return false;
        if (s.length > MAX_BYTES / 4 && new TextEncoder().encode(s).length > MAX_BYTES) return false;
        let lines = 1;
        for (let i = s.indexOf('\n'); i !== -1; i = s.indexOf('\n', i + 1)) if (++lines > MAX_LINES) return false;
        return true;
    }
    root.clavariumCodeLang = { langOf, fits, MAX_BYTES, MAX_LINES };
})(typeof window !== 'undefined' ? window : globalThis);
