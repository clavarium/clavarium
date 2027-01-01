/* THE INTERACTIVE DISPLAY, pure part (read by test/page-core.test.mjs and by the page itself).
 *
 * Nothing here touches the DOM, the network or the clock: every function takes what it needs, so a
 * test can feed it the real shapes the server sends (see the screen protocol in the fabrication plan).
 * What lives here: the choice of layout, the srcdoc of an isolated frame (CSP first, theme variables),
 * the signal rules (clean text, levels, expiry, display cap, rate), the frame message check, the idle
 * return and the reconnection schedule.
 *
 * Words are English; another language is a label file kept elsewhere. */

const TEMPLATES = ['full', 'tabs', 'boxes', 'focus'];
const STYLES = ['sober', 'lcars', 'cyan', 'cockpit'];
const DEFAULT_TEMPLATE = 'full';
const DEFAULT_STYLE = 'sober';

const LEVELS = ['info', 'attention', 'urgent'];
const SIGNAL_MAX_CHARS = 80;
/* How many signals the page keeps at once, and how long one without an end lives (ms). */
export const SIGNAL_CAP = 5;
export const SIGNAL_DEFAULT_TTL_MS = 30000;
/* Same ceiling as the server: 3 signals per 60 s from one frame. */
const SIGNAL_RATE = { count: 3, windowMs: 60000 };
export const FRAME_HTML_MAX = 64 * 1024;
/* The button of a frame: <button data-press="ID">. Same sizes as the server's (pagetemplates.mjs, TOUCH_LIMITS). */
export const PRESS_ID_MAX = 40;
export const PRESS_TEXT_MAX = 80;
const PRESS_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
/* At most this many presses from one frame in a window (the server holds the whole screen to 30 touches in 10 s). */
export const PRESS_RATE = { count: 12, windowMs: 10000 };
/* A press with no answer after this long is given back to the person as not sent. */
export const PRESS_ACK_MS = 5000;
const PRESS_PENDING_MAX = 50;
const RAIL_MAX = 4;
/* Back to the first tab after this long without a touch. */
export const IDLE_HOME_MS = 120000;
/* After this many failed websocket attempts in a row the screen polls the state instead. */
const FALLBACK_AFTER = 3;
export const POLL_MS = 3000;
/* While polling, the websocket is still tried now and then. */
export const WS_RETRY_WHILE_POLLING_MS = 30000;
/* Names of the theme variables the page hands to a frame (--bg, --text, ...). */
export const THEME_VARS = ['bg', 'text', 'accent', 'font', 'calm', 'important', 'alert', 'border', 'radius', 'segments'];

/* The base size of a frame's text: from the frame's own display size, never below 20 px (readable at arm's length). */
const FRAME_SIZE = 'clamp(20px, calc(1.6vmin + 11px), 28px)';

/* The one CSP of a frame (fabrication plan, "frame security"). Nothing may leave it. */
export const FRAME_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:";
export const FRAME_SANDBOX = 'allow-scripts';

/* A frame shares the page's thread: a loop that never ends stops the whole page, and nothing in the page can stop it.
   What can be done is to not draw the same content again after the page died of it. A frame drawn leaves a mark (its
   content's hash and the time); the page clears it after FRAME_GRACE_MS, and when it is closed. A mark still there
   after FRAME_DEAD_MS belongs to a page that never came back: the next page to start quarantines that content, until
   the conversation sends something else. (The marks of frames drawn together on one page are quarantined together.) */
export const FRAME_GRACE_MS = 5000;
export const FRAME_DEAD_MS = 8000;
export const FRAME_BAD_MAX = 16;
export const MARKS_KEY = 'clavarium-page-marks';
export const BAD_KEY = 'clavarium-page-bad';

export const WORDS = {
    loading: 'Loading',
    live: 'Live',
    reconnecting: 'Reconnecting',
    offline: 'Offline',
    updated: 'Updated {time}',
    public: 'Public: read only',
    hidden: 'Hidden',
    empty: 'Waiting for content',
    codeTitle: 'Screen code',
    codeHint: 'Type the code of this screen',
    codeOpen: 'Open',
    codeWrong: 'Wrong code',
    codeWait: 'Too many tries. Wait a little',
    noAccess: 'No access',
    closedRevoked: 'Access was revoked. Ask for a new code',
    closedAccount: 'No access: sign in to open it',
    closedAgain: 'Enter a new code',
    closedLost: 'Your access to this screen was removed',
    closedDeleted: 'Deleted',
    closedGeneric: 'Closed',
    paused: 'Paused: it stopped the screen',
    moreSignals: '+{n}',
};

