/* A VOICE BOX OVER ITS USB CABLE (#673, 19-12): its Wi-Fi networks seen and changed from this page when the box is
 * plugged into this computer or Android device -- the box offline, or a new one just programmed. Improv Wi-Fi over
 * serial (Tether's improv.js, handed in: `improv`), with the box's own commands (gambeli PROTOCOL.md « Over the USB
 * cable »): 0xC0 where to pair, 0xC1 add for later, 0xC2 its networks, 0xC3 forget, 0xC4 who it is, 0xC5 its log, 0xC6
 * restart it; 2 its state, 4 the networks it hears, 1 join one. No password ever comes back over it.
 *
 * And what the page says of a list: the network a ninth one replaces (as the box chooses it), a row's state word.
 * Pure but for the port; app.js draws.
 */
export const KNOWN_MAX = 8;
const C = Object.freeze({ JOIN: 1, STATE: 2, SCAN: 4, APP: 0xc0, ADD: 0xc1, LIST: 0xc2, FORGET: 0xc3, WHO: 0xc4, JOURNAL: 0xc5, RESTART: 0xc6 });
export const CABLE = C;

/* The one a ninth network drops (PROTOCOL.md « Adding »): none when known already or room is left; else the oldest
   `works` or `refused` one not in use; only when all the others are `untried`, the oldest `untried`. The list runs
   from the newest to the oldest. */
export function wifiReplaced(known, current, ssid) {
    const list = Array.isArray(known) ? known : [];
    if (list.some((k) => k.ssid === ssid) || list.length < KNOWN_MAX) return '';
    const others = list.filter((k) => k.ssid !== current);
    const done = others.filter((k) => k.state !== 'untried');
    const pick = (done.length ? done : others).at(-1);
    return pick?.ssid ?? '';
}
/* A row's word: `now` (the one it uses), `works`, `untried`, `refused`. */
export function wifiStateWord(k, current) {
    if (current && k.ssid === current) return 'now';
    return k.state === 'untried' || k.state === 'refused' ? k.state : 'works';
}

/* Can this browser reach a USB device? 'serial' (Chrome, Edge on a computer), 'usb' (Chrome on Android: WebUSB and
   a serial polyfill), or '' -- Safari (iPhone, iPad, Mac) and Firefox have neither. */
export function cableWay(nav = globalThis.navigator) {
    const android = nav?.userAgentData?.platform === 'Android' || /Android/i.test(nav?.userAgent ?? '');
    if (android && nav?.usb) return 'usb';
    if (nav?.serial) return 'serial';
    if (nav?.usb) return 'usb';
    return '';
}

/* Why the box refused, from Improv's error byte. */
const WHY = { 1: 'invalid', 3: 'connect', 0x80: 'pairing', 0x81: 'in use', 0x82: 'unknown network' };
export class CableRefusal extends Error {
    constructor(code) { super(`the box refused (${WHY[code] ?? code})`); this.why = WHY[code] ?? 'other'; }
}

