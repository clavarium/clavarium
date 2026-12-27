/* THE CABLE, ONE FOR THE WHOLE PAGE (26-12, design 25-12 « conception-connexion », step 1-4): the USB port of a voice
 * box is held by ONE object here. Everything that wants the box -- the installation sheet, a box's Wi-Fi page, the old
 * Assets way, the AI's journal / talk / flash jobs -- asks this object; none opens a port by itself any more.
 *
 *   usb.begin(reason, { owner, work })   the lock (work: it shows as busy while held, not only while opening): ONE use at a time. Held by someone else: UsbBusy (kind 'busy', the holder's
 *                                  reason), at once -- never « box not found ». The same owner asking again takes over
 *                                  from its earlier use (that one is ended and its late answers dropped).
 *   lease.connect({ click })       the port, opened and checked (« who are you? »); click: the browser's list (a tap),
 *                                  else the ports it kept; null when none. Already connected: the same session.
 *   lease.end({ release })         the lock is let go; release: the port too (always safe, every path calls it).
 *   usb.lend(reason, fn, { owner })  fn is code that opens its own port (Tether's writing, journal, talk): the lock is
 *                                  held, our port is closed first; fn({ port }) asks for the box's port (closed, lent);
 *                                  after, the port is let go and the box connected again by itself.
 *   usb.snapshot() / usb.subscribe(fn)   { state: off | ready | busy, connected, who, reason, error, known }
 *
 * One box at a time. Pure but for the port and the page's storage; app.js wires it, boxcable.js says the protocol.
 */
import { cableWay, cableLink, linkPort, closePort } from './boxcable.js';

const KNOWN = 'clavarium-usb-box';

/* The box is in use: here (another lock holder, `reason` says what) or elsewhere (`reason` ''). */
export class UsbBusy extends Error {
    constructor(reason = '') { super(reason ? `the box is in use (${reason})` : 'the port is in use'); this.kind = 'busy'; this.reason = reason; }
}
/* A use ended before its answer came (taken over, or let go). */
export class UsbCancelled extends Error {
    constructor() { super('cancelled'); this.kind = 'cancelled'; }
}
/* The browser says the port is taken (another tab, a program, an open stream) -- not that the box is missing. */
const taken = (error) => error?.name === 'InvalidStateError' || error?.name === 'NetworkError' || /already open|failed to open|in use|busy|unable to claim/i.test(String(error?.message ?? ''));
/* The cable that dropped under a read (« transferIn on USBDevice: A transfer error has occurred »): not a port in use. */
export const cableDropped = (text) => /transferIn|transfer error/i.test(String(text ?? ''));
const bounded = (promise, ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); Promise.resolve(promise).then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); }); });
const quick = (promise, ms) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('the box did not answer')), ms); promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); }); });

