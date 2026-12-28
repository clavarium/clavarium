/* THE VOICE BOX IN ONE STEP (23-12, card #735, mockup boitier-une-etape 2312f): ONE sheet that changes state, wherever it
 * is shown -- the new box's asset sheet (Assets) and the card of a conversation whose AI asked for an installation. One
 * main button a state: Install, (the Wi-Fi is chosen: Connect), Done; five errors, one phrase and one button each.
 *
 *   ready -> run (connection, writing, restart) -> done (« Installed »: the port is not touched again) ...
 *   ... then, by a tap, the Wi-Fi as a step of its own, over the cable (26-12, design 25-12, route B):
 *   run (one search) -> name -> wifi -> join (the box restarts: normal) -> done
 *   a FILE the AI sent (23-12, #734): check -> review (its card: Refuse / Write) -> run ...; or refused (no image: nothing written)
 *   ios   (no cable: the box's own Wi-Fi « Gambeli ») -> ios-page -> done        err: at any step, « Try again »
 *
 * The program (kind, branch) is the one of Settings › Box programs, not asked again. The conversation is the one it
 * was asked from, the name a default one: the pairing code carries both (server/boxes.mjs code()), the box pairs
 * with its room empty. The cable is for this installation only; a box online changes its Wi-Fi without one (app.js).
 *
 * Pure parts exported (test/box-one.test.mjs); the sheet takes what it needs from `deps` (app.js): words, the writing
 * (Tether's device-flash, its lines read as tokens), the cable (boxcable.js), the pairing code, the list of boxes.
 */
export const SEGMENTS = Object.freeze(['connect', 'write', 'restart', 'search']);
export const STATES = Object.freeze(['ready', 'check', 'review', 'refused', 'run', 'name', 'known', 'wifi', 'join', 'done', 'err', 'ios', 'ios-page']);
/* What each error asks for: the button. `install`: the writing again; `wifi`: the networks again; `password`: the
   password again; `wait`: another wait for it to come online. */
export const ERRORS = Object.freeze({
    notfound: { retry: 'install' }, write: { retry: 'install' }, wifi: { retry: 'wifi' }, password: { retry: 'password' }, online: { retry: 'wait' }, join: { retry: 'password' },
});
/* Nothing is an error before two minutes online (the restart is normal); the box is asked about every 3 s. */
export const WAIT = { pairMs: 120_000, pollMs: 3000, settleMs: 3000, joinMs: 60_000, findMs: 30_000, tryMs: 22_000, retryMs: 1500, legMs: 40_000, closeMs: 5000, askMs: 8000, doneMs: 2500, verifyMs: 2500, verifyTries: 8 };
/* What may hang is capped (26-12, « Connexion… » turning with no end): the leg to the box (the code, then the join: the box's own
   join takes 20 s) stops at `legMs`; a close of the port at `closeMs`; a look at the boxes at `askMs`. */
export const within = (promise, ms, fallback) => new Promise((resolve) => { const t = setTimeout(() => resolve(fallback), ms); Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); }); });
/* The four points of the way, in one line: write, name, Wi-Fi, online. Where each state stands (the writing and the search that follows it are the first). */
export const DOTS = Object.freeze(['write', 'name', 'wifi', 'online']);
export const DOT_AT = Object.freeze({ ready: 0, check: 0, review: 0, refused: 0, run: 0, name: 1, known: 2, wifi: 2, join: 3, ios: 2, 'ios-page': 3, done: 4 });
/* The gauge of the writing: it moves toward what was heard (never a jump), and from 99 % on it says "checking" (the box checks what it was given). */
export const VERIFY_AT = 99;
/* Where the gauge stands now: `view` eased toward `heard`; a writing whose every byte is sent is full and checking. */
export function easeView(view, heard) {
    if (heard <= view) return Math.min(view, heard);
    return Math.min(heard, view + Math.max((heard - view) * 0.2, 0.25));
}

/* What Tether's writing says (its words, given by the page as tokens) -> where the gauge is. */
export function flashLine(text) {
    const t = String(text ?? '').trim();
    const m = /^@flash (\d+)/.exec(t);
    if (m) return { seg: 1, pct: Math.min(100, Number(m[1])) };
    if (/^@(port|download|connect)$/.test(t)) return { seg: 0, pct: 0 };
    if (/^@(restart|done)$/.test(t)) return { seg: 2, pct: 0 };
    return null;
}
/* Four fills (%): the segments before the one at hand are full. */
export function gaugeFills({ seg = 0, pct = 0 } = {}) {
    return SEGMENTS.map((_, i) => (i < seg ? 100 : i === seg ? pct : 0));
}
/* What is wrong with the port, in three words for the page: `busy` (open here already, or by another tab or program),
   `none` (nothing was chosen), `silent` (opened, the box does not answer). '' for anything else. */
export function portProblem(error) {
    const m = String(error?.message ?? error ?? '');
    /* Held here by another use of the one cable (boxusb.js): `locked`, its reason in `error.reason`. */
    if (error?.kind === 'busy' && error.reason) return 'locked';
    if (error?.name === 'InvalidStateError' || error?.name === 'NetworkError' || /already open|failed to open|access denied|in use|busy/i.test(m)) return 'busy';
    if (error?.name === 'NotFoundError' || /no device was chosen/i.test(m)) return 'none';
    if (/did not come back/i.test(m)) return 'back';
    if (/did not answer/i.test(m)) return 'silent';
    return '';
}

