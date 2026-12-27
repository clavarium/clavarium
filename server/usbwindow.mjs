/* THE USB AUTHORIZATION WINDOW (27-12, the owner's rule « after an authorization, never ask again »): one tap, for a time
 * the person chooses (15 min by default, 1 h, or until stopped -- an administrator's), during which what the AI asks of the
 * box's cable is served with no card: its journal, its restart, its Wi-Fi, its writing, its talk.
 *
 * It is the person's own gesture, kept: a request is still decided by its owner (access.mjs, the one gate) -- the window only
 * lets the page say yes for them while it is on, and only for the verbs of the box's cable. Outside it (never opened, ended,
 * stopped) nothing changes: a card, as before. Kept in memory (a restart ends it), per person; the writings made inside it are
 * journaled (who, what, which box, which program and image) so the person can see what was done in their name. */
import { appendFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

/* The verbs of the cable (Tether's device connector): what a window may say yes to. */
export const WINDOW_VERBS = Object.freeze(['device.log', 'device.restart', 'device.wifi', 'device.flash', 'device.talk']);
export const DURATIONS = Object.freeze([15, 60]);   /* minutes; 0 = until stopped (administrators) */
export const DEFAULT_MINUTES = 15;
const KEEP = 200;

export class UsbWindow {
    #open = new Map();   /* who -> { until (ms, Infinity when until stopped), minutes, at } */
    #now; #file; #lines = null;
    constructor({ file = '', now = () => Date.now() } = {}) { this.#file = file; this.#now = now; }

    /* Open the window for `who`: `minutes` is 15 or 60, or 0 for until stopped (`admin` only). Throws a message when refused. */
    start(who, minutes = DEFAULT_MINUTES, { admin = false } = {}) {
        const m = Number(minutes);
        if (m === 0) { if (!admin) throw Object.assign(new Error('« Until stopped » is for administrators.'), { status: 403 }); }
        else if (!DURATIONS.includes(m)) throw Object.assign(new Error('Choose 15 minutes or 1 hour.'), { status: 400 });
        const at = this.#now();
        this.#open.set(String(who), { until: m === 0 ? Infinity : at + m * 60_000, minutes: m, at });
        this.#add({ at: new Date(at).toISOString(), who: String(who), what: 'start', minutes: m });
        return this.state(who);
    }
    stop(who) {
        const had = this.covers(who);
        this.#open.delete(String(who));
        if (had) this.#add({ at: new Date(this.#now()).toISOString(), who: String(who), what: 'stop' });
        return this.state(who);
    }
    /* Is `who` inside a window now? An ended one is let go on the way. */
    covers(who) {
        const w = this.#open.get(String(who));
        if (!w) return false;
        if (this.#now() >= w.until) { this.#open.delete(String(who)); this.#add({ at: new Date(this.#now()).toISOString(), who: String(who), what: 'end' }); return false; }
        return true;
    }
    state(who) {
        if (!this.covers(who)) return { active: false };
        const w = this.#open.get(String(who));
        return { active: true, minutes: w.minutes, untilStopped: w.until === Infinity, ...(w.until === Infinity ? {} : { until: new Date(w.until).toISOString(), left: Math.max(0, Math.ceil((w.until - this.#now()) / 1000)) }) };
    }
    /* A thing done inside the window (a journal read, a writing): said by the page or the server; refused outside it. */
    record(who, entry) {
        if (!this.covers(who)) throw Object.assign(new Error('No USB authorization is on.'), { status: 403 });
        const clean = {};
        for (const k of ['what', 'box', 'program', 'sha', 'verb', 'conversation']) if (entry?.[k] !== undefined) clean[k] = String(entry[k]).slice(0, 200);
        const line = { at: new Date(this.#now()).toISOString(), who: String(who), ...clean };
        this.#add(line);
        return line;
    }
    /* What was done in `who`'s name, newest first. */
    audit(who, n = 20) { return this.#load().filter((l) => l.who === String(who)).slice(-n).reverse(); }

    #load() {
        if (this.#lines) return this.#lines;
        this.#lines = [];
        try { if (this.#file && existsSync(this.#file)) this.#lines = readFileSync(this.#file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).slice(-KEEP); } catch { /* none yet */ }
        return this.#lines;
    }
    #add(line) {
        const all = this.#load(); all.push(line); if (all.length > KEEP * 2) all.splice(0, all.length - KEEP);
        if (!this.#file) return;
        try { mkdirSync(dirname(this.#file), { recursive: true }); appendFileSync(this.#file, `${JSON.stringify(line)}\n`); } catch { /* the journal is a trace, never a reason to refuse */ }
    }
}
