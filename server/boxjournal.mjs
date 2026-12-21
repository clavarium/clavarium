/* A VOICE BOX'S LOG (#707): the lines its firmware sends after `hello` (and when asked), kept in MEMORY only -- a ring of
   the last LOG_LINES per box. Never written to disk: the lines name the Wi-Fi networks the box hears (privacy). A box that
   sends its whole ring again after a restart adds nothing twice. Each line is made safe here too, whatever the box says:
   control characters neutralised, a bound on its length, and the value after password/key/token/... hidden again. */
export const LOG_LINES = 400;
export const LOG_LINE_MAX = 300;
export const LOG_BATCH_MAX = 100;   /* lines read from one message (the box sends 30) */

/* The words whose value must never show; a value is what follows `=` or `:`, quoted or not (Bearer: the token after it). */
const SECRET = '(?:password|passwd|pass|pwd|psk|key|token|secret|code|jeton|cl[ée])';
const WORD = '(?<![\\p{L}\\p{N}_])';
const END = '(?![\\p{L}\\p{N}_])';
const VALUE = '(?:"[^"]*"|\'[^\']*\'|«[^»]*»|\\S+)';
const MASKED = new RegExp(`${WORD}(${SECRET})${END}(\\s*[=:]\\s*)${VALUE}`, 'giu');
const BEARER = new RegExp(`${WORD}(bearer)${END}(\\s+)\\S+`, 'giu');

export function cleanLine(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
    s = s.replace(MASKED, '$1$2***').replace(BEARER, '$1$2***');
    return s.length > LOG_LINE_MAX ? `${s.slice(0, LOG_LINE_MAX - 1)}…` : s;
}

export class BoxJournals {
    #rings = new Map();   /* box id -> { lines: string[], seen: Set<string>, at: ms } */
    #now;
    constructor(now = Date.now) { this.#now = now; }

    /* A `log` message of a box: its lines added (cleaned, new ones only). Returns how many were kept. */
    add(id, lines) {
        if (!Array.isArray(lines)) return 0;
        let ring = this.#rings.get(id);
        if (!ring) { ring = { lines: [], seen: new Set(), at: 0 }; this.#rings.set(id, ring); }
        let kept = 0;
        for (const raw of lines.slice(0, LOG_BATCH_MAX)) {
            const line = cleanLine(raw);
            if (!line || ring.seen.has(line)) continue;
            ring.lines.push(line); ring.seen.add(line); kept++;
            if (ring.lines.length > LOG_LINES) ring.seen.delete(ring.lines.shift());
        }
        ring.at = this.#now();
        return kept;
    }

    read(id) {
        const ring = this.#rings.get(id);
        return { lines: ring ? [...ring.lines] : [], at: ring?.at ? new Date(ring.at).toISOString() : null };
    }

    forget(id) { this.#rings.delete(id); }
}
