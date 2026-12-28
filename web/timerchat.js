/* THE TIMERS IN THE CHAT (#720, mockup C): what runs is seen from the conversation itself, not only in Assets.
 *
 *   - THE PILL, in the conversation's bar, while something runs: the soonest timer (its time going down: « 12 min » above
 *     two minutes, « 1:45 » below), or the step of the meal planning that runs (« Pasta 8:40 »); a bell and the colour of
 *     the alert while one rings. Nothing at all when nothing runs. A tap opens the sheet.
 *   - THE SHEET: the very tiles and planning of the Assets page (timers.js, planning.js: one drawing), in a drawer above the
 *     box on a phone (capped, scrolling, closed by typing) and in a panel on the right on a tablet or a desktop (open from the
 *     start, the last choice kept on this device). It never opens by itself when one rings.
 *   - THE ALERT, one line above the box, only while one rings: « Sauce +0:12 » and Stop; from two, their names and « Stop all ».
 *     It never covers the box nor the last message (the thread shrinks from its top), and never takes the focus.
 *
 * The time runs HERE from the end time the server gave (and its own hour): no second timer on the server's side, the page
 * reads it again as the tiles do. For a screen reader: the alert is role="alert"; the time is told in a polite region, once a
 * minute and under ten seconds, never every second; the pill's name says its state, never the colour alone.
 *
 * Pure (read by test/timerchat.test.mjs): clock(ms), compact(ms), spoken(ms), pick(data, now), alertOf(ringing), shouldTell(...).
 * In a page: mount(options) -> { wrap, pill, alert, sheet, body, update(data), tick(), toggle(), close(), place(parley, simple), isOpen() }.
 *   options.say(key, english, vars)    words
 *   options.stop(ids)                  silences them: a promise
 *   options.wide()                     a tablet or a desktop (panel on the right), else a phone (drawer)
 *   options.changed()                  the sheet opened or closed
 * Text nodes only. Words: English here, the page's words for others (say). */
