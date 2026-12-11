/* WHAT IS SEEN OVER A KEYBOARD, WHEN THE BROWSER STOPS SAYING IT (#507, 11-12, a Samsung tablet, split keyboard with a
 * row of tools): while a message was written in, Chrome said at times "no keyboard" -- the visible height back to the
 * full screen -- though the keyboard was still there, and the message box ended under it. At other times it left the
 * keyboard's row of tools out of the height it gave (1012 px seen, 964 true).
 *
 * So, for ONE field written in, on one width: the smallest height seen with a keyboard (a keyboard: more than 120 px
 * of the full height covered) is kept as what is seen, until that field is left or the screen is turned. A height
 * said greater, while the same field is still written in, is not believed -- by a browser laying its keyboard over
 * the page only (one that makes the page shorter for it, as a phone's Chrome does, is believed when it gives it back). The terminal is not concerned (its own
 * keyboard, closed by the system, is followed by the page: app.js watchViewport) -- `writing` is false for it.
 *
 * Pure (read by test/seen.test.mjs, with the sizes the tablet told): `step(state, sample)` -> { state, keep }, where
 * `keep` is the height to hold the page to (0: what the browser says is right). */
((root) => {
    const KEYBOARD = 120;
    function step(prev, s) {
        let st = prev && typeof prev === 'object' ? { ...prev } : { field: null, width: 0, kbdH: 0 };
        /* Turned, or another screen: measured again (a few pixels are a scroll bar coming or going, not a turn). */
        if (Math.abs(s.width - st.width) > 40) st = { field: null, width: s.width, kbdH: 0 };
        /* Another field, or none: what was seen for the last one is let go. */
        if (!s.writing || s.field !== st.field) { st.field = s.writing ? s.field : null; st.kbdH = 0; }
        if (!s.writing) return { state: st, keep: 0 };
        /* A keyboard laid over the page: the page keeps its height, what is seen is shorter by the keyboard. (A browser
           that makes the page itself shorter for it -- a phone's Chrome taking "resizes-content" -- is believed: nothing
           is kept from it.) */
        if (s.inner - s.vvH > KEYBOARD) {
            st.kbdH = st.kbdH ? Math.min(st.kbdH, s.vvH) : s.vvH;
            return { state: st, keep: st.kbdH < s.vvH ? st.kbdH : 0 };
        }
        /* A keyboard was seen over this field, and the browser now says there is none: not believed. */
        if (st.kbdH && s.vvH > st.kbdH) return { state: st, keep: st.kbdH };
        return { state: st, keep: 0 };
    }
    root.clavariumSeen = { step, KEYBOARD };
})(typeof window !== 'undefined' ? window : globalThis);