/* What went wrong, as one of five. `phase`: install | wifi | join. A cause named by the page (`error.kind`) wins. */
export function errorKind(error, phase = 'install') {
    if (error?.kind in ERRORS) return error.kind;
    if (error?.kind === 'busy') return 'notfound';
    const why = String(error?.why ?? '');
    const m = String(error?.message ?? error ?? '');
    if (why === 'connect') return 'password';
    if (why === 'silent-join') return 'join';
    if (why === 'pairing') return 'online';
    if (error?.name === 'NotFoundError' || /no device was chosen|did not answer|no cable|not connected|could not open|failed to open|access denied|no serial/i.test(m)) return 'notfound';
    return phase === 'install' ? 'write' : 'online';
}
/* « Box », « Box 2 »: the first free one. */
export function nextName(existing, base) {
    const taken = new Set((existing ?? []).map(String));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/* ---- THE FILE AN AI SENDS (23-12, #734): read here, before the owner's card; nothing is written without that card ---- */
/* The boxes' images: the chip the bootloader says (byte 12), the whole size (up to the end of the last part, never the settings
   at `nvsAt`), where the partition table (0x8000) and the program (ota_0) are -- Gambeli's partitions.csv. */
export const IMAGE_MODEL = 'waveshare-esp32s3';
export const IMAGES = Object.freeze({ [IMAGE_MODEL]: Object.freeze({ chip: 9, size: 0x820000, tableAt: 0x8000, appAt: 0x20000, nvsAt: 0x820000 }) });
/* What the AI is told when its file is refused: one sentence, English (the owner's card has its own words). */
export const REFUSALS = Object.freeze({
    empty: 'The file is empty.',
    magic: 'Not a box image: it does not start with 0xE9.',
    short: 'Not a whole box image: it is too small (the program alone is not enough).',
    long: 'Too big: it would reach the settings area of the box.',
    chip: 'Made for another chip than this box.',
    table: 'Its partition table does not fit this box.',
    sum: 'Its sha256 is not the one announced.',
    read: 'The file could not be read.',
});
/* The same, as the owner's card says it in English (short, no code). */
const REFUSAL_UI = Object.freeze({ empty: 'The file is empty.', magic: 'This is not a box image.', short: 'Incomplete: not the whole box image.', long: 'Too big: it would touch the settings.', chip: 'Made for another chip than this box.', table: 'It does not fit this box.', sum: 'The sum does not match the announcement.', read: 'The file could not be read.' });
export async function sha256Hex(bytes) {
    const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/* The partition table at `at`: [{ type, sub, offset, size, name }], up to its end mark (0xEB 0xEB) or the first empty line. */
export function readPartitions(bytes, at) {
    const out = [];
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < 95 && at + 32 * (i + 1) <= bytes.length; i++) {
        const o = at + 32 * i;
        if (bytes[o] !== 0xaa || bytes[o + 1] !== 0x50) break;
        let n = ''; for (let k = 12; k < 28 && bytes[o + k]; k++) n += String.fromCharCode(bytes[o + k]);
        out.push({ type: bytes[o + 2], sub: bytes[o + 3], offset: v.getUint32(o + 4, true), size: v.getUint32(o + 8, true), name: n });
    }
    return out;
}
/* The part of a whole image that is the program and its system (up to the box's own `model` zone, the wake word it keeps): what a box
   already installed is given -- its wake word is not written over. An image with no such zone: all of it. */
export function appOnly(bytes, model = IMAGE_MODEL) {
    const m = IMAGES[model];
    const zone = readPartitions(bytes, m.tableAt).find((p) => p.type === 1 && p.name === 'model');
    return zone && zone.offset > m.appAt && zone.offset < bytes.length ? bytes.subarray(0, zone.offset) : bytes;
}
/* The version a program says of itself in its description (at appAt + 32, the version at +16), or '' (none: unknown). */
export function descriptorVersion(bytes, appAt) {
    const at = appAt + 32;
    if (bytes.length < at + 48 || new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true) !== 0xabcd5432) return '';
    let v = ''; for (let k = at + 16; k < at + 48 && bytes[k]; k++) v += String.fromCharCode(bytes[k]);
    v = v.replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 20);
    return /^\d+\.\d+\.\d+/.test(v) ? v : '';
}
/* Is this file a whole image of this box's model? { ok: true, version, size, model } (version '' = unknown), or { ok: false, why }. */
export function reviewImage(bytes, model = IMAGE_MODEL) {
    const m = IMAGES[model];
    if (!bytes?.length) return { ok: false, why: 'empty' };
    if (bytes[0] !== 0xe9) return { ok: false, why: 'magic' };
    if (bytes.length < m.size) return { ok: false, why: 'short' };
    if (bytes.length > m.size) return { ok: false, why: 'long' };
    if (bytes[12] + bytes[13] * 256 !== m.chip) return { ok: false, why: 'chip' };
    const parts = readPartitions(bytes, m.tableAt);
    const app = parts.find((p) => p.type === 0 && p.sub === 0x10 && p.offset === m.appAt);
    const nvs = parts.find((p) => p.type === 1 && p.sub === 2);
    if (!app || (nvs && nvs.offset !== m.nvsAt)) return { ok: false, why: 'table' };
    return { ok: true, version: descriptorVersion(bytes, m.appAt), size: bytes.length, model };
}

const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== '') e.textContent = text; return e; };
const bars = (rssi, say) => {
    const n = rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -78 ? 2 : 1;
    const s = el('span', 'bo-bars'); s.setAttribute('role', 'img'); s.dataset.n = String(n);
    s.setAttribute('aria-label', say('bo-signal', 'Signal {n} of 4', { n }));
    for (let i = 1; i <= 4; i++) { const b = el('i'); if (i <= n) b.className = 'on'; s.append(b); }
    return s;
};

/* The sheet. deps: say, name, where, mode ('asset'|'job'), way(), program(), flash({root, words}), reopen({click}) -> { port, link, release? } (release: hands the one cable back),
   pairCode({origin}), boxes(), whereName(where), onDone(made), onCancel(), report(ok, text), expert(), origin, timing?,
   verify() -> { ok, text } (one gesture: the box is looked for again and checked after the writing), oneGesture (it starts by itself and closes by itself),
   windowOn() (inside the USB authorization window: a checked file is written, a job starts, with no tap),
   file() -> { bytes, file?, declared?, box? } (a file the AI sent: its card comes first, nothing is written before Write),
   choices() -> { list: [{id, name}], chosen } and choose(id) (the programs by name, #734), programWhere() (the repository and branch, said), bootImage() (the address of the picture of its BOOT button, or '') */