((root) => {
    const KEY = 'clavarium-timers-open';
    const zero = (n) => String(n).padStart(2, '0');
    const clock = (ms) => {
        const s = Math.max(0, Math.ceil(ms / 1000));
        const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
        return h ? `${h}:${zero(m)}:${zero(r)}` : `${m}:${zero(r)}`;
    };
    /* In the pill: whole minutes above two minutes (« 12 min », « 1 h 05 »), minutes and seconds under. */
    const compact = (ms) => {
        if (ms > 120_000) {
            const m = Math.floor(ms / 60_000);
            return m >= 60 ? `${Math.floor(m / 60)} h ${zero(m % 60)}` : `${m} min`;
        }
        return clock(ms);
    };
    /* For a screen reader: « 1 min 45 », « 8 s » (no language of its own: the units are signs). */
    const spoken = (ms) => {
        const s = Math.max(0, Math.ceil(ms / 1000));
        if (s < 60) return `${s} s`;
        const m = Math.floor(s / 60); const r = s % 60;
        return r ? `${m} min ${r}` : `${m} min`;
    };
    const hourOf = (ms) => { const d = new Date(ms); return `${zero(d.getHours())}:${zero(d.getMinutes())}`; };

    /* What the pill, the alert and the sheet need, from what the server said (the timers and the planning) at this hour. */
    function pick(data, now) {
        const timers = (Array.isArray(data?.timers) ? data.timers : []).filter((t) => t && (t.state === 'running' || t.state === 'ringing'));
        const plan = data?.plan && data.plan.state !== 'done' && Array.isArray(data.plan.steps) ? data.plan : null;
        const stepOf = new Map((plan?.steps ?? []).filter((s) => s.timerId).map((s) => [String(s.timerId), s]));
        const nameOf = (t) => stepOf.get(String(t.id))?.name ?? t.name;
        const ringing = timers.filter((t) => t.state === 'ringing').map((t) => ({ id: t.id, name: nameOf(t), over: Math.max(0, now - (t.endsAt ?? now)) }));
        const running = timers.filter((t) => t.type === 'timer' && t.state === 'running')
            .map((t) => ({ id: t.id, name: nameOf(t), ms: Math.max(0, t.endsAt - now), step: stepOf.has(String(t.id)) }))
            .sort((a, b) => a.ms - b.ms || Number(a.id) - Number(b.id));
        const watch = timers.find((t) => t.type === 'stopwatch' && t.state === 'running');
        return {
            count: timers.length,
            ringing,
            next: running[0] ?? null,
            watch: watch ? { id: watch.id, name: watch.name, ms: Math.max(0, now - watch.startedAt) } : null,
            plan: plan ? { name: plan.name, at: plan.target } : null,
            any: timers.length > 0 || Boolean(plan),
        };
    }
    /* The alert's words and button, from the names that ring: one -> its name and Stop; two -> both and Stop all; more -> a count. */
    function alertOf(ringing, say = (k, en, v) => en.replace(/\{(\w+)\}/g, (a, k2) => (v && k2 in v ? v[k2] : a))) {
        if (!ringing.length) return null;
        if (ringing.length === 1) return { text: ringing[0].name, all: false, over: ringing[0].over };
        return {
            text: ringing.length === 2 ? ringing.map((r) => r.name).join(' · ') : say('set-tm-n', '{n} timers', { n: ringing.length }),
            all: true, over: 0,
        };
    }
    /* The polite region speaks at each new minute and once under ten seconds: never every second. */
    function shouldTell(was, id, ms) {
        const s = Math.ceil(ms / 1000);
        const minute = Math.floor(s / 60);
        if (!was || was.id !== id) return { tell: false, mark: { id, minute, low: s <= 10 } };
        if (s <= 10) return { tell: !was.low, mark: { id, minute, low: true } };
        return { tell: minute !== was.minute, mark: { id, minute, low: false } };
    }

    const SVG = 'http://www.w3.org/2000/svg';
    const node = (tag, cls, text) => { const n = root.document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const svg = (paths, cls) => {
        const s = root.document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true');
        for (const d of paths) { const p = root.document.createElementNS(SVG, 'path'); p.setAttribute('d', d); s.append(p); }
        return s;
    };
    const ICONS = {
        timer: ['M10 2h4', 'M12 14l3-3', 'M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z'],
        bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
        chevron: ['M6 9l6 6 6-6'],
    };

    function mount({ say = (k, en, v) => en, stop = async () => {}, wide = () => true, changed = () => {} } = {}) {
        const fill = (en, vars) => en.replace(/\{(\w+)\}/g, (a, k) => (k in vars ? String(vars[k]) : a));
        const said = (k, en, vars = {}) => fill(say(k, en, vars), vars);
        let data = null; let offset = 0; let phoneOpen = false; let told = null; let view = null;
        const stored = () => { try { const v = root.localStorage.getItem(KEY); return v === '1' ? true : v === '0' ? false : null; } catch { return null; } };
        const remember = (v) => { try { root.localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* a private window */ } };
        const now = () => Date.now() + offset;

        /* THE PILL */
        const wrap = node('span', 'tp-wrap'); wrap.hidden = true;
        const pill = node('button', 'tp-now'); pill.type = 'button'; pill.id = 'timer-pill'; pill.setAttribute('aria-controls', 'timers-sheet'); pill.setAttribute('aria-expanded', 'false');
        const icon = node('span', 'tp-icon'); icon.append(svg(ICONS.timer, 'tp-svg'));
        const text = node('span', 'tp-text'); text.setAttribute('aria-hidden', 'true');
        const chev = svg(ICONS.chevron, 'tp-chev');
        pill.append(icon, text, chev);
        const live = node('span', 'tm-live'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
        wrap.append(pill, live);

        /* THE ALERT, above the box */
        const alert = node('div', 'tm-alert'); alert.id = 'timers-alert'; alert.setAttribute('role', 'alert'); alert.hidden = true;
        const aBell = svg(ICONS.bell, 'tm-alert-bell');
        const aText = node('span', 'tm-alert-text'); const aNames = node('b', 'tm-alert-names'); const aOver = node('span', 'tm-alert-over'); aOver.setAttribute('aria-hidden', 'true');
        aText.append(aNames, aOver);
        const aStop = node('button', 'tm-alert-stop'); aStop.type = 'button';
        alert.append(aBell, aText, aStop);

        /* THE SHEET: a drawer or a panel; the tiles are drawn in its body by the page (timers.js, planning.js). */
        const sheet = node('section', 'tm-sheet'); sheet.id = 'timers-sheet'; sheet.hidden = true;
        const head = node('div', 'tm-sheet-head');
        const title = node('b', 'tm-sheet-title');
        const shut = node('button', 'tm-sheet-shut'); shut.type = 'button'; shut.append(svg(ICONS.chevron, 'tp-chev'));
        head.append(title, shut);
        const body = node('div', 'tm-sheet-body tm-panel');
        sheet.append(head, body);

        const isOpen = () => Boolean(data && view?.any && (wide() ? (stored() ?? true) : phoneOpen));
        function paintOpen() {
            const open = isOpen();
            sheet.hidden = !open;
            pill.setAttribute('aria-expanded', String(open));
            pill.dataset.open = String(open);
            sheet.dataset.layout = wide() ? 'panel' : 'drawer';
            pill.dataset.layout = sheet.dataset.layout;
            return open;
        }
        function toggle() {
            if (wide()) remember(!isOpen()); else phoneOpen = !phoneOpen;
            paintOpen(); reshaped(); changed();
        }
        function close() { if (!isOpen()) return; if (wide()) remember(false); else phoneOpen = false; paintOpen(); reshaped(); changed(); }
        pill.addEventListener('click', toggle);
        shut.addEventListener('click', () => { close(); pill.focus?.(); });
        const escape = (e) => { if (e.key === 'Escape' && isOpen() && !e.defaultPrevented) { e.preventDefault(); close(); pill.focus?.(); } };
        pill.addEventListener('keydown', escape); sheet.addEventListener('keydown', escape);
        aStop.addEventListener('click', async () => {
            const ids = (view?.ringing ?? []).map((r) => r.id);
            if (!ids.length) return;
            aStop.disabled = true;
            try { await stop(ids); } catch { /* the next read says how it stands */ }
            aStop.disabled = false;
        });

        function paintPill() {
            const n = now();
            view = pick(data, n);
            wrap.hidden = !view.any;
            if (!view.any) { alert.hidden = true; sheet.hidden = true; told = null; return; }
            const ringing = view.ringing;
            const ring = ringing.length > 0;
            pill.dataset.ringing = String(ring);
            pill.dataset.many = String(ringing.length > 1);
            const icoKind = ring ? 'bell' : 'timer';
            if (icon.dataset.kind !== icoKind) { icon.dataset.kind = icoKind; icon.replaceChildren(svg(ICONS[icoKind], 'tp-svg')); }
            let label; let shown; let name = '';
            if (ring) {
                shown = ringing.length === 1 ? ringing[0].name : said('set-tm-ring-n', '{n} ringing', { n: ringing.length });
                label = ringing.length === 1 ? said('set-tm-aria-ring-one', 'Timers, 1 ringing: {name}', { name: ringing[0].name }) : said('set-tm-aria-ring', 'Timers, {n} ringing', { n: ringing.length });
            } else if (view.next) {
                const t = view.next;
                shown = t.step ? `${t.name} ${clock(t.ms)}` : compact(t.ms); name = t.name;
                label = said('set-tm-aria', 'Timers, {n} running, next in {t}', { n: view.count, t: spoken(t.ms) });
            } else if (view.watch) {
                shown = clock(view.watch.ms);
                label = said('set-tm-aria-watch', 'Timers, {n} running', { n: view.count });
            } else {
                shown = `${view.plan.name} ${hourOf(view.plan.at)}`;
                label = said('set-tm-aria-plan', 'Timers, {name} at {t}', { name: view.plan.name, t: hourOf(view.plan.at) });
            }
            if (text.textContent !== shown) text.textContent = shown;
            if (pill.getAttribute('aria-label') !== label) pill.setAttribute('aria-label', label);
            title.textContent = said('set-tm-title', 'Timers');
            shut.setAttribute('aria-label', said('set-tm-close', 'Close'));
            /* the polite region: a minute passed, or under ten seconds, for the timer that ends first */
            if (view.next && !ring) {
                const r = shouldTell(told, view.next.id, view.next.ms); told = r.mark;
                if (r.tell) live.textContent = `${view.next.name} ${spoken(view.next.ms)}`;
            } else told = null;
            /* the alert: only while one rings */
            const a = alertOf(ringing, (k, en, v) => said(k, en, v));
            if (!a) { alert.hidden = true; }
            else {
                const key = ringing.map((r) => r.id).join(',');
                if (alert.dataset.key !== key || alert.hidden) {
                    alert.dataset.key = key;
                    aNames.textContent = a.text;
                    const label2 = a.all ? said('set-tm-stop-all', 'Stop all') : said('set-tm-stop', 'Stop');
                    aStop.textContent = label2;
                    aStop.setAttribute('aria-label', a.all ? label2 : `${label2}, ${a.text}`);
                    alert.hidden = false;
                }
                const over = a.over > 0 ? `+${clock(a.over)}` : '';
                if (aOver.textContent !== over) aOver.textContent = over;
            }
            paintOpen();
            reshaped();
        }
        /* The thread shrinks from its top: when it was at its end and one of our parts appeared or went, it stays at its end. */
        const watched = new WeakMap(); let thread = null;
        function keepEnd(parley) {
            const th = parley?.querySelector?.('.parley-thread');
            if (!th) return;
            thread = th;
            if (!watched.has(th)) { watched.set(th, { atEnd: true }); th.addEventListener('scroll', () => { watched.get(th).atEnd = th.scrollHeight - th.scrollTop - th.clientHeight < 12; }, { passive: true }); }
        }
        const stick = () => {
            const th = thread; if (!th || !watched.get(th)?.atEnd) return;
            root.requestAnimationFrame?.(() => { if (watched.get(th)?.atEnd) th.scrollTop = th.scrollHeight; });
        };
        let shape = '';
        const reshaped = () => { const now2 = `${alert.hidden}|${sheet.hidden}|${sheet.dataset.layout}`; if (now2 !== shape) { shape = now2; stick(); } };
        /* Where each part stands in the chat: the alert and, on a phone, the drawer above the box; the panel beside the thread. */
        function place(parley, simple) {
            if (!parley || !simple) return;
            const composer = parley.querySelector(':scope > .parley-composer');
            if (composer) {
                if (alert.parentNode !== parley || alert.nextElementSibling !== composer) parley.insertBefore(alert, composer);
                if (wide()) { if (sheet.parentNode !== simple) simple.append(sheet); }
                else if (sheet.parentNode !== parley || sheet.nextElementSibling !== alert) parley.insertBefore(sheet, alert);
            }
            simple.dataset.timers = isOpen() && wide() ? 'panel' : '';
            keepEnd(parley);
        }

        return {
            wrap, pill, alert, sheet, body,
            isOpen, toggle, close, place,
            update(next) {
                if (!next) return;
                data = next;
                if (Number.isFinite(next.now)) offset = next.now - Date.now();
                paintPill();
            },
            tick() { if (data) paintPill(); },
            clear() { data = null; wrap.hidden = true; alert.hidden = true; sheet.hidden = true; told = null; view = null; },
        };
    }

    root.clavariumTimerChat = { clock, compact, spoken, pick, alertOf, shouldTell, mount };
})(typeof window !== 'undefined' ? window : globalThis);
