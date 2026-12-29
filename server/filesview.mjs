/* A FOLDER ON NEXTCLOUD / WEBDAV, BROWSED BY ITS PERSON: the files of an access of kind `files`, shown in its asset
 * panel as a local folder's are -- the same list, one folder at a time, a trail of the folders above, one click to
 * enter or to go up, and any file downloaded.
 *
 *   POST /api/tether/files-list       {target, path?}   the folder `path` (from the folder's start; none = the start),
 *                                     one level. -> { target, title, path, crumbs: [{name, path}], entries:
 *                                     [{name, path, dir, size, type, modified}], more, partial }
 *   GET  /api/tether/files-download?target=ID&path=...   one file, streamed as it comes: never whole in memory here.
 *
 * READ THROUGH TETHER, as an agent's files-list is: the same connector, the same sign-in -- which stays in this
 * server, never in the answer, never in the browser. The read is the person's own in Tether's journal (keeper read),
 * never an agent's, never asked of anyone. Nothing is kept here. Who may use the route is decided before, by the one
 * access check (access.mjs): this file knows no right.
 *
 * A path is the folder's own (segments), never an address: `..`, an encoded dot or slash, a backslash and a control
 * character are refused here and, again, by Tether. A Tether that hands its list as data (`data.entries`) gives size,
 * type and date; an older one gives only its text lines (name, name/ , size): the answer says `partial`. */
import { Refusal } from './conversations.mjs';

export const READ_MS = 60_000;
export const PATH_MAX = 1000;
const LINE_MAX = 400;
const refused = (status, kind, message) => Object.assign(new Refusal(status, message), { kind });
const line = (v, max = LINE_MAX) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

/* A path of the folder: 'a/b' (no start or end slash), or '' for its start. */
export function cleanPath(given) {
    const s = String(given ?? '').trim();
    if (s.length > PATH_MAX) throw refused(400, 'bad-path', 'That path is too long.');
    if (/[\u0000-\u001f\u007f\\]/.test(s) || /%(2e|2f|5c)/i.test(s)) throw refused(400, 'bad-path', 'That path is not allowed.');
    const parts = s.split('/').filter((p) => p && p !== '.');
    if (parts.includes('..')) throw refused(400, 'bad-path', 'That path is not allowed.');
    return parts.join('/');
}
const tetherPath = (path) => (path ? `~/${path}` : '~');
const crumbsOf = (path) => { const out = []; let at = ''; for (const p of path.split('/').filter(Boolean)) { at = at ? `${at}/${p}` : p; out.push({ name: p, path: at }); } return out; };

export function folderOf(tethers, target) {
    if (!tethers) throw refused(503, 'unreachable', 'Online folders are not reached from this server.');
    const t = tethers.store().target(String(target ?? ''));
    if (!t || t.kind !== 'files') throw refused(404, 'gone', 'No such folder.');
    return t;
}

/* Tether asked, waited for at most `wait`: its answer, or a refusal in plain words. */
async function asked(tethers, t, verb, args, who, wait) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), wait); timer.unref?.(); });
    let got;
    try { got = await Promise.race([tethers.read(verb, { target: t.id, ...args }, who), late]); }
    finally { clearTimeout(timer); }
    if (got === null) throw refused(504, 'late', `${t.title} did not answer in time. Try again.`);
    if (!got?.ok) {
        const why = line(got?.text, 300).replace(new RegExp(`^${t.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `), '');
        if (/is not a read a person may ask|no verb|there is no files\.download/i.test(why)) throw refused(501, 'old-tether', 'This server\'s Tether is too old for that: update it.');
        throw refused(got?.code === 'gone' ? 404 : 502, got?.code === 'gone' ? 'gone' : 'unreachable', `${t.title} could not be read: ${why || 'no answer'}.`);
    }
    return got;
}

/* The text Tether's files-list says, read back: "~/path: N entries", then "name/" for a folder, "name  SIZE  TYPE" for a file. */
export function entriesOfText(text) {
    const out = [];
    for (const l of String(text ?? '').replace(/\r\n?/g, '\n').split('\n').slice(1)) {
        if (!l.trim() || /^\.\.\. and \d+ more$/.test(l)) continue;
        if (l.endsWith('/')) { out.push({ name: l.slice(0, -1), dir: true, size: null, type: null, modified: null }); continue; }
        const m = /^(.*?)(?: {2}(\d+))?(?: {2}([A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+))?$/.exec(l);
        out.push({ name: m[1], dir: false, size: m[2] !== undefined ? Number(m[2]) : null, type: m[3] ?? null, modified: null });
    }
    return out;
}
const entryOf = (e, path) => {
    const name = line(e?.name, 300);
    if (!name || name.includes('/')) return null;
    const n = Number(e.size);
    return { name, path: path ? `${path}/${name}` : name, dir: e.dir === true, size: !e.dir && e.size !== null && Number.isFinite(n) && n >= 0 ? Math.round(n) : null, type: e.dir ? null : line(e.type, 100) || null, modified: line(e.modified, 60) || null };
};

/* ONE FOLDER, ONE LEVEL. `who`: { id, name }, said in Tether's journal. */
export async function listFolder(tethers, { target, path } = {}, { who, wait = READ_MS } = {}) {
    const t = folderOf(tethers, target);
    const at = cleanPath(path);
    const got = await asked(tethers, t, 'files.list', { path: tetherPath(at) }, who, wait);
    const given = Array.isArray(got.data?.entries);
    const raw = given ? got.data.entries : entriesOfText(got.text);
    const entries = raw.map((e) => entryOf(e, at)).filter(Boolean).sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name));
    const more = (given ? Number(got.data.more) > 0 : false) || /\.\.\. and \d+ more/.test(String(got.text));
    return { target: t.id, title: t.title, path: at, crumbs: crumbsOf(at), entries, more, partial: !given };
}

/* ONE FILE, as a stream: { name, type, length, stream } -- the caller pipes it and destroys it if the person leaves. */
export async function openFile(tethers, { target, path } = {}, { who, wait = READ_MS } = {}) {
    const t = folderOf(tethers, target);
    const at = cleanPath(path);
    if (!at) throw refused(400, 'bad-path', 'Choose a file.');
    const got = await asked(tethers, t, 'files.download', { path: tetherPath(at) }, who, wait);
    const d = got.data ?? {};
    if (!d.stream || typeof d.stream.pipe !== 'function') throw refused(501, 'old-tether', 'This server\'s Tether is too old for that: update it.');
    return { name: line(d.name, 200) || 'download', type: line(d.type, 100) || 'application/octet-stream', length: Number.isFinite(Number(d.length)) && d.length !== null ? Number(d.length) : null, stream: d.stream };
}
