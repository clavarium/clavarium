/* page_events with a long wait (pages.mjs waitEvents, pagetools.mjs): answers when an event arrives or at the end of the wait
   (25 seconds at most); a ceiling of waits at once per conversation; no timer left behind when the wait ends, the conversation
   goes, the frame is taken off, the page is deleted or the registry closes. Real timers, waits of a few hundredths of a second. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pages } from '../server/pages.mjs';
import { TOUCH_LIMITS } from '../server/pagetemplates.mjs';
import { PAGE_TOOLS, pagesConnector, toolResult } from '../server/pagetools.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* The page's own save timer is put out first, so that only the waits' timers are counted. */
const timeouts = (pages) => { pages.flush(); return process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length; };
function bench() {
    const gone = new Set();
    const pages = new Pages({ exists: (c) => !gone.has(c), authOf: () => 'me' });
    const { page } = pages.create({ template: 'tabs', access: 'account' });
    pages.attach(page.id, 'one'); pages.attach(page.id, 'two');
    const { session } = pages.open(page.id, { request: {} });
    pages.flush();
    return { pages, page, session, gone };
}

test('the ceilings are the ones asked: 25 seconds, a few waits at once', () => {
    assert.equal(TOUCH_LIMITS.waitMaxS, 25);
    assert.ok(TOUCH_LIMITS.waitsPerConversation >= 1 && TOUCH_LIMITS.waitsPerConversation <= 4);
    const schema = PAGE_TOOLS.find((t) => t.name === 'page_events').inputSchema.properties.wait;
    assert.equal(schema.type, 'number');
    assert.match(schema.description, /25/);
});

test('a wait answers as soon as an event arrives, and the answer is the events since', async () => {
    const { pages, page, session } = bench();
    const first = pages.events('one', page.id, 0);
    const t0 = Date.now();
    const waiting = pages.waitEvents('one', page.id, first.rev, 20);
    await sleep(30);
    pages.screenEvent(page.id, { kind: 'press', tab: 'f1', id: 'go' }, session);
    const r = await waiting;
    assert.ok(Date.now() - t0 < 1000, 'answered by the event, not by the end of the wait');
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.events.map((e) => [e.kind, e.id]), [['press', 'go']]);
    assert.ok(r.rev >= first.rev);
    assert.deepEqual(pages.events('one', page.id, r.rev).events, [], 'no duplicate: the rev it gave is past the event');
    assert.equal(pages.waiters(), 0);
});

test('events already there are given at once, without waiting', async () => {
    const { pages, page } = bench();
    const t0 = Date.now();
    const r = await pages.waitEvents('one', page.id, 0, 20);
    assert.ok(Date.now() - t0 < 500);
    assert.ok(r.events.length >= 1, 'the tabs attached are events');
});

test('nothing happens: the answer comes at the end of the wait, empty, with the same rev', async () => {
    const { pages, page } = bench();
    const { rev } = pages.events('one', page.id, 0);
    const t0 = Date.now();
    const r = await pages.waitEvents('one', page.id, rev, 0.15);
    const took = Date.now() - t0;
    assert.ok(took >= 120 && took < 800, `took ${took}`);
    assert.deepEqual([r.status, r.events, r.rev], ['ok', [], rev]);
    assert.equal(pages.waiters(), 0);
});

test('an event for another frame does not answer this wait', async () => {
    const { pages, page, session } = bench();
    const { rev } = pages.events('one', page.id, 0);
    const waiting = pages.waitEvents('one', page.id, rev, 0.2);
    pages.screenEvent(page.id, { kind: 'press', tab: 'f2', id: 'other' }, session);
    const r = await waiting;
    assert.deepEqual(r.events, []);
});

