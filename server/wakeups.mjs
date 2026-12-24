/* WAKE-UPS: a tool is told to get to work without its owner at the screen.
 *
 * Two things can wake it, both set by the owner, per conversation:
 *
 *   AN ARRIVAL    something new lands in a folder, a repository or a mailbox
 *                 attached to the conversation: a file, a mail, a commit. This is how tools work
 *                 TOGETHER: one leaves a request in a folder they share, the
 *                 other is told, and gets to it.
 *   A CALL        an address of its own, called by what the owner already
 *                 runs elsewhere: a scheduler, a workflow tool, a script.
 *   THE CLOCK     every so many minutes, every day at a given time, or a
 *                 cron line (minute hour day month weekday).
 *
 * What is then done is small: a MESSAGE THE OWNER WROTE is typed into the
 * tool's terminal, followed by Enter. Nothing is run, nothing is decided
 * here; the tool does what it would do had its owner typed that line.
 * Where its chat is on, the message is posted to its DOCKET instead, as an
 * event it acknowledges, and it is told so in one line (dockets.mjs): told
 * again until it says done or failed.
 *
 * What holds it:
 *   - the message is the owner's. The only thing that is not, the names of
 *     the files that arrived (asked for with "{files}"), is reduced to plain
 *     characters, a few names, bounded: a file name is chosen by whoever
 *     wrote the file, and it is about to be typed into a terminal;
 *   - a cap of wake-ups per hour for the conversation, which the owner sets
 *     (0: none). Two tools that wake each other through one folder go round
 *     in circles: the cap is what stops them;
 *   - a conversation the owner put to sleep stays asleep: nothing wakes it;
 *   - a folder is only LOOKED AT here (names, sizes, dates), links are never
 *     followed, and nothing in it is read.
 *
 * NOT KEPT ACROSS A RESTART: what a folder held is remembered in memory. A
 * file that arrives while this server is down is part of what is there when
 * it starts again, and wakes nobody.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { Refusal, SESSION } from './conversations.mjs';
import { SOCKET } from './tmux.mjs';
import { inTurn } from './typeturn.mjs';
import { isConversationName } from './names.mjs';

export const TICK_MS = 5000;
/* A folder is looked through (up to 5000 entries, at once) at most this often per arrival (18-11: every 5 s each, on
   every turn of a busy server); the rest of the wake-ups still every TICK_MS. */
export const ARRIVAL_EVERY_MS = 30_000;
export const MESSAGE_MAX = 1000;
export const ITEMS_MAX = 8;
export const DEFAULT_PER_HOUR = 12;
/* An arrival is told once NOTHING HAS MOVED for this long: a file written in
   ten goes is one arrival, not ten. The one setting of an arrival. */
export const DEFAULT_QUIET_SECONDS = 10;
export const QUIET_MAX_SECONDS = 3600;
export const FILES_NAMED = 5;
export const SCAN_MAX = 5000;
export const SCAN_DEPTH = 5;
/* A daily wake-up missed by more than this (the server was down, the
   conversation asleep) is not caught up: it waits for the next day. */
export const LATE_MS = 15 * 60_000;
const KINDS = ['arrival', 'every', 'daily', 'cron', 'call'];
/* A CALL FROM OUTSIDE: an address that, when called, wakes the tool. That is
   how what the owner already runs (a scheduler, a workflow tool, a script)
   starts an agent here. The address IS the right to wake it: long, random,
   shown once when it is made, kept here only as its fingerprint. What the
   caller sends is typed only where the owner wrote "{text}", and only as
   one plain line. */
export const CALL_PATH = '/c/wake/';
export const CALL_TEXT_MAX = 500;
const TOKEN = /^[0-9a-f]{48}$/;
const fingerprintOf = (token) => createHash('sha256').update(token).digest('hex');

