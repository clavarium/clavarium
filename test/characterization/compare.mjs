/* BEFORE / AFTER: the rows that differ, administrators apart (they must be none). node compare.mjs before.json after.json out.md */
import { readFileSync, writeFileSync } from 'node:fs';
const [a, b, out] = process.argv.slice(2);
const before = JSON.parse(readFileSync(a, 'utf8')); const after = JSON.parse(readFileSync(b, 'utf8'));
const rows = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
const diff = rows.filter((r) => before[r] !== after[r]);
const admin = diff.filter((r) => r.endsWith('| admin'));
const others = diff.filter((r) => !r.endsWith('| admin'));
const line = (r) => `| ${r.replace(/\|/g, '\\|')} | ${before[r] ?? '(none)'} | ${after[r] ?? '(none)'} |`;
const text = [`# API before / after (${rows.length} rows, ${diff.length} differ)`, '',
    `## Administrators: ${admin.length} rows differ`, '', ...(admin.length ? ['| row | before | after |', '|---|---|---|', ...admin.map(line)] : ['None.']), '',
    `## Members, API keys, anonymous: ${others.length} rows differ`, '', '| row | before | after |', '|---|---|---|', ...others.map(line), ''].join('\n');
writeFileSync(out, text);
console.log(`rows ${rows.length}, differ ${diff.length}, admin ${admin.length}`);
