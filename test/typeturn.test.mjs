/* ONE LINE AT A TIME INTO A TERMINAL, WHOEVER TYPES IT (#665): talk's line and its Enter 200 ms later, Docket's
   line in between -- sent as one line, the Enter later into what came next. In one turn, nothing falls between. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inTurn } from '../server/typeturn.mjs';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('a line typed while another waits for its Enter goes after that Enter, never between', async () => {
    const keys = [];
    /* talk.mjs: the line, then its Enter a moment later. */
    const talk = inTurn('helper', async () => { keys.push('invitation'); await pause(40); keys.push('Enter'); return true; });
    /* wakeups.mjs: Docket's line, asked for meanwhile. */
    await pause(5);
    const docket = inTurn('helper', async () => { keys.push('docket+Enter'); return true; });
    assert.deepEqual(await Promise.all([talk, docket]), [true, true]);
    assert.deepEqual(keys, ['invitation', 'Enter', 'docket+Enter']);
});

test('a line that failed does not hold the next; another conversation never waits for this one', async () => {
    const keys = [];
    const failed = inTurn('a', async () => { await pause(20); throw new Error('exit 1'); });
    const next = inTurn('a', async () => { keys.push('a: next'); return 'typed'; });
    const other = inTurn('b', async () => { keys.push('b'); return 'typed'; });
    await assert.rejects(failed, /exit 1/);
    assert.equal(await next, 'typed');
    assert.equal(await other, 'typed');
    assert.deepEqual(keys, ['b', 'a: next']);
});

test('the three parts that type into a terminal take its turn: talk, wake-ups, the answerer', () => {
    for (const file of ['talk.mjs', 'wakeups.mjs', 'answerer.mjs']) {
        const src = readFileSync(new URL(`../server/${file}`, import.meta.url), 'utf8');
        assert.match(src, /import \{ inTurn \} from '\.\/typeturn\.mjs';/, file);
        assert.match(src, /inTurn\(name, /, file);
    }
});
