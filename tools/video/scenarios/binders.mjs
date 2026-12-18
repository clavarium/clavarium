/* TUTORIAL: YOUR LISTS, WITH YOUR AI (binders, the Eisenhower matrix). The person asks for a list of priorities; the
 * assistant makes it and answers with a link; a tap opens it beside the chat, in its matrix; the person asks for one
 * more card and the list follows by itself; all lists are found again under Binders. Made as a tutorial (18-12, the
 * owner): its film, its page, its slides. v2 after the personas' review: a real how-to (each step: what to do, what
 * to type, what you see), the person asks for the change on screen, the words defined. */
import { join } from 'node:path';
import { tool } from '../stage.mjs';
import { openingCard, endingCard } from '../tutorial.mjs';

const CONV = 'my-assistant';
const ASK = 'Make me a priorities list with my tasks for this week.';
const CHANGE = 'Add: call the accountant, urgent and important.';
/* Title, urgency, importance, effort, who carries it (me, or handed to the assistant). Placed so that no label
   crosses another or the middle lines. */
const CARDS = [
    ['Send the quarterly VAT return', 95, 80, 40, 'me'],
    ['Answer the bank about the loan', 82, 60, 20, 'me'],
    ['Plan the team offsite', 26, 84, 60, 'me'],
    ['Renew the domain names', 78, 28, 10, 'ai'],
    ['Tidy the shared drive', 16, 22, 50, 'ai'],
];
const ADDED = ['Call the accountant', 56, 95, 15];