test('the wait is capped at 25 seconds, and a number that is not one means no wait', async () => {
    const { pages, page } = bench();
    const { rev } = pages.events('one', page.id, 0);
    const before = timeouts(pages);
    const long = pages.waitEvents('one', page.id, rev, 9999);
    assert.equal(pages.waiters(), 1);
    const stamp = pages.nextWaitEnd();
    assert.ok(stamp <= Date.now() + 25_000 + 50 && stamp > Date.now() + 24_000, `ends in ${stamp - Date.now()} ms`);
    pages.close();
    await long;
    assert.equal(timeouts(pages) <= before, true);
    for (const bad of [undefined, null, 'x', -3, 0, NaN]) {
        const t0 = Date.now();
        const r = await pages.waitEvents('one', page.id, rev, bad);
        assert.ok(Date.now() - t0 < 200, `no wait for ${String(bad)}`);
        assert.equal(r.status, 'ok');
    }
});

test('a ceiling of waits at once per conversation: the next is answered limite at once', async () => {
    const { pages, page } = bench();
    const { rev } = pages.events('one', page.id, 0);
    const held = Array.from({ length: TOUCH_LIMITS.waitsPerConversation }, () => pages.waitEvents('one', page.id, rev, 5));
    const t0 = Date.now();
    const over = await pages.waitEvents('one', page.id, rev, 5);
    assert.ok(Date.now() - t0 < 200);
    assert.equal(over.status, 'limited');
    assert.match(over.reason, /wait/);
    assert.deepEqual(over.events, []);
    const other = pages.waitEvents('two', page.id, rev, 0.05);
    assert.equal((await other).status, 'ok', 'another conversation has its own places');
    assert.equal(pages.waiters(), TOUCH_LIMITS.waitsPerConversation);
    pages.close();
    await Promise.all(held);
});

test('no timer is left: the end of a wait, a conversation deleted, a frame taken off, a page deleted, the registry closed', async () => {
    const { pages, page, gone } = bench();
    const { rev } = pages.events('one', page.id, 0);
    const base = timeouts(pages);
    await pages.waitEvents('one', page.id, rev, 0.05);
    assert.equal(timeouts(pages), base, 'after its end');

    const a = pages.waitEvents('one', page.id, rev, 20);
    const b = pages.waitEvents('two', page.id, rev, 20);
    assert.equal(timeouts(pages), base + 2);
    gone.add('one'); pages.sweep();
    assert.equal((await a).status, 'refused', 'the conversation is gone: its wait is answered, not left');
    assert.equal(timeouts(pages), base + 1);
    pages.detach(page.id, 'two');
    assert.equal((await b).status, 'refused');
    assert.equal(timeouts(pages), base, 'a frame taken off');

    const other = pages.create({ template: 'full', access: 'account' });
    pages.attach(other.page.id, 'three');
    const c = pages.waitEvents('three', other.page.id, pages.events('three', other.page.id, 0).rev, 20);
    pages.remove(other.page.id);
    assert.equal((await c).status, 'refused');
    assert.equal(pages.waiters(), 0);

    const d = pages.waitEvents('two', pages.create({ template: 'full', access: 'account' }).page.id, 0, 20);
    assert.equal((await d).status, 'refused', 'not on that page');
    const nobody = pages.create({ template: 'full', access: 'account' });
    pages.attach(nobody.page.id, 'four');
    const e = pages.waitEvents('four', nobody.page.id, 99999, 20);
    pages.close();
    assert.equal((await e).status, 'refused');
    pages.flush();
    assert.equal(timeouts(pages), base);
    assert.equal(pages.waiters(), 0);
});

test('the tool: page_events takes wait, and the connector answers it as any call', async () => {
    const { pages, page, session } = bench();
    const connector = pagesConnector(() => pages);
    const call = async (conversation, args) => JSON.parse((await connector.run('mcp.call', {}, { tool: 'page_events', arguments: args }, { agent: `conversation:${conversation}` })).content[0].text);
    const { rev } = await call('one', { page: page.id });
    const waiting = call('one', { page: page.id, since: rev, wait: 20 });
    await sleep(20);
    pages.screenEvent(page.id, { kind: 'press', tab: 'f1', id: 'go' }, session);
    assert.deepEqual((await waiting).events.map((e) => e.id), ['go']);
    assert.ok(toolResult(pages, 'one', 'page_events', { page: page.id, since: 0 }).events, 'without wait it stays a plain answer, not a promise');
    assert.equal((await call('one', { page: page.id, since: rev + 100, wait: 0.05 })).events.length, 0);
});
