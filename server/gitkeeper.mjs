/* WHAT HAPPENS TO A REPOSITORY WHEN NOBODY IS LOOKING -- and only what its
 * owner allowed.
 *
 * Three things. The first two per repository, set by the owner in the review
 * panel; the third per ATTACHMENT -- per conversation and repository -- set
 * where the conversation is given the repository for writing:
 *
 *   THE REFERENCE, KEPT UP TO DATE. Every few minutes (5 unless said
 *   otherwise; 0: only when asked, with "Refresh now") this server fetches
 *   the remote, with the key kept here, into the reference -- the remote's
 *   history and nothing else, which only the refresh writes -- shown
 *   read-only in the machine as <name>-origin (see ORIGIN in resources.mjs).
 *
 *   CHECKS. The project's pre-push hook and/or a command, run IN THE MACHINE
 *   (gitchecks.mjs), before Send is shown and before any automatic sending.
 *   For Send they are advice unless the owner requires them; for automatic
 *   sending they are always required.
 *
 *   AUTOMATIC SENDING, OFF UNLESS THE OWNER NAMES BRANCHES FOR A
 *   CONVERSATION. Two conversations writing in the same repository are two
 *   agents with two jobs: the owner may let one send its try/* branches by
 *   itself and keep the other under review, so the settings belong to the
 *   attachment, not to the repository. Each list is empty to begin with,
 *   and nothing is ever sent automatically to a branch outside it; "*" and
 *   the remote's default branch count only once the owner confirmed them
 *   (one click too many is cheaper than a tool sending to production) --
 *   and, while that default branch is not known, every pattern does. A
 *   branch whose tip has commits the remote lacks, and whose tip has not
 *   moved for that conversation's quiet delay, and whose name is in its
 *   list, is sent to the remote's branch of the same name exactly as Send
 *   would send it (gitpush.mjs): read again, never forced, a lease on the
 *   remote's tip, a branch the remote lacks made only where the owner
 *   allowed it. Only while that conversation's machine runs: its agent is
 *   the one at work, its checks run there (required unless the owner turned
 *   them off for it), its cap per hour stops it if it commits in a loop.
 *   Every attempt that matters is written in the repository's log, with
 *   the conversation it was for; the owner's phone can be told.
 *   (The folder is one for all the conversations that write in it: the
 *   runner reads its branches once, and each conversation's settings decide
 *   for the branches they name. Per-agent folders are deferred: see
 *   blueprint/git-runner-core.md.)
 *
 * ONLY WHILE A MACHINE USES IT. A repository that no running machine has
 * attached does nothing by nature: the clock neither refreshes it nor sends
 * anything from it (GitChecks.machineFor says which machine uses it). "Refresh
 * now" still works on demand: the owner asked.
 *
 * HOW A NEW COMMIT IS NOTICED WITHOUT RUNNING GIT IN THE TOOL'S REPOSITORY:
 * the size and date of a few files git itself rewrites at each commit or
 * branch change are looked at (never read, links never followed). A change
 * schedules a READ (through the host program's sandbox, gitrunner.mjs) a few
 * seconds after the last one; a change during a read asks for one more; a
 * read every 10 minutes catches what the marks miss. Each read records the
 * tip of each branch and when it first saw it: that is the quiet delay's
 * clock.
 *
 * EVERY FAILURE IS SAID: written in the log (once while it lasts), the
 * owner's phone told after two in a row (at once for the grave ones), and the
 * agent told one line where it can do something about it.
 */
import { lstatSync } from 'node:fs';
import { Refusal } from './conversations.mjs';
import { originFolder } from './resources.mjs';
import { GitFailure, waiversProblem } from './gitrunner.mjs';
import { SECONDS_MIN, SECONDS_MAX, COMMAND_MAX } from './gitchecks.mjs';

export const TICK_MS = 30_000;
/* Each repository's refresh comes up to this much after its period, the same for a
   repository every time (from its name): fifteen repositories do not all reach their
   remote, and then every machine, at the same tick. */
export const SPREAD_MS = 60_000;
export function spread(name, within = SPREAD_MS) {
    if (!(within > 0)) return 0;
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % within;
}
/* A read waits this long after the last change of the marks. */
export const READ_DELAY_MS = 5_000;
/* And happens at least this often while a machine uses the repository. */
export const SAFETY_READ_MS = 10 * 60_000;
export const UPKEEP_MS = 24 * 3_600_000;
export const LOG_MAX = 50;
/* An automatic sending that failed for a passing reason (the remote did not
   answer, the outcome unknown, a workspace) is tried again, not before this. */
export const RETRY_MS = 5 * 60_000;
/* Sending failures that are final for a commit: nothing changes them but a
   new commit, or the agent pulling. Every other failure passes, and the same
   commit is tried again later. */
const FINAL = new Set(['diverged', 'remote-moved', 'refused', 'forced', 'no-address', 'look', 'confirm', 'not-allowed']);
/* Read failures whose message carries a number that changes from one read to
   the next (free room, bytes counted): the same failure all the same. */
const VARYING = new Set(['space', 'cap']);
export const PATTERNS_MAX = 20;
export const DEFAULTS = Object.freeze({
    refreshMinutes: 5, alert: true, tellMoves: true,
    checkCommand: '', checkSeconds: 600, runHook: true, requireForSend: false, fsck: {},
});
/* Automatic sending, for one conversation and one repository. A quiet
   delay in seconds: the read already waits READ_DELAY_MS after the last
   change, so a few seconds more are enough to let a commit series finish.
   `confirmed`: the patterns of the list that needed the owner's word and
   had it. `perHour` 0: no cap. */
/* The last checks kept per repository: the end of their output, and how many targets. */
export const LAST_OUTPUT_MAX = 20_000;
export const LAST_TARGETS = 20;
export const AUTO_DEFAULTS = Object.freeze({ branches: [], confirmed: [], quietSeconds: 5, perHour: 20, create: false, checks: true });
export const QUIET_MAX = 86_400;
export const PER_HOUR_MAX = 1000;
/* What the previous version kept per repository; dropped at load (withoutOldSetting). */
const OLD_KEYS = ['autoBranches', 'quietMinutes', 'perHour'];
/* What git in the tool's repository rewrites at a commit, a branch change, a pull: looked at, never read. */
const MARKS = ['.git/HEAD', '.git/logs/HEAD', '.git/packed-refs', '.git/ORIG_HEAD', '.git/FETCH_HEAD', '.git/refs/heads'];
/* A name the agent chose, as it may be typed to it: plain characters only. */
const plain = (text) => String(text ?? '').replace(/[^A-Za-z0-9._/-]/g, '?').slice(0, 80);

/* A pattern of the list: a branch name where "*" stands for any part of one
   level ("try/*" is try/a, try/b, not try/a/b). */
