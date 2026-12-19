/* AN ANSWER READ ALOUD IN THE PAGE (16-12, the "speak" button): what the voice boxes say, made the same way --
   the text for the ear (boxes.mjs forSpeech: no code, no links, no markdown, times as said, never a wake word),
   in sentences (sentencesOf) -- and kept short: past ALOUD_MAX characters it stops at a sentence and says the rest
   is on the screen. The page asks for one part at a time (POST /api/voice/speak), the next while one plays. */
import { forSpeech, sentencesOf } from './boxes.mjs';

export const ALOUD_MAX = 1500;
export const ALOUD_REST = 'La suite est à l\'écran.';
/* What the page may send to be read (the reading uses ALOUD_MAX of it, once cleaned). */
export const ALOUD_TEXT_MAX = 20_000;
/* Parts of one answer a person may ask for in a minute: a long answer is some twenty; a loop is cut short. */
export const SPEAK_PER_MINUTE = 60;

export function aloudParts(text) {
    const plain = forSpeech(String(text ?? '').slice(0, ALOUD_TEXT_MAX), { max: Infinity });
    if (!plain) return [];
    if (plain.length <= ALOUD_MAX) return sentencesOf(plain);
    /* Cut at the last end of a sentence before the limit (or a space, when none is far enough), then the rest is said to be on the screen. */
    const head = plain.slice(0, ALOUD_MAX);
    const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('… '));
    const cut = end >= ALOUD_MAX / 2 ? head.slice(0, end + 1) : `${head.slice(0, Math.max(head.lastIndexOf(' '), 1)).trim()}…`;
    return [...sentencesOf(cut), ALOUD_REST];
}

/* A count by person over the last minute: true while under SPEAK_PER_MINUTE. */
export function speakLimiter({ now = () => Date.now(), perMinute = SPEAK_PER_MINUTE } = {}) {
    const seen = new Map();
    return (who) => {
        const t = now(); const key = String(who ?? '');
        const recent = (seen.get(key) ?? []).filter((x) => t - x < 60_000);
        if (recent.length >= perMinute) { seen.set(key, recent); return false; }
        recent.push(t); seen.set(key, recent);
        if (seen.size > 1000) for (const [k, v] of seen) if (!v.some((x) => t - x < 60_000)) seen.delete(k);
        return true;
    };
}
