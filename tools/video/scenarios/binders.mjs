/* TUTORIAL: YOUR LISTS, WITH YOUR AI (binders). v8 (18-12, the owner: "we land on an Eisenhower matrix, it feels
 * complicated; a binder does several things -- a simple list if you wish, other views, as far as a matrix -- all
 * simply, by talking with the AI"). Simple first: the person asks for a list in plain words, a plain list opens; one
 * tap shows it as a board, one more as tiles; the person asks which kinds of binders there are; to go further, asks
 * for a priorities binder, and only then, with one more tap, the matrix. The views are a tap (an assistant changes
 * a list's kind, not the view a person looks at); every other step is a sentence to the AI. Made as a tutorial: its
 * film, its page, its slides. */
import { join } from 'node:path';
import { tool } from '../stage.mjs';
import { openingCard, endingCard } from '../tutorial.mjs';

const CONV = 'my-assistant';
const ASK = 'Make me a to-do list for this week.';
const KINDS = 'What kinds of binders are there?';
const FURTHER = 'Make it a priorities binder.';
/* Title, done or not, then (once it is a priorities binder) urgency and importance, placed so that no label crosses
   another or the middle lines. */
const CARDS = [
    ['Send the VAT return', false, 92, 80],
    ['Answer the bank', false, 80, 58],
    ['Plan the team offsite', false, 10, 86],
    ['Book the dentist', false, 88, 20],
    ['Renew the domain names', true, 14, 40],
];