/* The box on an open port: each call one exchange, in turn. `ms`: how long it may take to answer. */
export function cableLink(port, improv, { ms = 8000, joinMs = 60000 } = {}) {
    const { command, reader, result, TYPE, STATE, ERROR } = improv;
    const read = reader();
    const waiting = new Set();
    let closed = false;
    let gone = false;
    const reading = port.readable.getReader();
    /* No second lock to leak: if the writer cannot be had, the reader is let go before the error goes on. */
    let writer;
    try { writer = port.writable.getWriter(); } catch (error) { reading.cancel().catch(() => {}); try { reading.releaseLock(); } catch { /* */ } throw error; }
    void (async () => {
        try {
            while (!closed) {
                const { value, done } = await reading.read();
                if (done) break;
                for (const p of read.push(value)) for (const w of [...waiting]) w(p);
            }
        } catch { /* closed */ }
        /* The line ended and we did not close it: the box went (it restarts after its Wi-Fi is set). */
        if (!closed) { gone = true; for (const w of [...waiting]) w({ gone: true }); }
    })();
    let turn = Promise.resolve();
    /* `abandon()`: what waits for the box (an answer that never came) is let go, so the next try is not queued behind it. */
    let generation = 0;
    const ends = new Set();
    /* One exchange: `on(p)` returns undefined to wait on, a value to end with; an Improv error ends it refused. */
    const exchange = (bytes, on, long = ms, onGone = null) => {
        const gen = generation;
        const run = () => new Promise((resolve, reject) => {
            if (gen !== generation) { reject(new Error('the box did not answer')); return; }
            const timer = setTimeout(() => { ends.delete(letGo); waiting.delete(see); reject(new Error('the box did not answer')); }, long);
            const letGo = () => { clearTimeout(timer); waiting.delete(see); reject(new Error('the box did not answer')); };
            ends.add(letGo);
            function see(p) {
                if (p.gone) { clearTimeout(timer); ends.delete(letGo); waiting.delete(see); if (onGone) resolve(onGone()); else reject(new Error('the box did not answer')); return; }
                if (p.bad) return;
                if (p.type === TYPE.ERROR && p.data[0] !== ERROR.NONE) { clearTimeout(timer); waiting.delete(see); ends.delete(letGo); reject(new CableRefusal(p.data[0])); return; }
                const v = on(p);
                if (v !== undefined) { clearTimeout(timer); ends.delete(letGo); waiting.delete(see); resolve(v); }
            }
            if (gone && !onGone) { clearTimeout(timer); reject(new Error('the box did not answer')); return; }
            waiting.add(see);
            writer.write(bytes).catch((error) => { clearTimeout(timer); waiting.delete(see); reject(error); });
        });
        const now = turn.then(run, run);
        turn = now.catch(() => {});
        return now;
    };
    const one = (cmd, strings = []) => exchange(command(cmd, strings), (p) => (p.type === TYPE.RESULT && result(p.data).cmd === cmd ? result(p.data).strings : undefined));
    /* A list: a result each, then an empty one. */
    const many = (cmd, strings = [], long = ms) => { const rows = []; return exchange(command(cmd, strings), (p) => {
        if (p.type !== TYPE.RESULT) return undefined;
        const r = result(p.data);
        if (r.cmd !== cmd) return undefined;
        if (!r.strings.length) return rows;
        rows.push(r.strings);
        return undefined;
    }, long); };
    return {
        /* Who it is: its id (given at pairing; '' before), firmware, room, and how its Wi-Fi is. */
        async who() { const [id = '', firmware = '', room = '', wifi = ''] = await one(C.WHO); return { id, firmware, room, wifi }; },
        async list() {
            const rows = await many(C.LIST);
            const known = rows.map(([ssid = '', state = '']) => ({ ssid, state: ['works', 'untried', 'refused'].includes(state) ? state : 'works' })).filter((k) => k.ssid);
            return { known, current: rows.find((r) => r[2] === 'now')?.[0] ?? '' };
        },
        async add(ssid, password) { const [, replaced = ''] = await one(C.ADD, [ssid, password ?? '']); return { replaced }; },
        async forget(ssid) { await one(C.FORGET, [ssid]); return { ok: true }; },
        async scan(ms = 20000) { return (await many(C.SCAN, [], ms)).map(([ssid = '', rssi = '', secure = '']) => ({ ssid, rssi: Number(rssi), secure: secure === 'YES' })).filter((n) => n.ssid); },
        /* Its state (Improv 0x02): the byte it says (ready, provisioned...). */
        async state() { return exchange(command(C.STATE), (p) => (p.type === TYPE.STATE ? p.data[0] : undefined)); },
        /* The state asked first when a port is opened (what other Improv clients do), not waited for: a box that is busy or restarting is not taken for absent. */
        kick() { writer.write(command(C.STATE)).catch(() => {}); },
        /* Its own restart (0xC6, from its 0.1.54-next.9): it answers, then restarts and the cable drops -- that is the answer, not an error. */
        async restart() { await exchange(command(C.RESTART), (p) => (p.type === TYPE.RESULT && result(p.data).cmd === C.RESTART ? true : undefined), ms, () => true); return { ok: true }; },
        /* Its log (0xC5): every line, or from the line number `from`; a line and its number. */
        async journal(from) { const rows = await many(C.JOURNAL, from ? [String(from)] : []); return rows.map(([line = '', n = '']) => ({ line, n: Number(n) })); },
        /* Where it pairs: kept until the next join, which then pairs too. */
        async app(url, room, code) { await one(C.APP, [url, room ?? '', code]); return { ok: true }; },
        async join(ssid, password) {
            let restarted = false;
            /* The box restarts once its Wi-Fi is set: its cable dropping is the join done, never an error. */
            try { await exchange(command(C.JOIN, [ssid, password ?? '']), (p) => (p.type === TYPE.STATE && p.data[0] === STATE.PROVISIONED ? true : undefined), joinMs, () => { restarted = true; return true; }); }
            /* Nothing for the whole minute: the box did not say why (a password, a network out of range). */
            catch (error) { if (!(error instanceof CableRefusal)) error.why = 'silent-join'; throw error; }
            return restarted ? { ok: true, restarted } : { ok: true };
        },
        /* Let go of every wait: a box that stays silent does not hold the next try. */
        abandon() { generation++; turn = Promise.resolve(); for (const f of [...ends]) { ends.delete(f); f(); } },
        async close() {
            closed = true;
            try { await reading.cancel(); } catch { /* */ }
            try { reading.releaseLock(); } catch { /* */ }
            try { writer.releaseLock(); } catch { /* */ }
        },
    };
}

/* A port opened, put on the link: if the link cannot be made (the streams are locked, the helper does not load), the port is
   closed again before the error goes on -- never left open for the next try to meet (« already open »). */
export async function linkPort(port, loadImprov, opts) {
    try { return { port, link: cableLink(port, await loadImprov(), opts) }; }
    catch (error) { await closePort(port); throw error; }
}
export async function closePort(port) { try { await port?.close?.(); } catch { /* already closed, or still held */ } }

/* The port, chosen by the person (a click only), opened. `polyfill()` loads the WebUSB serial for Android. */
export async function openCable(nav = globalThis.navigator, polyfill = null) {
    const way = cableWay(nav);
    if (!way) return null;
    const serial = way === 'usb' && polyfill ? await polyfill() : nav.serial;
    const port = await serial.requestPort();
    await port.open({ baudRate: 115200 });
    return port;
}

/* After a writing, the box restarts and comes back on USB: its port, kept by the browser, is opened again with no click
   (getPorts asks nobody) -- tried a few times while it comes back. None kept: null, and the page asks for one click. */
export async function reopenCable(nav = globalThis.navigator, polyfill = null, { tries = 1, wait = 500 } = {}) {
    const way = cableWay(nav);
    if (!way) return null;
    const serial = way === 'usb' && polyfill ? await polyfill() : nav.serial;
    for (let i = 0; i < tries; i++) {
        let ports = [];
        try { ports = (await serial?.getPorts?.()) ?? []; } catch { /* none */ }
        for (const port of ports) {
            try { await port.open({ baudRate: 115200 }); return port; } catch { /* busy, or not it: the next one */ }
        }
        if (i + 1 < tries) await new Promise((r) => setTimeout(r, wait));
    }
    return null;
}
