#!/usr/bin/env node
/* THE READABLE MAP OF THE TESTS (TESTS-MAP.md), generated, never written by hand: from the computed map
 * tools/test-coverage-map.json when there is one (the category of a test is computed), else from the manual classification
 * of the manifest (`fallback`). Per feature: its source files, its tests with their level and time.
 * node tools/test-map.mjs writes it; --check says whether the file is up to date (npm run check:tests does too). */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, legacy, pathMatches, kindOf, ROOT } from './test-select.mjs';
import { readMap, categoriesOf, domainOf } from './test-coverage.mjs';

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

/* From the computed map: a feature is the domain most of a test's own sources belong to. */
export function renderMapFromCoverage(manifest, map) {
    const cats = categoriesOf(manifest, map);
    const always = new Set(manifest.always || []);
    const out = [];
    out.push('# Carte des tests');
    out.push('');
    out.push('En cas de doute : `npm run test:release` (tout, environ 1 h).');
    out.push('');
    out.push(`Fichier généré par \`node tools/test-map.mjs\` depuis la carte calculée \`tools/test-coverage-map.json\` (dernier commit vert ${String(map.commit || 'aucun').slice(0, 7)}, ${map.date || 'sans date'}) : ne pas l'écrire à la main. Chaque test est rangé dans le domaine de la plupart des fichiers qu'il charge vraiment. Niveau : **toujours** (fumée, à chaque changement) ou **carte** (quand un fichier qu'il charge change). Voir \`TESTS.md\`.`);
    const names = [...new Set([...Object.keys(manifest.features || {}), ...Object.values(cats)])];
    for (const name of names) {
        const own = Object.keys(map.tests).filter((t) => cats[t] === name).sort();
        if (!own.length) continue;
        const files = [...new Set(own.flatMap((t) => map.tests[t]).filter((f) => domainOf(manifest, f) === name))].sort();
        const e2e = own.filter((t) => kindOf(t) === 'e2e');
        const secs = e2e.reduce((n, t) => n + (map.seconds?.[t] || 0), 0);
        out.push('');
        out.push(`## ${manifest.features?.[name] || name}`);
        out.push('');
        out.push(`Source (${files.length} fichier${files.length > 1 ? 's' : ''})`);
        if (files.length && files.length <= LISTED) out.push('', files.map((f) => `- \`${f}\``).join('\n'));
        out.push('');
        out.push(`Tests : ${own.length - e2e.length} unitaires, ${e2e.length} e2e (environ ${minutes(secs)})`);
        out.push('');
        out.push('| Fichier | Sorte | Niveau | Durée | Fichiers chargés |');
        out.push('|---|---|---|---|---|');
        for (const t of own) out.push(`| \`${t}\` | ${kindOf(t) === 'e2e' ? 'e2e' : 'unitaire'} | ${always.has(t) ? 'toujours' : 'carte'} | ${kindOf(t) === 'e2e' ? minutes(map.seconds?.[t] || 0) : '-'} | ${map.tests[t].length} |`);
    }
    return `${out.join('\n')}\n`;
}

export function sourceFiles() {
    return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
}

/* '' when the file on disk is the generated one, else a sentence saying what to run. */
export function expectedMap(manifest, sources, root = ROOT) {
    const map = readMap(root);
    return map ? renderMapFromCoverage(manifest, map) : renderMap(legacy(manifest), sources);
}

export function mapProblem(manifest, sources) {
    const now = existsSync(MAP_PATH) ? readFileSync(MAP_PATH, 'utf8') : '';
    return now === expectedMap(manifest, sources) ? '' : 'TESTS-MAP.md is not up to date with the test map: run node tools/test-map.mjs and commit it';
}

export function writeReadableMap(root = ROOT) {
    writeFileSync(join(root, 'TESTS-MAP.md'), expectedMap(loadManifest(join(root, 'tools/test-manifest.json')), sourceFiles(), root));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const manifest = loadManifest();
    if (process.argv.includes('--check')) {
        const p = mapProblem(manifest, sourceFiles());
        if (p) { console.error(p); process.exit(1); }
        console.log('TESTS-MAP.md is up to date');
    } else {
        writeReadableMap(ROOT);
        console.log('TESTS-MAP.md written');
    }
}