const SC = {
    name: 'binders',
    title: 'Your lists, with your AI',
    page: 'tutorials/binders.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    /* The poster: the simple list, just opened (never the matrix). */
    posterLine: 1,
    /* The page and the slides: what a reader learns. `steps` match `lines` one to one (the last line, the closing
       card, has none); `tests` prove it still works this way: changed, the tutorial is made again (stale.mjs). */
    tutorial: {
        feature: 'binders, your lists',
        lead: 'A binder is a list you keep with your assistant. Start with a simple list; see it another way with one tap; go further when you want.',
        needs: ['Clavarium installed.', 'A conversation with an assistant: you talk to it in its chat.'],
        steps: [
            { do: 'In the chat with your assistant, ask for a list, in plain words.', type: ASK, see: 'a link to your new list.' },
            { do: 'Tap the link.', see: 'a simple list opens beside the chat.' },
            { do: 'Tap Board.', see: 'the same cards in columns: Open, Done.' },
            { do: 'Tap Tiles.', see: 'the same cards as tiles.' },
            { do: 'Ask which kinds of binders there are.', type: KINDS, see: 'simple, people, customers, projects, roadmap, priorities.' },
            { do: 'To go further, ask for a priorities binder.', type: FURTHER, see: 'a Matrix button appears.' },
            { do: 'Tap Matrix.', see: 'urgent goes right, important goes up. Top right: do those first.' },
        ],
        can: [
            'Four views of the same cards: Table, Board, Tiles, and Matrix for priorities.',
            'Kinds of binders: simple, people, customers, projects, roadmap, priorities.',
            'Your assistant adds, moves and ticks cards when you ask.',
            'You choose which binders each assistant can read or change.',
        ],
        tryIt: [
            'Add: call the accountant.',
            'Move "Book the dentist" to done.',
            'Make me a list of my clients, with their next step.',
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
        'A binder is a list. Ask your AI for one, in plain words.',
        'It makes a simple list. Tap the link to open it.',
        'One tap changes the view: a board.',
        'Or tiles. The same cards, another view.',
        'Binders come in kinds. Ask your AI which ones.',
        'Going further? Make it a priorities binder.',
        'Its matrix: urgent and important, top right.',
        'Interested in other features? Scan the code for more tutorials.',
    ],
    gaps: [0.4, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.7],

    async seed(b, me, { bridge }) {
        const made = await me.api('/api/conversations', { title: 'My assistant', tool: 'claude-code' });
        if (made.status !== 201) throw new Error(`create: ${made.status}`);
        await me.until('it is ready', async () => (await me.api('/api/conversations')).body.find((c) => c.name === CONV)?.phase === 'ready', 60_000);
        await me.api(`/api/conversations/${CONV}/talk`, { on: true });
        /* The person, owner of every card: a card nobody carries is left out of the matrix (v8a: it showed empty). */
        const people = (await me.api('/api/binder', { op: 'people', args: {} })).body.data ?? [];
        const mine = people.find((p) => p.me)?.id;
        if (!mine) throw new Error(`no person found as me: ${JSON.stringify(people).slice(0, 200)}`);
        const agent = bridge(join(b.dir, 'kept-work', CONV, 'work', '.parley'));
        return { agent, mine };
    },

    /* What the assistant does when asked: through the API, as the binder tool would. */
    async play(f, cue, { b, agent, mine }) {
        const { page, tap, spot, badge, card, uncard, me } = f;
        const op = async (name, args) => { const r = await me.api('/api/binder', { op: name, args }); if (r.body?.ok === false || r.status >= 400) throw new Error(`${name}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body.data; };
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
        /* A sentence to the assistant, read at once, as a real one does: never a "Read it now" left under it. */
        const say = async (text) => {
            await tap(box, 300);
            await page.keyboard.type(text, { delay: 30 });
            await page.keyboard.press('Enter');
            await thread.getByText(text).first().waitFor({ timeout: 15_000 });
            for (let quiet = 0, t0 = Date.now(); quiet < 3 && Date.now() - t0 < 15_000;) {
                agent.read();
                await sleep(400);
                quiet = (await thread.getByRole('button', { name: 'Read it now' }).count()) === 0 ? quiet + 1 : 0;
            }
        };
        /* Opens on its kind: a tutorial of ONE feature, said from the first frame (18-12, the owner). */
        await openingCard(card, SC);
        f.begin();
        await sleep(3400);
        await badge();
        await uncard();
        /* 1. A list, asked for in plain words: a simple one. */
        await cue(0);
        await say(ASK);
        agent.doing('Making your list');
        const list = await op('create-list', { template: 'simple', title: 'This week' });
        await op('grant', { list: list.id, to: `conversation:${CONV}`, access: 'write' });
        const ids = [];
        for (const [title, done] of CARDS) {
            const r = await op('add', { list: list.id, title, owners: [mine] });
            ids.push(r.id);
            if (done) await op('move', { id: r.id, state: 'done' });
        }
        await sleep(500);
        agent.tell(`Done: your list for this week.\n\n[This week](list:${list.id})`);
        agent.status('done', 'List made');
        const chip = thread.locator('.parley-said[data-from=agent] .parley-refchip', { hasText: 'This week' }).last();
        await me.until('the link is dressed', async () => /card/.test(await chip.innerText().catch(() => '')), 20_000);
        /* Held a moment: the answer drawn in the thread before the next line (v8b: the step's picture still said
           "Received, thinking..."). */
        await sleep(1500);
        /* 2. Tapped: the simple list opens beside the chat. */
        await cue(1);
        await spot(chip, 1400);
        await tap(chip, 600);
        const body = page.locator('#preview-body');
        const seg = (v) => body.locator(`.binder-seg [data-view="${v}"]`);
        await me.until('the simple list', async () => (await seg('list').getAttribute('aria-pressed').catch(() => '')) === 'true', 20_000);
        await sleep(2200);
        /* 3, 4. Other views of the same cards: one tap each. */
        await cue(2);
        await tap(seg('columns'), 2200);
        await cue(3);
        await tap(seg('cards'), 2200);
        /* 5. The kinds of binders, asked. */
        await cue(4);
        await say(KINDS);
        agent.tell('Six kinds: a simple list, people, customers, projects, a roadmap, and priorities. Each opens in its own view.');
        /* Seen in the thread before the next line (v8c: the step's picture still said "Received, thinking..."). */
        await thread.getByText('Six kinds').first().waitFor({ timeout: 20_000 });
        await sleep(1500);
        /* 6. Further: the same list made a priorities binder; the assistant places each card. */
        await cue(5);
        await say(FURTHER);
        agent.doing('Placing your tasks');
        await op('retype', { list: list.id, template: 'priorities' });
        for (const [i, [, , urgence, importance]] of CARDS.entries()) await op('edit', { id: ids[i], fields: { urgence, importance } });
        agent.tell('Done: placed by urgency and importance.');
        await thread.getByText('placed by urgency').first().waitFor({ timeout: 20_000 });
        agent.status('done', 'Priorities binder');
        await me.until('its matrix offered', async () => (await seg('matrix').count()) === 1, 20_000);
        await sleep(1200);
        await spot(seg('matrix'), 1600).catch(() => {});
        /* 7. Only now, the matrix. */
        await cue(6);
        await tap(seg('matrix'), 800);
        await spot(body.locator('.binder-q-tr').first(), 2600).catch(() => {});
        await f.quiet();
        await cue(7);
        /* Ends on the others: related features named, a code to scan to the index of tutorials. */
        await endingCard(card, SC);
    },
};
export default SC;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
