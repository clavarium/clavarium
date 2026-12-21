/* THE MEAL PLANNING (#715, phase 2): « on dîne à 20 h ». A conversation's AI (or the person) gives the hour of the meal and
 * the steps with their length (prepare 10 min, sauce 20, oven 30, pasta 12); this works out BACKWARDS when each step must
 * start so that all end together at the hour (`backward`: oven and pasta side by side), or chains them one after the other
 * ending at the hour (`series`, in the order given). Each step then STARTS BY ITSELF at its hour: a phase 1 timer is made,
 * named for it and labelled with its id (`step`), which rings on the voice box as any timer; the thread and the box say
 * « Maintenant : les pâtes ».
 *
 *   - One planning per conversation, kept in the timers' book (timers.json): the same file, the same restart. The hours
 *     are ABSOLUTE; a server that was down starts, at its first tick, what is due and gives it only what is left of its length.
 *   - A delay moves what has not started and the hour of the meal (`delay`): all of it, or one step lengthened (a running
 *     one has its timer lengthened with it). A timer lengthened by hand (timer_extend) is followed at the next tick.
 *   - A step ends when its timer rings, or when it is said done (`done`, its timer stopped).
 *   - Limits: 20 steps, a day (steps and distance to the meal). Words in the person's language, durations spoken.
 *   - Its clock is the timers' book's (injected there): nothing here sleeps; the tick is the book's.
 */
import { Refusal } from './conversations.mjs';
export { PLAN_TOOLS } from './plantools.mjs';
import { spoken, langOf, normalName, fold, SECONDS_MAX } from './timers.mjs';

export const MAX_STEPS = 20;
export const MAX_AHEAD_MS = SECONDS_MAX * 1000;
/* A finished planning stays this long on the page, then goes. */
export const PLAN_KEEP_MS = 10 * 60_000;
export const MODES = Object.freeze(['backward', 'series']);

