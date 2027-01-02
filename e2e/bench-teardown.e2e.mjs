/* THE BENCH IS TAKEN DOWN ONLY WHEN ITS MACHINES HAVE SETTLED: a conversation whose machine is still starting when a test ends
   (a slow computer: the start outlasts the test) used to write its steps in the server's folder after the folder was removed
   (ENOENT on conversations.json.tmp, "generated asynchronous activity after the test ended"). The start is made slow here
   (launchSeconds) so that it always outlasts the test, whatever the load. */
import { test } from 'node:test';
import { SKIP } from './bench.mjs';
import { pageBench } from './pagebench.mjs';

test('a test that ends while a conversation is still starting leaves no write behind in the removed folder', { skip: SKIP }, async (t) => {
    const b = await pageBench(t, { launchSeconds: '4' });
    await b.conversation('slow-start');
});
