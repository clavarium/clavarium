/* THE INTERACTIVE DISPLAY: one shell for every page. It asks the server for the page's state (a websocket, with a plain
 * request every few seconds when the socket keeps failing), draws it in one of four templates and one of four styles,
 * and keeps the screen simple: tabs change on release, the first tab comes back when nobody touches the screen, the
 * signal banner is drawn HERE and never by a frame.
 *
 * The protocol is the screen protocol of the fabrication plan: GET /c/page/<id>, POST .../open {code?}, WS .../ws
 * (hello, state, signal, closed, event), GET .../state?since=REV and POST .../event as the fallback. The name of the
 * function comes from the state, never from here. All text is set as text, never as HTML.
 *
 * A page that holds <script type="application/json" id="page-demo"> is drawn from it and never opens a connection
 * (the static copies used to check the layout and to take screenshots). */
import {
    IDLE_HOME_MS, POLL_MS, WS_RETRY_WHILE_POLLING_MS, SIGNAL_DEFAULT_TTL_MS, SIGNAL_CAP,
    say, pickStyle, pickTemplate, layoutOf, bannerOf, liveSignals, cleanText, clockText, pageIdOf, readState,
    retryDelay, usePolling, shouldGoHome, pressTracker, shouldReload, SCALE, SCALE_KEY, BAR_KEY, scaleOf, stepScale, SHOT_BYTES, SHOT_SIDE,
} from './page-core.js';
import { createFrameHost, readTheme } from './page-frame.js';
import { createLookBook } from './page-look.js';
import { fullShot } from './page-full.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const el = {
    title: $('pg-title'), status: $('pg-status'), clock: $('pg-clock'), head: $('pg-head'),
    tabs: $('pg-tabs'), stage: $('pg-stage'), signal: $('pg-signal'), from: $('pg-sig-from'), text: $('pg-sig-text'),
    more: $('pg-sig-more'), pub: $('pg-public'), codeView: $('pg-code'), codeForm: $('pg-code-form'), codeInput: $('pg-code-input'),
    codeError: $('pg-code-error'), closed: $('pg-closed'), closedText: $('pg-closed-text'), closedAgain: $('pg-closed-again'),
};

const S = {
    id: pageIdOf(location.pathname), session: null, rev: -1, name: '', page: null, access: null, active: null, skew: 0,
    locals: [], pushed: [], link: 'retry', updatedAt: null, lastTouch: Date.now(), closed: false,
    ws: null, wsFailures: 0, polling: false, pollTimer: null, wsTimer: null, lastWsTry: 0, gotState: false, reopened: false,
};
/* THE SCREEN THAT UPDATES ITSELF: the build that served this shell (a meta tag, server/pagehttp.mjs) against the build in each
   state. A different one: reload, once per build (the marker lives in this tab's sessionStorage and says which build the last reload was
   for, and the tab that was open). The session is in localStorage and stays: the screen comes back on its own. */
const shellBuild = document.querySelector('meta[name="clavarium-build"]')?.content ?? '';
const reloadKey = () => `clavarium-page-reload-${S.id}`;
S.liveBuild = ''; S.reloadedFor = '';
/* read once: what is left would bring a stale tab back on a later, manual reload */
try { const m = JSON.parse(sessionStorage.getItem(reloadKey()) ?? 'null'); sessionStorage.removeItem(reloadKey()); if (m && typeof m.for === 'string') { S.reloadedFor = m.for; if (typeof m.active === 'string') S.active = m.active; } } catch { /* no memory: no harm */ }
function maybeReload() {
    if (!shouldReload({ shell: shellBuild, live: S.liveBuild, reloadedFor: S.reloadedFor, pending: presses.pending() })) return;
    /* Without a place to remember it, a reload could repeat: the screen stays as it is and the person reloads it. */
    try { sessionStorage.setItem(reloadKey(), JSON.stringify({ for: S.liveBuild, active: S.active })); } catch { return; }
    location.reload();
}
const sessionKey = () => `clavarium-page-session-${S.id}`;
const now = () => Date.now() + S.skew;
const base = () => `/c/page/${S.id}`;
let localSeq = 0;
let pressSeq = 0;
const presses = pressTracker();
/* The server has the press (ok: the button stays "sent" until the frame changes) or it has not (the button shows a refusal). */
function acked(n, ok) {
    const hit = presses.ack(n, ok, now());
    if (hit && !ok) host.ack(hit.frame, hit.id, 'refused');
    paintWaits();
}

