/* THE AI TOOL'S OWN WORKING LOG (not the chat): ARCHIVED, THEN DELETED (18-12, the owner's ask). An AI that talks a lot
 * fills its space (a real one: a 1.9 GB transcript and 1.4 GB of its sub-agents'), and that log is of little use for
 * long: the work goes through the chat.
 *
 * Clavarium keeps the person's two choices only, and knows nothing of any tool's files: each tool ships its own TIDY
 * beside its launcher (config/launch/<tool>-tidy.sh, `tidy` in config/tools.json), which alone knows where its tool
 * keeps its log and how its tool cleans up by itself. The contract, in its machine, as its user:
 *
 *   env CLAVARIUM_HISTORY_ARCHIVE_DAYS=7 CLAVARIUM_HISTORY_DELETE_DAYS=91 sh /tools/launch/<tool>-tidy.sh tidy|measure|restore
 *     (0: never) -> one JSON line { bytes, archivedBytes, sessions, archived, removed, restored, busy?, note?, error? }
 *
 * Its launcher is given the same two at each start. Design: the owner's notes, history-retention/design.md. */

export const KEEP_CHOICES = Object.freeze(['3m', '6m', '1y', '2y', 'never']);
export const KEEP_DEFAULT = '3m';
export const ARCHIVE_CHOICES = Object.freeze(['1w', '1m', '3m', 'never']);
export const ARCHIVE_DEFAULT = '1w';
export const DAYS = Object.freeze({ '1w': 7, '1m': 30, '3m': 91, '6m': 182, '1y': 365, '2y': 730, never: 0 });
/* Its pass: once a day each, looked for every hour (a server often restarted still makes it). */
export const HISTORY_EVERY_MS = 24 * 60 * 60_000;
export const HISTORY_LOOK_MS = 60 * 60_000;

export const keepOf = (c) => (KEEP_CHOICES.includes(c?.historyKeep) ? c.historyKeep : KEEP_DEFAULT);
export const archiveOf = (c) => (ARCHIVE_CHOICES.includes(c?.historyArchive) ? c.historyArchive : ARCHIVE_DEFAULT);
/* Deleting never comes before archiving (Never on either side: any). */
export function fits(archive, keep) {
    const a = DAYS[archive]; const k = DAYS[keep];
    return !a || !k || k >= a;
}
/* What its tidy and its launcher are told. */
export const historyEnv = (c) => [`CLAVARIUM_HISTORY_ARCHIVE_DAYS=${DAYS[archiveOf(c)]}`, `CLAVARIUM_HISTORY_DELETE_DAYS=${DAYS[keepOf(c)]}`];

/* What a tidy said: its last JSON line, its numbers whole and its words short; anything else -> null. */
export function readReport(text) {
    const line = String(text ?? '').trim().split('\n').filter(Boolean).pop() ?? '';
    let v; try { v = JSON.parse(line); } catch { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const n = (x) => (Number.isFinite(x) && x >= 0 ? Math.round(x) : 0);
    const words = (x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 200) : undefined);
    return { bytes: n(v.bytes), archivedBytes: n(v.archivedBytes), sessions: n(v.sessions), archived: n(v.archived), removed: n(v.removed), restored: n(v.restored), busy: v.busy === true, ...(words(v.note) ? { note: words(v.note) } : {}), ...(words(v.error) ? { error: words(v.error) } : {}) };
}
