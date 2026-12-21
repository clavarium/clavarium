/* THE MEAL PLANNING, on the timers' panel (#715, phase 2; planning.mjs keeps it): « Dîner 20:00 », then its steps in the
 * order they start -- one line each: the hour it starts, its name, and on the right what is left (a running step, in big
 * figures, boxed) or its length. A step that is done has a check; a delay (« +5 min ») colours the hours that moved and
 * says by how much. Two steps may run at once (the oven and the pasta). Two small buttons: « +5 min » for everything, « Fait »
 * on a running step. The timers of the steps are not drawn as tiles: the steps are them.
 *
 * The count runs HERE, from the end time the server gave (and its own hour); the panel reads the server again when a count
 * reaches zero (the page does it, as for the tiles). Text nodes only. Words: English here, the page's words for others (say).
 *
 *   hour(ms)            « 19:48 », in this browser's zone
 *   length(seconds)     « 12 min », « 1 h 05 »
 *   mount(host, options)  { update(plan), stop() }; plan is null: nothing drawn
 *       options.say(key, english, vars)    words
 *       options.act(what, body)            'delay' | 'done' | 'cancel' -> a promise (the page draws the new data itself)
 *       options.reread()                   asked once when a running step's count reaches zero
 *       options.skew                       the server's hour minus this clock's, in ms
 */
