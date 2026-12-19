/* A VOICE CONVERSATION (03-11 on the voice boxes, 17-12 in the page): the words that start and end it -- one rule for
   both, the boxes' -- and, when a box's answer is cut short by its wake word or its button, which sentence it was
   saying (estimated: the box tells when it is cut, not where; each part is timed from when it was sent and how long
   it plays, the box saying them one after the other). */
export const CHAT_IN = /\b(?:mode conversation|on discute|discutons|let'?s (?:talk|chat))\b/i;
export const CHAT_OUT = /\b(?:merci,? c'est tout|c'est tout pour (?:moi|l'instant)|(?:fin|arr[eê]te|stop)\w*\b.{0,20}\b(?:conversation|[ée]couter)|that'?s all)\b/i;

/* A message dictated in a page: 'ended' -- in a conversation, its end words; 'on' -- read aloud, not in one yet, its
   start words; else nothing. The page then ends or starts its conversation (Parley). */
export function conversed(text, { converse = false, aloud = false } = {}) {
    const t = String(text ?? '');
    if (converse && CHAT_OUT.test(t)) return 'ended';
    if (!converse && aloud && CHAT_IN.test(t) && !CHAT_OUT.test(t)) return 'on';
    return undefined;
}

/* PCM 16 kHz 16-bit mono: so many bytes a millisecond. */
export const PCM_BYTES_MS = 32;
/* Parts kept for one answer (a long one is some twenty). */
export const SAYING_MAX = 40;
/* One more part sent to a box: it starts when the one before it ends, or now. `parts`: [{ text, start, end }]. */
export function queued(parts, text, ms, now) {
    const list = Array.isArray(parts) ? parts : [];
    const before = list.at(-1);
    const start = Math.max(now, before ? before.end : now);
    return [...list.slice(-(SAYING_MAX - 1)), { text: String(text ?? ''), start, end: start + Math.max(0, Number(ms) || 0) }];
}
/* The sentence it was saying at `now`: the last one started by then ('' when none). */
export function cutAfter(parts, now) {
    let said = '';
    for (const p of Array.isArray(parts) ? parts : []) if (p.start <= now) said = p.text;
    return said;
}
