/* TIMERS AND STOPWATCH (#715, phase 1): a small book of timers for each conversation, kept by this server -- one truth,
 * kept on disk, read by the person's page (tiles in Assets) and by the conversation's AI (Tether's target "timers").
 *
 *   - A timer has a short name, a duration, an ABSOLUTE END TIME (never a count that a restart would lose), a state
 *     (running, ringing, stopped, done) and may carry a label of a step (`step`: the recipe's planning, phase 2).
 *   - It RINGS BY ITSELF at the hour, without waking the AI: a calm line in the thread (« Les pâtes : prêt. ») and a
 *     ring and a spoken sentence on the voice boxes of the conversation (`ring`, injected: main.mjs gives boxes.mjs'
 *     alert and speech). A box that refuses (in a conversation, offline) is tried again at a bounded gap, a bounded
 *     number of times, and the thread says so -- never an endless loop (RING_TRIES).
 *   - A server that was down at the hour rings at its first tick: what is overdue rings at once.
 *   - A stopwatch counts up and keeps its laps (« top »).
 *   - Its clock is injected (`now`), the tick is called by hand in tests: nothing here sleeps.
 *   - What it says to the AI is plain words in the person's language, durations spoken (« douze minutes et trente
 *     secondes », never « 750 s »).
 */
import { JsonFile } from './store.mjs';
import { Refusal } from './conversations.mjs';
import { PLAN_TOOLS } from './plantools.mjs';

export const TIMERS = 'timers';
export const MAX_PER_CONVERSATION = 20;
export const SECONDS_MAX = 24 * 3600;
export const NAME_MAX = 24;
/* A ring that the box refuses: this many tries in all, this far apart. */
export const RING_TRIES = 5;
export const RING_GAP_MS = 20_000;
/* A ring nobody answers stops by itself after this. */
export const RING_MAX_MS = 10 * 60_000;
/* What ended (silenced, stopped) is kept this long, for « which one rang? », then forgotten. */
export const KEEP_MS = 10 * 60_000;
/* The page reads again this often (its count runs by itself from the end time). */
export const POLL_MS = 15_000;
export const TICK_MS = 1000;
export const LANGS = Object.freeze(['fr', 'en']);

/* ---- words ---- */
const FR_UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
const FR_TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];
/* 0 to 99, for a feminine noun (heure, minute, seconde: « une », « vingt et une »). */
function frWords(n, feminine = true) {
    const one = feminine ? 'une' : 'un';
    if (n < 17) return n === 1 ? one : FR_UNITS[n];
    if (n < 20) return `dix-${FR_UNITS[n - 10]}`;
    if (n < 70) { const t = Math.floor(n / 10); const u = n % 10; return u === 0 ? FR_TENS[t] : u === 1 ? `${FR_TENS[t]} et ${one}` : `${FR_TENS[t]}-${FR_UNITS[u]}`; }
    if (n < 80) { const r = n - 60; return r === 11 ? 'soixante et onze' : `soixante-${frWords(r, feminine)}`; }
    if (n === 80) return 'quatre-vingts';
    return `quatre-vingt-${frWords(n - 80, feminine)}`;
}
const EN_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function enWords(n) {
    if (n < 20) return EN_UNITS[n];
    const u = n % 10;
    return u === 0 ? EN_TENS[Math.floor(n / 10)] : `${EN_TENS[Math.floor(n / 10)]}-${EN_UNITS[u]}`;
}
export const langOf = (lang) => (String(lang ?? '').slice(0, 2).toLowerCase() === 'fr' ? 'fr' : 'en');

/* A duration as it is said: « douze minutes et trente secondes », « une heure », « two minutes and five seconds ». */
export function spoken(seconds, lang = 'en') {
    const total = Math.max(0, Math.ceil(Number(seconds) || 0));
    const l = langOf(lang);
    const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60;
    const unit = (n, one, many) => (l === 'fr' ? `${frWords(n)} ${n > 1 ? many : one}` : `${enWords(n)} ${n === 1 ? one : many}`);
    const parts = [];
    if (h) parts.push(l === 'fr' ? unit(h, 'heure', 'heures') : unit(h, 'hour', 'hours'));
    if (m) parts.push(l === 'fr' ? unit(m, 'minute', 'minutes') : unit(m, 'minute', 'minutes'));
    if (s || !parts.length) parts.push(l === 'fr' ? unit(s, 'seconde', 'secondes') : unit(s, 'second', 'seconds'));
    if (parts.length === 1) return parts[0];
    const last = parts.pop();
    return `${parts.join(', ')} ${l === 'fr' ? 'et' : 'and'} ${last}`;
}