(() => {
    const SVG = 'http://www.w3.org/2000/svg';
    const zero = (n) => String(n).padStart(2, '0');
    const hour = (ms) => { const d = new Date(ms); return `${zero(d.getHours())}:${zero(d.getMinutes())}`; };
    const length = (seconds) => {
        const m = Math.round(seconds / 60);
        if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
        return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${zero(m % 60)}` : ''}` : `${m} min`;
    };
    const clock = (ms) => {
        const s = Math.max(0, Math.ceil(ms / 1000));
        const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
        return h ? `${h}:${zero(m)}:${zero(r)}` : `${m}:${zero(r)}`;
    };
    /* In the order they start (the plan's order for a tie); what is done stays where it was. */
    const orderOf = (steps = []) => [...steps].sort((a, b) => a.startAt - b.startAt || Number(a.id) - Number(b.id));

    const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const check = () => {
        const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'pl-check'); s.setAttribute('aria-hidden', 'true');
        const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5'); s.append(p);
        return s;
    };

    function mount(host, { say = (k, en) => en, act = async () => {}, reread = () => {}, skew = 0 } = {}) {
        let data = null; let offset = skew; let stopped = false; let tick = 0;
        const asked = new Set(); const started = new Set(); const first = { done: false };
        host.replaceChildren();
        const live = node('p', 'pl-live'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
        const root = node('section', 'pl'); root.hidden = true;
        const head = node('div', 'pl-head');
        const title = node('h3', 'pl-title');
        const nameEl = node('span', 'pl-name-big'); const timeEl = node('span', 'pl-time'); const wasEl = node('s', 'pl-was'); const readyEl = node('span', 'pl-ready');
        title.append(nameEl, timeEl, wasEl, readyEl);
        const delayBtn = node('button', 'pl-btn pl-delay'); delayBtn.type = 'button';
        head.append(title, delayBtn);
        const list = node('ol', 'pl-steps');
        const foot = node('div', 'pl-foot');
        const cancel = node('button', 'pl-btn pl-cancel'); cancel.type = 'button';
        foot.append(cancel);
        root.append(head, list, foot);
        host.append(live, root);
        const rows = new Map();
        const nowMs = () => Date.now() + offset;

        async function go(what, body, button) {
            button.disabled = true;
            try { await act(what, body); } catch { /* the next read says how it stands */ }
            button.disabled = false;
        }
        delayBtn.addEventListener('click', () => void go('delay', { seconds: 300 }, delayBtn));
        cancel.addEventListener('click', () => void go('cancel', {}, cancel));

        function buildRow(s) {
            const li = node('li', 'pl-step'); li.dataset.id = s.id;
            const at = node('span', 'pl-at'); const shift = node('small', 'pl-shift');
            const name = node('b', 'pl-label');
            const side = node('span', 'pl-side'); const left = node('span', 'pl-left');
            const done = node('button', 'pl-btn pl-fait'); done.type = 'button';
            const bar = node('i', 'pl-bar'); bar.setAttribute('aria-hidden', 'true');
            side.append(left, done);
            const when = node('span', 'pl-when'); when.append(at, shift);
            li.append(when, name, side, bar);
            done.addEventListener('click', () => void go('done', { step: s.id }, done));
            return { li, at, shift, name, side, left, done, bar, mark: null };
        }
        function paintRow(s, p) {
            const running = s.state === 'running'; const isDone = s.state === 'done';
            p.li.dataset.state = s.state;
            p.at.textContent = hour(s.startAt);
            const late = !isDone && s.shiftMs > 0;
            p.shift.textContent = late ? `+${Math.max(1, Math.round(s.shiftMs / 60000))}` : '';
            p.shift.hidden = !late;
            const text = running ? clock(s.endsAt - nowMs()) : isDone ? '' : length(s.seconds);
            if (p.left.textContent !== text) p.left.textContent = text;
            p.left.classList.toggle('pl-big', running);
            if (isDone && !p.mark) { p.mark = check(); p.side.append(p.mark); }
            if (!isDone && p.mark) { p.mark.remove(); p.mark = null; }
            const fraction = running ? Math.min(1, Math.max(0, 1 - (s.endsAt - nowMs()) / Math.max(1, s.endsAt - s.startAt))) : 0;
            p.bar.style.width = `${(fraction * 100).toFixed(1)}%`;
            p.bar.hidden = !running;
            if (running && s.endsAt - nowMs() <= 0 && !asked.has(`${s.id}:${s.endsAt}`)) { asked.add(`${s.id}:${s.endsAt}`); setTimeout(() => { if (!stopped) reread(); }, 700); }
        }

        function update(plan) {
            if (stopped) return;
            if (plan && Number.isFinite(plan.now)) offset = plan.now - Date.now();
            data = plan ?? null;
            if (!plan) { root.hidden = true; for (const [, p] of rows) p.li.remove(); rows.clear(); return; }
            root.hidden = false;
            root.dataset.state = plan.state; root.setAttribute('aria-label', say('set-pl-title', '{name} {t}', { name: plan.name, t: hour(plan.target) }));
            const over = plan.delayMs > 0;
            nameEl.textContent = plan.name; timeEl.textContent = hour(plan.target);
            root.classList.toggle('pl-late', over);
            wasEl.textContent = over ? hour(plan.target0) : ''; wasEl.hidden = !over;
            const finished = plan.state === 'done';
            readyEl.textContent = finished ? say('set-tm-ready', 'Ready') : ''; readyEl.hidden = !finished;
            delayBtn.textContent = say('set-pl-delay', '+5 min'); delayBtn.hidden = finished;
            delayBtn.setAttribute('aria-label', `${say('set-pl-delay', '+5 min')}, ${plan.name}`);
            cancel.textContent = say('set-pl-cancel', 'Cancel'); cancel.setAttribute('aria-label', `${say('set-pl-cancel', 'Cancel')}, ${plan.name}`);
            const steps = orderOf(plan.steps);
            const ids = new Set(steps.map((s) => s.id));
            for (const [id, p] of rows) if (!ids.has(id)) { p.li.remove(); rows.delete(id); }
            let before = null;
            for (const s of steps) {
                let p = rows.get(s.id);
                if (!p) { p = buildRow(s); rows.set(s.id, p); }
                p.name.textContent = s.name;
                const doneWord = say('set-pl-done', 'Done');
                p.done.textContent = doneWord; p.done.hidden = s.state !== 'running';
                p.done.setAttribute('aria-label', `${doneWord}, ${s.name}`);
                const at = before ? before.nextSibling : list.firstChild;
                if (at !== p.li) list.insertBefore(p.li, at);
                before = p.li;
                paintRow(s, p);
                if (s.state === 'running' && !started.has(`${plan.id}:${s.id}`)) {
                    started.add(`${plan.id}:${s.id}`);
                    if (first.done) live.textContent = say('set-pl-now', 'Now: {name}', { name: s.name });
                }
            }
            first.done = true;
        }

        const frame = () => {
            if (stopped || !host.isConnected) { stop(); return; }
            if (!data) return;
            for (const s of orderOf(data.steps)) { const p = rows.get(s.id); if (p) paintRow(s, p); }
        };
        function stop() { stopped = true; clearInterval(tick); }
        tick = setInterval(frame, 1000);
        return { update, stop };
    }

    window.clavariumPlanning = { hour, length, clock, orderOf, mount };
})();
