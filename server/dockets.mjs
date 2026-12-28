/* DOCKET, AS CLAVARIUM USES IT (clavarium-docket, a project of its own, an npm
 * dependency installed in every machine as Parley is: toolbox.mjs).
 *
 * WHAT WAKES A TOOL IS AN EVENT IT ACKNOWLEDGES, where its chat is on: a
 * wake-up (wakeups.mjs) posts one to its docket instead of typing its line,
 * and one line is typed instead -- WAKE, 'You have something to handle: run
 * "docket".' The tool lists what waits, does it, and says done or failed.
 * Where the chat is off, a wake-up types its line as before.
 *
 * NOTHING IS LOST: an event not acknowledged is told again, when the tool is
 * idle (its pulse, Parley's, says it is not in a turn), every AGAIN_MS, at
 * most TOLD_MAX times; then its chat says it was not handled.
 *
 * THE TOOL'S OWN REMINDERS (docket remind --at/--in/--cron) are turned into
 * events here (tick), and told the same way. Its owner sees them in the
 * conversation's settings, and may take one back.
 *
 * AN API KEY (apikeys.mjs) given the conversation to talk may set it one too,
 * as the tool does (remind): its chat says which key set it.
 *
 * ITS CHAT SAYS what was handled, what failed (and why: the owner is alerted)
 * and what was never handled; a reminder the tool set is a trace.
 *
 * The folder is the work folder's .docket, beside .parley: the tool writes
 * there, so nothing in it is trusted (the library bounds and cleans it).
 */
import { say as lineSay } from './linewords.mjs';
import { mkdirSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Docket, WAKE } from 'clavarium-docket/host';
import { verbs } from 'clavarium-docket/server';

export { WAKE };
export const FOLDER = '.docket';

/* A COPY'S REMINDERS (15-11, asked when it is copied): the reminders its original's tool set (plans.jsonl in its
   docket folder), those still to come -- a repeating one, or one due later -- written in the copy's; one taken
   back, or past, is not. Its events and their answers stay the original's. -> how many. */