/* ---------- frames ---------- */
const host = createFrameHost({ doc: document, win: window, onSignal: (frameId, msg) => {
    const frame = S.page?.frames?.find((f) => f.id === frameId);
    if (!frame) return;
    const emitter = cleanText(String(frame.emitter ?? frame.name ?? ''), 40);
    S.locals.push({ id: `l${++localSeq}`, level: msg.level, text: msg.text, emitter, until: now() + SIGNAL_DEFAULT_TTL_MS });
    S.locals = S.locals.slice(-SIGNAL_CAP);
    send({ t: 'event', kind: 'signal', tab: frameId, level: msg.level, text: msg.text });
    renderSignal();
    renderTabs();
}, onPress: (frameId, msg) => {
    /* A button: it already shows "sent" in its frame. Waiting on any screen already: it only shows that, and nothing is sent twice. */
    if (presses.busy(frameId, msg.id, now())) { host.ack(frameId, msg.id, 'sent'); return; }
    const n = ++pressSeq;
    presses.add(n, frameId, msg.id, now());
    const sent = send({ t: 'event', kind: 'press', tab: frameId, id: msg.id, ...(msg.text ? { text: msg.text } : {}), n });
    if (!sent) acked(n, false);
    paintWaits();
}, onReplace: (frameId) => { presses.changed(frameId, now()); paintWaits(); layoutsSent.delete(frameId); },
onLayout: (frameId, layout) => reportLayout(frameId, layout), onShot: (frameId, msg) => answerLook(frameId, msg) });

/* What each frame says of its buttons, drawn by the page outside the frame: data-wait (page.css) and the word. */
function paintWaits() {
    for (const w of el.stage.children) {
        if (!w.dataset.id) continue;
        const state = presses.view(w.dataset.id, now());
        if (state) w.dataset.wait = state; else delete w.dataset.wait;
        setText(w.querySelector('.pg-wait span'), state ? say(`wait_${state}`) : '');
    }
}

/* ---------- drawing ---------- */
const allSignals = () => [...(S.page?.signals ?? []), ...S.pushed, ...S.locals];
const frameById = (id) => S.page?.frames?.find((f) => f.id === id);

function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