export function boxSheet(deps) {
    const { say } = deps;
    const timing = { ...WAIT, ...(deps.timing ?? {}) };
    const S = { dot: 0, view: 0, verifying: false, nameTyped: '', who: null, state: deps.mode === 'job' && deps.file ? 'check' : 'ready', file: null, validated: false, fill: { seg: 0, pct: 0 }, nets: [], chosen: '', password: '', shown: false, joined: '', err: null, made: null, note: '', needPort: false, cable: null, since: 0, started: 0, page: null, busy: false, phase: 'install', attempt: 0 };
    let timer = 0; let ticker = 0; let watcher = null; let gone = false;
    /* What each step took, told to the server's journal (milliseconds and a word; never a name, a password or a key). */
    const T = {};
    const begin = (n) => { T[n] = Date.now(); };
    const end = (n, result = 'ok', extra = {}) => { if (!(n in T)) return; const ms = Date.now() - T[n]; delete T[n]; try { deps.step?.({ step: n, ms, result, ...extra }); } catch { /* the journal is not the way */ } };
    const endAll = (result) => { for (const n of Object.keys(T)) end(n, result); };
    const root = el('div', 'bo-sheet'); root.dataset.state = S.state;
    const stop = () => { if (timer) { clearInterval(timer); timer = 0; } if (ticker) { clearInterval(ticker); ticker = 0; } };
    /* « Installed » with the Wi-Fi still to come, and the search for the box on the cable, stand at the second point (the name): the writing is behind. */
    const go = (state) => { S.state = state; if (state in DOT_AT) S.dot = (state === 'done' && S.flashed && !deps.flashOnly) || (state === 'run' && S.resume) ? 1 : DOT_AT[state]; stop(); paint(); };

    /* ---- what each state draws ---- */
    const head = (pill, tone) => {
        const h = el('div', 'bo-head');
        const nm = el('span', 'bo-nm'); nm.append(el('span', 'bo-path', say('bo-path', 'Assets')), el('b', 'bo-name', S.made?.name ?? deps.name));
        /* The state is the kit's chip (KIT.Chips): tone ok / need / bad. */
        const st = globalThis.clavariumKit.Chips([{ text: pill, tone: ({ go: 'need' })[tone] ?? tone }]); st.setAttribute('role', 'status');
        h.append(nm, st);
        const out = document.createDocumentFragment(); out.append(h);
        if (!['check', 'review', 'refused', 'ios', 'ios-page'].includes(S.state)) {
            const ol = el('ol', 'bo-dots'); ol.setAttribute('aria-label', say('bo-dots', 'Steps'));
            const words = [say('bo-dot-write', 'Install'), say('bo-dot-name', 'Name'), say('bo-dot-wifi', 'Wi-Fi'), say('bo-dot-online', 'Online')];
            words.forEach((w, i) => { const li = el('li', i < S.dot ? 'done' : i === S.dot ? 'now' : ''); li.append(globalThis.clavariumKit.StatusDot({ state: i < S.dot ? 'ok' : i === S.dot ? 'work' : 'sleep' }), el('span', '', w)); if (i === S.dot) li.setAttribute('aria-current', 'step'); ol.append(li); });
            out.append(ol);
        }
        return out;
    };
    const shownFills = () => gaugeFills(S.fill.seg === 1 ? { seg: 1, pct: S.verifying ? 100 : S.view } : S.fill);
    const gauge = (calm = false) => {
        const g = el('div', `bo-gauge${calm || S.verifying ? ' calm' : ''}`); g.setAttribute('role', 'progressbar');
        const fills = shownFills();
        g.setAttribute('aria-valuenow', String(Math.round(fills.reduce((a, b) => a + b, 0) / 4))); g.setAttribute('aria-valuemin', '0'); g.setAttribute('aria-valuemax', '100');
        for (const f of fills) { const i = el('i'); const b = el('b'); b.style.width = `${f}%`; i.append(b); g.append(i); }
        return g;
    };
    const big = (text, act, onClick) => { const b = el('button', 'primary bo-main', text); b.type = 'button'; b.dataset.act = act; b.disabled = S.busy; b.addEventListener('click', onClick); return b; };
    const refuseButton = (text, act, onClick) => { const b = el('button', 'bo-refuse', text); b.type = 'button'; b.dataset.act = act; b.addEventListener('click', onClick); return b; };
    const quiet = (text, act, onClick) => { const b = el('button', 'bo-quiet', text); b.type = 'button'; b.dataset.act = act; b.addEventListener('click', onClick); return b; };
    const segWord = (seg) => (seg === 1 && S.verifying ? say('bo-seg-verify', 'Checking…') : ({
        0: say('bo-seg-connect', 'Connection'), 1: say('bo-seg-write', 'Writing'), 2: say('bo-seg-restart', 'Restart'), 3: say('bo-seg-search', 'Looking for Wi-Fi'),
    })[seg]);
    const leftWord = () => {
        /* The writing says how far it is, in percent: a time left would be a guess. */
        if (S.fill.seg !== 1 || S.verifying) return '';
        return say('bo-pct', '{n} %', { n: Math.round(S.view) });
    };
    /* « Step 2 of 4 », and for the wait whose length is not known, how long it may be. */
    const waiting = () => S.fill.seg === 1 && S.verifying;
    const stepWord = () => `${say('bo-step-of', 'Step {n} of 4', { n: S.fill.seg + 1 })}${waiting() ? ` \u00b7 ${say('bo-about-1min', 'about 1 minute')}` : ''}`;
    const footer = (body) => {
        const f = el('div', 'bo-foot');
        if (S.state === 'ready') {
            if (deps.mode === 'job') f.append(quiet(say('bo-cancel', 'Cancel'), 'cancel', () => { gone = true; deps.onCancel?.(); }));
            if (deps.mode !== 'job' && deps.way?.()) f.append(quiet(say('bo-resume', 'Already installed? Wi-Fi only'), 'resume', () => void resume()));
            if (deps.expert) f.append(quiet(`${say('bo-expert', 'Step by step')} ▸`, 'expert', () => deps.expert()));
        }
        if (f.childNodes.length) body.append(f);
    };

    /* The file's card: what it is, in rows (the sum short, the whole one in the details). */
    const sizeWord = (n) => {
        const dec = say('bo-file-dec', '.');
        return n >= 1048576 ? say('bo-file-mb', '{n} MB', { n: (n / 1048576).toFixed(1).replace('.', dec) }) : say('bo-file-kb', '{n} KB', { n: Math.max(1, Math.round(n / 1024)) });
    };
    function facts() {
        const f = S.file; const dl = el('div', 'bo-facts');
        const row = (k, label, value, cls = '') => { const r = el('div', 'bo-fact'); r.dataset.fact = k; r.append(el('span', 'bo-fl', label), el('span', `bo-fv ${cls}`.trim(), value)); dl.append(r); return r; };
        row('name', say('bo-file-name', 'File'), f.name || say('bo-file-noname', 'No name'));
        row('size', say('bo-file-size', 'Size'), sizeWord(f.size));
        row('sum', say('bo-file-sum', 'sha256 sum'), `${f.sha.slice(0, 8)}…${f.sha.slice(-8)}`, 'bo-mono').querySelector('.bo-fv').title = f.sha;
        row('version', say('bo-file-version', 'Version'), f.version || say('bo-file-noversion', 'unknown'));
        row('box', say('bo-file-box', 'Box'), f.box || say('bo-file-new', 'New box'));
        row('from', say('bo-file-from', 'Sent by'), say('bo-file-ai', 'the AI of “{name}”', { name: deps.whereName?.(deps.where) ?? deps.where }));
        return dl;
    }
    const refusalWord = (why) => say(`bo-ref-${why}`, REFUSAL_UI[why] ?? REFUSAL_UI.read);
    /* The file is fetched, read and judged here; a file that is no image ends the request at once, the AI told in one sentence. */
    async function load() {
        let v; let f = {};
        try {
            f = await deps.file();
            const sha = await sha256Hex(f.bytes);
            v = reviewImage(f.bytes);
            if (v.ok && f.declared && String(f.declared).toLowerCase() !== sha) v = { ok: false, why: 'sum' };
            S.file = { name: String(f.file ?? '').trim(), size: f.bytes.length, sha, version: v.version ?? '', box: f.box ?? '' };
        } catch { v = { ok: false, why: 'read' }; }
        if (gone) return;
        if (!v.ok) { S.refusal = v.why; deps.report?.(false, `Refused, nothing was written: ${REFUSALS[v.why]}`); go('refused'); return; }
        /* Inside the USB authorization window the owner already said yes: a file that passed the checks above (the image's own
           bytes: start, size, chip, partition table) is written at once, its box named in the bar; else the card as before. */
        if (deps.windowOn?.()) { S.validated = true; void install(); return; }
        go('review');
    }
    /* Refuse: nothing was written, the AI is told, the card goes. */
    function refuse() { gone = true; deps.report?.(false, 'Refused by the owner: nothing was written.'); deps.onCancel?.({ reported: true }); }

    function paint() {
        root.dataset.state = S.state;
        const body = el('div', 'bo-body');
        const grow = el('div', 'bo-grow');
        let pill = say('bo-st-ready', 'To install'); let tone = '';
        if (S.state === 'check') {
            pill = say('bo-st-file', 'To check');
            body.append(el('h3', '', say('bo-file-checking', 'Checking the file…')));
        } else if (S.state === 'review') {
            pill = say('bo-st-file', 'To check'); tone = 'need';
            body.append(el('h3', '', say('bo-file-h', 'Write this file to the box?')));
            grow.append(facts(), el('p', 'bo-lead', say('bo-file-does', 'This file will be written to the box.')));
            { const d = el('details', 'bo-more'); d.append(el('summary', '', say('bo-details', 'Details')), el('p', 'bo-small bo-mono bo-sum', S.file.sha)); grow.append(d); }
            const two = el('div', 'bo-two');
            const no = el('button', 'bo-refuse', say('bo-file-refuse', 'Refuse')); no.type = 'button'; no.dataset.act = 'refuse'; no.addEventListener('click', () => refuse());
            const yes = el('button', 'primary bo-main', say('bo-file-write', 'Write')); yes.type = 'button'; yes.dataset.act = 'write'; yes.disabled = S.busy; yes.addEventListener('click', () => { S.validated = true; void install(); });
            two.append(no, yes); grow.append(two);
        } else if (S.state === 'refused') {
            pill = say('bo-st-refused', 'Refused'); tone = 'bad';
            const hd = el('div', 'bo-hd'); hd.append(el('span', 'bo-ic bad', '!'), el('h3', '', say('bo-file-refused-h', 'File refused')));
            body.append(hd);
            grow.append(el('p', 'bo-lead', refusalWord(S.refusal)), el('p', 'bo-small', say('bo-file-nothing', 'Nothing was written.')));
            grow.append(refuseButton(say('bo-file-close', 'Close'), 'close', () => { gone = true; deps.onCancel?.({ reported: true }); }));
        } else if (S.state === 'ready') {
            body.append(el('h3', '', say('bo-ready-h', 'Plug the box in by USB')));
            const installBtn = big(say('bo-install', 'Install'), 'install', () => void install());
            const prog = deps.program?.();
            if (S.note) {
                grow.append(installBtn);
                grow.append(el('p', 'bo-small bo-note', S.note));
                /* No program here: where to add it (an administrator), or whom to ask (a member). */
                if (S.noProgram) {
                    if (deps.programs) { const add = el('button', 'quiet bo-add-program', `${say('bo-add-program', 'Add the program')} \u203a`); add.type = 'button'; add.dataset.act = 'add-program'; add.addEventListener('click', () => void deps.programs()); grow.append(add); }
                    else grow.append(el('p', 'bo-small bo-ask-admin', say('bo-ask-admin', 'Ask your administrator.')));
                }
            }
            else {
                /* Several programs: the choice, BY NAME, the default already there; one: its name, said. (#734) */
                const choices = deps.choices?.();
                if (choices?.list?.length > 1 && deps.mode !== 'job') {
                    const pickRow = el('label', 'bo-prog'); pickRow.append(el('span', '', say('bp-pick', 'Program')));
                    const sel = el('select'); sel.dataset.act = 'program'; sel.setAttribute('aria-label', say('bp-pick', 'Program'));
                    for (const c of choices.list) { const o = el('option', '', c.name); o.value = c.id; if (c.id === choices.chosen) o.selected = true; sel.append(o); }
                    sel.addEventListener('change', async () => { S.busy = true; paint(); try { await deps.choose?.(sel.value); } finally { S.busy = false; paint(); } });
                    sel.disabled = S.busy; pickRow.append(sel); grow.append(pickRow);
                } else if (prog) {
                    grow.append(el('p', 'bo-small bo-program', say('bo-program', 'Program: {name}', { name: prog })));
                    const where = deps.programWhere?.(); if (where) grow.append(el('p', 'bo-small bo-where', where));
                }
                /* The program is seen first, then the button (the validated mockup). */
                grow.append(installBtn);
            }
        } else if (S.state === 'run') {
            pill = S.resume ? say('bo-st-find', 'Looking') : say('bo-st-run', 'Installing'); tone = 'go';
            body.append(el('h3', '', S.resume ? say('bo-find-h', 'Looking for the box') : say('bo-run-h', 'Installing')));
            const line = el('div', 'bo-gline'); line.append(el('b', '', segWord(S.fill.seg)), el('span', 'bo-left', leftWord()));
            grow.append(gauge(), line, el('p', 'bo-small bo-stepline', stepWord()), el('div', 'bo-cancel-slot'));
            body.append(grow, el('div', 'bo-keep', say('bo-keep', 'Keep the cable in and this page open.')));
            queueMicrotask(() => paintRun());
            root.replaceChildren(head(pill, tone), body); return;
        } else if (S.state === 'name') {
            pill = say('bo-st-name', 'To name'); tone = 'ok';
            body.append(el('h3', '', say('bo-name-h', 'Name it')));
            const f = el('div', 'bo-field'); const input = el('input'); input.value = S.nameTyped || deps.name; input.maxLength = 40; input.autocomplete = 'off'; input.spellcheck = false; input.dataset.act = 'name'; input.setAttribute('aria-label', say('bo-name-h', 'Name it'));
            input.addEventListener('input', () => { S.nameTyped = input.value; });
            f.append(input);
            const rooms = [say('bx-room-living', 'Living room'), say('bx-room-kitchen', 'Kitchen'), say('bx-room-bedroom', 'Bedroom'), say('bx-room-office', 'Office')];
            const chips = globalThis.clavariumKit.Segmented({ options: rooms.map((c) => ({ value: c, label: c })), value: rooms.includes(input.value) ? input.value : '', label: say('bo-name-h', 'Name it'), cls: 'bo-rooms', onChange: (c) => { input.value = c; S.nameTyped = c; } });
            grow.append(f, chips, big(say('bo-continue', 'Continue'), 'name-next', () => { S.nameTyped = input.value.trim().slice(0, 40) || deps.name; go('wifi'); }));
            queueMicrotask(() => input.focus());
        } else if (S.state === 'known') {
            pill = say('bo-st-known', 'Online'); tone = 'ok';
            body.append(el('h3', '', say('bo-known-h', 'It already has a Wi-Fi')));
            grow.append(big(say('bo-known-change', 'Change the Wi-Fi'), 'change-wifi', () => go('wifi')), refuseButton(say('bo-known-stop', 'Stop'), 'stop', () => { gone = true; void closeCable(); deps.onCancel?.(); }));
        } else if (S.state === 'wifi') {
            pill = say('bo-st-pick', 'Wi-Fi to choose'); tone = 'ok';
            if (S.needPort) {
                body.append(el('h3', '', say('bo-port-h', 'The box restarted')));
                grow.append(el('p', 'bo-small bo-port-help', say('bo-port-help', 'Tap the button, then pick the box in the list.')), big(say('bo-port', 'Choose the box'), 'port', () => void reopenByClick()));
            } else {
                body.append(el('h3', '', say('bo-wifi-h', 'Choose the Wi-Fi')));
                grow.append(...wifiList());
            }
        } else if (S.state === 'join') {
            pill = say('bo-st-join', 'Connecting'); tone = 'go';
            body.append(el('h3', '', say('bo-join-h', 'The box restarts, please wait')));
            const line = el('div', 'bo-gline'); line.append(el('b', '', say('bo-joining', 'Connecting to “{name}”', { name: S.joined })), el('span', '', say('bo-about-min', 'about 1 min')));
            grow.append(gauge(true), line);
            body.append(grow, el('div', 'bo-keep calm', say('bo-calm', 'It restarts by itself: that is normal.')));
            root.replaceChildren(head(pill, tone), body); return;
        } else if (S.state === 'done') {
            pill = S.flashed ? say('bo-st-wifi', 'Installed') : say('bo-st-done', 'Online'); tone = 'ok';
            const hd = el('div', 'bo-hd'); hd.append(el('span', 'bo-ic ok', '✓'), el('h3', '', S.flashed ? say('bo-flashed-h', 'The box is installed') : S.rejoined ? say('bo-rejoined-h', 'Wi-Fi changed') : say('bo-done-h', 'The box is online')));
            body.append(hd);
            if (!S.flashed && !S.rejoined) grow.append(el('p', 'bo-small', say('bo-done-in', 'It speaks in: {where}', { where: deps.whereName?.(S.made?.where ?? deps.where) ?? '' })), );
            const wifiNext = S.flashed && !deps.flashOnly;
            if (wifiNext) grow.append(el('p', 'bo-lead bo-replug', say('bo-replug', 'Unplug the box, then plug it back in')), big(say('bo-to-wifi', 'Set up Wi-Fi'), 'wifi', () => void resume()));
            const finish = () => { gone = true; if (S.flashed && !S.told) { S.told = true; deps.report?.(true, `${S.report}; Wi-Fi not set up`); } deps.onDone?.(S.made); };
            /* The AI's file, written with no Wi-Fi: the card closes by itself (install()), no button left to tap. */
            if (!(deps.flashOnly && (deps.mode === 'job' || deps.oneGesture) && S.flashed)) grow.append(wifiNext ? quiet(say('bo-finish', 'Done'), 'finish', finish) : big(say('bo-finish', 'Done'), 'finish', finish));
        } else if (S.state === 'ios') {
            body.append(el('h3', '', say('bo-ios-h', 'Plug the box into power')));
            grow.append(el('p', 'bo-lead', say('bo-ios-1', 'Join the box Wi-Fi “Gambeli”.')), el('p', 'bo-lead', say('bo-ios-2', 'Then come back here.')),
                big(say('bo-ios-done', 'Done'), 'ios-done', () => void iosDone()), el('p', 'bo-small', say('bo-ios-note', 'No cable: the program must be in it already.')));
        } else if (S.state === 'ios-page') {
            pill = say('bo-st-join', 'Connecting'); tone = 'go';
            body.append(el('h3', '', say('bo-page-h', 'Open the box page')));
            const p = S.page;
            if (p?.link) {
                const a = el('a', 'primary bo-main bo-link', say('bo-page-open', 'Open the page')); a.href = p.link; a.target = '_blank'; a.rel = 'noopener'; a.dataset.act = 'open-page';
                grow.append(a);
                if (p.qr) { const q = el('div', 'bo-qr'); q.innerHTML = p.qr; grow.append(q, el('p', 'bo-small bo-qr-note', say('bo-qr-note', 'Or scan it with your phone.'))); }
            }
            grow.append(el('p', 'bo-small', say('bo-page-then', 'Then tell it your home Wi-Fi.')), el('p', 'bo-small bo-wait', say('bo-page-wait', 'Waiting for it to show up…')));
            if (p?.code) { const d = el('details', 'bo-more'); d.append(el('summary', '', say('bo-details', 'Details')), el('p', 'bo-small', say('bo-code', 'Code: {code}', { code: p.code })), el('p', 'bo-small bo-key', p.key ?? '')); grow.append(d); }
        } else if (S.state === 'err') {
            pill = say('bo-st-err', 'To redo'); tone = 'bad';
            root.dataset.kind = S.err.kind;
            const w = errWords(S.err.kind, S.err.phase, S.err.sub);
            const hd = el('div', 'bo-hd'); hd.append(el('span', 'bo-ic bad', '!'), el('h3', '', w.title));
            body.append(hd);
            grow.append(el('p', 'bo-lead', w.line));
            /* The picture the CHOSEN program brings of its BOOT button (none: nothing, never one of ours). */
            const pic = S.err.kind === 'notfound' && S.err.phase !== 'wifi' && S.err.phase !== 'join' ? deps.bootImage?.() : '';
            if (pic) { const f = el('figure', 'bo-bootimg'); const i = el('img'); i.src = pic; i.alt = say('bo-boot-alt', 'BOOT button'); i.loading = 'lazy'; i.decoding = 'async'; i.referrerPolicy = 'no-referrer'; f.append(i); grow.append(f); }
            grow.append(big(w.button, 'retry', () => void retry()));
            { const d = el('details', 'bo-more'); d.append(el('summary', '', say('bo-details', 'Details')));
                if (S.err.kind === 'notfound' && S.err.phase !== 'wifi' && S.err.phase !== 'join') d.append(el('p', 'bo-small', say('bo-boot-help', 'Hold the BOOT button while plugging in.')));
                if (S.err.detail) d.append(el('p', 'bo-small bo-detail', S.err.detail));
                grow.append(d); }
        }
        if (S.state !== 'err') delete root.dataset.kind;
        body.append(grow); footer(body);
        root.replaceChildren(head(pill, tone), body);
        if (S.state === 'wifi' && S.chosen) queueMicrotask(() => root.querySelector('.bo-pick input')?.focus());
    }
    /* Five errors: the words, literally, one phrase and one button each. */
    function errWords(kind, phase, sub = '') {
        /* The port itself said what is wrong: in use elsewhere, nothing chosen, the box silent (Wi-Fi only; after a writing the advice is to plug it again) -- one short line each. */
        if (kind === 'notfound' && sub === 'back') return { title: say('bo-err-back-title', 'Box not back'), line: say('bo-err-back-line', 'Not back after 1 min: unplug it, plug it back in.'), button: say('bo-err-notfound-button', 'Try again') };
        if (kind === 'notfound' && sub === 'locked') return { title: say('bo-err-locked-title', 'Box in use'), line: say('bo-err-locked-line', 'Used here for something else: wait for it to end.'), button: say('bo-err-notfound-button', 'Try again') };
        if (kind === 'notfound' && sub === 'busy') return { title: say('bo-err-notfound-title', 'Box not found'), line: say('bo-err-busy-line', 'Port in use: close the other tab or program.'), button: say('bo-err-notfound-button', 'Try again') };
        if (kind === 'notfound' && (phase === 'wifi' || phase === 'join') && sub === 'none') return { title: say('bo-err-notfound-title', 'Box not found'), line: say('bo-err-none-line', 'No box chosen: pick it in the list.'), button: say('bo-err-find-button', 'Search again') };
        if (kind === 'notfound' && (phase === 'wifi' || phase === 'join') && sub === 'silent' && S.resume) return { title: say('bo-err-notfound-title', 'Box not found'), line: say('bo-err-silent-line', 'The box does not answer: unplug it, plug it back in.'), button: say('bo-err-find-button', 'Search again') };
        if (kind === 'notfound' && (phase === 'wifi' || phase === 'join')) return { title: say('bo-err-notfound-title', 'Box not found'), line: say('bo-err-find-line', 'Unplug the box and plug it back in, without pressing BOOT.'), button: say('bo-err-find-button', 'Search again') };
        switch (kind) {
        case 'notfound': return { title: say('bo-err-notfound-title', 'Box not found'), line: say('bo-err-notfound-line', 'Data cable? Else hold BOOT (red, 2) while plugging in.'), button: say('bo-err-notfound-button', 'Try again') };
        case 'write': return { title: say('bo-err-write-title', 'Writing interrupted'), line: say('bo-err-write-line', 'No harm: we start again, nothing breaks.'), button: say('bo-err-write-button', 'Try again') };
        case 'wifi': return { title: say('bo-err-wifi-title', 'Your Wi-Fi does not show up'), line: say('bo-err-wifi-line', 'The box only sees 2.4 GHz.'), button: say('bo-err-wifi-button', 'Look again') };
        case 'password': return { title: say('bo-err-password-title', 'Password refused'), line: say('bo-err-password-line', 'Check password (kept), 2.4 GHz, distance.'), button: say('bo-err-password-button', 'Try again') };
        case 'join': return { title: say('bo-err-join-title', 'No connection'), line: say('bo-err-join-line', 'Password? 2.4 GHz? Distance? Else unplug, replug.'), button: say('bo-err-join-button', 'Try again') };
        default: return { title: say('bo-err-online-title', 'Not online yet'), line: say('bo-err-online-line', 'It restarted but cannot reach Clavarium.'), button: say('bo-err-online-button', 'Try again') };
        }
    }
    function wifiList() {
        const out = [];
        const pick = S.nets.find((n) => n.ssid === S.chosen);
        const row = (n) => { const b = el('button', 'bo-net'); b.type = 'button'; b.dataset.ssid = n.ssid; b.append(bars(n.rssi, say), el('span', 'bo-n', n.ssid)); b.addEventListener('click', () => { if (S.chosen !== n.ssid) S.password = ''; S.chosen = n.ssid; paint(); }); return b; };
        if (pick) {
            const card = el('form', 'bo-pick'); card.autocomplete = 'off';
            const top = el('div', 'bo-net bo-chosen'); top.append(bars(pick.rssi, say), el('span', 'bo-n', pick.ssid));
            card.append(top);
            if (pick.secure) {
                const f = el('div', 'bo-field'); const input = el('input'); input.type = S.shown ? 'text' : 'password'; input.value = S.password; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('aria-label', say('bo-pass', 'Password'));
                input.addEventListener('input', () => { S.password = input.value; });
                const see = el('button', 'bo-see', S.shown ? say('bo-hide', 'Hide') : say('bo-show', 'Show')); see.type = 'button'; see.addEventListener('click', () => { S.shown = !S.shown; input.type = S.shown ? 'text' : 'password'; see.textContent = S.shown ? say('bo-hide', 'Hide') : say('bo-show', 'Show'); });
                f.append(input, see); card.append(f);
                card.append(el('p', 'bo-small', say('bo-pass-where', 'It goes only to the box.')));
            }
            const go = el('button', 'primary bo-main', say('bo-connect', 'Connect')); go.type = 'submit'; go.dataset.act = 'connect';
            /* A Wi-Fi password has 8 characters at least: Connect waits for them. */
            go.disabled = pick.secure && S.password.length < 8;
            const field = card.querySelector('input'); if (field) field.addEventListener('input', () => { go.disabled = S.password.length < 8; });
            card.append(go);
            card.addEventListener('submit', (event) => { event.preventDefault(); void connect(); });
            out.push(card);
        }
        out.unshift(el('p', 'bo-small bo-count', S.nets.length === 1 ? say('bo-count-one', '1 network found') : say('bo-count', '{n} networks found', { n: S.nets.length })));
        const rest = el('div', 'bo-nets');
        for (const n of S.nets) if (n.ssid !== S.chosen) rest.append(row(n));
        if (rest.childNodes.length) out.push(rest);
        out.push(el('p', 'bo-small bo-24', say('bo-24', 'Only 2.4 GHz Wi-Fi.')));
        return out;
    }

    /* ---- the run ---- */
    const fail = (error, phase = S.phase) => {
        stop();
        const kind = errorKind(error, phase);
        endAll(kind);
        S.err = { kind, phase, detail: String(error?.message ?? error ?? ''), sub: kind === 'notfound' ? portProblem(error) : '' };
        /* « Try again » for these opens the port anew: it is closed first, never left open for it to meet. */
        if (kind === 'notfound' || kind === 'write') void closeCable();
        if (kind === 'password' || kind === 'wifi' || kind === 'join') S.dot = DOT_AT.wifi;
        S.busy = false; go('err');
    };
    const TOKENS = { 'choose-port': '@port', download: '@download', connect: '@connect', flash: '@flash {pct}', restart: '@restart', done: '@done' };
    async function install() {
        if (S.busy) return;
        /* A file the AI sent is written only after the owner's card. */
        if (deps.mode === 'job' && deps.file && !S.validated) return;
        if (!deps.way()) { go('ios'); return; }
        const prog = await deps.programInfo?.();
        if (prog && prog.present === false && (deps.mode !== 'job' || deps.namedProgram)) { S.note = say('bo-no-program', 'No program.'); S.noProgram = true; paint(); return; }
        S.phase = 'install'; S.aborted = false; S.dot = 0; S.resume = false; S.busy = true; S.note = ''; S.noProgram = false; S.fill = { seg: 0, pct: 0 }; S.view = 0; S.verifying = false; S.started = Date.now(); begin('write'); go('run'); ticker = setInterval(tick, 100);
        /* Tether's writing draws its own lines into a root nobody sees; its words are tokens read here. */
        const hidden = document.createElement('div');
        watcher = new MutationObserver(() => {
            const f = flashLine(hidden.querySelector('.tether-flash-line')?.textContent);
            if (!f) return;
            if (f.seg === 1 && S.fill.seg !== 1) S.started = Date.now();
            if (f.seg !== 1) { end('verify'); end('write'); S.verifying = false; S.view = 0; }
            S.fill = f; if (S.state === 'run') paintRun();
        });
        watcher.observe(hidden, { subtree: true, childList: true, characterData: true });
        let r;
        try { r = await deps.flash({ root: hidden, words: TOKENS }); } catch (error) { r = { ok: false, text: String(error?.message ?? error), error }; }
        watcher.disconnect(); watcher = null;
        S.busy = false;
        if (gone) return;
        if (S.aborted) { S.aborted = false; paint(); return; }
        if (!r?.ok) { fail(r?.error ?? new Error(r?.text ?? 'failed'), 'install'); return; }
        S.report = String(r.text ?? '');
        end('verify'); end('write');
        /* The writing ends here: « Installed », the port not touched again. The Wi-Fi is a step of its own, started by a tap
           (resume); an AI that wanted no Wi-Fi is answered now, the others when the box is online or the owner stops. */
        S.flashed = true;
        /* One gesture (« Program the box »): the box is looked for again and checked before « Installed » -- written is not yet working. */
        if (deps.verify && !(await verifyAfter())) return;
        finishInstall();
    }
    /* After a writing, once: the box comes back on its cable and says what it runs (deps.verify() -> { ok, text }). */
    async function verifyAfter() {
        S.phase = 'wifi'; S.resume = true; S.busy = true; S.fill = { seg: 3, pct: 0 }; begin('find'); go('run');
        let v;
        try { v = await deps.verify(); } catch (error) { v = { ok: false, text: String(error?.message ?? error) }; }
        S.resume = false; S.busy = false;
        if (gone) return false;
        if (!v?.ok) { end('find', 'back'); fail(Object.assign(new Error(v?.text || 'the box did not come back'), { kind: 'notfound', phase: 'verify' }), 'verify'); return false; }
        end('find', 'ok');
        return true;
    }
    /* « Installed »: the AI is answered when no Wi-Fi follows, and its card (or the one-gesture sheet) closes by itself. */
    function finishInstall() {
        if (deps.flashOnly) { S.told = true; deps.report?.(true, S.report); }
        go('done');
        if (deps.flashOnly && (deps.mode === 'job' || deps.oneGesture)) setTimeout(() => { if (!gone && S.state === 'done') { gone = true; deps.onDone?.(S.made); } }, timing.doneMs);
    }
    /* Each tenth of a second: the gauge eases toward what the writing said; every byte sent, it says it checks; the search counts down. */
    function tick() {
        if (S.state !== 'run') return;
        if (S.fill.seg === 1) {
            S.view = easeView(S.view, S.fill.pct);
            if (S.fill.pct >= VERIFY_AT && !S.verifying) { S.verifying = true; end('write'); begin('verify'); }
        }
        paintRun();
    }
    /* Cancel while it checks or looks: the start again; a writing in hand ends by itself, and the start waits for it. */
    function cancelRun() {
        S.aborted = true; endAll('cancel'); S.verifying = false; S.view = 0;
        if (S.phase === 'install') { go('ready'); return; }   /* S.busy holds until the writing returns */
        S.busy = false; void closeCable(); go('ready');
    }
    /* The gauge and its line move without drawing the sheet again. */
    function paintRun() {
        const g = root.querySelector('.bo-gauge'); if (!g) return;
        const fills = shownFills();
        g.classList.toggle('calm', S.verifying);
        g.querySelectorAll('b').forEach((b, i) => { b.style.width = `${fills[i]}%`; });
        g.setAttribute('aria-valuenow', String(Math.round(fills.reduce((a, b) => a + b, 0) / 4)));
        const line = root.querySelector('.bo-gline'); if (line) { line.firstChild.textContent = segWord(S.fill.seg); line.lastChild.textContent = leftWord(); }
        const step = root.querySelector('.bo-stepline'); if (step) step.textContent = stepWord();
        /* A quiet way out while it checks: back to the start, nothing more written. */
        const slot = root.querySelector('.bo-cancel-slot');
        if (slot) {
            if (waiting() && !slot.firstChild) slot.append(quiet(say('bo-cancel-run', 'Cancel'), 'cancel', () => cancelRun()));
            else if (!waiting() && slot.firstChild) slot.replaceChildren();
        }
    }
    /* Found: its name first (a box already on a Wi-Fi asks if it is to change), the Wi-Fi last. */
    function afterFound() {
        S.busy = false;
        if (S.resume && S.who && /^(online|wifi)$/.test(S.who.wifi)) go('known');
        else go('name');
    }
    async function scan(c, ms = 20000) {
        S.cable = c;
        /* A box just started often hears nothing at its first scans: ask once more before saying so. */
        let nets = [];
        for (let i = 0; i < 2 && !nets.length; i++) {
            if (i) await sleep(timing.retryMs);
            if (gone || S.aborted) return;
            nets = (await c.link.scan(ms)).sort((x, y) => y.rssi - x.rssi);
        }
        if (!nets.length) throw Object.assign(new Error('no network heard'), { kind: 'wifi' });
        S.nets = nets; S.needPort = false;
    }
    async function reopenByClick() {
        S.phase = 'wifi';
        try { S.busy = true; paint(); await closeCable(); const c = await deps.reopen({ click: true }); if (!c) throw Object.assign(new Error('no device was chosen'), { kind: 'notfound' }); await scan(c); afterFound(); } catch (error) { fail(error, 'wifi'); }
    }
    /* Only the Wi-Fi (the program is written already): the box on the cable, asked who it is, then its name and its Wi-Fi. */
    async function resume() {
        if (S.busy) return;
        S.phase = 'wifi'; S.aborted = false; S.dot = 1; S.resume = true; S.flashed = false; S.busy = true; S.view = 0; S.verifying = false; S.who = null; S.fill = { seg: 3, pct: 0 };
        /* A port still open from before is closed first, then the browser is asked (the click is what lets it). */
        const asking = closeCable().then(() => deps.reopen({ click: true }));
        begin('find'); go('run');
        let c = null;
        const stale = () => gone || S.aborted;
        try {
            c = await asking;
            if (!c) throw Object.assign(new Error('no device was chosen'), { kind: 'notfound' });
            if (stale()) { await dispose(c); return; }
            S.cable = c;
            S.who = await c.link.who().catch(() => null);
            if (stale()) { await dispose(c); return; }
            await scan(c, timing.tryMs);
            if (stale()) { await dispose(c); return; }
            end('find', 'ok'); afterFound();
        } catch (error) { if (stale()) { if (c) await dispose(c); return; } fail(error, 'wifi'); }
    }
    /* One close after another: whoever asks for the port next waits for the last one to be closed. */
    let closing = Promise.resolve();
    function closeCable() {
        const c = S.cable; S.cable = null;
        /* The one cable (boxusb.js) is handed back last: `c.release` is that very use's, never a later one's. */
        if (c) closing = closing.then(() => within(handBack(c), timing.closeMs));
        return closing;
    }
    async function dispose(c) { await handBack(c); if (S.cable === c) S.cable = null; }
    /* The one cable takes its port back itself (link, then port); a cable that has no such hand is closed here. */
    async function handBack(c) { if (c.release) { await c.release(); return; } await c.link.close().catch(() => {}); await c.port.close().catch(() => {}); }
    async function connect() {
        const net = S.nets.find((n) => n.ssid === S.chosen); if (!net || S.busy) return;
        S.phase = 'join'; S.busy = true; S.joined = net.ssid; S.fill = { seg: 2, pct: 0 }; S.started = Date.now();
        const mine = ++S.attempt; const live = () => !gone && mine === S.attempt;
        const c = S.cable;
        go('join');
        timer = setInterval(() => { if (S.state !== 'join') return; S.fill = { seg: S.fill.seg, pct: Math.min(95, S.fill.pct + 100 * 1000 / timing.joinMs) }; const g = root.querySelector('.bo-gauge'); if (g) { const f = gaugeFills(S.fill); g.querySelectorAll('b').forEach((b, i) => { b.style.width = `${f[i]}%`; }); } }, 1000);
        const again = S.resume && S.who && /^(online|wifi)$/.test(S.who.wifi);   /* a box already paired: its Wi-Fi only changes */
        let stage = 'server';
        /* The leg to the box: the code, where it pairs, the join. It may be slow; it is never endless (the cap below). */
        const leg = (async () => {
            begin('wifi-send');
            if (!again) {
                const before = await deps.boxes();
                S.known = new Set((Array.isArray(before) ? before : []).map((b) => b.id));
                const r = await deps.pairCode({ name: S.nameTyped });
                if (!live()) return false;
                S.minutes = Number(r.minutes) || 10;
                stage = 'box';
                await c.link.app(deps.origin, '', r.code);
                if (!live()) return false;
            }
            stage = 'box';
            const joined = await c.link.join(net.ssid, S.password);
            S.dropped = joined?.restarted === true;   /* its line was cut and no « provisioned » came: not yet a success */
            end('wifi-send', 'ok', { ssid: net.ssid.length });
            return live();
        })();
        /* What follows a join the box answered. */
        const after = async () => {
            S.password = '';
            if (again) {
                await closeCable(); stop();
                /* A line cut with no « provisioned » is no success by itself (a power dip does the same): the box is asked again, port opened anew. */
                if (S.dropped && !(await verifyBack())) { S.busy = false; fail(Object.assign(new Error('the box did not come back online'), { kind: 'join' }), 'join'); return; }
                S.busy = false; S.rejoined = true; go('done'); return;
            }
            /* The box restarts once its Wi-Fi is set: its line dropping is the join done, never an error. */
            await closeCable();
            S.fill = { seg: 3, pct: 0 };
            await waitOnline();
        };
        const fall = (error) => { if (!live()) return; if (!error?.keep && S.cable && ['connect', 'silent-join'].includes(error?.why) === false) void closeCable(); fail(error, 'join'); };
        let capTimer = 0;
        const cap = new Promise((_, no) => { capTimer = setTimeout(() => no(Object.assign(new Error(stage === 'server' ? 'Clavarium did not answer in time' : 'the box did not answer in time'), { kind: stage === 'server' ? 'online' : 'join', keep: true })), timing.legMs); });
        try {
            const ok = await Promise.race([leg, cap]);
            clearTimeout(capTimer);
            if (ok) await after();
        } catch (error) {
            clearTimeout(capTimer);
            if (!live()) return;
            if (!error?.keep) { fall(error); return; }
            /* The cap: the screen stops here, with what to do. A answer that comes later is still taken up (the box was slow, not lost). */
            fail(error, 'join');
            leg.then(async (ok2) => { if (ok2 && live() && S.state === 'err' && S.err?.kind === (error.kind)) { S.err = null; S.busy = true; S.fill = { seg: 2, pct: 90 }; go('join'); await after(); } }, (late) => { if (live() && S.state === 'err') fall(late); });
        }
    }
    /* The box, after a join that cut its line: back on the cable (the port the browser kept), saying it is online. */
    async function verifyBack() {
        for (let i = 0; i < timing.verifyTries; i++) {
            if (gone || S.aborted) return false;
            if (i) await sleep(timing.verifyMs);
            let c2 = null;
            try { c2 = await deps.reopen({ click: false }); } catch { c2 = null; }
            if (!c2) continue;
            let who = c2.who ?? null;
            if (!who) { try { who = await c2.link.who(); } catch { who = null; } }
            await handBack(c2).catch(() => {});
            if (who?.wifi === 'online') return true;
        }
        return false;
    }
    function waitOnline() {
        stop(); S.since = Date.now(); S.phase = 'join'; begin('online');
        const until = S.since + Math.max(timing.pairMs, 0);
        return new Promise((resolve) => {
            const look = async () => {
                if (gone || S.state !== 'join' && S.state !== 'ios-page') return resolve();
                const list = await within(deps.boxes(), timing.askMs, null);
                if (gone || S.state !== 'join' && S.state !== 'ios-page') return resolve();
                const fresh = Array.isArray(list) && S.known ? list.find((b) => !S.known.has(b.id)) : null;
                if (fresh) { end('online'); S.made = { id: fresh.id, name: fresh.name, where: fresh.conversation }; deps.report?.(true, S.report ? `${S.report}; joined the Wi-Fi ${S.joined} and paired` : `joined the Wi-Fi ${S.joined} and paired`); S.busy = false; go('done'); deps.onPaired?.(S.made); return resolve(); }
                if (Date.now() >= until) { S.busy = false; fail(Object.assign(new Error('not online yet'), { kind: 'online' }), 'join'); return resolve(); }
                const g = root.querySelector('.bo-gauge');
                if (g && S.state === 'join') { S.fill = { seg: 3, pct: Math.min(95, ((Date.now() - S.since) / timing.pairMs) * 100) }; const f = gaugeFills(S.fill); g.querySelectorAll('b').forEach((b, i) => { b.style.width = `${f[i]}%`; }); }
                setTimeout(() => void look(), timing.pollMs);
            };
            setTimeout(() => void look(), timing.pollMs);
        });
    }
    /* No cable (an iPhone, an iPad): the box's own Wi-Fi, then its page, which asks for the home Wi-Fi. */
    async function iosDone() {
        S.phase = 'join'; S.page = null; S.busy = true; go('ios-page');
        try {
            const before = await deps.boxes();
            S.known = new Set((Array.isArray(before) ? before : []).map((b) => b.id));
            S.page = await deps.pairCode({ origin: true });
            S.joined = '';
            paint();
            S.busy = false;
            await waitOnline();
        } catch (error) { fail(error, 'join'); }
    }
    /* « Try again »: what the error asks for. */
    async function retry() {
        const e = S.err; if (!e) return;
        const how = ERRORS[e.kind].retry;
        S.err = null; S.busy = false; S.attempt++;
        if (e.kind === 'join' || e.kind === 'online') S.cable?.link?.abandon?.();
        /* The box was written: looking for it again writes nothing. */
        /* The box was written but did not come back: look again, write nothing. */
        if (e.kind === 'notfound' && e.phase === 'verify') { if (await verifyAfter()) finishInstall(); return; }
        if (e.kind === 'notfound' && (e.phase === 'wifi' || e.phase === 'join')) { await resume(); return; }
        if (how === 'install') { S.state = 'ready'; await install(); return; }
        /* Not online yet, the box still on the cable (its join was refused): the Wi-Fi again; else another wait. */
        if (how === 'wait' && S.cable) { go('wifi'); return; }
        if (how === 'wait') { S.busy = true; go('join'); await waitOnline(); return; }
        if (how === 'wifi' || how === 'password') {
            if (S.cable) { if (how === 'wifi') { try { S.busy = true; S.fill = { seg: 3, pct: 0 }; S.dot = 2; go('run'); await scan(S.cable); S.busy = false; go('wifi'); } catch (error) { fail(error, 'wifi'); } return; } go('wifi'); return; }
            S.needPort = true; S.nets = how === 'password' ? S.nets : []; go('wifi'); return;
        }
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    paint();
    if (S.state === 'check') void load();
    /* The AI's writing of the program chosen here, inside the authorization window: no button to tap. */
    else if ((deps.mode === 'job' && !deps.file && deps.windowOn?.()) || deps.oneGesture) queueMicrotask(() => { if (!gone && S.state === 'ready') void install(); });
    return { root, state: () => S.state, refresh: () => paint(), destroy() { gone = true; stop(); watcher?.disconnect(); void closeCable(); } };
}