/* ---- hours, in the zone of the place (the server's, or the one given) ---- */
function partsIn(ms, zone) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
/* A wall-clock time of the zone, as an instant (twice, for a change of summer time). */
function wallToMs(y, mo, d, h, mi, zone) {
    const wanted = Date.UTC(y, mo - 1, d, h, mi);
    let guess = wanted;
    for (let i = 0; i < 2; i++) { const p = partsIn(guess, zone); guess += wanted - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s); }
    return guess;
}
/* « 20 h », « 19 h 48 », « 8 pm », « 7:48 pm ». */
export function hourWords(ms, lang, zone = '') {
    const { h, mi } = partsIn(ms, zone);
    if (langOf(lang) === 'fr') return mi ? `${h} h ${String(mi).padStart(2, '0')}` : `${h} h`;
    const h12 = h % 12 || 12;
    return `${h12}${mi ? `:${String(mi).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}
/* « 20:05 » for a page's title. */
export const hourClock = (ms, zone = '') => { const { h, mi } = partsIn(ms, zone); return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`; };

/* What a person or an AI writes for an hour: « 20:00 », « 20h », « 20 h 30 », « 8pm », « 8:30 pm », or a date and time
   (« 2026-12-21T20:00 », in the zone of the place unless it carries its own offset). A bare hour already gone is tomorrow's. */
export function parseTarget(text, now, zone = '') {
    const s = String(text ?? '').trim();
    if (!s) throw new Refusal(400, 'target_time: the hour of the meal, like "20:00" (or give minutes_from_now).');
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
        const own = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
        const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s);
        const ms = own ? Date.parse(s.replace(' ', 'T')) : wallToMs(+m[1], +m[2], +m[3], +m[4], +m[5], zone);
        if (!Number.isFinite(ms)) throw new Refusal(400, `target_time: "${s.slice(0, 40)}" is not an hour.`);
        return ms;
    }
    const m = /^(\d{1,2})(?:\s*(?::|h|\.|heures?)\s*(\d{1,2})?)?\s*(am|pm)?$/i.exec(s);
    if (!m) throw new Refusal(400, `target_time: "${s.slice(0, 40)}" is not an hour; write it like "20:00".`);
    let h = Number(m[1]); const mi = m[2] === undefined ? 0 : Number(m[2]);
    const ap = m[3]?.toLowerCase();
    if (ap) { if (h < 1 || h > 12) throw new Refusal(400, 'target_time: with am or pm, an hour from 1 to 12.'); h = (h % 12) + (ap === 'pm' ? 12 : 0); }
    if (h > 23 || mi > 59) throw new Refusal(400, `target_time: "${s.slice(0, 40)}" is not an hour.`);
    const p = partsIn(now, zone);
    let ms = wallToMs(p.y, p.mo, p.d, h, mi, zone);
    if (ms <= now) ms = wallToMs(p.y, p.mo, p.d + 1, h, mi, zone);
    return ms;
}

/* ---- words ---- */
const lower = (n) => (/^\p{Lu}\p{Ll}/u.test(n) ? n[0].toLocaleLowerCase() + n.slice(1) : n);
const PS = {
    fr: {
        togetherHead: (n, hm) => `${n} à ${hm} : tout finit ensemble.`,
        seriesHead: (n, hm) => `${n} à ${hm} : les étapes s'enchaînent.`,
        tooLate: (hm, at) => `Trop tard pour ${hm} : au plus tôt ${at}.`,
        startsAt: (n, hm, d) => `${n} : démarre à ${hm}, ${d}.`,
        startsNow: (n, d) => `${n} : démarre maintenant, ${d}.`,
        autoNote: 'Les minuteurs partent tout seuls.',
        runningStep: (n, d) => `${n} : en cours, il reste ${d}.`,
        doneStep: (n) => `${n} : fait.`,
        shown: (n, hm, delay) => `${n} à ${hm}${delay ? `, retard de ${delay}` : ''}.`,
        none: 'Aucun planning en cours.',
        later: (n, d, hm, neg) => `${n} : ${neg ? 'avance' : 'retard'} de ${d}, repas à ${hm}.`,
        stepLater: (n, d, hm, neg) => `${n} : ${neg ? 'raccourci' : 'prolongé'} de ${d}, repas à ${hm}.`,
        marked: (n) => `${n} : fait.`,
        cancelled: (n) => `Planning « ${n} » annulé.`,
        now: (n) => `Maintenant : ${n}.`,
        blocked: (n) => `${n} : trop de minuteurs, elle attend.`,
        allDone: (n) => `${n} : tout est prêt.`,
        defaultPlan: 'Repas', defaultStep: (k) => `Étape ${k}`,
        existing: (n) => `Un planning « ${n} » est déjà en cours : plan_cancel d'abord.`,
        several: (names) => `Plusieurs étapes correspondent (${names}) : dites laquelle, par son nom ou son numéro.`,
        noStep: 'Aucune étape ne correspond.',
        stepDone: 'Cette étape est déjà faite.',
    },
    en: {
        togetherHead: (n, hm) => `${n} at ${hm}: everything ends together.`,
        seriesHead: (n, hm) => `${n} at ${hm}: the steps follow one another.`,
        tooLate: (hm, at) => `Too late for ${hm}: the earliest is ${at}.`,
        startsAt: (n, hm, d) => `${n}: starts at ${hm}, ${d}.`,
        startsNow: (n, d) => `${n}: starts now, ${d}.`,
        autoNote: 'The timers start by themselves.',
        runningStep: (n, d) => `${n}: running, ${d} left.`,
        doneStep: (n) => `${n}: done.`,
        shown: (n, hm, delay) => `${n} at ${hm}${delay ? `, ${delay} late` : ''}.`,
        none: 'No planning running.',
        later: (n, d, hm, neg) => `${n}: ${neg ? 'ahead by' : 'late by'} ${d}, meal at ${hm}.`,
        stepLater: (n, d, hm, neg) => `${n}: ${neg ? 'shortened' : 'extended'} by ${d}, meal at ${hm}.`,
        marked: (n) => `${n}: done.`,
        cancelled: (n) => `Planning "${n}" cancelled.`,
        now: (n) => `Now: ${n}.`,
        blocked: (n) => `${n}: too many timers, it waits.`,
        allDone: (n) => `${n}: everything is ready.`,
        defaultPlan: 'Meal', defaultStep: (k) => `Step ${k}`,
        existing: (n) => `A planning "${n}" is already running: plan_cancel first.`,
        several: (names) => `Several steps match (${names}): say which, by name or number.`,
        noStep: 'No step matches.',
        stepDone: 'That step is already done.',
    },
};
export const planSay = (lang) => PS[langOf(lang)];

