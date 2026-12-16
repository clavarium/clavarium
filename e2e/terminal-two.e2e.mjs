/* ITS TERMINAL WITH TWO SCREENS AND A NETWORK THAT BLINKS (16-12, the owner's tablet: « This is for administrators.
   Its terminal does not come… », too often): an administrator and a member at the same terminal; the member's
   network goes away and comes back, then its terminal is repaired from its page -- the administrator's screen is
   never cut, the member's comes back by itself, and nobody is told « for administrators ». */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';

test('two screens, one network blinks and one asks a repair: the other is never cut; the member back, never told « for administrators »', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const desk = await b.person({ as: OWNER });
    await desk.create('shared-term', 'Shell', { chat: false });
    assert.equal((await desk.api('/api/operators/dad%40example.com/give', { conversation: 'shared-term', chat: 'write', terminal: true, confirm: true })).status, 200);
    const dad = await b.person({ as: DAD, phone: true, at: '/?c=shared-term' });
    await dad.until('the member is live', async () => (await dad.state()) === 'live', 30_000);
    const refused = [];
    dad.page.on('response', (r) => { const path = new URL(r.url()).pathname; if (r.status() === 403 && /^\/api\/conversations\//.test(path)) refused.push(path); });
    const never = async (who) => assert.doesNotMatch(await who.page.locator('#notice-text').innerText().catch(() => ''), /administrators/i);
    await dad.type('echo one-from-dad');
    await desk.sees('one-from-dad');
    /* Its network goes away a few seconds, and comes back. */
    await dad.page.context().setOffline(true);
    await desk.type('echo while-dad-is-away');
    await desk.sees('while-dad-is-away');
    await new Promise((r) => setTimeout(r, 4000));
    await dad.page.context().setOffline(false);
    await dad.until('the member back, by itself', async () => (await dad.state()) === 'live', 30_000);
    await desk.type('echo after-the-blink');
    await dad.sees('after-the-blink');
    await never(dad);
    /* Its page asks a repair (what it does when its terminal does not come): the desk is carried, never cut. */
    assert.equal((await dad.api('/api/conversations/shared-term/terminal/repair', {})).status, 200);
    await desk.type('echo desk-after-repair');
    await desk.sees('desk-after-repair');
    await dad.sees('desk-after-repair');
    await dad.type('echo dad-after-repair');
    await desk.sees('dad-after-repair');
    assert.equal(await desk.state(), 'live', 'the desk was never cut');
    await never(dad); await never(desk);
    assert.deepEqual(refused, [], 'nothing refused to the member');
    assert.deepEqual(dad.errors, []);
});
