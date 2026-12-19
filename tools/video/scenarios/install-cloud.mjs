/* TUTORIAL: ON A RENTED SERVER (18-12, phase 2 of the install tutorials). The install page writes a post-install
 * script; given as the server's user data when it is created, it installs Clavarium by itself at the first start;
 * the person then points their domain to the server, and HTTPS follows. The run is REAL: a blank Ubuntu 24.04 test
 * VM played the rented server, created with this very script (tools/video/recordings/install-cloud: the script, and
 * the log it wrote). No hosting account, no public address: the log ends asking for the domain to point to the
 * server, which is the next step, said on screen. The film checks that the page still writes the same script. */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tool } from '../stage.mjs';
import { openingCard, endingCard } from '../tutorial.mjs';
import { offline, SITE } from '../site.mjs';
import { terminal } from '../term.mjs';

const REC = join(dirname(fileURLToPath(import.meta.url)), '..', 'recordings', 'install-cloud');
const SCRIPT = readFileSync(join(REC, 'clavarium-setup.sh'), 'utf8');
const LOG = readFileSync(join(REC, 'clavarium-setup.log'), 'utf8');
const DOMAIN = 'home.example.org';
const EMAIL = 'you@example.org';
/* How long it took: from its start (in the log) to when the log was read, the install done (run.json). */
const RUN = JSON.parse(readFileSync(join(REC, 'run.json'), 'utf8'));
const MINUTES = Math.max(1, Math.round((Date.parse(RUN.log_read) - Date.parse(RUN.started)) / 60_000));
const SHOW = 'sudo cat /var/log/clavarium-setup.log';

const SC = {
    name: 'install-cloud',
    title: 'On a rented server',
    page: 'tutorials/install-cloud.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    tutorial: {
        feature: 'installing it on a rented server',
        lead: 'A server rented from a host works too. The install page writes a setup script; the server runs it at its first start.',
        needs: ['A rented server with Ubuntu Server 24.04 or 26.04 that can run virtual machines (a dedicated server, or nested virtualization), 8 GB of RAM, ports 80 and 443 open.', 'A domain name of yours.'],
        steps: [
            { do: 'A rented server works too: the install page writes the setup script for it.' },
            { do: 'Choose "An online server", then type your domain and your email.', type: `${DOMAIN}   ${EMAIL}` },
            { do: 'Choose "A post-install script", then download it.', see: 'clavarium-setup.sh, with your settings inside.' },
            { do: 'At your host, create the server and give the script as its user data (also called post-install script or cloud-init). It installs itself at the first start.', see: `its log: /var/log/clavarium-setup.log. Here it took about ${MINUTES} minutes.` },
            { do: 'Point your domain to the server\'s address (an A record at your DNS provider). HTTPS follows by itself once it points there.' },
        ],
        can: [
            'Already connected to the server over SSH? The page gives one command instead of a script.',
            'Just trying? Choose "Just try it": no domain, the page then says how to open it.',
        ],
        related: [
            { title: 'Just try it, on your Ubuntu', href: 'tutorials/install-try.html', line: 'The simplest install: one command, no domain.' },
            { title: 'Install: choose your setup', href: 'tutorials/install-page.html', line: 'The install page, every setup.' },
            { title: 'How it is kept safe', href: 'security.html', line: 'What runs where, and what stays yours.' },
        ],
        tests: ['test/site.test.mjs'],
    },
    lines: [
        'A rented server works too. The page writes its setup script.',
        'Choose "An online server". Type your domain and email.',
        'Choose the post-install script, and download it.',
        `Give it when you create the server. It installs itself in about ${MINUTES} minutes.`,
        'Then point your domain to the server. HTTPS follows by itself.',
        'Interested in other features? Scan the code for more tutorials.',
    ],
    gaps: [0.4, 0.6, 0.7, 0.7, 0.7, 0.7],

    async seed() { return {}; },

    async play(f, cue) {
        const { page, tap, spot, card, uncard, reveal } = f;
        const server = terminal({ title: 'you@server: ~ (your rented server)', prompt: 'you@server:~$ ', origin: 'https://server.example' });
        await offline(f.context, { [server.origin]: server.serve });
        await page.goto(`${SITE}install-new.html`);
        await page.locator('#f').waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await openingCard(card, SC);
        /* Drawn over the page now (not from the first frame, the bench's only): let it fade in before the film starts. */
        await sleep(700);
        f.begin();
        await sleep(3400);
        await low(f, 14);
        await uncard();
        await cue(0);
        await spot(page.locator('label.case:has(input[value=cloud])'), 1800);
        await tap(page.locator('label.case:has(input[value=cloud])'), 300);
        await reveal('#domaine');
        /* Typed while the line is said: its slide (the end of the line) shows both filled, no "type an email". */
        await cue(1);
        await tap('#domaine', 150);
        await page.keyboard.type(DOMAIN, { delay: 25 });
        await tap('#ops', 150);
        await page.keyboard.type(EMAIL, { delay: 25 });
        await f.quiet();
        await cue(2);
        const way = page.locator('label.mode:has(input[value=script])');
        await reveal(way);
        await tap(way, 500);
        const got = page.waitForEvent('download');
        await tap('#dlscript', 600);
        const file = await (await got).path();
        /* The script filmed running is the one the page writes today: else the recording is made again (phase 2). */
        if (readFileSync(file, 'utf8') !== SCRIPT) throw new Error('install-cloud: the page writes another script than the one recorded: record it again');
        await spot(page.locator('#dlscript').locator('xpath=..'), 1800);
        await f.quiet();
        await page.goto(server.url);
        await page.locator('.xterm').waitFor();
        await low(f, 6);
        /* The log first, then the line about it: its slide shows the end of the log (18-12 frames). */
        await server.type(page, SHOW, 25);
        await server.enter(page);
        /* A file printed: no times of its own, so no clock; how long it took is in its first and last lines. */
        await server.play(page, LOG.split('\n').map((l, i) => ({ at: i, data: `${l}\n` })), { seconds: 3, clock: false });
        await sleep(600);
        await cue(3);
        await sleep(1500);
        await f.quiet();
        await page.goto(`${SITE}install-new.html`);
        await page.locator('#f').waitFor();
        await tap(page.locator('label.case:has(input[value=cloud])'), 200);
        await tap(page.locator('label.mode:has(input[value=script])'), 200);
        /* The page again, as the person left it (a new load forgets the form: autocomplete is off). */
        await page.fill('#domaine', DOMAIN);
        await page.fill('#ops', EMAIL);
        await low(f, 14);
        const start = page.locator('main > section').filter({ has: page.locator('h2', { hasText: 'Start' }) });
        await reveal(start);
        await cue(4);
        await spot(start.locator('.way:visible'), 3200);
        await f.quiet();
        await cue(5);
        await endingCard(card, SC);
    },
};
export default SC;
/* The honest line, at the foot of each page the film goes to (at its top it would cover the page). */
const low = async (f, px) => { await f.badge('A real install, recorded on a test machine'); await f.page.evaluate((px) => { const d = document.getElementById('film-badge'); if (d) { d.style.top = 'auto'; d.style.bottom = `${px}px`; } }, px); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
