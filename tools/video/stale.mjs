#!/usr/bin/env node
/* WHICH TUTORIALS MUST BE MADE AGAIN (18-12): a tutorial's stamp (docs/tutorials/<name>.json) against its scenario
 * and the tests it names today. One that differs -- a test added to the list, taken from it, or changed; the
 * scenario changed; or never made -- is said, with why. Exit 1 when one is stale.
 *
 *   node tools/video/stale.mjs            then: node tools/video/make.mjs NAME ...  for each one said */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stampOf } from './tutorial.mjs';
import { REPO } from './stage.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let stale = 0;
for (const n of readdirSync(join(HERE, 'scenarios')).filter((x) => x.endsWith('.mjs')).sort()) {
    const sc = (await import(pathToFileURL(join(HERE, 'scenarios', n)).href)).default;
    if (!sc.tutorial) continue;
    const at = join(REPO, 'docs', 'tutorials', `${sc.name}.json`);
    const now = stampOf(sc);
    const was = existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')).from ?? {} : null;
    const why = was === null ? ['never made'] : [
        ...Object.keys(now).filter((f) => !(f in was)).map((f) => `${f} added`),
        ...Object.keys(was).filter((f) => !(f in now)).map((f) => `${f} taken out`),
        ...Object.keys(now).filter((f) => f in was && was[f] !== now[f]).map((f) => `${f} changed`),
    ];
    if (why.length) { stale += 1; console.log(`${sc.name}: to make again (${why.join(', ')})`); } else console.log(`${sc.name}: up to date`);
}
process.exit(stale ? 1 : 0);
