import { handleSeenSize } from './seen-size.mjs';
import { handleBoxStep } from './box-step.mjs';
import { Rooms } from './rooms.mjs';
import { Catalogue } from './catalog.mjs';
/* The server. Loopback only: what faces the internet is the edge in front of it.
 *
 * Two ways to run it:
 *
 *   node server/main.mjs --host "sudo -n /usr/local/sbin/clavarium-host" --data /path/to/data \
 *        [--operators you@example.com --public-origin https://clav.example.com]
 *       conversations are VMs, created from the page. --host is how the one
 *       privileged program is reached (deploy/clavarium-host); the data
 *       directory must be the one that program was told (/etc/clavarium/host.conf).
 *       With --operators, an authenticating proxy must stand in front: see gate.mjs
 *
 *   node server/main.mjs --command "your-tool" --cwd /path/to/work
 *       no VM: one tool on this machine, at /?c=<name>. For development.
 */
import { readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pty from 'node-pty';
import { attachBridge } from './bridge.mjs';
import { attachCommand } from './tmux.mjs';
import { handleApi, readBody, giveResource } from './api.mjs';
import { Proposals, SETTINGS } from './proposals.mjs';
import { Conversations, DRAWN_MS, Refusal } from './conversations.mjs';
import { HISTORY_LOOK_MS } from './retention.mjs';
import { Store, JsonFile } from './store.mjs';
import { Instance } from './instance.mjs';
import { loadTools, screenRules } from './tools.mjs';
import { SigninHelp, typeInto } from './signinhelp.mjs';
import { Vms, runner, HostTally } from './vm.mjs';
import { Resources, WORK_TAB } from './resources.mjs';
import { download } from './files.mjs';
import { makeGate, makeHostCheck, makeOriginCheck, readOperators } from './gate.mjs';
import { People, roomUsed } from './people.mjs';
import { memberRoute, gate as accessGate } from './access.mjs';
import { Shortcuts } from './shortcuts.mjs';
import { hearBox, Dictation } from './voice.mjs';
import QRCode from 'qrcode';
/* The one QR maker of the server: the text in, an SVG out, nothing sent anywhere (boxes, backups, the address of a screen). */
const svgQr = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
import { removeDevices } from './devicesgone.mjs';
import { Vault } from './vault.mjs';
import { Annotations, annotateConnector } from './annotations.mjs';
import { VERSION as BEAT_VERSION } from './beat.mjs';
import { Secrets, RUNNER } from './secrets.mjs';
import { scan, secretRef } from './secret-scan.mjs';
import { Network } from './network.mjs';
import { Answerer, answererConfig } from './answerer.mjs';
import { Dockets, copyPlans } from './dockets.mjs';
import { PULSE_MS } from 'clavarium-parley/ui';
import { Wakeups, TypingWatch, CALL_PATH } from './wakeups.mjs';
import { Alerts } from './alerts.mjs';
import { Talk, escapeCommand } from './talk.mjs';
import { Toolbox } from './toolbox.mjs';
import { Guide, commonText } from './guide.mjs';
/* How long after the start every machine awake gets its guide again (main.mjs, 18-12). */
const GUIDE_AFTER_START_MS = 90_000;
/* The longest one request may take, its body included (#680): a 2 GB file sent at 1 Mbit/s. */
export const REQUEST_MS = 6 * 3600_000;
import { SignInMailboxes } from './signin.mjs';
import { Mailboxes, recentMessages } from './mailbox.mjs';
import { Grants } from './grants.mjs';
import { Ownership } from './ownership.mjs';
import { declareCoreTypes } from './assettypes.mjs';
import { Groups } from './groups.mjs';
import { GitReview } from './gitpush.mjs';
import { machinesUsing } from './sshmachine.mjs';
import { GitAccess } from './gitaccess.mjs';
import { GitChecks } from './gitchecks.mjs';
import { GitKeeper } from './gitkeeper.mjs';
import { GitRunner } from './gitrunner.mjs';
import { Shelf } from './shelf.mjs';
import { Health, RESTART_OUTSIDE, TOOLS_HOST_PATTERN } from './health.mjs';
import { say as lineSay, plain } from './linewords.mjs';
import { WeeklyFresh, freshText, FRESH_SAID, EVERY_MS as WEEKLY_FRESH_EVERY_MS } from './freshstart.mjs';
import { Revive } from './revive.mjs';
import { LinkGuard, removedLine, toolLine } from './linkguard.mjs';
import { Setup } from './setup.mjs';
import { Capacity } from './capacity.mjs';
import { packageFile, PARLEY } from './parley.mjs';
import { Updates } from './updates.mjs';
import { Certificate } from './certificate.mjs';
import { Operators } from './operators.mjs';
import { HealthReact } from './healthreact.mjs';
import { HealthDocket } from './healthdocket.mjs';
import { MachinesMove } from './machinesmove.mjs';
import { Wifi } from './wifi.mjs';
import { MeshCentral } from './meshcentral.mjs';
import { Binders } from './binders.mjs';
import { Tethers, REQUESTS, TIMERS_TARGET, offeredWith } from './tethers.mjs';
import { Timers, timersConnector, RING_MAX_MS } from './timers.mjs';
import { Planning } from './planning.mjs';
import { McpOAuth } from './mcpoauth.mjs';
import { Browsers } from './browsers.mjs';
import { Pages } from './pages.mjs';
import { pagesConnector, PAGE_TARGET } from './pagetools.mjs';
import { handlePage, handlePagesApi, attachPages, pageBuild } from './pagehttp.mjs';
import { Accounts } from './accounts.mjs';
import { ServerLogs } from './serverlogs.mjs';
import { Profiler, AutoProfile } from './profile.mjs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { History, STEP_MS as HISTORY_STEP_MS } from './history.mjs';
import { Events } from './events.mjs';
import { Bundles } from './bundle.mjs';
import { migrateData } from './dataformat.mjs';
import { VmWatch } from './vmwatch.mjs';
import { Watchdog } from './watchdog.mjs';
import { MachineList } from './machinelist.mjs';
import { WakeLearn } from './wakelearn.mjs';
import { BoxCollect } from './boxcollect.mjs';
import { programReader } from './boxprogram.mjs';
import { BoxSources, GAMBELI_URL, flashImageFrom } from './boxsources.mjs';
import { Boxes, handleBoxes, voiceboxConnector, castRights, syncTargets, PAIR_PATH as BOX_PAIR_PATH, FIRMWARE_PATH as BOX_FIRMWARE_PATH, CAST_PATH, CAST_MAX } from './boxes.mjs';
import { Pocket } from './pocket.mjs';
import { Speech } from './speech.mjs';
import { Features, handleFeatures, cached } from './features.mjs';
import { Desks, handleDesktop } from './desktop.mjs';
import { ApiKeys, handleExternal, handleApiKeys, statusOf } from './apikeys.mjs';
import { Backups, handleBackup } from './backups.mjs';
import { RelayJoin, handleRelayJoin, RELAY_JOIN_PATH } from './relayjoin.mjs';
import { WebSocketServer } from 'ws';
import { attachConsole } from './sshconsole.mjs';
import { copyWorkFolder } from './copywork.mjs';
import { Beat, beatWanted } from './beat.mjs';
import { accessesOf, relinkAccesses } from './carry.mjs';
import { Jobs, withUpdates } from './jobs.mjs';
import { KITS } from './pagetemplates.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAINTENANCE = 'deploy/maintenance.html';
export const FILES = {
    '/': ['web/index.html', 'text/html; charset=utf-8'],
    '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
    '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
    '/voice.js': ['web/voice.js', 'text/javascript; charset=utf-8'],
    '/pages-ui.js': ['web/pages-ui.js', 'text/javascript; charset=utf-8'],
    /* The screenshot of each template of the picker (pagetemplates.mjs, KITS), made by tools/page-previews.mjs. */
    ...Object.fromEntries(KITS.map((k) => [k.preview, [`web${k.preview}`, 'image/jpeg']])),
    '/icon.svg': ['web/icon.svg', 'image/svg+xml'],
    '/icon-192.png': ['web/icon-192.png', 'image/png'],
    '/icon-512.png': ['web/icon-512.png', 'image/png'],
    '/manifest.webmanifest': ['web/manifest.webmanifest', 'application/manifest+json'],
    '/sw.js': ['web/sw.js', 'text/javascript; charset=utf-8'],
    '/voice-core.js': ['web/voice-core.js', 'text/javascript; charset=utf-8'],
    /* The wake word (Settings > This device): its rule, and the box's detector in WebAssembly, asked for only once turned on. */
    '/wake-core.js': ['web/wake-core.js', 'text/javascript; charset=utf-8'],
    '/wake/mww.js': ['web/wake/mww.js', 'text/javascript; charset=utf-8'],
    '/wake/mww.wasm': ['web/wake/mww.wasm', 'application/wasm'],
    '/wake/wake.tflite': ['web/wake/wake.tflite', 'application/octet-stream'],
    /* The other words offered (#540, wake-core.js WAKE_WORDS): ESPHome's microWakeWord models, Apache-2.0. */
    '/wake/hey_jarvis.tflite': ['web/wake/hey_jarvis.tflite', 'application/octet-stream'],
    '/wake/okay_nabu.tflite': ['web/wake/okay_nabu.tflite', 'application/octet-stream'],
    '/wake/alexa.tflite': ['web/wake/alexa.tflite', 'application/octet-stream'],
    '/wake/hey_mycroft.tflite': ['web/wake/hey_mycroft.tflite', 'application/octet-stream'],
    '/icons.js': ['web/icons.js', 'text/javascript; charset=utf-8'],
    '/links.js': ['web/links.js', 'text/javascript; charset=utf-8'],
    '/accessboard.js': ['web/accessboard.js', 'text/javascript; charset=utf-8'],
    '/features.js': ['web/features.js', 'text/javascript; charset=utf-8'],
    '/kit.js': ['web/kit.js', 'text/javascript; charset=utf-8'],
    /* A voice box over its USB cable, and its Wi-Fi list's words (#673). */
    '/boxcable.js': ['web/boxcable.js', 'text/javascript; charset=utf-8'],
    '/boxusb.js': ['web/boxusb.js', 'text/javascript; charset=utf-8'],
    '/usbwindow.js': ['web/usbwindow.js', 'text/javascript; charset=utf-8'],
    '/boxone.js': ['web/boxone.js', 'text/javascript; charset=utf-8'],
    '/seen.js': ['web/seen.js', 'text/javascript; charset=utf-8'],
    /* The chat beside a file shown (the same chat, moved): app.js preview. */
    '/chatdock.js': ['web/chatdock.js', 'text/javascript; charset=utf-8'],
    '/askline.js': ['web/askline.js', 'text/javascript; charset=utf-8'],
    /* A file shown as text: its language, by its name or its #! line (app.js preview colours it). */
    '/code-lang.js': ['web/code-lang.js', 'text/javascript; charset=utf-8'],
    '/machinesize.js': ['web/machinesize.js', 'text/javascript; charset=utf-8'],
    /* What changed, version by version (Settings, Updates: the dot on the version; app.js lookNews). */
    '/whats-new.json': ['web/whats-new.json', 'application/json; charset=utf-8'],
    /* The desk, the home page (desktop.mjs keeps its places). */
    '/desk.js': ['web/desk.js', 'text/javascript; charset=utf-8'],
    /* The timers panel of a conversation's Assets: tiles that count down (timers.mjs keeps them). */
    '/timers.js': ['web/timers.js', 'text/javascript; charset=utf-8'],
    /* Its meal planning, above the tiles: "Diner 20:00" and its steps (planning.mjs). */
    '/planning.js': ['web/planning.js', 'text/javascript; charset=utf-8'],
    /* The same, in the conversation's chat: a pill, a drawer or a panel, an alert above the box (#720). */
    '/timerchat.js': ['web/timerchat.js', 'text/javascript; charset=utf-8'],
    /* A mail file (.eml) read as a mail program shows it (the file viewer, app.js showMail). */
    '/mail-view.js': ['web/mail-view.js', 'text/javascript; charset=utf-8'],
    '/gitgraph.js': ['web/gitgraph.js', 'text/javascript; charset=utf-8'],
    /* The page shown while an update stops this server (app.js goes to it); the front serves the same file while it is down. */
    '/maintenance.html': [MAINTENANCE, 'text/html; charset=utf-8'],
    /* The review's diff, drawn by diff2html (vendored, pinned: web/vendor/diff2html/LICENSE). */
    '/vendor/diff2html.js': ['web/vendor/diff2html/diff2html-ui-slim.min.js', 'text/javascript; charset=utf-8'],
    '/vendor/diff2html.css': ['web/vendor/diff2html/diff2html.min.css', 'text/css; charset=utf-8'],
    /* Tether's own module that flashes a device from this browser (ui/device-flash.js), and what it loads. */
    '/vendor/tether/jobs.js': [packageFile('clavarium-tether', 'ui/jobs.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/device-flash.js': [packageFile('clavarium-tether', 'ui/device-flash.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/device-log.js': [packageFile('clavarium-tether', 'ui/device-log.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/device-talk.js': [packageFile('clavarium-tether', 'ui/device-talk.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/improv.js': [packageFile('clavarium-tether', 'ui/improv.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/vendor/esptool-0.6.1.js': [packageFile('clavarium-tether', 'ui/vendor/esptool-0.6.1.js'), 'text/javascript; charset=utf-8'],
    '/vendor/tether/vendor/web-serial-polyfill-1.0.15.js': [packageFile('clavarium-tether', 'ui/vendor/web-serial-polyfill-1.0.15.js'), 'text/javascript; charset=utf-8'],
    /* Tether lends its USB port to the modules from 0.1.12: its file is served only where the installed Tether has it (else 404, and the page keeps the old way). */
    ...(existsSync(packageFile('clavarium-tether', 'ui/usb-port.js')) ? { '/vendor/tether/usb-port.js': [packageFile('clavarium-tether', 'ui/usb-port.js'), 'text/javascript; charset=utf-8'] } : {}),
    '/vendor/xterm.js': [packageFile('@xterm/xterm', 'lib/xterm.js'), 'text/javascript; charset=utf-8'],
    '/vendor/xterm.css': [packageFile('@xterm/xterm', 'css/xterm.css'), 'text/css; charset=utf-8'],
    '/vendor/fit.js': [packageFile('@xterm/addon-fit', 'lib/addon-fit.js'), 'text/javascript; charset=utf-8'],
    /* A PDF is drawn by the page itself, on a canvas: asked for only when one is previewed. */
    '/vendor/parley-ui.js': [packageFile(PARLEY, 'ui/parley-ui.js'), 'text/javascript; charset=utf-8'],
    '/vendor/parley-ui.css': [packageFile(PARLEY, 'ui/parley-ui.css'), 'text/css; charset=utf-8'],
    /* Its icons (Lucide, copied in Parley): the chat's, and this page's own. */
    '/vendor/parley-icons.js': [packageFile(PARLEY, 'ui/parley-icons.js'), 'text/javascript; charset=utf-8'],
    /* Its kit (the switch...): the chat's pieces, this page's too -- one implementation (web/kit.js gives them on). */
    '/vendor/parley-kit.js': [packageFile(PARLEY, 'ui/parley-kit.js'), 'text/javascript; charset=utf-8'],
    /* Binder's screen: it draws the lists, this page gives it a place (Lists). */
    '/vendor/binder-ui.js': [packageFile('clavarium-binder', 'ui/binder-ui.js'), 'text/javascript; charset=utf-8'],
    '/vendor/binder-ui.css': [packageFile('clavarium-binder', 'ui/binder-ui.css'), 'text/css; charset=utf-8'],
    '/vendor/binder-en.json': [packageFile('clavarium-binder', 'ui/texts/en.json'), 'application/json; charset=utf-8'],
    '/vendor/binder-fr.json': [packageFile('clavarium-binder', 'ui/texts/fr.json'), 'application/json; charset=utf-8'],
    '/vendor/pdf.mjs': [packageFile('pdfjs-dist', 'build/pdf.min.mjs'), 'text/javascript; charset=utf-8'],
    '/vendor/pdf.worker.mjs': [packageFile('pdfjs-dist', 'build/pdf.worker.min.mjs'), 'text/javascript; charset=utf-8'],
    /* Office files shown (02-11), read in the page alone -- the file goes nowhere: spreadsheets by SheetJS
       (Apache-2.0, from its own site: its npm copy is old), Word by mammoth (BSD-2). Asked for only when one is opened. */
    '/vendor/xlsx.js': [packageFile('xlsx', 'dist/xlsx.full.min.js'), 'text/javascript; charset=utf-8'],
    '/vendor/mammoth.js': [packageFile('mammoth', 'mammoth.browser.min.js'), 'text/javascript; charset=utf-8'],
    /* Drawings in the chat (```mermaid), at the version package.json fixes: asked for only when one is shown. */
    '/vendor/mermaid.js': [packageFile('mermaid', 'dist/mermaid.min.js'), 'text/javascript; charset=utf-8'],
    /* Code coloured in the chat and in a file shown as text: Prism and the languages it is given, one file; asked for only when code is shown. */
    '/vendor/prism.js': [['web/prism-manual.js', ...['core', 'clike', 'markup', 'css', 'javascript', 'typescript', 'json', 'python', 'bash', 'markup-templating', 'php', 'sql', 'yaml', 'diff', 'markdown', 'ini', 'apacheconf', 'toml', 'c', 'cpp', 'go', 'rust', 'java', 'ruby']
        .map((l) => packageFile('prismjs', `components/prism-${l}.min.js`))], 'text/javascript; charset=utf-8'],
};
/* Formulas in the chat are drawn by Parley with its own copy of KaTeX, loaded on the first formula
   (the page tells it where: /vendor/katex/katex.mjs): served as Parley ships it, fonts included. */
try {
    const katex = packageFile(PARLEY, 'ui/vendor/katex');
    FILES['/vendor/katex/katex.mjs'] = [`${katex}/katex.mjs`, 'text/javascript; charset=utf-8'];
    FILES['/vendor/katex/katex.min.css'] = [`${katex}/katex.min.css`, 'text/css; charset=utf-8'];
    for (const font of readdirSync(`${katex}/fonts`)) if (/^[\w.-]+\.woff2$/.test(font)) FILES[`/vendor/katex/fonts/${font}`] = [`${katex}/fonts/${font}`, 'font/woff2'];
} catch { /* a Parley without it: formulas shown as their text */ }

/* Nothing loads from anywhere else, and nothing may frame the page. */
const HEADERS = {
    /* WebAssembly may be compiled (the wake word's detector); script itself still only from here, never eval. */
    'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
};
/* The maintenance page is ONE file, its script in it: the front (Caddy) serves it alone while this
   server is down. Here its script is allowed by its hash, and nothing else inline. */
/* The text of the first inline script of a page, whatever the case or the attributes of its tag. */
export const inlineScript = (html) => /<script\b[^>]*>([\s\S]*?)<\/script[^>]*>/i.exec(String(html ?? ''))?.[1] ?? '';
export const MAINTENANCE_HEADERS = (() => {
    const script = inlineScript(readFileSync(ROOT + MAINTENANCE, 'utf8'));
    const hash = createHash('sha256').update(script).digest('base64');
    return { ...HEADERS, 'content-security-policy': HEADERS['content-security-policy'].replace("script-src 'self' 'wasm-unsafe-eval';", `script-src 'sha256-${hash}';`) };
})();

export function option(argv, name, fallback) {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
}

/* A tmux inside a tmux refuses to start: the variable does not travel. */
const withoutTmux = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => key !== 'TMUX' && key !== 'TMUX_PANE'));

const REFUSED = 'This Clavarium belongs to someone else: your account is not one of its operators.\n';

/* WHAT THE GATE ASKS OF THE STORES (access.mjs, a member's targets): things named by a request, found as the stores
   find them. Never a decision: that is the gate's. */
function memberContext({ email, ownership, people, resources, rooms, binders, tethers, talk, query }) {
    const record = (id) => { try { return binders?.act('get', { id }, '')?.data ?? null; } catch { return null; } };
    const resourceAsset = (name) => { const kind = resources?.get?.(String(name ?? ''))?.type; return ownership?.assetOf(kind === 'git' || kind === 'mailbox' ? kind : 'folder', String(name ?? '')) ?? ''; };
    return {
        asset: (type, name) => ownership?.assetOf(type, name) ?? '',
        resourceAsset,
        subjectOf: (b) => { const s = typeof b?.subject === 'string' ? b.subject.trim() : b?.email ? `person:${b.email}` : ''; return s.startsWith('person:') ? `person:${s.slice(7).trim().toLowerCase()}` : s; },
        /* The AIs words go to, as rooms.say delivers them: those named (a name not an AI of it is refused there), or its
           host alone. */
        roomAIs: (id, to) => { try { const r = rooms.get(id); const ais = r.members.filter((m) => m.kind === 'ai'); const named = Array.isArray(to) && to.length ? ais.filter((m) => to.includes(m.id)) : []; return (named.length ? named : ais.filter((m) => m.id === r.host)).map((m) => m.ref); } catch { return []; } },
        /* A list as Binder's store finds it: its id; else its title, any case, among lists not archived -- one only. */
        listId: (given) => {
            const g = String(given ?? '').replace(/\s+/g, ' ').trim().slice(0, 100); const all = binders?.lists?.() ?? [];
            const byId = all.find((l) => l.id === g); if (byId) return byId.id;
            const named = all.filter((l) => !l.archived && l.title.toLowerCase() === g.toLowerCase());
            return named.length === 1 ? named[0].id : null;
        },
        /* A Tether target as the registry names it: a voice box's, its box; a device or the requests to the AI, none. */
        tetherAsset: (id) => { const t = (() => { try { return tethers?.store?.().target(String(id ?? '')); } catch { return undefined; } })(); if (!t) return ''; if (t.kind === 'voicebox') return t.config?.box ? `box:${t.config.box}` : ''; if (t.kind === 'device' || t.connector === 'annotepage' || t.connector === 'timers' || t.connector === 'page') return ''; return ownership?.assetOf('access', t.id) ?? ''; },
        /* The conversations a Tether target is given to (its grants, Tether's own), by name. */
        tetherGivenTo: (id) => { try { return Object.entries(tethers?.store?.().target(String(id ?? ''))?.grants ?? {}).filter(([who, g]) => who.startsWith('conversation:') && g?.level && g.level !== 'none').map(([who]) => who.slice(13)); } catch { return []; } },
        recordList: (id) => record(id)?.list?.id ?? null,
        /* A call waiting for a person (Tether), by its id: who asks, and what it uses. */
        approval: (id) => { try { return tethers?.waiting?.(String(id ?? '')) ?? null; } catch { return null; } },
        /* What its registry asks of whoever says yes to a setting its AI proposed (proposals.mjs, #618). */
        proposalGate: (name, card) => talk?.proposals?.gate(name, card, { assetOf: resourceAsset }) ?? null,
        /* Undoing a no: the rights of saying yes to it. */
        proposalUndoGate: (name, token) => talk?.proposals?.undoGate(name, String(token ?? '')) ?? null,
        /* The conversation an address names (?c=). */
        conversationAsked: () => String(query.get('c') ?? ''),
        /* The room an address names (?room=): dictation said in it (#515). */
        roomAsked: () => String(query.get('room') ?? ''),
        /* An autonomy running (Tether's lease), by its id: who holds it, and what it uses (#515). */
        lease: (id) => { try { return tethers?.lease?.(String(id ?? '')) ?? null; } catch { return null; } },
        recordOwners: (id) => (record(id)?.record?.owners ?? []).filter((o) => String(o).startsWith('conversation:')),
        /* Files: a conversation's work folder (its terminal), else the folder, repository or mailbox named. */
        /* (A file of its work folder that its chat holds -- shown by the AI, cited, attached -- is read with the chat: a
           member given the chat alone opens what the chat shows it, and nothing else of the folder. Was the device's door's, 15-12.) */
        /* A conversation's work folder (16-12, the owner's rule): its people's, as they have the conversation -- read
           gives read, write gives write. */
        filesTargets: (letter) => (query.get('r') === 'work' ? [{ asset: `conversation:${query.get('c') ?? ''}`, letter }] : [{ asset: resourceAsset(query.get('r') ?? ''), letter: letter === 'w' && resources?.get?.(query.get('r') ?? '')?.type === 'mailbox' ? 'never' : letter, why: 'A mailbox is a copy of the mail: nothing can be added to it here.' }]),
    };
}

function serve(port, conversations, resources, { gate = () => 'local', memberGate = () => undefined, personOf = null, originOk, hostOk = () => true, shortcuts, voice, sharing, secrets, network, signin, mailboxes, gitReview, platform, answerer, wakeups, alerts, talk, gitAccess, gitKeeper, shelf, health, setup, guide, repair, capacity, updates, instance = new Instance(), certificate, team, reacting, machinesMove, serverLogs, history, events, bundles, wifi, binders, meshcentral, tethers, accounts, groups, boxes, catalogue, rooms, machineList, features, apikeys, relayJoin, desks, annotations, timers = null, ownership = null, speaker = null, backups = null, pages = null } = {}) {
    /* Its manifest carries the name of this Clavarium, or the one a device chose (instance.mjs). */
    const sendManifest = (response, url) => response.writeHead(200, { ...HEADERS, 'content-type': 'application/manifest+json' }).end(instance.manifest(new URL(url ?? '/', 'http://local').searchParams.get('name') ?? undefined));
    const sendFile = async (response, file) => {
        /* Several files are one, in their order. */
        /* A file the installed tool does not ship (Tether's usb-port.js before 0.1.12) is a 404: the page then takes the old way. */
        const body = await (Array.isArray(file[0]) ? Promise.all(file[0].map((f) => readFile(f.startsWith('/') ? f : ROOT + f))).then((all) => Buffer.concat(all.flatMap((b) => [b, Buffer.from('\n;\n')]))) : readFile(file[0].startsWith('/') ? file[0] : ROOT + file[0])).catch(() => null);
        if (!body) { response.writeHead(404, HEADERS).end(); return; }
        response.writeHead(200, { ...(file[0] === MAINTENANCE ? MAINTENANCE_HEADERS : HEADERS), 'content-type': file[1] }).end(body);
    };
    /* A file shown on a TV (a prototype, administrators only): one of a conversation's work folder, read as its Files
       read it (files.mjs, inside it, never a link out of it); its type by its name. */
    const CAST_KINDS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac' };
    const castFile = async (conversation, path) => {
        const c = conversations.list().find((x) => x.name === conversation);
        if (!c) throw Object.assign(new Error('No such conversation.'), { status: 404 });
        if (c.work !== 'kept') throw Object.assign(new Error('This conversation works on the disk of its machine: its files are not kept here.'), { status: 404 });
        const file = await download(resources.workFolder(c.name), path);
        if (file.size > CAST_MAX) { file.stream.destroy(); throw Object.assign(new Error('Too large to show (20 MB at most).'), { status: 413 }); }
        const parts = []; for await (const piece of file.stream) parts.push(piece);
        return { bytes: Buffer.concat(parts), type: CAST_KINDS[String(file.name).split('.').pop().toLowerCase()] ?? '' };
    };
    const server = createServer(async (request, response) => {
        /* Local mode: a request addressed to another name than this machine's is refused, page and API alike (#650,
           gate.mjs makeHostCheck). */
        if (!hostOk(request.headers)) { response.writeHead(403, HEADERS).end(); return; }
        const { pathname } = new URL(request.url ?? '/', 'http://local');
        /* An update about to stop this server (updates.mjs, notice): said on every answer, so that
           every page hears it at its next question, whatever it asks. */
        try { const notice = updates?.notice(); if (notice) response.setHeader('x-clavarium-update', notice); } catch { /* never in the way of an answer */ }
        /* The version that answers, to the page's own questions: a page loaded before an update starts again (app.js). */
        /* Not to a program at /api/ext/: what it may read, its key says (apikeys.mjs). */
        if (platform?.version && ((pathname.startsWith('/api/') && !pathname.startsWith('/api/ext/')) || pathname.startsWith('/c/api/'))) response.setHeader('x-clavarium-version', platform.version);
        /* An address that wakes a tool, called from outside by what its owner
           runs elsewhere: the address is the right. Nothing else is looked at,
           and nothing is said back but what happened. See wakeups.mjs. */
        if (wakeups && pathname.startsWith(CALL_PATH)) {
            const say = (status, body) => response.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
            if (request.method !== 'POST') { say(405, { error: 'Call this address with POST.' }); return; }
            let text = ''; let over = false;
            for await (const piece of request) { text += piece; if (text.length > 4096) { over = true; break; } }
            if (over) { say(413, { error: 'Too long.' }); return; }
            const happened = await wakeups.call(pathname.slice(CALL_PATH.length), text);
            if (happened === undefined) { say(404, { error: 'Not found.' }); return; }
            say(happened === 'typed' ? 202 : happened === 'capped' ? 429 : 409, { woken: happened === 'typed', why: happened });
            return;
        }
        /* A voice box pairing: under /c/, no sign-on; the one-use code is the right (boxes.mjs). */
        /* A firmware a box fetches to update itself: the one-use token in the address is the right. */
        if (boxes && pathname.startsWith(BOX_FIRMWARE_PATH) && request.method === 'GET') {
            const bytes = boxes.image(pathname.slice(BOX_FIRMWARE_PATH.length));
            if (!bytes) { response.writeHead(404, HEADERS).end(); return; }
            response.writeHead(200, { ...HEADERS, 'content-type': 'application/octet-stream', 'content-length': bytes.length, 'cache-control': 'no-store' }).end(bytes);
            return;
        }
        if (boxes && pathname === BOX_PAIR_PATH) {
            const say = (status, body) => response.writeHead(status, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
            if (request.method !== 'POST') { say(405, { error: 'Call this address with POST.' }); return; }
            let text = ''; let over = false;
            for await (const piece of request) { text += piece; if (text.length > 4096) { over = true; break; } }
            if (over) { say(413, { error: 'Too long.' }); return; }
            try { say(200, boxes.pair(JSON.parse(text || '{}'))); } catch (error) { say(error.status ?? 400, { error: error instanceof SyntaxError ? 'Not JSON.' : error.message }); }
            return;
        }
        /* Another home joins this machine's relay: under /c/, no sign-on; the one-time code is the right (relayjoin.mjs). */
        if (relayJoin && pathname === RELAY_JOIN_PATH) { await handleRelayJoin(request, response, relayJoin, HEADERS); return; }
        /* THE DOOR FOR PROGRAMS (apikeys.mjs): an API key is the right, never the gate -- the front lets
           /api/ext/ through without sign-on, and strips the identity headers there. */
        if (apikeys && (pathname === '/api/ext' || pathname.startsWith('/api/ext/'))) {
            await handleExternal(request, response, { keys: apikeys.keys, status: apikeys.status, chats: apikeys.chats, rooms: apikeys.rooms, boxes: apikeys.boxes, reminders: apikeys.reminders, binder: apikeys.binder, jobs: apikeys.jobs, diagnostics: apikeys.diagnostics, events, headers: HEADERS, originOk, version: platform?.version ?? null });
            return;
        }
        /* WHAT A TV WAS TOLD TO SHOW (16-12, a prototype, boxes.mjs CAST_PATH): the token names one item, nothing else
           is served; any other address, or one past its time, is 404. The address is never written in a log. */
        if (boxes && pathname.startsWith(CAST_PATH) && (request.method === 'GET' || request.method === 'HEAD')) {
            const item = boxes.castItem(pathname.slice(CAST_PATH.length));
            if (!item) { response.writeHead(404, HEADERS).end(); return; }
            const size = item.bytes.length;
            const base = { ...HEADERS, 'content-type': item.type, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'referrer-policy': 'no-referrer' };
            const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ''));
            if (range && (range[1] || range[2])) {
                const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
                const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
                if (start > end || start >= size) { response.writeHead(416, { ...base, 'content-range': `bytes */${size}` }).end(); return; }
                response.writeHead(206, { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
                response.end(request.method === 'HEAD' ? undefined : item.bytes.subarray(start, end + 1));
                return;
            }
            response.writeHead(200, { ...base, 'content-length': size }).end(request.method === 'HEAD' ? undefined : item.bytes);
            return;
        }
        /* /c/ IS FOR MACHINES ONLY now (15-12: standalone devices removed): what is above -- a voice box, a home joining
           the relay, an address that wakes a tool -- and the WebSockets of the boxes and the browser extension
           (boxes.mjs, browsers.mjs). Nothing else there: no page, no file. */
        /* Interactive displays (pages.mjs): the screen's own door, each path checks its own right; off, it is the 404 below. */
        if (pages && pathname.startsWith('/c/page/') && await handlePage(request, response, pages, { headers: HEADERS })) return;
        if (pathname.startsWith('/c/')) { response.writeHead(404, HEADERS).end(); return; }
        /* The members' older page (/m/) is gone: their page is the administrators' one, filtered (#431). Its API and
           its terminal answer nothing; any other address of it (a bookmark, an installed app) goes to the page. */
        if (pathname === '/m/api' || pathname.startsWith('/m/api/') || pathname === '/m/terminal') { response.writeHead(404, HEADERS).end(); return; }
        if (pathname === '/m' || pathname.startsWith('/m/')) { response.writeHead(302, { ...HEADERS, location: '/' }).end(); return; }
        /* Before anything else, static files included: see gate.mjs. */
        const who = gate(request.headers);
        /* Looked at again once a body is read: one made a member or disabled meanwhile does nothing more (audit 8). */
        request.stillAllowed = () => gate(request.headers) !== undefined;
        if (who === undefined) {
            /* A MEMBER (people.mjs, #419): its own door, and nothing else of this server -- not a page, not an API,
               not a file. A page it held from before (an administrator then) is told, and goes to its own. */
            const member = memberGate(request.headers);
            /* THE SAME ROUTES AS AN ADMINISTRATOR, FILTERED (#431, 29-11): a member reaches /api only through the one
               table of access.mjs -- every other route refused -- and the handler is told who it is
               (`request.member`) to answer with what it may see. */
            if (member !== undefined && personOf && pathname.startsWith('/api/') && conversations) {
                const person = personOf(member);
                /* ACCESS: ONE CHECK (access.mjs). The route it takes declares its targets; the gate checks each one
                   against the one decision, before any handler runs -- once a JSON body it needs is read. */
                const found = memberRoute(request.method, pathname);
                /* (Binder's route answers every refusal the keeper's way: 200, { ok: false, text }.) */
                const refuse = (why) => { if (pathname === '/api/binder' && request.method === 'POST') { response.writeHead(200, { ...HEADERS, 'x-clavarium-role': 'member', 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ ok: false, text: why })); return; } response.writeHead(403, { ...HEADERS, 'x-clavarium-role': 'member', 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: why })); };
                if (!found) { refuse('This is for administrators.'); return; }
                const o = team?.ownership;
                const url = new URL(request.url, 'http://x');
                const ctx = memberContext({ email: person.email, ownership: o, people: team?.people, resources, rooms, binders, tethers, talk, query: url.searchParams });
                /* The one decision (ownership.mjs, decide), for every target. */
                const check = (t) => Boolean(o?.decide(person.email, t.asset, t.letter, t));
                let body;
                if (found.needsBody) { try { body = await readBody(request); } catch (error) { response.writeHead(error.status ?? 400, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message })); return; } request.readFirst = body; }
                const targets = () => { try { return found.line[2](found.hit, body, ctx); } catch { return [{ asset: '', letter: 'never', why: 'This request is not understood.' }]; } };
                const passed = accessGate(targets(), check);
                if (!passed.ok) { refuse(passed.why); return; }
                /* Every answer marked as a member's (audit 29-11): an administrators' page made stale by a change of role sees it. */
                response.setHeader('x-clavarium-role', 'member');
                /* Looked at again once more is read or before a later step (a change of role, a right taken meanwhile): the same gate. */
                const still = () => memberGate(request.headers) === member && accessGate(targets(), check).ok;
                /* What an answer may show, or which way a request goes: asked of the same gate. */
                const mayOne = (asset, letter) => accessGate([{ asset, letter }], check).ok;
                request.member = { ...person, still, may: mayOne, mayRead: (asset) => mayOne(asset, 'r'), listId: ctx.listId };
                request.stillAllowed = request.member.still;
                /* Voice boxes: those it may see; its own managed (boxes.mjs answers, after the gate). */
                if (boxes && pathname === '/api/boxes' && request.method === 'GET') { response.writeHead(200, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(boxes.all().filter((x) => mayOne(`box:${x.id}`, 'r')).map((x) => ({ ...x, conversation: x.conversation && mayOne(String(x.conversation).startsWith('room:') ? String(x.conversation) : `conversation:${x.conversation}`, 'r') ? x.conversation : null, mine: Boolean(o?.owns(person.email, `box:${x.id}`)), ...(ownership ? { cast: castRights(ownership, boxes).has(x.id) } : {}) })))); return; }
                /* Interactive displays, an asset: after the gate, filtered by what it may read (pagehttp.mjs). */
                if (pages && await handlePagesApi(request, response, pages, { headers: { ...HEADERS, 'x-clavarium-role': 'member' }, originOk, qr: svgQr, member: request.member, ownerOf: (id) => o?.ownerOf(`page:${id}`) ?? null, adopt: (id, email) => o?.adopt(`page:${id}`, email) })) return;
                if (boxes && pathname.startsWith('/api/boxes/') && await handleBoxes(request, response, boxes, originOk, HEADERS, null, null, ownership ? castRights(ownership, boxes) : null)) return;
                /* Its desk: under its own name, as an administrator's is under theirs. */
                if (pathname === '/api/desktop' && desks) { await handleDesktop(request, response, desks, member, originOk, HEADERS); return; }
                if (await handleApi(request, response, conversations, HEADERS, resources, originOk, shortcuts, voice, sharing, secrets, network, signin, mailboxes, gitReview, platform, answerer, wakeups, alerts, talk, gitAccess, gitKeeper, shelf, health, setup, repair, guide, capacity, updates, instance, certificate, team, reacting, machinesMove, serverLogs, history, events, bundles, wifi, binders, meshcentral, tethers, accounts, groups, catalogue, rooms, machineList, annotations, ownership, speaker, timers)) return;
                response.writeHead(404, { ...HEADERS, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'Not found.' }));
                return;
            }
            if (member !== undefined && personOf) {
                /* THE ADMINISTRATORS' PAGE, FOR A MEMBER (#431 step 1): the same page and files, told it is a member's;
                   its API filtered by the server (access.mjs). */
                if (pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
                    response.writeHead(200, { ...HEADERS, 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(`${ROOT}web/index.html`, 'utf8').replace('<html lang="en">', '<html lang="en" data-role="member">'));
                    return;
                }
                if (FILES[pathname] && pathname !== '/' && (request.method === 'GET' || request.method === 'HEAD')) { await sendFile(response, FILES[pathname]); return; }
                response.writeHead(403, { ...HEADERS, 'x-clavarium-role': 'member', 'content-type': 'text/plain; charset=utf-8' }).end(REFUSED);
                return;
            }
            response.writeHead(403, { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' }).end(REFUSED);
            return;
        }
        /* The interactive displays' manager (pagehttp.mjs): an administrator's, behind the gate above (a member's is in its branch). */
        if (pages && await handlePagesApi(request, response, pages, { headers: HEADERS, originOk, qr: svgQr, admin: team && who !== 'local' ? who : '', ownerOf: (id) => ownership?.ownerOf(`page:${id}`) ?? null })) return;
        /* The desk (desktop.mjs): one per person, the gate's name for them. */
        if (desks && pathname === '/api/desktop' && await handleDesktop(request, response, desks, who, originOk, HEADERS)) return;
        /* What a touch screen sees while a field is written in: one line in the journal (seen-size.mjs, 02-12). */
        if (pathname === '/api/box-step') { await handleBoxStep(request, response, { originOk, headers: HEADERS }); return; }
        if (pathname === '/api/seen-size') { await handleSeenSize(request, response, { originOk, headers: HEADERS }); return; }
        /* What this Clavarium can do and its next step (features.mjs); an export of the setup is its backup's day. */
        if (features && pathname.startsWith('/api/features') && await handleFeatures(request, response, features, originOk, HEADERS)) return;
        if (features && ((request.method === 'POST' && pathname === '/api/setup/export') || (request.method === 'GET' && pathname === '/api/setup/bundle' && !request.url.includes('stats=1')))) response.once('finish', () => { if (response.statusCode === 200) features.exported(); });
        /* Settings, Access, API keys: made and revoked by an administrator only (past the gate). */
        if (apikeys && pathname.startsWith('/api/apikeys') && await handleApiKeys(request, response, apikeys.keys, originOk, HEADERS, events)) return;
        /* Settings, Backups (backups.mjs): this server's own, an administrator's only (past the gate). */
        if (pathname.startsWith('/api/backup') && await handleBackup(request, response, backups, originOk, HEADERS)) return;
        if (boxes && pathname.startsWith('/api/boxes') && await handleBoxes(request, response, boxes, originOk, HEADERS, svgQr, castFile, ownership ? castRights(ownership, boxes) : null)) return;
        if (conversations && await handleApi(request, response, conversations, HEADERS, resources, originOk, shortcuts, voice, sharing, secrets, network, signin, mailboxes, gitReview, platform, answerer, wakeups, alerts, talk, gitAccess, gitKeeper, shelf, health, setup, repair, guide, capacity, updates, instance, certificate, team, reacting, machinesMove, serverLogs, history, events, bundles, wifi, binders, meshcentral, tethers, accounts, groups, catalogue, rooms, machineList, annotations, ownership, speaker, timers)) return;
        if (pathname === '/manifest.webmanifest' && request.method === 'GET') { sendManifest(response, request.url); return; }
        const file = FILES[pathname];
        if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
            response.writeHead(404, HEADERS).end();
            return;
        }
        await sendFile(response, file);
    });
    /* A LARGE FILE SENT SLOWLY (#680: 120 MB over the relay): Node ends any request after 5 minutes whole (requestTimeout),
       its body included -- a file sent at 2 Mbit/s was cut. Now 6 hours (2 GB at 1 Mbit/s); its headers still come within
       a minute (headersTimeout), and a file whose bytes stop coming is given up sooner (files.mjs, IMPORT_IDLE_MS). */
    server.requestTimeout = REQUEST_MS;
    /* The same for every WebSocket (terminal, console, box, browser): refused before any of their listeners hears it. */
    const emit = server.emit;
    server.emit = function (event, request, socket, ...rest) {
        if (event === 'upgrade' && !hostOk(request.headers)) { socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return true; }
        return emit.call(this, event, request, socket, ...rest);
    };
    /* Its port taken (an old server that did not die on its stop): said plainly, and the start fails. */
    const listening = new Promise((ready, fail) => {
        server.once('error', (error) => { if (error.code === 'EADDRINUSE') console.error(`start: port ${port} is in use by another process (an old server that did not stop?): see ss -ltnp 'sport = :${port}'`); fail(error); });
        server.listen(port, '127.0.0.1', () => ready(server));
    });
    return { server, listening };
}

/* Development: one tool on this machine, no VM. */
export function start({ port, command, cwd, env = process.env }) {
    const { server, listening } = serve(port);
    attachBridge(server, {
        spawn: (name, cols, rows) => {
            const [program, ...argv] = attachCommand(name, command, cwd);
            return pty.spawn(program, argv, { name: 'xterm-256color', cwd, env: withoutTmux(env), cols, rows });
        },
    });
    return listening;
}

const MAIL_EVERY_MS = 120_000;
/* An opening waits this long at most for Parley to be installed in its machine (toolbox.mjs). */
const PARLEY_WAIT_MS = 20_000;
/* A QUIET START (17-11): after the server starts, its background work on the machines (the
   references' refreshes and the fetches into the machines, the health looks with the secrets'
   names, the network watch, every machine's terminal opened beforehand) waits this long, then
   comes one machine after another: the machines starting again, and the owner's first pages,
   come first. What a page asks is never held. The server run as a service passes it; a test
   or a bench that calls startHome itself gets none (quietStartMs: 0). */
export const QUIET_START_MS = 150_000;
/* Between two machines of that first round. */
const QUIET_STEP_MS = 5_000;

/* The product: conversations are VMs. `host` is how the host program is
   reached on this installation, as an argument vector: it is the ONLY thing
   this server runs with more rights than its own. */
export async function startHome({ speak = null, arrivalEveryMs, castAgainMs, port, host, dataDir, mntDir = dataDir, gitReserveBytes, env = process.env, conversations, resources, operators = [], publicOrigin, boxOrigin, vaultKey, tools = loadTools(), stopDelayMs, mailReader, gitLocalRemotes = false, gitSsh, answerFetcher, answerEveryMs, wakeEveryMs, alertSend, talkEveryMs, gitEveryMs, shelfEveryMs, shelfFirstMs, healthEveryMs, healthSettleMs, healthNow, setupPollMs, rereadAfterMs, serverRoomMs, updateState, updateConf, backupStatus, appName, startWaitMs = 20_000, vmWatchEveryMs, historyEveryMs = HISTORY_STEP_MS, tetherConnectors, sshProbe, quietStartMs = 0, workMb, putBackEveryMs = 60_000, beforeWarm = null, beforeSend = null, timersNow = null, timersEveryMs = 1000, timersPollMs, ringGraceMs = 1500, boxSpeak = null }) {
    /* The data, in the format this code reads, before anything reads it (dataformat.mjs). */
    const migrated = migrateData(dataDir);
    if (migrated.ran.length) console.log(`data: format ${migrated.from} -> ${migrated.to}`);
    /* Who may sign in, kept up to date from the page (operators.mjs); none: this machine only. */
    const team = operators.length ? new Operators({ host: runner(host), store: new Store(`${dataDir}/operators.json`), initial: operators }) : null;
    /* WHO IS WHAT (people.mjs, #419): the gate of everything there was admits ADMINISTRATORS only -- pages, API,
       terminals, the SSH console, all of it -- so a member is refused there by default; members come in through
       their own way alone (memberGate: the same page, its API filtered, access.mjs). With no member, everybody who may sign in passes, as before. */
    const people = team ? new People({ path: `${dataDir}/people.json`, install: operators, accounts: () => team.list(), leaving: () => team.leaving, tell: (title, body) => { try { void alerts?.tell?.({ title, body, url: '/?open=settings&at=operators' })?.catch?.(() => {}); } catch { /* said in the log */ } console.error(`people: ${title}: ${body}`); } }) : null;
    team?.useLastAdmin((email) => people.roleOf(email) === 'admin' && people.isLastAdmin(email));
    /* The list changed outside the page too: an account gone takes its role and what it was given with it (audit 6). */
    if (team) {
        team.people = people;
        team.onChanged = () => {
            const gone = people.prune();
            const here = new Set(team.list().map((o) => o.email));
            if (here.size && team.grants) for (const s of team.grants.subjects('person:')) if (!here.has(s.slice('person:'.length))) team.grants.forgetSubject(s);
            /* What they owned goes to the administrators (#431). */
            for (const e of gone) void team.ownership?.accountRemoved(e).catch((error) => console.error(`ownership: ${e}: ${error.message}`));
            people.changed();
        };
    }
    const gate = makeGate(team ? () => team.allowed().filter((e) => people.roleOf(e) === 'admin') : []);
    const memberGate = team ? makeGate(() => team.allowed().filter((e) => people.roleOf(e) === 'member')) : () => undefined;
    const originOk = makeOriginCheck(publicOrigin);
    const hostOk = makeHostCheck(publicOrigin);
    const instance = new Instance({ file: new JsonFile(`${dataDir}/instance.json`, {}), origin: publicOrigin, given: appName });
    let repairTerminal = async () => { throw new Error('not ready'); };
    /* Every command to the host counted (vm.mjs HostTally): said in the log every 5 minutes, and in Settings
       (Diagnostics, Load). The machines' own commands are counted by Vms, with the same tally. */
    const hostTally = new HostTally({ loop: true });
    const hostRun = runner(host);
    const asHost = hostTally.wrap(hostRun);
    /* A conversation in a shared machine (#221) says which: the machine its VM operations reach. */
    const jobs = new Jobs({ path: `${dataDir}/jobs.json` });
    /* A conversation's record made or gone: its owner kept through an archive, never handed to another of its name. */
    let ownershipSeen = () => {};
    const conversationStore = new Store(`${dataDir}/conversations.json`, { onChange: (before, after) => { jobs.seen(before, after); try { ownershipSeen(before, after); } catch { /* the stamp keeps them apart */ } } });
    const vms = new Vms(hostRun, host, { tally: hostTally,
        machineOf: (name) => { const m = conversationStore.get(name)?.sharedMachine; return typeof m === 'string' && m ? m : undefined; },
        userOf: (name) => { const u = conversationStore.get(name)?.machineUser; return u && Number.isInteger(u.uid) && Number.isInteger(u.gid) ? u : undefined; },
    });
    const all = conversations ?? new Conversations({ store: conversationStore, layout: new JsonFile(`${dataDir}/layout.json`, {}), vms, tools, ...(stopDelayMs === undefined ? {} : { stopDelayMs }), ...(workMb === undefined ? {} : { workMb }) });
    /* What it is doing (jobs.mjs): read by GET /api/jobs. */
    if (!all.jobs) all.jobs = jobs;
    /* Who may do what with what: ONE table, shared by everything below. */
    const grants = new Grants(new Store(`${dataDir}/grants.json`));
    /* Standalone devices removed (15-12, devicesgone.mjs): their rights out of the table, once copied beside it. */
    removeDevices(dataDir, grants);
    if (team) team.grants = grants;
    /* WHO OWNS WHAT, AND THE ONE DECISION (ownership.mjs, #431): an owner and an access group per asset, in one
       registry; may() for every type. Its types are declared below, once their stores are made. */
    /* Said to the administrators: before the alerts are made (a damaged registry, an import), kept and sent once they are. */
    const early = [];
    let tellAdmins = (said) => { early.push(said); };
    /* A full reconcile asked by the release before (its ceiling: a member's conversation cut down to what its owner
       may have) is not this release's: its marker goes, so that going back to it does not cut at its first start. */
    try { rmSync(`${dataDir}/ownership.json.reconcile`, { force: true }); } catch { /* none */ }
    const ownership = new Ownership({ path: `${dataDir}/ownership.json`, grants, people, accounts: () => team?.list() ?? [],
        tell: (title, body) => { tellAdmins({ title, body, url: '/?open=settings&at=operators' }); console.error(`ownership: ${title}: ${body}`); } });
    ownership.useChanged(() => people?.changed());
    if (team) team.ownership = ownership;
    ownershipSeen = (before, after) => {
        if (!before && after?.name) ownership.created(`conversation:${after.name}`, after.createdAt, after.owner);
        else if (before?.name && !after) { ownership.gone(`conversation:${before.name}`, before.createdAt); try { boxes?.detachConversation?.(before.name); } catch { /* none yet */ } }
    };
    /* A MEMBER, as the server sees it (#419): what the table gives `person:<email>`, conversations only. */
    const personOf = team ? (given) => {
        const email = String(given).trim().toLowerCase();
        const subject = `person:${email}`;
        /* EVERYTHING IT MAY, ASKED OF THE ONE DECISION (ownership.mjs, decide), letter by letter -- never read from the
           table's lines. */
        const letters = (asset, set) => [...set].filter((l) => ownership.decide(email, asset, l)).join('');
        const kindOf = (name) => { const kind = folders.get(name)?.type; return kind === 'git' || kind === 'mailbox' ? kind : 'folder'; };
        const merged = () => all.list().map((c) => ({ asset: `conversation:${c.name}`, type: 'conversation', name: c.name, rights: letters(`conversation:${c.name}`, 'rwx') })).filter((g) => g.rights);
        const mine = () => merged().map((g) => g.name);
        return {
            email, key: subject,
            grantsOf: () => merged(),
            rightsOn: (_key, name) => letters(`conversation:${name}`, 'rwx'),
            folderRights: (name) => letters(`folder:${name}`, 'rw'),
            resourceRights: (name) => letters(`${kindOf(name)}:${name}`, 'rw'),
            folders: () => folders.list().filter((r) => r.type === 'folder' && letters(`folder:${r.name}`, 'rw')).map((r) => r.name),
            keyGiven: (name) => ownership.decide(email, `secret:${name}`, 'x'),
            may: (_key, asset, letter) => ownership.decide(email, asset, letter),
            keys: () => secrets.list().filter((k) => ownership.decide(email, `secret:${k.name}`, 'x')).map((k) => k.name),
            conversationOf: (wanted) => { const m = mine(); if (wanted === undefined || wanted === '') return m[0]; return m.includes(wanted) ? wanted : undefined; },
            /* ITS OWN CONVERSATIONS (29-11): the memory an administrator lets them take together, and what they take. */
            quota: () => team.people?.quotaOf?.(email) ?? { mb: 0, diskGb: 0, cpus: 0 },
            /* Counted by its owner as the point of use reads it: a damaged registry reads the old field (never none). */
            /* Its disk: its machines', and what their kept work folders were given beyond the host's own size (#509). */
            used: () => roomUsed(all.list().filter((c) => ownership.ownerAtUse(`conversation:${c.name}`) === email), (c) => all.workGb?.(c) ?? 0),
            /* Made by it: its owner, in the registry (never a line of the table). */
            own: (name) => ownership.adopt(`conversation:${name}`, email),
            /* For memberCreate, whatever the way in: a name an archived conversation still holds things under (its
               accesses, its lists, rights on it), and a registry that cannot be read. */
            kept: (id) => { try { return Boolean(tethers?.grantsOf?.(id)?.length || binders?.grantsOf?.(id)?.length || grants.on(`conversation:${id}`).length || boxes?.speakersOf?.(id)?.length || rooms?.list?.().some((r) => r.members.some((m) => m.kind === 'ai' && m.ref === id))); } catch { return true; } },
            registryDamaged: () => ownership.mode === 'damaged',
        };
    } : null;
    /* Folder-style boxes the owner drops assets into, to tidy the views and hand a whole box at once (groups.mjs). */
    const groups = new Groups({ store: new Store(`${dataDir}/groups.json`) });
    /* The providers and models OpenCode knows (models.dev), for a conversation set up from here (03-11). */
    const catalogue = new Catalogue({ file: `${dataDir}/models-catalogue.json` });
    /* What happened, in one dated list (events.mjs): the owner's actions, and what the server did by itself. */
    const events = new Events({ file: `${dataDir}/events.log` });
    const vault = new Vault(vaultKey ?? `${dataDir}/vault.key`);
    /* Requests to the AI on a page (Annotepage, #453): one project per conversation, here, never in a machine. */
    const annotations = new Annotations({ dir: `${dataDir}/annotepage`, vault, version: BEAT_VERSION });
    /* How private repositories are reached: keys and tokens kept and used here only (gitaccess.mjs).
       `gitSsh`: a stand-in for the ssh program, for tests. */
    const gitAccess = new GitAccess({ vault, dataDir, ...(gitSsh ? { ssh: gitSsh } : {}) });
    /* The tools every machine sees at /tools, read-only: see toolbox.mjs. */
    /* With /tools/CLAVARIUM.md in it: where a tool is, the same for all (guide.mjs). */
    const toolbox = new Toolbox({ host: asHost, vms, mntDir, notes: () => commonText(), launched: new Store(`${dataDir}/launched.json`), screens: screenRules(tools),
        launches: (name) => Boolean(tools.find((t) => t.id === all.list().find((c) => c.name === name)?.tool)?.launch) });
    const folders = resources ?? new Resources({ store: new Store(`${dataDir}/resources.json`), vms, host: asHost, dataDir, mntDir, grants, access: gitAccess, toolbox });
    /* The ready-made machine new conversations are copied from, kept fresh
       in the background: see shelf.mjs. Tidied up at start, without making
       the start wait on the VM manager. */
    const shelf = new Shelf({ store: new Store(`${dataDir}/shelf.json`), run: asHost, tools });
    void shelf.recover();
    /* CLAVARIUM_SHELF=off: never rebuilt by itself (the button still works).
       For a server whose disk cannot hold two images of a few GB each, such
       as one that is itself a virtual machine on a small disk. */
    const stopShelf = shelf.start(env.CLAVARIUM_SHELF === 'off' ? 0 : shelfEveryMs, shelfFirstMs);
    if (all.shelf) all.shelf = shelf;
    /* What the host must have before a machine starts (its views, /tools, the work disks, the
       network rules, further down). Waited for at start, but never long: this server listens
       and serves its pages even when the host program or the VM manager does not answer;
       a machine that starts waits for it (all.prepare). */
    const hostSteps = (async () => {
        /* A view left broken (its program gone: killed, crashed) is taken off first, or none can
           be made there again before a reboot: see clavarium-host, "mounts repair". */
        const repaired = await asHost(['mounts', 'repair'], { timeoutMs: 60_000 });
        if (repaired.code || repaired.stderr.trim()) console.error(`mounts: ${repaired.stderr.trim() || `exit ${repaired.code}`}`);
        /* Before anything can start a VM: see resources.mjs. */
        await folders.ensureViews().catch((error) => console.error(`views: ${error.message}`));
        /* Not in place is said, not fatal: no machine is then given /tools. */
        await toolbox.prepare().catch((error) => console.error(error.message));
        await Promise.resolve(all.ensureWork?.()).catch((error) => console.error(`work folders: ${error.message}`));
        /* Should memory run out, a machine is stopped first, never this server, its front or ssh (04-11). */
        const kept = await asHost(['server', 'protect'], { timeoutMs: 30_000 }).catch(() => ({ code: 1, stderr: 'not run' }));
        if (kept.code) console.error(`protect: ${String(kept.stderr ?? '').trim() || `exit ${kept.code}`}`);
    })();
    const bounded = (promise, ms, what) => {
        let timer;
        const late = new Promise((r) => { timer = setTimeout(() => { console.error(`start: ${what} still going after ${ms / 1000} s: the server starts without waiting for it`); r(); }, ms); timer.unref?.(); });
        return Promise.race([promise, late]).finally(() => clearTimeout(timer));
    };
    await bounded(hostSteps, startWaitMs, 'the host program');
    const shortcuts = new Shortcuts(new Store(`${dataDir}/shortcuts.json`));
    /* The engine of dictation: chosen in Settings, else the environment's (voice.mjs). */
    /* Its backup taking over, and the main one back: said once each, in What happened. */
    const voice = new Dictation({ file: new JsonFile(`${dataDir}/dictation.json`, {}), env, secret: (name) => secrets.reveal(name), expired: (name) => secrets.isExpired(name),
        names: () => secrets.list().map((s) => s.name), notice: (text) => { console.log(text); events.add({ kind: 'server', text }); } });
    const talkStore = new Store(`${dataDir}/talk.json`);
    const sharing = {
        /* Where an address given out points (a sign-in's return): the declared public address, or in
           development the address the operator is using right now. */
        origin: (headers) => (publicOrigin ? new URL(publicOrigin).origin : `http://${headers.host}`),
    };
    const secrets = new Secrets({ store: new Store(`${dataDir}/secrets.json`), vault, vms, grants });
    /* A secret renamed: what names it follows (the key of dictation). `voice` is made below. */
    secrets.renamed = (from, to) => voice.secretRenamed(from, to);
    /* Expired: kept, no longer delivered; said once in What happened. */
    secrets.expired = (name, users) => { events.add({ kind: 'asset', text: `Secret ${name} expired: no longer given${users.length ? ` to ${users.join(', ')}` : ''}` }); };
    secrets.check();
    const expiryTimer = setInterval(() => secrets.check(), 10 * 60_000); expiryTimer.unref();
    const signin = new SignInMailboxes({ store: new Store(`${dataDir}/signin.json`), vault, rules: (name) => all.signinRules(name), mailboxes: () => { try { return mailboxes; } catch { return null; } } });
    /* Each opening: the runner and the attached secrets are put in the VM,
       and the tool is started through the runner. */
    const network = new Network({ host: asHost, offline: () => all.offline() });
    /* A machine the VM manager started by itself (after a reboot) is put in its silo too (04-11). */
    const stopNetworkWatch = network.watch(undefined, { quietMs: quietStartMs });
    /* The rules follow what runs: applied now, and again each time a
       conversation is opened, since a VM that just started has a new tap. */
    const hostReady = (async () => { await hostSteps; await network.apply().catch((error) => console.error(`network rules: ${error.message}`)); })();
    await bounded(hostReady, startWaitMs, 'the network rules');
    /* OPENING MUST BE QUICK. Each command sent into a VM costs a noticeable
       part of a second, and delivering secrets takes several: done at every
       opening, it made each page load wait for seconds (felt by the owner).
       So a delivery is remembered: it is done again only when the machine
       has just started, or when what is attached to it has changed. The
       network rules, cheap, are still refreshed every time, alongside. */
    const delivered = new Map();
    /* Where its tool is, said to it in a few lines (guide.mjs): written into
       its machine at a start and when a setting changes. `talk` and
       `wakeups` are made below; only asked once the server runs. */
    const guide = new Guide({ store: new Store(`${dataDir}/guide.json`), vms, conversations: all, resources: folders, secrets, toolbox, tools,
        chat: (name) => Boolean(talk?.brief(name)), say: (name, line) => wakeups.say(name, line), reread: () => talk?.rereadCommand() ?? null,
        reports: () => { try { return binders.reportsOn(); } catch { return false; } } });
    /* THE TYPES OF ASSET, declared once (assettypes.mjs), then the old owners and groups taken in, once. */
    const assetTypes = declareCoreTypes(ownership, { pages: () => pages, conversations: all, resources: folders, secrets, people, grants, guide: () => guide,
        tethers: () => { try { return tethers; } catch { return null; } }, boxes: () => { try { return boxes; } catch { return null; } },
        rooms: () => { try { return rooms; } catch { return null; } }, binders: () => { try { return binders; } catch { return null; } },
        tell: (title, body) => { tellAdmins({ title, body }); console.error(`access: ${title}: ${body}`); } });
    ownership.useEvents(events);
    if (team) team.assetTypes = assetTypes;
    /* A shared machine really removed (its last conversation out): its gifts and owner go with it. */
    all.machineGone = (name) => ownership.removed(`machine:${name}`);
    /* Taken in at every start (the first time, and what an older release changed since): before anything reconciles. */
    { const done = ownership.importOnce(); if (done.taken || done.caught.length) console.log(`ownership: ${done.taken} owners and groups taken in, ${done.caught.length} older changes caught up`); }
    /* A key: its owner is the registry's; a member's key written over by an administrator is no longer its; a key
       gone takes its line. */
    secrets.owned = (name) => ownership.ownerAtUse(`secret:${name}`) ?? undefined;
    secrets.disowned = (name) => ownership.disown(`secret:${name}`);
    secrets.gone = (name) => ownership.removed(`secret:${name}`);
    /* Fail closed: while the registry cannot be read, a member's conversation gets no key (an administrators' one, as
       before; a key pasted in its chat, always). */
    secrets.mayDeliver = (conversation, name, ephemeral) => ephemeral || ownership.mode !== 'damaged' || (() => { const owner = ownership.ownerAtUse(`conversation:${conversation}`); return !owner || ownership.isAdmin(owner); })();
    /* Why Parley is not in a machine, said once in the log, not at each opening. */
    const parleySaid = new Map();
    /* ITS HEARTBEAT (beat.mjs): with CLAVARIUM_BEAT=health, its health read from its work folder instead of
       a command every two minutes; put in its machine at an opening (once per version), never waited for. */
    const beat = new Beat({ on: beatWanted(env.CLAVARIUM_BEAT, 'health'), vms, workFolder: (name) => folders.workFolder(name), conversations: all });
    if (beat.on) console.log('beat: the health of the machines read from their heartbeat (CLAVARIUM_BEAT)');
    all.prepare = async (name, woke) => {
        void beat.ensure(name, { woke }).catch(() => {});
        await hostReady;
        secrets.check();
        const wanted = secrets.signature(name);
        const rules = network.apply();
        if (woke || delivered.get(name) !== wanted) {
            delivered.delete(name);
            await secrets.deliver(name);
            delivered.set(name, wanted);
        }
        /* Before the tool starts: it reads its instruction file then. */
        await guide.prepared(name, woke);
        /* Parley, installed by this server in every machine (toolbox.mjs):
           known there, nothing is asked; otherwise looked at, and installed
           if missing or not as the index has it. Waited for, but never long:
           the tool still starts, and it is tried again at the next opening. */
        await Promise.race([toolbox.installIn(name).then((why) => { if (why && parleySaid.get(name) !== why) console.error(`${name}: Parley not installed: ${why}`); parleySaid.set(name, why); }), new Promise((r) => { setTimeout(r, PARLEY_WAIT_MS).unref?.(); })]);
        await rules;
    };
    /* The launcher of its tool, in /tools, before it starts: repaired when missing. */
    all.launcherReady = async (name, file) => { const why = await toolbox.launcherIn(name, file); if (!why) toolbox.started(name); return why; };
    all.through = [RUNNER];
    /* Mailboxes kept as folders: brought up to date now and then, never
       because a tool asked. */
    /* CLAVARIUM_MAIL_CA: the certificate authority of a mail server of your
       own, as a file, when it is not one every machine already trusts. A
       mailbox is still never read without checking who answers. */
    const mailCa = (env.CLAVARIUM_MAIL_CA ?? '').trim() ? readFileSync(env.CLAVARIUM_MAIL_CA.trim()) : undefined;
    const reader = mailReader ?? ((settings) => recentMessages(settings, { ca: mailCa }));
    const mailboxes = new Mailboxes({ store: new Store(`${dataDir}/mailboxes.json`), vault, resources: folders, reader });
    const mailTimer = setInterval(() => { void mailboxes.syncAll(); }, MAIL_EVERY_MS);
    mailTimer.unref();
    /* What would go out of a repository, shown before it is sent: see gitpush.mjs. */
    /* Every git of this server, and the one way an agent's commits come in: see gitrunner.mjs. */
    const gitRunner = new GitRunner({ dataDir, host, ...(gitReserveBytes === undefined ? {} : { reserveBytes: gitReserveBytes }) });
    const gitReview = new GitReview({ store: new Store(`${dataDir}/git.json`), vault, resources: folders, dataDir, localRemotes: gitLocalRemotes, access: gitAccess, runner: gitRunner });
    /* What the Settings screen says of this installation: set when it was installed, shown, not changed from the page. */
    /* Several models answer a tool's simple questions in the owner's place, where the owner asked: see answerer.mjs. */
    /* The owner's devices are told when something waits for them: see alerts.mjs. */
    const alerts = new Alerts({ store: new Store(`${dataDir}/alerts.json`), keyFile: `${dataDir}/alerts-keys.json`, subject: publicOrigin, ...(alertSend ? { send: alertSend } : {}) });
    /* What ownership said before this point, now; and from now on at once. */
    tellAdmins = (said) => { try { void alerts.tell(said)?.catch?.(() => {}); } catch { /* said in the log */ } };
    for (const said of early.splice(0)) tellAdmins(said);
    const answerer = new Answerer({ store: new Store(`${dataDir}/answerer.json`), vms, config: answererConfig(env), conversations: all, dataDir, ...(answerFetcher ? { fetcher: answerFetcher } : {}),
        onNeeds: (name, why) => { void alerts.tell({ title: `${instance.name()}: ${name} waits for you`, body: why, url: `/?c=${name}` }); } });
    const answerTimer = answerer.start(answerEveryMs);
    /* A tool is told to get to work when something arrives, or by the clock: see wakeups.mjs. */
    let bridge;
    /* A wake-up typed is said in its chat (talk, made below: called only once a wake-up fires). */
    /* Where its chat is on, what wakes a tool is an event it acknowledges: see dockets.mjs. */
    let signinHelp = null;
    const atCodePrompt = async (name) => { try { return (await signinHelp?.atCodePrompt(name, (argv, options) => vms.exec(name, argv, options))) === true; } catch { return false; } };
    const dockets = new Dockets({ store: new Store(`${dataDir}/dockets.json`), resources: folders,
        /* Not while its tool waits for a sign-in code: the line would go into that field; the docket tries again. */
        say: async (name, line) => ((await atCodePrompt(name)) ? false : wakeups.say(name, line, { held: atCodePrompt })),
        event: (name, line) => talk.event(name, line),
        alert: (message) => { void alerts.tell({ ...message, title: `${instance.name()}: ${message.title}` }); },
        /* Not in a turn: its pulse ended, or is old (Parley's own measure). */
        idle: (name) => { const p = talk.pulse(name); return !(p?.busy === true && Date.now() - Date.parse(p.at) < PULSE_MS); },
        awake: () => all.awake(), chatOn: (name) => talk.isOn(name),
        /* A sign-in a companion did for another conversation (signinhelp.mjs, made below): its answer typed there. */
        acked: (name, e) => signinHelp?.acked(name, e) });
    const typingWatch = new TypingWatch();
    /* WHO WOKE IT (16-11): this server opens a terminal for others (a wake-up, a key); said once it wakes one. */
    const wakeWhy = { why: new Map(), set(name, by) { this.why.set(name, by); }, take(name) { const by = this.why.get(name); this.why.delete(name); return by ?? 'the server'; } };
    all.woken = (name, by, was) => events.add({ kind: 'machine', text: `Machine of ${name}: woken by ${by} (it was ${was})`, conversation: name });
    /* `arrivalEveryMs`: how long a folder's look for an arrival is held (30 s otherwise; a test makes it short). */
    const wakeups = new Wakeups({ ...(arrivalEveryMs === undefined ? {} : { arrivalEveryMs }), store: new Store(`${dataDir}/wakeups.json`), vms, conversations: all, resources: folders, warm: async (name) => { if (!all.awake().includes(name)) wakeWhy.set(name, 'its wake-up'); /* (Tests only: what happens while its terminal opens, #644.) */ if (beforeWarm) await beforeWarm(name); return bridge?.warm(name); }, docket: dockets, typing: (name) => typingWatch.busy(name), beforeSend,
        fired: (name, { text }) => talk.event(name, { kind: 'wakeup', text, topic: 'Wake-up' }) });
    const wakeTimer = wakeups.start(wakeEveryMs);
    const docketTimer = dockets.start(wakeEveryMs);
    /* Lists kept with the tools, held here: see binders.mjs. */
    const binders = new Binders({ dataDir, resources: folders, conversations: () => all.list().map((c) => c.name), dockets, team,
        about: (name) => { const c = all.list().find((x) => x.name === name); return [c?.tool ? `tool ${c.tool}` : '', `Clavarium ${BEAT_VERSION}`].filter(Boolean).join(' · '); },
        /* Reports on by default on the beta and development channels (updates.mjs); a server from a working tree: on. */
        /* (Before the updates are made, at the very start: it throws, and nothing is decided until the next turn.) */
        reportsDefault: () => { const u = updates.about(); return u?.installed === false || ['beta', 'next'].includes(u?.channel); },
        alert: (message) => alerts.tell({ ...message, title: `${instance.name()}: ${message.title}` }) });
    const stopBinders = binders.start();
    /* Who holds each list (its conversations, its API keys): in the one table too, brought in step now and after each
       change Binder makes -- Binder keeps its own lines as well, for the release before. */
    binders.grantsChanged = () => assetTypes.syncLists();
    try { const n = assetTypes.syncLists(); if (n) console.log(`lists: ${n} brought in step in the table of who may do what`); } catch (error) { console.error(`lists: ${error.message}`); }
    /* The accesses an agent was given -- a machine over SSH, an online folder, a
       mailbox, a calendar, an address book -- held here with their secrets read from
       the vault by name, never in a machine: see tethers.mjs. */
    /* Voice boxes are Tether targets too (boxes.mjs): their connector reaches them through `boxes`, made below. */
    /* A person's own browser, paired through the Tether extension, which connects out to this server (browsers.mjs). */
    let tethers = null;
    /* ITS SETTINGS, PROPOSED BY ITS AI (#618, proposals.mjs): a Tether target of every conversation, whose connector is
       Clavarium's -- what it may propose, checked, and applied once a person said yes, by the functions Settings uses. */
    const proposals = new Proposals({ conversations: all, resources: folders, timed: new JsonFile(`${dataDir}/proposals-timed.json`, []), past: new JsonFile(`${dataDir}/proposals-past.json`, { asked: [], refused: [], cards: [] }), kept: new JsonFile(`${dataDir}/proposals-measures.json`, {}),
        attach: (name, resource, access) => giveResource({ conversations: all, resources: folders, gitKeeper, guide, health }, name, resource, access),
        /* Only the names its owner may see: a proposal never reveals another person's folder. */
        mayList: (name, r) => { const owner = ownership?.ownerAtUse?.(`conversation:${name}`); return !owner || Boolean(ownership.may(owner, folders.assetOf(r), 'r')); } });
    const browsers = new Browsers({ dataDir, store: () => tethers?.store(), log: (line) => console.log(line) });
    tethers = new Tethers({ dataDir, resources: folders, conversations: () => all.list().map((c) => c.name), secrets, dockets, browsers, connectors: { voicebox: { run: (...a) => voiceboxConnector(boxes, { mayCast: (id) => castRights(ownership, boxes).may(id) }).run(...a) }, [REQUESTS]: annotateConnector(annotations), [TIMERS_TARGET]: timersConnector(() => timers), [PAGE_TARGET]: pagesConnector(() => pages), [SETTINGS]: proposals.connector(), ...(tetherConnectors ?? {}) } });
    /* Requests to the AI (#453): each conversation's AI reads, answers and marks done its own, through Tether. */
    tethers.offerRequests();
    tethers.offerTimers();
    tethers.offerSettings();
    const stopProposals = proposals.start();
    /* The SSH keys made here open machines too (sshmachine.mjs): Tether asks the private half by name; "used by" names them. */
    tethers.sshKeys = gitAccess;
    gitAccess.machinesUsing(machinesUsing(tethers));
    /* A test reads a machine's host key from a stand-in (no network). */
    if (sshProbe) tethers.sshProbe = sshProbe;
    /* External MCP servers signed in with OAuth: their tokens held here, refreshed here (mcpoauth.mjs). */
    tethers.oauth = new McpOAuth({ secrets });
    const stopTethers = tethers.start();
    /* Connecting a mailbox, calendar or address book by token: the consent happens
       in the owner's browser, the refresh token is kept host-only (never in a
       machine) and a Tether target is made for it: see accounts.mjs. */
    const accounts = new Accounts({ secrets, targets: { put: (spec) => tethers.store().putTarget(spec), all: () => tethers.store().targets() }, probe: (target, password) => tethers.probe(target, password) });
    /* A Microsoft or Google Drive files target's token, minted by the account at each use (#521). */
    tethers.msGraph = (name, opts) => accounts.filesAccess(name, opts);
    /* A calendar target made before it needed the account address (Google CalDAV
       puts it in the URL) carries none. The same account's mailbox or address book
       has it -- they share the one refresh token -- so fill it in from a sibling,
       once, with no reconnection asked of anyone. */
    (() => {
        const store = tethers.store();
        for (const t of store.targets()) {
            if (t.kind !== 'calendar' || t.config?.user || !t.secrets?.refresh) continue;
            const sib = store.targets().find((o) => o.secrets?.refresh === t.secrets.refresh && o.config?.user);
            if (sib) store.putTarget({ ...t, config: { ...t.config, user: sib.config.user } });
        }
    })();
    /* A repository's origin kept up to date, checks run in the machine, and
       automatic sending to the branches the owner listed: see gitkeeper.mjs. */
    /* What could not be read is told to the agents that write in the repository, where they can act. */
    /* `only`: the conversation whose automatic sending it is about: its agent alone can act on it. */
    /* `full`: what the line sums up (all a remote said), put in each one's chat folder for it to read. */
    const tellAgent = async (repository, line, only, full) => {
        const writers = Object.entries(folders.list().find((x) => x.name === repository)?.attachments ?? {}).filter(([, access]) => access === 'write').map(([conversation]) => conversation).filter((c) => only === undefined || c === only);
        /* Told: at least one of them had the line typed (see GitKeeper #toAgent). */
        let heard = false;
        for (const conversation of writers) {
            let path = null;
            if (full) { try { path = talk.keepText(conversation, 'git-remote-refused.txt', full); } catch { path = null; } }
            if (await wakeups.say(conversation, path ? `${line.replace(/\.$/, '')}; all it said: ${path}.` : line) === true) heard = true;
        }
        return heard;
    };
    /* What happened to a repository is said in the chat of the conversations it is attached to (talk.mjs). */
    const gitKeeper = new GitKeeper({ store: new Store(`${dataDir}/git-keep.json`), last: new Store(`${dataDir}/git-checks.json`), review: gitReview, resources: folders, alerts, tellAgent,
        thread: (conversation, event) => talk.event(conversation, event),
        checks: new GitChecks({ vms, conversations: all, resources: folders }) });
    const gitTimer = gitKeeper.start(gitEveryMs, { quietMs: quietStartMs });
    /* A conversation with a tool on a screen that is not its terminal: see talk.mjs. */
    /* Voice boxes: what the tool says in their conversation is read aloud (boxes.mjs). */
    let boxes; let rooms; let machineList; let timers = null; let pages = null;
    const talk = new Talk({ holdLine: atCodePrompt, spoke: (name, text, to, how) => { void boxes?.agentSaid(name, text, to, how); }, inRoom: (name, entry, kind) => rooms?.answered(name, entry, kind), store: talkStore, words: new Store(`${dataDir}/talk-words.json`), keptDir: `${dataDir}/talk-kept`, vms, conversations: all, resources: folders, toolbox, warm: (name) => bridge?.warm(name), ...(talkEveryMs ? { listenEveryMs: talkEveryMs } : {}),
        ...(rereadAfterMs === undefined ? {} : { rereadAfterMs }),
        /* A line typed down the terminal already open when there is one, and
           what is already known of a machine used instead of asking (talk.mjs). */
        /* `settled` (17-11): how long its terminal has been open and quiet -- without it, the line after a restart
           was typed REREAD_AFTER_MS after, into a tool maybe still loading (talk.mjs, READY). */
        terminal: { open: (name) => bridge?.open(name) ?? false, type: (name, line, ms) => bridge?.type(name, line, ms) ?? false, droppedAt: (name) => bridge?.droppedAt(name), settled: (name) => bridge?.settled(name) ?? null },
        health: { of: (name) => health?.of(name) ?? null },
        /* A secret pasted in a message is lifted out before the message is kept:
           it goes to the short-lived vault and the message keeps only a marker
           the chat shows as stars; the value reaches the machine as
           /run/secrets/<name>, and is swept after a few minutes. */
        screen: async (conversation, text) => {
            /* A chat message is never a sign-in code (#405). A tool still run by an older screen-watch would type this
               one: lifted whole, so that only a marker reaches its inbox. */
            const armed = signinHelp?.oldWatcherArmed(conversation, text) === true;
            const whole = String(text).trim();
            const hits = armed ? [{ start: text.indexOf(whole), end: text.indexOf(whole) + whole.length, value: whole }] : scan(text);
            if (!hits.length) return text;
            let out = ''; let last = 0; let any = false;
            for (const h of hits) {
                out += text.slice(last, h.start);
                try { const { name, expiresAt } = secrets.stash(conversation, h.value); out += secretRef(name, Date.parse(expiresAt)); any = true; }
                catch { out += armed ? '(not kept)' : text.slice(h.start, h.end); }      /* cannot be stashed (too large): left as it is, but never for an older screen-watch to type */
                last = h.end;
            }
            out += text.slice(last);
            if (any) { try { await secrets.deliver(conversation); } catch { /* machine not running: delivered at its next open */ } }
            return out;
        },
        /* The agent asked to forget a short-lived secret (parley forget): drop it from the vault and machine. */
        dropSecret: (conversation, name) => { void secrets.drop(conversation, name).catch(() => {}); },
        alert: (payload) => { void alerts.tell(payload); } });
    /* Its machine restarted or built again: said in its chat, and the tool told to read it again. */
    all.renewed = (name, text, running) => talk.renewed(name, text, running);
    /* Its guide changed while its tool ran (15-11): its docket tells it to read it again. */
    guide.told = (name, line) => { if (dockets.on(name)) dockets.post(name, { kind: 'guide-changed', text: line }); };
    /* AFTER AN UPDATE (18-12, the owner): each machine awake gets its guide as this release writes it, once, a while
       after the start -- not only the one opened on a screen. Changed since its tool read it: its docket tells it
       (guide.told), and the docket is read when the tool is free. */
    setTimeout(async () => {
        for (const name of all.awake()) await guide.prepared(name, false);
    }, GUIDE_AFTER_START_MS).unref?.();
    /* Restarted with nothing written since (15-11): its docket tells it, once its tool is ready and free. */
    talk.restarted = (name, why) => {
        if (!dockets.on(name)) return false;
        try { dockets.post(name, { kind: 'restarted', text: `Your machine was restarted${why ? ` (${String(why).replace(/\.$/, '')})` : ''}. What ran in the background stopped with it: pick up where you were.` }); return true; } catch { return false; }
    };
    /* ITS AI CHANGED (#404), or not: said in its chat and the journal. The new AI is told through its docket, once
       free; without one, the line that makes it reread the thread goes with the person's next message. */
    all.toolChanged = (name, said, line, ok) => {
        events.add({ kind: 'conversation', text: `${name}: ${plain(said)}`, conversation: name });
        try { talk.event(name, ok ? { kind: 'restarted', text: said, topic: lineSay('line-topic-restarted') } : { kind: 'machine-problem', text: said, tone: 'bad', topic: 'Machine' }); } catch { /* its chat is off */ }
        if (!ok) return;
        try { if (dockets.on(name)) { dockets.post(name, { kind: 'ai-changed', text: line }); return; } } catch { /* the other way */ }
        talk.renewed(name, '', true);
    };
    /* What an owner did to a machine (start, stop, sleep, force, restart): in the journal, and a line in its chat. */
    all.machineSaid = (name, text, ok, chat, line) => {
        /* What runs changed (a start, a stop, a sleep): the rules follow at once, not at the next watch. */
        void network.apply().catch(() => {});
        events.add({ kind: 'machine', text: `Machine of ${name}: ${plain(text)}`, conversation: name });
        if (chat) try { talk.event(name, ok ? { kind: 'machine-ok', text: line ?? text, topic: 'Machine' } : { kind: 'machine-problem', text: line ?? text, tone: 'warn', topic: 'Machine', brief: lineSay('line-brief-action') }); } catch { /* its chat is off */ }
    };
    /* A Tether call waiting for the owner is said in its conversation's thread, with Accept / Refuse. */
    tethers.announce = (name, event) => { try { return talk.event(name, event); } catch { return null; } };
    talk.proposals = proposals;
    proposals.ask = (name, args) => tethers.proposeAs(name, args);
    proposals.pending = (name) => tethers.proposalsWaiting(name);
    proposals.tell = (name, line) => wakeups.say(name, line);
    proposals.say = (name, event) => talk.event(name, event);
    proposals.exec = (name, argv, opts) => vms.exec(name, argv, opts);
    /* An administrator may turn AI proposals off for a member (people.mjs): its conversations then propose nothing. */
    proposals.enabled = (name) => { const owner = ownership?.ownerAtUse?.(`conversation:${name}`); return !owner || people?.roleOf?.(owner) !== 'member' || people.proposalsOn(owner); };
    proposals.gateCtx = { assetOf: (n) => { const kind = folders.get?.(String(n ?? ''))?.type; return ownership?.assetOf(kind === 'git' || kind === 'mailbox' ? kind : 'folder', String(n ?? '')) ?? ''; } };
    tethers.quiet = (name) => { const c = all.get(name); return Boolean(c?.asleep || c?.stopped); };
    /* DELEGATED SIGN-IN (15-11, #362): a tool that must sign in is signed in by another conversation's browser
       (its companion), the code it reads typed back into that tool: see signinhelp.mjs. */
    signinHelp = new SigninHelp({ store: new JsonFile(`${dataDir}/signin-companion.json`, {}),
        conversations: () => all.list(), tools: () => tools, awake: () => all.awake(), chatOn: (name) => talk.isOn(name),
        workFolder: (name) => folders.workFolder(name),
        browsers: (name) => { try { return tethers.store().targets().filter((t) => t.kind === 'browser').map((t) => ({ id: t.id, level: t.grants?.[`conversation:${name}`]?.level ?? '' })).filter((b) => b.level); } catch { return []; } },
        post: (name, event) => dockets.post(name, event), type: (name, text) => typeInto(vms, name, text),
        exec: (name, argv, options) => vms.exec(name, argv, options),
        event: (name, line) => talk.event(name, line) });
    const stopSigninHelp = signinHelp.start();
    all.signinHelp = signinHelp;
    /* AFTER AN UPDATE, the machines that run get the new tools at once (parley, docket: they serve from
       their next command); a tool started with older launchers is told, in its chat, that a restart
       gives it the rest (its hooks, its MCP servers: read only when it starts). Nothing is restarted. */
    void hostSteps.then(async () => {
        for (const name of all.awake()) {
            await toolbox.installIn(name).catch(() => {});
            if (!toolbox.stale(name)) continue;
            try { if (talk.event(name, { kind: 'tools-updated', text: lineSay('line-tools-updated'), topic: lineSay('line-topic-tools'), actions: ['restart'] })) toolbox.told(name); } catch { /* its chat is off */ }
            /* Its tool told too, by its docket (15-11, its owner's ask): it takes them up when it suits it, never mid-work. */
            try { if (dockets.on(name)) dockets.post(name, { kind: 'tools-updated', text: `Clavarium was updated to ${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}: your tools (parley, docket, the MCP servers given to you) are new. When nothing runs, run docket restart to take them up; your work picks up where it was.` }); } catch { /* its docket may be off */ }
        }
    });
    /* A TOOL THAT ASKS TO BE RESTARTED (02-11: to take up its tools, after an update): its tool restarted by this server
       once its turn has ended (its pulse no longer busy), said in its chat; once per ten minutes at most. */
    const restartedAt = new Map();
    /* Its tool restarted as asked (resume or fresh: conversations.mjs restartTool), said in its chat; a fresh one tells its new
       session first what the last one left (freshstart.mjs). Also its owner's "Start fresh now" (api.mjs). */
    const freshRestart = async (name, asked = { mode: 'resume' }) => {
        const fresh = asked.mode === 'fresh';
        const done = await all.restartTool(name, { fresh });
        if (!done) return false;
        try { talk.event(name, { kind: 'restarted', text: fresh ? FRESH_SAID : lineSay('line-restarted'), topic: lineSay('line-topic-restarted') }); } catch { /* its chat is off */ }
        if (fresh) try { if (dockets.on(name)) dockets.post(name, { kind: 'fresh-start', text: freshText(asked) }); } catch { /* its docket may be off */ }
        return true;
    };
    all.freshStart = (name) => freshRestart(name, { mode: 'fresh' });
    /* ITS TOOL STILL IN A FOLDER THAT CAME LOOSE, or asking from outside /work (16-11, revive.mjs): restarted
       by the server, its tool only; told through its docket first (read as it starts), its chat after. */
    const revive = new Revive({
        /* Its tools' host stopped first (it starts again at the tool's first tool, from the folder put back). */
        restart: async (name, { fresh = false } = {}) => {
            await vms.exec(name, ['sh', '-c', `for p in $(pgrep -f '${TOOLS_HOST_PATTERN}'); do kill "$p"; done; true`], { timeoutMs: 10_000 }).catch(() => {});
            const done = await all.restartTool(name, { fresh });
            if (done && fresh) try { if (dockets.on(name)) dockets.post(name, { kind: 'fresh-start', text: freshText() }); } catch { /* its docket may be off */ }
            return done;
        },
        restartMachine: async (name) => { const r = await all.machineAction(name, 'restart', { wait: true }); return r?.ok !== false; },
        busy: (name) => talk.pulse(name)?.busy === true,
        taken: (name) => vms.exec(name, ['rm', '-f', RESTART_OUTSIDE], { timeoutMs: 10_000 }),
        tell: (name, why, step) => {
            const loose = why === 'stale' || why === 'stuck';
            if (step === 'before') {
                if (loose) try { if (dockets.on(name)) dockets.post(name, { kind: 'restarted', text: 'Your work folder came loose in your machine and was put back: your tool was restarted to see it again (what was in the old one could not be reached). Your work picks up where it was; what ran in the background stopped.' }); } catch { /* its docket may be off */ }
                return;
            }
            const text = step === 'done'
                ? (why === 'stuck' ? lineSay('line-restarted-stuck') : loose ? lineSay('line-restarted-loose') : why === 'fresh' ? FRESH_SAID : lineSay('line-restarted'))
                : lineSay('line-restart-failed');
            try { talk.event(name, { kind: step === 'done' ? 'restarted' : 'machine-problem', text, topic: step === 'done' ? lineSay('line-topic-restarted') : 'Machine', ...(step === 'done' ? {} : { tone: 'warn' }) }); } catch { /* its chat is off */ }
            if (step === 'failed') events.add({ kind: 'machine', text: `${name}: ${plain(text)}`, conversation: name });
        },
    });
    const restartTimer = setInterval(() => {
        void revive.tick().catch(() => {});
        for (const name of all.awake()) {
            /* Asked through its docket (`docket restart [--fresh]`, 18-12), or by the older file beside its chat (a plain restart). */
            const asked = dockets.restartRequest(name) ?? (talk.restartAsked(name) ? { mode: 'resume' } : null);
            if (!asked) continue;
            if (talk.pulse(name)?.busy) continue;
            dockets.restartTaken(name);
            talk.restartTaken(name);
            if (Date.now() - (restartedAt.get(name) ?? 0) < 10 * 60_000) {
                /* A fresh start is never dropped unsaid: its AI saved its memory for it. */
                if (asked.mode === 'fresh') try { if (dockets.on(name)) dockets.post(name, { kind: 'restart-refused', text: 'Your fresh start was not done: your tool was restarted less than 10 minutes ago. Ask again in a few minutes (docket restart --fresh).' }); } catch { /* its docket may be off */ }
                continue;
            }
            restartedAt.set(name, Date.now());
            /* Its tool only, never its machine (04-11: a machine restarted so did not start again). */
            void freshRestart(name, asked).catch(() => {});
        }
    }, 15_000); restartTimer.unref?.();
    /* The health of each machine, and folders that came loose put back: see health.mjs. */
    /* Links its folders hold that the share cannot serve: removed where safe, said once (linkguard.mjs). */
    const linkGuard = typeof folders.attachedTo === 'function' ? new LinkGuard({ resources: folders }) : null;
    if (linkGuard) linkGuard.removed = (name, link) => {
        try { talk.event(name, { kind: 'machine-ok', text: removedLine(link), topic: 'Machine', brief: lineSay('line-brief-folder') }); } catch { /* its chat is off */ }
        if (link.path.split('/').pop() !== 'node_modules') return;
        /* Its tool told it may install them again: through its docket where its chat is on, else typed to its agent. */
        const line = toolLine(link);
        try { if (dockets.on(name)) { dockets.post(name, { kind: 'shared-folder', text: line, data: { folder: link.folder, path: link.path } }); return; } } catch { /* typed instead */ }
        if (all.list().find((c) => c.name === name)?.ai === true) void wakeups.say(name, line).catch(() => {});
    };
    const health = new Health({ vms, conversations: all, resources: folders, links: linkGuard, beat, seen: new Store(`${dataDir}/health-seen.json`), ...(healthSettleMs === undefined ? {} : { settleMs: healthSettleMs }), ...(healthNow ? { now: healthNow } : {}) });
    /* Its measures, beside the AI's reason on a card it proposes and for its limits (#618). */
    proposals.health = health;
    health.measured = (name, record) => proposals.sample(name, record);
    const stopHealth = health.start(healthEveryMs, { quietMs: quietStartMs });
    /* What is wrong with its machine is said in its chat too, where it happened. */
    /* And what its owner chose that it does on top (healthreact.mjs): its agent told, or a command run. */
    const reacting = new HealthReact({ store: new Store(`${dataDir}/health-react.json`), say: (name, line) => wakeups.say(name, line), exec: (name, argv, options) => vms.exec(name, argv, options),
        isAgent: (name) => all.list().find((c) => c.name === name)?.ai === true, event: (name, line) => talk.event(name, line), docketed: (name) => dockets.on(name) });
    /* Where its chat is on, its agent is given an event when its disk or memory crosses a level (healthdocket.mjs);
       not where its owner checked its own reaction on purpose (above): one way of telling it, not two. */
    const healthDocket = new HealthDocket({ store: new Store(`${dataDir}/health-docket.json`), dockets, reacting: (name) => reacting.chosen(name) });
    health.forgotten = (name) => { healthDocket.forget(name); watchdog.forget(name); revive.forget(name); };
    /* A machine's problems worth keeping in What happened: said once, until they went away. */
    const problemsSaid = new Map();
    /* ITS WATCHDOG (watchdog.mjs): mute or full for as long as its owner set, forced off then started, once;
       its AI told in its chat, its owner alerted with the report. */
    const watchdog = new Watchdog({ conversations: all, store: new Store(`${dataDir}/watchdog.json`), actedAt: (name) => all.machineActedAt(name),
        act: async (name) => {
            events.add({ kind: 'machine', text: `Machine of ${name}: mute or full for too long, forced off and started by its watchdog`, conversation: name });
            const forced = await all.machineAction(name, 'force', { wait: true });
            if (!forced?.ok) return forced;
            return all.machineAction(name, 'start', { wait: true });
        },
        tell: (name, text, started) => all.renewed(name, text, started),
        alert: (payload) => { events.add({ kind: 'machine', text: `${payload.title}: ${payload.body ?? ''}`.trim() }); void alerts.tell(payload)?.catch?.(() => {}); } });
    /* A machine found running that was not (the VM manager started it by itself): its rules at once. */
    const wasRunning = new Map();
    health.judged = (name, record) => {
        const running = record?.state === 'Running';
        if (running && wasRunning.get(name) === false) void network.apply().catch(() => {});
        if (record?.state !== undefined && record.state !== 'Unknown') wasRunning.set(name, running);
        void watchdog.judged(name, record).catch(() => {});
        try { revive.judged(name, record); } catch { /* its tool: nothing more */ }
        talk.machine(name, record); void reacting.judged(name, record).catch(() => {});
        /* A folder that came loose and was put back: said once, in its chat (the look that put it back). */
        for (const path of record?.remounted ?? []) { try { talk.event(name, { kind: 'machine-ok', text: lineSay('line-remounted', { path }), topic: 'Machine', brief: lineSay('line-brief-folder') }); } catch { /* its chat is off */ } }
        try { healthDocket.judged(name, record); } catch { /* its docket: nothing more */ }
        const now = (record?.problems ?? []).filter((x) => x.level === 'bad' || (x.level === 'warn' && ['memory', 'disk'].includes(x.kind)));
        const before = problemsSaid.get(name) ?? new Set();
        for (const x of now) if (!before.has(x.key)) events.add({ kind: 'machine', text: `${name}: ${x.text}`, conversation: name });
        problemsSaid.set(name, new Set(now.map((x) => x.key)));
    };
    /* A machine just started: its folders are mounted again (after a build,
       a restart, a move) or looked at and put back if they came loose (after
       a wake), before its tool starts in them. */
    all.quiet = (name) => health.busy(name);
    all.mounted = async (name, again) => { if (again) await folders.remount(name).catch(() => {}); await health.check(name, { asked: true }).catch(() => {}); };
    /* What the VM manager says each machine has is what is recorded (a record
       may say otherwise: set by hand, or by an earlier version). Not waited for. */
    void all.reconcileAll?.().catch(() => {});
    /* The VM manager, watched: said to the pages when it does not answer, restarted once when stuck (vmwatch.mjs). */
    const vmWatch = new VmWatch({ paused: () => { try { return Date.now() - statSync(`${dataDir}/multipass-updating`).mtimeMs < 45 * 60_000; } catch { return false; } }, run: asHost, store: new Store(`${dataDir}/vm-manager.json`), alert: (payload) => { events.add({ kind: 'server', text: `${payload.title}: ${payload.body ?? ''}`.trim() }); void alerts.tell(payload)?.catch?.(() => {}); },
        /* #685: back after a cut, each conversation's next opening done as after a start. */
        back: () => all.managerBack() });
    const stopVmWatch = vmWatch.start(vmWatchEveryMs);
    /* A MACHINE THE VM MANAGER STARTED BY ITSELF (18-12): Multipass starts again, at its own start, every machine that ran
       when it stopped (a reboot of the host, its daemon restarted). One whose conversation is recorded asleep or stopped
       is put back so, once, said in What happened (conversations.mjs, putBack); one recorded awake is left as it is.
       Looked at once the host program has answered, then every minute (its daemon may restart while this server runs). */
    all.putBackSaid = (name, kind, report) => {
        const done = kind === 'sleep' ? 'put back to sleep' : 'stopped again';
        const failed = kind === 'sleep' ? 'it could not be put back to sleep' : 'it could not be stopped again';
        events.add({ kind: 'machine', text: `${name} had been restarted by the VM manager after a reboot: ${report?.ok ? done : `${failed} (${report?.why ?? report?.said ?? 'no answer'})`}`, conversation: name });
    };
    const putBackTick = () => { if (vmWatch.ok && all.putBackAll) void all.putBackAll().catch((error) => console.error(`put back: ${error.message}`)); };
    void hostReady.then(putBackTick, () => {});
    const putBackTimer = setInterval(putBackTick, putBackEveryMs); putBackTimer.unref?.();
    const platform = { get machines() { return vmWatch.ok; }, answerer: answerer.about(), get operators() { return team ? team.allowed() : [...operators]; }, address: publicOrigin ?? null, version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, get dictation() { return voice.current() ? (voice.model ?? 'set') : null; } };
    /* Who gets what, and a whole setup in one file: see setup.mjs. */
    /* Settings, Updates: what the updater (deploy/updater.mjs, as root) wrote, and how to ask it. */
    const updates = new Updates({ host: asHost, version: platform.version, store: new Store(`${dataDir}/updates.json`), alerts, ...(updateState ? { stateFile: updateState } : {}), ...(updateConf ? { confFile: updateConf } : {}) });
    const stopUpdates = updates.watch();
    /* Settings, Backups: what the backups (deploy/backups.mjs, as root) wrote; the homes mirrored; failures told. */
    const backups = host.length ? new Backups({ host: asHost, conversations: all, store: new Store(`${dataDir}/backups.json`), said: (text) => events.add({ kind: 'server', text }), ...(backupStatus ? { statusFile: backupStatus } : {}), alert: (payload) => alerts.tell({ ...payload, title: `${instance.name()}: ${payload.title}` }), qr: svgQr }) : null;
    const stopBackups = backups ? backups.watch() : () => {};
    const setup = new Setup({ store: new Store(`${dataDir}/flows.json`), version: platform.version, conversations: all, resources: folders, secrets, shortcuts, wakeups, answerer, talk, gitKeeper, gitAccess, mailboxes, signin, network, guide, tethers, groups, ...(setupPollMs ? { pollMs: setupPollMs } : {}) });
    const reclaiming = new Set();
    all.outside = (name) => reclaiming.has(name);
    /* This server's disk and memory, and the reserve no machine may eat into: see capacity.mjs. */
    const capacity = new Capacity({ run: asHost, store: new Store(`${dataDir}/server.json`), conversations: all, shelf, ...(serverRoomMs === undefined ? {} : { roomMs: serverRoomMs }),
        /* Under the reserve: the machine that takes the most put to sleep, the owner told, and its chat. */
        sleep: (name) => { events.add({ kind: 'machine', text: `Machine of ${name} put to sleep: this server was short of room`, conversation: name }); return all.sleep(name); },
        /* Memory short, forced off (capacity.mjs, pressureWay: the default), or frozen and so not put to sleep: through the one lock of its machine. */
        force: async (name) => { events.add({ kind: 'machine', text: `Machine of ${name} forced off: this server was short of memory`, conversation: name }); return (await all.machineAction(name, 'force', { wait: true }))?.ok === true; }, alert: (payload) => { events.add({ kind: 'server', text: `${payload.title}: ${payload.body ?? ''}`.trim() }); void alerts.tell(payload); },
        /* A machine asleep but still holding its RAM (a suspend that did not free it): its memory reclaimed, only that machine touched. */
        /* Woken and put back to sleep by the host program: never taken meanwhile for a machine started by itself (putBack). */
        reclaim: (name) => { events.add({ kind: 'machine', text: `Machine of ${name}: memory reclaimed (it was asleep but still held RAM)`, conversation: name }); reclaiming.add(name); return vms.reclaim(name).then((r) => (r.stdout || '').trim()).finally(() => reclaiming.delete(name)); },
        say: (name, text) => { try { talk.event(name, { kind: 'machine-problem', text, tone: 'warn', topic: 'Machine' }); } catch { /* its chat may be off */ } } });
    all.room = (ask) => capacity.check(ask);
    /* A COPY (conversations.copy): its work folder from its original's, host side -- what is its alone left out
       (its reminders, its pending asks to the keepers, its chat's live files) -- then the same accesses. */
    all.copyWork = (from, to, onProgress) => copyWorkFolder(folders.workFolder(from), folders.workFolder(to), onProgress);
    /* Where a conversation's work folder is on this side: a copy reads its tool's memory through it (14-11). */
    all.workFolder = (name) => folders.workFolder(name);
    /* Its reminders and wake-ups, when the copy asked for them (15-11). */
    all.copyReminders = (from, to) => { copyPlans(folders.workFolder(from), folders.workFolder(to)); wakeups.copyTo(from, to); };
    all.copyRights = async (from, to) => {
        for (const r of folders.of(from)) {
            if (r.access === 'write') gitKeeper?.beforeWriter(r.name, to, true);
            await folders.attach(to, r.name, r.access);
        }
        for (const s of secrets.of(from)) secrets.attach(to, s, true);
        tethers?.copyGrants(from, to);
        binders?.copyGrants(from, to);
        if (talk.isOn(from)) await talk.set(to, true).catch(() => {});
        const lines = guide.lines(from);
        if (lines.length) await guide.setLines(to, lines).catch(() => {});
    };
    /* A WHOLE EXPORT (conversations.exportWhole): what it was given, each by its id -- a folder, a repository or a
       mailbox by its asset, a secret by its name only (never its value), its Tether targets and its lists by theirs. */
    all.accessesOf = async (name) => accessesOf({ folders, secrets, tethers, binders, talk, guide }, name);
    /* ITS IMPORT: each given again where the same id exists here, with the same level (as copyRights does). */
    all.wakeupsOf = (name) => wakeups.exportOf(name);
    all.importReminders = (name, work, given) => { copyPlans(work, folders.workFolder(name)); wakeups.importTo(name, given); };
    all.relink = (name, given) => relinkAccesses({ folders, secrets, tethers, binders, talk, guide, gitKeeper }, name, given);
    /* A tool that ended cut for lack of memory: said in the events, to the owner, and in its chat. */
    all.onToolExit = (name, report) => {
        if (!report?.oom?.length) return;
        const size = report.memoryMb ? ` (${Math.round(report.memoryMb / 1024 * 10) / 10} GB)` : '';
        const text = `Its tool was stopped: the machine ran out of memory${size}. Give it more in Settings → Machine → Memory, or start it fresh.`;
        const said = lineSay('line-oom', { size });
        events.add({ kind: 'machine', text: `Machine of ${name}: its tool was stopped for lack of memory${size}`, conversation: name });
        void alerts.tell({ title: `${name}: its tool ran out of memory`, body: text, url: `/?c=${encodeURIComponent(name)}&open=settings` });
        try { talk.event(name, { kind: 'machine-problem', text: said, tone: 'warn', topic: 'Machine', brief: lineSay('line-brief-oom'), actions: ['memory', 'restart', 'terminal'] }); } catch { /* its chat may be off */ }
    };
    const stopWatch = capacity.start();
    /* Settings, Machines: each machine, the VM manager, this server's choices (machinelist.mjs). */
    machineList = new MachineList({ conversations: all, vms, capacity, vmWatch });
    /* The curves of the resources (history.mjs): one look a minute, from what the server knows already. */
    const history = new History({ file: `${dataDir}/history.json` });
    const historyLook = () => capacity.room().then((room) => history.sample(room, all.list().filter((c) => c.phase === 'ready').map((c) => ({ name: c.name, vm: `clv-${c.name}`, cores: c.cpus ?? 1, memoryMb: c.memoryMb, health: health.of(c.name) })))).catch(() => {});
    const historyTimer = setInterval(() => { void historyLook(); }, historyEveryMs); historyTimer.unref?.();
    /* THE SECRETS' GUARD: every machine that runs is looked at -- the names in its /run/secrets
       against those it should hold now, and what was last put there against what would be now. A
       missing one is put back, one too many taken away, a new value given: whatever path changed
       them (a page, an expiry, a machine restarted behind our back).
       The names are read by the health probe (health.mjs), in the look made anyway every few
       minutes: no command of its own. Each minute, what would be put there now is weighed against
       what was, with nothing asked of the machine: a change (a page, an expiry) is given within
       the minute, as before. */
    const guarding = new Set();
    const guardOne = async (name, listed) => {
        if (guarding.has(name)) return;
        guarding.add(name);
        try { const now = await secrets.reconcile(name, delivered.get(name), listed).catch(() => null); if (now !== null) delivered.set(name, now); } finally { guarding.delete(name); }
    };
    health.probed = (name, facts) => (facts?.secrets && all.awake().includes(name) ? guardOne(name, facts.secrets) : undefined);
    const secretsGuard = async () => {
        for (const name of all.awake()) {
            if (!delivered.has(name) || delivered.get(name) === secrets.signature(name)) continue;
            /* What it should hold changed: given again whatever is there, so nothing is asked of it first. */
            await guardOne(name, { count: 0, names: [] });
        }
    };
    const secretsTimer = setInterval(() => { void secretsGuard().catch(() => {}); }, 60_000); secretsTimer.unref?.();
    /* The machines' disks give back what was erased, every hour (conversations.trimAll, vm.mjs trim). */
    const trimTimer = setInterval(() => { void all.trimAll().catch(() => {}); }, 60 * 60_000); trimTimer.unref?.();
    /* Its AIs' past sessions archived and deleted as each conversation chose, once a day each (retention.mjs):
       looked at every hour, so that a server often restarted still makes its daily pass. */
    const historyPass = setInterval(() => { void all.pruneHistoryAll((line, bad) => { console.log(`history: ${line}`); if (bad) void alerts.tell({ title: 'An AI\'s working log', body: line }); }).catch(() => {}); }, HISTORY_LOOK_MS); historyPass.unref?.();
    /* The certificate the front serves, said in Settings (certificate.mjs). */
    const certificate = new Certificate({ origin: publicOrigin, alerts });
    /* All the machines to another disk, from Settings (machinesmove.mjs). */
    const machinesMove = new MachinesMove({ host: asHost, usedMb: () => capacity.machinesUsedMb() });
    /* What the server's programs said, and this server started again, from Settings (serverlogs.mjs). */
    /* What holds this server: measured on demand (Settings, Load, Measure; MCP), and by itself when its loop is slow (profile.mjs). */
    const profiler = new Profiler();
    const loopWatch = monitorEventLoopDelay({ resolution: 20 }); loopWatch.enable();
    const autoProfile = new AutoProfile({ profiler, file: new JsonFile(`${dataDir}/profiles.json`, {}),
        delay: () => { if (!loopWatch.count) return null; const d = { p50: Math.round(loopWatch.percentile(50) / 1e6), p99: Math.round(loopWatch.percentile(99) / 1e6) }; loopWatch.reset(); return d; } }).start();
    const serverLogs = new ServerLogs({ host: asHost, load: () => ({ ...hostTally.windows(), profiles: autoProfile.kept() }), profiler });
    /* This server's Wi-Fi, from Settings (wifi.mjs): how a switch ended, said in What happened. */
    const wifi = new Wifi({ host: asHost, said: (text) => events.add({ kind: 'server', text }) });
    /* The remote screen (MeshCentral), from Settings (meshcentral.mjs): how a turn-on ended, said in What happened. */
    const meshcentral = new MeshCentral({ host: asHost, said: (text) => events.add({ kind: 'server', text }) });
    if (team) {
        team.useAlerts(alerts);
        /* Once the accounts are read (tried again each minute until they are: never skipped for the run): the ceiling
           said; and a reconcile skipped while the registry was damaged, run now. */
        const afterAccounts = () => void team.refresh().then(async () => {
            /* Gifts of an access or a shared machine no longer there (gone while another release ran): they go. */
            /* (Only from a store that reads something: an empty one, unread, never clears anything.) */
            if (ownership.mode === 'registry') { let targets = 0; try { targets = (tethers?.store()?.targets() ?? []).filter((t) => !offeredWith(t)).length; } catch { /* unread */ } ownership.forgetGone([...(targets ? ['access'] : []), ...(all.list().length ? ['machine'] : []), ...(binders?.stored?.() ? ['list'] : [])]); }
        }, (error) => { console.error(`operators: ${error.message}`); const again = setTimeout(afterAccounts, 60_000); again.unref?.(); });
        afterAccounts();
        const watching = setInterval(() => { void team.watch().catch(() => {}); }, 60_000); watching.unref?.();
    }
    const speechLog = (line) => events.add({ kind: 'server', text: line });
    const speech = new Speech({ dir: `${dataDir}/voices`, log: speechLog, secret: (name) => { try { return secrets.reveal(name) ?? undefined; } catch { return undefined; } },
        /* The voice by default: Kyutai's Pocket TTS, run here (pocket.mjs); CLAVARIUM_POCKET=0 to leave it out. */
        pocket: process.env.CLAVARIUM_POCKET === '0' ? null : new Pocket({ dir: `${dataDir}/voices`, log: speechLog }) });
    /* WHERE A BOX'S PROGRAM COMES FROM (#711): the git sources the owner keeps (Gambeli's by default), read at the start, every
       six hours and on a button; the folder of this server (CLAVARIUM_BOX_PROGRAM_DIR, else box-firmware) stays a local source.
       CLAVARIUM_BOX_SOURCE_URL: another default address; CLAVARIUM_BOX_SOURCES_REFRESH=0: no reading by itself; CLAVARIUM_BOX_SOURCES_LOCAL=1: file:// accepted (tests). */
    const boxSources = new BoxSources({ file: new JsonFile(`${dataDir}/box-sources.json`, {}), dir: `${dataDir}/box-sources`,
        channel: () => { const u = updates.about(); return ['beta', 'next'].includes(u?.channel) ? 'beta' : 'stable'; },
        local: programReader(env.CLAVARIUM_BOX_PROGRAM_DIR || `${dataDir}/box-firmware`), localOk: env.CLAVARIUM_BOX_SOURCES_LOCAL === '1',
        url: env.CLAVARIUM_BOX_SOURCE_URL || GAMBELI_URL, said: (text) => events.add({ kind: 'server', text }), changed: () => boxes?.offerAuto?.() });
    boxes = new Boxes({ file: new JsonFile(`${dataDir}/boxes.json`, []), sources: boxSources,
        /* A new box programmed by cable from the page (#673): the merged image of the followed source (its `full`), else the one put in this folder, if any. */
        flashImage: (program) => flashImageFrom(boxSources, () => readFileSync(`${dataDir}/box-firmware/gambeli-full.bin`), undefined, program),
        /* The program offered to a box in automatic mode (#708): gambeli.bin in this folder (a server setting: the environment
           variable, else the data folder's box-firmware). None there: nothing is offered. */
        program: (model, id) => boxSources.forBox(id, model),
        /* A box withdrawn: what an API key was given of it goes with it. */
        removed: (id) => ownership.removed(`box:${id}`),
        /* A box speaks in a conversation, or in a room ('room:<id>', #281). */
        exists: (name) => all.list().some((c) => c.name === name) || (/^room:/.test(name) && Boolean(rooms?.has(name.slice(5)))),
        /* A long recording (a meeting): transcribed in parts, kept beside the conversation for its assistant. */
        react: (said) => voice.reaction(said),
        /* The wake word that learns: each box's wake clips, when it is set so (wakelearn.mjs). */
        learn: new WakeLearn({ dir: `${dataDir}/wake-learn` }),
        /* A collect session: a box's false wakes kept on purpose, nothing answered (boxcollect.mjs; started by the owner). */
        collect: new BoxCollect({ dir: `${dataDir}/box-collect`, log: (line) => events.add({ kind: 'server', text: line }) }),
        recordDir: `${dataDir}/recordings`, parts: (wav) => voice.transcribeParts(wav), keep: (name, file, text) => talk.keepText(name, file, text),
        hear: (wav, lang, how) => (how?.only ? voice.transcribe(wav, lang, { oneVoice: true }) : hearBox(voice, wav, lang)),   /* any language heard; one neither the box's (its page's) nor English heard again in the box's (voice.mjs) */
        /* Said as the person's own message, the room named (one speaker for now). */
        /* `more.cut` (17-12): its answer was cut short by its word or its button, after this sentence. */
        say: (name, text, by, more) => (/^room:/.test(name) ? rooms.say(name.slice(5), text, { box: by?.id }) : talk.say(name, text, undefined, undefined, 'voice', { by, ...(more?.cut ? { cut: more.cut } : {}) })),
        /* A discreet line in the thread, never a message to the agent: a wake ignored (05-11). A room: the log only. */
        note: (name, event) => (/^room:/.test(name) ? null : talk.event(name, event)),
        /* Each conversation's thread knows its boxes: their names, and the ids its agent answers. */
        origin: () => boxOrigin ?? publicOrigin ?? null, castAgainMs,
        changed: () => { try { rooms?.boxesBound(boxes.all()); } catch (error) { console.error(`voice boxes in rooms: ${error.message}`); } for (const c of all.list()) talk.speakers(c.name, boxes.speakersOf(c.name)); try { syncTargets(tethers.store(), boxes.all()); } catch (error) { console.error(`voice boxes in Tether: ${error.message}`); } try { castRights(ownership, boxes).prune(); } catch (error) { console.error(`voice boxes, cast: ${error.message}`); } },
        speak: (text, how) => (boxSpeak ? boxSpeak(text, how) : speech.speak(text, how)),
        log: (line) => events.add({ kind: 'server', text: line }) });
    /* Boxes in automatic mode, offered the program this server has: as they connect, and every two minutes (a new file, a box left alone). */
    const stopSources = env.CLAVARIUM_BOX_SOURCES_REFRESH === '0' ? () => {} : boxSources.start();
    const boxOffers = setInterval(() => { try { boxes.offerAuto(); } catch { /* the next time */ } }, 2 * 60_000); boxOffers.unref?.();
    /* Rooms (#268): a thread shared by several AIs, the person and boxes (rooms.mjs). */
    rooms = new Rooms({ file: new JsonFile(`${dataDir}/rooms.json`, []), dir: `${dataDir}/rooms`,
        removed: (id) => ownership.removed(`room:${id}`),
        say: (name, text, extra, files) => talk.say(name, text, undefined, files, undefined, extra),
        /* A line in an AI's own chat, not a message (it wakes nothing): a hand-over of its not passed on. */
        note: (name, text) => talk.event(name, { kind: 'room-hops', text }),
        attach: (name, fileName, request) => talk.attach(name, fileName, request),
        rooms: (name, list) => talk.rooms(name, list), conversations: () => all.list(), boxes: () => boxes.all(),
        speak: (where, text, ids, how) => { void boxes.agentSaid(where, text, ids, how); },
        /* What an AI shows in a room: opened through its own conversation, with its rights (talk.mjs). */
        reach: (name, path) => talk.reachOf(name, path), shown: (name, ref) => talk.shown(name, ref),
        /* What an AI gives another AI of the room: read from its own folders, as the room's /shown route does (api.mjs). */
        read: async (name, ref) => {
            const m = /^([a-z][a-z0-9-]{0,31}):(.+)$/.exec(String(ref ?? ''));
            if (!m) throw new Refusal(404, 'No such file.');
            if (m[1] === WORK_TAB) {
                if (all.list().find((x) => x.name === name)?.work !== 'kept') throw new Refusal(404, 'No such file.');
                return download(folders.workFolder(name), m[2]);
            }
            if (!folders.of(name).some((r) => r.name === m[1])) throw new Refusal(404, 'No such file.');
            return download(folders.folder(m[1]), m[2]);
        } });
    rooms.boxesBound(boxes.all());
    /* TIMERS AND STOPWATCH (#715, timers.mjs): each conversation's, kept on disk, ringing by themselves -- a calm line in its
       thread (never a message to its AI) and its voice boxes rung and told aloud. A box that does not accept is tried again by
       the book itself, a few times; the answer here only says whether one rang. */
    const ringBoxes = async (name, call) => {
        const mine = boxes.all().filter((b) => b.conversation === name);
        if (!mine.length) return { none: true };
        let rang = false; let why = '';
        await Promise.all(mine.map(async (b) => {
            const alert = boxes.command(b.id, { t: 'alert', text: call.line }, RING_MAX_MS);
            /* The box answers only when its button is pressed: a refusal comes at once, a ring that goes on is still waiting. */
            const first = await Promise.race([alert.then((a) => ({ a }), (e) => ({ e })), new Promise((r) => { const t = setTimeout(r, ringGraceMs); t.unref?.(); })]);
            if (first?.e) { why ||= String(first.e.message ?? 'no answer'); return; }
            if (first?.a?.ok === false) { why ||= String(first.a.detail ?? 'busy').replace(/^busy: /, ''); return; }
            rang = true;
            if (first?.a) call.pressed(); else alert.then((a) => { if (a?.ok !== false) call.pressed(); }, () => {});
            void boxes.announce(b.id, call.text, { timer: true }).catch(() => {});
        }));
        return rang ? { ok: true } : { ok: false, why: why || 'busy' };
    };
    timers = new Timers({ file: `${dataDir}/timers.json`, ...(timersNow ? { now: timersNow } : {}), ...(timersPollMs ? { poll: timersPollMs } : {}),
        lang: (name) => boxes.all().find((b) => b.conversation === name && b.lang)?.lang ?? talk.language,
        say: (name, text) => { try { talk.event(name, { kind: 'timer', text, topic: 'Timer' }); } catch { /* its chat is off */ } },
        ring: ringBoxes });
    /* The meal planning (#715, phase 2): its steps start timers of this book by themselves; "Maintenant : les pates" in the
       thread and said once on the conversation's boxes (a box that is busy loses the sentence, never the timer). */
    new Planning(timers, {
        say: (name, text) => { try { talk.event(name, { kind: 'timer', text, topic: 'Timer' }); } catch { /* its chat is off */ } },
        announce: async (name, call) => { await Promise.all(boxes.all().filter((b) => b.conversation === name).map((b) => boxes.announce(b.id, call.text, { timer: true }).catch(() => {}))); } });
    const stopTimers = timers.begin(timersEveryMs);
    /* INTERACTIVE DISPLAYS (pages.mjs): a page the AI fills, shown on another screen.
       A frame goes with its conversation; who is signed in is the one gate's word (a private conversation: none exists yet). */
    pages = new Pages({ build: `${platform.version}-${pageBuild()}`, file: `${dataDir}/pages.json`, exists: (name) => all.list().some((c) => c.name === name),
        /* No private conversation exists yet: the leak rule (pages.mjs) is armed by this callback, which answers no for now. */
        isPrivate: () => false,
        /* Who is signed in: an administrator (the gate), or a member by its address. */
        authOf: (request) => { const admin = gate(request.headers); if (admin !== undefined) return { admin: true, ...(team && admin !== 'local' ? { email: admin } : {}) }; const m = memberGate(request.headers); return m !== undefined && personOf ? { email: personOf(m).email } : undefined; },
        /* An administrator's screen lives while its address is an administrator's (people.mjs, as the gate reads it at each request). */
        stillAdmin: (email) => !team || team.allowed().some((e) => e === email && people.roleOf(e) === 'admin'),
        /* An `account` page shows a person only the conversations it may READ: the one decision (ownership, CONVENTIONS 9). */
        mayRead: (who, name) => who.admin === true || (Boolean(who.email) && ownership.decide(who.email, `conversation:${name}`, 'r')),
        /* A press reaches the AI of a conversation only from a person who may write in it (the same decision, write). */
        mayWrite: (who, name) => who.admin === true || (Boolean(who.email) && ownership.decide(who.email, `conversation:${name}`, 'w')),
        /* An `account` screen is opened by a person who reads the page as an asset (the same decision). */
        mayOpen: (who, id) => who.admin === true || (Boolean(who.email) && ownership.decide(who.email, `page:${id}`, 'r')),
        /* A page gone: its owner and what was given of it go. Its frames changed: its tools go to the conversations on one. */
        changed: ({ type, id }) => { if (type === 'removed') ownership.removed(`page:${id}`); if (type !== 'created') tethers.syncPages(pages.holders()); },
        /* An important touch wakes its conversation the way every other thing does where its chat is on: an event of its docket, told
           by the docket's own tick (dockets.mjs). Where the chat is off nothing is typed for a touch: it waits in page_events. */
        wake: (name, line) => { if (!dockets.on(name)) return false; dockets.post(name, { kind: 'page-touch', text: line }); return true; } });
    tethers.offerPages();
    tethers.syncPages(pages.holders());
    const pagesTimer = setInterval(() => { try { pages.tick(); } catch (error) { console.error(`pages: ${error.message}`); } }, 1000); pagesTimer.unref?.();
    rooms.refresh();
    /* A Tether call held for an AI at work for a room: said in that room too, closed there once decided (tethers.mjs). */
    tethers.titleOf = (name) => { const c = all.list().find((x) => x.name === name); return c?.title || name; };
    tethers.rooms = { held: (name, event) => rooms.held(name, event), closed: (ids, event) => rooms.closed(ids, event) };
    /* FEATURES (features.mjs): read from what the modules say, never a secret's value. The remote screen and the
       catalogue are slow to ask: kept a while, and never waited for long. */
    const screenNow = cached(() => meshcentral.status().catch(() => null), 60_000);
    const quick = (p, ms, fallback) => Promise.race([p, new Promise((done) => { setTimeout(() => done(fallback), ms).unref?.(); })]);
    /* API KEYS (apikeys.mjs): a third kind of subject in the table of rights; their door, /api/ext/. */
    const components = {};
    for (const name of ['clavarium-parley', 'clavarium-tether', 'clavarium-binder', 'clavarium-docket']) {
        try { components[name.slice('clavarium-'.length)] = JSON.parse(readFileSync(packageFile(name, 'package.json'), 'utf8')).version; } catch { /* not installed here */ }
    }
    const apiKeys = new ApiKeys({ store: new Store(`${dataDir}/apikeys.json`), grants, journal: `${dataDir}/apikeys.log`, exists: (name) => all.list().some((c) => c.name === name),
        roomExists: (id) => rooms.has(id), boxExists: (id) => boxes.all().some((b) => b.id === id),
        /* Its binder lists, kept on each list by Binder (binders.mjs), as a conversation's are. */
        binders: { lists: () => binders.lists(), grant: (list, subject, level, who) => binders.grant(list, subject, level, who) } });
    /* What an API client may: the one decision (CONVENTIONS.md "Access: ONE check"). */
    apiKeys.decide = (subject, asset, letter) => ownership.decide(subject, asset, letter);
    /* What the host program says of the server is never waited for long: a key gets what is known. */
    const briefly = { brief: () => quick(capacity.brief(), 3000, null), room: () => quick(capacity.room(), 3000, null) };
    const apikeys = { keys: apiKeys, status: () => statusOf({ conversations: all, talk, health, answerer, capacity: briefly, history, platform, updates, components }),
        /* What Clavarium does (jobs.mjs), as Settings shows it: the list without logs, one job with its log. */
        jobs: { list: () => withUpdates(all.jobs, all.list(), updates?.about().history ?? []), log: (id) => all.jobs.log(id) },
        /* Diagnostics (scope "diagnostics"): what Settings > Diagnostics > Load and Logs show. */
        /* 17-12: with the server's memory under pressure (swap, PSI, each machine's resident and swapped), never waited for long. */
        diagnostics: { load: async () => ({ ...serverLogs.load(), memory: await quick(capacity.memoryPressure().catch(() => ({ known: false })), 5000, { known: false }) }), profile: (seconds) => serverLogs.profile(seconds), logs: (source, span, how) => serverLogs.start(source, span, undefined, how) },
        /* A key's conversations (their chat, through talk.mjs): read as the page reads it; a message posted as the page
           posts one (its secrets lifted the same way), signed with the key's name. */
        chats: {
            list: () => all.list().map((c) => ({ id: c.name, name: typeof c.title === 'string' && c.title ? c.title : c.name })),
            chatOn: (name) => { try { return talk.of(name, { state: '1' }).on === true; } catch { return false; } },
            read: (name, part) => talk.of(name, part),
            say: (name, text, by) => talk.say(name, text, undefined, [], undefined, { by }),
            /* To act (level "act"): what the owner's buttons do. Woken as a terminal opened is (its machine started,
               its terminal kept), not waited for; put to sleep as Sleep does; its turn stopped as the Esc key does. */
            wake: (name) => {
                const c = all.get(name);
                if (c?.phase !== 'ready') throw new Refusal(409, 'This conversation is not ready.');
                if (c.asleep === true || c.stopped === true) wakeWhy.set(name, 'a key (API)');
                void bridge?.warm(name);
                return { state: c.asleep === true ? 'waking' : 'awake' };
            },
            sleep: async (name) => { await all.sleep(name); return { state: 'asleep' }; },
            stop: async (name) => {
                const c = all.get(name);
                if (c?.phase !== 'ready' || c.asleep === true) throw new Refusal(409, 'This conversation is asleep: nothing to stop.');
                const r = await vms.exec(name, escapeCommand(), { timeoutMs: 30_000 });
                if (r.code !== 0) throw new Refusal(502, 'Its turn could not be stopped.');
                return { state: 'awake' };
            },
        },
        /* Its rooms: read as the room's page reads them (names of the moment), never marked seen; posted as the person
           posts there (rooms.mjs say, `as` the key). */
        rooms: {
            list: () => rooms.list().map((r) => ({ id: r.id, name: r.name, host: r.members.find((m) => m.host)?.name ?? null, members: r.members.map((m) => ({ id: m.id, ref: m.ref, name: m.name, kind: m.kind, ...(m.host ? { host: true } : {}) })) })),
            read: (id, part) => rooms.read(id, { ...part, ...(part.last ? { last: Number(part.last) } : {}), seen: false }),
            say: (id, text, how) => rooms.say(id, text, how),
            /* To manage (level "manage", or "create rooms"): as the page asks (api.mjs /api/rooms). */
            create: (asked) => rooms.create(asked), change: (id, asked) => rooms.change(id, asked), remove: (id) => rooms.remove(id),
        },
        /* A conversation's reminders, its Docket (dockets.mjs): what the owner sees of it, one set as the tool sets one. */
        reminders: { of: (name) => dockets.of(name), set: (name, asked, by) => dockets.remind(name, asked, by), cancel: (name, plan) => dockets.cancel(name, plan) },
        /* Its binder lists: Binder asked as the key, an agent (binders.mjs asKey). */
        binder: { act: (op, args, who) => binders.asKey(op, args, who) },
        /* Its voice boxes: their state only, and a short text said aloud (boxes.mjs announce). */
        boxes: {
            list: () => { const names = new Map([...all.list().map((c) => [c.name, c.title || c.name]), ...rooms.list().map((r) => [`room:${r.id}`, r.name])]);
                return boxes.all().map((b) => ({ id: b.id, name: b.name, online: b.online, volume: b.volume, heardAt: b.heardAt ?? null,
                    where: /^room:/.test(String(b.conversation)) ? { kind: 'room', name: names.get(b.conversation) ?? null } : { kind: 'conversation', name: names.get(b.conversation) ?? null } })); },
            say: (id, text, by) => boxes.announce(id, text, by),
        } };
    const features = new Features({ file: new JsonFile(`${dataDir}/features.json`, {}), context: async () => ({
        secrets: secrets.list(), dictation: voice.about(), boxes: boxes.all(), alerts: alerts.about().devices.length,
        conversations: all.list().map((c) => ({ tool: c.tool })), tools: all.tools().map((t) => t.id),
        mail: { mailboxes: mailboxes.list().map((m) => ({ failure: m.failure })), targets: tethers.store().targets().filter((t) => t.kind === 'mail' || t.kind === 'calendar').map((t) => ({ kind: t.kind })) },
        answerer: answererConfig(env)?.models.length ?? 0, updates: updates.about(), team: team ? team.list().length : null,
        screen: await quick(screenNow(), 1500, null), catalogue: await quick(catalogue.providers().catch(() => []), 1500, []),
    }) });
    const { server, listening } = serve(port, all, folders, { gate, memberGate, personOf, originOk, hostOk, shortcuts, voice, sharing, secrets, network, signin, mailboxes, gitReview, platform, answerer, wakeups, alerts, talk, gitAccess, gitKeeper, shelf, health, setup, guide, capacity, updates, instance, certificate, team, reacting, machinesMove, serverLogs, history, events, wifi, binders, meshcentral, tethers, accounts, groups, boxes, catalogue, rooms, machineList, features, annotations, timers, pages, ownership, backups, speaker: speak ?? ((text) => speech.speak(text)), desks: new Desks({ file: new JsonFile(`${dataDir}/desktops.json`, {}) }), apikeys, relayJoin: host.length ? new RelayJoin({ host: asHost }) : null, bundles: new Bundles({ dir: `${dataDir}/imports`, folder: (name) => folders.folder(name) }), repair: (name) => repairTerminal(name) });
    server.on('close', () => { closing = true; clearInterval(pagesTimer); try { pages.close(); pages.flush(); } catch { /* the folder is gone */ } stopBinders(); stopTimers(); stopTethers(); stopProposals(); clearInterval(historyTimer); clearInterval(secretsTimer); clearInterval(trimTimer); clearInterval(historyPass); history.save(); stopVmWatch(); clearInterval(putBackTimer); stopShelf(); stopHealth(); stopNetworkWatch(); stopUpdates(); stopSources(); stopBackups(); stopWatch(); clearInterval(mailTimer); clearInterval(restartTimer); clearInterval(expiryTimer); clearInterval(answerTimer); clearInterval(wakeTimer); clearInterval(docketTimer); clearInterval(stopSigninHelp); dockets.stop(); clearInterval(gitTimer); talk.stop(); });
    let closing = false;
    boxes.attach(server, WebSocketServer);
    attachPages(server, pages, WebSocketServer);
    browsers.attach(server, WebSocketServer); server.on('close', () => browsers.shutdown());
    /* A machine's shared SSH console, live in its asset panel (sshconsole.mjs): the same checks as the terminal. */
    /* (A member too: its address, for the one decision -- an access it may use.) */
    const consoles = attachConsole(server, { tethers, gate: (headers) => { const who = gate(headers); if (who !== undefined) return who; const m = memberGate(headers); return m !== undefined && personOf ? personOf(m).email : undefined; }, decide: (who, asset, letter) => ownership.decide(who, asset, letter), originOk });
    /* The wake word's weekly threshold tuning (Sunday from 03:00, each box's own time): looked at every 10 minutes. */
    /* ONCE A WEEK, A FRESH START SUGGESTED to each AI (freshstart.mjs): through its docket, at its quiet minute, never forced. */
    const weeklyFresh = new WeeklyFresh({ list: () => all.list(), awake: () => all.awake(), docketOn: (name) => dockets.on(name), post: (name, event) => dockets.post(name, event), store: new JsonFile(`${dataDir}/weekly-fresh.json`, {}) });
    const weeklyFreshTimer = setInterval(() => { try { weeklyFresh.tick(); } catch (error) { console.error(`weekly fresh start: ${error.message}`); } }, WEEKLY_FRESH_EVERY_MS); weeklyFreshTimer.unref?.(); server.on('close', () => clearInterval(weeklyFreshTimer));
    const wakeWeekly = setInterval(() => { try { boxes.wakeWeekly(); } catch (error) { console.error(`wake tuning: ${error.message}`); } }, 10 * 60_000); wakeWeekly.unref?.(); server.on('close', () => clearInterval(wakeWeekly));
    /* A collect session's clock: the stations asked, its end, the speaker told to stop (boxcollect.mjs). */
    /* Each minute: a box whose hour changed (dusk, dawn) is given the volume of the new one (boxes.mjs, the night volume). */
    const volumeTick = setInterval(() => { boxes.volumeTick().catch((error) => console.error(`box volume: ${error.message}`)); }, 60_000); volumeTick.unref?.(); server.on('close', () => clearInterval(volumeTick));
    const collectTick = setInterval(() => { boxes.collectTick().catch((error) => console.error(`box collect: ${error.message}`)); }, 30_000); collectTick.unref?.(); server.on('close', () => clearInterval(collectTick));
    for (const c of all.list()) talk.speakers(c.name, boxes.speakersOf(c.name));
    try { syncTargets(tethers.store(), boxes.all()); } catch (error) { console.error(`voice boxes in Tether: ${error.message}`); }
    bridge = attachBridge(server, {
        onCut: () => hostTally.noteCut(),
        decide: (who, asset, letter) => ownership.decide(who, asset, letter),
        onRejoin: (name) => all.rejoin(name),
        /* Put to sleep or stopped: a page that comes back by itself does not wake it (bridge.mjs, CLOSE_ASLEEP). */
        asleep: (name) => { const c = all.get(name); return c?.asleep === true || c?.stopped === true; },
        onTyped: (name, data) => { answerer.typed(name, data); talk.typed(name); all.touch(name); typingWatch.typed(name, data); },
        spawn: async (name, cols, rows, say, who) => {
            const [program, ...argv] = await all.open(name, say, who ?? wakeWhy.take(name));
            const started = pty.spawn(program, argv, { name: 'xterm-256color', env: withoutTmux(env), cols, rows });
            /* Its start is over once something is drawn (nothing of it is
               read), once it ends, or after a while whatever happens. Not
               written once this server is closing: a terminal killed by the
               closing is no news, and the next start forgets the steps anyway. */
            let over = false;
            const end = () => { if (over) return; over = true; clearTimeout(late); drawn.dispose?.(); if (!closing) all.attached(name); };
            const drawn = started.onData(end);
            const late = setTimeout(end, DRAWN_MS); late.unref?.();
            started.onExit(end);
            return started;
        },
        onLeft: (name) => all.left(name),
        onEnded: (name) => all.ended(name),
        gate, originOk,
        /* A member: a conversation whose terminal it was given, by name only (#419). */
        memberName: (headers, wanted) => { const m = memberGate(headers); if (m === undefined || !personOf) return undefined; const p = personOf(m); return accessGate([{ asset: `conversation:${wanted}`, letter: 'x' }], (t) => Boolean(team?.ownership?.decide(p.email, t.asset, t.letter))).ok ? wanted : undefined; },
    });
    /* A member's own conversation brought into a room: its owner given the room (#431 step 4). */
    rooms.joined = (id, conversations) => assetTypes.roomJoined(id, conversations);
    /* A pairing code made for a conversation: refused once that conversation is made again (a new one of its name). */
    boxes.stampOf = (conversation) => all.list().find((c) => c.name === conversation)?.createdAt ?? null;
    /* A role or a person's right changed: the terminals it held and lost go at once (#419). */
    people?.useChanged?.(() => { bridge.recheck(); consoles?.recheck?.(); });
    all.drop = (name) => bridge.drop(name);
    /* And a right that ends by itself: seen within a minute. */
    const rechecking = setInterval(() => bridge.recheck(), 60_000); rechecking.unref?.();
    /* A TERMINAL THAT DOES NOT COME, though its machine runs (asked by the
       page once it has waited): repaired (conversations.mjs), then opened
       again before the page comes back for it. */
    repairTerminal = async (name) => {
        const done = await all.repairTerminal(name);
        await bridge.warm(name);
        return { ...done, open: bridge.open(name) };
    };
    /* The terminal of a running machine is opened before anybody asks: a
       conversation just built, and at start every conversation whose machine
       runs. A page then shows its terminal at once. */
    /* A machine is ready: its terminal is opened and kept. Its folders are
       shown in it first (after a rebuild there are some), and its health is
       looked at (folders that did not come back are put back): both on the
       way, as steps of its start (`mounted` above, conversations.mjs). */
    /* Resolves once its terminal is open (a change of AI waits for it); `warm` never rejects. */
    all.ready = (name) => { toolbox.forget(name); return bridge.warm(name); };
    /* Their health too: after a restart of the host, a folder may not have come back. */
    /* The tools are shown in them first: a machine made before /tools existed gets it now, not as "a folder that came loose". */
    /* After the quiet start, one machine after another (QUIET_STEP_MS apart). */
    const warmAll = async () => {
        let first = true;
        for (const name of all.awake()) {
            if (closing) return;
            if (!await all.running(name).catch(() => false)) continue;
            if (!first && quietStartMs > 0) await new Promise((r) => { setTimeout(r, QUIET_STEP_MS).unref?.(); });
            first = false;
            await toolbox.show(name).catch(() => {}); void health.check(name).catch(() => {}); await bridge.warm(name);
        }
    };
    if (quietStartMs > 0) setTimeout(() => { void warmAll().catch(() => {}); }, quietStartMs).unref?.();
    else void warmAll().catch(() => {});
    /* The timers' book, for a test that makes them without an AI (test/timers-api.test.mjs). */
    server.timers = timers;
    server.pages = pages;
    return listening;
}

/* One line of the host program's settings (/etc/clavarium/host.conf), or ''. */
function hostSetting(key) {
    let text = '';
    try { text = readFileSync('/etc/clavarium/host.conf', 'utf8'); } catch { return ''; }
    return (text.split('\n').find((l) => l.startsWith(`${key}=`)) ?? '').slice(key.length + 1).trim();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    /* A promise rejected that nobody waited for is said, not fatal: one unlucky
       call must not take every conversation's server down with it. */
    process.on('unhandledRejection', (reason) => { console.error(`unhandled: ${reason?.stack ?? reason}`); });
    const argv = process.argv.slice(2);
    const port = Number(option(argv, 'port', '7717'));
    const host = option(argv, 'host', '');
    if (host) {
        const dataDir = option(argv, 'data', `${process.cwd()}/data`);
        /* Behind the edge: who the operators are, and the address people use. */
        const operators = readOperators(option(argv, 'operators', ''));
        const publicOrigin = option(argv, 'public-origin', '') || undefined;
        if (operators.length === 0) console.log('No --operators: development mode, anyone on this machine is the operator.');
        const vaultKey = option(argv, 'vault-key', '') || undefined;
        /* Where the shared folders live: $MNT, declared to the host program in
           its own settings, read here so that both agree (see clavarium-host). */
        const mntDir = hostSetting('MNT') || dataDir;
        /* --name: the name of this Clavarium until one is chosen in Settings (instance.mjs). */
        const name = option(argv, 'name', '') || undefined;
        /* The size of a kept work folder unless its conversation has one (#509): the host program's own (WORK_MB). */
        const workMb = Number(hostSetting('WORK_MB')) || undefined;
        const server = await startHome({ port, host: host.split(' ').filter(Boolean), dataDir, mntDir, operators, publicOrigin, vaultKey, appName: name, quietStartMs: QUIET_START_MS, workMb }).catch((error) => { console.error(`start: FAILED: ${error.message}`); process.exit(1); });
        console.log(`http://127.0.0.1:${server.address().port}/`);
    } else {
        const command = option(argv, 'command', 'bash').split(' ').filter(Boolean);
        const server = await start({ port, command, cwd: option(argv, 'cwd', process.cwd()) });
        console.log(`http://127.0.0.1:${server.address().port}/?c=demo`);
    }
}
