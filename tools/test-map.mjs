#!/usr/bin/env node
/* THE READABLE MAP OF THE TESTS (TESTS-MAP.md), generated from tools/test-manifest.json, never written by hand:
 * per feature, what it is, its source files, its tests with their level and estimated time.
 * node tools/test-map.mjs writes it; --check says whether the file is up to date (npm run check:tests does too). */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, pathMatches, kindOf, ROOT } from './test-select.mjs';

export const MAP_PATH = join(ROOT, 'TESTS-MAP.md');
const LISTED = 12;

const minutes = (s) => (s >= 90 ? `${(s / 60).toFixed(1).replace('.', ',')} min` : `${s} s`);

export function renderMap(manifest, sources) {
    const out = [];
    out.push('# Carte des tests');
    out.push('');
    out.push('En cas de doute : `npm run test:release` (tout, environ 1 h).');
    out.push('');
    out.push('Fichier généré par `node tools/test-map.mjs` depuis `tools/test-manifest.json` : ne pas l\'écrire à la main. Niveaux : **always** (à chaque changement), **touch** (quand on touche la fonctionnalité), **release** (mise en production, nuit, stable). Voir `TESTS.md`.');
    for (const [name, c] of Object.entries(manifest.categories)) {
        const own = Object.entries(manifest.tests).filter(([, v]) => v[0] === name).sort(([a], [b]) => a.localeCompare(b));
        const files = sources.filter((f) => pathMatches(c.paths, f)).sort();
        const e2e = own.filter(([t]) => kindOf(t) === 'e2e');
        const secs = e2e.reduce((n, [, v]) => n + (v[2] || 0), 0);
        out.push('');
        out.push(`## ${c.feature}`);
        out.push('');
        out.push(`Ce que c'est : ${c.title}`);
        out.push('');
        out.push(`Source (${files.length} fichier${files.length > 1 ? 's' : ''}) : ${c.paths.map((p) => `\`${p}\``).join(', ')}`);
        if (files.length <= LISTED) out.push('', files.map((f) => `- \`${f}\``).join('\n'));
        out.push('');
        out.push(`Tests : ${own.length - e2e.length} unitaires, ${e2e.length} e2e (environ ${minutes(secs)})`);
        out.push('');
        out.push('| Fichier | Sorte | Niveau | Durée estimée |');
        out.push('|---|---|---|---|');
        for (const [t, v] of own) out.push(`| \`${t}\` | ${kindOf(t) === 'e2e' ? 'e2e' : 'unitaire'} | ${v[1]} | ${kindOf(t) === 'e2e' ? minutes(v[2] || 0) : '-'} |`);
    }
    return `${out.join('\n')}\n`;
}

export function sourceFiles() {
    return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
}

/* '' when the file on disk is the generated one, else a sentence saying what to run. */
export function mapProblem(manifest, sources) {
    const now = existsSync(MAP_PATH) ? readFileSync(MAP_PATH, 'utf8') : '';
    return now === renderMap(manifest, sources) ? '' : 'TESTS-MAP.md is not up to date with tools/test-manifest.json: run node tools/test-map.mjs and commit it';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const manifest = loadManifest();
    if (process.argv.includes('--check')) {
        const p = mapProblem(manifest, sourceFiles());
        if (p) { console.error(p); process.exit(1); }
        console.log('TESTS-MAP.md is up to date');
    } else {
        writeFileSync(MAP_PATH, renderMap(manifest, sourceFiles()));
        console.log('TESTS-MAP.md written');
    }
}
