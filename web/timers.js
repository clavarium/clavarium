/* THE TIMERS PANEL (#715, mockup B: « Ressources en tuiles »): one tile per timer or stopwatch of a conversation -- its time
 * left big in a ring of progress, a short name, « +1 min » and « Stop ». The one that ends first stands out; the one that
 * rings has a soft orange ground. No tile to add: they are made by voice.
 *
 * The count runs HERE, from the end time the server gave (and its own hour, to be right whatever this clock says): nothing
 * is asked every second. The page reads the server again every `poll` ms and when a count reaches zero (app.js).
 * What it shows of a person's data is text nodes only. Words: English here, others through the page's words (say).
 *
 *   clock(ms)                 « 12:30 », « 1:02:05 »
 *   tilesOf(timers)           the tiles in order, `soon` marked: the running timer that ends first (when there are two)
 *   mount(host, options)      draws the tiles in `host`; { update(data), stop() }
 *       options.say(key, english, vars)       words
 *       options.act(id, what)                 'extend' | 'stop' | 'lap' -> a promise of the new data (or void)
 *       options.reread()                      asked once when a count reaches zero
 *       options.skew                          the server's hour minus this clock's, in ms
 */
(() => {
    const SVG = 'http://www.w3.org/2000/svg';
    const RING = 46;
    const CIRC = 2 * Math.PI * RING;

    const clock = (ms) => {
        const s = Math.max(0, Math.ceil(ms / 1000));
        const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
        return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
    };
    /* A stopwatch counts up: the seconds it has run, down to the second. */
    const upClock = (ms) => clock(Math.floor(ms / 1000) * 1000);

    function tilesOf(timers = []) {
        const list = Array.isArray(timers) ? timers.filter((t) => t && (t.state === 'running' || t.state === 'ringing')) : [];
        const running = list.filter((t) => t.type === 'timer' && t.state === 'running');
        const soonest = running.length > 1 ? [...running].sort((a, b) => a.endsAt - b.endsAt)[0] : null;
        return list.map((t) => ({ ...t, soon: Boolean(soonest && soonest.id === t.id) }));
    }

    const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const svg = (tag, attrs = {}) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); return n; };
    const bell = () => {
        const s = svg('svg', { viewBox: '0 0 24 24', class: 'tm-bell', 'aria-hidden': 'true' });
        s.append(svg('path', { d: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9' }), svg('path', { d: 'M10.3 21a1.94 1.94 0 0 0 3.4 0' }));
        return s;
    };

    function mount(host, { say = (k, en) => en, act = async () => {}, reread = () => {}, skew = 0 } = {}) {
        let data = { timers: [], now: Date.now() };
        let offset = skew;
        let stopped = false;
        let tick = 0;
        const asked = new Set();     // a count at zero: the server read again once for it
        const rang = new Set();      // announced as ringing
        const first = { done: false };
        host.replaceChildren();
        const live = node('p', 'tm-live'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
        const grid = node('ul', 'tm-grid'); grid.setAttribute('role', 'list');
        const none = node('p', 'tm-none');
        host.append(live, grid, none);
        const tiles = new Map();     // id -> { root, parts }

        const nowMs = () => Date.now() + offset;
        const remaining = (t) => (t.state === 'ringing' ? 0 : Math.max(0, t.endsAt - nowMs()));
        const elapsed = (t) => Math.max(0, nowMs() - t.startedAt);

        function build(t) {
            const root = node('li', 'tm-tile'); root.dataset.id = t.id;
            const ring = svg('svg', { viewBox: '0 0 100 100', class: 'tm-ring', 'aria-hidden': 'true' });
            const track = svg('circle', { cx: 50, cy: 50, r: RING, class: 'tm-track', fill: 'none' });
            const arc = svg('circle', { cx: 50, cy: 50, r: RING, class: 'tm-arc', fill: 'none', transform: 'rotate(-90 50 50)', 'stroke-dasharray': CIRC.toFixed(2), 'stroke-linecap': 'round' });
            ring.append(track, arc);
            const face = node('div', 'tm-face');
            const time = node('span', 'tm-time'); const ready = node('span', 'tm-ready');
            face.append(ring, time, ready);
            const name = node('b', 'tm-name');
            const row = node('div', 'tm-actions');
            const more = node('button', 'tm-btn tm-more'); more.type = 'button';
            const lap = node('button', 'tm-btn tm-lap'); lap.type = 'button';
            const stop = node('button', 'tm-btn tm-stop'); stop.type = 'button';
            row.append(more, lap, stop);
            const note = node('small', 'tm-note');
            root.append(face, name, row, note);
            more.addEventListener('click', () => void go(t.id, 'extend', more));
            lap.addEventListener('click', () => void go(t.id, 'lap', lap));
            stop.addEventListener('click', () => void go(t.id, 'stop', stop));
            return { root, arc, time, ready, name, more, lap, stop, note, face };
        }
        async function go(id, what, button) {
            button.disabled = true;
            try { const next = await act(id, what); if (next && !stopped) update(next); } catch { /* the next read says how it stands */ }
            button.disabled = false;
        }

        function paint(t, p) {
            const down = t.type === 'timer';
            const ringing = t.state === 'ringing';
            const r = down ? remaining(t) : 0;
            const total = down ? Math.max(1, (t.endsAt - t.startedAt)) : 60_000;
            const fraction = ringing ? 1 : down ? Math.min(1, r / total) : (elapsed(t) % 60_000) / 60_000;
            const text = ringing ? '' : down ? clock(r) : upClock(elapsed(t));
            if (p.time.textContent !== text) p.time.textContent = text;
            p.time.hidden = ringing;
            p.time.classList.toggle('tm-long', text.length > 5);
            p.arc.setAttribute('stroke-dashoffset', (CIRC * (1 - fraction)).toFixed(2));
            if (down && !ringing && r <= 0 && !asked.has(`${t.id}:${t.endsAt}`)) { asked.add(`${t.id}:${t.endsAt}`); setTimeout(() => { if (!stopped) reread(); }, 700); }
        }

        function update(next) {
            if (stopped || !next) return;
            data = next;
            if (Number.isFinite(next.now)) offset = next.now - Date.now();
            const list = tilesOf(next.timers);
            const ids = new Set(list.map((t) => t.id));
            for (const [id, p] of tiles) if (!ids.has(id)) { p.root.remove(); tiles.delete(id); }
            let before = null;
            for (const t of list) {
                let p = tiles.get(t.id);
                if (!p) { p = build(t); tiles.set(t.id, p); }
                const ringing = t.state === 'ringing';
                const stopwatch = t.type === 'stopwatch';
                p.root.dataset.state = t.state; p.root.dataset.type = t.type; p.root.dataset.soon = t.soon ? 'true' : 'false';
                p.name.textContent = t.name;
                p.ready.textContent = ringing ? say('set-tm-ready', 'Ready') : '';
                p.ready.hidden = !ringing;
                p.face.querySelector('.tm-bell')?.remove();
                if (ringing) p.face.insertBefore(bell(), p.ready);
                p.more.textContent = say('set-tm-more', '+1 min'); p.more.hidden = stopwatch;
                p.more.setAttribute('aria-label', `${say('set-tm-more', '+1 min')}, ${t.name}`);
                p.lap.textContent = say('set-tm-top', 'Lap'); p.lap.hidden = !stopwatch;
                p.lap.setAttribute('aria-label', `${say('set-tm-top', 'Lap')}, ${t.name}`);
                p.stop.textContent = say('set-tm-stop', 'Stop');
                p.stop.setAttribute('aria-label', `${say('set-tm-stop', 'Stop')}, ${t.name}`);
                const laps = stopwatch ? t.laps ?? [] : [];
                p.note.textContent = laps.length ? say('set-tm-lap-n', 'Lap {n} · {t}', { n: laps.length, t: upClock(laps.at(-1)) }) : '';
                p.note.hidden = !laps.length;
                /* in the order the server gave: the ringing first, then the soonest */
                const at = before ? before.nextSibling : grid.firstChild;
                if (at !== p.root) grid.insertBefore(p.root, at);
                before = p.root;
                paint(t, p);
                if (ringing && !rang.has(`${t.id}:${t.endsAt}`)) {
                    rang.add(`${t.id}:${t.endsAt}`);
                    if (first.done) live.textContent = say('set-tm-rings', '{name}: ready', { name: t.name });
                }
            }
            first.done = true;
            none.hidden = list.length > 0;
            none.textContent = list.length ? '' : say('set-tm-say', 'Say: “a 10 minute timer”.');
            grid.hidden = list.length === 0;
        }

        /* The count: every second, only while this panel is on the page. */
        const frame = () => {
            if (stopped || !host.isConnected) { stop(); return; }
            for (const t of tilesOf(data.timers)) { const p = tiles.get(t.id); if (p) paint(t, p); }
        };
        function stop() { stopped = true; clearInterval(tick); }
        tick = setInterval(frame, 1000);
        return { update, stop };
    }

    window.clavariumTimers = { clock, upClock, tilesOf, mount };
})();