function render() {
    const page = S.page;
    if (!page) return;
    const style = pickStyle(page.style);
    const template = pickTemplate(page.template);
    root.dataset.style = style;
    root.dataset.template = template;
    root.dataset.access = S.access ?? '';
    const title = cleanText(String(page.title ?? ''), 40);
    document.title = [title, S.name].filter(Boolean).join(' · ') || location.host;
    setText(el.title, title);
    el.pub.hidden = S.access !== 'none';
    setText($('pg-public-word'), say('publicShort'));
    el.pub.title = say('public');

    if (S.active === null && typeof page.active === 'string') S.active = page.active;
    const layout = layoutOf(page, { width: window.innerWidth, active: S.active });
    if (layout.template === 'tabs') S.active = layout.active;
    el.tabs.hidden = layout.template !== 'tabs';
    $('pg-tabs-pick').hidden = el.tabs.hidden;
    el.stage.dataset.columns = String(layout.columns);

    const theme = readTheme(window, root);
    const shown = [];
    if (layout.main) shown.push({ frame: layout.main, role: 'main', span: 1 });
    layout.rail.forEach((f) => shown.push({ frame: f, role: 'rail', span: Math.floor(12 / layout.rail.length) }));
    layout.boxes.forEach((b) => shown.push({ frame: b.frame, role: 'box', span: b.span }));
    el.stage.dataset.rail = String(layout.rail.length);
    el.stage.style.setProperty('--rail', String(Math.max(1, layout.rail.length)));

    const keep = new Set(shown.map((s) => s.frame.id));
    for (const w of [...el.stage.children]) if (!keep.has(w.dataset.id)) { host.unmount(w.dataset.id); w.remove(); }
    shown.forEach((s, i) => {
        const f = s.frame;
        let w = [...el.stage.children].find((c) => c.dataset.id === f.id);
        if (!w) {
            w = document.createElement('section');
            w.className = 'pg-frame';
            w.dataset.id = f.id;
            const name = document.createElement('div'); name.className = 'pg-frame-name';
            const body = document.createElement('div'); body.className = 'pg-frame-body';
            const wait = document.createElement('div'); wait.className = 'pg-wait'; wait.setAttribute('role', 'status');
            wait.append(document.createElement('i'), document.createElement('span'));
            w.append(name, body, wait);
            el.stage.append(w);
        }
        w.dataset.role = s.role;
        w.dataset.hidden = f.hidden ? 'true' : 'false';
        w.style.order = String(i);
        w.style.setProperty('--span', String(s.span));
        const fname = cleanText(String(f.name ?? ''), 20);
        setText(w.firstChild, fname);
        const body = w.children[1];
        presses.remote(f.id, f.wait, f.done, now());
        const pad = body.querySelector('.pg-hidden');
        const note = f.hidden ? 'hidden' : host.isPaused(f.html) ? 'paused' : f.html ? '' : 'empty';
        if (note) {
            host.unmount(f.id);
            if (!pad) { const p = document.createElement('p'); p.className = 'pg-hidden'; body.append(p); }
            setText(body.querySelector('.pg-hidden'), say(note));
        } else {
            pad?.remove();
            host.show(f.id, body, typeof f.html === 'string' ? f.html : null, theme, fname, f.mode);
        }
    });
    if (!shown.length) {
        if (!el.stage.querySelector('.pg-empty')) { const p = document.createElement('p'); p.className = 'pg-empty'; p.textContent = say('empty'); el.stage.append(p); }
    } else el.stage.querySelector('.pg-empty')?.remove();
    paintWaits();
    renderTabs(layout);
    renderSignal();
    renderStatus();
    updateMore();
    reportViews();
}

/* THE SIZE THIS SCREEN SAYS: the useful size of each shown frame's body (CSS px) and the person's scale, a hint for the AI's layout.
   Only a signed-in screen sends it (the server ignores the others), after a quiet moment, at most once every 2 s, only what changed. */
let viewTimer = 0, viewAt = 0;
const viewsSent = new Map();
function reportViews() {
    if (S.access !== 'account' || viewTimer) return;
    viewTimer = setTimeout(() => {
        viewTimer = 0; viewAt = Date.now();
        for (const w of el.stage.children) {
            const body = w.children[1], id = w.dataset.id;
            if (!id || !body || w.dataset.hidden === 'true') continue;
            const v = { kind: 'view', tab: id, w: Math.round(body.clientWidth), h: Math.round(body.clientHeight), scale: S.scale };
            const key = `${Math.round(v.w / 100)}x${Math.round(v.h / 100)}@${v.scale}`;
            if (viewsSent.get(id) !== key && v.w >= 240 && v.h >= 240 && v.w <= 8000 && v.h <= 8000 && send({ t: 'event', ...v })) viewsSent.set(id, key);
        }
    }, Math.max(300, 2000 - (Date.now() - viewAt)));
}

/* WHAT THE AI SEES OF ITS FRAME. A layout measured by the frame is sent when it changed (and now and then, the server forgets what is old);
   only a signed-in screen says it. A look (the AI asks for a picture) comes by the socket: the frame draws itself, the picture goes by POST. */
