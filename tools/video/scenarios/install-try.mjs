/* TUTORIAL: JUST TRY IT, ON YOUR UBUNTU (18-12, phase 2 of the install tutorials: one per setup, the simplest
 * first). The install page gives the command for "An existing Ubuntu" + "Just try it"; pasted on the machine, it
 * installs by itself; from the person's own computer, one line opens a tunnel; the address opens Clavarium, no
 * password. The install is a REAL run, recorded on a fresh Ubuntu 24.04 test VM (tools/video/recordings/install-try:
 * what it printed and when, and the page it then served); the film plays it back faster, its real time on a clock.
 * The page part is the site's own page, offline (site.mjs). */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tool } from '../stage.mjs';
import { openingCard, endingCard } from '../tutorial.mjs';
import { offline, SITE } from '../site.mjs';
import { terminal, recording } from '../term.mjs';

const REC = join(dirname(fileURLToPath(import.meta.url)), '..', 'recordings', 'install-try');
const COMMAND = readFileSync(join(REC, 'command.txt'), 'utf8').trim();
const TUNNEL = 'ssh -L 7717:127.0.0.1:7717 you@that-machine';
const RUN = recording(REC);
const MINUTES = Math.max(1, Math.round((RUN.at(-1)?.at ?? 60) / 60));
const SHOT = (theme) => { const f = join(REC, `page-${theme}.png`); return existsSync(f) ? f : join(REC, 'page-light.png'); };

/* The page the install served, as recorded, under the address the person opens. */
const OPENED = 'https://opened.example';
const opened = (url) => {
    if (url.pathname === '/shot.png') return { contentType: 'image/png', body: readFileSync(SHOT(process.env.THEME || 'light')) };
    return { contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#f7f6f2;font:14px system-ui,sans-serif}
.win{position:absolute;inset:20px 40px 30px;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;box-shadow:0 8px 30px rgba(0,0,0,.25);background:#fff}
.bar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:#e9e7e0}
.url{flex:1;background:#fff;border-radius:999px;padding:5px 14px;color:#3d3d38;font:500 14px system-ui,sans-serif}
img{display:block;width:100%;flex:1;object-fit:cover;object-position:top}
</style></head><body><div class="win"><div class="bar"><span class="url" id="url">http://127.0.0.1:7717</span></div><img id="shot" src="/shot.png" alt=""></div></body></html>` };
};

const SC = {
    name: 'install-try',
    title: 'Just try it, on your Ubuntu',
    page: 'tutorials/install-try.html',
    formats: ['desk'],
    tools: [tool('claude-code', 'Claude Code')],
    tutorial: {
        feature: 'trying it, nothing to set up',
        lead: 'The quickest way to try Clavarium: one command on an Ubuntu machine. No domain, no account: it answers only you.',
        needs: ['An Ubuntu Server 24.04 or 26.04 machine that can run virtual machines, 8 GB of RAM.', 'Your own computer, to open it from.'],
        steps: [
            { do: 'Try it on an Ubuntu machine you have: one command, nothing to set up.' },
            { do: 'On the install page, choose "An existing Ubuntu", then "Just try it".' },
            { do: 'Copy the command, then paste it in a terminal on that machine.', type: COMMAND },
            { do: 'It installs by itself.', see: `the steps go by; here it took about ${MINUTES} minutes. It ends with the address.` },
            { do: 'On your own computer, open a tunnel to that machine.', type: TUNNEL },
            { do: 'Open the address in your browser.', type: 'http://127.0.0.1:7717', see: 'Clavarium, ready. No password: only you can reach it.' },
        ],
        can: [
            'Later, the same machine can go online: one command, shown at the end of the install.',
            'It updates itself at night, from the Stable channel.',
        ],
        related: [
            { title: 'Install: choose your setup', href: 'tutorials/install-page.html', line: 'The install page, every setup.' },
            { title: 'Chat with your AI from anywhere', href: 'parley.html', line: 'What you do first, once it is open.' },
            { title: 'How it is kept safe', href: 'security.html', line: 'What runs where, and what stays yours.' },
        ],
        tests: ['test/site.test.mjs'],
    },
    lines: [
        'The quickest way to try it: one command, nothing to set up.',
        'On the install page, choose your Ubuntu, then "Just try it".',
        'Copy the command, and paste it on that machine.',
        `It installs by itself. Here, in about ${MINUTES} minutes.`,
        'From your own computer, open a tunnel with one line.',
        'Open this address. No password: only you can reach it.',
        'Interested in other features? Scan the code for more tutorials.',
    ],
    gaps: [0.4, 0.6, 0.7, 0.7, 0.7, 0.7, 0.7],

    async seed() { return {}; },

    async play(f, cue) {
        const { page, tap, spot, card, uncard, reveal } = f;
        const server = terminal({ title: 'you@ubuntu: ~ (your Ubuntu machine)', prompt: 'you@ubuntu:~$ ', origin: 'https://ubuntu.example' });
        const laptop = terminal({ title: 'you@laptop: ~ (your own computer)', prompt: 'you@laptop:~$ ', origin: 'https://laptop.example' });
        await offline(f.context, { [server.origin]: server.serve, [laptop.origin]: laptop.serve, [OPENED]: opened });
        await page.goto(`${SITE}install-new.html`);
        await page.locator('#f').waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await openingCard(card, SC);
        /* Drawn over the page now (not from the first frame, the bench's only): let it fade in before the film starts. */
        await sleep(700);
        f.begin();
        await sleep(3400);
        await low(f);
        await uncard();
        await cue(0);
        await spot(page.locator('label.case:has(input[value=ubuntu])'), 2400);
        await cue(1);
        await tap(page.locator('label.case:has(input[value=ubuntu])'), 500);
        await tap(page.locator('label.mode:has(input[value=trial])').first(), 700);
        const cmd = page.locator('.cmd:has(#cmd)');
        await reveal(cmd);
        await spot(cmd, 1800);
        await cue(2);
        await tap(cmd.locator('button'), 700);
        /* The page keeps the badge; the terminals are pages of their own: the badge goes with them. */
        await page.goto(server.url);
        await page.locator('.xterm').waitFor();
        await low(f);
        await server.type(page, COMMAND, 18);
        await server.enter(page);
        /* The run first, then the line about it: its slide (the frame at the end of the line) shows the install done,
           with the address it gives (18-12 frames: mid-run before). */
        await server.play(page, RUN, { seconds: 6 });
        await cue(3);
        await sleep(1200);
        await cue(4);
        await page.goto(laptop.url);
        await page.locator('.xterm').waitFor();
        await low(f);
        await laptop.type(page, TUNNEL, 30);
        await laptop.enter(page);
        await sleep(1200);
        await f.quiet();
        await page.goto(`${OPENED}/`);
        await page.locator('#shot').waitFor();
        await low(f);
        await cue(5);
        await spot(page.locator('#url'), 2200);
        await sleep(1500);
        await f.quiet();
        await cue(6);
        await endingCard(card, SC);
    },
};
export default SC;
/* The honest line, at the foot of each page the film goes to (at its top it would cover the page). */
const low = async (f) => { await f.badge('A real install, recorded on a test machine'); await f.page.evaluate(() => { const d = document.getElementById('film-badge'); if (d) { d.style.top = 'auto'; d.style.bottom = '6px'; } }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
