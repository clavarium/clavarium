/* THE RULES HAVE ONE SOURCE, AND ITS NUMBERS HOLD STILL.
 *
 * CONVENTIONS.md is the source of the rules of code and process; every other file points to it ("CONVENTIONS §9")
 * instead of copying it. A copy drifts without noise. A pointer that lands nowhere is worse: the rule seems kept and
 * is gone. So this checks, and only this:
 *
 *   - each `## N.` heading of CONVENTIONS.md is unique and the numbers go up;
 *   - each number is the one declared in tools/rules-sections.json, with its title (a renumbering fails, a new section
 *     is declared on purpose);
 *   - every pointer to a section lands on a section that exists: "CONVENTIONS §N", "CONVENTIONS rule N", and a bare
 *     "§N" in the documents that are about the rules; and a quoted title, CONVENTIONS.md "Title", names a real heading.
 *
 * It does not look for copied sentences (a paraphrase escapes it, a quotation is sometimes right). Run by
 * `npm run check`, and by hand: `node tools/check-rules.mjs`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* Documents whose bare "§N" points to CONVENTIONS.md (elsewhere a "§" may belong to another document). */
const RULE_DOCUMENTS = new Set(['CONVENTIONS.md', 'AGENTS.md', 'TESTS.md', 'VERSIONING.md', 'personas/README.md']);
const TEXT = /\.(md|mjs|js|json|sh|yml|html)$/;

export function sectionsOf(text) {
    return [...text.matchAll(/^## (\d+)\. (.+?)\s*$/gm)].map((m) => ({ n: Number(m[1]), title: m[2] }));
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

export function rulesProblems(conventions, stable, files) {
    const problems = [];
    const sections = sectionsOf(conventions);
    const have = new Map();
    let last = 0;
    for (const { n, title } of sections) {
        if (have.has(n)) problems.push(`CONVENTIONS.md: §${n} appears twice`);
        else if (n < last) problems.push(`CONVENTIONS.md: §${n} is out of order (after §${last})`);
        have.set(n, title);
        last = Math.max(last, n);
    }
    for (const [n, title] of have) {
        if (!(n in stable)) problems.push(`CONVENTIONS.md: §${n} is not declared in tools/rules-sections.json`);
        else if (stable[n] !== title) problems.push(`CONVENTIONS.md: §${n} is now titled "${title}", declared "${stable[n]}"; a number keeps its meaning`);
    }
    for (const n of Object.keys(stable)) if (!have.has(Number(n))) problems.push(`CONVENTIONS.md: §${n} ("${stable[n]}") is gone; a number is never reused, remove it from tools/rules-sections.json only if the section is retired on purpose`);

    const titles = [...have.values()].map((t) => t.toLowerCase());
    for (const { path, text } of files) {
        const pointers = [];
        for (const m of text.matchAll(/CONVENTIONS(?:\.md)?[`'"\s(]*(?:§|section |rule )\s*(\d+)/gi)) pointers.push({ n: Number(m[1]), at: m.index });
        if (RULE_DOCUMENTS.has(path)) for (const m of text.matchAll(/§\s*(\d+)(?:\s*(?:to|-|–)\s*§?\s*(\d+))?/g)) for (const x of [m[1], m[2]]) if (x) pointers.push({ n: Number(x), at: m.index });
        const seen = new Set();
        for (const { n, at } of pointers) {
            const key = `${n}@${lineOf(text, at)}`;
            if (seen.has(key) || have.has(n)) continue;
            seen.add(key);
            problems.push(`${path}:${lineOf(text, at)}: CONVENTIONS §${n} does not exist`);
        }
        for (const m of text.matchAll(/CONVENTIONS\.md\s+"([^"\n]+)"/g)) {
            if (!titles.some((t) => t.includes(m[1].toLowerCase()))) problems.push(`${path}:${lineOf(text, m.index)}: CONVENTIONS.md has no section titled "${m[1]}"`);
        }
    }
    return problems;
}

/* The rules file and the tracked text files of the repository this tool sits in. */
export function checkRepository(root = new URL('..', import.meta.url).pathname) {
    const list = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter((f) => f && TEXT.test(f));
    const files = [];
    for (const path of list) {
        try { files.push({ path, text: readFileSync(root + path, 'utf8') }); } catch { /* deleted in the working tree */ }
    }
    const conventions = readFileSync(`${root}CONVENTIONS.md`, 'utf8');
    const stable = JSON.parse(readFileSync(`${root}tools/rules-sections.json`, 'utf8')).sections;
    return rulesProblems(conventions, stable, files.filter((f) => f.path !== 'tools/check-rules.mjs' && !f.path.startsWith('test/check-rules')));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const problems = checkRepository();
    for (const p of problems) console.error(p);
    if (problems.length) { console.error(`\n${problems.length} problem(s) with the rules' numbers or pointers.`); process.exit(1); }
    console.log('rules: sections hold still, every pointer lands');
}
