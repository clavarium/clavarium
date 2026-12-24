import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

test('two tools work together: one leaves a request in a folder they share, the other is told and gets to it', { skip: SKIP }, async (t) => {
    const b = await bench(t, { arrivalEveryMs: 300 });
    const me = await b.person();
    /* Its chat off: a wake-up is typed in its terminal (with its chat on, now the default, it goes to its docket). */
    await me.create('painter', 'Other tool', { chat: false });
    await me.create('writer');
    await me.api('/api/resources', { name: 'handoff' });
    await me.api('/api/conversations/writer/resources', { resource: 'handoff', access: 'write' });
    await me.api('/api/conversations/painter/resources', { resource: 'handoff', access: 'write' });
    /* The owner sets it on the one that must be woken, in "This conversation". */
    await me.page.goto(`${b.origin}/?c=painter`);
    await me.until('painter is shown', async () => (await me.state()) === 'live' && (await me.page.locator('#name').innerText()) === 'painter');
    await me.page.locator('#folders').click();
    await me.chapter('wakeups');
    await me.page.locator('#wakeups-new-box summary').click();
    /* Nothing to type: refused, and said. */
    await me.page.locator('#wakeups-new button[type=submit]').click();
    await me.until('it is refused', async () => /Write what is typed/.test(await me.page.locator('#panel-error').innerText().catch(() => '')));
    await me.page.selectOption('#wakeup-resource', 'handoff');
    /* The tool here is a shell: what is typed to it is run, which shows it arrived. */
    await me.page.fill('#wakeup-quiet', '1');
    await me.page.fill('#wakeup-message', 'echo "told of: {files}"');
    await me.page.locator('#wakeups-new button[type=submit]').click();
    await me.until('it is listed', async () => /When something new arrives in handoff, still for 1 s/.test(await me.page.locator('#wakeups-rows').innerText()));
    assert.match(await me.page.locator('#wakeups-rows .wakeup-last').innerText(), /Not yet/);
    await me.page.goBack();
    assert.match(await me.page.locator('#items .item[aria-current=true]').innerText(), /1 wake-up/);
    /* The other tool leaves its request. Nobody touches the painter. */
    await me.page.goto(`${b.origin}/?c=writer`);
    await me.until('writer is shown', async () => (await me.state()) === 'live' && (await me.page.locator('#name').innerText()) === 'writer');
    await me.type('echo "a banner, 1200x400" > ../resources/handoff/need-a-banner.md; echo left');
    await me.sees('\nleft');
    const woken = async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'painter').wakeups.items[0].last;
    /* a folder is looked through every 30 s (wakeups.mjs ARRIVAL_EVERY_MS), here every 0.3 s (arrivalEveryMs): then still 1 s */
    await me.until('the painter was told', async () => (await woken())?.ok === true, 80_000);
    assert.equal((await woken()).what, 'Typed: echo "told of: need-a-banner.md"');
    await me.page.goto(`${b.origin}/?c=painter`);
    await me.sees('\ntold of: need-a-banner.md', 30_000);
    /* By the clock is always a cron line: the usual choices write it, in sight. */
    await me.page.locator('#folders').click();
    await me.chapter('wakeups');
    await me.page.locator('#wakeups-new-box summary').click();
    await me.page.selectOption('#wakeup-kind', 'cron');
    assert.equal(await me.page.inputValue('#wakeup-line'), '0 * * * *');
    await me.page.selectOption('#wakeup-often', 'weekdays');
    await me.page.fill('#wakeup-at', '06:45');
    assert.equal(await me.page.inputValue('#wakeup-line'), '45 6 * * 1-5');
    await me.page.fill('#wakeup-line', '0 8 1 * *');
    assert.equal(await me.page.inputValue('#wakeup-often'), 'custom', 'written by hand: it says so');
    await me.page.fill('#wakeup-message', 'echo monthly');
    await me.page.locator('#wakeups-new button[type=submit]').click();
    await me.until('it is listed', async () => /By the clock: 0 8 1 \* \*/.test(await me.page.locator('#wakeups-rows').innerText()));
    await me.page.goBack();
    /* A call from outside: its address is shown once, and calling it wakes the tool. No account is needed: the address is the right. */
    await me.page.locator('#folders').click();
    await me.chapter('wakeups');
    await me.page.locator('#wakeups-new-box summary').click();
    await me.page.selectOption('#wakeup-kind', 'call');
    await me.page.fill('#wakeup-message', 'echo "called with: {text}"');
    await me.page.locator('#wakeups-new button[type=submit]').click();
    await me.until('its address is shown', async () => /\/c\/wake\/[0-9a-f]{48}$/.test(await me.page.inputValue('#wakeup-address')));
    const address = await me.page.inputValue('#wakeup-address');
    await me.page.locator('#wakeup-address-done').click();
    assert.equal(await me.page.inputValue('#wakeup-address'), '');
    await me.page.goBack();
    const outside = await b.browser.newContext();
    const called = await outside.request.post(address, { data: 'order 12' });
    assert.equal(called.status(), 202); assert.deepEqual(await called.json(), { woken: true, why: 'typed' });
    assert.equal((await outside.request.post(address.replace(/.$/, (c) => (c === '0' ? '1' : '0')), { data: 'x' })).status(), 404);
    assert.equal((await outside.request.get(address)).status(), 405);
    await outside.close();
    await me.sees('\ncalled with: order 12', 30_000);
    /* Turned off: the next arrival wakes nobody. */
    await me.page.locator('#folders').click();
    await me.chapter('wakeups');
    await me.until('its last time is said', async () => /Last: .*Typed: echo/.test(await me.page.locator('#wakeups-rows .wakeup-last').first().innerText()));
    await me.page.locator('#wakeups-rows .wakeup .parley-switch').first().click();
    await me.until('it is off', async () => (await me.api('/api/conversations')).body.find((c) => c.name === 'painter').wakeups.items[0].on === false);
    await me.page.goBack();
    await me.type('echo "another" > ../resources/handoff/second.md; sleep 3; echo quiet');
    await me.sees('\nquiet', 30_000);
    assert.equal((await me.screen()).includes('told of: second.md'), false);
    assert.deepEqual(me.errors, []);
});