export const say = (key, vars = {}) => String(WORDS[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

export const pickTemplate = (t) => (TEMPLATES.includes(t) ? t : DEFAULT_TEMPLATE);
export const pickStyle = (s) => (STYLES.includes(s) ? s : DEFAULT_STYLE);

/* ---------- text and signals ---------- */

/* Plain text only, no control characters, at most `max` characters (code points, not UTF-16 units). */
export function cleanText(text, max = SIGNAL_MAX_CHARS) {
    if (typeof text !== 'string') return '';
    // control and line-separator characters become a space
    const flat = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const chars = Array.from(flat);
    return chars.length > max ? chars.slice(0, max).join('') : flat;
}

const LEVEL_ALIASES = { warn: 'attention', alert: 'urgent' };
export function normalizeLevel(level) {
    const l = typeof level === 'string' ? level.toLowerCase() : '';
    const mapped = LEVEL_ALIASES[l] ?? l;
    return LEVELS.includes(mapped) ? mapped : null;
}
const rank = (level) => LEVELS.indexOf(level);

/* The only thing a frame may say to the page: postMessage({signal:[level, text]}). `sourceOk` is the
 * caller's check that event.source is the frame's own window. Anything else is dropped: null. */
export function acceptFrameMessage(data, sourceOk) {
    if (sourceOk !== true) return null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const keys = Object.keys(data);
    if (keys.length === 1 && keys[0] === 'press') {
        /* A button: [id] or [id, text]. */
        const p = data.press;
        if (!Array.isArray(p) || p.length < 1 || p.length > 2 || typeof p[0] !== 'string') return null;
        if (p[0].length > PRESS_ID_MAX || !PRESS_ID.test(p[0])) return null;
        if (p.length === 2 && typeof p[1] !== 'string') return null;
        return { kind: 'press', id: p[0], text: p.length === 2 ? cleanText(p[1], PRESS_TEXT_MAX) : '' };
    }
    if (keys.length !== 1 || keys[0] !== 'signal') return null;
    const s = data.signal;
    if (!Array.isArray(s) || s.length !== 2) return null;
    const level = normalizeLevel(s[0]);
    const text = cleanText(s[1]);
    if (!level || !text) return null;
    return { level, text };
}

/* Epoch milliseconds from a number or an ISO string; null if it is neither. */
export function toMs(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') { const t = Date.parse(value); return Number.isNaN(t) ? null : t; }
    return null;
}

export const expired = (sig, now) => {
    const until = toMs(sig?.until);
    return until === null ? false : until <= now;
};

/* The signals worth drawing at `now`: valid, not expired, the most urgent first, then the latest to
 * end; the same emitter and text count once; at most SIGNAL_CAP. */
export function liveSignals(signals, now) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(signals) ? signals : []) {
        const level = normalizeLevel(raw?.level);
        const text = cleanText(raw?.text);
        if (!level || !text || expired(raw, now)) continue;
        const emitter = cleanText(String(raw?.emitter ?? ''), 40);
        const key = `${emitter}\u0000${level}\u0000${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ id: String(raw?.id ?? key), level, text, emitter, until: toMs(raw?.until) });
    }
    out.sort((a, b) => rank(b.level) - rank(a.level) || (b.until ?? Infinity) - (a.until ?? Infinity));
    return out.slice(0, SIGNAL_CAP);
}

/* What the banner shows: the top signal and how many others wait behind it. */
export function bannerOf(signals, now) {
    const list = liveSignals(signals, now);
    return list.length ? { top: list[0], more: list.length - 1, list } : { top: null, more: 0, list };
}

/* The same ceiling for the presses of one frame. */
export const pressRate = (history, now) => rateAllow(history, now, PRESS_RATE);

/* The presses waiting for the server's ack: by the number the touch carried. At most PRESS_PENDING_MAX (the oldest goes first). */
export function pressTracker() {
    const waiting = new Map();
    return {
        add(n, frame, id, now) { waiting.set(n, { frame, id, at: now }); while (waiting.size > PRESS_PENDING_MAX) waiting.delete(waiting.keys().next().value); },
        settle(n) { const w = waiting.get(n); if (!w) return null; waiting.delete(n); return { frame: w.frame, id: w.id }; },
        expire(now) { const out = []; for (const [n, w] of waiting) if (now - w.at >= PRESS_ACK_MS) { waiting.delete(n); out.push({ frame: w.frame, id: w.id }); } return out; },
        size: () => waiting.size,
    };
}

/* A frame may send at most SIGNAL_RATE.count signals per window; `history` is the list of send times.
 * Returns { ok, history } with the old entries dropped. */
export function rateAllow(history, now, rate = SIGNAL_RATE) {
    const recent = (history ?? []).filter((t) => now - t < rate.windowMs);
    if (recent.length >= rate.count) return { ok: false, history: recent };
    return { ok: true, history: [...recent, now] };
}

/* ---------- layout ---------- */

function columnsFor(width) {
    if (width < 700) return 1;
    if (width < 1000) return 2;
    if (width < 2000) return 3;
    return 4;
}
const SPAN = { S: 1, M: 2, L: 3 };

const frameOk = (f) => f && typeof f === 'object' && typeof f.id === 'string' && f.id !== '';

/* Which frames go where, for this page and this viewport. `view` = { width, active }.
 *   full  -> one frame
 *   tabs  -> a tab per frame, `active` (or the first) is mounted
 *   boxes -> a grid, a box per frame, spans 1/2/3 columns for S/M/L (never more than the columns)
 *   focus -> one main frame and a rail of 1 to RAIL_MAX small ones
 * A hidden frame keeps its place but is never mounted. */
export function layoutOf(page, view = {}) {
    const template = pickTemplate(page?.template);
    const width = Number.isFinite(view.width) ? view.width : 1100;
    const columns = columnsFor(width);
    const frames = (Array.isArray(page?.frames) ? page.frames : []).filter(frameOk);
    const out = { template, columns, compact: width < 700, tabs: [], active: null, main: null, rail: [], boxes: [] };
    if (!frames.length) return out;
    if (template === 'full') {
        out.main = frames[0];
    } else if (template === 'tabs') {
        out.tabs = frames.map((f) => ({ id: f.id, name: cleanText(f.name ?? '', 20) || cleanText(f.emitter ?? '', 20) || f.id, hidden: !!f.hidden }));
        out.active = frames.some((f) => f.id === view.active) ? view.active : frames[0].id;
        out.main = frames.find((f) => f.id === out.active);
    } else if (template === 'boxes') {
        out.boxes = frames.map((f) => ({ frame: f, span: Math.min(SPAN[f.size] ?? 1, columns) }));
    } else {
        const main = frames.find((f) => f.zone === 'main') ?? frames.find((f) => f.zone !== 'rail') ?? frames[0];
        out.main = main;
        out.rail = frames.filter((f) => f !== main && (f.zone === 'rail' || f.zone === undefined || f.zone === 'main')).slice(0, RAIL_MAX);
    }
    return out;
}

/* Numbered codes for the vessel style ("02-654598"): stable for a page and a position. */
export function codeOf(seed, index) {
    let h = 2166136261;
    for (const ch of `${seed}:${index}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return `${String((index % 90) + 2).padStart(2, '0')}-${String(h % 1000000).padStart(6, '0')}`;
}

/* ---------- the isolated frame ---------- */

/* A theme value goes into a style rule: only plain tokens, never anything that could close the rule or the tag. */
const SAFE_VALUE = /^[#\w\s,.%()'"/-]{1,120}$/;
export function themeCss(theme) {
    const lines = [];
    for (const name of THEME_VARS) {
        const v = theme?.[name];
        if (typeof v === 'string' && SAFE_VALUE.test(v.trim())) lines.push(`--${name}:${v.trim()}`);
    }
    return `:root{${lines.join(';')}}`;
}

/* A button of a frame, <button data-press="ID">: it shows "sent" the moment it is pressed (this CSS, and the few lines below inside
 * the frame: no round trip, no library) and comes back to normal when the page says the server answered ({ ack: ID, ok }). The
 * frame only ever says { press: [id, text] } to the page, which checks it again and sends it on. */
const PRESS_CSS = '[data-press]{cursor:pointer;touch-action:manipulation;min-height:48px}'
    + '[data-press][data-state=sent]{opacity:.7!important;transform:scale(.97)!important;pointer-events:none!important}'
    + '[data-press][data-state=sent]::after{content:" \\2713"}'
    + '[data-press][data-state=refused]{outline:3px solid var(--alert,#f55)!important}';
export const PRESS_HELPER = "addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('[data-press]');"
    + "if(!b||b.getAttribute('data-state')==='sent')return;b.setAttribute('data-state','sent');"
    + "parent.postMessage({press:[b.getAttribute('data-press'),b.getAttribute('data-text')||'']},'*')},true);"
    + "addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d||typeof d.ack!=='string')return;"
    + "var all=document.querySelectorAll('[data-press]');for(var i=0;i<all.length;i++){var b=all[i];if(b.getAttribute('data-press')!==d.ack)continue;"
    + "if(d.ok){b.removeAttribute('data-state')}else{b.setAttribute('data-state','refused');(function(x){setTimeout(function(){x.removeAttribute('data-state')},1500)})(b)}}});";

/* The srcdoc of a frame: the CSP meta FIRST, then the theme variables and a plain base, the button helper, then the
 * document the conversation sent. */
export function buildSrcdoc(html, theme) {
    const body = typeof html === 'string' ? html : '';
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`
        + `<style>${themeCss(theme)}:root{--size:${FRAME_SIZE}}html{font-size:var(--size)}html,body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font)}${PRESS_CSS}</style><script>${PRESS_HELPER}</script>${body}`;
}

/* FNV-1a of a frame's content, as 8 hex digits. */
export function frameHash(html) {
    let h = 0x811c9dc5;
    const text = String(html ?? '');
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
}

/* The marks left in the store, told apart: the hashes of those that look dead, and the marks to keep. */
export function splitMarks(marks, now) {
    if (!Array.isArray(marks)) return { dead: [], keep: [] };
    const ok = marks.filter((m) => m && typeof m.h === 'string' && typeof m.t === 'number');
    return { dead: ok.filter((m) => now - m.t > FRAME_DEAD_MS).map((m) => m.h), keep: ok.filter((m) => now - m.t <= FRAME_DEAD_MS) };
}

/* ---------- time and connection ---------- */

/* Back to the first tab: true when nobody touched the screen for `ms` and a tab other than home is open. */
export function shouldGoHome(lastTouch, now, onHome, ms = IDLE_HOME_MS) {
    return !onHome && now - lastTouch >= ms;
}

/* Wait before the next websocket try, for the n-th failure in a row (0 = first retry). */
export function retryDelay(failures) {
    return Math.min(1000 * 2 ** Math.max(0, failures), 15000);
}
export const usePolling = (failures) => failures >= FALLBACK_AFTER;

/* "12:04" from an epoch time. */
export function clockText(ms) {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* The page id from a path like /c/page/<id> or /c/page/<id>/ ; null when there is none. */
export function pageIdOf(pathname) {
    const m = /^\/c\/page\/([A-Za-z0-9_-]{1,64})\/?$/.exec(String(pathname ?? ''));
    return m ? m[1] : null;
}

/* What the server's answer to a state request means; the shape may come bare or wrapped. */
export function readState(body) {
    const s = body && typeof body === 'object' ? (body.state && typeof body.state === 'object' ? body.state : body) : null;
    if (!s || typeof s !== 'object') return null;
    if (s.t === 'closed') return { closed: s.reason ?? 'closed' };
    if (!s.page || typeof s.page !== 'object') return null;
    return {
        rev: Number.isFinite(s.rev) ? s.rev : 0,
        name: cleanText(String(s.name ?? ''), 40),
        now: toMs(s.now),
        access: ['account', 'code', 'none'].includes(s.access ?? s.page.access) ? (s.access ?? s.page.access) : null,
        page: s.page,
    };
}
