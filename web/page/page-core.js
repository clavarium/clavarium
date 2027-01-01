/* THE INTERACTIVE DISPLAY, pure part (read by test/page-core.test.mjs and by the page itself).
 *
 * Nothing here touches the DOM, the network or the clock: every function takes what it needs, so a
 * test can feed it the real shapes the server sends (see the screen protocol in the fabrication plan).
 * What lives here: the choice of layout, the srcdoc of an isolated frame (CSP first, theme variables),
 * the signal rules (clean text, levels, expiry, display cap, rate), the frame message check, the idle
 * return and the reconnection schedule.
 *
 * Words are English; another language is a label file kept elsewhere. */

import { ENGINE_JS } from './components.js';
import { layoutJs, shotJs, stateJs, cleanLayout, cleanState } from './page-look.js';
export { cleanLayout };
import { BASE_CSS, STYLE_CSS } from './components-css.js';

const TEMPLATES = ['full', 'tabs', 'boxes', 'focus'];
const STYLES = ['sober', 'lcars', 'cyan', 'cockpit'];
const DEFAULT_TEMPLATE = 'full';
const DEFAULT_STYLE = 'sober';

const LEVELS = ['info', 'attention', 'urgent'];
/* How a frame uses its place (page_send, field mode): fit = scaled to its place, no scroll bar; scroll = it scrolls, steady thin bar. */
const MODES = ['fit', 'scroll'];
export const DEFAULT_MODE = 'fit';
export const pickMode = (m) => (MODES.includes(m) ? m : DEFAULT_MODE);
export const SCROLL_MAX = 10_000_000;
/* The picture a frame may send: 300 KB and 1600 px at most (the server's LOOK_LIMITS), as base64. */
export const SHOT_BYTES = 300 * 1024, SHOT_SIDE = 1600, SHOT_CHARS = Math.ceil(SHOT_BYTES * 4 / 3) + 4;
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
/* A pressed button waits for the conversation to change the frame: after WAIT_LATE_MS it is said late and may be pressed again,
   after WAIT_KEEP_MS nothing is said (the server's numbers, TOUCH_LIMITS). "Done" and "refused" stay on the screen for a moment. */
export const WAIT_LATE_MS = 30000;
export const WAIT_KEEP_MS = 300000;
export const DONE_SHOW_MS = 4000;
export const REFUSED_SHOW_MS = 4000;
/* The lists the server sends for a frame hold this many buttons at most (TOUCH_LIMITS.waitsPerFrame). */
export const WAITS_MAX = 8;
/* A word from the server may come this long before this screen's own ack of the same press; a time further ahead than FUTURE_MS is not believed. */
const ACK_RACE_MS = 500;
const FUTURE_MS = 60000;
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
export const THEME_VARS = ['bg', 'text', 'accent', 'font', 'calm', 'important', 'alert', 'border', 'radius', 'segments', 'button', 'button-text', 'button-radius', 'button-clip', 'button-border'];

/* The base size of a frame's text: from the frame's own display size, never below 20 px (readable at arm's length). */
const FRAME_SIZE = 'calc(clamp(20px, calc(1.6vmin + 11px), 28px) * var(--scale,1))';

/* THE SCALE: the person's own setting on their own screen (- / + in the header, kept on that device), a factor on the base size of
 * the page and of its frames, so that everything written in rem or em follows. The AI neither sets nor reads it. */
