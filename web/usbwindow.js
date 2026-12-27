/* THE USB AUTHORIZATION WINDOW, page side (27-12; server/usbwindow.mjs holds the truth): one tap for a time -- 15 min, 1 h, until
 * stopped -- during which the AI's calls for the box's cable are said yes to for the person: the page asks the server's
 * `decide` for each (the server refuses outside the window and for anyone but the owner of the conversation). Pure but for
 * the calls it is given; app.js draws the banner and the menu. */
export const CABLE_VERBS = /^device\.(log|restart|wifi|flash|talk)$/;
export const DURATIONS = [{ minutes: 15, id: 'm15' }, { minutes: 60, id: 'h1' }, { minutes: 0, id: 'stop' }];

/* « 14 min »: minutes, rounded up -- never a count of seconds (a screen reader would read it out every second). */
export const leftWord = (seconds, say = (k, en) => en) => say('usbw-min', '{n} min', { n: Math.max(1, Math.ceil(Math.max(0, seconds) / 60)) }).replace('{n}', Math.max(1, Math.ceil(Math.max(0, seconds) / 60)));

/* `calls`: { state(), start(minutes), stop(), decide(id) } -> the server's answer ({ active, left?, untilStopped?, audit }). */
export function createUsbWindow({ calls, now = () => Date.now(), tries = 2 } = {}) {
    let st = { active: false, audit: [] }; let at = 0; let anchor = 0;
    const listeners = new Set(); const tried = new Map();
    const take = (r) => { st = { audit: [], ...r, active: Boolean(r?.active) }; anchor = now(); at = anchor; for (const f of [...listeners]) { try { f(snapshot()); } catch { /* a listener's fault is its own */ } } return snapshot(); };
    /* The seconds left now: the server's count, counted down here between two reads. */
    const left = () => (st.active && !st.untilStopped ? Math.max(0, (st.left ?? 0) - Math.round((now() - anchor) / 1000)) : null);
    const snapshot = () => ({ active: st.active && (st.untilStopped || left() > 0), untilStopped: Boolean(st.untilStopped), left: left(), minutes: st.minutes ?? 0, admin: Boolean(st.admin), audit: st.audit ?? [] });
    return {
        snapshot,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        async refresh() { try { return take(await calls.state()); } catch { return snapshot(); } },
        async start(minutes) { return take(await calls.start(minutes)); },
        async stop() { tried.clear(); return take(await calls.stop()); },
        /* A second has passed: when the window has run out, it is read again. */
        tick() { if (st.active && !st.untilStopped && left() === 0) { st = { ...st, active: false }; void this.refresh(); } return snapshot(); },
        /* The calls waiting for a person (the page's `approvals`): inside the window each call of the cable is said yes to, once
           (a refusal is tried again once, never endlessly). Returns the ids sent. */
        async serve(approvals) {
            if (!snapshot().active) return [];
            const sent = [];
            for (const q of Array.isArray(approvals) ? approvals : []) {
                const id = String(q?.id ?? '');
                if (!id || !CABLE_VERBS.test(String(q?.verb ?? '')) || (tried.get(id) ?? 0) >= tries) continue;
                tried.set(id, (tried.get(id) ?? 0) + 1);
                try { take(await calls.decide(id)); sent.push(id); } catch { /* the card stays: a person may still tap it */ }
            }
            return sent;
        },
    };
}
