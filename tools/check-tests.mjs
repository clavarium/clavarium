#!/usr/bin/env node
/* The tests' bookkeeping. What a test loads is computed (tools/test-coverage-map.json, npm run test:map), so nothing is
 * classified by hand: this checks the manifest holds together, that TESTS-MAP.md is the generated one, and WARNS (never
 * fails) when the computed map is absent or too old, or a test has no line in it yet (the selector runs it anyway). */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mapProblem } from './test-map.mjs';
import { loadManifest, discoverTests, ROOT } from './test-select.mjs';
import { readMap, mapState, staleTests } from './test-coverage.mjs';

let sources;
try { sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean); } catch { /* not a checkout */ }
const manifest = loadManifest();
const tests = discoverTests();
const errors = [];
for (const t of manifest.always || []) if (!tests.includes(t)) errors.push(`always: ${t} is no test file`);
for (const [t, why] of Object.entries(manifest.serial || {})) { if (!tests.includes(t)) errors.push(`serial: ${t} is no test file`); if (!why) errors.push(`serial: ${t} has no reason`); }
for (const [glob, cat] of manifest.domains || []) if (!manifest.features?.[cat]) errors.push(`domain ${glob}: category "${cat}" has no readable name in features`);
for (const [cat, name] of Object.entries(manifest.features || {})) if (!name) errors.push(`features.${cat}: empty name`);
if (!errors.length && sources) { const p = mapProblem(manifest, sources); if (p) errors.push(p); }
if (errors.length) {
    console.error(`tests: ${errors.length} problem(s)\n${errors.map((e) => `  ${e}`).join('\n')}`);
    process.exit(1);
}
const map = readMap(ROOT);
const state = mapState(ROOT, map);
if (!state.usable) console.warn(`tests: warning: ${state.reason}; the manual classification serves meanwhile`);
else if (existsSync(join(ROOT, 'tools')) && sources) {
    const unknown = staleTests(ROOT, map, tests);
    if (unknown.length) console.warn(`tests: ${unknown.length} test(s) with no line in the map, or changed since: they run at the next selection (${unknown.slice(0, 3).join(', ')}${unknown.length > 3 ? ', ...' : ''})`);
}
console.log(`tests: ${tests.length} test file(s), ${Object.keys(manifest.features).length} features, map ${map ? `of ${String(map.commit || 'no green commit yet').slice(0, 7)}` : 'not made yet'}`);