export const SCALE = { min: 70, max: 200, step: 10, def: 100 };
export const SCALE_KEY = 'clavarium-page-scale';
/* The bar hidden ("Hide bar"): the person's own choice on this device, 'hidden' or nothing; never the AI's. */
export const BAR_KEY = 'clavarium-page-bar';
export const scaleOf = (v) => { const n = typeof v === 'string' && /^\d{2,3}$/.test(v) ? Number(v) : v; return Number.isInteger(n) && n >= SCALE.min && n <= SCALE.max && n % SCALE.step === 0 ? n : SCALE.def; };
export const stepScale = (cur, dir) => Math.min(SCALE.max, Math.max(SCALE.min, (dir > 0 ? Math.floor(Number(cur) / SCALE.step) + 1 : Math.ceil(Number(cur) / SCALE.step) - 1) * SCALE.step));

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
    publicShort: 'Read only',
    menu: 'Display settings',
    tabsPick: 'Choose a tab',
    hideBar: 'Hide bar',
    showBar: 'Show bar',
    size: 'Size',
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
    wait_wire: 'Sending',
    wait_sent: 'Sent',
    wait_late: 'Still waiting',
    wait_done: 'Done',
    wait_refused: 'Not sent',
    scaleDown: 'Smaller',
    scaleUp: 'Larger',
    scaleReset: 'Reset size',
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
    /* What the AI sees of its frame (page-look.js): a layout, or the picture the page asked for (a base64 string, checked by the server). */
    if (keys.length === 1 && keys[0] === 'layout') { const l = cleanLayout(data.layout); return l ? { kind: 'layout', layout: l } : null; }
    if (keys.length === 1 && keys[0] === 'shot') {
        const s = data.shot;
        if (!s || typeof s !== 'object') return null;
        if (typeof s.error === 'string') return { kind: 'shot', error: cleanText(s.error, 80) };
        return s.type === 'webp' && typeof s.data === 'string' && s.data.length <= SHOT_CHARS ? { kind: 'shot', type: 'webp', data: s.data } : null;
    }
    if (keys.length === 1 && keys[0] === 'state') { const l = cleanState(data.state); return l ? { kind: 'state', state: l } : null; }
    if (keys.length === 1 && keys[0] === 'scroll') {
        /* Where the frame is scrolled: a plain number, kept by the page to put the frame back there when it is replaced. */
        const n = data.scroll;
        return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= SCROLL_MAX ? { kind: 'scroll', top: Math.round(n) } : null;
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

/* THE STATE OF THE BUTTONS of each frame, what the screen says of them: wire (sent, no word from the server yet), sent (the server
 * has it: the conversation is told), late (sent WAIT_LATE_MS ago and nothing came back: the button is given back), done (the frame
 * changed after the press), refused (the server said no, or nothing in PRESS_ACK_MS). Two sources: this screen's own presses, and
 * the server's lists for the frame (`wait`, `done`: the buttons another screen pressed, by id and time). Times are the server's
 * clock; the caller corrects its own. A press waits for its ack by the number the touch carried, at most PRESS_PENDING_MAX. */
const validId = (id) => typeof id === 'string' && id.length <= PRESS_ID_MAX && PRESS_ID.test(id);
const listOf = (list, field, now) => (Array.isArray(list) ? list : []).filter((e) => e && typeof e === 'object' && validId(e.id) && Number.isFinite(e[field]) && e[field] <= now + FUTURE_MS).slice(0, WAITS_MAX).map((e) => ({ id: e.id, [field]: e[field] }));
export function pressTracker() {
    const wire = new Map(); // n -> { frame, id, at }
    const sent = new Map(); // "frame id" -> { frame, id, since, late }
    const outcome = new Map(); // frame -> { state: done | refused, until }
    const waits = new Map(); // frame -> the server's wait list
    const dones = new Map(); // frame -> the server's done list
    const key = (frame, id) => `${frame}\u0000${id}`;
    const settle = (frame, state, now) => outcome.set(frame, { state, until: now + (state === 'done' ? DONE_SHOW_MS : REFUSED_SHOW_MS) });
    const since = (frame, now) => [...sent.values()].filter((e) => e.frame === frame).map((e) => e.since).concat((waits.get(frame) ?? []).map((w) => w.since)).filter((t) => now - t < WAIT_KEEP_MS);
    return {
        add(n, frame, id, now) { wire.set(n, { frame, id, at: now }); while (wire.size > PRESS_PENDING_MAX) wire.delete(wire.keys().next().value); },
        ack(n, ok, now) {
            const w = wire.get(n);
            if (!w) return null;
            wire.delete(n);
            if (ok) sent.set(key(w.frame, w.id), { frame: w.frame, id: w.id, since: now, late: false }); else settle(w.frame, 'refused', now);
            return { frame: w.frame, id: w.id };
        },
        /* What has gone by: presses with no ack (refused) and sent ones that reached the late time (said once). */
        expire(now) {
            const out = [];
            for (const [n, w] of wire) if (now - w.at >= PRESS_ACK_MS) { wire.delete(n); settle(w.frame, 'refused', now); out.push({ frame: w.frame, id: w.id, state: 'refused' }); }
            for (const [k, e] of sent) {
                if (now - e.since >= WAIT_KEEP_MS) sent.delete(k);
                else if (!e.late && now - e.since >= WAIT_LATE_MS) { e.late = true; out.push({ frame: e.frame, id: e.id, state: 'late' }); }
            }
            return out;
        },
        /* The frame was replaced: what was waiting on it is done. */
        changed(frame, now) {
            const out = [...sent.values()].filter((e) => e.frame === frame).map((e) => ({ frame, id: e.id }));
            if (!out.length) return out;
            for (const e of out) sent.delete(key(frame, e.id));
            settle(frame, 'done', now);
            return out;
        },
        /* The server's lists for a frame (every state message brings them); a done settles what this screen still held as sent. */
        remote(frame, wait, done, now) {
            waits.set(frame, listOf(wait, 'since', now));
            dones.set(frame, listOf(done, 'at', now));
            for (const d of dones.get(frame)) { const e = sent.get(key(frame, d.id)); if (e && d.at >= e.since - ACK_RACE_MS) sent.delete(key(frame, d.id)); }
        },
        /* Presses sent and not yet answered (no ack): what a reload of the screen must wait for. */
        pending() { return wire.size; },
        /* The same button is not pressed again while it waits, whoever pressed it. */
        busy(frame, id, now) {
            if ([...wire.values()].some((w) => w.frame === frame && w.id === id)) return true;
            const e = sent.get(key(frame, id));
            return Boolean((e && now - e.since < WAIT_LATE_MS) || (waits.get(frame) ?? []).some((w) => w.id === id && now - w.since < WAIT_LATE_MS));
        },
        /* What to say of a frame now: '' or wire, sent, late, done, refused. */
        view(frame, now) {
            const o = outcome.get(frame);
            if (o && o.until <= now) outcome.delete(frame);
            if (o && o.until > now && o.state === 'refused') return 'refused';
            if ([...wire.values()].some((w) => w.frame === frame)) return 'wire';
            const last = Math.max(-Infinity, ...since(frame, now));
            if (last > -Infinity) return now - last >= WAIT_LATE_MS ? 'late' : 'sent';
            if ((o && o.until > now) || (dones.get(frame) ?? []).some((d) => now - d.at < DONE_SHOW_MS)) return 'done';
            return '';
        },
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

/* ---------- the isolated frame ---------- */

/* A theme value goes into a style rule: only plain tokens, never anything that could close the rule or the tag. */
const SAFE_VALUE = /^[#\w\s,.%()'"/-]{1,120}$/;
export function themeCss(theme) {
    const lines = [];
    for (const name of THEME_VARS) {
        const v = theme?.[name];
        if (typeof v === 'string' && SAFE_VALUE.test(v.trim())) lines.push(`--${name}:${v.trim()}`);
    }
    const scale = Number(theme?.scale);
    if (typeof theme?.scale !== 'boolean' && Number.isFinite(scale) && scale >= SCALE.min / 100 && scale <= SCALE.max / 100) lines.push(`--scale:${scale}`);
    return `:root{${lines.join(';')}}`;
}

/* THE BUTTONS OF A FRAME. Every <button> gets the look of the style (the variables --button, --button-text, --button-radius,
 * --button-clip, --button-border, set by styles/*.css), under a rule with no weight (:where): a frame that styles its own button
 * wins, one that does not still has a button that is readable (20 px and up) and easy to touch (48 px). A <button data-press="ID">
 * shows "sent" the moment it is pressed (a sweep and dots; the check mark is for done, drawn by the page; this CSS and the few lines
 * below, inside the frame: no round trip, no library) and keeps it until the page says otherwise ({ ack: ID, state }): late (discreet,
 * pressable again), refused (red outline for a moment) or idle.
 * The frame only ever says { press: [id, text] } to the page, which checks it again and sends it on. The page also draws the wait
 * outside the frame (page.css), where the frame cannot hide it. */
const BUTTON_CSS = ':where(button){font:inherit;font-size:max(20px,1em);font-weight:700;line-height:1.1;min-height:48px;min-width:48px;padding:.3em 1.1em;margin:.15em .3em .15em 0;'
    + 'color:var(--button-text,var(--bg));background:var(--button,var(--accent));border:var(--button-border,0);border-radius:var(--button-radius,var(--radius,.4em));clip-path:var(--button-clip,none);cursor:pointer;touch-action:manipulation;transition:filter .15s}'
    + ':where(button):active{filter:brightness(.85)}:where(button):focus-visible{outline:3px solid var(--text);outline-offset:3px}';
const PRESS_CSS = '[data-press][data-state=sent]{opacity:.85!important;pointer-events:none!important;cursor:progress!important;'
    + 'background-image:linear-gradient(110deg,transparent 30%,rgba(255,255,255,.45) 50%,transparent 70%)!important;background-size:250% 100%!important;animation:pg-wait 1.2s linear infinite!important}'
    + '[data-press][data-state=sent]::after{content:" \\2026"}'
    + '[data-press][data-state=late]{opacity:.7!important}[data-press][data-state=late]::after{content:" \\2026"}'
    + '[data-press][data-state=refused]{outline:3px solid var(--alert,#f55)!important;outline-offset:2px}'
    + '@keyframes pg-wait{from{background-position:120% 0}to{background-position:-120% 0}}'
    + '@media (prefers-reduced-motion: reduce){[data-press],:where(button){animation:none!important;transition:none!important}[data-press][data-state=sent]{background-image:none!important}}';
export const PRESS_HELPER = "addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('[data-press]');"
    + "if(!b||b.getAttribute('data-state')==='sent')return;b.setAttribute('data-state','sent');"
    + "parent.postMessage({press:[b.getAttribute('data-press'),b.getAttribute('data-text')||'']},'*')},true);"
    + "addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d||typeof d.ack!=='string')return;"
    + "var all=document.querySelectorAll('[data-press]');for(var i=0;i<all.length;i++){var b=all[i];if(b.getAttribute('data-press')!==d.ack)continue;"
    + "if(d.state==='sent'||d.state==='late'){b.setAttribute('data-state',d.state)}else if(d.state==='refused'){b.setAttribute('data-state','refused');(function(x){setTimeout(function(){x.removeAttribute('data-state')},1500)})(b)}else{b.removeAttribute('data-state')}}});";

/* The srcdoc of a frame: the CSP meta FIRST, then the theme variables and a plain base, the components' sheets (the base and the
 * style's own), the button helper and the components engine (one script tag), then the document the conversation sent.
 * `theme.style` names the page's style; an unknown one is the plain one. */
/* THE TWO MODES of a frame, in the frame itself (host code, the same for every theme):
 *   fit    no scroll bar. The document is scaled (CSS zoom) to the largest size, down to FIT_MIN, at which all of it is in the place (the ratio of the place to the content, measured again at most
 *          4 times: a long page costs a few layouts, not a search). What still does not fit at the floor is never cut: the frame scrolls then,
 *          as in scroll mode, and goes back to fit when the content shrinks.
 *          It is measured again when the content changes, when the window changes and when fonts and images have come.
 *   scroll the document scrolls, with a thin bar whose place is kept (scrollbar-gutter) so that it never comes and goes; where it
 *          is scrolled is said to the page (postMessage {scroll}), which gives it back when the frame is replaced (RESTORE). */
export const FIT_MIN = 0.6;
const BAR_CSS = 'overflow-y:auto;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--text) 50%,transparent) transparent';
/* fit that cannot fit at the floor never cuts: the frame scrolls (FIT_JS sets data-fit-scroll) with the same steady thin bar */
const FIT_CSS = `html{overflow:hidden}html[data-fit-scroll]{${BAR_CSS}}`;
const SCROLL_CSS = `html{${BAR_CSS}}`;
export const FIT_JS = '(function(){var de=document.documentElement,sc=document.scrollingElement||de,busy=0,raf=0;'
    + 'function over(){return de.scrollHeight>innerHeight+1||de.scrollWidth>innerWidth+1}'
    + 'function fit(){raf=0;if(busy)return;busy=1;try{var z=1,i,r,st=sc.scrollTop;de.removeAttribute("data-fit-scroll");de.style.zoom="1";for(i=0;i<4&&over();i++){r=Math.min(innerHeight/de.scrollHeight,innerWidth/de.scrollWidth);z=Math.max(' + FIT_MIN + ',z*r*.995);de.style.zoom=String(z);if(z<=' + FIT_MIN + ')break}'
    + 'if(over()){de.setAttribute("data-fit-scroll","");sc.scrollTop=st}}finally{busy=0}}'
    + 'function soon(){if(!raf)raf=requestAnimationFrame(fit)}'
    + 'addEventListener("resize",soon);addEventListener("load",soon);if(document.fonts&&document.fonts.ready)document.fonts.ready.then(soon);'
    + 'function go(){new MutationObserver(soon).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});soon()}'
    + 'if(document.body)go();else addEventListener("DOMContentLoaded",go)})();';
export const SCROLL_JS = '(function(){var sc=document.scrollingElement||document.documentElement,sent=-1,tm=0;'
    + 'function back(){if(RESTORE>0)sc.scrollTop=RESTORE}addEventListener("DOMContentLoaded",back);addEventListener("load",back);'
    + 'addEventListener("scroll",function(){clearTimeout(tm);tm=setTimeout(function(){var n=Math.round(sc.scrollTop);if(n!==sent){sent=n;parent.postMessage({scroll:n},"*")}},150)},{passive:true})})();';

/* The srcdoc of a frame: the CSP meta FIRST, then the theme variables and a plain base, the components' sheets (the base and the
 * style's own), the button helper, the mode and the components engine (one script tag), then the document the conversation sent.
 * `theme.style` names the page's style; an unknown one is the plain one. `opts`: { mode: fit|scroll, scroll: where to put it back }. */
export function buildSrcdoc(html, theme, opts = {}) {
    const body = typeof html === 'string' ? html : '';
    const scroll = opts.mode === 'scroll';
    const top = typeof opts.scroll === 'number' && Number.isFinite(opts.scroll) && opts.scroll >= 0 && opts.scroll <= SCROLL_MAX ? Math.round(opts.scroll) : 0;
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`
        + `<style>${themeCss(theme)}:root{--size:${FRAME_SIZE}}html{font-size:var(--size)}html,body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font)}${scroll ? SCROLL_CSS : FIT_CSS}${BUTTON_CSS}${PRESS_CSS}${BASE_CSS}${STYLE_CSS[Object.hasOwn(STYLE_CSS, theme?.style) ? theme.style : DEFAULT_STYLE]}</style>`
        + `<script>${PRESS_HELPER}var RESTORE=${top};${SCROLL_JS}${scroll ? '' : FIT_JS}${ENGINE_JS}${layoutJs(scroll ? 'scroll' : 'fit')}${shotJs(SHOT_BYTES, SHOT_SIDE)}${stateJs(scroll ? 'scroll' : 'fit', 200, 200)}</script>${body}`;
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

/* THE SCREEN THAT UPDATES ITSELF. The shell knows the build that served it (a meta tag), every state says the server's build now.
 * A different one: the screen reloads, once per build (`reloadedFor` is the build it already reloaded for, kept across the reload:
 * a shell that still looks old after that does not make a loop), and never while a press waits for its answer. */
export function shouldReload({ shell, live, reloadedFor, pending }) {
    return Boolean(shell) && Boolean(live) && shell !== live && reloadedFor !== live && !(pending > 0);
}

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
        build: typeof s.build === 'string' && /^[\w.+-]{1,64}$/.test(s.build) ? s.build : '',
        access: ['account', 'code', 'none'].includes(s.access ?? s.page.access) ? (s.access ?? s.page.access) : null,
        page: s.page,
    };
}
