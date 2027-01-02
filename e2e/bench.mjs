/* THE END-TO-END BENCH: the real server, a real browser, real terminals.
 *
 * Only the VM manager and the privileged host commands are stand-ins (see
 * fake-clavarium-host.mjs): everything the product itself does
 * -- pages, API, WebSocket bridge, tmux sessions, files -- runs for
 * real. A test here fails for the reasons a person would be let down.
 *
 * The browser comes from the `playwright` package, or from wherever
 * CLAVARIUM_E2E_PLAYWRIGHT points. Without either, every test here is
 * SKIPPED and says so: a suite that passes without having run is worse than
 * one that is absent.
 */
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { startHome } from '../server/main.mjs';
import { readTools } from '../server/tools.mjs';
import { installFakeSsh } from './fake-ssh.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

async function loadPlaywright() {
    for (const from of [process.env.CLAVARIUM_E2E_PLAYWRIGHT && `${process.env.CLAVARIUM_E2E_PLAYWRIGHT}/index.mjs`, 'playwright']) {
        if (!from) continue;
        try { return await import(from); } catch { /* try the next one */ }
    }
    return undefined;
}
const playwright = await loadPlaywright();
const hasTmux = spawnSync('tmux', ['-V']).status === 0;
export const SKIP = !playwright ? 'no browser: install the "playwright" package, or set CLAVARIUM_E2E_PLAYWRIGHT'
    : !hasTmux ? 'tmux is not installed' : false;

