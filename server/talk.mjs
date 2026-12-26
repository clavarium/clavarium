/* TALK: a conversation with a tool, on a screen that is not its terminal.
 *
 * THIS IS A BRANCHING ON PARLEY (clavarium-parley, a project of its own, an npm
 * dependency at an exact version: server/parley.mjs). Parley gives the tool six verbs -- a command, `parley`,
 * which this server installs in every machine from /tools (toolbox.mjs) -- and
 * gives this server the other side. PARLEY ANNOUNCES, THIS SERVER DECIDES:
 *
 *   WHERE THE BRIDGE LIVES   in the conversation's own work folder, kept by
 *                            this server: /work/.parley in its machine. No
 *                            address, no port, nothing new in the machine.
 *   THE INVITATION           typed once in its terminal when the owner asks:
 *                            Parley is installed, use it, write
 *                            to the person in their language; and, this
 *                            server's own sentence, where to check out its
 *                            branches (BRANCHES).
 *   person-wrote             one line, WAKE, typed in its terminal: once
 *                            until the tool has read, never while somebody
 *                            types there, never into a machine that does not
 *                            run (the message waits, and the line is typed
 *                            when it runs again); still unread a while
 *                            after, typed again by itself (RENUDGE_MS).
 *   agent-asked, waiting     the owner's devices are alerted.
 *   agent-showed             a file under /work or in an attached folder is
 *                            opened from the page; any other is said to be
 *                            outside the shared folders.
 *   agent-doing              nothing: the page shows it, nobody is alerted.
 *   person-reacted           as Parley's set says: "stop" wakes it at once,
 *                            even while it works (WAKE typed again if it was
 *                            told already); "go", "disagree", "unclear",
 *                            "redo" wake it as a message does; "agree",
 *                            "later", "love" wake nobody (read with the next
 *                            message).
 *
 * And this server's own part of the thread:
 *
 *   LINES OF THE MACHINE     what its health says is wrong (memory, disk, a
 *                            machine that does not answer), and its restarts,
 *                            put in the thread where they happened, kept here
 *                            (never in the bridge folder: the tool writes
 *                            there), each with what can be done about it.
 *   AFTER A RESTART          the tool starts again with no memory of the
 *                            chat: once it had time to start, REREAD is typed
 *                            in its terminal, once (it reads the end of the
 *                            thread, as far as the owner chose, and further
 *                            back as it needs).
 *   THE THREAD, KEPT HERE    Parley's own copy (its `keep`): every line read
 *                            or written is kept in this server's data, one
 *                            folder per conversation, out of the machine's
 *                            reach. That copy is what the page shows; a line
 *                            the tool rewrote or deleted in /work/.parley --
 *                            the person's too -- is said in the thread
 *                            ("History changed here"), never taken.
 *   FILES OF THE PERSON      attached to a message, put under
 *                            /work/.parley/files/<id>/<name>, and the message
 *                            gives the tool their paths.
 *
 * Off by default, per conversation. Like the answerer, it is a place where
 * this server reads what a tool wrote: only where the owner turned it on.
 * What the tool prints in its terminal is never read. And it works as far as
 * the tool agrees to use it.
 */
import { conversed } from './converse.mjs';
import { posix, join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, lstatSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { install, Parley, WAKE, URGENT, reread, texts, fill, LANGUAGES, SHOWN_MAX, FILES_MAX } from 'clavarium-parley/host';
import { featureWords } from './features.mjs';
import { settingsWords } from './settingswords.mjs';
import { say as lineSay, plain } from './linewords.mjs';
import { importFile } from './files.mjs';
import { KEYS } from 'clavarium-parley/ui';
import { Refusal, SESSION } from './conversations.mjs';
import { SOCKET } from './tmux.mjs';
import { inTurn } from './typeturn.mjs';
import { isConversationName } from './names.mjs';
import { parleyVersion } from './parley.mjs';
import { withTags, byTags, tagList, tagsAsked, tagsOf, sortingOf, setSorting, tagName, tagSet } from './tags.mjs';
import { topicsOf, isClosed, topicName, changeTopic, readSummary, summaryAsk, retagKnown, putBack } from './topics.mjs';

export const FOLDER = '.parley';
/* ITS KEPT WORK FOLDER FULL (#509): its chat lives there, so nothing more can be written to it -- said as such, never
   as a folder that went (the owner saw it as a disk « disconnected »). */
export const WORK_FULL = 'Its work folder is full: this message could not be written. Make it larger (its settings, Work folder) or remove files from it.';
/* What the owner may choose for archiving a thread (setSplit): messages from 500 to 100,000, days from half a day to a year. */
export const SPLIT_MESSAGES = Object.freeze([500, 100_000]);
export const SPLIT_DAYS = Object.freeze([0.5, 365]);
const IN_MACHINE = `/work/${FOLDER}`;
/* Texts this server gives the tool to read (keepText): kept this many days, this many at most of one name. */
export const KEPT_TEXT_DAYS = 7;
export const KEPT_TEXTS = 10;
/* A part of the thread as the page asks for it (?last=200, ?days=3, ?before=ID, ?from=ID, ?since=CURSOR): Parley's options, or null. */
export function partOf(query) {
    if (!query || typeof query !== 'object') return null;
    const get = (k) => (typeof query.get === 'function' ? query.get(k) : query[k]);
    /* ?state=1: whether it is on, and no message (the page asks it often). */
    if (String(get('state') ?? '') === '1') return { state: true };
    const out = {};
    for (const k of ['last', 'days']) { const v = get(k); if (v !== null && v !== undefined && /^[1-9]\d{0,4}$/.test(String(v))) out[k] = Number(v); }
    for (const k of ['before', 'from', 'since']) { const v = get(k); if (typeof v === 'string' && PART.test(v)) out[k] = v; }
    return Object.keys(out).length ? out : null;
}
const PANE = `=${SESSION}:`;
/* Nothing is typed in a terminal somebody typed in this recently. */
export const TYPING_QUIET_MS = 4000;
/* A line that waits is tried again this often (a machine that does not run is not touched: only its state is asked). */
export const RETRY_MS = 10_000;
/* A line held at the last moment (#type's `hold`): not typed, not failed. */
const HELD = Symbol('held');
/* THE LINE AND ITS ENTER ARE TYPED APART, this long apart. Arriving in one
   read, "text" and Enter look like a paste to a tool that guesses pastes from
   how fast the keys come (measured in tmux: send-keys of both in one command
   gives the program one read, "text\r"): the Enter is then a new line in its
   input, not a send. Waited inside the same tmux command (run-shell -d) or
   by the terminal bridge: no second call into the machine. */
export const ENTER_AFTER_MS = 200;
/* WHAT IS KNOWN, NOT ASKED. Asking the VM manager whether the machine runs
   costs half a second for every message (measured on a real server). The
   machine is known to run when its terminal is kept open (it is closed before
   any sleep or stop), when a line was typed into it this recently, or when
   its health was looked at this recently and found it running -- in both
   cases only if its terminal was not closed since. Anything else is asked. */
export const TYPED_KNOWN_MS = 60_000;
export const HEALTH_KNOWN_MS = 150_000;
/* The one tmux command that types a line, waits, and presses Enter: an
   argument vector, no shell. tmux reads an argument that ENDS with ";" as the
   end of a command: such a last ";" is written "\;", which tmux gives back
   as ";" (tried). */
export const enterCommand = () => ['tmux', '-L', SOCKET, 'send-keys', '-t', PANE, 'Enter'];
/* Escape, alone: what the Esc key of the page's key row sends -- a tool's current turn stopped (an API key that may act, apikeys.mjs). */
export const escapeCommand = () => ['tmux', '-L', SOCKET, 'send-keys', '-t', PANE, 'Escape'];
/* A PANE SCROLLED BACK IS IN COPY MODE (`mouse on`: the wheel of any screen puts it there, and it stays
   there when that screen goes away): the keys of a line typed then are copy-mode commands, the line never
   reaches the tool and its Enter only leaves the mode (tried with tmux 3.4). The mode is left first, in
   the same command -- nothing is done to a pane that is not in a mode (no shell: -F reads a format). */
const LEAVE_MODE = ['if-shell', '-F', '-t', PANE, '#{pane_in_mode}', `send-keys -t ${PANE} -X cancel`, ';'];
export function typeCommand(line) {
    const text = line.endsWith(';') ? `${line.slice(0, -1)}\\;` : line;
    return ['tmux', '-L', SOCKET, ...LEAVE_MODE, 'send-keys', '-t', PANE, '-l', '--', text, ';', 'run-shell', '-d', String(ENTER_AFTER_MS / 1000), ';', 'send-keys', '-t', PANE, 'Enter'];
}
/* Where the line is in typeCommand's argument vector. */
export const TYPED_AT = 3 + LEAVE_MODE.length + 5;
/* Added to Parley's invitation, this server's own sentence: a branch can be
   checked out in one folder only, and /tmp is emptied when the machine
   restarts, with the work left there. Typed in a terminal: no quote, no
   backquote, nothing a shell would run. */
export const BRANCHES = 'Check out your branches in the main folder of the repository or under /work, never in /tmp: a branch can be checked out in one folder only, and /tmp is emptied when the machine restarts. The checks before sending run in a copy made at exactly the commit to send (CLAVARIUM_CHECK_COPY, CLAVARIUM_CHECK_HEAD): never write a check that needs the main folder on a branch or at that commit.';
/* THE LINE TYPED AGAIN BY ITSELF (17-11): one line lost (a pane in copy mode, a tool drawing a modal)
   silenced every later one, the tool "told" till it read. A message still unread this long after its
   line was typed has it typed again, these long after the last -- three times at most, then no more
   (never a reminder without end): the owner's "Remind it" is there. Kept in its record: a restart of this server goes on. */
export const RENUDGE_MS = Object.freeze([60_000, 180_000, 600_000]);
/* After a restart, the tool is given this long to start before REREAD is typed. */
export const REREAD_AFTER_MS = 10_000;
/* READY, NOT JUST STARTED. The tool starts when its terminal is opened, which
   may be well after the restart was said; and a tool still starting does not
   read its keyboard yet: the line and its Enter then wait together, and are
   read at once as a paste -- the Enter becomes a new line in its input box,
   never sent (seen on a real deployment). REREAD is typed once its terminal
   has been open REREAD_AFTER_MS and nothing has come out of it for
   SETTLED_MS; after READY_MAX_MS open, typed anyway (a tool that never stops
   drawing). */
export const SETTLED_MS = 2_000;
export const READY_MAX_MS = 60_000;
/* Lines of the machine kept for one conversation, at most. */
export const SYSTEM_MAX = 50;
/* THE THREAD'S OWN LINES, by kind of event, and how much each matters --
   said by this server, which knows what happened, never guessed by the page
   from the words. The page (Parley) shows "needs-you" in every view, "news"
   in the simple view as a compact line (grouped when several follow), and
   "trace" in the detailed view only. A successful send is news whatever the
   branch: the owner allowed each one. The owner may move a kind to another
   level (Settings); nothing else of a line changes with it. */
export const LEVELS = Object.freeze(['needs-you', 'news', 'trace']);
/* The file a tool puts beside its chat to be restarted (see restartAsked). */
export const RESTART_ASKED = 'restart-asked';
export const EVENT_LEVELS = Object.freeze({
    sent: 'news',
    /* A branch waiting for its checks before it goes (#430, 29-11): a trace, shown when one asks. */
    checking: 'trace',
    'room-hops': 'news',
    refused: 'needs-you',
    'sent-by-hand': 'news',
    origin: 'trace',
    wakeup: 'trace',
    'machine-problem': 'needs-you',
    'machine-ok': 'news',
    restarted: 'news',
    /* New tools in its machine that its tool reads only when it starts: a restart recommended (main.mjs). */
    'tools-updated': 'news',
    /* Its docket (dockets.mjs): what it handled, what it could not, what it never did; a reminder it set itself. */
    /* What it handled is a trace by default: one line, in the detailed view; what failed or was never handled calls. */
    'docket-done': 'trace',
    'docket-failed': 'needs-you',
    'docket-unhandled': 'needs-you',
    'docket-reminder': 'trace',
    /* Its tool signs in through another conversation's browser (signinhelp.mjs, 15-11): handed over, signed in, or back to the person. */
    'signin-help': 'news',
    /* A Tether call its agent asks the owner to allow (tethers.mjs): offered in the thread with
       Accept / Refuse, the same block a machine problem uses. Its closing line (decided here, from
       Assets, or by the agent) is a trace that carries the call's id, so the buttons close with it. */
    'tether-demande': 'needs-you',
    'tether-done': 'trace',
    /* Something that happened later to what its agent did (a mail that came back, an invitation declined):
       news, raised to needs-you when it failed or was refused (tethers.mjs). */
    'tether-notice': 'news',
    /* A setting its AI proposed, refused (#618, proposals.mjs): Undo offered a few minutes. */
    'proposal-refused': 'news',
    /* A timer that rang, or whose box could not ring (timers.mjs, #715): one calm line, never a message to its agent. */
    timer: 'news',
});
const TONES = ['warn', 'bad'];
/* The last message as one plain line, for the list of conversations (18-12: "[Priorities](list:…)" showed raw): a
   link reads as its words, the marks of bold and code go; 90 characters. */
export const plainLine = (text) => String(text)
    .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 90);
