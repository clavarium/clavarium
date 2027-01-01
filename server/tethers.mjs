/* TETHER, AS CLAVARIUM USES IT (clavarium-tether, a project of its own, installed in every machine
 * as Parley, Docket and Binder are: toolbox.mjs). An agent reaches the accesses it was given -- a
 * machine over SSH (its terminal and files), an online folder (WebDAV, Microsoft Graph), later a
 * remote screen and a browser -- each created and given by a person.
 *
 * THE KEEPER IS KEPT HERE, in this server's data (tether/), never in a machine: what a tool could
 * write, it could rewrite, and the keeper holds the targets AND THEIR SECRETS. It checks the rights,
 * asks a person when it must, runs the connector, answers, and journals. A tool asks through its work
 * folder's .tether (beside .parley, .docket, .binder); who asks is said by the folder --
 * conversation:<name> -- never by the ask. The owner creates and gives the targets from the page
 * (Assets > Access).
 *
 * SECRETS COME FROM THIS SERVER by name (the vault's reveal), never written to the store, never given
 * to the agent or the journal: a target's config holds a secret's NAME, and the keeper reveals it for
 * the connector alone. The person sets each target's level (watch / propose / frame / free); a call
 * that must be decided waits, and the person decides it.
 *
 * The SSH and online-folder connectors are wired by the keeper itself (each a client that holds
 * nothing until a target asks it to connect). The browser connector needs a paired socket: the
 * extension connects out to this server (browsers.mjs, `browsers`), each paired browser a target of
 * its own. The screen connector, which needs an engine, is wired in a later step.
 */
import { UsbWindow } from './usbwindow.mjs';
import { mkdirSync, lstatSync } from 'node:fs';
import { keeper } from 'clavarium-tether/host';
import { mailRef, oneLine } from 'clavarium-tether/verbs';
import { JsonFile } from './store.mjs';
import { demandeView } from './demandes.mjs';
import { SETTINGS } from './proposals.mjs';
import { PAGE_TARGET } from './pagetools.mjs';
import { PAGE_NAME } from './pages.mjs';

export const FOLDER = '.tether';
/* The keeper takes what the agents asked, this often. */
export const PUMP_MS = 1000;
const AGENT = 'conversation:';
export const USB_DEVICE = 'usb-device';
/* REQUESTS TO THE AI (06-12, #453): one target, its tools those of annotations.mjs, given to every conversation at
   "free" -- each reaches only its own conversation's requests (the conversation is who asks, never the call). Not an
   access worth listing or copying: offered with every conversation, as a voice box is. */
export const REQUESTS = 'annotepage';
/* ITS SETTINGS (#618, proposals.mjs): one target, given to every conversation at "watch" -- it acts on nothing; its AI
   only PROPOSES a change there (Tether's propose, always asked of a person), applied once a person said yes. */
export { SETTINGS };
/* ITS TIMERS (#715, timers.mjs): one target, its tools those of the timers book, given to every conversation at "free" --
   each reaches only its own conversation's timers; not an access worth listing, like the requests above. */
export const TIMERS_TARGET = 'timers';
/* ITS INTERACTIVE DISPLAY (pages.mjs): one target, always offered (main.mjs, at start), given at "free" like the timers. */
export { PAGE_TARGET };
export const offeredWith = (t) => t.kind === 'device' || t.kind === 'voicebox' || t.connector === REQUESTS || t.connector === SETTINGS || t.connector === TIMERS_TARGET || t.connector === PAGE_TARGET;
/* Accepted calls whose result is awaited, at most (an act that never ends is forgotten after these). */
const ACTING_MAX = 200;
/* Notices already said (their ids), at most: each said once, across restarts. */
const NOTICES_MAX = 1000;

/* SOMETHING THAT HAPPENED LATER to what an agent did (Tether's notices: a mail that came back, a scheduled
   send that failed, an invitation declined). One short head per kind, said before Tether's own sentence;
   a failure, a bounce, a decline is a warning (needs the person), a delay or a late send is news. */
const NOTICE_HEADS = {
    'mail.bounced': 'Mail came back',
    'mail.delayed': 'Mail delayed',
    'mail.send-failed': 'Mail not sent',
    'mail.later-failed': 'Scheduled mail not sent',
    'mail.later-unsure': 'Scheduled mail maybe sent',
    'mail.later-late': 'Scheduled mail sent late',
    'mail.sent-late': 'Mail sent late',
    'mail.later-draft-kept': 'Scheduled mail sent, draft kept',
    'calendar.declined': 'Invitation declined',
};
const NOTICE_INFO = /\.(delayed|later-late|sent-late)$/;
export const noticeHead = (kind) => NOTICE_HEADS[kind] ?? 'Later news';
/* The same head as a word of Parley's (notice-mail-bounced...), said in the reader's language. */
export const noticeWord = (kind) => (Object.hasOwn(NOTICE_HEADS, kind) ? { k: `notice-${kind.replace(/\./g, '-')}`, t: NOTICE_HEADS[kind] } : { k: 'notice-later', t: 'Later news' });
export const noticeWarns = (kind) => !NOTICE_INFO.test(String(kind ?? ''));

