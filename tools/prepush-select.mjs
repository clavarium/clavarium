#!/usr/bin/env node
/* WHAT THE PRE-PUSH HOOK RUNS FOR A CHANGE OF CODE (24-12, its owner's ask: the whole suite on every push was too heavy).
 * Read on standard input: the lines git gives the hook ("<local ref> <local sha> <remote ref> <remote sha>"; the keeper,
 * server/gitchecks.mjs, gives the same one line for the commit it sends and the branch it goes to).
 * Printed: a first line "select<TAB>what" followed by the selected test files, one per line; or "full<TAB>why".
 * Of a selection the hook takes only the e2e: the unit tests (about 4 minutes) always run whole (npm test).
 * The selection serves ONLY a push that moves `next` forward from a commit it knows. Everything else is the whole suite:
 *   beta, main, any other ref, a new branch, several refs at once, a remote commit unknown here;
 *   no usable map (the manual classification is not enough for a gate), the selector in doubt, an empty selection,
 *   every test selected anyway, and any error at all. Never nothing.
 * The base: the last green commit (tools/last-green) when it is behind what `next` already has (what was pushed since
 * the last full run is chosen for again), else the remote commit. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { plan, discoverTests, ROOT } from './test-select.mjs';
import { lastGreen } from './test-coverage.mjs';

export const SELECTED_REFS = ['refs/heads/next'];
const isZero = (sha) => !sha || !/[1-9a-f]/.test(sha);

const knows = (root, sha) => { try { execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; } };
const ancestor = (root, a, b) => { try { execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; } };

/* refs: [{ localSha, remoteRef, remoteSha }] -> { mode: 'select', base, head, tests, say } | { mode: 'full', why }. */
export function prepushPlan(root, refs) {
    try {
        const pushed = refs.filter((r) => !isZero(r.localSha));
        if (!pushed.length) return { mode: 'full', why: 'nothing read on standard input' };
        if (pushed.length > 1) return { mode: 'full', why: `${pushed.length} refs pushed at once` };
        const [{ localSha, remoteRef, remoteSha }] = pushed;
        if (!SELECTED_REFS.includes(remoteRef)) return { mode: 'full', why: `a push to ${remoteRef || 'an unnamed ref'}` };
        if (isZero(remoteSha)) return { mode: 'full', why: `${remoteRef} is new there` };
        if (!knows(root, remoteSha)) return { mode: 'full', why: `the remote commit ${remoteSha.slice(0, 7)} is unknown here` };
        if (!knows(root, localSha)) return { mode: 'full', why: `the commit to push ${localSha.slice(0, 7)} is unknown here` };
        const green = lastGreen(root);
        const base = green && ancestor(root, green, remoteSha) ? green : remoteSha;
        const r = plan(root, { base, head: localSha });
        if (r.mode !== 'map') return { mode: 'full', why: `no usable map (${r.fallbackWhy || r.mode})` };
        if (r.doubt) return { mode: 'full', why: `the selector doubts: ${r.doubt}` };
        const all = discoverTests(root);
        if (!r.tests.length) return { mode: 'full', why: 'the selection is empty' };
        if (r.tests.length >= all.length) return { mode: 'full', why: 'every test is selected anyway' };
        const e2e = r.tests.filter((t) => t.startsWith('e2e/')).length;
        const allE2e = all.filter((t) => t.startsWith('e2e/')).length;
        return {
            mode: 'select', base, head: localSha, tests: r.tests,
            say: `${e2e} e2e file(s) of ${allE2e} (the units: all, npm test), base ${base.slice(0, 7)}${base === green ? ' (last green)' : ''}, ${r.changed.length} changed file(s)`,
        };
    } catch (e) {
        return { mode: 'full', why: `the selector stopped: ${String(e?.message ?? e).split('\n')[0]}` };
    }
}

export function parseRefs(text) {
    return String(text).split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 4)
        .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    let r;
    try { r = prepushPlan(ROOT, parseRefs(readFileSync(0, 'utf8'))); } catch (e) { r = { mode: 'full', why: `the selector stopped: ${e?.message ?? e}` }; }
    console.log(r.mode === 'select' ? [`select\t${r.say}`, ...r.tests].join('\n') : `full\t${r.why}`);
}