const layoutsSent = new Map();
function reportLayout(id, layout) {
    if (S.access !== 'account') return;
    const key = JSON.stringify(layout), seen = layoutsSent.get(id);
    if (seen && seen.key === key && Date.now() - seen.at < 600_000) return;
    if (send({ t: 'event', kind: 'layout', tab: id, ...layout })) layoutsSent.set(id, { key, at: Date.now() });
}
const looks = createLookBook();
function postLook(look, id, msg) {
    const body = msg.error ? { look, tab: id, error: msg.error } : msg.kind === 'state' ? { look, tab: id, state: msg.state } : { look, tab: id, type: msg.type, data: msg.data };
    fetch(`${base()}/shot`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-page-session': S.session ?? '' }, body: JSON.stringify(body), cache: 'no-store' }).catch(() => {});
}
/* full: true (the whole page): the frame's own picture is taken as ever, then pasted into the page's tour (page-full.js). */
const fulls = new Set();
async function answerLook(id, msg) {
    const look = looks.take(id), full = fulls.delete(id);
    if (!look) return;
    if (full && !msg.error && msg.kind !== 'state') { msg = await fullShot({ doc: document, win: window, own: { id }, frame: msg, limit: SHOT_BYTES, side: SHOT_SIDE }); }
    postLook(look, id, msg);
}

/* The stage fades at its bottom edge while there is more below (CSS: data-more). */
function updateMore() {
    const s = el.stage;
    s.dataset.more = s.scrollHeight - s.scrollTop - s.clientHeight > 6 ? 'true' : 'false';
}
el.stage.addEventListener('scroll', updateMore, { passive: true });
if (typeof ResizeObserver === 'function') new ResizeObserver(updateMore).observe(el.stage);

/* more tabs than the bar shows: the row (or the column) fades at the edge it goes on at (same idea as the stage) */
function tabsMore() {
    const t = el.tabs; const wide = t.scrollWidth > t.clientWidth + 1; const tall = t.scrollHeight > t.clientHeight + 1;
    const [pos, size, view] = tall ? [t.scrollTop, t.scrollHeight, t.clientHeight] : [t.scrollLeft, t.scrollWidth, t.clientWidth];
    const more = wide || tall;
    t.dataset.start = String(more && pos > 1);
    t.dataset.end = String(more && pos + view < size - 1);
}
el.tabs.addEventListener('scroll', tabsMore, { passive: true });
if (typeof ResizeObserver === 'function') new ResizeObserver(tabsMore).observe(el.tabs);

let lastLayout = null;
function renderTabs(layout) {
    if (layout) lastLayout = layout;
    const l = lastLayout;
    if (!l || l.template !== 'tabs') return;
    const list = bannerOf(allSignals(), now()).list;
    const keep = new Set(l.tabs.map((t) => t.id));
    for (const b of [...el.tabs.children]) if (!keep.has(b.dataset.id)) b.remove();
    l.tabs.forEach((t, i) => {
        let b = [...el.tabs.children].find((c) => c.dataset.id === t.id);
        if (!b) {
            b = document.createElement('button');
            b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.id = t.id;
            const label = document.createElement('span'); label.className = 'pg-tab-label';
            b.append(label);
        }
        if (el.tabs.children[i] !== b) el.tabs.insertBefore(b, el.tabs.children[i] ?? null);
        setText(b.firstChild, t.name);
        b.setAttribute('aria-selected', t.id === l.active ? 'true' : 'false');
        b.dataset.on = t.id === l.active ? 'true' : 'false';
        b.dataset.hidden = t.hidden ? 'true' : 'false';
        b.tabIndex = t.id === l.active ? 0 : -1;
        if (t.id === l.active && S.shownTab !== t.id) { S.shownTab = t.id; b.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
        const emitter = frameById(t.id)?.emitter;
        const hit = list.find((s) => emitter && s.emitter === cleanText(String(emitter), 40));
        if (hit) b.dataset.signal = hit.level; else delete b.dataset.signal;
        b.setAttribute('aria-label', hit ? `${t.name}, ${hit.level}` : t.name);
    });
    root.dataset.many = String(l.tabs.length > 4);
    const activeName = l.tabs.find((t) => t.id === l.active)?.name ?? '';
    setText($('pg-tabs-pick-name'), activeName);
    pick.setAttribute('aria-label', `${say('tabsPick')}: ${activeName}`);
    tabsMore();
}

function renderSignal() {
    const b = bannerOf(allSignals(), now());
    el.signal.dataset.level = b.top?.level ?? '';
    el.signal.setAttribute('role', b.top?.level === 'urgent' ? 'alert' : 'status');
    setText(el.from, b.top ? b.top.emitter : '');
    setText(el.text, b.top ? b.top.text : '');
    el.more.hidden = b.more === 0;
    setText(el.more, b.more ? say('moreSignals', { n: b.more }) : '');
    el.signal.dataset.go = b.top && lastLayout?.template === 'tabs' && b.top.emitter && S.page?.frames?.some((f) => cleanText(String(f.emitter ?? ''), 40) === b.top.emitter) ? 'true' : 'false';
    el.signal.tabIndex = el.signal.dataset.go === 'true' ? 0 : -1;
}

function renderStatus() {
    el.status.dataset.link = S.link;
    /* One time only, the clock. The moment of the last update is the status' tooltip, not a second time in the bar. */
    setText(el.status, S.link === 'retry' ? say('reconnecting') : say('live'));
    el.status.title = S.link !== 'retry' && S.updatedAt ? say('updated', { time: clockText(S.updatedAt) }) : '';
}

/* ---------- scale: the person's own setting, on this device (the page's storage, never the frame's) ---------- */
function showScale() {
    root.style.setProperty('--scale', String(S.scale / 100));
    setText($('pg-scale-reset'), `${S.scale} %`);
    $('pg-scale-down').disabled = S.scale <= SCALE.min;
    $('pg-scale-up').disabled = S.scale >= SCALE.max;
    for (const [id, word] of [['pg-scale-down', 'scaleDown'], ['pg-scale-up', 'scaleUp'], ['pg-scale-reset', 'scaleReset']]) $(id).setAttribute('aria-label', say(word));
    $('pg-scale').setAttribute('aria-label', say('scaleReset'));
}
function setScale(n) {
    if (n === S.scale) return;
    S.scale = n;
    try { localStorage.setItem(SCALE_KEY, String(n)); } catch { /* private mode: kept until the page closes */ }
    showScale();
    if (S.page) render();   /* the frames take the new size: a fit frame fits again, a scroll frame comes back where it was */
}
try { S.scale = scaleOf(localStorage.getItem(SCALE_KEY)); } catch { S.scale = SCALE.def; }
showScale();
$('pg-scale-down').addEventListener('click', () => setScale(stepScale(S.scale, -1)));
$('pg-scale-up').addEventListener('click', () => setScale(stepScale(S.scale, 1)));
$('pg-scale-reset').addEventListener('click', () => setScale(SCALE.def));

/* ---------- the settings menu and the hidden bar: this device's own choices (never the AI's, never a frame's) ---------- */
const menuBtn = $('pg-menu-btn'), menu = $('pg-menu'), barShow = $('pg-bar-show'), hideBtn = $('pg-fullscreen');
menuBtn.setAttribute('aria-label', say('menu'));
menu.setAttribute('aria-label', say('menu'));
$('pg-scale').setAttribute('aria-label', say('size'));
setText(hideBtn, say('hideBar'));
barShow.setAttribute('aria-label', say('showBar'));
setText($('pg-bar-show-word'), say('showBar'));
barShow.title = say('showBar');
menuBtn.title = say('menu');
function setMenu(open, focusBack) {
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) $('pg-scale-up').focus(); else if (focusBack) menuBtn.focus();
}
menuBtn.addEventListener('click', () => setMenu(menu.hidden, false));
/* the tabs as a drop-down list (a low or small landscape screen, a phone with many tabs): one button names the active tab and opens the list */
const pick = $('pg-tabs-pick');
pick.title = say('tabsPick');
function setPick(open, focusBack) {
    root.dataset.pick = open ? 'open' : '';
    pick.setAttribute('aria-expanded', String(open));
    if (open) {
        const r = el.head.getBoundingClientRect();
        root.style.setProperty('--pick-top', `${Math.round(r.top)}px`);
        root.style.setProperty('--pick-bottom', `${Math.round(r.bottom)}px`);
        (el.tabs.querySelector('[data-on="true"]') ?? el.tabs.firstElementChild)?.focus();
    } else if (focusBack) pick.focus();
}
pick.addEventListener('click', () => setPick(root.dataset.pick !== 'open'));
window.addEventListener('resize', () => { if (root.dataset.pick === 'open') setPick(false); });
document.addEventListener('pointerdown', (e) => { if (root.dataset.pick === 'open' && !el.tabs.contains(e.target) && !pick.contains(e.target)) setPick(false); }, true);
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !el.head.contains(e.target)) setMenu(false); }, true);
el.head.addEventListener('focusout', (e) => { if (!menu.hidden && e.relatedTarget && !el.head.contains(e.relatedTarget)) setMenu(false); });
let barHint = 0;
function showBar(hidden, focus) {
    root.dataset.bar = hidden ? 'hidden' : '';
    barShow.hidden = !hidden;
    barShow.dataset.hint = hidden ? 'true' : 'false';
    clearTimeout(barHint);
    if (hidden) { setMenu(false); setPick(false); barHint = setTimeout(() => { barShow.dataset.hint = 'false'; }, 5000); if (focus) barShow.focus(); }
    else if (focus) menuBtn.focus();
}
function setBar(hidden, focus) {
    try { if (hidden) localStorage.setItem(BAR_KEY, 'hidden'); else localStorage.removeItem(BAR_KEY); } catch { /* private mode: kept until the page closes */ }
    showBar(hidden, focus);
}
hideBtn.addEventListener('click', () => setBar(true, true));
barShow.addEventListener('click', () => setBar(false, true));
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (root.dataset.pick === 'open') { e.preventDefault(); setPick(false, true); } else if (!menu.hidden) { e.preventDefault(); setMenu(false, true); } else if (root.dataset.bar === 'hidden') { e.preventDefault(); setBar(false, true); }
});
try { if (localStorage.getItem(BAR_KEY) === 'hidden') showBar(true, false); } catch { /* no storage: the bar stays */ }

