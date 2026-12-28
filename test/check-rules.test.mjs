/* CONVENTIONS.md IS THE ONE SOURCE OF THE RULES: its numbers hold still and every pointer to them lands. These tests
   feed the check a small made-up rules file and made-up files; the last one runs it on this repository. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesProblems, sectionsOf } from '../tools/check-rules.mjs';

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
});