export function createUsb({ nav = globalThis.navigator, polyfill = null, loadImprov, storage = globalThis.localStorage, whoMs = 4000, closeMs = 5000, linkOpts = {} } = {}) {
    const listeners = new Set();
    let session = null;   /* { port, link, who } */
    let lock = null;      /* { id, reason, owner, lease } */
    let ids = 0;
    let error = '';       /* the last failure, in one of three words: absent | busy | refused */
    let closing = Promise.resolve();
    let known = false;
    try { known = storage?.getItem?.(KNOWN) === '1'; } catch { /* no storage */ }

    const snapshot = () => ({
        /* `busy`: something works on it (opening, writing, reading); a client that only keeps the box connected leaves it `ready`. */
        state: lock && (lock.work || !session) ? 'busy' : session ? 'ready' : 'off',
        connected: Boolean(session),
        who: session?.who ?? null,
        reason: lock?.reason ?? '',
        error,
        known: known || Boolean(session),
    });
    const tell = () => { const s = snapshot(); for (const f of [...listeners]) { try { f(s); } catch { /* a listener's fault is its own */ } } };
    const remember = () => { if (known) return; known = true; try { storage?.setItem?.(KNOWN, '1'); } catch { /* no storage */ } };

    /* The port let go, link first: one close after another, so nobody opens it before the last close is done. */
    function drop() {
        const s = session; session = null;
        /* A close that never ends (a box that left under a read) is given up after `closeMs`: it never holds every later open. */
        if (s) closing = closing.then(async () => { await bounded(s.link.close().catch(() => {}), closeMs); await bounded(closePort(s.port), closeMs); });
        tell();
        return closing;
    }
    const classify = (e) => (e?.kind ? e.kind : taken(e) ? 'busy' : e?.name === 'NotFoundError' || /no device|did not answer|no cable/i.test(String(e?.message ?? '')) ? 'absent' : e?.why ? 'refused' : 'absent');

    async function serialOf() {
        const way = cableWay(nav);
        if (!way) return null;
        return way === 'usb' && polyfill ? polyfill() : nav.serial;
    }
    /* A port opened, put on the link and asked who it is. `must`: a box has to answer (a kept port, tried blind);
       else the person chose it and it is kept even when it stays silent (who null). */
    async function open(port, must, live, ms = whoMs) {
        await port.open({ baudRate: 115200 });
        const made = await linkPort(port, loadImprov, linkOpts);
        try { made.link.kick?.(); } catch { /* the state is a courtesy: who follows */ }
        let who = null;
        try { who = await quick(made.link.who(), ms); } catch { made.link.abandon(); if (must) { await made.link.close().catch(() => {}); await closePort(port); return null; } }
        if (!live()) { await made.link.close().catch(() => {}); await closePort(port); throw new UsbCancelled(); }
        return { port, link: made.link, who };
    }

    async function connectIn(mine, { click = false, silentOk = false } = {}) {
        const live = () => lock?.id === mine;
        if (!live()) throw new UsbCancelled();
        if (session) return session;
        await closing;   /* the last close is done before anything opens */
        if (!live()) throw new UsbCancelled();
        const serial = await serialOf();
        if (!serial) return null;
        let found = null;
        try {
            /* A tap opens a port the browser already granted first (never the list again: one authorization, rule 10); the list only when none answers. */
            let ports = [];
            try { ports = (await serial.getPorts?.()) ?? []; } catch { /* none */ }
            let sawTaken = null; const silent = new Set();
            for (const port of ports) {
                try { found = await open(port, !silentOk, live); if (!found) silent.add(port); } catch (e) { if (e instanceof UsbCancelled) throw e; if (taken(e)) sawTaken = e; }
                if (found) break;
            }
            if (!found && click) {
                const port = await serial.requestPort();
                if (!live()) throw new UsbCancelled();
                /* A kept port that did not answer is not waited on again when the person picks it. */
                found = await open(port, false, live, silent.has(port) ? 0 : whoMs);
            } else if (!found && sawTaken) throw sawTaken;
        } catch (e) {
            if (e instanceof UsbCancelled) throw e;
            if (live()) { error = classify(e); tell(); }
            if (taken(e) && !(e instanceof UsbBusy)) throw Object.assign(new UsbBusy(''), { cause: e });
            throw e;
        }
        if (!live()) { if (found) { await found.link.close().catch(() => {}); await closePort(found.port); } throw new UsbCancelled(); }
        if (!found) return null;
        session = found; error = ''; remember(); tell();
        return session;
    }

    function begin(reason, { owner = '', work = false } = {}) {
        if (lock) {
            if (owner && lock.owner === owner) { const old = lock; lock = null; void old.lease.end({ release: true }); }
            else throw new UsbBusy(lock.reason);
        }
        const id = ++ids;
        const mine = { id, reason, owner, work, lease: null };
        const lease = {
            reason,
            get session() { return lock?.id === id ? session : null; },
            connect: (opts) => connectIn(id, opts),
            /* `release`: the port too. A use already ended (taken over) does nothing. */
            async end({ release = false } = {}) {
                if (lock && lock.id !== id) return;   /* someone else has the use now: not ours to end */
                if (lock) lock = null;
                if (release) await drop(); else tell();
                await closing;
            },
        };
        mine.lease = lease; lock = mine; tell();
        return lease;
    }

    /* Code that opens the port itself: ours is closed first, the lock held for the whole of it. `fn` is given `{ port }`: a
       function giving the box's port, CLOSED (Tether's `run(args, { port })` opens it itself): the one that was connected, else
       one the browser kept (no list, no tap), else null. Afterwards the port is let go; `keep` (true, or a function asked at the end): a box that was
       connected is connected again by itself (the AI's journal, which touches nothing). */
    async function lend(reason, fn, opts) {
        const lease = begin(reason, { ...opts, work: true });
        const was = session?.port ?? null;
        let given = null;
        try {
            await drop(); await closing;
            const port = async () => {
                if (was) return (given = was);
                const serial = await serialOf();
                let ports = [];
                try { ports = (await serial?.getPorts?.()) ?? []; } catch { /* none */ }
                /* From a tap (`click`): the list, once, when nothing was granted. */
                if (!ports[0] && opts?.click && serial?.requestPort) { try { return (given = await serial.requestPort()); } catch { return null; } }
                return (given = ports[0] ?? null);
            };
            return await fn({ port });
        } finally {
            await lease.end();
            if (given) await closePort(given);
            if (was && (typeof opts?.keep === 'function' ? opts.keep() : opts?.keep)) void back(opts?.owner);
        }
    }
    /* After a lend: the box that was connected is connected again, quietly (a failure is no news: the pill says « Plug in »). */
    async function back(owner) {
        let lease = null;
        try { lease = begin('back', { owner: `${owner ?? 'lend'}:back` }); await lease.connect({ click: false }); await lease.end(); }
        catch { try { await lease?.end({ release: true }); } catch { /* nothing held */ } }
    }

    /* Resolves when the lock is not held for `reason` (any other holder's « busy » is told at once, never waited for), or after `ms`. */
    function whenFree(reason, ms = 60000) {
        return new Promise((resolve) => {
            let off = () => {}; let timer = 0;
            const check = () => { if (!lock || lock.reason !== reason) { off(); clearTimeout(timer); resolve(); return true; } return false; };
            if (check()) return;
            listeners.add(check); off = () => listeners.delete(check);
            timer = setTimeout(() => { off(); resolve(); }, ms);
        });
    }

    /* Let go of everything: the port, and the use that held it. */
    async function release() {
        const old = lock; lock = null;
        await drop(); await closing;
        if (old) tell();
    }

    /* The box taken out of its cable, or the page left: nothing stays open. */
    try {
        nav?.serial?.addEventListener?.('disconnect', (event) => { if (session && (event?.target === session.port || event?.port === session.port)) { session = null; error = ''; tell(); } });
        globalThis.addEventListener?.('pagehide', () => { void release(); });
    } catch { /* no events here */ }

    return {
        snapshot,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        way: () => cableWay(nav),
        /* Has the browser kept a port for this page (no list would be needed)? */
        async hasKept() { try { return ((await (await serialOf())?.getPorts?.()) ?? []).length > 0; } catch { return false; } },
        begin, lend, release, whenFree,
        /* The red state is told once, then cleared (« Disconnect », or the next try). */
        clearError() { if (error) { error = ''; tell(); } },
        fail(kind) { error = kind; tell(); },
    };
}
export { cableLink };