/* ---------- touch ---------- */
function selectTab(id, why) {
    if (!S.page || S.active === id) return;
    S.active = id;
    send({ t: 'event', kind: 'tab', tab: id, ...(why ? { why } : {}) });
    render();
}
const touched = () => { S.lastTouch = Date.now(); };
document.addEventListener('pointerdown', touched, true);
document.addEventListener('keydown', touched, true);

let press = null;
el.tabs.addEventListener('pointerdown', (e) => { press = { b: e.target.closest('button'), x: e.clientX, y: e.clientY }; });
/* The tab changes on RELEASE, on the same button, without a drag: a finger that slides to scroll chooses nothing. */
el.tabs.addEventListener('pointerup', (e) => {
    const b = e.target.closest('button');
    const p = press; press = null;
    if (!p || !b || b !== p.b || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) return;
    selectTab(b.dataset.id);
    setPick(false);
});
el.tabs.addEventListener('pointercancel', () => { press = null; });
/* A click that is no pointer (detail 0: a screen reader's activation) chooses the tab as well; a finger's is chosen on release above. */
el.tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && e.detail === 0 && e.pointerType !== 'mouse') { selectTab(b.dataset.id); setPick(false, true); } });
el.tabs.addEventListener('keydown', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const all = [...el.tabs.children];
    const i = all.indexOf(b);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectTab(b.dataset.id); if (root.dataset.pick === 'open') setPick(false, true); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
});
const goToSignal = () => {
    if (el.signal.dataset.go !== 'true') return;
    const top = bannerOf(allSignals(), now()).top;
    const f = top && S.page.frames.find((x) => cleanText(String(x.emitter ?? ''), 40) === top.emitter);
    if (f) selectTab(f.id);
};
el.signal.addEventListener('pointerup', goToSignal);
el.signal.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goToSignal(); } });