/* A CRON LINE, the five usual fields: minute hour day-of-month month
   day-of-week. Numbers, "*", lists (1,15), ranges (1-5), steps (every 10
   minutes is written with a slash: star slash 10). Sunday is 0 or 7. As
   cron does: when both the day of the month and the day of the week are
   given, either one is enough. Resolves with a function (date) -> boolean,
   or undefined when the line cannot be read. */
const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
export function cron(line) {
    const parts = String(line ?? '').trim().split(/\s+/);
    if (parts.length !== 5) return undefined;
    const sets = [];
    for (const [n, part] of parts.entries()) {
        const [low, high] = FIELDS[n];
        const set = new Set();
        for (const piece of part.split(',')) {
            const m = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(piece);
            if (!m) return undefined;
            const step = m[2] === undefined ? 1 : Number(m[2]);
            let [from, to] = m[1] === '*' ? [low, high] : m[1].split('-').map(Number);
            if (to === undefined) to = m[2] === undefined ? from : high;
            if (step < 1 || from < low || to > high || from > to) return undefined;
            for (let v = from; v <= to; v += step) set.add(n === 4 && v === 7 ? 0 : v);
        }
        sets.push(set);
    }
    const [minute, hour, day, month, weekday] = sets;
    const anyDay = parts[2] === '*'; const anyWeekday = parts[4] === '*';
    return (date) => minute.has(date.getMinutes()) && hour.has(date.getHours()) && month.has(date.getMonth() + 1)
        && (anyDay && anyWeekday ? true : anyDay ? weekday.has(date.getDay()) : anyWeekday ? day.has(date.getDate()) : day.has(date.getDate()) || weekday.has(date.getDay()));
}
const PANE = `=${SESSION}:`;
const HOLD_STEP_MS = 1000;
const HOLD_MAX_MS = 5 * 60_000;
/* No key for this long: the terminal's line is taken as free (a person pausing mid-word does not lose it). */
const QUIET_MS = 3000;
/* What a screen sends by itself: mouse reports (SGR and X10), focus in and out, the terminal's own answers. */
// eslint-disable-next-line no-control-regex
const NOT_KEYS = /\x1b\[<\d+;\d+;\d+[Mm]|\x1b\[M[\s\S]{3}|\x1b\[[IO]|\x1b\[\??[>=]?[\d;]*c|\x1b\[\d+;\d+R|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g;

/* WHO IS TYPING IN A TERMINAL, from what screens send (bridge.mjs onTyped).
   Busy: a key in the last seconds, or a line begun and not yet sent
   (Enter, Ctrl-C, Ctrl-U end it) -- held so for a few minutes at most. */
export class TypingWatch {
    #at = new Map(); #now;
    constructor({ now = () => Date.now(), quietMs = QUIET_MS, openMs = HOLD_MAX_MS } = {}) { this.#now = now; this.quietMs = quietMs; this.openMs = openMs; }
    /* A click or a scroll in the terminal is not typing (19-12, #644: its mouse report, "ESC[<0;56;20M", was taken for a
       line begun, and held the server's lines for five minutes). Nor a focus report or an answer of the terminal. */
    typed(name, data) {
        const keys = String(data ?? '').replace(NOT_KEYS, '');
        if (keys === '') return;
        this.#at.set(name, { at: this.#now(), open: !/[\r\n\x03\x15]$/.test(keys) });
    }
    busy(name) {
        const t = this.#at.get(name); if (!t) return false;
        const since = this.#now() - t.at;
        return since < this.quietMs || (t.open && since < this.openMs);
    }
}
/* How new commits are named among what arrived. */
export const COMMITS = 'new commits';

// eslint-disable-next-line no-control-regex
const NOT_TYPED = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/gu;
export const cleanMessage = (raw) => String(raw ?? '').replace(/[\r\n\t]+/gu, ' ').replace(NOT_TYPED, '').trim().slice(0, MESSAGE_MAX);
/* A file name, as it may be typed: plain characters, bounded. */
export const plainName = (name) => String(name).replace(/[^A-Za-z0-9._/@+%~ -]/gu, '?').slice(0, 80);
export function withFiles(message, files) {
    const named = files.slice(0, FILES_NAMED).map(plainName).join(', ') + (files.length > FILES_NAMED ? ` and ${files.length - FILES_NAMED} more` : '');
    return message.includes('{files}') ? message.replaceAll('{files}', named) : message;
}

/* What a folder holds: path -> "size:date". Hidden names are left out (a
   repository's own .git changes all the time), links are not followed. */
export function look(root) {
    const found = new Map();
    const walk = (dir, under, depth) => {
        let names;
        try { names = readdirSync(dir); } catch { return; }
        for (const name of names.sort()) {
            if (name.startsWith('.') || found.size >= SCAN_MAX) continue;
            let info;
            try { info = lstatSync(`${dir}/${name}`); } catch { continue; }
            const path = under ? `${under}/${name}` : name;
            if (info.isDirectory()) { if (depth < SCAN_DEPTH) walk(`${dir}/${name}`, path, depth + 1); } else if (info.isFile()) found.set(path, `${info.size}:${Math.floor(info.mtimeMs)}`);
        }
    };
    walk(root, '', 0);
    return found;
}

/* So many characters of a wake-up's line are repeated in its chat. */
const FIRED_SHOWN = 120;
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export class Wakeups {
    #store; #vms; #conversations; #resources; #warm; #now; #fired; #docket; #typing; #pause; #log; #held = new Map(); #beforeSend; #busy = false; #looked = new Map(); #arrivalEveryMs;

    /* `warm(name)`: opens the terminal of a machine that runs, if it is not open.
       `fired(name, { text, item })`: a wake-up was typed (its chat says so: Talk.event). */
    /* `docket`: { on(name), post(name, {kind, text, data}) } (dockets.mjs), or none: typed always. */
    /* `typing(name)`: someone is typing in its terminal from a screen (see TypingWatch): a line is held until it is free. */
    constructor({ store, vms, conversations, resources, warm = async () => {}, now = () => new Date(), fired = () => {}, docket = null, typing = () => false, beforeSend = null, pause = (ms) => new Promise((ok) => setTimeout(ok, ms)), arrivalEveryMs = ARRIVAL_EVERY_MS, log = (line) => console.log(line) }) {
        this.#arrivalEveryMs = arrivalEveryMs;
        this.#store = store; this.#vms = vms; this.#conversations = conversations; this.#resources = resources; this.#warm = warm; this.#now = now; this.#fired = fired; this.#docket = docket;
        this.#typing = typing; this.#beforeSend = beforeSend; this.#pause = pause; this.#log = log;
    }
    /* Where its chat is on, posted to its docket (told at its next tick); else typed. Resolves with what to say of it, and whether it went. */
    async #deliver(name, item, text) {
        if (this.#docket?.on(name)) {
            try { this.#docket.post(name, { kind: item.kind, text, data: { wakeup: item.id } }); return { ok: true, what: `Posted to its docket: ${text}` }; } catch { /* its folder: typed instead */ }
        }
        const typed = await this.#type(name, text).catch(() => false);
        return { ok: typed, what: typed ? `Typed: ${text}` : 'Could not be typed: is its tool running?' };
    }
    /* What its chat says of a wake-up that was typed: the line, cut short. Never stops a wake-up. */
    #said(name, item, line, posted = false) {
        const shown = line.length > FIRED_SHOWN ? `${line.slice(0, FIRED_SHOWN - 3)}...` : line;
        try { this.#fired(name, { text: `Wake-up "${shown}" ${posted ? 'posted to its docket' : 'typed'}.`, item: { id: item.id, kind: item.kind } }); } catch { /* as said */ }
    }

    /* Its docket, for its owner: the tool's reminders and the newest events (dockets.mjs). */
    docketOf(name) { this.#known(name); return this.#docket?.of(name) ?? { on: false, plans: [], events: [] }; }
    /* The owner takes back a reminder the tool set itself. */
    cancelReminder(name, plan) {
        this.#known(name);
        if (!this.#docket?.on(name)) throw new Refusal(409, 'Its chat is off: it has no docket.');
        if (typeof plan !== 'string' || !this.#docket.cancel(name, plan)) throw new Refusal(404, 'No such reminder.');
        return this.docketOf(name);
    }

    #record(name) { return this.#store.get(name) ?? { name, perHour: DEFAULT_PER_HOUR, sent: [], items: [] }; }
    of(name) { const r = this.#record(name); return { perHour: r.perHour, items: r.items.map(({ token, ...i }) => ({ ...i })), sentThisHour: this.#recent(r).length }; }
    #recent(r) { const hourAgo = this.#now().getTime() - 3_600_000; return (r.sent ?? []).filter((at) => new Date(at).getTime() > hourAgo); }

    #known(name) { if (!isConversationName(name) || !this.#conversations.list().some((c) => c.name === name)) throw new Refusal(404, 'No such conversation.'); }

    /* `perHour`: wake-ups an hour at most, for the whole conversation; 0 is no cap. */
    setLimit(name, perHour) {
        this.#known(name);
        const n = Number(perHour);
        if (!Number.isInteger(n) || n < 0 || n > 100_000) throw new Refusal(400, 'The cap is a whole number of wake-ups an hour; 0 is no cap.');
        this.#store.put({ ...this.#record(name), perHour: n });
        return this.of(name);
    }

    add(name, { kind, resource, onlyNew, minutes, at, message, quiet, line }) {
        this.#known(name);
        const r = this.#record(name);
        if (r.items.length >= ITEMS_MAX) throw new Refusal(400, `A conversation has at most ${ITEMS_MAX} wake-ups.`);
        if (!KINDS.includes(kind)) throw new Refusal(400, 'A wake-up is an arrival, a cron line, or a call from outside.');
        const text = cleanMessage(message);
        if (text === '') throw new Refusal(400, 'Write what is typed to the tool when it is woken.');
        let once;
        const item = { id: randomUUID(), kind, on: true, message: text, made: this.#now().toISOString(), last: null };
        if (kind === 'arrival') {
            if (!this.#resources.of(name).some((x) => x.name === resource)) throw new Refusal(400, 'Choose a folder, a repository or a mailbox attached to this conversation.');
            const calm = quiet === undefined || quiet === '' ? DEFAULT_QUIET_SECONDS : Number(quiet);
            if (!Number.isInteger(calm) || calm < 0 || calm > QUIET_MAX_SECONDS) throw new Refusal(400, 'How many seconds must it stay still? A whole number, an hour at most.');
            item.resource = resource; item.onlyNew = onlyNew !== false; item.quiet = calm;
        } else if (kind === 'every') {
            const n = Number(minutes);
            if (!Number.isInteger(n) || n < 1 || n > 60 * 24 * 31) throw new Refusal(400, 'Every how many minutes? A whole number, 1 at least.');
            item.minutes = n; item.fired = item.made;
        } else if (kind === 'call') {
            once = randomBytes(24).toString('hex');
            item.token = fingerprintOf(once);
        } else if (kind === 'cron') {
            const written = String(line ?? '').trim().replace(/\s+/g, ' ');
            if (!cron(written)) throw new Refusal(400, 'A cron line has five fields: minute hour day month weekday. For example: 30 7 * * 1-5');
            item.line = written; item.fired = item.made;
        } else {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(at))) throw new Refusal(400, 'At what time? Written like 07:30.');
            item.at = at; item.fired = item.made;
        }
        this.#store.put({ ...r, items: [...r.items, item] });
        /* `address`: said once, now, and never again. */
        return once ? { ...this.of(name), address: `${CALL_PATH}${once}` } : this.of(name);
    }

    /* A COPY'S WAKE-UPS (15-11, asked when it is copied): its original's, each its own again (a new id, its clock
       counted from now); a call from outside is not -- its address is the original's, said once and never again. */
    copyTo(from, to) {
        this.#known(from); this.#known(to);
        const was = this.#record(from);
        const now = this.#now().toISOString();
        const items = was.items.filter((i) => i.kind !== 'call').map(({ last, ...i }) => ({ ...i, id: randomUUID(), made: now, last: null, ...(i.fired !== undefined ? { fired: now } : {}) }));
        const r = this.#record(to);
        this.#store.put({ ...r, perHour: was.perHour, items: [...r.items, ...items].slice(0, ITEMS_MAX) });
        return this.of(to);
    }

    /* A WHOLE EXPORT'S WAKE-UPS (15-11): what each is, never its id, its clock or a call from outside (its address
       is the original's). Given again on its import when asked, each through add(): checked as one written here;
       one that is not (its folder not attached here) is left out. -> how many */
    exportOf(name) {
        const r = this.#record(name);
        return { perHour: r.perHour, items: r.items.filter((i) => i.kind !== 'call').map(({ kind, on, message, resource, onlyNew, quiet, minutes, at, line }) => ({ kind, on, message, resource, onlyNew, quiet, minutes, at, line })) };
    }
    importTo(name, given) {
        let n = 0;
        try { if (given?.perHour !== undefined) this.setLimit(name, given.perHour); } catch { /* not a cap */ }
        for (const i of (Array.isArray(given?.items) ? given.items : []).slice(0, ITEMS_MAX)) {
            if (!i || typeof i !== 'object' || i.kind === 'call') continue;
            try {
                const made = this.add(name, i).items.at(-1);
                if (i.on === false) this.turn(name, made.id, false);
                n++;
            } catch { /* not one this conversation can have */ }
        }
        return n;
    }

    #change(name, id, change) {
        this.#known(name);
        const r = this.#record(name);
        if (!r.items.some((i) => i.id === id)) throw new Refusal(404, 'No such wake-up.');
        this.#held.delete(`${name}/${id}`);
        this.#store.put({ ...r, items: change(r.items) });
        return this.of(name);
    }
    /* Turned on again, it starts from now: what happened meanwhile wakes nobody. */
    turn(name, id, on) { return this.#change(name, id, (items) => items.map((i) => (i.id === id ? { ...i, on: on === true, ...(i.kind === 'arrival' ? {} : { fired: this.#now().toISOString() }) } : i))); }
    remove(name, id) { return this.#change(name, id, (items) => items.filter((i) => i.id !== id)); }
    forget(name) { this.#store.remove(name); for (const key of [...this.#held.keys()]) if (key.startsWith(`${name}/`)) this.#held.delete(key); }

    /* Is it time? Resolves with the message to type, or undefined. */
    #due(name, item) {
        const now = this.#now();
        if (item.kind === 'call') return undefined;
        if (item.kind === 'every') return now.getTime() - new Date(item.fired).getTime() >= item.minutes * 60_000 ? item.message : undefined;
        if (item.kind === 'cron') {
            /* Once in the minute it names; a minute that was missed is not caught up. */
            const minuteOf = (d) => Math.floor(d.getTime() / 60_000);
            return cron(item.line)?.(now) && minuteOf(now) !== minuteOf(new Date(item.fired)) ? item.message : undefined;
        }
        if (item.kind === 'daily') {
            const [h, m] = item.at.split(':').map(Number);
            const today = new Date(now); today.setHours(h, m, 0, 0);
            const late = now.getTime() - today.getTime();
            if (late < 0 || late > LATE_MS) return undefined;
            return new Date(item.fired).getTime() < today.getTime() ? item.message : undefined;
        }
        /* An arrival. The folder must still be attached: what was taken back wakes nobody. */
        if (!this.#resources.of(name).some((x) => x.name === item.resource)) return undefined;
        const key = `${name}/${item.id}`;
        const lookedAt = this.#looked.get(key) ?? 0;
        if (this.#now().getTime() - lookedAt < this.#arrivalEveryMs) return undefined;
        this.#looked.set(key, this.#now().getTime());
        const seen = look(this.#resources.folder(item.resource));
        /* A repository: a commit is an arrival too. Only the date and size of
           its journal are looked at; git is never run here. */
        if (this.#resources.get(item.resource)?.type === 'git') {
            try { const j = lstatSync(`${this.#resources.folder(item.resource)}/.git/logs/HEAD`); if (j.isFile()) seen.set(COMMITS, `${j.size}:${Math.floor(j.mtimeMs)}`); } catch { /* no commit yet */ }
        }
        const held = this.#held.get(key);
        const when = this.#now().getTime();
        if (!held) { this.#held.set(key, { base: seen, last: seen, moved: when }); return undefined; }
        const arrived = [...seen.keys()].filter((path) => !held.base.has(path) || ((!item.onlyNew || path === COMMITS) && held.base.get(path) !== seen.get(path)));
        /* Still being written: wait until two looks in a row find the same
           thing, and until nothing has moved for as long as the owner said. */
        const still = seen.size === held.last.size && [...seen].every(([path, mark]) => held.last.get(path) === mark);
        held.last = seen;
        if (!still) held.moved = when;
        if (arrived.length === 0) { held.base = seen; return undefined; }
        if (!still || when - held.moved < (item.quiet ?? DEFAULT_QUIET_SECONDS) * 1000) return undefined;
        held.base = seen;
        return withFiles(item.message, arrived);
    }

    /* Typed into a command being typed, both were broken (seen 24-10): wait for the line to be free, a while at most.
       Past HOLD_MAX_MS it is typed anyway (never dropped), and said in the log. Resolves with whether it was free. */
    async #free(name, start = this.#now().getTime()) {
        while (this.#typing(name)) {
            if (this.#now().getTime() - start >= HOLD_MAX_MS) { this.#log(`${name}: someone has been typing for ${Math.round(HOLD_MAX_MS / 60_000)} min: a line of the server typed anyway`); return false; }
            await this.#pause(HOLD_STEP_MS);
        }
        return true;
    }

    /* 19-12 (#644, "cd ../resouYou have something to handle...rces/site"): the line was free when looked at, then its
       terminal was opened (warm, seconds) and someone began a line meanwhile. So it is looked at again once the terminal
       is there, just before typing, and the line and its Enter go in one command of tmux: no key falls in between. */
    /* `held(name)`: what holds this line (its tool at its sign-in code prompt), looked at again in its turn, just
       before it is typed (#664: free when asked, the tool came to that prompt while the line waited): held, not typed. */
    async #type(name, text, held = null) {
        const start = this.#now().getTime();
        let free = await this.#free(name, start);
        await this.#warm(name);
        if (free) free = await this.#free(name, start);
        return this.#send(name, text, held, start, !free);
    }
    async #send(name, text, held = null, start = this.#now().getTime(), anyway = false) {
        const keys = ['tmux', '-L', SOCKET, 'send-keys', '-t', PANE, '-l', '--', text, ';', 'send-keys', '-t', PANE, 'Enter'];
        /* In its terminal's turn (typeturn.mjs, #665): never between another line of this server and its Enter; and the keys
           of a person are kept meanwhile and come after it (24-12). Looked at once more inside it, with nothing able to
           come between that look and the hold: a key that reached the terminal since the last look is seen here. */
        const sent = await inTurn(name, async () => {
            if (!anyway && this.#typing(name)) return 'busy';
            if (held && await Promise.resolve(held(name)).catch(() => false)) return false;
            /* (Tests only: the moment between the last look at the line and the key sent, which a loaded machine makes long, #644.) */
            if (this.#beforeSend) await this.#beforeSend(name);
            return (await this.#vms.exec(name, keys, { timeoutMs: 30_000 })).code === 0;
        });
        if (sent !== 'busy') return sent;
        const free = await this.#free(name, start);
        return this.#send(name, text, held, start, !free);
    }

    /* A line from this server itself (a repository that could not be read,
       see gitkeeper.mjs), typed as a wake-up is: only into a conversation
       that is awake, cleaned the same way. Not counted in the owner's cap:
       the server says each such line once. */
    /* One line at a time into a terminal: two said at once were typed into each other, then sent
       as one (two repositories moving together, seen 20-10). */
    #queue = new Map();
    async say(name, text, { held = null } = {}) {
        if (!this.#conversations.awake().includes(name)) return false;
        const before = this.#queue.get(name) ?? Promise.resolve();
        const mine = before.then(() => this.#type(name, cleanMessage(text), held).catch(() => false));
        this.#queue.set(name, mine);
        void mine.finally(() => { if (this.#queue.get(name) === mine) this.#queue.delete(name); });
        return mine;
    }

    /* The address was called. Resolves with 'typed', 'capped', 'asleep',
       'failed', or undefined when the address is nobody's (said as 404, the
       same as any address that does not exist). */
    async call(token, text) {
        if (!TOKEN.test(String(token))) return undefined;
        const print = fingerprintOf(token);
        for (const record of this.#store.all()) {
            const item = record.items.find((i) => i.kind === 'call' && i.on && i.token === print);
            if (!item) continue;
            if (!this.#conversations.awake().includes(record.name)) return 'asleep';
            const said = cleanMessage(text).slice(0, CALL_TEXT_MAX);
            const line = item.message.includes('{text}') ? item.message.replaceAll('{text}', said) : item.message;
            const at = this.#now().toISOString();
            const r = this.#record(record.name);
            const capped = r.perHour > 0 && this.#recent(r).length >= r.perHour;
            const went = capped ? { ok: false, what: `Not sent: ${r.perHour} wake-up(s) this hour already, the cap you set.` } : await this.#deliver(record.name, item, line);
            const typed = went.ok; const what = went.what;
            const again = this.#record(record.name);
            this.#store.put({ ...again, sent: typed ? [...this.#recent(again), at] : this.#recent(again), items: again.items.map((i) => (i.id === item.id ? { ...i, last: { at, what: what.slice(0, 300), ok: typed } } : i)) });
            if (typed) this.#said(record.name, item, line, what.startsWith('Posted'));
            return capped ? 'capped' : typed ? 'typed' : 'failed';
        }
        return undefined;
    }

    async tick() {
        if (this.#busy) return;
        this.#busy = true;
        try {
            const awake = new Set(this.#conversations.awake());
            for (const record of this.#store.all()) {
                /* Someone typing there: its wake-ups wait for the next tick, the others go on. */
                if (!awake.has(record.name) || (this.#typing(record.name) && !this.#docket?.on(record.name))) continue;
                for (const item of record.items.filter((i) => i.on)) {
                    let text;
                    try { text = this.#due(record.name, item); } catch { text = undefined; }
                    if (text === undefined) continue;
                    const r = this.#record(record.name);
                    const at = this.#now().toISOString();
                    const capped = r.perHour > 0 && this.#recent(r).length >= r.perHour;
                    const went = capped ? { ok: false, what: `Not sent: ${r.perHour} wake-up(s) this hour already, the cap you set.` } : await this.#deliver(record.name, item, text);
                    const typed = went.ok; const what = went.what;
                    const again = this.#record(record.name);
                    this.#store.put({ ...again, sent: typed ? [...this.#recent(again), at] : this.#recent(again), items: again.items.map((i) => (i.id === item.id ? { ...i, last: { at, what: what.slice(0, 300), ok: typed }, ...(i.kind === 'arrival' ? {} : { fired: at }) } : i)) });
                    if (typed) this.#said(record.name, item, text, what.startsWith('Posted'));
                }
            }
        } finally { this.#busy = false; }
    }

    start(everyMs = TICK_MS) {
        const timer = setInterval(() => { void this.tick(); }, everyMs);
        timer.unref?.();
        return timer;
    }
}
