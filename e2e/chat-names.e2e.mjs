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

/* 27-12 night run, the first red of it: the page learns who looks from /api/me; the thread was drawn before that
   answer, so for a moment the viewer's own name stood above their own words (named "where several people wrote").
   Here /api/me answers late: at no moment may the member's own name be on the screen. */
test('who looks is known before the thread is drawn: the member never sees its own name, even for a moment', { skip: SKIP }, async (t) => {
    const b = await bench(t, { operators: [OWNER, DAD], members: [DAD] });
    const me = await b.person({ as: OWNER });
    await me.create('main-dad');
    assert.equal((await me.api('/api/operators/dad%40example.com/give', { conversation: 'main-dad', chat: 'write' })).status, 200);
    await me.api('/api/conversations/main-dad/talk', { on: true });
    const dad = await b.person({ as: DAD });
    const talk = (who, text) => who.page.evaluate(async (words) => (await fetch('/api/conversations/main-dad/talk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: words }) })).status, text);
    assert.equal(await talk(dad, 'Hello from dad'), 201);
    assert.equal(await talk(me, 'Hello from the owner'), 201);
    await dad.page.context().route('**/api/me', async (route) => { await new Promise((r) => setTimeout(r, 2500)); try { await route.continue(); } catch { /* page closing */ } });
    await dad.page.context().addInitScript(() => {
        window.__names = new Set();
        const note = () => document.querySelectorAll('.parley-said[data-from="person"] .parley-who-person').forEach((n) => window.__names.add(n.textContent.trim()));
        new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await dad.page.goto(`${b.origin}/?c=main-dad`);
    await dad.until('both messages', async () => /Hello from dad/.test(await dad.page.evaluate(() => document.body.innerText)), 20_000);
    await dad.until('the other\'s name', async () => (await dad.page.evaluate(() => [...window.__names])).includes(OWNER), 20_000);
    await new Promise((r) => setTimeout(r, 3500));
    const seen = await dad.page.evaluate(() => [...window.__names]);
    assert.ok(!seen.includes(DAD), `${DAD} never sees its own name, not even for a moment: ${seen}`);
    assert.deepEqual(dad.errors, []);
});
