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
 * Three more checks keep the rest of the rules from drifting (each is a pure function, tested in test/check-rules.test.mjs):
 *
 *   - the language rule is written once, in CONVENTIONS §1, and nowhere else (a second wording drifts into a contradiction);
 *   - VERSIONING.md is the same file in every project of the family: the neighbouring repositories' copies (sibling
 *     folders, optional: none beside a lone clone) must equal this one;
 *   - the commits of this branch since origin/next: a noreply author address and no co-author trailer at all, whatever its
 *     address (tools/check-ai-names.mjs lets a trailer through when its address is a noreply one; section 3 does not).
 *
 * It does not look for copied sentences (a paraphrase escapes it, a quotation is sometimes right). Run by
 * `npm run check`, and by hand: `node tools/check-rules.mjs`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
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

/* THE LANGUAGE RULE IS WRITTEN ONCE (CONVENTIONS §1). Another document may point to it, never say it again: the second
   wording ("in French in our notes") contradicted the first. Only the rule documents and the personas are read. */
const LANGUAGE_SAID = /English by default|in French in our notes/i;
export function languageRuleProblems(files) {
    const problems = [];
    for (const { path, text } of files) {
        if (path === 'CONVENTIONS.md' || !(RULE_DOCUMENTS.has(path) || /^personas\/.*\.md$/.test(path))) continue;
        text.split('\n').forEach((line, i) => {
            if (LANGUAGE_SAID.test(line)) problems.push(`${path}:${i + 1}: the language rule is written once, in CONVENTIONS §1; point to it instead of saying it again`);
        });
    }
    return problems;
}

/* VERSIONING.md is copied, identical, into the projects of the family. copies: [{ name, text }]. */
export function copiesProblems(source, copies) {
    const problems = copies.filter((c) => c.text !== source).map((c) => `${c.name}/VERSIONING.md differs from VERSIONING.md of this repository: copy the one into the other, they are one file`);
    return { problems, compared: copies.length };
}

/* The copies of VERSIONING.md beside this repository: the sibling folders named in tools/rules-sections.json
   ("versioningCopies"), the clones of the family, when they are there. A folder is named, never discovered: any
   neighbouring folder (an old clone, a scratch copy) would otherwise count. The relative path: no machine's layout is
   assumed; a clone alone has no neighbour, and nothing is compared (the test then says so). */
export function siblingCopies(root = new URL('..', import.meta.url).pathname, names = declaredCopies()) {
    const parent = new URL('..', `file://${root}`).pathname;
    const own = basename(root.replace(/\/$/, ''));
    const out = [];
    for (const name of names) {
        const file = `${parent}${name}/VERSIONING.md`;
        if (name !== own && existsSync(file)) out.push({ name, text: readFileSync(file, 'utf8') });
    }
    return out;
}
export function declaredCopies(root = new URL('..', import.meta.url).pathname) {
    return JSON.parse(readFileSync(`${root}tools/rules-sections.json`, 'utf8')).versioningCopies ?? [];
}

/* THE COMMITS OF THIS BRANCH. log: git log --format='%ae%x01%B%x02', one record per commit. The rule, exactly: the author
   address is a GitHub noreply one, and no body line begins "Co-Authored-By:", whatever its address. */
export function commitProblems(log) {
    const problems = [];
    for (const record of String(log).split('\u0002')) {
        if (!record.trim()) continue;
        const [email, ...rest] = record.trim().split('\u0001');
        const body = rest.join('\u0001');
        const subject = body.split('\n')[0].slice(0, 60);
        if (!/@users\.noreply\.github\.com$/i.test(email)) problems.push(`commit "${subject}": its author address is not a GitHub noreply one`);
        if (/^\s*Co-Authored-By:/im.test(body)) problems.push(`commit "${subject}": it carries a co-author trailer (CONVENTIONS §3: none, whatever its address)`);
    }
    return problems;
}

/* Commits since origin/next; null when there is no such ref to compare with. */
export function checkCommits(root = new URL('..', import.meta.url).pathname) {
    try {
        const log = execFileSync('git', ['log', '--format=%ae%x01%B%x02', 'origin/next..HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 });
        return commitProblems(log);
    } catch { return null; }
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
    const checked = files.filter((f) => f.path !== 'tools/check-rules.mjs' && !f.path.startsWith('test/check-rules'));
    return [...rulesProblems(conventions, stable, checked), ...languageRuleProblems(checked)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const problems = checkRepository();
    const copies = siblingCopies();
    problems.push(...copiesProblems(readFileSync(new URL('../VERSIONING.md', import.meta.url), 'utf8'), copies).problems);
    problems.push(...(checkCommits() ?? []));
    for (const p of problems) console.error(p);
    if (problems.length) { console.error(`\n${problems.length} problem(s) with the rules' numbers or pointers.`); process.exit(1); }
    console.log(`rules: sections hold still, every pointer lands; ${copies.length} neighbouring VERSIONING.md compared${copies.length ? '' : ' (none beside this clone: not compared)'}`);
}
