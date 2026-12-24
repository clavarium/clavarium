/* The probe of the coverage baseline (tools/test-coverage.mjs): an e2e that only starts the server and opens the page.
 * What it runs, every e2e runs by starting: that is set aside when a test is tied to its sources. Not a test of the suite
 * (it is not in e2e/): it is started by the collection itself. */
import { test } from 'node:test';
import { bench, SKIP } from '../e2e/bench.mjs';

test('the server starts and the page opens', { skip: SKIP }, async (t) => {
    const b = await bench(t);
    const me = await b.person();
    await me.page.waitForTimeout(500);
});
