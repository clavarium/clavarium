/* TUTORIAL: INSTALL, CHOOSE YOUR SETUP (18-12, the owner: one install tutorial per setup; this one is the part they
 * all share). Simplest first, then built up (18-12, the owner): a PC just to try, its image downloaded; the same PC
 * reached from anywhere (address, email, relay); a rented server instead (one command); updates stay on Stable
 * unless chosen; step 3 of the page says how to start. The per-setup tutorials (a real install, in a
 * VM) follow it: /work plan, phase 2.
 *
 * Filmed on the bench like the others, but on the site's page: the browser filmed is given docs/ under its real
 * address (clavarium.org), and a small stand-in image under the image's address, so that the download, its
 * checksum and the settings written into it are the page's own, offline. Nothing reaches the network. */
import { tool } from '../stage.mjs';
import { openingCard, endingCard } from '../tutorial.mjs';
import { offline, SITE } from '../site.mjs';

const DOMAIN = 'home.example.org';
const EMAIL = 'you@example.org';
const RELAY = 'relay.example.net';

const SC = {
    name: 'install-page',
    title: 'Install: choose your setup',
    page: 'tutorials/install-page.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    tutorial: {
        feature: 'installing it',
        lead: 'The install page asks where Clavarium will live and how. It then gives you one command, or an install image with your settings inside.',
        needs: ['A computer with a browser.', 'For a mini PC: a USB stick. For a server: an Ubuntu machine that runs virtual machines.'],
        /* Simplest first, then built up (18-12, the owner): a PC just to try (nothing to fill in), then the same PC
           reached from anywhere (address, email, relay), then a rented server (one command). */
        steps: [
            { do: 'Open the install page. It can live on four kinds of machine: a small mini PC of its own, your Ubuntu, a virtual machine, a rented server.', see: 'four choices; "A dedicated PC" is already chosen.' },
            { do: 'The simplest: a small, quiet mini PC (an old PC works too), just to try. Choose "Just try it": nothing to fill in.' },
            { do: 'Download your install image, then write it to a USB stick.', see: 'its file name and its checksum.' },
            { do: 'To reach it from anywhere, choose "With my domain".' },
            { do: 'Type your domain and your email.', type: `${DOMAIN}   ${EMAIL}`, see: 'nothing is sent: the form stays in your browser.' },
            { do: 'Type your relay: a small rented server that lets visitors in. Nothing opens at home.', type: RELAY },
            { do: 'A rented server instead? Choose "An online server", then copy your command and paste it there.', type: `curl -fsSL https://clavarium.org/install.sh | sudo bash -s -- --domain ${DOMAIN} --admin ${EMAIL} --direct` },
            { do: 'Updates come from Stable. To change it, open More settings.' },
            { do: 'Follow step 3 on the page: it says how to start, for your setup. For a mini PC: plug it in, start it from the stick, type yes.' },
        ],
        can: [
            'Four setups: a dedicated PC, an existing Ubuntu, a virtual machine, an online server.',
            'Three ways: with your domain, added to your main Clavarium, or just to try it.',
            'An optional admin password: only its scrambled form leaves the page.',
            'Three update channels: Stable, Beta, Development.',
        ],
        related: [
            { title: 'How it is kept safe', href: 'security.html', line: 'What stays in your browser, what goes where.' },
            { title: 'Chat with your AI from anywhere', href: 'parley.html', line: 'What you do first, once it is installed.' },
            { title: 'Your lists, with your AI', href: 'tutorials/binders.html', line: 'Another tutorial: lists beside the chat.' },
        ],
        tests: ['test/site.test.mjs'],
    },
    lines: [
        'It can live on a mini PC, your Ubuntu, a VM, or a server.',
        'The simplest: a small mini PC, just to try. Nothing to fill in.',
        'Download your image, and put it on a USB stick.',
        'To reach it from anywhere, choose your own address.',
        'Type your address and email. They stay in your browser.',
        'Add a relay: a small rented server. Nothing opens at home.',
        'A rented server instead? The page writes one command.',
        'Updates come from Stable, unless you choose otherwise.',
        'Step three on the page says how to start it.',
        'Interested in other features? Scan the code for more tutorials.',
    ],
    gaps: [0.4, 0.6, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],

    async seed() { return {}; },

    async play(f, cue) {
        const { page, tap, spot, badge, card, uncard, reveal } = f;
        await offline(f.context);
        await page.goto(`${SITE}install-new.html`);
        await page.locator('#f').waitFor();
        await page.waitForFunction(() => document.getElementById('dl').textContent.includes('MB'), null, { timeout: 15_000 }).catch(() => {});
        await page.evaluate(() => window.scrollTo(0, 0));
        await openingCard(card, SC);
        /* Drawn over the page now (not from the first frame, the bench's only): let it fade in before the film starts. */
        await sleep(700);
        f.begin();
        await sleep(3400);
        await badge('Demo: invented settings, a stand-in image');
        /* At the foot of the picture: on a long page, at its top it covers the fields (18-12 frames). */
        await page.evaluate(() => { const d = document.getElementById('film-badge'); if (d) { d.style.top = 'auto'; d.style.bottom = '14px'; } });
        await uncard();
        const cases = page.locator('fieldset.cases');
        await cue(0);
        await spot(cases, 2600);
        await cue(1);
        await spot(page.locator('label.case:has(input[value=pc])'), 1400);
        await tap(page.locator('label.mode:has(input[value=trial])').first(), 900);
        await cue(2);
        await reveal('#dl');
        await tap('#dl', 300);
        await page.locator('#done').waitFor({ state: 'visible', timeout: 30_000 });
        await spot(page.locator('#done'), 2000);
        /* Each slide is the frame at the end of its line: what the line speaks of stays in view until the next. */
        await cue(3);
        await reveal('fieldset.modes');
        await tap(page.locator('label.mode:has(input[value=main])').first(), 700);
        await reveal('#domaine');
        await cue(4);
        await tap('#domaine', 200);
        await page.keyboard.type(DOMAIN, { delay: 45 });
        await tap('#ops', 200);
        await page.keyboard.type(EMAIL, { delay: 45 });
        /* The relay at once: the page says what is missing as soon as a field is left, and a red line while the
           voice talks of something else reads as a mistake (18-12 frames); typed once the line before is said, so that
           its slide shows the address and email alone. */
        await spot(page.locator('p.sub:has(a[href="security.html"])'), 1200);
        await f.quiet();
        await tap('#relais', 100);
        await page.keyboard.type(RELAY, { delay: 25 });
        await cue(5);
        await spot(page.locator('#relais').locator('xpath=..'), 2200);
        await cue(6);
        await reveal('fieldset.cases');
        await tap(page.locator('label.case:has(input[value=cloud])'), 500);
        const cmd = page.locator('.cmd:has(#cmd)');
        await reveal(cmd);
        await spot(cmd, 1600);
        await tap(cmd.locator('button'), 900);
        await cue(7);
        await reveal('details.adv > summary');
        await tap('details.adv > summary', 400);
        await spot(page.locator('#canal'), 2000);
        /* Back to the PC, the simple case: its start is what the poster (this frame) promises. */
        await cue(8);
        await tap('details.adv > summary', 200);
        await reveal('fieldset.cases');
        await tap(page.locator('label.case:has(input[value=pc])'), 400);
        const start = page.locator('main > section').filter({ has: page.locator('h2', { hasText: 'Start' }) });
        await reveal(start);
        await spot(start.locator('.way:visible'), 2800);
        await f.quiet();
        await cue(9);
        await endingCard(card, SC);
    },
};
export default SC;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