/* Bounds of a line: its text, its group (topic), what the grouped line says of it (brief), its buttons. */
const EVENT_TEXT_MAX = 500;
const TOPIC_MAX = 40;
const BRIEF_MAX = 60;
const ACTIONS_MAX = 4;
const ACTION = /^[a-z]{1,20}(:[a-z0-9][a-z0-9._-]{0,63})?$/;
const REQUEST_MAX = 8000;
const OUTCOMES = ['yes', 'always', 'no', 'timeout', 'withdrawn', 'stopped'];
/* A LINE'S TEXT IN THE READER'S WORDS (Parley 0.17.71): plain text, or `{k, v, t}` -- a word of Parley's
   dictionary, its values (text, a number, or such a word again), and `t`, the plain English an older screen
   says. Kept bounded: `t` as long as a plain text may be; a word without its `t` is none. */
const WORD = /^[a-z0-9-]{1,60}$/;
function lineWords(x, max, depth = 0) {
    if (typeof x === 'string') { const t = x.trim(); return t ? t.slice(0, max) : null; }
    if (typeof x === 'number') return Number.isFinite(x) ? x : null;
    if (!x || typeof x !== 'object' || Array.isArray(x) || depth > 3 || typeof x.k !== 'string' || !WORD.test(x.k)) return null;
    const t = typeof x.t === 'string' ? x.t.trim().slice(0, max) : '';
    if (!t) return null;
    const v = x.v && typeof x.v === 'object' && !Array.isArray(x.v)
        ? Object.fromEntries(Object.entries(x.v).filter(([n]) => /^[a-z]{1,20}$/.test(n)).slice(0, 8).map(([n, y]) => [n, lineWords(y, EVENT_TEXT_MAX, depth + 1)]).filter(([, y]) => y !== null)) : null;
    return { k: x.k, ...(v && Object.keys(v).length ? { v } : {}), t };
}
/* A line's text, topic or brief as given: text, or such a word; null when it says nothing. */
const lineSaid = (x, max) => lineWords(x && typeof x === 'object' ? x : String(x ?? ''), max);
/* Where the person's files go, in the bridge folder; one folder per file, named by an id. */
const FILES = 'files';
const ATTACHED = new RegExp(`^/work/\\${FOLDER}/${FILES}/([0-9a-f-]{36})/([^/]+)$`);
/* An operator's own dictionary: so many words, so long each, at most. */
const OWN_MAX = 200;
const WORD_MAX = 500;
/* The words of the page and of the alerts. */
const WORDS = Object.freeze([...KEYS, 'alert-asks', 'alert-waits']);

/* WHAT IS READ OF THE THREAD AT FIRST: the newest messages, or those of the last days. The
   screen chooses for itself (each device, app.js); the tool's choice is the owner's, here:
   what REREAD asks it to read after a restart, and what its guide says. Either way the rest
   is there, read on demand: the thread is never cut, summarised nor compacted. */
export const WINDOWS = Object.freeze(['messages:100', 'messages:200', 'messages:500', 'days:1', 'days:3', 'days:7']);
export const AI_WINDOW = 'messages:100';
export const windowOf = (choice) => { const [kind, n] = String(choice).split(':'); return kind === 'days' ? { days: Number(n) } : { last: Number(n) }; };
/* What the page may ask for: a part of the thread (Parley's read(options)), its own cursor for "since". */
const PART = /^[A-Za-z0-9._~-]{1,200}$/;
export class Talk {
    #store; #words; #vms; #conversations; #resources; #toolbox; #warm; #alert; #spoke; #inRoom; #listening = new Map(); #every; #now;
    #typedAt = new Map(); #nextTry = new Map(); #trying = new Map(); #ticking = new Map(); #timer; #lastLang = 'en'; #rereadAfter;
    #terminal; #health; #ranAt = new Map(); #kept; #screen; #dropSecret; #log; #holdLine; #retag;

    /* `alert({ title, body, url })`: told when the tool asks, or waits.
       `words`: a store for the owner's choice of words (one record). */
    /* `terminal`: the terminals the bridge keeps open (bridge.mjs): `open(name)`,
       `type(name, line, enterAfterMs)`, `droppedAt(name)`. `health`: what was
       last seen of each machine (health.mjs), `of(name)`. Both optional. */
    /* `keptDir`: where each conversation's thread is kept (its own folder),
       in this server's data -- never in the work folder, which its machine
       writes. Without it, the bridge folder is all there is. */
    constructor({ store, words, vms, conversations, resources, toolbox = null, warm = async () => {}, alert = () => {}, spoke = () => {}, inRoom = () => {}, listenEveryMs = 2000, now = () => Date.now(), rereadAfterMs = REREAD_AFTER_MS, terminal = null, health = null, keptDir = null, screen = null, dropSecret = null, holdLine = null, retag = null, log = (line) => console.log(line) }) {
        /* Whether Parley's host knows « filed by the AI » (its version); a stand-in may say so. */
        this.#retag = retag ?? retagKnown(parleyVersion());
        this.#log = log; this.#holdLine = holdLine;
        this.#terminal = terminal; this.#health = health; this.#kept = keptDir; this.#screen = screen; this.#dropSecret = dropSecret;
        this.#store = store; this.#words = words; this.#vms = vms; this.#conversations = conversations; this.#resources = resources; this.#toolbox = toolbox; this.#warm = warm; this.#alert = alert; this.#spoke = spoke; this.#inRoom = inRoom; this.#every = listenEveryMs; this.#now = now; this.#rereadAfter = rereadAfterMs;
        for (const s of store.all()) if (s.on === true) this.#listen(s.name);
        this.#timer = setInterval(() => { void this.#tick(); }, Math.min(listenEveryMs, 1000));
        this.#timer.unref?.();
    }