/* A LINE IN THE READER'S WORDS (Parley 0.17.71, as a request's card since 0.17.70, demandes.mjs): a word of
   Parley's dictionary and its values, said by each screen in its own language; `t`, the plain English an
   older screen says. Values that are data (a verb, a name, a reason, Tether's own sentence) stay as given. */
const said = (k, v, t) => ({ k, ...(v ? { v } : {}), t });
const TOPIC_REQUEST = Object.freeze({ k: 'line-topic-request', t: 'Request' });
const TOPIC_NOTICE = Object.freeze({ k: 'line-topic-notice', t: 'Later news' });
/* AN AUTONOMY OVER (Tether's lease-end, #455): what it did, in one line. */
export function leaseEndLine(l) {
    const v = { count: Number(l?.count) || 0, failed: Number(l?.failed) || 0, minutes: Math.round((Number(l?.ms) || 0) / 60_000) };
    return said('line-lease-end', v, `Autonomy over: ${v.count} actions, ${v.failed} failed, ${v.minutes} min`);
}
/* A call that ended without being done (not accepted): how it ended, by its outcome. */
const ENDED = {
    no: ['line-refused', 'Refused'],
    timeout: ['line-timeout', 'No answer in time'],
    withdrawn: ['line-withdrawn', 'Withdrawn by the agent'],
    stopped: ['line-stopped', 'Stopped'],
};
export function endedLine(verb, outcome) {
    if (outcome === 'yes' || outcome === 'always') return said('line-accepted', { verb }, `Accepted: ${verb} — being done`);
    const [k, head] = ENDED[outcome] ?? ['line-handled', 'Request handled'];
    return said(k, { verb }, `${head}: ${verb}`);
}
export function resultLine(verb, error) {
    if (error === undefined) return said('line-done', { verb }, `Done: ${verb}`);
    const reason = String(error ?? '').trim();
    return reason ? said('line-failed', { verb, reason }, `Failed: ${verb} — ${reason}`) : said('line-failed-plain', { verb }, `Failed: ${verb}`);
}
export function noticeLine(kind, target, text) {
    const head = noticeWord(kind);
    if (target && text) return said('line-notice', { head, target, text }, `${head.t} (${target}): ${text}`);
    if (text) return said('line-notice-said', { head, text }, `${head.t}: ${text}`);
    if (target) return said('line-notice-at', { head, target }, `${head.t} (${target})`);
    return head;
}

/* THE MAIL A NOTICE IS ABOUT (06-11): a mail that came back, or is delayed, carries the Message-ID of the mail sent
   (`ref`); with its mailbox, that is a reference (mail:TARGET/ID) the line shows as a chip (Parley's `re`), opened in
   the mail viewer -- its subject, from Tether's sentence, as the chip's label. Other notices: none. */
const NOTICE_MAILS = new Set(['mail.bounced', 'mail.delayed']);
export function noticeRe(kind, targetId, messageId, text) {
    if (!NOTICE_MAILS.has(kind) || !targetId || !messageId) return null;
    const ref = mailRef(String(targetId), String(messageId));
    if (!ref) return null;
    const subject = /\bmail "([^"\n]{1,200})"/.exec(String(text ?? ''))?.[1]?.trim();
    return { ref, label: subject || { k: 'req-a-message', t: 'a message' }, lead: { k: 'line-re-sent', t: 'the mail sent' } };
}

/* THE MAIL SENT (14-12, the owner: "the button to the sent email" on the line that says it was sent): Tether journals
   the reference of a mail it sent (`ref`, mail:TARGET/ID, 0.1.5 on); the line carries it as a chip (Parley's `re`)
   that opens it in the mail viewer, and the request's id (`brief`), so the page puts the same chip on its card's
   decided line (app.js machineLines, Parley's `state.re`) -- the one the simple view shows. A draft or a send for later gives none: nothing to open yet. */
const SENDS = new Set(['mail.send', 'mail.reply', 'mail.forward']);
export function sentRe(verb, ref) {
    const r = typeof ref === 'string' ? ref.trim() : '';
    if (!SENDS.has(verb) || !r.startsWith('mail:') || r.length > 2000 || /\s/.test(r)) return null;
    return { ref: r, label: { k: 'line-open-mail', t: 'Open the mail' } };
}

