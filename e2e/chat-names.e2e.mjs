/* NAMES AS SEEN BY WHOEVER LOOKS (16-12, the owner): an administrator writes in a member's conversation, the member
   writes too; each sees the other's name above the other's words, never its own. example.com only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bench, SKIP } from './bench.mjs';

const OWNER = 'owner@example.com'; const DAD = 'dad@example.com';

test('the administrator and the member each write: each sees only the other\'s name', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write' })).status, 200);
    await me.api('/api/conversations/main-dad/talk', { on: true });
    const dad = await b.person({ as: DAD, at: '/?c=main-dad' });
    const write = (who, text) => who.page.evaluate(async (words) => (await fetch('/api/conversations/main-dad/talk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: words }) })).status, text);
    assert.equal(await write(dad, 'Hello from dad'), 201);
    assert.equal(await write(me, 'Hello from the owner'), 201);
    await me.page.goto(`${b.origin}/?c=main-dad`);
    await dad.page.goto(`${b.origin}/?c=main-dad`);
    /* The name above each of the person's messages, as this viewer sees it. */
    const namesOf = (who) => who.page.evaluate(() => [...document.querySelectorAll('.parley-said[data-from="person"] .parley-who-person')].map((n) => n.textContent.trim()));
    const bubbles = (who) => who.page.evaluate(() => document.body.innerText);
    for (const [who, other, self] of [[me, DAD, OWNER], [dad, OWNER, DAD]]) {
        await who.until(`${self}: both messages`, async () => /Hello from dad/.test(await bubbles(who)) && /Hello from the owner/.test(await bubbles(who)), 20_000);
        await who.until(`${self}: the other's name`, async () => (await namesOf(who)).includes(other), 20_000);
        const names = await namesOf(who);
        assert.ok(!names.includes(self), `${self} never sees its own name: ${names}`);
        assert.doesNotMatch(await bubbles(who), /a member\]/, 'no mark in the words');
        assert.deepEqual(who.errors, []);
    }
});