export function copyPlans(fromWork, toWork, now = Date.now()) {
    const lines = (file) => { try { return readFileSync(join(fromWork, FOLDER, file), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
    const off = new Set(lines('plans-off.jsonl').map((o) => o.plan));
    const kept = lines('plans.jsonl').filter((p) => p.kind === 'plan' && !off.has(p.id) && (p.cron || (p.due && Date.parse(p.due) > now)));
    if (!kept.length) return 0;
    mkdirSync(join(toWork, FOLDER), { recursive: true });
    let zone = null; try { zone = readFileSync(join(fromWork, FOLDER, 'zone'), 'utf8'); } catch { /* none */ }
    if (zone !== null) writeFileSync(join(toWork, FOLDER, 'zone'), zone);
    writeFileSync(join(toWork, FOLDER, 'plans.jsonl'), kept.map((p) => JSON.stringify(p)).join('\n') + '\n', { flag: 'a' });
    return kept.length;
}
export const TICK_MS = 5000;
/* An event not acknowledged is told again after this long, the tool idle... */
export const AGAIN_MS = 30 * 60_000;
/* ...this many times at most (the first included); then its chat says so. */
export const TOLD_MAX = 3;

/* AN ANSWER NEVER SHOWN (15-11, #362): the note of a sign-in a companion did for another conversation is
   the code it read (signinhelp.mjs) -- typed into that tool, never said in a chat nor shown to the owner. */
const SECRET_KINDS = new Set(['signin-help']);
const hidden = (event) => SECRET_KINDS.has(event?.kind);
const HIDDEN = '(not shown)';
/* One line in the chat: what was handled, cut short; the docket keeps it whole. */
const cut = (text, max) => { const s = String(text ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };

export class Dockets {
    #resources; #store; #say; #event; #alert; #idle; #awake; #chatOn; #now; #every; #zone; #acked;
    #listening = new Map(); #zoned = new Set(); #busy = false; #stopped = false;
    /* The reminders a key set: plan id -> its name, for the line its chat shows. */
    #setBy = new Map();

    /* `say(name, line)`: types one line into its terminal (true when typed). `event(name, line)`: a line
       in its chat (Talk.event). `alert({title, body, url})`: the owner's devices. `idle(name)`: not in a
       turn (its pulse). `awake()`: the conversations whose machine runs. `chatOn(name)`. `now()`: ms. */
    /* `zone`: the time zone the tool's times are read in -- this server's, as its wake-ups' (a machine runs in UTC). */
    /* `acked(name, e)`: told of every answer of its tool, { event, ack } (signinhelp.mjs reads its own kind). */
    constructor({ store, resources, say, event = () => {}, alert = () => {}, idle = () => true, awake = () => [], chatOn = () => false, now = () => Date.now(), listenEveryMs = 2000,
        zone = Intl.DateTimeFormat().resolvedOptions().timeZone, acked = () => {} }) {
        this.#acked = acked; this.#zone = zone; this.#store = store; this.#resources = resources; this.#say = say; this.#event = event; this.#alert = alert; this.#idle = idle; this.#awake = awake; this.#chatOn = chatOn; this.#now = now; this.#every = listenEveryMs;
    }

    #dir(name) { return `${this.#resources.workFolder(name)}/${FOLDER}`; }
    /* Its folder, made when missing; refused when it is anything but a folder of its own (the tool may have put a link there). */
    #ready(name) {
        const dir = this.#dir(name);
        const info = lstatSync(dir, { throwIfNoEntry: false });
        if (info === undefined) mkdirSync(dir);
        else if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`${FOLDER} in its work folder is not a folder of its own`);
        return dir;
    }
    #docket(name) {
        const d = new Docket(this.#ready(name), { now: this.#now, on: (e) => this.#heard(name, e) });
        if (!this.#zoned.has(name)) { try { d.zone(this.#zone); } catch { /* not a zone: the machine's */ } this.#zoned.add(name); }
        return d;
    }
    #line(name, line) { try { this.#event(name, line); } catch { /* its chat may be off */ } }

    /* ITS TOOL ASKS TO BE RESTARTED (18-12, `docket restart [--fresh]`): { mode: 'resume'|'fresh', note?, handoff? }, or null.
       Its folder is never made for it. */
    #own(name) { const dir = this.#dir(name); const info = lstatSync(dir, { throwIfNoEntry: false }); return info?.isDirectory() && !info.isSymbolicLink() ? dir : null; }
    restartRequest(name) {
        if (!this.on(name)) return null;
        try { const dir = this.#own(name); const d = dir && new Docket(dir); return d ? d.restartAsked() : null; } catch { return null; }
    }
    restartTaken(name) { try { const dir = this.#own(name); if (dir) new Docket(dir).restartTaken(); } catch { /* gone already */ } }

    /* Does a wake-up of this conversation go through its docket? */
    on(name) { return this.#chatOn(name) === true; }

    /* A wake-up: posted, and told at the next tick. Resolves with the event. */
    post(name, { kind, text, data }) {
        const event = this.#docket(name).post({ from: 'clavarium', kind, text, data });
        this.#listen(name);
        return event;
    }

    /* For the owner: the tool's reminders (each with when it is next due, or taken back) and the newest events. */
    of(name) {
        if (!this.on(name)) return { on: false, plans: [], events: [] };
        let s;
        try { s = this.#docket(name).read(); } catch { return { on: true, plans: [], events: [] }; }
        const told = this.#store.get(name)?.told ?? {};
        return {
            on: true,
            plans: s.plans.filter((p) => !p.off && p.next !== null && !(p.due !== undefined && s.events.some((e) => e.plan === p.id))).map((p) => ({ id: p.id, text: p.text, cron: p.cron ?? null, next: new Date(p.next).toISOString(), tz: p.tz })),
            events: s.events.slice(-20).reverse().map((e) => ({ id: e.id, at: e.at, from: e.from, kind: e.kind, text: e.text, state: e.state, ...(e.ack ? { note: hidden(e) ? HIDDEN : e.ack.note } : {}), told: told[e.id]?.count ?? 0 })),
            waiting: s.waiting,
        };
    }
    /* AN API KEY sets a reminder, as the tool would (Docket's own rules: one of `at` or `cron`, ahead, within a year).
       `by`: its signature ({ name }). Returns the plan: { id, text, cron, next }; throws a RangeError-like Error when not. */
    remind(name, { at, cron, text }, by = null) {
        if (!this.on(name)) throw new Error('Its chat is off: it has no docket.');
        const d = this.#docket(name);
        const before = new Set(d.read().plans.map((p) => p.id));
        this.#listen(name);
        verbs(this.#dir(name), { env: {}, now: this.#now }).remind({ ...(at ? { at } : {}), ...(cron ? { cron } : {}), text });
        const plan = d.read().plans.find((p) => !before.has(p.id));
        if (!plan) throw new Error('The reminder was not set.');
        if (by?.name) this.#setBy.set(plan.id, String(by.name).slice(0, 80));
        return { id: plan.id, text: plan.text, cron: plan.cron ?? null, next: plan.next === null ? null : new Date(plan.next).toISOString() };
    }
    /* The owner takes back a reminder of the tool. */
    cancel(name, plan) {
        const d = this.#docket(name);
        if (!d.read().plans.some((p) => p.id === plan)) return false;
        d.cancel(plan);
        return true;
    }

    #listen(name) { if (!this.#listening.has(name)) { try { this.#listening.set(name, this.#docket(name).listen({ every: this.#every })); } catch { /* not there yet */ } } }
    /* Stopped (the server closing): a tick still under way writes nothing more -- its folder may be gone. */
    stop() { this.#stopped = true; for (const off of this.#listening.values()) off(); this.#listening.clear(); }

    /* What the tool did: said in its chat; a failure alerts its owner. */
    #heard(name, e) {
        if (e.type === 'acked') { try { void Promise.resolve(this.#acked(name, { event: e.event, ack: e.ack })).catch(() => {}); } catch { /* a hook that fails stops nothing */ } }
        if (e.type === 'acked' && e.ack.kind === 'done' && hidden(e.event)) { this.#line(name, { kind: 'docket-done', text: lineSay('line-handled-signin'), topic: lineSay('line-topic-handled'), brief: lineSay('line-topic-signin') }); return; }
        /* In the reader's words (Parley's { k, v, t }, 29-11): its English `t` where a page has no such word. */
        if (e.type === 'acked' && e.ack.kind === 'done') this.#line(name, { kind: 'docket-done', text: e.ack.note ? { k: 'line-docket-done-said', v: { text: cut(e.event.text, 80), said: cut(e.ack.note, 120) }, t: `Handled: ${cut(e.event.text, 80)} -- ${cut(e.ack.note, 120)}` } : { k: 'line-docket-done', v: { text: cut(e.event.text, 80) }, t: `Handled: ${cut(e.event.text, 80)}` }, topic: { k: 'line-topic-docket-done', t: 'Handled' }, brief: e.event.text.slice(0, 60) });
        if (e.type === 'acked' && e.ack.kind === 'failed') {
            this.#line(name, { kind: 'docket-failed', text: { k: 'line-docket-failed', v: { text: e.event.text, said: e.ack.note }, t: `Could not be handled: ${e.event.text} -- ${e.ack.note}` }, tone: 'warn', topic: { k: 'line-topic-docket-failed', t: 'Not handled' } });
            try { this.#alert({ title: `${name}: could not be handled`, body: `${e.event.text}: ${e.ack.note}`, url: `/?c=${name}` }); } catch { /* as said */ }
        }
        if (e.type === 'planned') this.#line(name, { kind: 'docket-reminder', text: lineSay(this.#setBy.has(e.plan.id) ? 'line-reminder-key' : 'line-reminder', { by: this.#setBy.get(e.plan.id), text: cut(e.plan.text, 120), when: `${e.plan.cron ? `"${e.plan.cron}", next ` : ''}${new Date(e.plan.next ?? e.plan.due).toISOString().slice(0, 16).replace('T', ' ')} UTC` }), topic: lineSay('line-topic-reminder') });
    }

    /* Every few seconds: the reminders due posted; what waits told, or told again; what was never handled said. */
    async tick() {
        if (this.#busy || this.#stopped) return;
        this.#busy = true;
        try {
            const now = this.#now();
            for (const name of this.#awake()) {
                if (this.#stopped) return;
                if (!this.on(name)) continue;
                let d;
                try { d = this.#docket(name); } catch { continue; }
                this.#listen(name);
                try { d.tick(now); } catch { /* a folder that cannot be written: nothing posted */ }
                const waiting = d.read().events.filter((e) => e.state === 'waiting');
                const record = this.#store.get(name) ?? { name, told: {} };
                const told = Object.fromEntries(Object.entries(record.told ?? {}).filter(([id]) => waiting.some((e) => e.id === id)));
                const due = waiting.filter((e) => {
                    const t = told[e.id];
                    return !t || (t.count < TOLD_MAX && now - t.at >= AGAIN_MS);
                });
                /* Told again only while it is not in a turn: a busy tool reads its docket when its turn ends. */
                const fresh = due.filter((e) => !told[e.id]);
                if (due.length && (fresh.length || this.#idle(name))) {
                    if (await this.#say(name, WAKE).catch(() => false)) for (const e of due) told[e.id] = { count: (told[e.id]?.count ?? 0) + 1, at: now };
                }
                /* One line per stall (20-11, the owner: a night frozen, 58 lines, one an hour): while one said
                   is still unhandled, the next ones are only counted; once none is left, one line says how many. */
                let grouped = record.grouped ?? 0;
                for (const e of waiting) {
                    const t = told[e.id];
                    if (t && t.count >= TOLD_MAX && !t.said && now - t.at >= AGAIN_MS) {
                        if (waiting.some((o) => told[o.id]?.said === true)) { t.said = 'grouped'; grouped += 1; continue; }
                        this.#line(name, { kind: 'docket-unhandled', text: { k: 'line-docket-unhandled', v: { count: t.count, text: e.text }, t: `Not handled, told ${t.count} times: ${e.text}` }, tone: 'warn', topic: { k: 'line-topic-docket-unhandled', t: 'Not handled' } });
                        t.said = true;
                    }
                }
                if (grouped && !waiting.some((o) => told[o.id]?.said === true)) {
                    this.#line(name, { kind: 'docket-unhandled', text: lineSay('line-more-unhandled', { count: grouped }), tone: 'warn', topic: { k: 'line-topic-docket-unhandled', t: 'Not handled' } });
                    grouped = 0;
                }
                if (this.#stopped) return;
                if (JSON.stringify(told) !== JSON.stringify(record.told ?? {}) || grouped !== (record.grouped ?? 0)) this.#store.put({ ...record, told, grouped });
            }
        } finally { this.#busy = false; }
    }

    start(everyMs = TICK_MS) {
        /* A tick that fails (its file cannot be written) is said in the log, never left to end the server. */
        const timer = setInterval(() => { this.tick().catch((error) => console.error(`dockets: ${error.message}`)); }, everyMs);
        timer.unref?.();
        return timer;
    }
}
