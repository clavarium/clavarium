/* VERSIONING.md IS COPIED, IDENTICAL, INTO EVERY PROJECT OF THE FAMILY, and nothing else kept the copies in step.
   This compares this repository's file with the one of each neighbouring repository (a sibling folder that has one).
   Neighbours are optional: a clone alone has none, and the test is then skipped, with the reason written. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siblingCopies, copiesProblems } from '../tools/check-rules.mjs';
import { readFileSync } from 'node:fs';

test('every neighbouring copy of VERSIONING.md is identical to this one', (t) => {
    const copies = siblingCopies();
    if (!copies.length) { t.skip('no neighbouring repository with a VERSIONING.md beside this one (a lone clone): the copies were not compared'); return; }
    const source = readFileSync(new URL('../VERSIONING.md', import.meta.url), 'utf8');
    const { problems, compared } = copiesProblems(source, copies);
    assert.equal(compared, copies.length);
    assert.deepEqual(problems, []);
});

test('the neighbours are the named folders beside this one that hold the file: this very folder, one without the file, one absent and one not named are not', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const parent = mkdtempSync(join(tmpdir(), 'siblings-'));
    const make = (name, { file }) => {
        mkdirSync(join(parent, name));
        if (file) writeFileSync(join(parent, name, 'VERSIONING.md'), 'v\n');
    };
    make('me', { file: true });
    make('tool-a', { file: true });
    make('no-file', { file: false });
    make('not-named', { file: true });
    assert.deepEqual(siblingCopies(`${parent}/me/`, ['me', 'tool-a', 'no-file', 'absent']).map((c) => c.name), ['tool-a']);
});