/* ---------- tick: clock, expiry, idle return ---------- */
function tick() {
    if (Date.now() - viewAt > 600_000) { viewsSent.clear(); reportViews(); }   /* said again now and then: the server forgets what is old */
    setText(el.clock, clockText(Date.now()));
    renderStatus();
    for (const gone of presses.expire(now())) host.ack(gone.frame, gone.id, gone.state);
    maybeReload();
    paintWaits();
    S.locals = S.locals.filter((s) => s.until > now());
    S.pushed = S.pushed.filter((s) => !(typeof s.until === 'number' && s.until <= now()));
    renderSignal();
    renderTabs();
    const home = S.page?.frames?.[0]?.id;
    if (lastLayout?.template === 'tabs' && home && shouldGoHome(S.lastTouch, Date.now(), S.active === home, IDLE_HOME_MS)) selectTab(home, 'idle');
}
let resizeFrame = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(render); });

/* ---------- overlays ---------- */
function showClosed(reason) {
    /* A session that only ran out is not a refusal: the screen asks again by itself (the code form, or a silent sign-in). */
    if (reason === 'expired') { reopen(); return; }
    S.closed = true;
    try { localStorage.removeItem(sessionKey()); } catch { /* private mode */ }
    stopLinks();
    el.codeView.hidden = true;
    el.closed.hidden = false;
    /* A signed-in screen has no code to ask for: it was the person's right that went. */
    const lost = reason === 'revoked' && S.access === 'account';
    setText(el.closedText, say(lost ? 'closedLost' : reason === 'revoked' ? 'closedRevoked' : reason === 'deleted' ? 'closedDeleted' : reason === 'account' ? 'closedAccount' : 'closedGeneric'));
    /* The session is forgotten: a fresh load asks for the new code. */
    el.closedAgain.hidden = reason !== 'revoked' || lost;
    setText(el.closedAgain, say('closedAgain'));
}
el.closedAgain.addEventListener('click', () => location.reload());
function showCode(error) {
    el.codeView.hidden = false;
    setText($('pg-code-title'), say('codeTitle'));
    setText($('pg-code-hint'), say('codeHint'));
    setText($('pg-code-go'), say('codeOpen'));
    el.codeError.hidden = !error;
    setText(el.codeError, error ? say(error) : '');
    el.codeInput.value = '';
    el.codeInput.focus();
}