export class Planning {
    #timers; #say; #announce; #zone;

    /* `timers`: the book (its clock, its tick and its file are used). `say(conversation, text)`: one calm line in the thread.
       `announce(conversation, { text, line })`: said aloud on the conversation's voice boxes (once; the thread has the line).
       `zone`: the time zone of the place, for « 20:00 » (the server's by default). */
    constructor(timers, { say = () => {}, announce = async () => {}, zone = '' } = {}) {
        this.#timers = timers; this.#say = say; this.#announce = announce; this.#zone = zone;
        timers.use(this);
    }

    #now() { return this.#timers.now(); }
    #l(conversation) { return langOf(this.#timers.language(conversation)); }
    #plan(conversation) { return this.#timers.planOf(conversation); }
    #live(conversation) { const p = this.#plan(conversation); return p && p.state !== 'done' ? p : null; }
    #save() { this.#timers.keep(); }

    /* ---- reading ---- */
    view(conversation) {
        const p = this.#plan(conversation);
        if (!p) return null;
        const now = this.#now();
        return {
            id: p.id, name: p.name, mode: p.mode, state: p.state, target: p.target, target0: p.target0, delayMs: p.target - p.target0, now,
            clock: hourClock(p.target, this.#zone),
            steps: p.steps.map((s) => {
                const late = s.state !== 'done' && (s.startAt !== s.startAt0 || s.endsAt !== s.endsAt0);
                return { id: s.id, name: s.name, seconds: s.seconds, startAt: s.startAt, endsAt: s.endsAt, state: s.state === 'waiting' && late ? 'late' : s.state, late, shiftMs: s.state === 'done' ? 0 : Math.max(0, s.startAt - s.startAt0),
                    ...(s.state === 'running' ? { remainingMs: Math.max(0, s.endsAt - now) } : {}), ...(s.timerId ? { timerId: s.timerId } : {}) };
            }),
        };
    }
    /* The ids of the timers that belong to a running step: the page draws them as steps, not as tiles. */
    stepTimers(conversation) {
        const p = this.#live(conversation);
        return p ? p.steps.filter((s) => s.state === 'running' && s.timerId).map((s) => s.timerId) : [];
    }

    /* ---- making ---- */
    start(conversation, { name, targetTime, minutesFromNow, steps, mode = 'backward' } = {}) {
        const l = this.#l(conversation); const w = PS[l];
        const old = this.#plan(conversation);
        if (old && old.state !== 'done') throw new Refusal(409, w.existing(old.name));
        if (!MODES.includes(mode)) throw new Refusal(400, 'mode: "backward" (everything ends together at the hour) or "series" (one after the other).');
        if (!Array.isArray(steps) || !steps.length) throw new Refusal(400, 'steps: at least one step, each with a name and seconds.');
        if (steps.length > MAX_STEPS) throw new Refusal(400, `At most ${MAX_STEPS} steps in a planning.`);
        const now = this.#now();
        const list = steps.map((x, i) => {
            const seconds = Math.round(Number(x?.seconds));
            if (!Number.isFinite(seconds) || seconds < 1) throw new Refusal(400, `steps[${i}].seconds: a duration of at least one second.`);
            if (seconds > SECONDS_MAX) throw new Refusal(400, `A step lasts a day at most (${SECONDS_MAX} seconds).`);
            return { id: String(i + 1), name: normalName(x?.name, w.defaultStep(i + 1)), seconds };
        });
        let target;
        if (minutesFromNow !== undefined && minutesFromNow !== null && minutesFromNow !== '') {
            const m = Number(minutesFromNow);
            if (!Number.isFinite(m) || m < 1 || m > 24 * 60) throw new Refusal(400, 'minutes_from_now: from 1 to 1440.');
            target = now + Math.round(m * 60_000);
        } else target = parseTarget(targetTime, now, this.#zone);
        target = Math.round(target / 1000) * 1000;
        if (target - now > MAX_AHEAD_MS) throw new Refusal(400, 'The meal is more than a day away: give an hour within a day.');
        /* The earliest the meal can be: the longest step (together), or all of them (in a row). */
        const need = (mode === 'series' ? list.reduce((a, s) => a + s.seconds, 0) : Math.max(...list.map((s) => s.seconds))) * 1000;
        if (need > MAX_AHEAD_MS) throw new Refusal(400, 'The steps in a row last more than a day.');
        const asked = target;
        let moved = false;
        if (target - need < now) { target = now + need; moved = true; }
        let cursor = target;
        const planned = list.map((s) => ({ ...s }));
        if (mode === 'series') for (let i = planned.length - 1; i >= 0; i--) { planned[i].endsAt = cursor; planned[i].startAt = cursor - planned[i].seconds * 1000; cursor = planned[i].startAt; }
        else for (const s of planned) { s.endsAt = target; s.startAt = target - s.seconds * 1000; }
        const plan = { id: String(now), name: normalName(name, w.defaultPlan), mode, target, target0: target, createdAt: now, state: 'running',
            steps: planned.map((s) => ({ ...s, startAt0: s.startAt, endsAt0: s.endsAt, state: 'waiting' })) };
        this.#timers.setPlan(conversation, plan);
        this.#advance(conversation, plan);
        this.#save();
        return { plan: this.view(conversation), moved, asked };
    }

    /* ---- finding a step: by its id (its number), by its name (any case, no accent, no article, a part of it) ---- */
    #step(conversation, plan, ref) {
        const w = PS[this.#l(conversation)];
        const text = String(ref ?? '').trim();
        const open = plan.steps.filter((s) => s.state !== 'done');
        if (!text) {
            if (open.length === 1) return open[0];
            throw new Refusal(409, w.several(open.map((s) => `${s.name} (${s.id})`).join(', ')));
        }
        const byId = /^\d+$/.test(text) ? plan.steps.find((s) => s.id === text) : undefined;
        if (byId) return byId;
        const key = fold(text);
        const exact = plan.steps.filter((s) => fold(s.name) === key);
        const part = exact.length ? exact : plan.steps.filter((s) => key && (fold(s.name).includes(key) || key.includes(fold(s.name))));
        const live = part.filter((s) => s.state !== 'done');
        const pick = live.length ? live : part;
        if (pick.length === 1) return pick[0];
        if (pick.length > 1) throw new Refusal(409, w.several(pick.map((s) => `${s.name} (${s.id})`).join(', ')));
        throw new Refusal(404, w.noStep);
    }

    /* ---- changing ---- */
    /* `seconds` later (negative: earlier): the whole of what is not done, or one step lengthened. */
    delay(conversation, { seconds, step } = {}) {
        const plan = this.#live(conversation);
        if (!plan) throw new Refusal(404, PS[this.#l(conversation)].none);
        const secs = Math.round(Number(seconds));
        if (!Number.isFinite(secs) || secs === 0) throw new Refusal(400, 'seconds: how much later (a number, not zero; negative for earlier).');
        if (Math.abs(secs) > SECONDS_MAX) throw new Refusal(400, `A delay is a day at most (${SECONDS_MAX} seconds).`);
        const s = step !== undefined && step !== null && step !== '' ? this.#step(conversation, plan, step) : null;
        if (s?.state === 'done') throw new Refusal(409, PS[this.#l(conversation)].stepDone);
        this.#shift(conversation, plan, secs * 1000, s, false);
        this.#advance(conversation, plan);
        this.#save();
        return { plan: this.view(conversation), seconds: secs, step: s?.name ?? '' };
    }
    #shift(conversation, plan, d, s, fromTimer) {
        const now = this.#now();
        if (plan.target + d - now > MAX_AHEAD_MS) throw new Refusal(400, 'The meal would be more than a day away.');
        const moves = (x) => x.state === 'waiting' && x !== s;
        if (!s) {
            const live = plan.steps.filter((x) => x.state !== 'done');
            for (const x of live) {
                if (x.state === 'running' && x.endsAt + d - now < 1000) throw new Refusal(400, 'That leaves less than a second to a running step: mark it done instead.');
            }
            for (const x of live) if (x.state === 'running') this.#timers.extend(conversation, x.timerId, d / 1000);
            for (const x of live) { if (x.state === 'waiting') x.startAt += d; x.endsAt += d; }
        } else {
            if (s.seconds * 1000 + d < 1000) throw new Refusal(400, 'That leaves less than a second to the step.');
            if (s.state === 'running' && !fromTimer) {
                if (s.endsAt + d - now < 1000) throw new Refusal(400, 'That leaves less than a second to the step: mark it done instead.');
                this.#timers.extend(conversation, s.timerId, d / 1000);
            }
            s.endsAt += d; s.seconds += Math.round(d / 1000);
            const at = plan.steps.indexOf(s);
            for (const [i, x] of plan.steps.entries()) {
                if (!moves(x)) continue;
                if (plan.mode === 'series' && i < at) continue;
                x.startAt += d; x.endsAt += d;
            }
        }
        plan.target += d;
    }
    done(conversation, step) {
        const plan = this.#live(conversation);
        if (!plan) throw new Refusal(404, PS[this.#l(conversation)].none);
        const s = this.#step(conversation, plan, step);
        if (s.state === 'done') throw new Refusal(409, PS[this.#l(conversation)].stepDone);
        if (s.state === 'running' && s.timerId) { try { this.#timers.stop(conversation, s.timerId); } catch { /* it already rang or is gone */ } }
        s.state = 'done'; s.doneAt = this.#now();
        this.#advance(conversation, plan);
        this.#save();
        return { plan: this.view(conversation), step: s.name };
    }
    cancel(conversation) {
        const plan = this.#plan(conversation);
        if (!plan) throw new Refusal(404, PS[this.#l(conversation)].none);
        for (const s of plan.steps) if (s.state === 'running' && s.timerId) { try { this.#timers.cancel(conversation, s.timerId); } catch { /* gone already */ } }
        this.#timers.setPlan(conversation, null);
        return { name: plan.name };
    }

    /* ---- the clock: what is due starts, what followed its timer moves, what ended is done ---- */
    tick() {
        const now = this.#now();
        let changed = false;
        for (const [conversation, plan] of this.#timers.plansAll()) {
            if (this.#advance(conversation, plan)) changed = true;
            if (plan.state === 'done' && now - (plan.finishedAt ?? now) >= PLAN_KEEP_MS) { this.#timers.setPlan(conversation, null); changed = false; }
        }
        if (changed) this.#save();
    }
    #advance(conversation, plan) {
        if (plan.state === 'done') return false;
        const now = this.#now(); const l = this.#l(conversation); const w = PS[l];
        let changed = false;
        /* the running ones follow their timers */
        for (const s of plan.steps) {
            if (s.state !== 'running') continue;
            const t = this.#timers.timerOf(conversation, s.timerId);
            if (t && t.state === 'running') {
                const gap = t.endsAt - s.endsAt;
                if (Math.abs(gap) >= 1000) { try { this.#shift(conversation, plan, gap, s, true); changed = true; } catch { s.endsAt = t.endsAt; changed = true; } }
                else if (gap) { s.endsAt = t.endsAt; changed = true; }
            } else { s.state = 'done'; s.doneAt = now; changed = true; }
        }
        /* the due ones start (a timer of its own length, or of what is left) */
        for (const s of plan.steps) {
            if (s.state !== 'waiting' || s.startAt > now) continue;
            const left = Math.max(1, Math.round((s.endsAt - now) / 1000));
            let t = this.#timers.byStep(conversation, s.id, plan.createdAt);
            try { t ??= this.#timers.start(conversation, { name: s.name, seconds: Math.min(left, SECONDS_MAX), step: s.id }); }
            catch (error) {
                if (!(error instanceof Refusal)) throw error;
                if (!s.blocked) { s.blocked = true; changed = true; try { this.#say(conversation, w.blocked(s.name)); } catch { /* its chat is off */ } }
                continue;
            }
            delete s.blocked;
            s.state = 'running'; s.timerId = t.id; s.endsAt = t.endsAt; changed = true;
            const text = w.now(lower(s.name));
            try { this.#say(conversation, text); } catch { /* its chat is off */ }
            try { Promise.resolve(this.#announce(conversation, { text, line: text })).catch(() => {}); } catch { /* no box */ }
        }
        if (plan.steps.every((s) => s.state === 'done')) {
            plan.state = 'done'; plan.finishedAt = now; changed = true;
            try { this.#say(conversation, w.allDone(plan.name)); } catch { /* its chat is off */ }
        }
        return changed;
    }

    /* ---- what the AI is told ---- */
    #lines(plan, l) {
        const w = PS[l]; const now = this.#now();
        return [...plan.steps.entries()].sort(([i, a], [j, b]) => (a.state === 'done') - (b.state === 'done') || a.startAt - b.startAt || i - j).map(([, s]) => {
            if (s.state === 'done') return w.doneStep(s.name);
            if (s.state === 'running') return w.runningStep(s.name, spoken(Math.ceil(Math.max(0, s.endsAt - now) / 1000), l));
            return s.startAt <= now ? w.startsNow(s.name, spoken(s.seconds, l)) : w.startsAt(s.name, hourWords(s.startAt, l, this.#zone), spoken(s.seconds, l));
        });
    }
    startedText(conversation, r) {
        const l = this.#l(conversation); const w = PS[l]; const p = r.plan;
        const hm = hourWords(p.target, l, this.#zone);
        const head = p.mode === 'series' ? w.seriesHead(p.name, hm) : w.togetherHead(p.name, hm);
        const late = r.moved ? [w.tooLate(hourWords(r.asked, l, this.#zone), hm)] : [];
        return [...late, head, ...this.#lines(this.#plan(conversation), l), w.autoNote].join('\n');
    }
    showText(conversation) {
        const l = this.#l(conversation); const w = PS[l];
        const plan = this.#plan(conversation);
        if (!plan) return w.none;
        const delay = plan.target - plan.target0;
        return [w.shown(plan.name, hourWords(plan.target, l, this.#zone), delay > 0 ? spoken(delay / 1000, l) : ''), ...this.#lines(plan, l)].join('\n');
    }
    delayedText(conversation, r) {
        const l = this.#l(conversation); const w = PS[l];
        const hm = hourWords(r.plan.target, l, this.#zone);
        const d = spoken(Math.abs(r.seconds), l);
        return r.step ? w.stepLater(r.step, d, hm, r.seconds < 0) : w.later(r.plan.name, d, hm, r.seconds < 0);
    }

    /* One call of its AI, answered in plain words. */
    text(conversation, tool, args = {}) {
        switch (tool) {
        case 'plan_start': return this.startedText(conversation, this.start(conversation, { name: args.name, targetTime: args.target_time, minutesFromNow: args.minutes_from_now, steps: args.steps, mode: args.mode }));
        case 'plan_show': return this.showText(conversation);
        case 'plan_delay': return this.delayedText(conversation, this.delay(conversation, { seconds: args.seconds, step: args.step }));
        case 'plan_done': return PS[this.#l(conversation)].marked(this.done(conversation, args.step).step);
        case 'plan_cancel': return PS[this.#l(conversation)].cancelled(this.cancel(conversation).name);
        default: throw new Error(`no such tool: ${tool}`);
        }
    }
}