export function patternProblem(text) {
    const p = String(text ?? '');
    if (!/^[A-Za-z0-9._/*-]{1,200}$/.test(p)) return `"${p.slice(0, 40)}" is not a branch name or a pattern ("try/*").`;
    if (p.startsWith('-') || p.startsWith('/') || p.endsWith('/') || p.includes('..') || p.includes('//')) return `"${p.slice(0, 40)}" is not a branch name or a pattern ("try/*").`;
    return '';
}
export function allowed(patterns, branch) {
    return (patterns ?? []).some((p) => new RegExp(`^${p.split('*').map((part) => part.replace(/[.\\/+?^${}()|[\]-]/g, '\\$&')).join('[^/]*')}$`).test(branch));
}

/* The remote's default branch, or the usual names while it is not known:
   a guess that errs towards asking the owner once more. */
export function defaultsOf(defaultBranch) { return defaultBranch ? [defaultBranch] : ['main', 'master']; }
/* A pattern the owner must confirm: one made of nothing but "*" (any
   branch), or one that reaches the default branch (what is usually
   deployed). While the remote's default branch is NOT KNOWN (never
   refreshed, an empty remote, a remote that does not say), any branch could
   be it: every pattern needs the owner's word, and nothing unconfirmed is
   sent by itself until the default branch is known. */
export function needsConfirmation(pattern, defaultBranch) {
    if (!defaultBranch) return true;
    return /^[*/]+$/.test(pattern) || defaultsOf(defaultBranch).some((d) => allowed([pattern], d));
}
/* May a conversation with these settings send `branch` by itself? A
   pattern that needs confirmation and lacks it counts for nothing -- also
   when it came to need it later (the remote's default branch changed). */
export function mayAutoSend(settings, branch, defaultBranch) {
    const confirmed = settings?.confirmed ?? [];
    return (settings?.branches ?? []).some((p) => allowed([p], branch) && (!needsConfirmation(p, defaultBranch) || confirmed.includes(p)));
}
export function autoSettings(entry) { return Object.fromEntries(Object.keys(AUTO_DEFAULTS).map((k) => [k, entry?.[k] ?? AUTO_DEFAULTS[k]])); }
const branchList = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/)).map((p) => String(p).trim()).filter(Boolean);

/* The settings asked for, checked, from those there were. Refused with
   kind "confirm-wide" when a pattern needs the owner's word and `sure` is
   not set: the page asks, then sends again with `sure`. */
export function readAuto(body, before, defaultBranch) {
    const next = { ...autoSettings(before) };
    if (body?.branches !== undefined) {
        const list = branchList(body.branches);
        if (list.length > PATTERNS_MAX) throw new Refusal(400, `At most ${PATTERNS_MAX} branches or patterns.`);
        for (const p of list) { const why = patternProblem(p); if (why) throw new Refusal(400, why); }
        next.branches = [...new Set(list)];
    }
    const whole = (value, high, why) => {
        if (value === undefined) return undefined;
        const n = Number(value);
        if (value === '' || value === null || !Number.isInteger(n) || n < 0 || n > high) throw new Refusal(400, why);
        return n;
    };
    const quiet = whole(body?.quietSeconds, QUIET_MAX, 'How many quiet seconds before sending? A whole number, a day at most.');
    if (quiet !== undefined) next.quietSeconds = quiet;
    const cap = whole(body?.perHour, PER_HOUR_MAX, `Automatic sendings an hour: a whole number from 0 (no cap) to ${PER_HOUR_MAX}.`);
    if (cap !== undefined) next.perHour = cap;
    for (const flag of ['create', 'checks']) if (body?.[flag] !== undefined) next[flag] = body[flag] === true;
    /* A confirmation is for the patterns it was given for: one removed from
       the list and typed again is asked about again. */
    const wide = next.branches.filter((p) => needsConfirmation(p, defaultBranch));
    next.confirmed = body?.sure === true ? wide : next.confirmed.filter((p) => wide.includes(p));
    const asked = wide.filter((p) => !next.confirmed.includes(p));
    if (asked.length) {
        if (!defaultBranch) throw new GitFailure(409, 'confirm-wide', `Confirm: the remote's default branch is not known yet (it is learnt at a refresh), so any of ${asked.join(', ')} could be it. Until you confirm, or it is known, nothing is sent automatically.`);
        const where = defaultsOf(defaultBranch).join(' or ');
        throw new GitFailure(409, 'confirm-wide', `Confirm: ${asked.join(', ')} would let this conversation send by itself to any branch, or to the remote's default branch (${where}).`);
    }
    return next;
}

/* A record of the previous version, which kept one setting of automatic
   sending for the whole repository: that setting is DROPPED, not carried
   into any conversation (the owner's decision: there is no history to
   keep). Every conversation starts from AUTO_DEFAULTS -- an empty list,
   no branch made, nothing confirmed -- and the old keys are removed from
   the file. null: nothing to drop. */
export function withoutOldSetting(record) {
    if (!OLD_KEYS.some((k) => k in record)) return null;
    const rest = { ...record };
    for (const k of OLD_KEYS) delete rest[k];
    return rest;
}

/* WHAT TO DO about a refused automatic sending, said after it in the chat;
   by the reason #once is given (its first word when not listed whole). */
const TODO = Object.freeze({
    /* 07-11: where it is set, said (the owner asked "on configure ca ou ?"). */
    cap: 'Raise the cap in this conversation: Assets, the repository, Automatic sending, « Sendings an hour ». Or send it from the review.',
    create: 'Make the branch on the remote, send it from the review, or let this conversation create branches.',
    'checks-failed': 'The agent was told; see the checks in the review.',
    'checks-none': 'Set a check command or a pre-push hook, or stop asking for checks for this conversation.',
    'checks-unavailable': 'It is tried again once its machine runs.',
    diverged: 'The agent was told to take the remote\'s commits first; it is sent again after that.',
    refused: 'Look at the review: it says what the remote answered.',
});
/* Reasons whose sending stays stuck until somebody looks. */
const GRAVE_WHY = new Set(['refused-forced', 'refused-unknown-unreachable', 'refused-workspace']);
const commitsOf = (n) => `${n} commit${n === 1 ? '' : 's'}`;
/* A commit as a line of the chat names it: its first seven characters (the page makes them a link to it). */
const short = (id) => (typeof id === 'string' && /^[0-9a-f]{40}$/.test(id) ? id.slice(0, 7) : '');
const upTo = (id) => (short(id) ? ` (up to ${short(id)})` : '');
/* "See the N commits": from the tip before to the tip now, as the review shows them; none for a new branch. */
const seeCommits = (name, head, base, n) => (short(head) && short(base) && Number.isInteger(n) && n > 0 ? [`commits:${name}.${head.slice(0, 12)}.${base.slice(0, 12)}.${Math.min(n, 9999)}`] : []);

/* How long one request waits for a check before it hears it still runs (a proxy cuts longer ones), and how
   long a finished run is kept for the request that asks again just after. */
export const CHECK_WAIT_MS = 20_000;
export const CHECK_KEEP_MS = 60_000;
/* A send (the push to the remote) runs in the background, like a check: one
   request waits at most this long, then hears { status: 'sending' } and asks
   again (join), so a long push never outruns the proxy. The push itself is
   already bounded (PUSH_MS); a finished send is kept this long for the asking. */
export const SENDING_WAIT_MS = 20_000;
/* A wait a page asks for, kept between 0 and the ceiling: anything that is no number is the ceiling. The comparison is
   what bounds it (a timer never takes a duration from outside as it is). */
export function waitOf(value, ceiling) {
    if (!Number.isFinite(value)) return ceiling;
    if (value <= 0) return 0;
    return value < ceiling ? value : ceiling;
}
export const SENDING_KEEP_MS = 60_000;

export class GitKeeper {
    #store; #review; #resources; #checks; #alerts; #now; #tellAgent; #thread; #last; #held = new Map(); #results = new Map(); #running = new Set(); #telling = new Map(); #inFlight = new Map(); #sending = new Map();
    /* The reference's branches after its last refresh that worked (its `mark`), by repository; and,
       by "conversation repository", the mark its machine was last fetched at (see #fetchInMachines). */
    #marks = new Map(); #fetchedAt = new Map();
    /* Set by start: no refresh before this (the keeper's clock), each repository a little after it (spread). */
    #since = 0;
    /* Set by start: how far the refreshes are spread (two ticks at most; none before a start). */
    #spreadMs = 0;

    /* `review`: GitReview (reads, the reference, Send). `checks`: GitChecks.
       `alerts`: what tells the owner's phone. `tellAgent(repository, line,
       conversation?)`: what types one line to the agents that write in the
       repository (only to that conversation's, when one is named); it
       resolves false when nobody could be told (then it is tried again).
       `thread(conversation, event)`: one line in that conversation's chat
       (Talk.event: kept only where its chat is on). `last`: a Store where
       the last checks of each repository and target are kept, so that they
       outlive a restart (none: only in memory). */
    constructor({ store, review, resources, checks, alerts, now = () => new Date(), tellAgent = async () => {}, thread = () => {}, last = null }) {
        this.#last = last;
        this.#store = store; this.#review = review; this.#resources = resources; this.#checks = checks; this.#alerts = alerts; this.#now = now; this.#tellAgent = tellAgent; this.#thread = thread;
        review.listen({ read: (name, failure, got) => this.#readOutcome(name, failure, got), refresh: (name, result) => this.#refreshOutcome(name, result) });
        review.useWaivers?.((name) => this.settings(name).fsck);
        /* The previous version's per-repository setting, dropped (see withoutOldSetting). */
        for (const record of store.all()) {
            const next = withoutOldSetting(record);
            if (next) store.put(next);
        }
    }

    #repository(name) {
        const r = this.#resources.get(String(name ?? ''));
        if (!r || r.type !== 'git') throw new Refusal(404, 'No such repository.');
        return r;
    }
    #record(name) { return this.#store.get(name) ?? { name }; }
    #patch(name, changes) { this.#store.put({ ...this.#record(name), ...changes }); }
    settings(name) { const r = this.#record(name); return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, r[k] ?? DEFAULTS[k]])); }
    /* The conversations that have the repository attached for writing, by name. */
    #writers(name) {
        let list;
        try { list = this.#resources.list(); } catch { return []; }
        return Object.entries(list.find((x) => x.name === name)?.attachments ?? {}).filter(([, access]) => access === 'write').map(([c]) => c).sort();
    }
    #autoOf(name, conversation) { return autoSettings(this.#record(name).auto?.[conversation]); }
    #defaultBranch(name) { return this.#review.defaultBranch?.(name) ?? null; }

    /* What the page shows: the settings, the reference and where the tool
       finds it, the last checks, the last read, the log. Never a key. */
    about(name) {
        const r = this.#repository(name);
        const record = this.#record(r.name);
        const hasRemote = Boolean(this.#review.remoteOf(r.name));
        const folder = originFolder(r.name);
        /* Which conversations send by themselves, for the review panel to say
           where that is set; the settings themselves are in each one's panel. */
        const auto = Object.fromEntries(this.#writers(r.name).map((c) => [c, this.#autoOf(r.name, c).branches]).filter(([, branches]) => branches.length > 0));
        return {
            settings: this.settings(r.name),
            auto,
            origin: hasRemote ? { path: `/resources/${folder}`, kept: this.#resources.hasOrigin(r.name), ...(record.mirror ?? {}) } : null,
            /* The newest checks of the repository, whatever their target. */
            checks: [...(this.#results.get(r.name)?.values() ?? [])].sort((x, y) => String(y.at ?? '').localeCompare(String(x.at ?? '')))[0] ?? null,
            last: this.lastChecks(r.name),
            running: this.runningChecks(r.name),
            read: record.lastRead ?? null,
            blocked: Object.keys(record.blocked ?? {}),
            log: record.log ?? [],
            sentThisHour: this.#recent(record).length,
        };
    }

    set(name, body) {
        const r = this.#repository(name);
        const now = this.settings(r.name);
        const whole = (value, low, high, why) => {
            if (value === undefined) return undefined;
            const n = Number(value);
            if (!Number.isInteger(n) || n < low || n > high) throw new Refusal(400, why);
            return n;
        };
        const next = { ...now };
        const minutes = whole(body?.refreshMinutes, 0, 1440, 'Refresh the origin every how many minutes? A whole number, 0 to turn it off, a day at most.');
        if (minutes !== undefined) next.refreshMinutes = minutes;
        /* A page from before automatic sending moved to each conversation:
           refused, rather than saved where nothing reads it any more. */
        if (OLD_KEYS.some((k) => body?.[k] !== undefined)) throw new Refusal(400, 'Automatic sending is now set for each conversation, where it is given this repository for writing.');
        const seconds = whole(body?.checkSeconds, SECONDS_MIN, SECONDS_MAX, `The time limit of the checks: ${SECONDS_MIN} to ${SECONDS_MAX} seconds.`);
        if (seconds !== undefined) next.checkSeconds = seconds;
        if (body?.checkCommand !== undefined) {
            const command = String(body.checkCommand).trim();
            if (command.length > COMMAND_MAX || /[\r\n\0]/.test(command)) throw new Refusal(400, `The check command is one line, ${COMMAND_MAX} characters at most.`);
            next.checkCommand = command;
        }
        /* fsck waivers: only the ids kept for old histories, never one that guards a checkout. */
        if (body?.fsck !== undefined) {
            const why = waiversProblem(body.fsck);
            if (why) throw new Refusal(400, why);
            next.fsck = { ...body.fsck };
        }
        for (const flag of ['alert', 'runHook', 'requireForSend', 'tellMoves']) if (body?.[flag] !== undefined) next[flag] = body[flag] === true;
        this.#store.put({ ...this.#record(r.name), ...next });
        /* Settings just set start from now: what was decided before is looked at again. */
        this.#held.delete(r.name);
        return this.about(r.name);
    }

    /* ---------- automatic sending, per conversation ---------- */

    /* What the conversation's panel shows under "Automatic sending". Only
       where the repository is attached for writing: read-only, the agent
       has nothing of its own to send. */
    auto(name, conversation) {
        const r = this.#repository(name);
        if (!this.#writers(r.name).includes(conversation)) throw new Refusal(409, 'Automatic sending is set where the repository is attached for writing.');
        const entry = this.#record(r.name).auto?.[conversation];
        const defaultBranch = this.#defaultBranch(r.name);
        /* sharedWith: the other conversations that write in this same
           folder, for the panel to say that their commits can be sent too. */
        return { settings: autoSettings(entry), defaultBranch, asked: defaultsOf(defaultBranch), sharedWith: this.#writers(r.name).filter((c) => c !== conversation), sentThisHour: this.#recentOf(entry?.sent).length };
    }
    setAuto(name, conversation, body) {
        const r = this.#repository(name);
        if (!this.#writers(r.name).includes(conversation)) throw new Refusal(409, 'Automatic sending is set where the repository is attached for writing.');
        const record = this.#record(r.name);
        const before = record.auto?.[conversation];
        const next = readAuto(body, before, this.#defaultBranch(r.name));
        /* ONE FOLDER, SEVERAL WRITERS. The branches are read from the one
           folder they all write in, and the checks run on hooks any of them
           may have written: a list set here also sends what another agent
           committed. Allowed -- the owner decides -- but said, and confirmed
           each time it is saved while that is so (kind "confirm-shared"; the
           page sends again with `shared`). */
        const others = this.#writers(r.name).filter((c) => c !== conversation);
        if (next.branches.length > 0 && others.length > 0 && body?.shared !== true) {
            throw new GitFailure(409, 'confirm-shared', `Confirm: other conversations write in this same folder (${others.join(', ')}): their commits can be sent by this setting, and the checks run on hooks they can write.`);
        }
        this.#store.put({ ...record, auto: { ...(record.auto ?? {}), [conversation]: { ...next, sent: before?.sent ?? [] } } });
        this.#held.delete(r.name);
        return this.auto(r.name, conversation);
    }
    /* A conversation about to be given the repository for writing, while
       another one that writes in it sends by itself: the newcomer's commits,
       in the same folder, could be sent by that setting. Refused (kind
       "confirm-shared") unless the owner confirmed it (`confirmed`). */
    beforeWriter(name, conversation, confirmed) {
        const r = this.#resources.get(String(name ?? ''));
        if (r?.type !== 'git' || confirmed === true) return;
        const writers = this.#writers(r.name);
        if (writers.includes(conversation)) return;
        const sending = writers.filter((c) => this.#autoOf(r.name, c).branches.length > 0);
        if (sending.length === 0) return;
        throw new GitFailure(409, 'confirm-shared', `Confirm: ${sending.join(', ')} send${sending.length === 1 ? 's' : ''} commits from ${r.name} automatically. Other conversations write in this same folder: ${conversation}'s commits can be sent by that setting too.`);
    }

    /* Detached (or made read-only): its settings go with the attachment, so
       that attaching it again starts from an empty list, not from a choice
       made for another job. */
    forgetAttachment(name, conversation) {
        const record = this.#store.get(name);
        if (!record?.auto?.[conversation]) return;
        const auto = { ...record.auto };
        delete auto[conversation];
        this.#store.put({ ...record, auto });
        this.#held.delete(name);
    }
    /* A conversation archived: all its settings, whatever the repository. */
    forgetConversation(conversation) { for (const record of this.#store.all()) this.forgetAttachment(record.name, conversation); }

    forget(name) { this.#store.remove(name); this.#held.delete(name); this.#results.delete(name); this.#last?.remove(name); }

    /* ---------- what every read and every refresh says ---------- */

    #tell(title, body) { if (this.#alerts) void this.#alerts.tell({ title, body, url: '/' }).catch(() => {}); }
    /* A line in the chat of each conversation named: never one the
       repository is not attached to, whatever access it was given. */
    #say(name, conversations, event) {
        let attached;
        try { attached = Object.keys(this.#resources.list().find((x) => x.name === name)?.attachments ?? {}); } catch { return; }
        for (const c of conversations) if (attached.includes(c)) { try { this.#thread(c, { ...event, actions: [...(event.actions ?? []), `review:${name}`] }); } catch { /* a chat never stops git */ } }
    }
    #attached(name) { try { return Object.entries(this.#resources.list().find((x) => x.name === name)?.attachments ?? {}).filter(([, access]) => access && access !== 'none').map(([c]) => c).sort(); } catch { return []; } }
    /* Marked as told only once somebody was: a line typed to no machine
       (all asleep, a terminal that failed) is said again the next time. */
    /* `full`: a longer text the line stands for (all a remote said), that the agent can be given to read. */
    #toAgent(name, line, conversation, full) {
        if (this.#record(name).toldAgent === line || this.#telling.get(name) === line) return;
        this.#telling.set(name, line);
        void Promise.resolve(this.#tellAgent(name, `Clavarium, repository ${name}: ${line}.`, conversation, full))
            .then((heard) => { if (heard !== false) this.#patch(name, { toldAgent: line }); }, () => {})
            .finally(() => { if (this.#telling.get(name) === line) this.#telling.delete(name); });
    }

    #readOutcome(name, failure, got) {
        const at = this.#now().toISOString();
        if (!failure) {
            const record = this.#record(name);
            if (record.lastRead?.ok === false) this.#log(name, { ok: true, what: 'The repository is read again.' });
            const dropped = got?.dropped ?? [];
            this.#patch(name, { lastRead: { at, ok: true, ...(dropped.length ? { dropped: dropped.map((d) => plain(d.name)) } : {}) }, readFailures: 0, ...(dropped.length ? {} : { toldAgent: undefined }) });
            /* A branch whose name cannot be taken: the agent can rename it. */
            if (dropped.length) this.#toAgent(name, `branch ${plain(dropped[0].name)} was not taken: ${dropped[0].why}`);
            return;
        }
        const message = failure.message ?? 'The repository could not be read.';
        const kind = failure.kind ?? 'error';
        const record = this.#record(name);
        /* A read refused because another one runs ("busy") is no failure of the repository: it counts for nothing. */
        const count = kind === 'busy' ? (record.readFailures ?? 0) : (record.readFailures ?? 0) + 1;
        /* The same failure as the last read's: the same kind, and the same
           words unless the words carry a number that moves at every read. */
        const same = record.lastRead?.ok === false && record.lastRead.kind === kind && (VARYING.has(kind) || record.lastRead.what === message);
        this.#patch(name, { lastRead: { at, ok: false, kind, what: message, ...(failure.offer ? { offer: failure.offer } : {}) }, readFailures: count });
        if (kind === 'busy') return;
        if (!same) this.#log(name, { ok: false, what: message });
        /* The phone: once while it lasts -- at once for a grave failure (the
           host's, or no room), after two in a row for the others. */
        const grave = kind === 'host' || kind === 'space';
        if (failure.alert || grave) { if (!same) this.#tell(grave ? `${name}: the host needs a look` : `${name}: could not be read`, message); }
        else if (count === 2) this.#tell(`${name}: could not be read`, message);
        /* The agent is told where it can act; a git failure, or refs that may
           only have been changing during the read, only after two in a row. */
        /* Two in a row OF THAT KIND: refs caught changing once, after a failure of another kind, are not "broken". */
        if (failure.ai && (!['git', 'refs'].includes(kind) || (count >= 2 && record.lastRead?.ok === false && record.lastRead.kind === kind))) this.#toAgent(name, failure.ai);
    }

    #refreshOutcome(name, result) {
        const at = this.#now().toISOString();
        const record = this.#record(name);
        const failures = result.ok ? 0 : (record.refreshFailures ?? 0) + 1;
        this.#patch(name, { mirror: { at, ok: result.ok, message: result.ok ? 'Up to date with the origin.' : result.message }, refreshFailures: failures });
        if (result.ok && typeof result.mark === 'string') this.#marks.set(name, result.mark);
        if (!result.ok && failures === 3) this.#tell(`${name}: the remote does not answer`, result.message);
        if (result.stale?.length) this.#log(name, { ok: false, what: `A refresh was stopped by its time limit; stale lock files removed: ${result.stale.join(', ')}.` });
        for (const w of result.rewritten ?? []) {
            const what = w.now ? `${w.branch} was rewritten on the remote: its tip ${w.was.slice(0, 8)} is not in its new history.` : `${w.branch} was deleted on the remote.`;
            this.#log(name, { ok: false, branch: w.branch, what });
            this.#tell(`${name}: ${w.branch} ${w.now ? 'rewritten' : 'deleted'} on the remote`, what);
            if (w.now) this.#toAgent(name, `origin/${plain(w.branch)} was rewritten; fetch again`);
        }
        /* What came from the remote: said where the repository is attached, for the record (the detailed view). */
        const brought = result.ok ? (result.brought ?? []) : [];
        if (brought.length) {
            const total = brought.reduce((n, x) => n + x.commits, 0);
            const where = brought.slice(0, 4).map((x) => `${x.commits} on ${x.branch}${upTo(x.head)}`).join(', ') + (brought.length > 4 ? `, and ${brought.length - 4} more branch(es)` : '');
            this.#say(name, this.#attached(name), { kind: 'origin', text: `Origin of ${name} updated: ${total} new commit${total === 1 ? '' : 's'} (${where}).`, topic: 'Origin updated', brief: name, actions: brought.length === 1 ? seeCommits(name, brought[0].head, brought[0].base, brought[0].commits) : [] });
        }
        if (result.ok && Object.keys(record.blocked ?? {}).length > 0) void this.#settle(name).catch(() => {});
    }

    /* A push whose outcome was unknown, settled by a refresh that worked. */
    async #settle(name) {
        const blocked = { ...(this.#record(name).blocked ?? {}) };
        for (const [target, { head }] of Object.entries(blocked)) {
            const tip = await this.#review.remoteTip(name, target);
            delete blocked[target];
            this.#patch(name, { blocked });
            if (tip === head) this.#log(name, { ok: true, branch: target, head, what: `The earlier sending to ${target} did arrive (settled by a refresh).` }, { sent: true });
            else {
                /* As the log says: automatic sending takes that commit again. */
                const held = this.#held.get(name);
                held?.done.delete(target); held?.retry.delete(target); held?.said.delete(target);
                this.#log(name, { ok: false, branch: target, head, what: `The earlier sending to ${target} did not arrive (settled by a refresh): it can be sent again.` });
            }
        }
    }

    /* ---------- the reference ---------- */

    /* "Refresh now": the owner asked, whatever runs. */
    async refresh(name) {
        const r = this.#repository(name);
        await this.#review.refresh(r.name);
        return this.about(r.name);
    }

    /* ---------- checks ---------- */

    /* Runs the checks for the exact commit and branch of a review; the result is remembered for Send. */
    async check(name, body) {
        const r = this.#repository(name);
        const target = body?.target || undefined;
        const seen = typeof body?.head === 'string' ? this.#review.reviewOf(r.name, body.head, target) : undefined;
        if (!seen) throw new Refusal(409, 'The repository changed since you looked: look again at what would be sent.');
        return this.#joined(r.name, seen, body?.wait, body?.join === true);
    }
    /* A CHECK OUTLIVES THE REQUEST THAT ASKED FOR IT. It may take minutes (dependencies installed, then the
       tests), longer than a proxy on the way lets one request wait: the page was cut off and said "could not
       run" while the checks ran on. So the run is kept here by repository, commit and target; a request
       waits for it at most CHECK_WAIT_MS, then hears { status: 'running' } and asks again, joining the same run. */
    /* A run still going is always joined; one just ended only by `join` (the page asking again after
       "running"): any other ask is a new run, as before. */
    async #joined(name, seen, wait, join = false) {
        const key = `${name}\n${seen.head}\n${seen.target ?? ''}`;
        let entry = this.#inFlight.get(key);
        if (!entry || (entry.done && !join)) {
            const made = { done: false, since: this.#now().toISOString(), head: seen.head, target: seen.target ?? '' };
            made.run = this.#check(name, seen).finally(() => { made.done = true; setTimeout(() => { if (this.#inFlight.get(key) === made) this.#inFlight.delete(key); }, CHECK_KEEP_MS).unref?.(); });
            this.#inFlight.set(key, made);
            entry = made;
        }
        const run = entry.run;
        const ms = waitOf(wait, CHECK_WAIT_MS);
        let timer;
        const pending = new Promise((ok) => { timer = setTimeout(() => ok({ status: 'running', head: seen.head, branch: seen.branch, target: seen.target }), ms); });
        try { return await Promise.race([run, pending]); } finally { clearTimeout(timer); }
    }
    /* `machine`: the conversation whose machine runs them (automatic sending). */
    async #check(name, seen, machine) {
        const s = this.settings(name);
        const result = await this.#checks.run(name, { head: seen.head, branch: seen.branch, target: seen.target, remoteTip: seen.remoteTip, remote: this.#review.remoteOf(name), command: s.checkCommand, hook: s.runHook, seconds: s.checkSeconds, ...(machine ? { machine } : {}) });
        /* One result per target: two branches of the repository, checked one after the other, each keep theirs. */
        const byTarget = this.#results.get(name) ?? new Map();
        byTarget.set(String(result.target ?? seen.target ?? ''), result);
        this.#results.set(name, byTarget);
        this.#keepLast(name, result);
        return result;
    }

    /* THE LAST CHECKS, kept: one per target of the repository (the newest
       LAST_TARGETS), with the end of their output. Said "outdated" when the
       agent's branch they ran on has moved since. */
    #keepLast(name, result) {
        if (!this.#last) return;
        const target = typeof result.target === 'string' ? result.target : '';
        const kept = { status: result.status, head: result.head ?? null, branch: result.branch ?? null, target: target || null, at: result.at, machine: result.machine ?? null, ...(Number.isFinite(result.ms) ? { ms: result.ms } : {}), output: String(result.output ?? '').slice(-LAST_OUTPUT_MAX) };
        const before = Object.entries(this.#last.get(name)?.targets ?? {}).filter(([t]) => t !== target);
        const targets = Object.fromEntries([...before, [target, kept]].sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, LAST_TARGETS));
        try { this.#last.put({ name, targets }); } catch { /* kept in memory still: a full disk does not stop the checks */ }
    }
    /* The checks running now for this repository: [{ head, target, since }] (a page that comes back follows them). */
    runningChecks(name) {
        return [...this.#inFlight.entries()].filter(([key, e]) => key.startsWith(`${name}\n`) && !e.done).map(([, e]) => ({ head: e.head, target: e.target, since: e.since }));
    }
    /* [{ status, head, branch, target, at, machine, output, outdated }], the newest first. */
    lastChecks(name) {
        const targets = this.#last?.get(name)?.targets ?? {};
        let tips = {};
        try { tips = this.#review.tips?.(name) ?? {}; } catch { /* not read yet */ }
        return Object.values(targets).filter((x) => x && typeof x === 'object').sort((a, b) => String(b.at).localeCompare(String(a.at)))
            .map((x) => ({ ...x, outdated: Boolean(x.branch && x.head && tips[x.branch]?.id && tips[x.branch].id !== x.head) }));
    }
    /* "Run again", from the last checks: on the tip of that branch now, for that target. */
    async checkAgain(name, body) {
        const r = this.#repository(name);
        const target = typeof body?.target === 'string' && body.target ? body.target : undefined;
        const branch = typeof body?.branch === 'string' && body.branch ? body.branch : undefined;
        const out = await this.#review.outgoing(r.name, { target, branch });
        if (!out?.head || !out.target) throw new Refusal(409, out?.message || 'There is no commit to check on this branch.');
        return this.#joined(r.name, { head: out.head, branch: out.branch, target: out.target, remoteTip: out.remoteTip ?? null }, body?.wait);
    }

    /* Send, from the page: as GitReview.push, and refused when the owner
       requires passing checks and none passed for this commit and branch. */
    /* The push runs in the background; the request waits at most SENDING_WAIT_MS,
       then returns { status: 'sending' } and the page asks again with `join: true`
       until it ends -- so a slow push never blocks the request past the proxy's
       patience. The push itself is still bounded (PUSH_MS), so it cannot run on
       for hours. A send already going is joined; one just ended is re-run only
       on a fresh click (no `join`), and re-sending the same commit is a no-op. */
    async send(name, body) {
        const r = this.#repository(name);
        const key = `${r.name}\n${body?.head ?? ''}\n${body?.target ?? ''}`;
        let entry = this.#sending.get(key);
        /* Joined (a page that came back to it): never a new send -- one gone long ago is said so. */
        if (!entry && body?.join === true) return { status: 'gone' };
        if (!entry || (entry.done && body?.join !== true)) {
            const made = { done: false, result: undefined, error: undefined, head: String(body?.head ?? ''), target: String(body?.target ?? ''), since: new Date(this.#now()).toISOString() };
            made.run = this.#doSend(r.name, body)
                .then((result) => { made.result = result; }, (error) => { made.error = error; })
                .finally(() => { made.done = true; setTimeout(() => { if (this.#sending.get(key) === made) this.#sending.delete(key); }, SENDING_KEEP_MS).unref?.(); });
            entry = made; this.#sending.set(key, made);
        }
        const ms = waitOf(body?.wait, SENDING_WAIT_MS);
        await Promise.race([entry.run, new Promise((res) => { setTimeout(res, ms).unref?.(); })]);
        if (!entry.done) return { status: 'sending' };
        if (entry.error) throw entry.error;
        return entry.result;
    }
    /* WHAT IS BEING SENT NOW for one repository (a page that left and came back says it, and joins it):
       [{ head, target, since }]. */
    sending(name) {
        const out = [];
        for (const [key, e] of this.#sending) if (key.startsWith(`${name}\n`) && !e.done) out.push({ head: e.head, target: e.target, since: e.since });
        return out;
    }
    async #doSend(name, body) {
        const r = this.#repository(name);
        if (this.settings(r.name).requireForSend) {
            const target = body?.target || undefined;
            const kept = [...(this.#results.get(r.name)?.values() ?? [])];
            const last = target !== undefined ? this.#results.get(r.name)?.get(target) : kept.find((x) => x.head === body?.head);
            if (!last || last.status !== 'passed' || last.head !== body?.head || (target !== undefined && last.target !== target)) {
                throw new Refusal(409, 'Passing checks are required before sending: run the checks for this commit first.');
            }
        }
        try {
            const sent = await this.#review.push(r.name, body);
            if (!sent.already) this.#say(r.name, this.#attached(r.name), { kind: 'sent-by-hand', text: `Sent by hand: ${r.name} → ${sent.branch}, ${commitsOf(sent.commits)}${sent.made ? ', a new branch' : ''}.`, topic: 'Sent', brief: sent.branch, actions: seeCommits(r.name, sent.head, sent.base, sent.commits) });
            return sent;
        } catch (error) {
            if (error instanceof GitFailure) this.#sendFailed(r.name, error, { branch: body?.target, head: body?.head });
            throw error;
        }
    }
    #sendFailed(name, error, { branch, head }) {
        if (['look', 'confirm', 'busy'].includes(error.kind)) return;
        this.#log(name, { ok: false, branch: branch ?? null, head: head ?? null, what: error.message });
        if (error.alert) this.#tell(`${name}: sending needs a look`, error.message);
        /* Refused by the remote, sent by hand: what it said is the agent's to act on too. */
        if (error.kind === 'refused' && error.ai) this.#toAgent(name, error.ai, undefined, error.full);
        if (error.kind === 'unknown-unreachable' && branch) this.#patch(name, { blocked: { ...(this.#record(name).blocked ?? {}), [branch]: { head, at: this.#now().toISOString() } } });
    }

    /* ---------- the clock ---------- */

    #recentOf(times) { const hourAgo = this.#now().getTime() - 3_600_000; return (times ?? []).filter((at) => new Date(at).getTime() > hourAgo); }
    #recent(record) { return this.#recentOf(record.sent); }
    /* `sent`: counted in the hour of the repository (shown on the page) and,
       with `by`, in that conversation's (its cap). */
    #log(name, entry, { sent = false, by } = {}) {
        const record = this.#record(name);
        const at = this.#now().toISOString();
        const auto = sent && by && record.auto?.[by] ? { auto: { ...record.auto, [by]: { ...record.auto[by], sent: [...this.#recentOf(record.auto[by].sent), at] } } } : {};
        this.#store.put({ ...record, log: [{ at, ...entry, what: String(entry.what).slice(0, 300) }, ...(record.log ?? [])].slice(0, LOG_MAX), ...(sent ? { sent: [...this.#recent(record), at] } : {}), ...auto });
    }
    #mark(name) {
        const folder = this.#resources.folder(name);
        return MARKS.map((m) => { try { const s = lstatSync(`${folder}/${m}`); return `${s.size}:${Math.floor(s.mtimeMs)}`; } catch { return '-'; } }).join('|');
    }
    async #inUse(name) { try { return Boolean(await this.#checks.machineFor(name)); } catch { return false; } }
    async #runs(conversation, name) { try { return Boolean(await this.#checks.runs?.(conversation, name)); } catch { return false; } }

    /* Said once per commit, per branch and per conversation ('' for what is
       the repository's, whoever's settings): the log, the phone when asked,
       the agent of that conversation where it can act. */
    #once(name, held, b, tip, conversation, why, entry) {
        const key = `${tip.id}:${why}`;
        const said = held.said.get(b) ?? new Map();
        if (said.get(conversation) === key) return;
        said.set(conversation, key); held.said.set(b, said);
        const { tell, ai, full, ...rest } = entry;
        this.#log(name, { branch: b, head: tip.id, ok: false, ...(conversation ? { conversation } : {}), ...rest });
        if (tell && this.settings(name).alert) this.#tell(`${name}: not sent`, entry.what);
        if (ai) this.#toAgent(name, ai, conversation || undefined, full);
        /* A sending that the owner asked for, refused: said in that
           conversation's chat with what to do. Not a branch outside every
           list -- nothing was asked for it -- nor what is the repository's
           alone (an earlier outcome unknown: said when it happened). */
        if (conversation) this.#say(name, [conversation], { kind: 'refused', text: `Not sent to ${b} of ${name}: ${String(entry.what).replace(/^Not sent: /, '').replace(/\.$/, '')}. ${TODO[why] ?? TODO[why.replace(/-.*/, '')] ?? 'Look at the review.'}`, tone: GRAVE_WHY.has(why) ? 'bad' : 'warn', topic: 'Not sent', brief: b });
    }

    /* One branch of the last read: what the remote already has is left
       alone; otherwise each running conversation whose list names it, in
       turn, until one sent it. `listed`: the conversations with a list;
       `running`: those of them whose machine runs. A branch only a sleeping
       conversation names waits for it, and is not "outside every list". */
    async #consider(name, held, b, tip, listed, running) {
        const once = (why, entry) => this.#once(name, held, b, tip, '', why, entry);
        if (this.#record(name).blocked?.[b]) return once('blocked', { what: `Not sent: the outcome of an earlier sending to ${b} is unknown; automatic sending waits until a refresh settles it.` });
        /* What the remote has already (or the agent's branch only behind it): nothing to do, nothing said. */
        /* Asked again only when the tip or the reference changed: a tick
           would otherwise ask it of every branch, every 30 seconds. */
        const refreshed = this.#record(name).mirror?.at ?? '';
        let lacks = held.lacks.get(b);
        if (!lacks || lacks.id !== tip.id || lacks.at !== refreshed) {
            lacks = { id: tip.id, at: refreshed, value: await this.#review.remoteLacks(name, b, tip.id) };
            held.lacks.set(b, lacks);
        }
        if (!lacks.value) { held.said.delete(b); return; }
        const defaultBranch = this.#defaultBranch(name);
        const deciding = listed.filter((c) => mayAutoSend(this.#autoOf(name, c), b, defaultBranch));
        if (deciding.length === 0) return once('list', { what: `Not sent: ${b} is not in the list of branches that may be sent to automatically.` });
        for (const conversation of deciding) if (running.includes(conversation) && await this.#considerFor(name, held, b, tip, conversation)) return;
    }

    /* The branch, as one conversation's settings say. True: it went (or was there already). */
    async #considerFor(name, held, b, tip, conversation) {
        const s = this.#autoOf(name, conversation);
        const alert = this.settings(name).alert;
        const now = this.#now().getTime();
        const once = (why, entry) => this.#once(name, held, b, tip, conversation, why, entry);
        if (now - new Date(tip.movedAt).getTime() < s.quietSeconds * 1000) return false;
        if (held.done.get(b) === tip.id) return false;
        /* A passing failure: tried again, but not at every tick. */
        const retry = held.retry.get(b);
        if (retry && retry.id === tip.id && now < retry.at) return false;
        const sentHere = this.#recentOf(this.#record(name).auto?.[conversation]?.sent).length;
        if (s.perHour > 0 && sentHere >= s.perHour) return once('cap', { what: `Not sent: ${s.perHour} automatic sending(s) this hour already for ${conversation}, the cap you set.`, tell: true }), false;
        const remoteTip = await this.#review.remoteTip(name, b);
        /* Only branches the remote has, unless the owner allowed this
           conversation to make them: asked again under the lock by the send. */
        if (!remoteTip && !s.create) return once('create', { what: `Not sent: ${b} does not exist on the remote, and ${conversation} may not create branches by itself.`, ai: `${plain(b)} was not sent: it does not exist on the remote, and only the owner can make it` }), false;
        /* #520: NO CHECK SET (no pre-push hook, no check command) does not block: a repository just cloned,
           often not its owner's, has none. Sent, and said once per repository how to add one. A check that is
           set and fails still refuses. */
        let unchecked = false;
        if (s.checks) {
            /* Said once per commit (#430): what is not online yet, and why -- the agent and its owner see the
               true state instead of guessing; what comes meanwhile goes at the next turn. */
            if (held.checking?.get(b) !== tip.id) {
                (held.checking ??= new Map()).set(b, tip.id);
                this.#say(name, [conversation], { kind: 'checking', text: `Not online yet: ${name} → ${b} (${tip.id.slice(0, 7)}) is being checked before it is sent; commits made meanwhile go next.`, topic: 'Checking', brief: b });
            }
            const checks = await this.#check(name, { head: tip.id, branch: b, target: b, remoteTip }, conversation);
            if (checks.status === 'none') unchecked = true;
            else if (checks.status === 'passed' || checks.status === 'failed') { if (this.#record(name).noChecksSaid) this.#patch(name, { noChecksSaid: undefined }); }
            if (checks.status !== 'passed' && checks.status !== 'none') {
                /* Its machine did not run them: tried again later, when it may. */
                if (checks.status !== 'unavailable') held.done.set(b, tip.id);
                const why = checks.status === 'failed' ? `the checks failed in the machine of ${conversation}` : `the checks could not run: the machine of ${conversation} does not run`;
                /* On a failure the agent is given the END OF THE CHECK OUTPUT, not only
                   that it failed: it is the one that can fix it, and guessing without the
                   output wastes its time. */
                const tail = String(checks.output ?? '').trim();
                return once(`checks-${checks.status}`, { what: `Not sent: ${why}.`, tell: true, ...(checks.status === 'failed' ? { ai: `the checks failed for ${plain(b)}, it was not sent${tail ? `. The end of the output:\n\n${tail}` : ''}` } : {}) }), false;
            }
        }
        const checked = !s.checks ? 'no checks asked for' : unchecked ? 'no checks set' : 'checks passed';
        try {
            /* auto: no owner was shown a remote tip; the remote's tip of the
               moment is the lease, and "has it all" the guard. */
            /* allow: decided again by the send, under the lock, after its
               refresh -- with the settings and the default branch of then. */
            const allow = (defaultBranch) => mayAutoSend(this.#autoOf(name, conversation), b, defaultBranch);
            const sent = await this.#review.send(name, { branch: b, head: tip.id, target: b, remoteTip, auto: true, create: s.create, allow });
            held.done.set(b, tip.id); held.said.delete(b); held.retry.delete(b);
            if (sent.already) { this.#log(name, { branch: b, head: tip.id, conversation, ok: true, what: `Already on the remote: ${b}.` }, { sent: true, by: conversation }); return true; }
            this.#log(name, { branch: b, head: tip.id, conversation, ok: true, what: `Sent automatically for ${conversation}: ${sent.commits} commit(s) to ${sent.branch}${sent.made ? ' (a new branch)' : ''}, ${checked}.${sent.note ? ` ${sent.note}` : ''}` }, { sent: true, by: conversation });
            /* Without checks (#520): said once per repository, to its owner, its agent and in the chat. */
            const warn = unchecked && !this.#record(name).noChecksSaid;
            if (warn) this.#patch(name, { noChecksSaid: true });
            const how = 'Add a check command (its Git page, Checks) or a pre-push hook to have them.';
            if (warn) this.#tell(`${name}: sent without checks`, `No check is set for ${name}: ${sent.branch} went without. ${how}`);
            else if (alert) this.#tell(`${name}: sent to ${sent.branch}`, `${sent.commits} commit(s), automatically for ${conversation}, ${checked}.`);
            /* Its agent knows it is online (#430): one line, it no longer has to guess or look. */
            this.#toAgent(name, `${sent.branch} is online: ${commitsOf(sent.commits)} sent (${tip.id.slice(0, 7)}), ${checked}${warn ? `; sent without checks: none is set for this repository (a check command in its Git page, or a pre-push hook, would run them)` : ''}`, conversation);
            this.#say(name, [conversation], { kind: 'sent', text: `Sent: ${name} → ${sent.branch}, ${commitsOf(sent.commits)}${sent.made ? ', a new branch' : ''}${s.checks ? (unchecked ? ', no checks set' : '') : ', no checks'}.${warn ? ` No check is set for this repository: it went without. ${how}` : ''}`, topic: 'Sent', brief: sent.branch, actions: seeCommits(name, sent.head, sent.base, sent.commits) });
            return true;
        } catch (error) {
            const kind = error instanceof GitFailure ? error.kind : 'error';
            if (kind === 'unknown-unreachable') this.#patch(name, { blocked: { ...(this.#record(name).blocked ?? {}), [b]: { head: tip.id, at: new Date(now).toISOString() } } });
            /* Final for this commit: not tried again. Passing (the remote
               silent, the outcome unknown, the agent moving meanwhile, the
               branch gone from the remote since it was looked at): the same
               commit is tried again later -- a blocked one once a refresh
               settled it. */
            if (FINAL.has(kind)) held.done.set(b, tip.id);
            else if (!['agent-moved', 'busy', 'reread'].includes(kind)) held.retry.set(b, { id: tip.id, at: now + RETRY_MS });
            const why = kind === 'diverged' || kind === 'remote-moved' ? 'diverged' : `refused-${kind}`;
            /* A grave failure tells the phone whatever the option for
               routine notices says -- once, and once only. */
            const grave = error instanceof GitFailure && error.alert;
            if (grave && held.said.get(b)?.get(conversation) !== `${tip.id}:${why}`) this.#tell(`${name}: sending needs a look`, error.message);
            once(why, { what: error instanceof Refusal ? error.message : 'Not sent: the sending failed.', tell: !grave, ...(error.ai ? { ai: error.ai.replace(/origin\/(\S+)/g, (m, x) => `origin/${plain(x)}`) } : {}), ...(error.full ? { full: error.full } : {}) });
            return false;
        }
    }

    async #autoSend(name, listed, running, held) {
        const now = this.#now().getTime();
        const mark = this.#mark(name);
        if (held.mark !== mark) { held.mark = mark; held.changedAt = now; held.dirty = true; }
        const due = held.lastRead === undefined || (held.dirty && now - held.changedAt >= READ_DELAY_MS) || now - held.lastRead >= SAFETY_READ_MS;
        if (due) {
            held.dirty = false; held.lastRead = now;
            try { await this.#review.readTips(name); } catch { /* said by the read's listener */ }
            /* Changed while it was read: one more read. */
            const after = this.#mark(name);
            if (after !== held.mark) { held.mark = after; held.changedAt = this.#now().getTime(); held.dirty = true; }
        }
        if (held.dirty) return;
        if (this.#record(name).lastRead?.ok === false) return;
        for (const [b, tip] of Object.entries(this.#review.tips(name))) await this.#consider(name, held, b, tip, listed, running).catch(() => {});
    }

    /* Each repository on its own: a read, a refresh or a send of one never
       waits for another's. A repository whose read takes its whole time
       limit (a FIFO in .git, a huge history) would otherwise hold up every
       other repository of the server, tick after tick. One run per
       repository at a time: a tick skips a repository still busy from an
       earlier one. (The host still reads two repositories at a time:
       gitrunner.mjs HOST_READS.) */
    async tick() {
        let list;
        try { list = this.#resources.list().filter((x) => x.type === 'git'); } catch { return; }
        const now = this.#now().getTime();
        const runs = [];
        for (const r of list) {
            if (this.#running.has(r.name)) continue;
            this.#running.add(r.name);
            runs.push(this.#tickOne(r, now).catch(() => { /* the next tick tries again */ }).finally(() => this.#running.delete(r.name)));
        }
        await Promise.all(runs);
    }

    async #tickOne(r, now) {
        const s = this.settings(r.name);
        if (!this.#review.remoteOf(r.name)) return;
        /* Left alone while no machine uses it (see the top of this file). */
        if (!await this.#inUse(r.name)) return;
        /* The reference, when due; its upkeep once a day. */
        const last = this.#record(r.name).mirror?.at;
        if (s.refreshMinutes > 0 && now >= this.#since + spread(r.name, this.#spreadMs) && (!last || now - new Date(last).getTime() >= s.refreshMinutes * 60_000 + spread(r.name, this.#spreadMs))) {
            await this.#review.refresh(r.name).catch(() => {});
            await this.#fetchInMachines(r.name, s).catch(() => {});
            const upkeep = this.#record(r.name).upkeepAt;
            if (!upkeep || now - new Date(upkeep).getTime() >= UPKEEP_MS) {
                await this.#review.upkeep(r.name).catch(() => {});
                this.#patch(r.name, { upkeepAt: new Date(now).toISOString() });
            }
        }
        /* Automatic sending: only for the conversations that write in it
           with a list, and only those whose machine runs. */
        const listed = this.#writers(r.name).filter((c) => this.#autoOf(r.name, c).branches.length > 0);
        if (listed.length === 0) { this.#held.delete(r.name); return; }
        const running = [];
        for (const c of listed) if (await this.#runs(c, r.name)) running.push(c);
        if (running.length === 0) return;
        let held = this.#held.get(r.name);
        if (!held) { held = { said: new Map(), done: new Map(), lacks: new Map(), retry: new Map() }; this.#held.set(r.name, held); }
        await this.#autoSend(r.name, listed, running, held).catch(() => {});
    }

    /* THE AGENTS' OWN COPIES, after each refresh of the reference: brought up to date in each machine
       that runs with the repository attached for writing (gitchecks.mjs, fetchIn), origin/* only.
       A branch it follows that moved is said to its agent, once per move, unless the owner turned
       that line off (tellMoves).
       Only when there is something new for it: a machine already fetched at the reference's
       current branches (its mark) is not asked again -- each fetch is a command to the host,
       for every machine, every few minutes. Unknown (no refresh has worked since the server
       started), or a machine that stopped since: fetched, as before. */
    async #fetchInMachines(name, s) {
        const mark = this.#marks.get(name);
        for (const c of this.#writers(name)) {
            const key = `${c} ${name}`;
            if (!await this.#runs(c, name)) { this.#fetchedAt.delete(key); continue; }
            if (mark !== undefined && this.#fetchedAt.get(key) === mark) continue;
            const got = await this.#checks.fetchIn?.(c, name).catch(() => undefined);
            if (got?.ok && mark !== undefined) this.#fetchedAt.set(key, mark); else this.#fetchedAt.delete(key);
            if (!got?.ok || !s.tellMoves || got.moved.length === 0) continue;
            const said = got.moved.slice(0, 3).map((m) => `${plain(m.upstream)} moved (${m.from.slice(0, 7)} -> ${m.to.slice(0, 7)}), your branch ${plain(m.branch)} follows it`).join('; ');
            this.#toAgent(name, `${said}; fetched for you into origin/*, nothing of yours changed`, c);
        }
    }

    async #staleLocks(name) {
        const runner = this.#review.runner;
        if (!runner || !this.#resources.hasOrigin(name)) return [];
        const reference = this.#resources.originPath(name);
        const release = await runner.lock(reference, 60_000);
        let removed;
        try { removed = runner.staleLocks(reference); } finally { release(); }
        if (removed.length) this.#log(name, { ok: false, what: `Stale lock files left in the reference by a stop of the server were removed: ${removed.join(', ')}.` });
        return removed;
    }

    /* `quietMs`: how long after a start of the server nothing is looked at (main.mjs, quietStartMs):
       the machines starting again come first. The refreshes then come one repository after
       another over SPREAD_MS, not all at the first tick. */
    start(everyMs = TICK_MS, { quietMs = 0 } = {}) {
        /* A read the server gave up on when it stopped is stopped on the host;
           a fetch it killed may have left lock files in the reference, which
           would refuse every later refresh. No git of ours runs there yet:
           they are removed under the reference's lock, and said. */
        for (const r of this.#resources.list().filter((x) => x.type === 'git')) {
            void this.#review.runner?.stopReads(r.name);
            void this.#staleLocks(r.name).catch(() => {});
        }
        this.#since = this.#now().getTime() + quietMs;
        this.#spreadMs = Math.min(SPREAD_MS, everyMs * 2);
        const quietUntil = Date.now() + quietMs;
        const timer = setInterval(() => { if (Date.now() >= quietUntil) void this.tick(); }, everyMs);
        timer.unref?.();
        /* Looked at soon after a start (once it is quiet no more), not a whole period later. */
        setTimeout(() => { void this.tick(); }, Math.max(quietMs, Math.min(everyMs, 5000))).unref?.();
        return timer;
    }
}