/* ---- names ---- */
/* A name as the tiles and the words use it: one line, no control sign, short, its first letter capital. */
export function normalName(raw, fallback = '') {
    let n = String(raw ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]+/gu, ' ').replace(/\s+/g, ' ').trim();
    if (n.length > NAME_MAX) n = n.slice(0, NAME_MAX).replace(/\s+\S*$/, (m) => (m.trim().length < NAME_MAX / 2 ? m : '')).trim() || n.slice(0, NAME_MAX);
    if (!n) n = fallback;
    return n ? n[0].toLocaleUpperCase() + n.slice(1) : '';
}
/* To compare two names: no accent, no case, no leading article. */
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[’']/g, ' ').replace(/^(?:l |le |la |les |un |une |du |des |the |a |an )/, '').replace(/\s+/g, ' ').trim();

/* ---- what is said, in the person's language ---- */
const cap = (s) => s[0].toLocaleUpperCase() + s.slice(1);
const frDe = (s) => (/^[aeiouyhéèêîôâœ]/i.test(s) ? `d'${s}` : `de ${s}`);
const SAY = {
    fr: {
        ready: (n) => `${n} : prêt.`,
        spokenReady: (n) => `${n}, c'est prêt.`,
        retry: (n, why) => `${n} : le boîtier n'a pas sonné (${why}), nouvel essai.`,
        gaveUp: (n) => `${n} : le boîtier n'a pas pu sonner.`,
        defaultTimer: 'Minuteur', defaultWatch: 'Chrono',
        started: (n, d, id) => `Minuteur « ${n} » lancé : ${d} (id ${id}).`,
        watchStarted: (n, id) => `Chrono « ${n} » lancé (id ${id}).`,
        none: 'Aucun minuteur en cours.',
        head: (k) => (k === 1 ? 'Un minuteur en cours.' : `${cap(frWords(k))} minuteurs en cours.`),
        left: (n, d, id) => `${n} : il reste ${d} (id ${id}).`,
        rings: (n, id) => `${n} : sonne (id ${id}).`,
        elapsed: (n, d, laps, id) => `${n} : ${d} écoulées${laps ? `, ${laps === 1 ? 'un tour' : `${frWords(laps, false)} tours`}` : ''} (id ${id}).`,
        extended: (n, more, add, d) => `${n} : ${more ? 'prolongé' : 'raccourci'} ${frDe(add)}, il reste ${d}.`,
        restarted: (n, d) => `${n} : reparti pour ${d}.`,
        silenced: (n) => `${n} : silence.`,
        stopped: (n) => `${n} : arrêté.`,
        cancelled: (n) => `${n} : annulé.`,
        lap: (k, t, d) => `Top ${k} : ${t}${k > 1 ? ` (tour : ${d})` : ''}.`,
        watchStopped: (n, t, laps) => `${n} arrêté : ${t}.${laps}`,
        lapsList: (laps) => ` Tours : ${laps.join(' ; ')}.`,
        several: (names) => `Plusieurs correspondent (${names}) : dites lequel, par son nom ou son id.`,
        nothing: 'Aucun minuteur ne correspond.',
        nothingRunning: 'Aucun minuteur en cours.',
    },
    en: {
        ready: (n) => `${n}: ready.`,
        spokenReady: (n) => `${n} is ready.`,
        retry: (n, why) => `${n}: the box did not ring (${why}), trying again.`,
        gaveUp: (n) => `${n}: the box could not ring.`,
        defaultTimer: 'Timer', defaultWatch: 'Stopwatch',
        started: (n, d, id) => `Timer "${n}" started: ${d} (id ${id}).`,
        watchStarted: (n, id) => `Stopwatch "${n}" started (id ${id}).`,
        none: 'No timer running.',
        head: (k) => (k === 1 ? 'One timer running.' : `${cap(enWords(k))} timers running.`),
        left: (n, d, id) => `${n}: ${d} left (id ${id}).`,
        rings: (n, id) => `${n}: ringing (id ${id}).`,
        elapsed: (n, d, laps, id) => `${n}: ${d} elapsed${laps ? `, ${laps === 1 ? 'one lap' : `${enWords(laps)} laps`}` : ''} (id ${id}).`,
        extended: (n, more, add, d) => `${n}: ${more ? 'extended' : 'shortened'} by ${add}, ${d} left.`,
        restarted: (n, d) => `${n}: started again for ${d}.`,
        silenced: (n) => `${n}: silenced.`,
        stopped: (n) => `${n}: stopped.`,
        cancelled: (n) => `${n}: cancelled.`,
        lap: (k, t, d) => `Lap ${k}: ${t}${k > 1 ? ` (this lap: ${d})` : ''}.`,
        watchStopped: (n, t, laps) => `${n} stopped: ${t}.${laps}`,
        lapsList: (laps) => ` Laps: ${laps.join('; ')}.`,
        several: (names) => `Several match (${names}): say which, by name or id.`,
        nothing: 'No timer matches.',
        nothingRunning: 'No timer running.',
    },
};
export const sayOf = (lang) => SAY[langOf(lang)];

const ACTIVE = new Set(['running', 'ringing']);
const isActive = (t) => ACTIVE.has(t.state);

export class Timers {
    #file; #now; #ring; #say; #lang; #max; #secondsMax; #poll; #changed; #data; #inflight = new Set(); #started = null; #planner = null;

    /* `file`: where the book is kept (a JsonFile path, or none for memory). `ring(conversation, { id, name, text, line,
       lang, pressed })`: rings the conversation's voice boxes; resolves { none: true } when it has none, { ok: true }
       when one rang (`pressed()` is called if a button silenced it), or { ok: false, why } when it refused.
       `say(conversation, text)`: one calm line in the thread. `lang(conversation)`: the person's language. */
    constructor({ file = '', now = Date.now, ring = async () => ({ none: true }), say = () => {}, lang = () => 'en', max = MAX_PER_CONVERSATION, secondsMax = SECONDS_MAX, poll = POLL_MS, changed = () => {} } = {}) {
        this.#file = new JsonFile(file, {}); this.#now = now; this.#ring = ring; this.#say = say; this.#lang = lang; this.#max = max; this.#secondsMax = secondsMax; this.#poll = poll; this.#changed = changed;
        this.#data = this.#file.get();
        /* What was ringing when the server stopped rings again (the box may have restarted too). */
        for (const book of Object.values(this.#data)) for (const t of book.items ?? []) if (t.state === 'ringing') { t.tries = 0; t.nextRingAt = 0; }
    }

    #book(conversation) { return (this.#data[conversation] ??= { next: 1, items: [] }); }
    #save() { try { this.#file.set(this.#data); } catch (error) { console.error(`timers not kept: ${error.message}`); } try { this.#changed(); } catch { /* the caller's */ } }
    #l(conversation) { return langOf(this.#lang(conversation)); }
    max() { return this.#max; }
    now() { return this.#now(); }

    /* ---- the planning of a meal (planning.mjs, phase 2): kept in the book of its conversation, one file, one restart ---- */
    use(planner) { this.#planner = planner; }
    get planner() { return this.#planner; }
    planOf(conversation) { return this.#data[conversation]?.plan ?? null; }
    setPlan(conversation, plan) { const book = this.#book(conversation); if (plan) book.plan = plan; else delete book.plan; this.#save(); }
    plansAll() { return Object.entries(this.#data).filter(([, book]) => book.plan).map(([name, book]) => [name, book.plan]); }
    /* What the planning changed in its own object, kept. */
    keep() { this.#save(); }
    /* A timer of this book, whatever its state (until it is forgotten), as the page sees it. */
    timerOf(conversation, id) { const t = (this.#data[conversation]?.items ?? []).find((x) => x.id === String(id)); return t ? this.#view(t) : undefined; }
    /* An active timer made for a step of the planning (its label), from this time on: taken up again after a restart that lost the link. */
    byStep(conversation, label, since = 0) { const t = (this.#data[conversation]?.items ?? []).find((x) => x.step === label && isActive(x) && x.startedAt >= since); return t ? this.#view(t) : undefined; }
    language(conversation) { return this.#l(conversation); }

    /* ---- reading ---- */
    #view(t) {
        const now = this.#now();
        const out = { id: t.id, name: t.name, type: t.type, state: t.state, startedAt: t.startedAt, ...(t.step ? { step: t.step } : {}) };
        if (t.type === 'timer') {
            out.seconds = t.seconds; out.endsAt = t.endsAt;
            out.remainingMs = t.state === 'running' ? Math.max(0, t.endsAt - now) : 0;
        } else {
            out.elapsedMs = Math.max(0, (t.stoppedAt ?? now) - t.startedAt); out.laps = [...(t.laps ?? [])];
        }
        return out;
    }
    /* What a page draws: the active ones, the soonest to end first (the ringing before them), the server's hour. */
    view(conversation) {
        const plan = this.#planner?.view(conversation);
        return { now: this.#now(), poll: this.#poll, max: this.#max, timers: this.list(conversation), ...(plan ? { plan } : {}) };
    }
    list(conversation, { all = false } = {}) {
        const items = (this.#data[conversation]?.items ?? []).filter((t) => all || isActive(t));
        const rank = (t) => (t.state === 'ringing' ? 0 : t.type === 'timer' && t.state === 'running' ? 1 : 2);
        return items.map((t) => this.#view(t)).sort((a, b) => rank(a) - rank(b) || (a.endsAt ?? a.startedAt) - (b.endsAt ?? b.startedAt) || Number(a.id) - Number(b.id));
    }
    count(conversation) { return (this.#data[conversation]?.items ?? []).filter(isActive).length; }

    /* ---- making ---- */
    #room(conversation) {
        if (this.count(conversation) >= this.#max) throw new Refusal(409, `At most ${this.#max} timers at once in a conversation: stop one first.`);
    }
    #named(conversation, raw, fallback) {
        const taken = new Set((this.#data[conversation]?.items ?? []).filter(isActive).map((t) => fold(t.name)));
        const base = normalName(raw, fallback);
        let name = base; let k = 1;
        while (taken.has(fold(name))) { k += 1; const tail = ` ${k}`; name = `${base.slice(0, NAME_MAX - tail.length)}${tail}`; }
        return name;
    }
    start(conversation, { name, seconds, step } = {}) {
        const s = Math.round(Number(seconds));
        if (!Number.isFinite(s) || s < 1) throw new Refusal(400, 'seconds: a duration of at least one second.');
        if (s > this.#secondsMax) throw new Refusal(400, `A timer lasts a day at most (${this.#secondsMax} seconds).`);
        this.#room(conversation);
        const book = this.#book(conversation);
        const now = this.#now();
        const t = { id: String(book.next++), name: this.#named(conversation, name, SAY[this.#l(conversation)].defaultTimer), type: 'timer', seconds: s, startedAt: now, endsAt: now + s * 1000, state: 'running', ...(step ? { step: normalName(step) } : {}) };
        book.items.push(t); this.#save();
        return this.#view(t);
    }
    startStopwatch(conversation, { name } = {}) {
        this.#room(conversation);
        const book = this.#book(conversation);
        const t = { id: String(book.next++), name: this.#named(conversation, name, SAY[this.#l(conversation)].defaultWatch), type: 'stopwatch', startedAt: this.#now(), laps: [], state: 'running' };
        book.items.push(t); this.#save();
        return this.#view(t);
    }

    /* ---- finding one: by its id, by its name (any case, no accent, no article, a part of it), or the only one ---- */
    #find(conversation, ref, { type = null, prefer = null } = {}) {
        const active = (this.#data[conversation]?.items ?? []).filter((t) => isActive(t) && (!type || t.type === type));
        const text = String(ref ?? '').trim();
        const l = this.#l(conversation);
        const several = (list) => new Refusal(409, SAY[l].several(list.map((t) => `${t.name} (id ${t.id})`).join(', ')));
        if (!text) {
            if (!active.length) throw new Refusal(404, SAY[l].nothingRunning);
            if (active.length === 1) return active[0];
            const favoured = prefer ? active.filter((t) => t.state === prefer) : [];
            if (favoured.length === 1) return favoured[0];
            throw several(active);
        }
        const byId = /^\d+$/.test(text) ? active.find((t) => t.id === text) : undefined;
        if (byId) return byId;
        const key = fold(text);
        const exact = active.filter((t) => fold(t.name) === key);
        if (exact.length === 1) return exact[0];
        const part = exact.length ? exact : active.filter((t) => key && (fold(t.name).includes(key) || key.includes(fold(t.name))));
        if (part.length === 1) return part[0];
        if (part.length > 1) { const favoured = prefer ? part.filter((t) => t.state === prefer) : []; if (favoured.length === 1) return favoured[0]; throw several(part); }
        throw new Refusal(404, SAY[l].nothing);
    }
    find(conversation, ref, options) { return this.#view(this.#find(conversation, ref, options)); }

    /* ---- changing ---- */
    /* More time (or less, with a negative number). A ringing one starts again for that long. */
    extend(conversation, ref, seconds) {
        const add = Math.round(Number(seconds));
        if (!Number.isFinite(add) || add === 0) throw new Refusal(400, 'seconds: how much more time (a number, not zero).');
        const t = this.#find(conversation, ref, { type: 'timer' });
        const now = this.#now();
        const ringing = t.state === 'ringing';
        const end = (ringing ? now : t.endsAt) + add * 1000;
        if (end - now < 1000) throw new Refusal(400, 'That leaves less than a second: stop it instead.');
        if (end - now > this.#secondsMax * 1000) throw new Refusal(400, `A timer lasts a day at most (${this.#secondsMax} seconds).`);
        t.endsAt = end; t.seconds = Math.max(1, Math.round((end - t.startedAt) / 1000));
        if (ringing) { t.state = 'running'; delete t.tries; delete t.nextRingAt; delete t.ringingSince; t.startedAt = now; t.seconds = Math.round((end - now) / 1000); }
        this.#save();
        return { timer: this.#view(t), added: add, restarted: ringing };
    }
    /* Silences a ringing one; ends a running one; ends a stopwatch (its time and laps kept in what it answers). */
    stop(conversation, ref) {
        const t = this.#find(conversation, ref, { prefer: 'ringing' });
        const was = t.state;
        const now = this.#now();
        t.state = was === 'ringing' ? 'done' : 'stopped'; t.finishedAt = now;
        if (t.type === 'stopwatch') t.stoppedAt = now;
        this.#save();
        return { timer: this.#view(t), was };
    }
    /* Forgets it altogether (what is silenced or stopped stays a while, in `list(all)`). */
    cancel(conversation, ref) {
        const t = this.#find(conversation, ref, { prefer: 'ringing' });
        const book = this.#book(conversation);
        book.items = book.items.filter((x) => x !== t);
        this.#save();
        return { timer: this.#view(t) };
    }
    lap(conversation, ref) {
        const t = this.#find(conversation, ref, { type: 'stopwatch' });
        const elapsed = this.#now() - t.startedAt;
        t.laps.push(elapsed);
        this.#save();
        const before = t.laps.length > 1 ? t.laps.at(-2) : 0;
        return { timer: this.#view(t), number: t.laps.length, atMs: elapsed, lapMs: elapsed - before };
    }
    /* A conversation removed: its timers with it. */
    forget(conversation) {
        if (this.#data[conversation]) { delete this.#data[conversation]; this.#save(); }
    }

    /* ---- the clock ---- */
    /* Called every second by `begin`, by hand in tests: what is due rings, what was refused is tried again, what ended long ago goes. */
    tick() {
        const now = this.#now();
        let changed = false;
        for (const [conversation, book] of Object.entries(this.#data)) {
            const l = this.#l(conversation);
            for (const t of book.items) {
                if (t.type === 'timer' && t.state === 'running' && t.endsAt <= now) {
                    t.state = 'ringing'; t.ringingSince = now; t.tries = 0; t.nextRingAt = 0; changed = true;
                    try { this.#say(conversation, SAY[l].ready(t.name)); } catch { /* its chat is off */ }
                }
                if (t.state === 'ringing' && now - (t.ringingSince ?? now) > RING_MAX_MS) { t.state = 'done'; t.finishedAt = now; changed = true; }
                if (t.state === 'ringing' && (t.tries ?? 0) < RING_TRIES && (t.nextRingAt ?? 0) <= now && !this.#inflight.has(`${conversation}/${t.id}`)) this.#attempt(conversation, t, l);
            }
            const kept = book.items.filter((t) => isActive(t) || now - (t.finishedAt ?? now) < KEEP_MS);
            if (kept.length !== book.items.length) { book.items = kept; changed = true; }
        }
        if (changed) this.#save();
        /* the planning's: what is due starts (its timers are made here, in this book) */
        try { this.#planner?.tick(); } catch (error) { console.error(`planning: ${error.message}`); }
    }
    #attempt(conversation, t, l) {
        const key = `${conversation}/${t.id}`;
        this.#inflight.add(key);
        t.tries = (t.tries ?? 0) + 1;
        const words = SAY[l];
        const retry = (why) => {
            const now = this.#now();
            if (t.state !== 'ringing') return;
            if (t.tries >= RING_TRIES) { try { this.#say(conversation, words.gaveUp(t.name)); } catch { /* its chat is off */ } this.#save(); return; }
            t.nextRingAt = now + RING_GAP_MS;
            if (t.tries === 1) { try { this.#say(conversation, words.retry(t.name, why)); } catch { /* its chat is off */ } }
            this.#save();
        };
        let asked;
        try { asked = Promise.resolve(this.#ring(conversation, { id: t.id, name: t.name, text: words.spokenReady(t.name), line: words.ready(t.name), lang: l, pressed: () => this.#silenced(conversation, t.id) })); }
        catch (error) { asked = Promise.reject(error); }
        asked.then((r) => {
            if (r?.none) { t.tries = RING_TRIES; return; }
            if (r?.ok === false) { retry(String(r.why ?? 'busy').slice(0, 60)); return; }
            t.tries = RING_TRIES;   // it rang: no more tries (it goes on until someone answers)
            this.#save();
        }, (error) => retry(String(error?.message ?? 'no answer').slice(0, 60))).finally(() => this.#inflight.delete(key));
    }
    #silenced(conversation, id) {
        const t = (this.#data[conversation]?.items ?? []).find((x) => x.id === id);
        if (t?.state !== 'ringing') return;
        t.state = 'done'; t.finishedAt = this.#now(); this.#save();
    }
    /* The tick, every second, from now on. Returns what stops it. */
    begin(everyMs = TICK_MS) {
        this.stopTicking();
        this.#started = setInterval(() => { try { this.tick(); } catch (error) { console.error(`timers: ${error.message}`); } }, everyMs);
        this.#started.unref?.();
        try { this.tick(); } catch (error) { console.error(`timers: ${error.message}`); }
        return () => this.stopTicking();
    }
    stopTicking() { if (this.#started) { clearInterval(this.#started); this.#started = null; } }

    /* ---- what the AI is told ---- */
    describe(conversation, t) {
        const l = this.#l(conversation); const w = SAY[l];
        if (t.type === 'stopwatch') return w.elapsed(t.name, spoken(t.elapsedMs / 1000, l), t.laps.length, t.id);
        return t.state === 'ringing' ? w.rings(t.name, t.id) : w.left(t.name, spoken(Math.ceil(t.remainingMs / 1000), l), t.id);
    }
    /* What the AI is told of the list, the soonest first. */
    listText(conversation) {
        const l = this.#l(conversation); const w = SAY[l];
        const all = this.list(conversation);
        if (!all.length) return w.none;
        return [w.head(all.length), ...all.map((t) => this.describe(conversation, t))].join('\n');
    }
}

/* ---- THE TOOLS OF ITS AI (Tether's target "timers", an MCP server of this server's own: tethers.mjs) ---- */
const REF = { id: { type: 'string', description: 'Its id, as timer_list gives it.' }, name: { type: 'string', description: 'Or its name: "pasta" is enough.' } };
const NAMEONLY = { name: { type: 'string', description: 'A short name, one or two words: "Pasta", "Sauce".' } };
const hint = (read) => ({ readOnlyHint: read, destructiveHint: false, openWorldHint: false });
export const TIMER_TOOLS = Object.freeze([
    { name: 'timer_start', description: 'Start a countdown timer for the person, by name: "put a 12 minute timer for the pasta" -> name "Pasta", seconds 720. Several may run at once. It rings by itself on the voice box and says so in the chat; you are not woken.', inputSchema: { type: 'object', properties: { ...NAMEONLY, seconds: { type: 'number', description: 'How long, in seconds (1 to 86400): 12 minutes is 720.' }, step: { type: 'string', description: 'Optional: the recipe step it belongs to.' } }, required: ['seconds'] }, annotations: hint(false) },
    { name: 'timer_list', description: 'The timers and stopwatches running, the soonest to end first, each with what is left, spoken in words. For "how long is left?": say the first one, or the one asked for.', inputSchema: { type: 'object', properties: {} }, annotations: hint(true) },
    { name: 'timer_extend', description: 'Add time to a timer ("two more minutes": seconds 120), or take some away (negative). One that is ringing starts again for that long. Which one: id or name; left out, the only one.', inputSchema: { type: 'object', properties: { ...REF, seconds: { type: 'number', description: 'Seconds to add (negative: to remove).' } }, required: ['seconds'] }, annotations: hint(false) },
    { name: 'timer_stop', description: 'Silence a timer that rings, or end one that runs ("stop the pasta timer"). A stopwatch: ends it and gives its time. Which one: id or name; left out, the one that rings, or the only one.', inputSchema: { type: 'object', properties: { ...REF } }, annotations: hint(false) },
    { name: 'timer_cancel', description: 'Cancel a timer or stopwatch altogether: it is forgotten.', inputSchema: { type: 'object', properties: { ...REF } }, annotations: hint(false) },
    { name: 'stopwatch_start', description: 'Start a stopwatch that counts up ("start the stopwatch"), for timing something. Laps with stopwatch_lap.', inputSchema: { type: 'object', properties: { ...NAMEONLY } }, annotations: hint(false) },
    { name: 'stopwatch_lap', description: 'A lap ("top") on a stopwatch: gives the time since the start and since the last lap, spoken in words.', inputSchema: { type: 'object', properties: { ...REF } }, annotations: hint(false) },
    { name: 'stopwatch_stop', description: 'Stop a stopwatch and give its time and its laps, spoken in words.', inputSchema: { type: 'object', properties: { ...REF } }, annotations: hint(false) },
]);

/* The connector Tether is given: its tools listed, each call run for the conversation that asks (its folder says which,
   never the call). `timers()` is the book, made after the connector (main.mjs). */
export function timersConnector(timers) {
    return {
        name: TIMERS,
        verbs: ['mcp.call'],
        async discover() { return [...TIMER_TOOLS, ...PLAN_TOOLS]; },
        async run(verb, target, a, ctx) {
            if (verb !== 'mcp.call') throw new Error(`${verb} is not for the timers`);
            const agent = String(ctx?.agent ?? '');
            if (!agent.startsWith('conversation:')) throw new Error('only a conversation has timers');
            const text = toolText(timers(), agent.slice('conversation:'.length), a.tool, a.arguments ?? {});
            return { content: [{ type: 'text', text }] };
        },
        close() {},
        shutdown() {},
    };
}
const refOf = (args) => (args.id !== undefined && args.id !== '' ? String(args.id) : args.name);
/* One call of its AI, answered in plain words. Exported to be tested alone. */
export function toolText(timers, conversation, tool, args = {}) {
    const l = langOf(timers.language(conversation));
    const w = SAY[l];
    switch (tool) {
    case 'timer_start': { const t = timers.start(conversation, { name: args.name, seconds: args.seconds, step: args.step }); return w.started(t.name, spoken(t.seconds, l), t.id); }
    case 'timer_list': return timers.listText(conversation);
    case 'timer_extend': {
        const r = timers.extend(conversation, refOf(args), args.seconds);
        return r.restarted ? w.restarted(r.timer.name, spoken(r.timer.seconds, l)) : w.extended(r.timer.name, r.added > 0, spoken(Math.abs(r.added), l), spoken(Math.ceil(r.timer.remainingMs / 1000), l));
    }
    case 'timer_stop': {
        const r = timers.stop(conversation, refOf(args));
        if (r.timer.type === 'stopwatch') return watchStopped(w, r.timer, l);
        return r.was === 'ringing' ? w.silenced(r.timer.name) : w.stopped(r.timer.name);
    }
    case 'timer_cancel': return w.cancelled(timers.cancel(conversation, refOf(args)).timer.name);
    case 'stopwatch_start': { const t = timers.startStopwatch(conversation, { name: args.name }); return w.watchStarted(t.name, t.id); }
    case 'stopwatch_lap': { const r = timers.lap(conversation, refOf(args)); return w.lap(r.number, spoken(r.atMs / 1000, l), spoken(r.lapMs / 1000, l)); }
    case 'stopwatch_stop': { const t = timers.stop(conversation, refOf(args)).timer; if (t.type !== 'stopwatch') throw new Refusal(409, 'That is a timer: timer_stop.'); return watchStopped(w, t, l); }
    case 'plan_start': case 'plan_show': case 'plan_delay': case 'plan_done': case 'plan_cancel': return timers.planner.text(conversation, tool, args);
    default: throw new Error(`no such tool: ${tool}`);
    }
}
function watchStopped(w, t, l) {
    const laps = t.laps.length ? w.lapsList(t.laps.map((ms, i) => `${i + 1}: ${spoken(ms / 1000, l)}`)) : '';
    return w.watchStopped(t.name, spoken(t.elapsedMs / 1000, l), laps);
}
