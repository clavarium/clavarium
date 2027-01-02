/* THE ISOLATED FRAMES of the interactive display. One iframe per mounted frame:
 *   - sandbox="allow-scripts" and NEVER allow-same-origin: the document gets an opaque origin, no cookie, no storage, no
 *     reach into the page, no navigation;
 *   - srcdoc starts with the CSP (page-core.js buildSrcdoc): nothing may be fetched, nothing may be sent;
 *   - the only word from a frame is postMessage({signal:[level,text]}), taken when event.source IS this frame's window,
 *     and cut and rate-limited here; the emitter's name is written by the page, never by the frame;
 *   - a frame that is not shown (another tab, hidden by the server) is frozen: its iframe is removed, only the last html
 *     stays in the page's state, and it is drawn again on return.
 * The host never moves an iframe in the DOM (that reloads it): the caller hands it the container each time. */
import { THEME_VARS, FRAME_SANDBOX, FRAME_HTML_MAX, FRAME_GRACE_MS, FRAME_BAD_MAX, MARKS_KEY, BAD_KEY, buildSrcdoc, pickStyle, acceptFrameMessage, rateAllow, pressRate, frameHash, splitMarks, pickMode } from './page-core.js';

/* The theme of the page as the frames read it: the computed value of each variable on `el`, and the name of its style. */
export function readTheme(win, el) {
    const cs = win.getComputedStyle(el);
    const theme = {};
    for (const name of THEME_VARS) theme[name] = cs.getPropertyValue(`--${name}`).trim();
    theme.style = pickStyle(el.dataset.style);
    theme.scale = cs.getPropertyValue('--scale').trim();
    return theme;
}