/* ---------- the link to the server ---------- */
function stopLinks() {
    clearTimeout(S.pollTimer); clearTimeout(S.wsTimer);
    S.polling = false;
    try { S.ws?.close(); } catch { /* already closed */ }
    S.ws = null;
}

/* Sent on the socket, or by a request while polling; true when it went. A touch with a number is answered (ack) either way. */
function send(ev) {
    if (S.ws && S.ws.readyState === 1) { S.ws.send(JSON.stringify(ev)); return true; }
    if (S.polling && S.session) {
        fetch(`${base()}/event`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-page-session': S.session }, body: JSON.stringify(ev), cache: 'no-store' })
            .then(async (res) => { const a = await res.json().catch(() => null); if (Number.isInteger(ev.n)) acked(ev.n, res.ok && a?.status === 'shown'); })
            .catch(() => { if (Number.isInteger(ev.n)) acked(ev.n, false); });
        return true;
    }
    return false;
}

function applyState(st) {
    if (!st) return;
    if (st.closed) { showClosed(st.closed); return; }
    S.gotState = true;
    S.updatedAt = Date.now();
    if (st.build) { S.liveBuild = st.build; maybeReload(); }
    if (st.now) S.skew = st.now - Date.now();
    if (st.access) S.access = st.access;
    if (st.rev === S.rev && S.page) { renderStatus(); return; }
    S.rev = st.rev; S.name = st.name || S.name; S.page = st.page;
    S.pushed = S.pushed.filter((p) => typeof p.until !== 'number' || p.until > now());
    render();
}

function onWsMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'state') {
        S.wsFailures = 0; S.link = 'live';
        if (S.polling) { S.polling = false; clearTimeout(S.pollTimer); }
        applyState(readState(m));
    } else if (m.t === 'signal') {
        const [sig] = liveSignals([m.signal ?? m], now());
        if (sig) { S.pushed.push(sig); S.pushed = S.pushed.slice(-SIGNAL_CAP); renderSignal(); renderTabs(); }
    } else if (m.t === 'ack') {
        if (Number.isInteger(m.n)) acked(m.n, m.status === 'shown');
    } else if (m.t === 'look' && typeof m.id === 'string' && typeof m.tab === 'string') { if (looks.ask(m.id, m.tab)) { if (m.full === true) fulls.add(m.tab); host.look(m.tab, m.state === true ? 'state' : 'shot'); } else postLook(m.id, m.tab, { error: 'a look is already waiting' }); }
    else if (m.t === 'closed') showClosed(m.reason);
}

