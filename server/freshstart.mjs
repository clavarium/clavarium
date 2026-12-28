/* A FRESH START (18-12, the owner's ask): an AI whose session never ends keeps one log that only grows, and
 * no retention rule may touch the session in use. So its AI may ask to be restarted INTO A NEW SESSION, its
 * last one not taken up (`docket restart --fresh`: Docket's restart request, read by dockets.mjs; the older
 * `touch /work/.parley/restart-asked` stays a plain restart). Before asking, it saves in its own memory what it carries over; its chat and its cards stay.
 * The old session's log then ages out through the history settings.
 *
 * HOW ITS TOOL STARTS FRESH is its launcher's business (config/launch/start-agent.sh, CLAVARIUM_START): the core
 * only says the mode of one start (conversations.mjs restartTool { fresh }).
 *
 * ONCE A WEEK, its AI is reminded (through its docket, as every event the server gives it), at a quiet hour:
 * Sunday between 03:00 and 05:00 of this server's time, each conversation at its own minute (one after the
 * other on a small server). Never forced: its AI decides, and lets it be while work runs. Its owner turns it
 * off in its settings (Machine). A week its machine slept through its time is skipped, never told late. */
import { say } from './linewords.mjs';
import { createHash } from 'node:crypto';

export const COMMAND = 'docket restart --fresh';
export const HANDOFF = '/work/handoff.md';
/* What its AI is told once a week. */
export const WEEKLY_TEXT = `Weekly tidy-up: if nothing is running, save what you need in your memory, write a handoff for your next session (what you were doing, open threads, which files to read first) in ${HANDOFF}, then ask for a fresh start: ${COMMAND} --handoff ${HANDOFF}. It worked when the first event of your next session says "Fresh session". Your old session log will then be archived and cleaned by the retention settings. Work in progress? Skip it this week: mark this done.`;
/* What the new session is told first, in one event (Docket keeps 500 characters; its note, 200 at most, and its file,
   160, fit whole): what the last one left, word for word, then where to look. Starts with the words the AI checks. */
export function freshText({ note = '', handoff = '' } = {}) {
    const left = String(note ?? '').replace(/\s+/g, ' ').trim();
    const file = String(handoff ?? '').trim();
    return `Fresh session.${left ? ` Your previous session left this: "${left}"` : ' The last one was not taken up.'} Read ${file ? `${file} first, then ` : ''}your memory index, parley read --last 100, docket.`;
}
/* Said in its chat. */
export const FRESH_SAID = say('line-fresh');

export const EVERY_MS = 5 * 60_000;
const START_HOUR = 3;
const SPREAD_MIN = 120;
const WINDOW_MS = 60 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;

/* Its minute within the quiet hours: always the same for one name. */
export function slotMinute(name) {
    return createHash('sha256').update(String(name)).digest().readUInt16BE(0) % SPREAD_MIN;
}

/* Its time this week (the Sunday of `now`'s week, or of the one before when `now` is a Sunday before it), local. */
export function slotOf(name, now) {
    const d = new Date(now);
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay(), START_HOUR, 0, 0, 0);
    at.setMinutes(slotMinute(name));
    return at.getTime();
}

/* Is it told now? Within an hour of its time, and not told in the last six days. */
export function due(name, now, lastAt = null) {
    const slot = slotOf(name, now);
    if (now < slot || now >= slot + WINDOW_MS) return false;
    return !(typeof lastAt === 'number' && now - lastAt < WEEK_MS - WINDOW_MS * 24);
}

export class WeeklyFresh {
    #list; #on; #awake; #docketOn; #post; #store; #now;

    /* `list()`: the conversations ({ name, ai, weeklyFresh, resumes }); `awake()`: names whose machine runs;
       `docketOn(name)`; `post(name, event)`: its docket; `store`: { get(), set(v) } when each was told. */
    constructor({ list, awake, docketOn, post, store, now = Date.now }) {
        this.#list = list; this.#awake = awake; this.#docketOn = docketOn; this.#post = post; this.#store = store; this.#now = now;
    }

    /* One look: those due told. -> their names. */
    tick() {
        const now = this.#now();
        const awake = new Set(this.#awake());
        const told = { ...(this.#store.get() ?? {}) };
        const done = [];
        for (const c of this.#list()) {
            if (!c?.ai || !c.resumes || c.weeklyFresh === false || !awake.has(c.name)) continue;
            if (!due(c.name, now, told[c.name] ?? null)) continue;
            try { if (!this.#docketOn(c.name)) continue; this.#post(c.name, { kind: 'weekly-tidy', text: WEEKLY_TEXT }); } catch { continue; }
            told[c.name] = now;
            done.push(c.name);
        }
        if (done.length) this.#store.set(told);
        return done;
    }
}
