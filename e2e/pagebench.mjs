/* THE INTERACTIVE DISPLAY ON THE BENCH: the real server (pages on), a screen that is a headless browser, and conversations that
 * are tool calls: the connector of pagetools.mjs is called as Tether calls it (ctx.agent = conversation:<name>).
 * Shared by page-remote.e2e.mjs and page-hostile.e2e.mjs. */
import { bench, wait } from './bench.mjs';
import { pagesConnector, PAGE_TARGET } from '../server/pagetools.mjs';

export async function pageBench(t, options = {}) {
    const b = await bench(t, { ...options });
    const pages = b.server.pages;
    const connector = pagesConnector(() => pages);
    const call = async (method, path, body) => {
        const r = await fetch(b.origin + path, { method, headers: { origin: b.origin, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => null) };
    };
    /* One tool call of a conversation, as its AI would make it. */
    const tool = async (conversation, name, args = {}) => {
        const out = await connector.run('mcp.call', PAGE_TARGET, { tool: name, arguments: args }, { agent: `conversation:${conversation}` });
        return JSON.parse(out.content[0].text);
    };
    /* A send, tried again when the 2-second ceiling answers `limite` (a test is quicker than an AI). */
    const send = async (conversation, args) => {
        for (let i = 0; i < 4; i++) {
            const r = await tool(conversation, 'page_send', args);
            if (r.status !== 'limited' || !/every 2 seconds/.test(r.reason)) return r;
            await wait(2100);
        }
        return tool(conversation, 'page_send', args);
    };
    const conversation = async (name) => {
        const r = await call('POST', '/api/conversations', { name, tool: 'shell' });
        if (r.status !== 201) throw new Error(`conversation ${name}: ${r.status}`);
        return name;
    };
    const erase = (name) => call('POST', `/api/conversations/${name}/archive`, {});
    const makePage = async ({ template = 'full', style = 'sober', access = 'none', title, on = [] } = {}) => {
        const r = await call('POST', '/api/pages', { template, style, access, title, share: access !== 'account' });
        if (r.status !== 200) throw new Error(`page: ${r.status} ${JSON.stringify(r.body)}`);
        const id = r.body.page.id;
        for (const name of on) {
            const a = await call('POST', `/api/pages/${id}/attach`, { conversation: name, share: access !== 'account' });
            if (a.status !== 200) throw new Error(`attach ${name}: ${a.status} ${JSON.stringify(a.body)}`);
        }
        return { id, code: r.body.code, url: `${b.origin}/c/page/${id}` };
    };
    /* A screen: a browser window of its own (touch on: a wall tablet). Its websockets are kept to be cut by a test. */
    const screen = async ({ width = 1100, height = 800, touch = true } = {}) => {
        const context = await b.browser.newContext({ viewport: { width, height }, hasTouch: touch });
        await context.addInitScript(() => {
            const Real = window.WebSocket;
            window.__sockets = [];
            window.WebSocket = class extends Real { constructor(...a) { super(...a); window.__sockets.push(this); } };
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        const until = async (what, check, ms = 15_000) => {
            const end = Date.now() + ms;
            for (;;) { if (await check()) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await wait(100); }
        };
        return { context, page, errors, until };
    };
    return { ...b, pages, call, tool, send, conversation, erase, makePage, screen };
}