function connectWs() {
    if (S.closed) return;
    clearTimeout(S.wsTimer);
    S.lastWsTry = Date.now();
    let got = false;
    let ws;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${base()}/ws`); } catch { wsFailed(false); return; }
    S.ws = ws;
    ws.onopen = () => { viewsSent.clear(); layoutsSent.clear(); reportViews(); ws.send(JSON.stringify({ t: 'hello', session: S.session, rev: S.rev })); };
    ws.onmessage = (e) => { got = true; onWsMessage(e.data); };
    ws.onclose = (e) => {
        if (S.ws !== ws) return;
        S.ws = null;
        if (S.closed) return;
        if (e.code === 4003) { showClosed('revoked'); return; }
        wsFailed(got);
    };
    ws.onerror = () => { /* the close that follows decides */ };
}

function wsFailed(hadState) {
    if (hadState) S.wsFailures = 0; else S.wsFailures += 1;
    S.link = 'retry';
    renderStatus();
    if (!S.gotState && !S.reopened && S.wsFailures === 1) { S.reopened = true; reopen(); return; }
    if (usePolling(S.wsFailures)) startPolling();
    const wait = usePolling(S.wsFailures) ? WS_RETRY_WHILE_POLLING_MS : retryDelay(Math.max(0, S.wsFailures - 1));
    S.wsTimer = setTimeout(connectWs, wait);
}

function startPolling() {
    if (S.polling) return;
    S.polling = true;
    const loop = async () => {
        if (!S.polling || S.closed) return;
        try {
            const res = await fetch(`${base()}/state?since=${S.rev}`, { headers: { 'x-page-session': S.session ?? '' }, cache: 'no-store' });
            if (res.status === 401 || res.status === 403) { stopLinks(); reopen(); return; }
            if (res.status === 404 || res.status === 410) { showClosed('deleted'); return; }
            if (res.ok && res.status !== 204) {
                const st = readState(await res.json());
                S.link = 'poll';
                applyState(st);
            } else if (res.ok) S.link = 'poll';
        } catch { S.link = 'retry'; renderStatus(); }
        if (S.polling && !S.closed) S.pollTimer = setTimeout(loop, POLL_MS);
    };
    loop();
}

/* A session from the server, with the code when the page asks for one. */
async function openSession(code) {
    const res = await fetch(`${base()}/open`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(code ? { code } : {}), cache: 'no-store' });
    if (res.status === 429) return { error: 'codeWait' };
    if (res.status === 401 || res.status === 403) { const b = await res.json().catch(() => ({})); return { need: b.need ?? true }; }
    if (res.status === 404 || res.status === 410) { const b = await res.json().catch(() => ({})); return { gone: b.reason ?? 'deleted' }; }
    if (!res.ok) throw new Error(`open ${res.status}`);
    const body = await res.json();
    return { session: typeof body.session === 'string' ? body.session : '', access: ['account', 'code', 'none'].includes(body.access) ? body.access : null };
}

function keep(session, access) {
    S.session = session; if (access) S.access = access;
    try { if (session) localStorage.setItem(sessionKey(), session); } catch { /* private mode */ }
    S.wsFailures = 0; S.polling = false;
    el.codeView.hidden = true;
    connectWs();
}

async function reopen(code) {
    if (S.closed) return;
    stopLinks();
    try { localStorage.removeItem(sessionKey()); } catch { /* private mode */ }
    try {
        const r = await openSession(code);
        if (r.gone) { showClosed(r.gone); return; }
        if (r.error) { showCode(r.error); return; }
        /* A signed-in screen has no code to type: the person needs an account that may open it. */
        if (r.need === 'account') { showClosed('account'); return; }
        if (r.need) { showCode(code ? 'codeWrong' : null); return; }
        keep(r.session, r.access);
    } catch {
        S.link = 'retry'; renderStatus();
        S.wsFailures += 1;
        S.wsTimer = setTimeout(() => reopen(code), retryDelay(Math.max(0, S.wsFailures - 1)));
    }
}

el.codeForm.addEventListener('submit', (e) => { e.preventDefault(); const code = el.codeInput.value.trim(); if (code) reopen(code); });

/* ---------- start ---------- */
function start() {
    setText(el.status, say('loading'));
    setInterval(tick, 1000);
    tick();
    const demo = document.getElementById('page-demo');
    if (demo) {
        S.id = S.id ?? 'demo';
        S.link = 'live';
        applyState(readState(JSON.parse(demo.textContent)));
        return;
    }
    if (!S.id) { showClosed('deleted'); return; }
    let stored = null;
    try { stored = localStorage.getItem(sessionKey()); } catch { /* private mode */ }
    if (stored) { S.session = stored; connectWs(); } else reopen();
}
start();