export function createFrameHost({ doc, win, onSignal, onPress = () => {}, onReplace = () => {}, onLayout = () => {}, onShot = () => {} }) {
    const live = new Map(); // id -> { iframe, key, html, sent: [], pressed: [] }
    /* Where each frame was scrolled last (its own word, {scroll}): given back when the frame is replaced or drawn again (a tab). */
    const scrolls = new Map();

    /* Content that stopped a page (page-core.js, FRAME_GRACE_MS): read once, from the marks a dead page left. */
    const owner = Math.random().toString(36).slice(2);
    const read = (key) => { try { const v = JSON.parse(win.localStorage.getItem(key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
    const write = (key, v) => { try { win.localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: no memory, no harm */ } };
    const found = splitMarks(read(MARKS_KEY), Date.now());
    const bad = new Set(read(BAD_KEY));
    if (found.dead.length) { found.dead.forEach((h) => bad.add(h)); write(BAD_KEY, [...bad].slice(-FRAME_BAD_MAX)); }
    write(MARKS_KEY, found.keep);
    const unmark = (h) => write(MARKS_KEY, read(MARKS_KEY).filter((m) => !(m.h === h && m.o === owner)));
    const mark = (h) => { write(MARKS_KEY, [...read(MARKS_KEY), { h, t: Date.now(), o: owner }]); setTimeout(() => unmark(h), FRAME_GRACE_MS); };
    win.addEventListener('pagehide', () => write(MARKS_KEY, read(MARKS_KEY).filter((m) => m.o !== owner)));
    const isPaused = (html) => typeof html === 'string' && bad.has(frameHash(html));

    function onMessage(event) {
        for (const [id, entry] of live) {
            const w = entry.iframe.contentWindow;
            if (!w || event.source !== w) continue;
            const msg = acceptFrameMessage(event.data, true);
            if (!msg) return;
            if (msg.kind === 'scroll') { scrolls.set(id, msg.top); return; }
            if (msg.kind === 'layout') { const t = Date.now(); if (t - (entry.layoutAt ?? 0) >= 1000) { entry.layoutAt = t; onLayout(id, msg.layout); } return; }
            /* A picture is taken only while a look is waiting, once. */
            if (msg.kind === 'shot' || msg.kind === 'state') { if (entry.looking) { clearTimeout(entry.looking); entry.looking = 0; onShot(id, msg); } return; }
            if (msg.kind === 'press') {
                const pr = pressRate(entry.pressed, Date.now());
                entry.pressed = pr.history;
                if (pr.ok) onPress(id, msg); else ack(id, msg.id, 'refused');
                return;
            }
            const rate = rateAllow(entry.sent, Date.now());
            entry.sent = rate.history;
            if (rate.ok) onSignal(id, msg);
            return;
        }
        // Not one of ours: dropped without a word.
    }
    win.addEventListener('message', onMessage);

    /* Tell a frame what became of its button: sent, late (pressable again), refused (shown for a moment) or idle. */
    function ack(id, pressId, state) {
        try { live.get(id)?.iframe.contentWindow?.postMessage({ ack: String(pressId), state }, '*'); } catch { /* a frame that went */ }
    }

    /* The AI asked for a picture of frame `id`: the frame draws itself (page-look.js) and answers once, or onShot gets an error after 8 s. */
    function look(id, what = 'shot') {
        const entry = live.get(id);
        if (!entry?.iframe.contentWindow || entry.looking) { onShot(id, { kind: 'shot', error: entry ? 'a look is already waiting' : 'the frame is not shown' }); return; }
        entry.looking = setTimeout(() => { entry.looking = 0; onShot(id, { kind: 'shot', error: 'the frame did not draw in time' }); }, 8000);
        try { entry.iframe.contentWindow.postMessage({ look: what === 'state' ? 'state' : 'shot' }, '*'); } catch { clearTimeout(entry.looking); entry.looking = 0; onShot(id, { kind: 'shot', error: 'the frame is not shown' }); }
    }

    function unmount(id, forget = false) {
        if (forget) scrolls.delete(id);
        const entry = live.get(id);
        if (!entry) return;
        dropPending(entry);
        entry.iframe.removeAttribute('srcdoc');
        entry.iframe.remove();
        live.delete(id);
    }

    /* DOUBLE BUFFER. A frame that is replaced keeps its old iframe, whole and opaque, until the new one has loaded AND drawn (load,
       then two animation frames); then the new one goes on top (instantly, or with a very short crossing when the structure
       changed: it rises from 0 to 1 above the old one, which never dims) and the old one is removed. Never a bare background. */
    const skeleton = (h) => h.replace(/>[^<]*</g, '><').replace(/\s+/g, ' ').replace(/<([a-z0-9-]+)[^>]*>/gi, '<$1>');
    const reduced = () => { try { return win.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
    const newIframe = (label) => {
        const iframe = doc.createElement('iframe');
        iframe.setAttribute('sandbox', FRAME_SANDBOX);
        iframe.setAttribute('referrerpolicy', 'no-referrer');
        iframe.setAttribute('allow', '');
        iframe.setAttribute('title', label || 'Frame');
        iframe.className = 'pg-iframe';
        return iframe;
    };
    const dropPending = (entry) => {
        if (!entry.next) return;
        entry.next.removeAttribute('srcdoc');
        entry.next.remove();
        entry.next = null;
    };
    function swapIn(id, entry, next, soft) {
        if (entry.next !== next) return; // overtaken by a newer html
        const old = entry.iframe;
        entry.next = null;
        entry.iframe = next;
        const done = () => { old.removeAttribute('srcdoc'); old.remove(); };
        if (!soft || reduced()) { next.style.opacity = ''; done(); return; }
        next.style.opacity = '';
        next.classList.add('pg-in');
        let over = false;
        const end = () => { if (over) return; over = true; next.classList.remove('pg-in'); done(); };
        next.addEventListener('animationend', end, { once: true });
        setTimeout(end, 400);
    }

    /* Show `html` in `container` (the frame's body), or freeze the frame when `html` is null. */
    function show(id, container, html, theme, label, mode) {
        if (html === null || typeof html !== 'string' || html.length > FRAME_HTML_MAX) { unmount(id); return; }
        const how = pickMode(mode);
        const key = `${JSON.stringify(theme)}\u0000${how}\u0000${html}`;
        let entry = live.get(id);
        if (entry && entry.iframe.parentNode !== container) { unmount(id); entry = undefined; }
        if (!entry) {
            const iframe = newIframe(label);
            entry = { iframe, next: null, key: null, html: undefined, sent: [], pressed: [] };
            live.set(id, entry);
            container.append(iframe);
        }
        if (entry.key === key) return; // the same, nothing at all
        const replaced = entry.html !== undefined && entry.html !== html;
        const soft = replaced && skeleton(entry.html) !== skeleton(html);
        const fresh = entry.html === undefined;
        entry.key = key;
        entry.html = html;
        mark(frameHash(html));
        const srcdoc = buildSrcdoc(html, theme, { mode: how, scroll: scrolls.get(id) });
        if (fresh) entry.iframe.srcdoc = srcdoc;
        else {
            dropPending(entry);
            const next = newIframe(label);
            next.setAttribute('data-next', '');
            next.style.opacity = '0';
            next.style.pointerEvents = 'none';
            entry.next = next;
            next.addEventListener('load', () => win.requestAnimationFrame(() => win.requestAnimationFrame(() => { next.style.pointerEvents = ''; next.removeAttribute('data-next'); swapIn(id, entry, next, soft); })), { once: true });
            next.srcdoc = srcdoc;
            container.append(next);
        }
        if (replaced) onReplace(id);
    }

    /* Drop every frame not in `keep` (a Set of ids): the frames of conversations that are gone. */
    function prune(keep) { for (const id of [...live.keys()]) if (!keep.has(id)) unmount(id, true); }
    const has = (id) => live.has(id);
    const dispose = () => { win.removeEventListener('message', onMessage); for (const id of [...live.keys()]) unmount(id); };
    return { show, unmount, prune, has, dispose, isPaused, ack, look };
}
