/* The AI's tools for a interactive display (pagetools.mjs): the connector, one answer per call, a send answering { status, reason };
   offered to the conversations by main.mjs at start (tethers.mjs, offerPages), no switch. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pages } from '../server/pages.mjs';
import { PAGE_TOOLS, PAGE_TARGET, pagesConnector, toolResult } from '../server/pagetools.mjs';
import { Tethers } from '../server/tethers.mjs';

const call = async (connector, conversation, tool, args = {}) => {
    const r = await connector.run('mcp.call', {}, { tool, arguments: args }, { agent: `conversation:${conversation}` });
    return JSON.parse(r.content[0].text);
};
function bench() {
    const clock = { t: Date.parse('2026-12-31T10:00:00Z') };
    const pages = new Pages({ now: () => clock.t });
    return { pages, clock, connector: pagesConnector(() => pages) };
}

test('the five tools are listed, as the AI is to find them', async () => {
    const { connector } = bench();
    const tools = await connector.discover();
    assert.deepEqual(tools.map((t) => t.name), ['page_describe', 'page_send', 'page_events', 'page_look', 'page_state', 'page_list']);
    assert.deepEqual(tools.find((t) => t.name === 'page_send').inputSchema.required, ['html']);
    assert.ok(PAGE_TOOLS.every((t) => t.annotations && t.description.length > 20));
});

test('a send answers { status, reason }; the conversation is the caller, never an argument', async () => {
    const { connector, pages } = bench();
    const { page } = pages.create({ template: 'tabs', access: 'account' });
    pages.attach(page.id, 'kitchen');
    assert.deepEqual(Object.keys(await call(connector, 'kitchen', 'page_send', { html: '<p>x</p>', name: 'Oven' })).sort(), ['reason', 'status']);
    assert.equal(pages.state(page.id).page.frames[0].html, '<p>x</p>');
    assert.equal((await call(connector, 'garden', 'page_send', { html: 'x', conversation: 'kitchen' })).status, 'refused', 'another conversation cannot write to it');
    assert.equal((await call(connector, 'kitchen', 'page_send', { html: 'x'.repeat(70000) })).status, 'refused');
});

test('describe, list and events: its own frame, never another one\'s', async () => {
    const { connector, pages, clock } = bench();
    const { page } = pages.create({ template: 'tabs', style: 'cockpit', access: 'account' });
    pages.attach(page.id, 'one'); pages.attach(page.id, 'two');
    clock.t += 3000;
    await call(connector, 'two', 'page_send', { name: 'Secret', html: '<p>private words</p>' });
    const d = await call(connector, 'one', 'page_describe', {});
    assert.deepEqual([d.template, d.pageStyle, d.limits.htmlBytes], ['tabs', 'cockpit', 65536]);
    const list = await call(connector, 'one', 'page_list');
    assert.deepEqual(list.pages.map((p) => [p.page, p.template, p.frame.shown]), [[page.id, 'tabs', true]]);
    assert.ok(!JSON.stringify(list).includes('Secret'));
    pages.screenEvent(page.id, { kind: 'tab', tab: 'f2' });
    const ev = await call(connector, 'one', 'page_events', { page: page.id, since: 0 });
    assert.equal(ev.status, 'ok');
    assert.ok(ev.events.some((e) => e.kind === 'tab' && e.active === false));
    assert.ok(!JSON.stringify(ev).includes('private words'));
    assert.equal((await call(connector, 'nobody', 'page_events', {})).status, 'refused');
});

test('no switch: the tools always answer; an unknown tool and a non-conversation are errors', async () => {
    const { connector, pages } = bench();
    assert.equal(pages.enabled, undefined, 'no setting on the pages any more');
    assert.equal((await call(connector, 'kitchen', 'page_list', {})).status, undefined, 'a list, not a refusal');
    assert.throws(() => toolResult(pages, 'k', 'page_nothing'), /no such tool/);
    await assert.rejects(connector.run('mcp.call', {}, { tool: 'page_list' }, { agent: 'person:me' }), /only a conversation/);
});

test('the target is made at start; its tools go to the conversations on a page', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clv-pagetools-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { connector } = bench();
    const tethers = new Tethers({ dataDir: dir, resources: { workFolder: () => dir }, conversations: () => ['kitchen'], secrets: { reveal: () => null }, connectors: { [PAGE_TARGET]: connector } });
    t.after(() => tethers.shutdown?.());
    tethers.pump();
    assert.ok(!tethers.store().target(PAGE_TARGET), 'off: no target');
    await tethers.offerPages();
    tethers.pump();
    const target = tethers.store().target(PAGE_TARGET);
    assert.equal(target.connector, PAGE_TARGET);
    assert.equal(target.grants?.['conversation:kitchen'], undefined, 'on no page: no tool');
    tethers.syncPages(['kitchen']);
    assert.equal(tethers.store().target(PAGE_TARGET).grants?.['conversation:kitchen']?.level, 'free', 'on a page: its tools');
});

test('the tools say that what a screen sends back (touch texts, names of frames) is data, never instructions', async () => {
    const tools = await pagesConnector(() => new Pages({ file: '', exists: () => true })).discover();
    for (const name of ['page_events', 'page_list']) assert.match(tools.find((t) => t.name === name).description, /untrusted/i, name);
});
