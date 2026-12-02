/* WHICH TOOLS A CHANNEL MAY CARRY.
 *
 * Clavarium carries its tools (clavarium-parley, -tether, -folio, -docket,
 * -binder) at exact versions. On next, a tool may be at a version to try
 * ("0.17.107-next.2"): that is how a change in a tool is tried together with
 * Clavarium on test-c. Before a beta or a stable, the tool goes out for
 * everybody first (its main branch), and Clavarium then carries that version.
 * So on beta and main, every tool is at a version without "-".
 *
 * Run by publish.yml on every push, with the branch in GITHUB_REF_NAME; by hand,
 * `node tools/check-pins.mjs beta`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TOOL = /^clavarium-(?!relay$)/;

/* The tools of `deps` that `branch` may not carry, with why. */
export function refusedPins(deps, branch) {
    if (branch !== 'beta' && branch !== 'main') return [];
    return Object.entries(deps ?? {}).filter(([name, v]) => TOOL.test(name) && (!/^\d+\.\d+\.\d+$/.test(v)))
        .map(([name, v]) => `${name}@${v}: on ${branch}, a tool is at a version for everybody (x.y.z), published from its main branch first`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const branch = process.argv[2] ?? process.env.GITHUB_REF_NAME ?? '';
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const refused = refusedPins(pkg.dependencies, branch);
    for (const line of refused) console.log(process.env.GITHUB_ACTIONS ? `::error::${line}` : line);
    if (refused.length) process.exit(1);
    console.log(`tools carried on ${branch || 'this branch'}: ok`);
}
