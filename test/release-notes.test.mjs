import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { releaseNotes } from '../tools/release-notes.mjs';

const list = [
    { version: '1.2.0', fr: ['Un'], en: ['First thing.', 'Second `thing` with "quotes" & $HOME and \\ backslash.'] },
    { version: '1.1.0', fr: ['x'], en: [] },
];

test('a version in whats-new: its English bullets, one per line', () => {
    assert.equal(releaseNotes('1.2.0', list), '- First thing.\n- Second `thing` with "quotes" & $HOME and \\ backslash.\n');
});

test('a version that is not there, or has no English bullet: one neutral line with the npm link', () => {
    for (const v of ['9.9.9', '1.1.0']) {
        assert.equal(releaseNotes(v, list), `Release ${v}\n\nhttps://www.npmjs.com/package/clavarium/v/${v}\n`);
    }
});

test('the command line prints the notes from a file, special characters intact', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rn-')), 'w.json');
    writeFileSync(file, JSON.stringify(list));
    const out = execFileSync('node', ['tools/release-notes.mjs', '1.2.0', file], { encoding: 'utf8' });
    assert.equal(out, releaseNotes('1.2.0', list));
});
