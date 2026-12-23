#!/usr/bin/env node
/* A test must never be forgotten: every test file is classified in tools/test-manifest.json (a category and a level),
 * and every category reaches some source file. Fails with the list otherwise. */
import { execFileSync } from 'node:child_process';
import { mapProblem } from './test-map.mjs';
import { loadManifest, discoverTests, classificationErrors, ROOT } from './test-select.mjs';

let sources;
try { sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean); } catch { /* not a checkout: skip the path check */ }
const manifest = loadManifest();
const tests = discoverTests();
const errors = classificationErrors(manifest, tests, sources);
if (!errors.length && sources) { const p = mapProblem(manifest, sources); if (p) errors.push(p); }
if (errors.length) {
    console.error(`tests: ${errors.length} problem(s)\n${errors.map((e) => `  ${e}`).join('\n')}`);
    process.exit(1);
}
console.log(`tests: ${tests.length} file(s) classified in ${Object.keys(manifest.categories).length} categories`);
