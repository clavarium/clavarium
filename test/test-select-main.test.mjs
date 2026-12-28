/* THE SELECTOR'S RUN ENDS (24-12): tools/test-select.mjs --run imports tools/test-map.mjs at its end, and that file
   imports tools/test-select.mjs back; a top-level « await main() » waits for itself there, Node leaves with
   « unsettled top-level await » (exit 13) and the summary of the run is never written. main() is started, not awaited. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('test-select.mjs does not wait for main() at the top level (a loop with test-map.mjs, exit 13)', () => {
    const source = readFileSync(new URL('../tools/test-select.mjs', import.meta.url), 'utf8');
    const mapSource = readFileSync(new URL('../tools/test-map.mjs', import.meta.url), 'utf8');
    assert.match(mapSource, /from '\.\/test-select\.mjs'/, 'the loop this test guards still exists');
    assert.doesNotMatch(source, /^\s*if \(.*\) await main\(\);/m, 'a top-level await of main() waits for test-map.mjs which waits for it');
    assert.match(source, /main\(\)\.catch\(/, 'main() is started, its failure shown and exit 1');
});
