/* CONVENTIONS.md IS THE ONE SOURCE OF THE RULES: its numbers hold still and every pointer to them lands. These tests
   feed the check a small made-up rules file and made-up files; the last one runs it on this repository. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesProblems, sectionsOf, languageRuleProblems, copiesProblems, commitProblems, checkCommits } from '../tools/check-rules.mjs';

const conventions = '# Conventions\n\n## 1. Everything is in English\n\ntext\n\n## 2. Nothing identifies anyone\n\ntext\n\n## 4. A commit is cheap\n\ntext\n';
const stable = { 1: 'Everything is in English', 2: 'Nothing identifies anyone', 4: 'A commit is cheap' };

test('the sections are read with their number and title', () => {
    assert.deepEqual(sectionsOf(conventions), [{ n: 1, title: 'Everything is in English' }, { n: 2, title: 'Nothing identifies anyone' }, { n: 4, title: 'A commit is cheap' }]);
});

test('a sound rules file and sound pointers: no problem (a gap is a retired number, not a problem)', () => {
    const files = [{ path: 'TESTS.md', text: 'see `CONVENTIONS.md` §4 and §1' }, { path: 'server/a.mjs', text: '/* CONVENTIONS.md "Nothing identifies anyone" */' }];
    assert.deepEqual(rulesProblems(conventions, stable, files), []);
});

test('RED FIRST: a pointer to a section that does not exist fails', () => {
    const files = [{ path: 'AGENTS.md', text: 'the rule is in CONVENTIONS §9' }];
    const problems = rulesProblems(conventions, stable, files);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /AGENTS\.md:1: CONVENTIONS §9 does not exist/);
});

test('a bare section sign in a rules document is a pointer too; in other files it is not (it may be another document)', () => {
    assert.equal(rulesProblems(conventions, stable, [{ path: 'TESTS.md', text: 'x\nsee §7' }]).length, 1);
    assert.deepEqual(rulesProblems(conventions, stable, [{ path: 'server/w.mjs', text: '/* tuning, other-doc.md §7 */' }]), []);
});

test('a "rule N" or "section N" pointer is checked like a section sign', () => {
    assert.equal(rulesProblems(conventions, stable, [{ path: 'personas/x.md', text: '(CONVENTIONS rule 10)' }]).length, 1);
    assert.deepEqual(rulesProblems(conventions, stable, [{ path: 'personas/x.md', text: '(CONVENTIONS rule 2)' }]), []);
});

test('a quoted title that is no heading fails', () => {
    const problems = rulesProblems(conventions, stable, [{ path: 'server/b.mjs', text: 'CONVENTIONS.md "Access: ONE check"' }]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /no section titled "Access: ONE check"/);
});

test('a number used twice, or out of order, fails', () => {
    const twice = conventions + '\n## 2. Again\n';
    assert.ok(rulesProblems(twice, { ...stable }, []).some((p) => /twice|order/.test(p)));
});

test('a number renumbered, retitled or new without being declared as stable fails', () => {
    const renumbered = '## 1. Everything is in English\n\n## 3. Nothing identifies anyone\n\n## 4. A commit is cheap\n';
    assert.ok(rulesProblems(renumbered, stable, []).some((p) => /§3 is not declared|§2 .* is gone/.test(p)));
    const dropped = '## 1. Everything is in English\n\n## 2. Nothing identifies anyone\n';
    assert.ok(rulesProblems(dropped, stable, []).some((p) => /§4 .* is gone/.test(p)));
    const retitled = conventions.replace('A commit is cheap', 'Something else');
    assert.ok(rulesProblems(retitled, stable, []).some((p) => /§4 is now titled/.test(p)));
});

test('this repository: the rules hold still and every pointer lands', async () => {
    const { checkRepository } = await import('../tools/check-rules.mjs');
    assert.deepEqual(checkRepository(), []);
    const commits = checkCommits();   // null: no origin/next here to compare with, nothing to say
    if (commits) assert.deepEqual(commits, []);
});

test('RED FIRST: the language rule is written once, in CONVENTIONS; a second statement of it fails', () => {
    const ok = [{ path: 'CONVENTIONS.md', text: 'English by default' }, { path: 'personas/README.md', text: 'Language: CONVENTIONS §1.' }, { path: 'ROADMAP.md', text: 'English by default, a feature' }];
    assert.deepEqual(languageRuleProblems(ok), []);
    const twice = [{ path: 'personas/README.md', text: 'x\n- the product itself is in English by default.' }, { path: 'personas/site/README.md', text: 'the panel answers in French in our notes' }, { path: 'TESTS.md', text: 'English by default' }];
    const problems = languageRuleProblems(twice);
    assert.equal(problems.length, 3);
    assert.match(problems[0], /personas\/README\.md:2: .*CONVENTIONS §1/);
});

test('RED FIRST: a copy of VERSIONING.md that differs from the source fails; none found is a reason, not a pass', () => {
    assert.deepEqual(copiesProblems('a\n', [{ name: 'tool-a', text: 'a\n' }]), { problems: [], compared: 1 });
    const r = copiesProblems('a\n', [{ name: 'tool-a', text: 'a\n' }, { name: 'tool-b', text: 'b\n' }]);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /tool-b\/VERSIONING\.md differs from VERSIONING\.md of this repository/);
    assert.deepEqual(copiesProblems('a\n', []), { problems: [], compared: 0 });
});

test('RED FIRST: a commit is by a noreply address and has no co-author trailer at all, whatever its address', () => {
    const sep = '\u0001';
    const log = (author, body) => `${author}${sep}${body}\u0002`;
    assert.deepEqual(commitProblems(log('1+me@users.noreply.github.com', 'a change\n\nwhy it matters\n')), []);
    const trailer = commitProblems(log('1+me@users.noreply.github.com', 'a change\n\nCo-Authored-By: Somebody <2+x@users.noreply.github.com>\n'));
    assert.equal(trailer.length, 1);
    assert.match(trailer[0], /co-author trailer/);
    const author = commitProblems(log('me@example.com', 'a change\n'));
    assert.equal(author.length, 1);
    assert.match(author[0], /noreply/);
});