/* A plain shell with a fixed prompt, so that tests can tell "ready". */
const TOOLS = readTools(JSON.stringify([
    /* Started on its last session (`resume`), it says so in its environment;
       so does what its rights add to every start (RIGHTS=full, or ask): the
       arguments after the script are variables of the shell it becomes.
       Its own instruction file gets the line that points to its guide (guide.mjs). */
    { id: 'shell', label: 'Shell', instructions: '.tool/RULES.md', state: { keep: ['.bash_history'] }, command: ['bash', '--norc', '--noprofile', '-c', 'exec env "$@" bash --norc --noprofile', 'tool', 'PS1=ready> '], resume: ['bash', '--norc', '--noprofile', '-c', 'exec env "$@" bash --norc --noprofile', 'tool', 'PS1=ready> ', 'RESUMED=1'], rights: { full: ['RIGHTS=full'], ask: ['RIGHTS=ask'] }, memoryMb: 768, install: [] },
    { id: 'other', label: 'Other tool', command: ['env', 'PS1=other> ', 'bash', '--norc', '--noprofile'], memoryMb: 768, install: [] },
]));

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* THE BAR OF A CONVERSATION (25-12, variant A): "Chat" and "⋯"; Terminal, Assets, Binders and Settings are the menu's
   lines (#view-terminal, #view-assets, #view-lists, #folders keep their ids). One way to open a view, for every test:
   'chat' | 'terminal' | 'assets' | 'lists' | 'folders' (its settings). */
const VIEW_IDS = { chat: 'view-chat', terminal: 'view-terminal', assets: 'view-assets', lists: 'view-lists', folders: 'folders', settings: 'folders' };
export const viewId = (which) => { const id = VIEW_IDS[which]; if (!id) throw new Error(`unknown view ${which}`); return id; };
export async function openView(page, which) {
    const id = viewId(which);
    if (id !== 'view-chat') {
        const more = page.locator('#views-more');
        if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
    }
    await page.locator(`#${id}`).click();
}
/* Is the view offered: shown on the bar (chat), or a line the menu would show (not hidden by the page). */
export const hasView = (page, which) => page.evaluate((id) => { const e = document.getElementById(id); return Boolean(e) && !e.hidden && !e.closest('[hidden]:not(#views-menu)'); }, viewId(which));
/* Is it the view shown (aria-pressed on its button or its line). */
export const viewOn = async (page, which) => (await page.locator(`#${viewId(which)}`).getAttribute('aria-pressed')) === 'true';
/* The tmux servers of this computer's user, by name. */
const tmuxDir = () => join(process.env.TMUX_TMPDIR || '/tmp', `tmux-${process.getuid()}`);
const tmuxSockets = () => { try { return readdirSync(tmuxDir()); } catch { return []; } };
/* Taken down, and its socket taken away: a socket left behind would be looked at by every bench after. */
const tmuxDown = (line) => { spawnSync('tmux', ['-L', line, 'kill-server'], { stdio: 'ignore' }); rmSync(join(tmuxDir(), line), { force: true }); };
/* The name of a stand-in machine's tmux server, for a conversation. */
export const tmuxOf = (name) => `${process.env.FAKE_TMUX_PREFIX ?? 'e2e-'}clv-${name}`.slice(0, 40);

/* Starts everything; `t.after` takes it all down, tmux servers included. */
/* `tools`: other tools than the two plain shells (the pictures of the site are
   taken on this bench, with the names a reader knows). */
export async function bench(t, { stopDelayMs = 60_000, launchSeconds = '1', arrivalEveryMs, microphone, hears = () => 'said out loud', showScrollbars = false, mailReader, tools, answerFetcher, alertSend, serverRoomMs, historyEveryMs, tetherTargets, tetherConnectors, sshProbe, operators, members, beforeWarm, beforeSend, welcome = false, dataFiles = {}, boxOrigin, healthNow, timersNow, timersEveryMs, timersPollMs, ringGraceMs, boxSpeak, homeEnv = {} } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'clv-e2e-'));
    /* A speech-to-text engine that hears the same sentence whatever it is sent (`hears(n)`: the n-th one's, if given). */
    /* `engineKeys`: the authorization each request carried (Settings' key reaches the engine, and only it). */
    /* `engineLanguages`: the language each request asked for (null: none, left to the engine). */
    const engineKeys = [];
    const engineLanguages = [];
    const engine = createServer((request, response) => {
        engineKeys.push(request.headers.authorization ?? null);
        const parts = []; request.on('data', (c) => parts.push(c));
        request.on('end', () => {
            engineLanguages.push(/name="language"\r\n\r\n([^\r]*)/.exec(Buffer.concat(parts).toString('latin1'))?.[1] ?? null);
            response.end(JSON.stringify({ text: hears(engineLanguages.length - 1) }));
        });
    });
    await new Promise((ready) => engine.listen(0, '127.0.0.1', ready));
    process.env.FAKE_VM_DIR = dir;
    /* The stand-in machines' tmux servers are named after this bench: another
       run on the same computer (a check in another working tree) does not
       take them down when it ends, nor they its own. Those of a bench whose
       folder is gone (one started after it ended) are taken down here. */
    const id = dir.slice(-6);
    process.env.FAKE_TMUX_PREFIX = `e2e-${id}-`;
    for (const line of tmuxSockets()) {
        const of = /^e2e-([A-Za-z0-9]{6})-/.exec(line)?.[1];
        if (of && !existsSync(join(tmpdir(), `clv-e2e-${of}`))) tmuxDown(line);
    }
    /* "The hosting service" of private repositories: reached over a stand-in ssh (fake-ssh.mjs). */
    const sshRoot = join(dir, 'far');
    const gitSsh = installFakeSsh(sshRoot);
    process.env.FAKE_VM_LAUNCH_SECONDS = launchSeconds;
    /* The first start's welcome (features.mjs) already passed: these tests begin where a person who
       skipped it does (`welcome`: a fresh install, its welcome shown). */
    mkdirSync(join(dir, 'data'), { recursive: true });
    if (!welcome) writeFileSync(join(dir, 'data', 'features.json'), JSON.stringify({ welcomeDone: true }));
    /* `dataFiles`: files of the server's data there before it starts ({ 'backups.json': value }). */
    for (const [file, value] of Object.entries(dataFiles)) writeFileSync(join(dir, 'data', file), JSON.stringify(value));
    /* `tetherTargets`: Tether targets there from the start (a mailbox that leads nowhere: what is checked is the
       request and its decision, never a send). Tether's own store, as it writes it. */
    if (tetherTargets) {
        mkdirSync(join(dir, 'data', 'tether'), { recursive: true });
        const targets = Object.fromEntries(tetherTargets.map((x) => [x.id, { secrets: {}, config: {}, grants: {}, created: new Date().toISOString(), ...x }]));
        writeFileSync(join(dir, 'data', 'tether', 'state.json'), JSON.stringify({ v: 1, targets, stopped: {} }));
    }
    /* `operators`: accounts (an authenticating proxy in front: the page sends x-forwarded-email); `members`: those of them
       made members (people.json, as the page writes it). */
    if (members) writeFileSync(join(dir, 'data', 'people.json'), JSON.stringify({ admins: operators.filter((o) => !members.includes(o)), members }));
    const server = await startHome({
        ...(operators ? { operators } : {}),
        /* Held while the terminal opens before a line of the server is typed (e2e/wake-typing.e2e.mjs, #644). */
        ...(beforeWarm ? { beforeWarm } : {}),
        ...(beforeSend ? { beforeSend } : {}),
        /* `boxOrigin`: the address a voice box is told to fetch its program at (a test has no public one). */
        ...(boxOrigin ? { boxOrigin } : {}),
        /* `healthNow`: the clock of the machines' health (a test that makes an hour pass: e2e/quiet-alert.e2e.mjs). */
        ...(healthNow ? { healthNow } : {}),
        /* The clock of the timers (e2e/timers.e2e.mjs), how often they look, how often the page reads them, how long a box has to refuse a ring. */
        ...(timersNow ? { timersNow } : {}), ...(timersEveryMs ? { timersEveryMs } : {}), ...(timersPollMs ? { timersPollMs } : {}), ...(ringGraceMs !== undefined ? { ringGraceMs } : {}), ...(boxSpeak ? { boxSpeak } : {}),
        port: 0, dataDir: join(dir, 'data'), tools: tools ? readTools(JSON.stringify(tools)) : TOOLS, stopDelayMs, mailReader, gitLocalRemotes: true, gitSsh,
        /* A test machine may have little free disk: no reserve beyond the cap. */
        gitReserveBytes: 0,
        /* Three readers that are not models: what they say is decided by the test. */
        ...(answerFetcher ? { answerFetcher, answerEveryMs: 300 } : {}),
        wakeEveryMs: 300, ...(arrivalEveryMs === undefined ? {} : { arrivalEveryMs }), alertSend, talkEveryMs: 200, gitEveryMs: 300,
        /* After a restart, the tool is given a moment, not seconds, before it is told to read its chat again. */
        rereadAfterMs: 500,
        /* The ready-made machine is built only when a test asks for it. */
        shelfEveryMs: 0,
        /* A folder missing in a machine is given a moment, not seconds, before it is mounted again. */
        healthSettleMs: 200,
        /* `serverRoomMs`: what the server has left is taken as known this long (a test that changes it, FAKE_SERVER_ROOM, makes it short). */
        ...(serverRoomMs === undefined ? {} : { serverRoomMs }),
        /* `historyEveryMs`: a look for the curves this often (one a minute otherwise). */
        ...(historyEveryMs === undefined ? {} : { historyEveryMs }),
        /* `tetherConnectors`: Tether connectors of the test (a mailbox that answers what the test decides). */
        ...(tetherConnectors ? { tetherConnectors } : {}),
        /* `sshProbe`: a machine's host key, read from a stand-in (sshmachine.mjs). */
        ...(sshProbe ? { sshProbe } : {}),
        env: { ...process.env, ...(answerFetcher ? { CLAVARIUM_ANSWERER_URL: 'http://127.0.0.1:9/v1/chat/completions', CLAVARIUM_ANSWERER_MODELS: 'reader-one,reader-two,reader-three' } : {}), CLAVARIUM_TRANSCRIPTION_URL: `http://127.0.0.1:${engine.address().port}/v1/audio/transcriptions`,
            /* The programs' sources (#711): no network, none read by itself; local git folders accepted; the default one is nowhere unless a test says. */
            CLAVARIUM_BOX_SOURCES_REFRESH: '0', CLAVARIUM_BOX_SOURCES_LOCAL: '1', CLAVARIUM_BOX_SOURCE_URL: 'file:///nowhere/clavarium-gambeli.git', ...homeEnv },
        host: [process.execPath, join(HERE, 'fake-clavarium-host.mjs')],
        /* What the updater would write: an installation only once a test writes update.conf (updates.e2e.mjs). */
        updateState: join(dir, 'update', 'state.json'), updateConf: join(dir, 'update', 'update.conf'),
        /* What the backups would write (deploy/backups.mjs): written by the stand-in host's backup verbs. */
        backupStatus: join(dir, 'backup', 'status.json'),
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    /* `microphone`: a WAV file the browser will hear as its microphone. */
    const browser = await playwright.chromium.launch({ ...(microphone ? { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${microphone}`] } : {}), /* a headless browser hides its scroll bars: a test of a bar that comes and goes needs them */ ...(showScrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}) });
    const contexts = [];
    t.after(async () => {
        await browser.close();
        /* A conversation whose machine is still starting (a slow or loaded computer: the start outlasts the test) writes its
           steps in the folder as they happen: the server is closed, and the folder removed, only when none is starting. */
        const starting = async () => { try { return (await (await fetch(`${origin}/api/conversations`)).json()).some((c) => c.phase === 'building' || c.phase === 'restarting' || c.progress); } catch { return false; } };
        for (let end = Date.now() + 30_000; Date.now() < end && await starting();) await new Promise((r) => setTimeout(r, 100));
        server.closeAllConnections?.(); server.close(); engine.close();
        for (const line of tmuxSockets()) if (line.startsWith(`e2e-${id}-`)) tmuxDown(line);
        /* A program the closed server started and that still runs (a clone or a fetch through the stand-in
           ssh, its key being written) would go on writing in the folder while it is removed (ENOTEMPTY, seen
           with the private repository): every program working in it is stopped first. */
        spawnSync('pkill', ['-KILL', '-f', dir.replace(/[^\w/-]/g, '.')], { stdio: 'ignore' });
        /* Work still finishing in the closed server (a git read, a store being written) may add a file
           while the folder is removed: removing is tried again rather than failing the test. */
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });

    /* A person at a screen. `phone: true` is a small touch screen. */
    /* `locale`: the language the browser says it reads (a French device: 'fr-FR'). */
    /* `chapters`: what this tab opened before, among the folding chapters (all are folded at first):
       by default the ones most tests work in, kept open as a person who uses them would. `{}`: a new device. */
    async function person({ phone = false, at = '/', context: given, locale, as, chapters = { general: true, machine: true, access: true } } = {}) {
        const context = given ?? await browser.newContext({ ...(microphone ? { viewport: { width: 1200, height: 760 }, permissions: ['microphone'] } : phone ? { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } : { viewport: { width: 1200, height: 760 }, acceptDownloads: true }), ...(locale ? { locale } : {}), ...(as ? { extraHTTPHeaders: { 'x-forwarded-email': as } } : {}) });
        contexts.push(context);
        await context.addInitScript((open) => { try { if (sessionStorage.getItem('clavarium-chapters') === null) sessionStorage.setItem('clavarium-chapters', open); if (localStorage.getItem('clavarium-list') === null) localStorage.setItem('clavarium-list', 'open'); if (localStorage.getItem('clavarium-list-pin') === null) localStorage.setItem('clavarium-list-pin', 'on'); } catch { /* an opaque page */ } }, JSON.stringify(chapters));
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto(origin + at);
        const screen = () => page.evaluate(() => { const b = window.clavariumTerminal.buffer.active; let s = ''; for (let i = 0; i < b.length; i++) s += `${b.getLine(i).translateToString(true)}\n`; return s; });
        const until = async (what, check, ms = 20_000) => {
            const end = Date.now() + ms;
            for (;;) { if (await check()) return; if (Date.now() > end) throw new Error(`never happened: ${what}`); await wait(100); }
        };
        /* Its state's word, in English whatever the screen's language (data-word). */
        const state = () => page.locator('#state').evaluate((e) => e.dataset.word ?? e.textContent);
        const sees = async (text, ms) => { try { await until(`the terminal shows ${JSON.stringify(text)}`, async () => (await screen()).includes(text), ms); } catch (error) { error.message += `\n--- terminal at that moment ---\n${await screen().catch(() => '(unreadable)')}---`; throw error; } };
        /* Waits until a command has PRINTED `line` as its last line and the
           prompt is back under it. `sees` is not enough before measuring where
           text sits on the screen: the command typed is echoed first, and it
           holds its own output in quotes (echo "x" shows x at once), so `sees`
           can return before the command even ran -- then a `clear` and the
           real output move everything, and a click or a finger lands where
           the text no longer is. Under the load of the whole suite that gap
           is long enough to be hit. */
        const printed = (line, ms) => until(`the terminal printed ${JSON.stringify(line)}, and the prompt is back`, async () => {
            const rows = (await screen()).split('\n').map((row) => row.trimEnd());
            while (rows.length > 0 && rows.at(-1) === '') rows.pop();
            return rows.length >= 2 && rows.at(-2) === line && /^[a-z]+>$/.test(rows.at(-1));
        }, ms);
        /* Typed in its terminal: its Terminal tab first, if its chat is the one shown (a conversation whose chat is on
           opens on it after a reload or a rebuild). */
        const type = async (text) => {
            if ((await hasView(page, 'terminal')) && !(await viewOn(page, 'terminal'))) await openView(page, 'terminal');
            await page.locator('#terminal').click(); await page.keyboard.type(text); await page.keyboard.press('Enter');
        };
        const api = (path, body) => page.evaluate(async ([p, b]) => { const r = await fetch(p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; }, [path, body]);
        /* Creates a conversation from the page, as a person does, and waits for its terminal. Its chat is on from
           the start, as in the product (02-11); `chat: false` unticks it in "More": its terminal only. */
        async function create(name, tool = 'Shell', { onDisk = false, chat = true } = {}) {
            /* "+" is in the list: opened again first if a place folded it. */
            await unfold();
            await page.locator('#new').click();
            await page.fill('#newconv-name', name);
            if (onDisk) await page.locator('#newconv-work [data-work="disk"]').click();
            if (!chat) { await page.locator('#newconv-more > summary').click(); await page.locator('#newconv-chat').uncheck(); }
            await page.locator('#newconv-tools button', { hasText: tool }).click();
            await page.locator('#newconv-create').click();
            await until(`${name} is live`, async () => (await state()) === 'live', 30_000);
            await sees(tool === 'Shell' ? 'ready>' : 'other>');
            /* "+" folds the list now (14-11), as any pick that changes the right pane: open again, as tests found it. */
            await unfold();
            await fullSize(name);
        }
        /* THE LIST OPENED AGAIN, if a pick folded it (14-11, foldOnOpen in app.js: Settings, Assets, Access, New,
           the server gauge fold it on a wide screen unless it is pinned). The menu at the bottom left folds with it,
           so a test that clicks a second place first opens it, as a person does with """. Its button may be
           out of sight (a place has its own, .fold-here, which clicks it): it is clicked as they do. */
        async function unfold() {
            const folding = await page.evaluate(() => {
                const app = document.getElementById('app');
                if (app?.dataset.list !== 'folded' || innerWidth <= 700) return false;
                document.getElementById('fold').click();
                return true;
            });
            if (folding) await until('the list is open again', async () => page.evaluate(() => { const app = document.getElementById('app'); return app.dataset.list === 'open' && !app.classList.contains('sliding'); }));
        }
        /* ONE CONVERSATION OPENS AT START (16-12, 0.3.2-next.107): a person who can reach exactly one lands in it, on
           the bare address; its list is one Back away. A test that starts from the list goes Back to it, as they do. */
        async function fromTheOne() {
            await until('in its one conversation, opened at start', async () => page.evaluate(() => document.getElementById('app')?.dataset.view === 'room' && new URLSearchParams(location.search).has('c')), 20_000);
            /* Back is pressed again only while it is still in the conversation: on a loaded machine a first Back is sometimes lost
               to the page still settling after its start (seen 21-12, box-wifi, once in four). */
            const inList = async () => page.evaluate(() => document.getElementById('app')?.dataset.view === 'list' && !new URLSearchParams(location.search).has('c'));
            for (let attempt = 0; attempt < 3; attempt++) {
                if (await inList()) return;
                await page.goBack();
                const stop = Date.now() + 6000;
                while (Date.now() < stop && !(await inList())) await new Promise((r) => setTimeout(r, 200));
            }
            await until('Back, the list', inList);
        }
        /* A place of the menu at the bottom left ('settings', 'assets', 'access'), the list opened first if it was folded. */
        async function nav(which) { await unfold(); await page.locator(`#nav-${which}`).click(); }
        /* Waits until the terminal in the machine has the page's size. A screen
           that takes a terminal already open (bridge.mjs) sets it a line
           short, then right a moment later, so that the tool redraws: until
           the second size has arrived, the tool is still to be told of a
           change of size, and the shell, told while it draws its prompt,
           draws a second one -- after the output a test then reads (seen:
           "ready>" twice at the end of the copied screen). Typed only once
           the size is final, a test reads only what it typed. */
        async function fullSize(name) {
            const pane = () => spawnSync('tmux', ['-L', tmuxOf(name), 'list-panes', '-a', '-F', '#{pane_width}x#{pane_height}'], { encoding: 'utf8' }).stdout.trim();
            await until(`the terminal of ${name} has the page's size`, async () => pane() === await page.evaluate(() => `${window.clavariumTerminal.cols}x${window.clavariumTerminal.rows}`));
        }
        /* A place at the bottom left: 'assets' (the server's Assets), or 'map' (Access: people, conversations, assets; devices among the people). */
        async function openAccess(tab = 'map') {
            await unfold();
            if (tab === 'assets') {
                await page.locator('#nav-assets').click();
                await until('the Assets place is shown', async () => page.locator('#assets').isVisible());
                return;
            }
            await page.locator('#nav-access').click();
            await until('Access is shown', async () => (await page.locator('#access').isVisible()) && (await page.locator('#access-board').isVisible()));
        }
        /* In the server's Assets: the one "+ New", its kind, then its form. */
        async function addAsset(kind) {
            await openAccess('assets');
            await page.locator('#assets-new').click();
            await page.locator(`#assets-detail .as-kinds button[data-kind="${kind}"]`).click();
        }
        /* One asset opened in the server's Assets; its detail. */
        async function openAsset(kind, name) {
            await openAccess('assets');
            const row = page.locator(`#assets-rows .as-row[data-asset="${kind}:${name}"]`);
            await until(`${name} is listed in Assets`, async () => (await row.count()) === 1, 30_000);
            await row.click();
            await until(`${name} is opened`, async () => (await page.locator('#assets-detail h2').innerText().catch(() => '')).includes(name));
            return page.locator('#assets-detail');
        }
        /* Out of the Assets place, back where it was opened from (07-11: its bar has no "‹ Conversations" of its own;
           Back, as a person's browser or phone does). */
        async function leaveAssets() {
            for (let i = 0; i < 6 && await page.locator('#assets').isVisible(); i++) {
                /* One step at a time: the next Back only once this one is done (its address changed), never one too many. */
                const before = page.url();
                await page.goBack();
                for (let t = 0; t < 40 && page.url() === before && await page.locator('#assets').isVisible(); t++) await page.waitForTimeout(50);
                await page.waitForTimeout(100);
            }
            await until('the Assets place is closed', async () => !(await page.locator('#assets').isVisible()));
        }
        /* A folder is made in Assets. */
        async function newFolder(name) {
            await addAsset('folder');
            await page.fill('#folder-name', name);
            await page.locator('#folder-new button[type=submit]').click();
            await until(`${name} is listed in Assets`, async () => (await page.locator(`#assets-rows .as-row[data-asset="folder:${name}"]`).count()) === 1);
            await leaveAssets();
        }
        /* The files of a folder of the conversation shown: its Assets, that folder. */
        async function files(name) {
            if (!(await viewOn(page, 'assets'))) await openView(page, 'assets');
            const row = page.locator(`#cassets-rows .as-row[data-name="${name}"]`);
            await until(`${name} is in its Assets`, async () => (await row.count()) === 1);
            await row.click();
            /* A repository opens on its branches; its files are one click further. */
            if ((await row.getAttribute('data-asset')).startsWith('git:')) await page.locator('#cassets-detail button[data-act="files"]').click();
            await until(`the files of ${name}`, async () => await page.locator('#cassets-detail #files').isVisible());
        }
        /* What the conversation shown may do with it, set in its Assets tab (07-11, assets step 4): 'Read', 'Write', 'Use',
           or 'None' ('Off' says the same). Had already: its own row's picker; else "+ Give…", the row, its right, "Give".
           Then back to the tab it was on. */
        async function access(name, level) {
            const want = level === 'Off' ? 'None' : level;
            if (!(await viewOn(page, 'assets'))) await openView(page, 'assets');
            await until('its Assets tab is painted', async () => (await page.locator('#cassets').isVisible()) && (await page.locator('#cassets-rows .kit-aslist').count()) === 1);
            const row = page.locator(`#cassets-rows .as-row[data-name="${name}"]`);
            const mine = page.locator(`#cassets-detail .kit-access-here .kit-rights-pick`);
            if ((await row.count()) > 0) {
                await row.click();
                await until(`${name} is opened`, async () => (await mine.count()) === 1);
                await mine.locator('button', { hasText: want }).click();
                if (want === 'None') await until(`${name} is taken back`, async () => (await row.count()) === 0);
                else await until(`${name} is ${want}`, async () => (await mine.locator('button[aria-pressed=true]').innerText().catch(() => '')) === want);
            } else if (want !== 'None') {
                await page.locator('#cassets-attach').click();
                const offer = page.locator(`#cassets-detail .kit-aspick-row[data-name="${name}"]`);
                await until(`${name} is offered`, async () => (await offer.count()) === 1);
                await offer.click();
                const bar = page.locator('#cassets-detail .kit-aspick-give');
                await bar.locator('.kit-rights-pick button', { hasText: want }).click();
                await bar.locator('.kit-aspick-go').click();
                await until(`${name} is given`, async () => (await row.count()) === 1);
            }
            for (let i = 0; i < 4 && await page.locator('#cassets').isVisible(); i++) { await page.goBack(); await page.waitForTimeout(150); }
            await until('back from its Assets tab', async () => !(await page.locator('#cassets').isVisible()));
        }
        /* A repository of the conversation shown, its review: its Assets tab, the repository, "Open the review". */
        async function review(name) {
            if (!(await viewOn(page, 'assets'))) await openView(page, 'assets');
            const row = page.locator(`#cassets-rows .as-row[data-asset="git:${name}"]`);
            await until(`${name} is in its Assets`, async () => (await row.count()) === 1);
            await row.click();
            await page.locator('#cassets-detail button[data-act="review"]').click();
        }
        /* A chapter of "This conversation" is unfolded, if it is not already. */
        async function chapter(key) {
            const box = page.locator(`details.chapter[data-chapter="${key}"]`);
            /* In a tab of its page not shown: that tab first. */
            const [sheet, tab] = await box.evaluate((d) => [d.closest('.sheet')?.id ?? '', d.closest('.settings-group.tab-off')?.dataset.group ?? '']);
            if (tab) await page.locator(`#${sheet} .settings-tabs button[data-group="${tab}"]`).click();
            if (!(await box.evaluate((d) => d.open))) await box.locator(':scope > summary').click();
        }
        /* A shared device's bar has a "..." menu; the owner's has none any more (everything of it is in sight). */
        async function menu() { if (await page.locator('#menu').isVisible() && (await page.locator('header').getAttribute('data-menu')) !== 'open') await page.locator('#menu').click(); }
        /* On a phone: the keys behind "More". */
        async function more() { if ((await page.locator('#keys').getAttribute('data-more')) !== 'true') await page.locator('#keys-more').click(); }
        return { page, context, errors, screen, until, state, sees, printed, type, api, create, unfold, fromTheOne, nav, fullSize, openAccess, addAsset, openAsset, leaveAssets, newFolder, files, access, review, chapter, menu, more };
    }
    return { origin, dir, server, person, browser, sshRoot, engineKeys, engineLanguages, engineUrl: `http://127.0.0.1:${engine.address().port}/v1/audio/transcriptions` };
}