export class Tethers {
    #keeper; #resources; #conversations; #secrets; #dockets; #timers = []; #changes = 0; #seen = new Map(); #noticed; #ended = new Map(); #granted = new Map(); #acting = []; #resumed = false;
    /* Set by the server (main.mjs): whether a conversation is asleep or stopped -- its autonomy ends then. */
    quiet = () => false;
    /* Set by the server once the thread is ready (main.mjs): (name, event) => talk.event(...).
       A call waiting for the owner is said in its conversation's thread when there is one. */
    announce = null;
    /* Set by the server too (main.mjs): the rooms (rooms.mjs) -- a call held for an AI at work for a room is said in
       that room as well (held: the rooms it went to), and closed there (closed) when it is decided. */
    rooms = null;
    /* Set by the server too (main.mjs): a conversation's name as shown (its title), for the request card. */
    titleOf = (name) => name;

    /* `resources`: Resources (workFolder). `conversations()`: the names of the conversations.
       `secrets`: the vault, read by name for a connector only (reveal). `dockets`: { on(name), post(name,
       {kind, text, data}) } (dockets.mjs): what wakes an agent told of a notice. `make`: the keeper (tests). */
    /* `browsers`: the paired browsers (browsers.mjs), set by the constructor when it is given one; their connector is the keeper's `browser`. */
    browsers = null;
    /* Set by the server (main.mjs): the OAuth sign-ins of external MCP servers (mcpoauth.mjs), whose tokens the
       keeper reveals fresh. */
    oauth = null;
    /* Set by the server: (name, opts) => a Microsoft or Google Drive files target's access token, or undefined (accounts.mjs). */
    msGraph = null;
    constructor({ dataDir, resources, conversations, secrets, connectors, browsers = null, dockets = null, now = () => Date.now(), make = keeper }) {
        this.usbWindow = new UsbWindow({ file: `${dataDir}/usb-audit.jsonl`, now });
        if (browsers) { connectors = { ...(connectors ?? {}), browser: browsers.connector }; this.browsers = browsers; }
        this.#resources = resources; this.#conversations = conversations; this.#secrets = secrets; this.#dockets = dockets;
        this.#noticed = new JsonFile(`${dataDir}/tether-notices-seen.json`, []);
        this.#keeper = make(`${dataDir}/tether`, { sides: () => this.#sides(), secrets: (name, opts) => this.#reveal(name, opts), notify: (n) => this.#notified(n), now, ...(connectors ? { connectors } : {}) });
        /* Every change a page shows -- a new approval waiting, one decided, the targets,
           the journal -- bumps the counter the client watches, so the approvals screen
           sees them all at once, not only when a store change happens to wake it. */
        this.#keeper.onChange((what) => {
            /* How a call ended (yes, always, no, timeout, withdrawn, stopped): said on the line that closes its card. */
            const end = what?.approvals;
            if (end?.op === 'end' && end.id) this.#ended.set(end.id, String(end.decision ?? ''));
            this.#changes++; this.#tellNew();
            /* An accepted call is said again once it was done, with how it went: Tether journals each act
               when it ends (ok, or its error). */
            if (what?.journal?.op === 'lease-end') this.#say(what.journal.agent?.id, { kind: 'tether-notice', text: leaseEndLine(what.journal), topic: TOPIC_REQUEST });
            else if (what?.journal) this.#tellResult(what.journal);
        });
        /* A browser connected, gone, or its granted tabs changed: the page reads again. */
        browsers?.onChange(() => { this.#changes++; });
        /* A device plugged into the owner's computer: one target, always there, flashed from the
           owner's browser (Tether's device connector). The owner gives it to a conversation as any other. */
        try {
            if (!this.#keeper.store.target(USB_DEVICE)) this.#keeper.store.putTarget({ id: USB_DEVICE, title: 'USB device (your browser)', kind: 'device', connector: 'device' });
        } catch { /* a Tether without devices */ }
    }

    /* A new call waiting for the owner is said in its conversation's thread -- the same block a
       machine problem uses -- with Accept / Refuse; when it leaves the queue (decided here or from
       Assets, or taken back by the agent) a trace carrying its id closes those buttons. Nothing is
       said until the server wired `announce` (it holds the thread), and nothing to a conversation
       whose chat is off keeps the line waiting for when it opens. */
    #tellNew() {
        if (!this.announce) return;
        let now;
        try { now = this.#keeper.approvals() ?? []; } catch { return; }
        const live = new Set(now.map((r) => r.id));
        for (const r of now) {
            if (this.#seen.has(r.id)) continue;
            const who = r.agent?.id ?? '';
            if (!who.startsWith(AGENT)) continue;
            const name = who.slice(AGENT.length);
            this.#seen.set(r.id, { name, verb: r.verb === 'lease' ? 'autonomy' : r.verb ?? 'action', agent: who, target: r.target?.id ?? '', ...(r.verb === 'lease' ? { minutes: Number(r.card?.minutes) || 0 } : {}) });
            const what = [r.verb ?? 'action', r.detail].filter(Boolean).join(' ');
            const text = [what, r.target?.title ? `(${r.target.title})` : '', r.why ? `-- ${r.why}` : ''].filter(Boolean).join(' ');
            /* `request`: the card Parley draws (demandes.mjs); the text and its buttons stay for an older screen. */
            let request;
            /* Its own chat: whoever reads it sees that conversation, so the card names it. */
            try { request = demandeView(r, { conv: String(this.titleOf(name) ?? name) }); } catch { request = undefined; }
            const event = { kind: 'tether-demande', text: text || (r.verb ?? 'A Tether call'), topic: TOPIC_REQUEST, tone: 'warn', actions: [`allow:${r.id}`, `deny:${r.id}`], ...(request ? { request } : {}) };
            try { this.announce(name, event); } catch { /* its chat is off */ }
            /* At work for a room (a message of it not yet answered): the same card there, decided there as here -- without
               the conversation's name: a room's people may not see that conversation. */
            const inRoom = request ? { ...event, request: (({ conv, ...rest }) => rest)(request) } : event;
            try { const ids = this.rooms?.held(name, inRoom); if (Array.isArray(ids) && ids.length) this.#seen.get(r.id).rooms = ids; } catch { /* its rooms' */ }
        }
        /* An approved call only the owner's browser can do (a device to flash): said once, with where to do it. */
        let jobs = [];
        try { jobs = this.#keeper.jobs?.() ?? []; } catch { jobs = []; }
        for (const j of jobs) {
            live.add(j.id);
            if (this.#seen.has(j.id)) continue;
            const who = String(j.agent ?? '');
            if (!who.startsWith(AGENT)) continue;
            const name = who.slice(AGENT.length);
            this.#seen.set(j.id, { name, verb: j.verb });
            /* The line says the right verb (the journal or the talk is not a flash). */
            const text = j.verb === 'device.log' ? said('line-log-device', undefined, 'To do in your browser: read the box journal. Plug it in by USB here.')
                : j.verb === 'device.talk' ? said('line-talk-device', undefined, 'To do in your browser: talk to the box. Plug it in by USB here.')
                : j.args?.name ? said('line-flash', { name: String(j.args.name) }, `To do in your browser: flash ${j.args.name}. Plug it in by USB here, then start.`)
                : said('line-flash-device', undefined, 'To do in your browser: flash a device. Plug it in by USB here, then start.');
            try { this.announce(name, { kind: 'tether-job', text, topic: TOPIC_REQUEST, tone: 'warn', actions: [`flash:${j.id}`] }); } catch { /* its chat is off */ }
        }
        for (const [id, info] of [...this.#seen]) {
            if (live.has(id)) continue;
            this.#seen.delete(id);
            const outcome = this.#ended.get(id) ?? '';
            this.#ended.delete(id);
            /* Accepted is not done (05-11: "Request handled (yes)" was said before the act, which could still
               fail): said as being done, and its result said when Tether journals it (#tellResult). */
            const accepted = outcome === 'yes' || outcome === 'always';
            if (accepted && info.verb !== 'autonomy') { this.#acting.push({ id, ...info }); if (this.#acting.length > ACTING_MAX) this.#acting.shift(); }
            /* an autonomy accepted says the time given (the person may have picked a shorter one), never "being done" */
            const given = this.#granted.get(id) ?? info.minutes; this.#granted.delete(id);
            const text = accepted && info.verb === 'autonomy' ? said('line-lease-given', { minutes: given }, `Autonomy given: ${given} min`) : endedLine(info.verb, outcome);
            const done = { kind: 'tether-done', text, topic: TOPIC_REQUEST, brief: id, ...(outcome ? { outcome } : {}) };
            try { this.announce(info.name, done); } catch { /* its chat is off */ }
            if (info.rooms) try { this.rooms?.closed(info.rooms, done); } catch { /* its rooms' */ }
        }
        for (const id of [...this.#ended.keys()]) if (!this.#seen.has(id)) this.#ended.delete(id);
    }

    /* AN ACCEPTED CALL, DONE OR FAILED: the journal line of the act (it carries ok, or its error). Matched by
       the request's id where Tether writes it in the line (0.1.0-next.52 on), else by who, which target and
       which verb -- the oldest accepted call of that kind still waiting for its result. Said in its thread:
       done, a trace; failed, it needs the person, with the reason. */
    #tellResult(l) {
        if (!this.announce || !l || l.op || l.ok === undefined || !(l.decision === 'yes' || l.decision === 'always')) return;
        const i = l.request ? this.#acting.findIndex((x) => x.id === l.request)
            : this.#acting.findIndex((x) => x.agent === l.agent?.id && x.target === (l.target?.id ?? '') && x.verb === l.verb);
        if (i < 0) return;
        const [call] = this.#acting.splice(i, 1);
        const failed = l.ok === false;
        const text = resultLine(call.verb, failed ? (l.error ?? '') : undefined);
        const re = failed ? null : sentRe(call.verb, l.ref);
        try { this.announce(call.name, { kind: 'tether-done', text, topic: TOPIC_REQUEST, ...(failed ? { tone: 'bad', level: 'needs-you' } : {}), ...(re ? { re, brief: call.id } : {}) }); } catch { /* its chat is off */ }
    }

    /* A NOTICE (Tether calls `notify`): said once in the thread of the conversation whose agent did it,
       and that agent woken through its docket where its chat is on (elsewhere its next Tether call
       tells it: Tether puts what is new first in its answer). Each notice id kept, so a notice handed
       twice -- or again after a restart -- is said once. An agent that is no conversation of this server: nothing. */
    #notified(n) {
        const id = String(n?.id ?? '');
        const who = String(n?.agent ?? '');
        if (!id || !who.startsWith(AGENT)) return;
        const name = who.slice(AGENT.length);
        let names;
        try { names = this.#conversations(); } catch { return; }
        if (!name || !names.includes(name)) return;
        const seen = this.#noticed.get();
        if (!Array.isArray(seen) || seen.includes(id)) return;
        try { this.#noticed.set([...seen, id].slice(-NOTICES_MAX)); } catch { /* said anyway, this once */ }
        const kind = String(n.kind ?? '');
        const warns = noticeWarns(kind);
        /* Clavarium's head and frame in the reader's words; Tether's own sentence as Tether wrote it. */
        const line = noticeLine(kind, n.target?.title ? String(n.target.title) : '', String(n.text ?? '').trim());
        const text = line.t;
        const re = noticeRe(kind, n.target?.id, n.ref, n.text);
        try { this.announce?.(name, { kind: 'tether-notice', text: line, topic: TOPIC_NOTICE, ...(warns ? { tone: 'warn', level: 'needs-you' } : {}), ...(re ? { re } : {}) }); } catch { /* its chat is off */ }
        try {
            if (this.#dockets?.on(name)) {
                this.#dockets.post(name, { kind: 'tether-notice', text: `${text}${/[.!?]$/.test(text) ? '' : '.'} See more: tether notices.`,
                    data: { notice: id, kind, ...(n.ref ? { ref: String(n.ref) } : {}), ...(n.target?.id ? { target: String(n.target.id) } : {}) } });
            }
        } catch { /* its docket: its next Tether call tells it */ }
    }

    /* A secret's value for a connector, by name, from this server's vault; never seen by the agent.
       An unknown or expired secret is a plain refusal the connector turns into "Refused". */
    async #reveal(name, opts) {
        /* An MCP server signed in with OAuth (mcpoauth.mjs): its current access token, refreshed here when due, or
           at once when Tether says the server refused the one it had (opts.fresh, 16-11). */
        const fresh = await this.oauth?.access?.(name, { fresh: opts?.fresh === true });
        if (fresh !== undefined) return fresh;
        /* A Microsoft or Google Drive files target (accounts.mjs, #521): an access token minted from the account's refresh token. */
        const graph = await this.msGraph?.(name, { fresh: opts?.fresh === true });
        if (graph !== undefined) return graph;
        /* A machine's SSH key made here (sshmachine.mjs): its private half, from the keys of git access. */
        if (String(name).startsWith('sshkey:')) {
            const key = this.sshKeys?.privateKeyOf?.(String(name).slice('sshkey:'.length));
            if (!key) throw new Error(`no SSH key named "${String(name).slice('sshkey:'.length)}" on this server`);
            return key;
        }
        const value = this.#secrets?.reveal?.(name);
        if (value === undefined || value === null) throw new Error(`no secret named "${name}" on this server`);
        return value;
    }

    /* The USB device is NOT offered to every conversation any more (19-12, the owner's word): a person gives it to
       the one that flashes a voice box, as any asset (Assets); grants given before stay, until taken back. */

    /* Requests to the AI: the target made once at the server's start (main.mjs), then given to each conversation. */
    #requests = false;
    offerRequests() {
        try {
            const store = this.#keeper.store;
            store.putTarget({ id: REQUESTS, title: 'Requests to the AI', kind: 'mcp', connector: REQUESTS, config: {} });
            /* its tools are this server's own: a tool changed with a version is taken as it is, never held for approval */
            if (store.target(REQUESTS).newTools !== 'all') store.setNewTools(REQUESTS, 'all', (mode) => mode === 'all');
            this.#requests = true;
        }
        catch (error) { console.error(`requests to the AI not offered: ${error.message}`); return Promise.resolve(); }
        /* its tools listed at each start (test-c 06-12: never listed, an AI saw none): the keeper lists only on a change */
        return Promise.resolve(this.#keeper.refresh?.(REQUESTS)).catch((error) => console.error(`requests to the AI not listed: ${error.message}`));
    }
    /* Its settings (#618): the target made once (offerSettings, main.mjs), given to each conversation at "watch" -- and
       put back there at each look: nobody raises it (a proposal is asked whatever the level; nothing else goes there). */
    #settings = false;
    offerSettings() {
        try { this.#keeper.store.putTarget({ id: SETTINGS, title: 'Your settings (propose a change)', kind: 'device', connector: SETTINGS, config: {} }); this.#settings = true; }
        catch (error) { console.error(`its settings not offered: ${error.message}`); }
    }
    #offerSettings(agent) {
        if (!this.#settings) return;
        try { const g = this.#keeper.store.target(SETTINGS)?.grants?.[agent]; if (g?.level !== 'watch' || g.rules?.length) this.#keeper.store.grant(SETTINGS, agent, 'watch'); } catch { /* offered again at the next look */ }
    }
    /* Its timers: made once at the server's start, its tools listed, then given to each conversation. */
    #timersOffered = false;
    offerTimers() {
        try {
            const store = this.#keeper.store;
            store.putTarget({ id: TIMERS_TARGET, title: 'Timers and stopwatch', kind: 'mcp', connector: TIMERS_TARGET, config: {} });
            if (store.target(TIMERS_TARGET).newTools !== 'all') store.setNewTools(TIMERS_TARGET, 'all', (mode) => mode === 'all');
            this.#timersOffered = true;
        }
        catch (error) { console.error(`timers not offered: ${error.message}`); return Promise.resolve(); }
        return Promise.resolve(this.#keeper.refresh?.(TIMERS_TARGET)).catch((error) => console.error(`timers not listed: ${error.message}`));
    }
    #offerTimers(agent) {
        if (!this.#timersOffered) return;
        try { if (!this.#keeper.store.target(TIMERS_TARGET)?.grants?.[agent]) this.#keeper.store.grant(TIMERS_TARGET, agent, 'free'); } catch { /* offered again at the next look */ }
    }
    /* Its interactive display: the target is made at start (main.mjs); its tools go to the conversations on a page. */
    #pageOffered = false;
    offerPages() {
        try {
            const store = this.#keeper.store;
            store.putTarget({ id: PAGE_TARGET, title: PAGE_NAME, kind: 'mcp', connector: PAGE_TARGET, config: {} });
            if (store.target(PAGE_TARGET).newTools !== 'all') store.setNewTools(PAGE_TARGET, 'all', (mode) => mode === 'all');
            this.#pageOffered = true;
        }
        catch (error) { console.error(`page not offered: ${error.message}`); return Promise.resolve(); }
        return Promise.resolve(this.#keeper.refresh?.(PAGE_TARGET)).catch((error) => console.error(`page not listed: ${error.message}`));
    }
    /* Only the conversations that are on a page have its tools (the asset is given to them: pages.holders()); the others
       are taken back. Told after every change of the frames (main.mjs) and at the start. */
    #pageHolders = new Set();
    syncPages(names) {
        this.#pageHolders = new Set(names ?? []);
        if (!this.#pageOffered) return;
        for (const name of this.#conversations()) this.#offerPages(`${AGENT}${name}`);
    }
    #offerPages(agent) {
        if (!this.#pageOffered) return;
        try {
            const store = this.#keeper.store;
            const have = store.target(PAGE_TARGET)?.grants?.[agent];
            const want = this.#pageHolders.has(String(agent).slice(AGENT.length));
            if (want && !have) store.grant(PAGE_TARGET, agent, 'free');
            else if (!want && have) store.grant(PAGE_TARGET, agent, null);
        } catch { /* offered again at the next look */ }
    }
    #offerRequests(agent) {
        if (!this.#requests) return;
        try { if (!this.#keeper.store.target(REQUESTS)?.grants?.[agent]) this.#keeper.store.grant(REQUESTS, agent, 'free'); } catch { /* offered again at the next look */ }
    }

    /* Each conversation's folder, made when missing; one that is anything but a folder of its own is left out. */
    #sides() {
        const out = [];
        for (const name of this.#conversations()) {
            let dir;
            try { dir = `${this.#resources.workFolder(name)}/${FOLDER}`; } catch { continue; }
            const info = lstatSync(dir, { throwIfNoEntry: false });
            if (info === undefined) { try { mkdirSync(dir); } catch { continue; } }
            else if (!info.isDirectory() || info.isSymbolicLink()) continue;
            out.push({ dir, who: { id: `${AGENT}${name}`, kind: 'agent', name } });
            this.#offerRequests(`${AGENT}${name}`);
            this.#offerSettings(`${AGENT}${name}`);
            this.#offerTimers(`${AGENT}${name}`);
            this.#offerPages(`${AGENT}${name}`);
        }
        return out;
    }

    /* A line in the thread of the conversation an agent id names (conversation:<name>); nothing for another. */
    #say(agent, event) {
        const who = String(agent ?? '');
        if (!this.announce || !who.startsWith(AGENT)) return;
        try { this.announce(who.slice(AGENT.length), event); } catch { /* its chat is off */ }
    }

    /* AUTONOMY FOR A WHILE (Tether's leases, #455): one that outlived a restart of this server is said once; a
       conversation asleep or stopped ends its own. Its card is a request (demandes.mjs), its end a line (above). */
    leaseOf(name) {
        const [l] = this.#keeper.leases?.(`${AGENT}${name}`) ?? [];
        return l ? { id: l.id, until: l.until, count: l.count, cap: l.cap } : null;
    }
    leaseTurn() {
        for (const l of this.#keeper.leases?.() ?? []) {
            const name = String(l.agent).slice(AGENT.length);
            if (!String(l.agent).startsWith(AGENT)) continue;
            if (this.quiet(name)) void this.act('lease-stop', { agent: l.agent, why: 'asleep' });
            else if (!this.#resumed) this.#say(l.agent, { kind: 'tether-done', text: said('line-lease-kept', { until: { at: l.until } }, 'Autonomy kept after a restart'), topic: TOPIC_REQUEST });
        }
        if (this.announce) this.#resumed = true;
    }

    start() {
        this.#timers.push(setInterval(() => { try { this.#keeper.pump(); this.leaseTurn(); } catch { /* the next turn */ } }, PUMP_MS));
        for (const t of this.#timers) t.unref?.();
        return () => { for (const t of this.#timers) clearInterval(t); this.#timers = []; };
    }
    pump() { return this.#keeper.pump(); }

    /* The owner, from the page (Assets > Access): create and give targets, read the queue, decide a
       call that waited. `identity` is who signed in ('' on a server without sign-in). */
    #refused(target, agent, level) {
        if (!level || level === 'none') return '';
        /* As Tether reads them: a target or an agent that its own cleaning would change is never let through unchecked. */
        const t = oneLine(target, 100); const a = oneLine(agent, 100);
        if (t !== String(target ?? '') || a !== String(agent ?? '')) return 'Not a target or an agent as this server names them.';
        if (!a.startsWith(AGENT)) return 'An access is given here to a conversation.';
        if (t === SETTINGS) return 'Its settings are not an access: its AI only proposes there, and a person says yes or no each time.';
        return '';
    }
    act(op, args, identity = '') {
        const who = { id: `person:${identity || 'owner'}`, kind: 'person', name: identity || 'Owner' };
        if (op === 'level') { const why = this.#refused(args?.target, args?.agent, args?.level); if (why) return { ok: false, text: why }; }
        /* Its settings take no rule and no level (#618): a proposal is always one person's yes. */
        if (['allow', 'unallow', 'level', 'remove-target'].includes(op) && String(args?.target ?? '') === SETTINGS) return { ok: false, text: 'Its settings are not an access: its AI only proposes there, and a person says yes or no each time.' };
        /* the time picked on an autonomy's card, for the line that closes it */
        if (op === 'decide' && Number.isInteger(args?.args?.minutes)) { this.#granted.set(String(args.id ?? ''), args.args.minutes); if (this.#granted.size > 50) this.#granted.delete(this.#granted.keys().next().value); }
        return this.#keeper.act(String(op ?? ''), args && typeof args === 'object' ? args : {}, who);
    }

    /* A person's read, from the page (a mail opened by its reference, mailref.mjs): never asked, journaled as
       that person's. `who`: { id, name }, the person the caller has already checked may read it. */
    read(verb, args, who) {
        const by = { id: String(who?.id ?? 'person:owner'), name: String(who?.name ?? 'Owner') };
        return this.#keeper.read(String(verb ?? ''), args && typeof args === 'object' ? args : {}, by);
    }

    /* A MACHINE'S SHARED CONSOLE, for the person's page (sshconsole.mjs): one shell per machine, the conversations given
       it on the same one. `who`: { id, name }, the person the caller has already checked; `onEvent` gets what the machine
       prints and the console's state. -> Tether's handle (write, resize, hidden, hideFromAi, takeBack, interrupt, detach). */
    console(target, who, onEvent) {
        const by = { id: String(who?.id ?? 'person:owner'), name: String(who?.name ?? 'Owner') };
        if (typeof this.#keeper.console !== 'function') throw new Error('this Tether has no shared console');
        return this.#keeper.console(String(target ?? ''), by, onEvent);
    }

    /* A call waiting for a person, by its id (#510: who may decide it is asked of the one gate): { agent, target, verb } or null. */
    /* An autonomy running, by its id (#515): { id, agent, lines } or null. */
    lease(id) { const l = (this.#keeper.leases?.() ?? []).find((x) => x.id === id); return l ? { id: l.id, agent: l.agent, lines: l.lines } : null; }
        waiting(id) { const q = (this.#keeper.approvals?.() ?? []).find((x) => x.id === id); return q ? { id: q.id, agent: q.agent, target: q.target, verb: q.verb, ...(q.verb === 'propose' ? { card: q.card, why: q.why } : {}) } : null; }

    /* A setting proposed in a conversation's name (#618, proposals.mjs: its work folder almost full): Tether's propose, as
       its AI would make it -- the same card, the same decision. Resolves once decided (or refused at once). */
    /* Its proposals waiting for a person (#618): their cards, for one waiting a setting at most. */
    proposalsWaiting(name) { return (this.#keeper.approvals?.() ?? []).filter((q) => q.verb === 'propose' && q.agent?.id === `${AGENT}${name}`).map((q) => q.card); }
    proposeAs(name, args) { return this.#keeper.act('propose', args, { id: `${AGENT}${name}`, kind: 'agent', name }); }

    /* The store behind it, for the Assets page to create/give/remove targets. */
    store() { return this.#keeper.store; }

    /* A first read of a target not saved yet, its password given here: does the account
       answer? Used when a classic or Nextcloud account is connected, before anything is kept; for a Microsoft
       or Google drive (graph, gdrive), `password` is the access token. */
    async probe(target, password) {
        const verb = { mail: 'mail.list', calendar: 'calendar.list', contacts: 'contacts.list', webdav: 'files.list', graph: 'files.list', gdrive: 'files.list' }[target.connector];
        const conn = this.#keeper.connectors?.[target.connector];
        if (!verb || !conn) throw new Error(`no ${target.connector} connector`);
        /* Files: the folder the target is limited to ("~": config.root, or the whole drive) -- a wrong folder is refused here. */
        await conn.run(verb, target, verb === 'files.list' ? { path: '~' } : {}, { agent: 'person:owner', secret: async () => password });
    }

    /* A COPY of a conversation (#221) is given what its original was given: each target at the same level, with
       the same allow rules. Not a voice box or what every conversation is offered: those come with it. The USB
       device, given on purpose now (19-12), is carried like an access. */
    copyGrants(from, to) {
        const store = this.#keeper.store;
        for (const t of store.targets()) {
            if (offeredWith(t) && t.id !== USB_DEVICE) continue;
            const g = t.grants?.[`${AGENT}${from}`];
            if (!g?.level) continue;
            if (this.#refused(t.id, `${AGENT}${to}`, g.level)) continue;
            store.grant(t.id, `${AGENT}${to}`, g.level);
            for (const rule of g.rules ?? []) { try { store.allow(t.id, `${AGENT}${to}`, rule); } catch { /* a rule no longer valid: left out */ } }
        }
    }

    /* A conversation archived or deleted (audit 29-11): what it was given goes with it -- a new conversation of that
       name (a member's own, say) never inherits its mail, calendar or other accesses. */
    forgetConversation(name) {
        const store = this.#keeper.store;
        for (const t of store.targets()) if (t.grants?.[`${AGENT}${name}`]) { try { store.grant(t.id, `${AGENT}${name}`, null); } catch { /* gone meanwhile */ } }
    }

    /* WHAT IT WAS GIVEN, for a whole export (carry.mjs): each target by its id, with its level and its allow rules;
       and the same given again, on an import, to those that exist here -> the ids not found. */
    grantsOf(name) {
        return this.#keeper.store.targets().filter((t) => !offeredWith(t) && t.grants?.[`${AGENT}${name}`]?.level)
            .map((t) => ({ id: t.id, level: t.grants[`${AGENT}${name}`].level, ...(t.grants[`${AGENT}${name}`].rules?.length ? { rules: t.grants[`${AGENT}${name}`].rules } : {}) }));
    }
    regrant(name, given = []) {
        const store = this.#keeper.store; const here = new Set(store.targets().filter((t) => !offeredWith(t)).map((t) => t.id));
        const missing = [];
        for (const g of given) {
            if (!here.has(g?.id) || !g.level || this.#refused(g.id, `${AGENT}${name}`, g.level)) { missing.push(g?.id); continue; }
            store.grant(g.id, `${AGENT}${name}`, g.level);
            for (const rule of g.rules ?? []) { try { store.allow(g.id, `${AGENT}${name}`, rule); } catch { /* a rule no longer valid: left out */ } }
        }
        return missing;
    }

    /* What each conversation was given: { name: count } -- the targets it may use. */
    given() {
        const out = {};
        for (const t of this.#keeper.store.targets()) {
            if (offeredWith(t)) continue;   /* offered with a conversation or a box: not an access worth counting */
            for (const id of Object.keys(t.grants ?? {})) if (id.startsWith(AGENT)) out[id.slice(AGENT.length)] = (out[id.slice(AGENT.length)] ?? 0) + 1;
        }
        return out;
    }

    /* A number that moves with every change: the page reads again when it moved. */
    changes() { return this.#changes; }
}