const SC = {
    name: 'binders',
    title: 'Your lists, with your AI',
    page: 'tutorials/binders.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    /* The page and the slides: what a reader learns. `steps` match `lines` one to one (the last line, the closing
       card, has none); `tests` prove it still works this way: changed, the tutorial is made again (stale.mjs). */
    tutorial: {
        feature: 'lists',
        lead: 'A binder is a list of cards: tasks, clients, ideas. You keep it with your assistant: ask for one in the chat, it opens beside it.',
        needs: ['Clavarium installed.', 'A conversation with an assistant: you talk to it in its chat.'],
        steps: [
            { do: 'Open the chat of a conversation with your assistant.' },
            { do: 'Ask for a list, in plain words.', type: ASK },
            { do: 'Your assistant makes the list and answers with a link to it.', see: 'a link with the list\'s name and how many cards it holds.' },
            { do: 'Tap the link.', see: 'the list opens beside the chat; a priorities list opens in its matrix.' },
            { do: 'Read the matrix: urgency goes right, importance goes up. Top right (Do) is urgent and important: do it first. Top left (Plan): plan it. Bottom right (Delegate): hand it over. Bottom left (Later): later. The square says what to do; the colour of a point says who does it.' },
            { do: 'Ask for a change in the chat.', type: CHANGE, see: 'the new card appears in the list by itself, a few seconds later.' },
            { do: 'Find all your lists again under Binders, at the top of the conversation.' },
        ],
        can: [
            'Four ways to see a list: Table, Board, Tiles, Matrix.',
            'Each card can be yours or handed to your assistant: the colour of its point says who carries it.',
            'You choose which lists each assistant can read or change.',
            'Ready-made kinds of list: priorities, a simple list, a list of projects in steps.',
        ],
        tryIt: [
            'Make me a list of my clients, with their next step.',
            'Move "Plan the team offsite" to done.',
            'Show my priorities as a board.',
        ],
        /* Named on the last card, the last slide and the page: the features a person who keeps lists meets next. */
        related: [
            { title: 'Chat with your AI from anywhere', href: 'parley.html', line: 'Where you ask for your lists: the chat, on any screen.' },
            { title: 'Your mail and calendar, with your AI', href: 'mail-and-calendar.html', line: 'It reads, sorts and drafts. You approve what goes out.' },
            { title: 'Work, home, club: kept apart', href: 'work-home-club.html', line: 'One assistant per life: its own machine, mail, files and keys.' },
        ],
        tests: ['e2e/list-window.e2e.mjs', 'test/chatdock.test.mjs', 'test/kit-guard.test.mjs'],
    },
    lines: [
        'A binder is a list of cards: tasks, clients, ideas.',
        'Ask your assistant for one, in plain words.',
        'It makes the list, and answers with a link.',
        'Tap it. The list opens beside the chat.',
        'Top right: urgent and important. Do those first.',
        'Ask for a change. The list follows by itself.',
        'Find all your lists again under Binders.',
        'Interested in other features? Scan the code for more tutorials.',
    ],
    gaps: [0.4, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],

    async seed(b, me, { bridge }) {
        const made = await me.api('/api/conversations', { title: 'My assistant', tool: 'claude-code' });
        if (made.status !== 201) throw new Error(`create: ${made.status}`);
        await me.until('it is ready', async () => (await me.api('/api/conversations')).body.find((c) => c.name === CONV)?.phase === 'ready', 60_000);
        await me.api(`/api/conversations/${CONV}/talk`, { on: true });
        const people = (await me.api('/api/binder', { op: 'people', args: {} })).body.data ?? [];
        const mine = people.find((p) => p.me)?.id;
        if (!mine) throw new Error(`no person found as me: ${JSON.stringify(people).slice(0, 200)}`);
        const agent = bridge(join(b.dir, 'kept-work', CONV, 'work', '.parley'));
        return { agent, mine };
    },

    /* What the assistant does when asked: the list, given to it, its cards. Through the API, as the binder tool would. */
    async play(f, cue, { b, agent, mine }) {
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
        await sleep(600);
        /* Opens on its kind: a tutorial of ONE feature, said from the first frame (18-12, the owner). */
        await openingCard(card, SC);
        f.begin();
        await sleep(3400);
        await badge();
        await uncard();
        await cue(0);
        await sleep(2600);
        await tap(box, 300);
        await cue(1);
        await page.keyboard.type(ASK, { delay: 30 });
        await page.keyboard.press('Enter');
        await thread.getByText(ASK).first().waitFor({ timeout: 15_000 });
        agent.read();
        agent.doing('Making your priorities list');
        const list = (await me.api('/api/binder', { op: 'create-list', args: { template: 'priorities', title: 'Priorities' } })).body.data;
        await me.api('/api/binder', { op: 'grant', args: { list: list.id, to: `conversation:${CONV}`, access: 'write' } });
        for (const [title, urgence, importance, charge, who] of CARDS) {
            await me.api('/api/binder', { op: 'add', args: { list: list.id, title, owners: [who === 'me' ? mine : `conversation:${CONV}`], fields: { urgence, importance, charge } } });
        }
        await sleep(600);
        agent.tell(`Done: 5 tasks, placed by urgency and importance.\n\n[Priorities](list:${list.id})`);
        /* Done, as a real assistant says when it has finished: not still "working" when the person writes again
           (else the page offers "Read it now" under their next words, 18-12 review). */
        agent.status('done', 'Priorities list made');
        const chip = thread.locator('.parley-said[data-from=agent] .parley-refchip', { hasText: 'Priorities' }).last();
        await me.until('the link is dressed', async () => /card/.test(await chip.innerText().catch(() => '')), 20_000);
        await cue(2);
        await spot(chip, 2400);
        await cue(3);
        await tap(chip, 600);
        const body = page.locator('#preview-body');
        await me.until('its matrix', async () => (await body.locator('.binder-seg [data-view="matrix"][aria-pressed="true"]').count()) === 1, 20_000);
        await sleep(1600);
        await cue(4);
        await spot(body.locator('.binder-q-tr').first(), 3000).catch(() => {});
        await tap(box, 300);
        await cue(5);
        await page.keyboard.type(CHANGE, { delay: 30 });
        await page.keyboard.press('Enter');
        await thread.getByText(CHANGE).first().waitFor({ timeout: 15_000 });
        /* Read at once, as a real assistant does: never a "Read it now" waiting under the person's words (18-12
           review). The message reaches the assistant's side a moment after it shows: read again until it stays read. */
        for (let quiet = 0, t0 = Date.now(); quiet < 3 && Date.now() - t0 < 15_000;) {
            agent.read();
            await sleep(400);
            quiet = (await thread.getByRole('button', { name: 'Read it now' }).count()) === 0 ? quiet + 1 : 0;
        }
        const [title, urgence, importance, charge] = ADDED;
        await me.api('/api/binder', { op: 'add', args: { list: list.id, title, owners: [mine], fields: { urgence, importance, charge } } });
        agent.tell('Added to your priorities.');
        const added = body.locator('.binder-dot-wrap', { hasText: title }).locator('.binder-dot').first();
        await me.until('the list follows: its point on the square', async () => (await added.count()) === 1 && await added.isVisible(), 20_000);
        await spot(added, 2400).catch(() => {});
        await sleep(2500);
        await cue(6);
        /* The pointer goes where the words are (Binders): never left over the matrix as a ring (poster, 18-12 review). */
        await f.point(page.locator('#view-lists'), 300).catch(() => {});
        await spot(page.locator('#view-lists'), 2600).catch(() => {});
        await f.quiet();
        await cue(7);
        /* Ends on the others: related features named, a code to scan to the index of tutorials. */
        await endingCard(card, SC);
    },
};
export default SC;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