    /* One conversation's record, as kept (18-11: the whole list was made again -- sorted, each with its tool -- for each
       path a message showed: half a second for one page of a long thread on the owner's server). */
    #one(name) { return typeof this.#conversations.get === 'function' ? this.#conversations.get(name) : this.#conversations.list().find((x) => x.name === name); }
    #known(name) {
        const c = isConversationName(name) ? this.#one(name) : undefined;
        if (!c) throw new Refusal(404, 'No such conversation.');
        return c;
    }
    #dir(name) { return `${this.#resources.workFolder(name)}/${FOLDER}`; }
    #keep(name) { return this.#kept && isConversationName(name) ? join(this.#kept, name) : undefined; }

    /* ---- the words a person reads ---- */
    settings() {
        const s = this.#words?.get('words') ?? {};
        return { lang: s.lang ?? 'device', own: s.own ?? {}, languages: [...LANGUAGES], english: texts('en') };
    }
    /* `lang`: 'device' (each screen its own language) or one of LANGUAGES.
       `own`: whole or partial, any word replaced by any text: only the
       words that exist are taken, and they are shown as text. */
    setWords({ lang, own } = {}) {
        if (lang !== 'device' && !LANGUAGES.includes(lang)) throw new Refusal(400, `The language is "device" or one of: ${LANGUAGES.join(', ')}.`);
        const given = own ?? {};
        if (typeof given !== 'object' || Array.isArray(given)) throw new Refusal(400, 'Your words are a list of "word": "text" pairs, written as JSON: {"send": "Go"}.');
        const entries = Object.entries(given);
        if (entries.length > OWN_MAX) throw new Refusal(400, `${OWN_MAX} words at most.`);
        const unknown = entries.map(([key]) => key).filter((key) => !WORDS.includes(key));
        if (unknown.length > 0) throw new Refusal(400, `There is no such word: ${unknown.slice(0, 5).join(', ')}. The words are: ${WORDS.join(', ')}.`);
        const bad = entries.filter(([, value]) => typeof value !== 'string' || value.length > WORD_MAX).map(([key]) => key);
        if (bad.length > 0) throw new Refusal(400, `Each word is a text of ${WORD_MAX} characters at most: ${bad.slice(0, 5).join(', ')}.`);
        this.#words.put({ name: 'words', lang, own: Object.fromEntries(entries) });
        return this.settings();
    }
    /* What the thread shows of each kind of event: the level the owner
       chose for it, or its own. Kept with the words (one more record). */
    thread() {
        const own = this.#words?.get('thread')?.levels ?? {};
        const levels = Object.fromEntries(Object.entries(EVENT_LEVELS).map(([kind, level]) => [kind, LEVELS.includes(own[kind]) ? own[kind] : level]));
        return { levels, defaults: { ...EVENT_LEVELS }, choices: [...LEVELS] };
    }
    /* `levels`: whole or partial, { kind: level }. A kind left out keeps its
       own level; only what differs from it is kept, so that a later change
       of a default reaches the owners who never chose. */
    setThread({ levels } = {}) {
        if (typeof levels !== 'object' || levels === null || Array.isArray(levels)) throw new Refusal(400, 'The levels are a list of "kind": "level" pairs: {"origin": "news"}.');
        const entries = Object.entries(levels);
        const unknown = entries.map(([kind]) => kind).filter((kind) => !Object.hasOwn(EVENT_LEVELS, kind));
        if (unknown.length > 0) throw new Refusal(400, `There is no such kind of event: ${unknown.slice(0, 5).join(', ')}. The kinds are: ${Object.keys(EVENT_LEVELS).join(', ')}.`);
        const bad = entries.filter(([, level]) => !LEVELS.includes(level)).map(([kind]) => kind);
        if (bad.length > 0) throw new Refusal(400, `A level is one of: ${LEVELS.join(', ')} (${bad.slice(0, 5).join(', ')}).`);
        const merged = { ...this.thread().levels, ...Object.fromEntries(entries) };
        this.#words.put({ name: 'thread', levels: Object.fromEntries(Object.entries(merged).filter(([kind, level]) => EVENT_LEVELS[kind] !== level)) });
        return this.thread();
    }
    /* The language of the last screen that asked for words (its person's, for what the server says by itself). */
    get language() { return this.#lastLang; }
    /* The words for a screen whose own language is `device`. */
    /* `chosen`: the account's own choice (#515: 'fr', 'en', 'device'), before the server's. */
    words(device, chosen = null) {
        const s = this.settings();
        const lang = chosen === 'device' ? String(device ?? 'en') : chosen || (s.lang === 'device' ? String(device ?? 'en') : s.lang);
        const words = texts(lang, s.own);
        this.#lastLang = words.lang;
        /* The words of Features (features.mjs) and of the settings pages (settingswords.mjs) for this language, the owner's own over them as over the others. */
        const more = { ...featureWords(words.lang), ...settingsWords(words.lang) };
        for (const [key, value] of Object.entries(s.own ?? {})) if ((key.startsWith('features-') || key.startsWith('set-')) && typeof value === 'string') more[key] = value.slice(0, 500);
        return { ...more, ...words };
    }

    /* ---- what the tool posts ---- */
    #reach(name, path) {
        const p = posix.normalize(String(path ?? ''));
        if (!p.startsWith('/') || p.includes('/../')) return null;
        if (p.startsWith('/work/')) {
            const inner = p.slice('/work/'.length);
            /* The bridge folder is not the tool's to show -- but for the files the person attached there. */
            if (!inner || inner === FOLDER || (inner.startsWith(`${FOLDER}/`) && !ATTACHED.test(p))) return null;
            return this.#one(name)?.work === 'kept' ? `work:${inner}` : null;
        }
        const m = /^\/resources\/([a-z][a-z0-9-]{0,31})\/(.+)$/.exec(p);
        return m && this.#resources.of(name).some((x) => x.name === m[1]) ? `${m[1]}:${m[2]}` : null;
    }

    /* How this conversation's chat opens a path of its own ("work:report.html"), or null: what a room it is in
       opens of what it shows there (rooms.mjs), with its rights. */
    reachOf(name, path) { return this.#reach(name, path); }

    #parley(name, reacted = () => {}) {
        return new Parley(this.#dir(name), {
            keep: this.#keep(name),
            reach: (path) => this.#reach(name, path),
            on: (event) => {
                if (event.type === 'person-reacted') { reacted(event); return; }
                if (event.type === 'person-wrote') { this.#want(name); return; }
                /* What the tool says or asks: a voice box of this conversation may read it aloud (boxes.mjs). */
                /* Answered in a room it is in (#268): the room takes it, signed by where it came from (rooms.mjs). */
                /* A file it shows there too (06-11), once its Parley carries `room` on a show: opened through this conversation. */
                if (['agent-said', 'agent-asked', 'agent-doing', 'agent-showed'].includes(event.type) && typeof event.message?.room === 'string') { try { this.#inRoom(name, event.message, event.type === 'agent-doing' ? 'doing' : event.type === 'agent-asked' ? 'ask' : event.type === 'agent-showed' ? 'show' : 'say'); } catch { /* the room's */ } return; }
                if (event.type === 'agent-said' || event.type === 'agent-asked') this.#spoke(name, event.message?.text ?? '', Array.isArray(event.message?.to) ? event.message.to : null, { asked: event.type === 'agent-asked' });
                /* What it is doing: said by a box that was just spoken to, so nobody waits in silence. */
                if (event.type === 'agent-doing') this.#spoke(name, event.message?.text ?? '', Array.isArray(event.message?.to) ? event.message.to : null, { doing: true });
                const words = texts(this.#lastLang, this.settings().own);
                if (event.type === 'agent-asked') this.#alert({ title: fill(words['alert-asks'], { name }), body: event.message.text ?? '', url: `/?c=${name}` });
                if (event.type === 'agent-status' && event.message.state === 'waiting') this.#alert({ title: fill(words['alert-waits'], { name }), body: event.message.text ?? '', url: `/?c=${name}` });
            },
        });
    }
    #listen(name) { if (!this.#listening.has(name)) { try { this.#listening.set(name, this.#parley(name).listen({ every: this.#every })); } catch { /* its folder is not there yet */ } } }
    #deaf(name) { this.#listening.get(name)?.(); this.#listening.delete(name); }

    /* `part`: a part of the thread (the page's window, the page before it, what changed since its
       cursor: Parley's read(options)); none, the newest SHOWN_MAX, as before. The cursor given back
       is Parley's and this server's own lines', together. */
    of(name, part) {
        const c = this.#known(name);
        const possible = c.work === 'kept';
        const record = this.#store.get(name);
        const tools = Boolean(this.#toolbox?.find('parley'));
        if (record?.on !== true || !possible) return { on: false, possible, tools, messages: [], waiting: 0, status: null, steps: [], files: [], unread: 0 };
        const wake = { waits: record.pending === true || record.reread === true, typed: record.typedAt ?? null, why: record.reread === true ? 'restarting' : record.why ?? null };
        /* The machine's lines go among the messages, where they happened. */
        const lines = (record.system ?? []).map((l) => ({ from: 'system', kind: 'system', choices: [], ...l }));
        const asked = partOf(part);
        /* UNDER SOME TAGS (?tag=a&tag=b, or ?tag=a,b; ?match=all for the messages with every one): the whole thread is read, whatever
           volume it is in, and those under them come back, the newest `last` of them (?last=, ?before= pages further back);
           `window` is of these. Not a part of time: ?days, ?from and ?since are not read here (the page keeps its own place). */
        const under = asked?.state ? { names: [] } : tagsAsked(part);
        if (under.names.length) return this.#under(name, { possible, tools, wake }, under, asked);
        /* When its thread is archived (split), with the rest of its chat's state: a small file read. */
        if (asked?.state) return { on: true, possible, tools, wake, split: this.split(name), sorting: sortingOf(this.#dir(name)) };
        if (!asked) {
            const read = this.#parley(name).read();
            const messages = [...withTags(read.messages), ...lines].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-SHOWN_MAX);
            return { on: true, possible, tools, ...read, messages, wake, split: this.split(name), sorting: sortingOf(this.#dir(name)), topics: topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()) };
        }
        /* Its own lines change apart from the thread (and their buttons with what was marked seen): their stamp is part of the cursor. */
        const stamp = createHash('sha256').update(JSON.stringify([record.system ?? [], this.#health?.of?.(name)?.seenAt ?? null])).digest('hex').slice(0, 10);
        const [thread, ours] = asked.since ? String(asked.since).split('~') : [];
        const read = this.#parley(name).read({ ...asked, ...(asked.since ? { since: thread } : {}) });
        const cursor = `${read.cursor}~${stamp}`;
        const sorting = sortingOf(this.#dir(name));
        if (read.since === true) return { on: true, possible, tools, ...read, messages: [...withTags(read.messages), ...(ours === stamp ? [] : lines)].sort((a, b) => String(a.at).localeCompare(String(b.at))), cursor, wake, sorting, topics: topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()) };
        /* A part: the lines of its time. */
        const w = read.window ?? {};
        const mine = lines.filter((l) => (!(w.more > 0) || String(l.at) >= String(w.from ?? '')) && (w.until === null || w.until === undefined || String(l.at) < String(w.until)));
        return { on: true, possible, tools, ...read, messages: [...withTags(read.messages), ...mine].sort((a, b) => String(a.at).localeCompare(String(b.at))), cursor, wake, sorting, topics: topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()) };
    }

    /* A part of the thread under tags (see of): newest `last`, or those before `before`, with a window of the tagged ones. */
    #under(name, { possible, tools, wake }, { names, all }, asked) {
        const { messages: _all, window: _window, ...read } = this.#parley(name).read({ all: true });
        const tagged = byTags(withTags(_all), names, all ? 'all' : 'any');
        const end = asked?.before ? Math.max(0, tagged.findIndex((m) => m.id === asked.before)) : tagged.length;
        const from = Math.max(0, end - (asked?.last ?? SHOWN_MAX));
        const page = tagged.slice(from, end);
        return { on: true, possible, tools, ...read, messages: page, window: { before: from > 0 ? page[0]?.id ?? null : null, more: page.length ? from : 0, total: tagged.length }, tag: { names, match: all ? 'all' : 'any' }, wake, split: this.split(name), sorting: sortingOf(this.#dir(name)), topics: topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()) };
    }

    /* The tags in use in its chat -- each with how many messages carry it and when last, the most recent first -- and whether its sorting is on. */
    tags(name) {
        this.#known(name);
        const sorting = sortingOf(this.#dir(name));
        if (this.#store.get(name)?.on !== true) return { sorting, tags: [] };
        return { sorting, tags: tagList(this.#parley(name).read({ all: true }).messages) };
    }

    /* The whole thread searched, however little of it a screen shows (Parley's search). */
    search(name, text) {
        if (!this.of(name).on) throw new Refusal(409, 'Its chat is off.');
        return this.#parley(name).search(String(text ?? '').slice(0, 200));
    }

    /* WHEN ITS THREAD IS ARCHIVED (Parley's split, "The archive" in its protocol): its older messages go into
       volumes, nothing deleted, every part still read as one thread. The owner's choice per conversation, kept in
       its bridge folder (.parley/settings.json): { messages: N } once the thread holds N lines, { days: D } for
       volumes of D days at most, or false (never). Parley's own default is { messages: 5000 }. */
    split(name) { this.#known(name); return this.#parley(name).split(); }
    setSplit(name, { messages, days, off } = {}) {
        if (this.#known(name).work !== 'kept') throw new Refusal(409, 'Its work folder is not kept here: its chat has no thread to archive.');
        let value;
        if (off === true) value = false;
        else if (messages !== undefined) {
            if (!Number.isInteger(messages) || messages < SPLIT_MESSAGES[0] || messages > SPLIT_MESSAGES[1]) throw new Refusal(400, `"messages" is a whole number from ${SPLIT_MESSAGES[0]} to ${SPLIT_MESSAGES[1]}.`);
            value = { messages };
        } else if (days !== undefined) {
            if (typeof days !== 'number' || !Number.isFinite(days) || days < SPLIT_DAYS[0] || days > SPLIT_DAYS[1]) throw new Refusal(400, `"days" is a number from ${SPLIT_DAYS[0]} to ${SPLIT_DAYS[1]}.`);
            value = { days };
        } else throw new Refusal(400, 'Say {messages}, {days} or {off: true}.');
        this.#parley(name).setSplit(value);
        return { split: this.split(name) };
    }

    /* What the tool reads of its chat after a restart (REREAD), the owner's choice of WINDOWS. */
    window() {
        const ai = this.#words?.get('window')?.ai;
        return { ai: WINDOWS.includes(ai) ? ai : AI_WINDOW, default: AI_WINDOW, choices: [...WINDOWS] };
    }
    setWindow({ ai } = {}) {
        if (!WINDOWS.includes(ai)) throw new Refusal(400, `The window is one of: ${WINDOWS.join(', ')}.`);
        this.#words.put({ name: 'window', ai });
        return this.window();
    }
    /* The line typed after a restart, and the command it names (for its guide). */
    rereadLine() { return reread(windowOf(this.window().ai)); }
    rereadCommand() { const w = windowOf(this.window().ai); return w.days ? `parley read --days ${w.days}` : `parley read --last ${w.last}`; }

    /* For the list of conversations: does it wait for its owner? Cheap: two small files read. */
    brief(name) {
        const r = this.#store.get(name);
        if (r?.on !== true) return null;
        /* On, but unreadable just now: still said to be on (the share sheet offers its chat by that). */
        try {
            /* Its open questions, however old, come with the newest messages (Parley's window). */
            const now = this.#parley(name).read({ last: SHOWN_MAX });
            /* Its last message, either way: the list says when it last spoke, and what (app.js, Recent). */
            /* What the person or the tool said -- never a line of this server (a restart, a machine put to sleep):
               those are no one using it, and would lift it in Recent. */
            /* Nor what was said in a room (03-11): the room moves up in Recent, not each conversation in it. */
            /* Nor a quiet tell (18-12): a routine check that found nothing for the person shows in its chat, lifts nothing. */
            const last = (now.messages ?? []).filter((m) => m.kind !== 'doing' && !m.room && !m.quiet && (m.from === 'person' || m.from === 'agent')).at(-1);
            /* IT NEEDS ITS OWNER while a question of it is open (neither answered nor closed) and the owner wrote
               nothing since -- but the answer to ANOTHER question, which says nothing of this one (two asked, one
               answered: the other still waits, seen 22-10); or while it said it waits, and the owner wrote nothing since. */
            const messages = now.messages ?? [];
            const person = messages.filter((m) => m.from === 'person');
            const personAt = person.map((m) => m.at).sort().at(-1) ?? '';
            const answered = new Set(person.map((m) => m.answers).filter(Boolean));
            const open = messages.filter((m) => m.from === 'agent' && m.kind === 'ask' && !m.closed && !answered.has(m.id));
            const asks = open.some((q) => !person.some((p) => p.at >= q.at && !(p.answers && p.answers !== q.id)));
            const needs = asks || (now.status?.state === 'waiting' && String(now.status.at ?? '') > personAt);
            /* What it says it does (status, doing) is not given: it lifted idle conversations in Recent (18-12). */
            /* TOPICS (#751): when each open one last heard from the tool -- the list shows a point when it is newer than what this device saw. */
            const openTopics = new Set(topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()).filter((x) => !x.closed).map((x) => x.name));
            const heard = new Map();
            for (const m of messages) if (m.from === 'agent' && ['say', 'ask', 'show'].includes(m.kind) && !m.quiet && openTopics.has(m.topic) && String(m.at) > (heard.get(m.topic) ?? '')) heard.set(m.topic, String(m.at));
            /* TAGS (26-12): where the sorting is on, when each tag last heard from the tool (a point on the list, as for a topic). */
            const heardTags = new Map();
            if (sortingOf(this.#dir(name)).on) for (const m of messages) if (m.from === 'agent' && ['say', 'ask', 'show'].includes(m.kind) && !m.quiet) for (const tag of tagsOf(m)) if (String(m.at) > (heardTags.get(tag) ?? '')) heardTags.set(tag, String(m.at));
            return { waiting: now.waiting, state: now.status?.state ?? null, needs, ...(heardTags.size ? { tags: [...heardTags].map(([name, lastAt]) => ({ name, lastAt })) } : {}), ...(heard.size ? { topics: [...heard].map(([name, lastAt]) => ({ name, lastAt })) } : {}), ...(last ? { lastAt: last.at, lastFrom: last.from === 'person' ? 'person' : 'agent', lastText: plainLine(last.short || last.text || '') } : {}) };
        } catch { return { waiting: 0, state: null }; }
    }

    /* Is its chat on? (cheap: the record alone) */
    isOn(name) { return this.#store.get(name)?.on === true; }

    /* ITS TOOL ASKS TO BE RESTARTED (02-11): a file it puts in its chat's folder (RESTART_ASKED); the server
       restarts it once its turn has ended -- the one command a tool may ask of the server, nothing typed. */
    restartAsked(name) {
        if (this.#store.get(name)?.on !== true) return false;
        try { return lstatSync(join(this.#dir(name), RESTART_ASKED), { throwIfNoEntry: false })?.isFile() === true; } catch { return false; }
    }
    restartTaken(name) { try { rmSync(join(this.#dir(name), RESTART_ASKED), { force: true }); } catch { /* gone already */ } }

    /* Its tool's pulse (Parley): { busy, at }, or null. Where the chat is off: null. */
    pulse(name) {
        if (this.#store.get(name)?.on !== true) return null;
        try { return this.#parley(name).read().pulse ?? null; } catch { return null; }
    }

    async set(name, on) {
        const c = this.#known(name);
        if (on === true) {
            if (c.work !== 'kept') throw new Refusal(409, 'This conversation works on the disk of its machine: its work folder is not kept here, so the bridge has nowhere to live.');
            install(this.#dir(name), { as: IN_MACHINE });
            this.#store.put({ ...this.#store.get(name), name, on: true });
            this.#listen(name);
        } else {
            this.#store.put({ name, on: false });
            this.#deaf(name);
        }
        return this.of(name);
    }

    /* Types a line and Enter in the tool's terminal. BY ONE COMMAND IN THE MACHINE FIRST (17-11): it
       leaves copy mode before it types (typeCommand), which the terminal the bridge keeps open cannot --
       bytes down it are copy-mode keys while the pane is scrolled back, and the line was lost, said
       typed. That terminal, into the same tmux pane, when the command fails. Each line said in the log,
       and each one lost, with why. */
    /* `hold`: its sign-in code prompt looked at again in its turn, just before typing (#664: free when looked at, its
       tool came to that prompt while its terminal was being opened) -- held, HELD and nothing typed. */
    async #type(name, line, { hold = false } = {}) {
        const what = line === WAKE ? 'wake' : line === URGENT ? 'urgent' : line.length > 60 ? `${line.slice(0, 60)}...` : line;
        await this.#warm(name);
        /* In its terminal's turn (typeturn.mjs, #665): no other line of this server between this one and its Enter. */
        return inTurn(name, async () => {
            if (hold && await Promise.resolve(this.#holdLine?.(name)).catch(() => false)) return HELD;
            return this.#typeNow(name, line, what);
        });
    }

    async #typeNow(name, line, what) {
        const ran = await this.#vms.exec(name, typeCommand(line), { timeoutMs: 30_000 }).catch((error) => ({ code: -1, stderr: error?.message }));
        if (ran.code === 0) { this.#ranAt.set(name, this.#now()); this.#log(`talk: ${name}: typed (${what})`); return true; }
        const why = `exit ${ran.code}${ran.stderr ? `: ${String(ran.stderr).trim().slice(0, 200)}` : ''}`;
        const down = this.#terminal?.open(name) ? await Promise.resolve(this.#terminal.type(name, line, ENTER_AFTER_MS)).catch(() => false) : false;
        /* The line went, its Enter did not (the channel closed meanwhile): the Enter alone, never the line twice. */
        const ok = down === true || (down === 'enter' && (await this.#vms.exec(name, enterCommand(), { timeoutMs: 30_000 }).catch(() => ({ code: -1 }))).code === 0);
        if (ok) this.#ranAt.set(name, this.#now());
        this.#log(ok ? `talk: ${name}: typed down its terminal (${what}), the command in the machine failed (${why})` : `talk: ${name}: NOT typed (${what}): ${why}; ${this.#terminal?.open(name) ? 'its terminal refused too' : 'no terminal open'}`);
        return ok;
    }

    /* Whether its machine runs: true when known without asking (see
       HEALTH_KNOWN_MS), else asked of the VM manager. */
    async #runs(name) {
        if (this.#terminal?.open(name)) return true;
        const since = this.#terminal?.droppedAt?.(name) ?? -Infinity;
        const fresh = (at, ms) => Number.isFinite(at) && at > since && this.#now() - at < ms;
        if (fresh(this.#ranAt.get(name), TYPED_KNOWN_MS)) return true;
        const seen = this.#health?.of(name);
        if (seen?.state === 'Running' && seen.answering !== false && fresh(Date.parse(seen.at), HEALTH_KNOWN_MS)) return true;
        return (await this.#vms.state(name).catch(() => undefined)) === 'Running';
    }

    /* The tool is asked, in its terminal, to use the command -- installed in
       its machine by this server, never by the tool (toolbox.mjs) -- writing
       to the person in `lang`. Typed once, when the owner asks. */
    async invite(name, lang) {
        const c = this.#known(name);
        if (!this.of(name).on) throw new Refusal(409, 'Turn it on first.');
        const tool = this.#toolbox?.find('parley');
        if (!tool) throw new Refusal(503, 'The tools folder is not in place on this server yet: try again in a moment, or restart the server.');
        if (!this.#conversations.awake().includes(name)) throw new Refusal(409, 'It is asleep: open it first.');
        const why = await this.#toolbox.installIn(name);
        if (why) throw new Refusal(502, `Parley could not be installed in its machine: ${why}.`);
        const text = `${this.#parley(name).invite(lang, { shared: c.work === 'kept' ? '/work' : undefined })} ${BRANCHES}`;
        if (!(await this.#type(name, text).catch(() => false))) throw new Refusal(502, 'The invitation could not be typed: is its tool running?');
        return { ...this.of(name), invited: text };
    }

    /* The voice boxes of a conversation, as Parley names them to its agent and its screen (#215). */
    speakers(name, list) { try { this.#parley(name).setSpeakers(list); } catch { /* its folder is not there yet */ } }
    /* The rooms it is in, and who is there (#268): told to its agent, which answers there by their ids. */
    rooms(name, list) { try { this.#parley(name).setRooms(list); } catch { /* its folder is not there yet */ } }

    /* Whether its chat is on, without reading the thread (`of` builds it all: too dear before each message). */
    #on(name) { return this.#known(name).work === 'kept' && this.#store.get(name)?.on === true; }

    /* `extra.quick` (the page's own send, 14-11): answered as soon as the message is written -- its tool told
       after, by itself -- so that the message shows at once; the page draws the thread again anyway. */
    async say(name, text, answers, files, via, extra) {
        if (!this.#on(name)) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        const given = files === undefined || files === null ? [] : files;
        if (!Array.isArray(given) || given.length > FILES_MAX) throw new Refusal(400, `A message has ${FILES_MAX} files at most.`);
        /* Only files put here by `attach`: their paths are this server's, and each is there. Each is
           its path, or { path, note }: what the person wrote about that file alone (Parley bounds it). */
        const attached = given.map((item) => {
            const path = item && typeof item === 'object' && !Array.isArray(item) ? item.path : item;
            const m = typeof path === 'string' ? ATTACHED.exec(path) : null;
            const file = m ? join(this.#dir(name), FILES, m[1], m[2]) : undefined;
            const info = file ? lstatSync(file, { throwIfNoEntry: false }) : undefined;
            if (!info?.isFile()) throw new Refusal(400, 'A file of this message was not attached here first.');
            const note = item && typeof item === 'object' && typeof item.note === 'string' ? item.note : '';
            return { path, name: m[2], size: info.size, ...(note ? { note } : {}) };
        });
        /* A secret pasted in the message (a token, a key) is lifted into a
           short-lived store, and the message keeps only a reference -- the
           thread never holds the value (secret-scan.mjs, secrets.mjs). It must
           never lose a message: on any trouble the text is sent as it came. */
        /* A tag, accents too (composed); an old topic closed refuses a message only while the sorting is off. */
        const topic = extra?.topic === undefined || extra?.topic === null || extra?.topic === '' ? undefined : tagName(extra.topic);
        if (topic && isClosed(this.#dir(name), topic) && !sortingOf(this.#dir(name)).on) throw new Refusal(409, 'This topic is closed: open it again to write in it.');
        let said = text ?? '';
        if (this.#screen && said) { try { said = await this.#screen(name, said); } catch { said = text ?? ''; } }
        try { this.#parley(name).say(said, answers, attached, { via: via === 'voice' ? 'voice' : undefined, ...(extra && typeof extra === 'object' ? { picked: extra.picked, replies: extra.replies, about: extra.about, by: extra.by, writer: extra.writer, room: extra.room, topic } : {}), ...(via === 'voice' && extra?.aloud === true ? { aloud: true, ...(extra.converse === true ? { converse: true } : {}) } : {}), ...(via === 'voice' && extra?.cut && typeof extra.cut === 'object' ? { cut: { after: typeof extra.cut.after === 'string' ? extra.cut.after : '' } } : {}) }); } catch (error) { if (error instanceof RangeError) throw new Refusal(400, error.message); if (error?.code === 'ENOSPC') throw new Refusal(507, WORK_FULL); throw error; }
        /* A page's voice conversation (17-12): its end words end it, its start words start it -- the boxes' rule. */
        const talked = via === 'voice' && !extra?.by ? conversed(said, { converse: extra?.converse === true, aloud: extra?.aloud === true }) : undefined;
        const turn = talked ? { converse: talked } : {};
        if (extra?.quick === true) { void this.#wake(name).catch(() => {}); return { ok: true, told: 'later', ...turn }; }
        const told = await this.#wake(name);
        return { ...this.of(name), told, ...turn };
    }

    /* TOPICS (#751): the owner opens one (a name, a mission), changes its mission, closes it or opens it again: Parley's own file. */
    topic(name, change) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        return changeTopic(this.#dir(name), change, this.#now());
    }

    /* « Put back » (25-12): a message the AI filed under a topic goes back to « All » -- an event of the person's, the last one wins; its words are never touched. */
    async untag(name, to, tags) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        if (typeof to !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(to)) throw new Refusal(400, 'Say which message (to).');
        if (!this.#retag) throw new Refusal(409, 'This version of Parley cannot file a message yet.');
        putBack(this.#dir(name), to, tags === undefined ? undefined : tagSet(tags));
        return { ok: true };
    }

    /* The sorting turned on or off by the owner (26-12): tags.json, as Parley's `tags on|off` writes it. */
    sorting(name, on) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        return { sorting: setSorting(this.#dir(name), on, this.#now()) };
    }

    /* The summary its AI wrote for a closed topic, or null. */
    topicSummary(name, topic) { this.#known(name); return readSummary(this.#resources.workFolder(name), topic); }
    /* Closing: the topic is closed, and its AI is asked once for ten lines (the server never summarises). */
    async closeTopic(name, topic) {
        const was = isClosed(this.#dir(name), topicName(topic));
        /* Asked in the topic itself, before it closes (a closed one takes no message). */
        if (!was) await this.say(name, summaryAsk(topic), undefined, [], undefined, { quick: true, topic });
        return this.topic(name, { name: topic, close: true });
    }
    /* « New time »: a new topic (its name and the date), the same mission, the last one's summary at its head. */
    async topicAgain(name, { from } = {}) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        const old = topicsOf(this.#dir(name)).find((x) => x.name === topicName(from));
        if (!old) throw new Refusal(404, 'No such topic.');
        const base = old.name.replace(/-\d{4}-\d{2}-\d{2}(-\d+)?$/, '');
        const day = new Date(this.#now()).toISOString().slice(0, 10);
        const taken = new Set(topicsOf(this.#dir(name)).map((x) => x.name));
        let next = `${base}-${day}`.slice(0, 40); let n = 2;
        while (taken.has(next)) { next = `${base}-${day}-${n}`.slice(0, 40); n += 1; }
        const topics = this.topic(name, { name: next, mission: old.mission });
        const summary = readSummary(this.#resources.workFolder(name), old.name);
        if (summary) await this.say(name, `Last time (${old.name}):\n${summary}`, undefined, [], undefined, { quick: true, topic: next });
        return { name: next, topics: topicsOf(this.#dir(name), this.#resources.workFolder(name), this.#now()) };
    }

    /* THE OWNER REACTS to a message of the tool (`reaction` null: taken
       back). Whether, and how soon, the tool is told is Parley's set's hint. */
    async react(name, to, reaction) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        if (typeof to !== 'string' || (reaction !== null && typeof reaction !== 'string')) throw new Refusal(400, 'Say which message (to) and which reaction, or null to take it back.');
        let wakes = false;
        try { this.#parley(name, (event) => { wakes = event.wakes; }).react(to, reaction); } catch (error) { if (error instanceof RangeError) throw new Refusal(400, error.message); throw error; }
        let told = 'kept';
        if (wakes === 'now') { this.#want(name); told = await this.#wake(name, true); }
        else if (wakes === true) { this.#want(name); told = await this.#wake(name); }
        return { ...this.of(name), told };
    }

    /* THE OWNER PINS a message of the chat, either side (`on` false: unpinned). Kept at the top of the
       chat, 5 at most (Parley), and read again by the tool after a restart: it is not woken for it. */
    async pin(name, to, on = true) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        if (typeof to !== 'string' || typeof on !== 'boolean') throw new Refusal(400, 'Say which message (to), and on: true or false.');
        try { this.#parley(name).pin(to, on); } catch (error) { if (error instanceof RangeError) throw new Refusal(400, error.message); throw error; }
        return this.of(name);
    }

    /* A FILE THE PERSON ATTACHES, before the message that carries it: put in
       the bridge folder, in a folder of its own, under the name it had.
       Resolves with where the tool finds it. */
    async attach(name, fileName, request) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        const id = randomUUID();
        /* The bridge folder is in the tool's work folder: the tool may have put a link where a folder is
           expected. Neither it nor its files folder may be anything but a real folder of its own. */
        const own = (path) => { const i = lstatSync(path, { throwIfNoEntry: false }); return i === undefined || (i.isDirectory() && !i.isSymbolicLink()); };
        if (!own(this.#dir(name)) || !own(join(this.#dir(name), FILES))) throw new Refusal(409, 'The chat folder of this conversation is not as it should be: a file cannot be attached.');
        if (!lstatSync(join(this.#dir(name), FILES), { throwIfNoEntry: false })) mkdirSync(join(this.#dir(name), FILES));
        if (!own(join(this.#dir(name), FILES))) throw new Refusal(409, 'The chat folder of this conversation is not as it should be: a file cannot be attached.');
        mkdirSync(join(this.#dir(name), FILES, id));
        const kept = await importFile(join(this.#dir(name), FILES), id, String(fileName ?? ''), request);
        return { path: `${IN_MACHINE}/${FILES}/${id}/${kept.name}`, name: kept.name, size: kept.size };
    }

    /* A TEXT THIS SERVER GIVES THE TOOL TO READ (all a git remote said when it refused a sending): put
       where the person's files go, in a folder of its own. Resolves with where the tool finds it, or
       null when the chat is off or its folder is not as it should be. */
    keepText(name, fileName, text) {
        if (!this.of(name).on) return null;
        const own = (path) => { const i = lstatSync(path, { throwIfNoEntry: false }); return i === undefined || (i.isDirectory() && !i.isSymbolicLink()); };
        const dir = this.#dir(name);
        if (!lstatSync(dir, { throwIfNoEntry: false }) || !own(dir) || !own(join(dir, FILES))) return null;
        if (!lstatSync(join(dir, FILES), { throwIfNoEntry: false })) mkdirSync(join(dir, FILES));
        if (!own(join(dir, FILES))) return null;
        const id = randomUUID();
        const file = String(fileName).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || 'text.txt';
        /* Those of the same name given before go after KEPT_TEXT_DAYS, and beyond the newest KEPT_TEXTS. */
        const before = [];
        for (const d of readdirSync(join(dir, FILES), { withFileTypes: true })) {
            if (!d.isDirectory()) continue;
            const f = lstatSync(join(dir, FILES, d.name, file), { throwIfNoEntry: false });
            if (f?.isFile() && readdirSync(join(dir, FILES, d.name)).length === 1) before.push({ name: d.name, at: f.mtimeMs });
        }
        before.sort((a, b) => b.at - a.at);
        before.forEach((x, i) => { if (i >= KEPT_TEXTS - 1 || Date.now() - x.at > KEPT_TEXT_DAYS * 86_400_000) rmSync(join(dir, FILES, x.name), { recursive: true, force: true }); });
        mkdirSync(join(dir, FILES, id));
        writeFileSync(join(dir, FILES, id, file), Buffer.isBuffer(text) ? text : String(text ?? ''), { flag: 'wx', mode: 0o644 });
        return `${IN_MACHINE}/${FILES}/${id}/${file}`;
    }

    /* Whether a file (as the page opens it: "work:report.html") is one of
       this chat: shown by the tool, cited in one of its messages (a path, a
       picture placed in the text), or attached by the person. */
    shown(name, reference) {
        if (!this.of(name).on || typeof reference !== 'string' || !reference) return false;
        return this.#parley(name).read({ all: true }).messages.some((m) => m.open === reference || (m.files ?? []).some((f) => f.open === reference) || (m.refs ?? []).some((r) => r.open === reference));
    }

    /* ---- lines of the machine, and of what happened to its repositories ---- */
    #line(name, line) {
        const r = this.#store.get(name);
        if (r?.on !== true) return null;
        const kept = { id: randomUUID(), at: new Date(this.#now()).toISOString(), ...line };
        this.#store.put({ ...r, system: [...(r.system ?? []), kept].slice(-SYSTEM_MAX) });
        return kept;
    }

    /* ONE LINE IN THE THREAD for something that happened to this
       conversation: `kind` one of EVENT_LEVELS, `level` its own unless given,
       and in either case replaced by the owner's choice for that kind.
       Only where the chat is on; never counted as unread (the page counts
       the tool's messages only); at most SYSTEM_MAX kept. Resolves with the
       line kept, or null. `actions`: ids the page maps to buttons. */
    event(name, { kind, text, level, tone, topic, brief, actions = [], request, outcome, re } = {}) {
        if (!Object.hasOwn(EVENT_LEVELS, kind)) throw new RangeError(`No such kind of event: ${kind}`);
        const said = lineSaid(text, EVENT_TEXT_MAX);
        if (said === null) return null;
        const group = lineSaid(topic, TOPIC_MAX);
        const short = lineSaid(brief, BRIEF_MAX);
        /* The owner's choice when there is one (stored only where it differs from the kind's own). */
        const chosen = this.thread().levels[kind];
        const line = {
            /* Not `kind`: the page reads that of every message ('system' for these). */
            event: kind,
            text: said,
            level: chosen !== EVENT_LEVELS[kind] ? chosen : LEVELS.includes(level) ? level : chosen,
            ...(TONES.includes(tone) ? { tone } : {}),
            ...(group !== null ? { topic: group } : {}),
            ...(short !== null ? { brief: short } : {}),
            actions: (Array.isArray(actions) ? actions : []).filter((a) => typeof a === 'string' && ACTION.test(a)).slice(0, ACTIONS_MAX),
            /* A request's card, as Parley draws it (demandes.mjs): plain data, bounded. */
            ...(request && typeof request === 'object' && !Array.isArray(request) && JSON.stringify(request).length <= REQUEST_MAX ? { request } : {}),
            /* What it is about (Parley's `re`, 06-11): the mail that came back, a chip after its text. */
            ...(re && typeof re === 'object' && typeof re.ref === 'string' && re.ref.length <= 2000 && JSON.stringify(re).length <= 4000 ? { re } : {}),
            /* How the call a line closes ended (tether-done): yes, always, no, timeout, withdrawn, stopped. */
            ...(OUTCOMES.includes(outcome) ? { outcome } : {}),
        };
        /* An autonomy asked (Tether's lease, #455): the owner's devices told; the card opens with the alert. */
        if (kind === 'tether-demande' && line.request?.lease) {
            const words = texts(this.#lastLang, this.settings().own);
            const minutes = line.request.lease.minutes.at(-1);
            this.#alert({ title: fill(words['alert-lease'] ?? '{name} asks for {minutes} min of autonomy', { name, minutes }), body: String(line.request.why ?? ''), url: `/?c=${name}` });
        }
        return this.#line(name, line);
    }

    /* What the health of its machine says (health.mjs), as it is judged. A
       problem is said once, when it appears: said again only once it went
       away and came back (or, for memory, when it ran out once more). */
    machine(name, record) {
        const r = this.#store.get(name);
        if (r?.on !== true || !record) return;
        const serious = (record.problems ?? []).filter((p) => p.level === 'warn' || p.level === 'bad');
        /* A machine asleep, stopped or starting was not looked at inside: what was wrong is not known to be gone. */
        if (serious.length === 0 && record.state !== 'Running') return;
        const keys = serious.map((p) => p.key ?? p.text);
        const before = new Set(r.machineKeys ?? []);
        let fresh = serious.filter((p) => !before.has(p.key ?? p.text));
        if (keys.join('|') !== (r.machineKeys ?? []).join('|')) this.#store.put({ ...r, machineKeys: keys });
        /* What went away, said once, the machine running: the lines that asked for it ask no more (app.js). */
        const gone = record.state === 'Running' ? [...before].filter((k) => !keys.includes(k)) : [];
        /* #717: with both numbers when they are known (health.mjs `settled`: the peak, now) -- « Disque 85 % → 74 %, réglé »;
           else in words. The line that follows closes the alert (Parley folds it, the buttons go: app.js). */
        const KIND_OF = (k) => (/^disk:/.test(k) ? 'disk' : k === 'memory-low' ? 'memory' : /^work-/.test(k) ? 'work' : '');
        if (gone.length) {
            const numbered = gone.map(KIND_OF).filter(Boolean).map((kind) => (record.settled ?? []).find((d) => d.kind === kind)).filter(Boolean);
            const said = [...new Set(gone.map((k) => (/^disk:/.test(k) ? 'Its disk has room again.' : k === 'memory-low' ? 'Its memory is no longer short.' : /^oom/.test(k) ? '' : 'What was wrong with its machine is gone.')).filter(Boolean))];
            /* In the reader's words when it is one thing (health-gone-*: settingswords.mjs). */
            const key = { 'Its disk has room again.': 'health-gone-disk', 'Its memory is no longer short.': 'health-gone-memory', 'What was wrong with its machine is gone.': 'health-gone' }[said[0]];
            const FIXED = { disk: ['health-fixed-disk', 'Disk'], work: ['health-fixed-work', 'Work folder'], memory: ['health-fixed-memory', 'Memory'] };
            const d = said.length === 1 && numbered.length === 1 ? numbered[0] : null;
            const text = d ? { k: FIXED[d.kind][0], v: { from: d.from, to: d.to }, t: `${FIXED[d.kind][1]} ${d.from} % → ${d.to} %: settled.` } : said.length === 1 ? { k: key, t: said[0] } : said.join(' ');
            if (said.length) this.event(name, { kind: 'machine-ok', text, topic: 'Machine', brief: lineSay('line-brief-fixed') });
        }
        /* Its work folder almost full (#618/#642, the owner 19-12): its AI is told (healthdocket.mjs: clean up first,
           propose as a last resort), its person in words. Almost COMPLETELY full and nothing of its AI waiting, the
           server's own card to make it larger (proposals.mjs, once an episode) -- instead of the words, that look. */
        const carded = record.disks?.['/work']?.own ? this.proposals?.workShort?.(name, record.disks['/work']) === true : false;
        if (carded) fresh = fresh.filter((p) => p.key !== 'work-low' && p.key !== 'work-full');
        /* ONE CALM LINE when its AI settled it (#710): the level it was told at fell back, its person never having been called
           for it (else « room again » said it above). With both numbers only (health.mjs `settled`); the reader's words. */
        const told = new Set(this.#store.get(name)?.toldKinds ?? []);
        const calm = [];
        for (const d of record.state === 'Running' ? (record.settled ?? []) : []) { if (told.delete(d.kind)) continue; calm.push(d); }
        const toldNow = new Set([...told, ...fresh.filter((p) => p.say).map((p) => (p.kind === 'memory' ? 'memory' : /^work/.test(p.key ?? '') ? 'work' : 'disk'))]);
        if (toldNow.size !== (this.#store.get(name)?.toldKinds ?? []).length || [...toldNow].some((k) => !(this.#store.get(name)?.toldKinds ?? []).includes(k))) this.#store.put({ ...this.#store.get(name), toldKinds: [...toldNow] });
        if (calm.length && gone.length === 0) {
            const d = calm[0]; const word = { disk: 'disk', work: 'work folder', memory: 'memory' }[d.kind];
            this.event(name, { kind: 'machine-ok', topic: 'Machine', text: { k: `health-done-${d.kind}`, v: { from: d.from, to: d.to }, t: `Done: ${word} freed (${d.from}% → ${d.to}%).` } });
        }
        if (fresh.length === 0) return;
        /* A level its person is called at, or that lasted: calm, in its words (`say`), the title just « Machine »; the severe keep theirs. */
        const calmOnly = fresh.every((p) => p.say && p.level !== 'bad');
        this.event(name, {
            kind: 'machine-problem',
            text: fresh.length === 1 && fresh[0].say ? fresh[0].say : fresh.map((p) => p.text).join(' '),
            tone: fresh.some((p) => p.level === 'bad') ? 'bad' : 'warn',
            topic: 'Machine',
            /* Its name on the one line a problem is in the simple view (Parley, 03-11). */
            brief: calmOnly ? { k: 'health-title', t: 'Machine' } : fresh.some((p) => p.kind === 'memory' || /^oom|^memory/.test(p.key ?? '')) ? lineSay('line-brief-oom') : fresh.every((p) => p.kind === 'disk') ? lineSay('line-brief-disk') : fresh.every((p) => p.kind === 'link') ? lineSay('line-brief-folder') : lineSay('line-brief-machine'),
            /* What can be done: a disk short of room is looked at (what takes it) or made larger --
               a restart frees nothing; otherwise more memory where memory is short, a restart, its terminal. */
            /* A link in a folder (linkguard.mjs) is the folder's business: a restart changes nothing. */
            actions: [...(fresh.every((p) => p.kind === 'link') ? [] : fresh.every((p) => p.kind === 'disk') ? ['room', 'disk'] : [...(fresh.some((p) => p.kind === 'memory') ? ['memory'] : []), 'restart', 'terminal']), 'seen'],
        });
    }

    /* Its machine was restarted, or built again (conversations.mjs): said in
       the thread, and, the tool having started again with nothing of the
       chat in mind, REREAD is typed with the person's next message (never alone). */
    /* Set by the server (15-11): its machine restarted and nothing written since -- posted to its docket, which
       tells it once it is free. (name, why) -> whether it was posted. */
    restarted = null;
    /* Set by the server (#618, proposals.mjs): its settings proposed by its AI, and the server's own card when its work
       folder is almost completely full (a last resort). */
    proposals = null;
    renewed(name, text, started = true) {
        const r = this.#store.get(name);
        if (r?.on !== true) return;
        if (text) this.event(name, started ? { kind: 'restarted', text, topic: lineSay('line-topic-restarted') } : { kind: 'machine-problem', text, tone: 'bad', topic: 'Machine', actions: ['restart', 'terminal'] });
        if (started) {
            this.#store.put({ ...this.#store.get(name), reread: true, renewedText: plain(text) || undefined });
            this.#nextTry.set(`reread:${name}`, this.#now() + this.#rereadAfter);
        }
    }

    async #tryReread(name) {
        const r = this.#store.get(name);
        if (r?.on !== true || r.reread !== true) return 'done';
        if (this.#now() < (this.#nextTry.get(`reread:${name}`) ?? 0)) return 'later';
        const later = (ms) => { this.#nextTry.set(`reread:${name}`, this.#now() + ms); return 'later'; };
        /* Typed only when the person has written since: a line typed while the tool
           reloads a long session after a restart sat in its input box, never sent
           (seen on a real deployment). By then the tool has long been ready. */
        /* Nothing written since (15-11, its owner's ask): its docket says it was restarted instead -- once its
           tool is ready, as below -- and the docket tells it when it is free; never a line typed into a reload. */
        const told = this.#parley(name).unread() === 0;
        if (told && typeof this.restarted !== 'function') return later(RETRY_MS);
        if (!this.#conversations.awake().includes(name)) return later(RETRY_MS);
        const quiet = this.#now() - (this.#typedAt.get(name) ?? 0);
        if (quiet < TYPING_QUIET_MS) return later(TYPING_QUIET_MS - quiet + 100);
        if (!(await this.#runs(name))) return later(RETRY_MS);
        if (this.#terminal?.settled) {
            await this.#warm(name);
            const s = this.#terminal.settled(name);
            if (s) {
                const wait = Math.max(this.#rereadAfter - s.openFor, s.openFor < READY_MAX_MS ? SETTLED_MS - s.quietFor : 0);
                if (wait > 0) return later(wait + 100);
            }
        }
        if (told) {
            if (!this.restarted(name, r.renewedText ?? '')) return later(RETRY_MS);
            this.#store.put({ ...this.#store.get(name), reread: false, renewedText: undefined });
            return 'told';
        }
        if (!(await this.#type(name, this.rereadLine()).catch((error) => { this.#log(`talk: ${name}: NOT typed: ${error?.message}`); return false; }))) return later(RETRY_MS);
        /* Reading the whole thread, it reads what waits too: that line is not typed after it. */
        const unread = this.#parley(name).unread(); const waits = unread > 0;
        this.#store.put({ ...this.#store.get(name), reread: false, ...(waits ? { pending: false, woke: true, why: null, again: false, toldRead: this.#readCount(name), toldUnread: unread, renudged: 0 } : {}), typedAt: new Date(this.#now()).toISOString() });
        return 'typed';
    }

    /* ---- the line that wakes the tool ---- */
    /* Somebody typed in its terminal: nothing is typed over them. */
    typed(name) { this.#typedAt.set(name, this.#now()); }

    /* How far the tool has read (Parley's read.json: messages read, archived ones counted). Grows only. */
    #readCount(name) { try { return Math.max(0, Number(JSON.parse(readFileSync(`${this.#dir(name)}/read.json`, 'utf8')).lines) || 0); } catch { return 0; } }
    /* TOLD, THEN READ, THEN WRITTEN TO AGAIN before `woke` was put back (the tick's, every second -- or
       never, while a tick waited on another conversation): the line typed was used, the next is owed. */
    #readSince(name, r) { return Number.isInteger(r?.toldRead) && this.#readCount(name) > r.toldRead; }
    /* More waits than when its line was typed: a message came since (its reminders, used up, do not hold it back). */
    /* One told before this was counted, its reminders used up (stuck since 17-11): told once more, then counted. */
    /* Messages come together (a burst): one line for them, a minute at least after the last. */
    #newSince(r, unread) {
        if (!(this.#now() - Date.parse(r?.typedAt ?? '') >= RENUDGE_MS[0])) return false;
        return Number.isInteger(r?.toldUnread) ? unread > r.toldUnread : (r?.renudged ?? 0) >= RENUDGE_MS.length;
    }

    #want(name) {
        const r = this.#store.get(name);
        if (r?.on === true && r.woke !== true) this.#store.put({ ...r, pending: true });
    }

    /* Types WAKE if it should be typed now. Resolves with what happened:
       'typed', 'read' (nothing waits), 'told' (typed already, not read yet),
       'asleep', 'typing', 'failed' -- the last three wait, and are tried
       again. `again`: the owner asked to remind it, typed before or not. */
    #wake(name, again = false, urgent = false, renudge = false) {
        const going = this.#trying.get(name);
        if (going) return going;
        const run = this.#tryWake(name, again, urgent, renudge).finally(() => this.#trying.delete(name));
        this.#trying.set(name, run);
        return run;
    }
    async #tryWake(name, again, urgent = false, renudge = false) {
        const r = this.#store.get(name);
        if (r?.on !== true) return 'read';
        const waits = (why, ms) => { this.#store.put({ ...this.#store.get(name), pending: true, why, again, renudge }); this.#nextTry.set(name, this.#now() + ms); return why; };
        const unread = this.#parley(name).unread();
        if (unread === 0) { if (r.pending || r.woke) this.#store.put({ ...r, pending: false, woke: false, why: null, again: false, renudge: false }); return 'read'; }
        /* Its machine has just restarted: the line that will be typed tells it to read everything. */
        if (r.reread === true) { this.#store.put({ ...r, pending: true, why: 'restarting', again }); return 'restarting'; }
        /* Told already, nothing read since -- and nothing new either: one line is enough. A message come since is
           owed its own line (19-11: an AI that missed its reminders was never told again, a room's questions with it). */
        if (r.woke === true && !again && !this.#readSince(name, r) && !this.#newSince(r, unread)) { if (r.pending) this.#store.put({ ...r, pending: false, why: null }); return 'told'; }
        if (!this.#conversations.awake().includes(name)) return waits('asleep', RETRY_MS);
        const quiet = this.#now() - (this.#typedAt.get(name) ?? 0);
        if (quiet < TYPING_QUIET_MS) return waits('typing', TYPING_QUIET_MS - quiet + 100);
        if (!(await this.#runs(name))) return waits('asleep', RETRY_MS);
        /* At its sign-in code prompt: a line typed now would go into that field (signinhelp.mjs). It waits. */
        if (await Promise.resolve(this.#holdLine?.(name)).catch(() => false)) return waits('signing-in', RETRY_MS);
        if (renudge) this.#log(`talk: ${name}: still unread ${Math.round((this.#now() - Date.parse(r.typedAt ?? '')) / 1000)} s after its line: typed again (${(r.renudged ?? 0) + 1})`);
        const typed = await this.#type(name, urgent ? URGENT : WAKE, { hold: true }).catch((error) => { this.#log(`talk: ${name}: NOT typed: ${error?.message}`); return false; });
        if (typed === HELD) return waits('signing-in', RETRY_MS);
        if (!typed) return waits('failed', RETRY_MS);
        this.#store.put({ ...this.#store.get(name), pending: false, woke: true, why: null, again: false, renudge: false, typedAt: new Date(this.#now()).toISOString(), toldRead: this.#readCount(name), toldUnread: unread, renudged: renudge ? (r.renudged ?? 0) + 1 : 0 });
        return 'typed';
    }

    /* The owner asks to remind it: the line is typed again, now if it can be. */
    /* `urgent` (#322): the owner wants it read now, while it works -- the line says so. */
    async remind(name, { urgent = false } = {}) {
        if (!this.of(name).on) throw new Refusal(409, 'Talking through the app is not turned on for this conversation.');
        const told = await this.#wake(name, true, urgent === true);
        return { ...this.of(name), told };
    }

    /* NO CONVERSATION WAITS ON ANOTHER: each one's work is started, never awaited in turn -- a machine
       that does not answer (its terminal opening, its state asked) held every conversation after it in
       the store, ticks piling up behind, and their `woke` never put back: their next line was never
       typed. One run at a time for each (#wake's own, and this one's for the rest). */
    #tick() {
        for (const r of this.#store.all()) {
            if (this.#ticking.has(r.name)) continue;
            const run = this.#tickOne(r).catch(() => {}).finally(() => this.#ticking.delete(r.name));
            this.#ticking.set(r.name, run);
        }
    }
    async #tickOne(r) {
        if (r.on === true) this.#reapForgets(r);
        if (r.on === true && r.reread === true) { await this.#tryReread(r.name); return; }
        if (r.on !== true || (!r.pending && !r.woke)) return;
        if (r.woke && !r.pending) {
            let unread;
            try { unread = this.#parley(r.name).unread(); } catch { return; /* its folder went */ }
            /* It has read: what waited is done, and the next message wakes it again. */
            if (unread === 0) { this.#store.put({ ...r, woke: false }); return; }
            /* It read since, and more was written: the line is owed now. A message come since its line: the same. */
            if (this.#readSince(r.name, r) || this.#newSince(r, unread)) { await this.#wake(r.name); return; }
            /* Still unread long after: typed again, RENUDGE_MS apart -- AS MANY TIMES AS THERE ARE, NO MORE (17-11,
               the owner: never a reminder without end). Then it waits: its chat keeps "Remind it" for the owner. */
            if ((r.renudged ?? 0) >= RENUDGE_MS.length) return;
            const after = RENUDGE_MS[r.renudged ?? 0];
            const at = Date.parse(r.typedAt ?? '');
            if (Number.isFinite(at) && this.#now() - at >= after && this.#now() >= (this.#nextTry.get(r.name) ?? 0)) await this.#wake(r.name, true, false, true);
            return;
        }
        if (this.#now() < (this.#nextTry.get(r.name) ?? 0)) return;
        await this.#wake(r.name, r.again === true, false, r.renudge === true);
    }

    /* The agent asked to forget short-lived secrets (parley forget -> forget.jsonl beside its thread): the
       parloir drops each from its vault and machine at once. Each request is acted on once, counted in the store. */
    #reapForgets(r) {
        if (!this.#dropSecret) return;
        let lines;
        try { lines = readFileSync(`${this.#dir(r.name)}/forget.jsonl`, 'utf8').split('\n').filter(Boolean); } catch { return; }
        const done = r.forgotten ?? 0;
        if (lines.length <= done) return;
        for (const line of lines.slice(done)) {
            try { const name = JSON.parse(line)?.name; if (typeof name === 'string' && /^SECRET_[0-9A-F]{10}$/.test(name)) void this.#dropSecret(r.name, name); } catch { /* a stray line */ }
        }
        this.#store.put({ ...r, forgotten: lines.length });
    }

    forget(name) { this.#deaf(name); if (this.#keep(name)) rmSync(this.#keep(name), { recursive: true, force: true }); this.#store.remove(name); this.#typedAt.delete(name); this.#ranAt.delete(name); this.#nextTry.delete(name); this.#nextTry.delete(`reread:${name}`); }
    stop() { clearInterval(this.#timer); for (const name of [...this.#listening.keys()]) this.#deaf(name); }
}
