/* TUTORIAL: YOUR LISTS, WITH YOUR AI (binders, the Eisenhower matrix). The person asks for their priorities; the
 * assistant answers with the list as a card; a tap opens it beside the chat, in its matrix; the assistant adds a
 * card and the list follows by itself. Made as a tutorial (18-12, the owner): its film, its slides, its page. */
import { join } from 'node:path';
import { tool } from '../stage.mjs';

const CONV = 'my-assistant';
/* Title, urgency, importance, effort, who carries it (me, or handed to the assistant). */
const CARDS = [
    ['Send the quarterly VAT return', 92, 88, 40, 'me'],
    ['Answer the bank about the loan', 80, 64, 20, 'me'],
    ['Plan the team offsite', 28, 82, 60, 'me'],
    ['Renew the domain names', 74, 28, 10, 'ai'],
    ['Tidy the shared drive', 18, 22, 50, 'ai'],
];

export default {
    name: 'binders',
    title: 'Your lists, with your AI',
    opening: 'Your lists, with your AI.',
    page: 'tutorials/binders.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    /* What a reader learns, and the tests that prove it still works this way: changed, the tutorial is made again. */
    tutorial: {
        lead: 'Binders are lists you keep with your AI: priorities, clients, batches. Ask for one in the chat; it opens beside it.',
        tests: ['e2e/list-window.e2e.mjs', 'test/chatdock.test.mjs', 'test/kit-guard.test.mjs'],
    },
    lines: [
        'Ask your assistant for a list.',
        'It answers with a card: the list, and how many cards it holds.',
        'One tap opens it beside the chat, in the Eisenhower matrix.',
        'Urgent and important at the top right: do it first.',
        'Ask for a change. The list follows by itself.',
        'Clavarium. Your lists, with your AI.',
    ],
    gaps: [0.6, 0.6, 0.6, 0.5, 0.6, 0.6],

    async seed(b, me, { bridge }) {
        const made = await me.api('/api/conversations', { title: 'My assistant', tool: 'claude-code' });
        if (made.status !== 201) throw new Error(`create: ${made.status}`);
        await me.until('it is ready', async () => (await me.api('/api/conversations')).body.find((c) => c.name === CONV)?.phase === 'ready', 60_000);
        await me.api(`/api/conversations/${CONV}/talk`, { on: true });
        const list = (await me.api('/api/binder', { op: 'create-list', args: { template: 'priorities', title: 'Priorities' } })).body.data;
        await me.api('/api/binder', { op: 'grant', args: { list: list.id, to: `conversation:${CONV}`, access: 'write' } });
        const people = (await me.api('/api/binder', { op: 'people', args: {} })).body.data ?? [];
        const mine = people.find((p) => p.me)?.id;
        if (!mine) throw new Error(`no person found as me: ${JSON.stringify(people).slice(0, 200)}`);
        for (const [title, urgence, importance, charge, who] of CARDS) {
            const owners = [who === 'me' ? mine : `conversation:${CONV}`];
            await me.api('/api/binder', { op: 'add', args: { list: list.id, title, owners, fields: { urgence, importance, charge } } });
        }
        const agent = bridge(join(b.dir, 'kept-work', CONV, 'work', '.parley'));
        return { agent, list, mine };
    },

    async play(f, cue, { b, agent, list, mine }) {
        const { page, tap, spot, badge, card, uncard, me } = f;
        await page.goto(`${b.origin}/?c=${CONV}`);
        await page.locator('#view-chat').waitFor();
        const x = page.locator('.ft-x').first();
        if (await x.isVisible().catch(() => false)) await x.click().catch(() => {});
        await page.evaluate(() => document.getElementById('view-chat').click());
        const thread = page.locator('#simple-thread');
        const box = thread.locator('textarea.parley-box').first();
        await box.waitFor({ timeout: 60_000 });
        await f.settled();
        await sleep(800);
        f.begin();
        await sleep(1700);
        await badge();
        await uncard();
        await tap(box, 400);
        await page.keyboard.type('Show me my priorities.', { delay: 40 });
        await page.keyboard.press('Enter');
        await thread.getByText('Show me my priorities').first().waitFor({ timeout: 15_000 });
        await cue(0);
        agent.read();
        await sleep(900);
        agent.tell(`Here they are:\n\n[Priorities](list:${list.id})`);
        const chip = thread.locator('.parley-said[data-from=agent] .parley-refchip', { hasText: 'Priorities' }).last();
        await me.until('the card is dressed', async () => (await chip.count()) === 1, 20_000);
        await cue(1);
        await spot(chip, 2200);
        await cue(2);
        await tap(chip, 600);
        const body = page.locator('#preview-body');
        await me.until('its matrix', async () => (await body.locator('.binder-seg [data-view="matrix"][aria-pressed="true"]').count()) === 1, 20_000);
        await sleep(1400);
        await cue(3);
        await spot(body, 2600).catch(() => {});
        await cue(4);
        agent.tell('Added: call the accountant, urgent and important.');
        await me.api('/api/binder', { op: 'add', args: { list: list.id, title: 'Call the accountant', owners: [mine], fields: { urgence: 68, importance: 96, charge: 15 } } });
        const added = body.locator('.binder-dot-wrap', { hasText: 'Call the accountant' }).locator('.binder-dot').first();
        await me.until('the list follows: its point on the square', async () => (await added.count()) === 1 && await added.isVisible(), 20_000);
        await spot(added, 2400).catch(() => {});
        await sleep(1800);
        await cue(5);
        await card('Your lists, with your AI.', { sub: 'clavarium.org' });
    },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
