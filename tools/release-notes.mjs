#!/usr/bin/env node
/* The notes of a GitHub Release (publish.yml, stable only): the English bullets of that version in web/whats-new.json,
 * as Markdown; when the version is not there, one neutral line and the link to the npm package.
 * Usage: node tools/release-notes.mjs VERSION [web/whats-new.json] */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function releaseNotes(version, list) {
    const entry = Array.isArray(list) ? list.find((e) => e && e.version === version) : null;
    const bullets = (entry?.en || []).filter((b) => typeof b === 'string' && b.trim());
    if (bullets.length) return `${bullets.map((b) => `- ${b.trim().replace(/\s*\n\s*/g, ' ')}`).join('\n')}\n`;
    return `Release ${version}\n\nhttps://www.npmjs.com/package/clavarium/v/${version}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [version, file = 'web/whats-new.json'] = process.argv.slice(2);
    if (!version) { console.error('usage: release-notes.mjs VERSION [whats-new.json]'); process.exit(2); }
    let list = [];
    try { list = JSON.parse(readFileSync(file, 'utf8')); } catch { /* unreadable: the neutral line */ }
    process.stdout.write(releaseNotes(version, list));
}
