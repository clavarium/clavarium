/* FILES: what the Files panel may list, download and import.
 *
 * "Files" means the folders kept by this server and attached to the
 * conversation. Not the device's storage, not the rest of the VM's disk.
 *
 * WHATEVER IS IN THESE FOLDERS MAY HAVE BEEN WRITTEN BY AN AGENT, as root in
 * its VM. So nothing here trusts a name or a link:
 *   - a path is resolved for real (symbolic links followed) and must still be
 *     inside the folder, or it is refused;
 *   - symbolic links are not listed and cannot be downloaded: a link is how
 *     a folder would be made to show a file of the host;
 *   - a download is always an attachment of an opaque type: the browser
 *     saves it, it never opens it as a page of this site.
 */
import { lstat, readdir, realpath, open, rename, unlink, mkdir, rm, statfs } from 'node:fs/promises';
import { createReadStream, constants, readFileSync, existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { randomBytes, createHash } from 'node:crypto';
import { join, sep, dirname } from 'node:path';
import { Refusal } from './conversations.mjs';
import { blocksOf, applyBlocks, viewOf, applyBox, versionOf as textVersion } from 'clavarium-folio/edit';
import { annotateScript } from './annotations.mjs';
import { savedByPerson, pageVersion } from './pageversion.mjs';

/* One file sent from the page (Files, a chat, a room): as much as a whole drop (BATCH_MAX). It was 50 MB:
   a 120 MB video could not be sent (#680). Streamed to the disk, never held in memory. The page reads it
   from a listing (list: fileMax), never a copy of its own. */
export const IMPORT_MAX = 2 * 1024 * 1024 * 1024;
const sizeSaid = (n) => (n >= 1024 ** 3 && n % 1024 ** 3 === 0 ? `${n / 1024 ** 3} GB` : `${Math.floor(n / 1024 / 1024)} MB`);
/* The room left where a file is written: what an ordinary account may still write there. */
const roomAt = async (path) => { const s = await statfs(path); return Number(s.bavail) * Number(s.bsize); };
/* Too little room for it: refused at once (507), the room left said -- the page says it in its own words (`free`). */
function noRoom(free) { return Object.assign(new Refusal(507, `Not enough room for this file: ${Math.floor(free / 1024 / 1024)} MB free.`), { free }); }
/* A file whose bytes stop coming (a connection gone quiet): given up after this long without any. */
export const IMPORT_IDLE_MS = 120_000;
export const LIST_MAX = 500;
const NAME_MAX = 120;

/* A file name somebody imports: one path segment, visible, printable. */
export function isFileName(name) {
    if (typeof name !== 'string' || name.length === 0 || name.length > NAME_MAX) return false;
    if (name.startsWith('.') || name.includes('/') || name.includes('\\')) return false;
    return ![...name].some((c) => { const p = c.codePointAt(0); return p < 0x20 || (p >= 0x7f && p < 0xa0); });
}

/* The real path of `relative` under `root`, or a refusal. */
export async function inside(root, relative) {
    /* A folder not made yet (a work folder before its first start): said as missing, not a failure (audit 29-11). */
    const base = await realpath(root).catch(() => { throw new Refusal(404, 'No such file or folder.'); });
    let real;
    try { real = await realpath(join(base, String(relative ?? ''))); }
    catch { throw new Refusal(404, 'No such file or folder.'); }
    if (real !== base && !real.startsWith(base + sep)) throw new Refusal(403, 'This path leaves the folder.');
    return { base, real, relative: real === base ? '' : real.slice(base.length + 1) };
}

export async function list(root, relative) {
    const { real, relative: clean } = await inside(root, relative);
    if (!(await lstat(real)).isDirectory()) throw new Refusal(400, 'Not a folder.');
    const entries = [];
    for (const name of (await readdir(real)).sort((a, b) => a.localeCompare(b))) {
        if (name.startsWith('.')) continue;
        const info = await lstat(join(real, name)).catch(() => undefined);
        if (!info || info.isSymbolicLink() || !(info.isDirectory() || info.isFile())) continue;
        entries.push({ name, folder: info.isDirectory(), size: info.isFile() ? info.size : 0, modified: info.mtime.toISOString() });
        if (entries.length >= LIST_MAX) break;
    }
    /* Folders first, each group by name. */
    entries.sort((a, b) => Number(b.folder) - Number(a.folder));
    return { path: clean, entries, fileMax: IMPORT_MAX };
}

/* A readable stream of one regular file, with its name and size. */
export async function download(root, relative) {
    const { base, real } = await inside(root, relative);
    const info = await lstat(real);
    /* `inside` followed links: comparing with the unresolved path catches a
       link as the LAST segment, which realpath would have silently crossed. */
    const asked = join(base, String(relative ?? ''));
    if (!info.isFile() || (await lstat(asked)).isSymbolicLink()) throw new Refusal(400, 'Not a file that can be downloaded.');
    return { name: real.split(sep).pop(), size: info.size, stream: createReadStream(real) };
}

/* A PAGE WRITTEN BY A TOOL, SHOWN AS A PAGE -- in a box it cannot leave.
 *
 * A tool can hand over its work as an HTML page: that is how somebody who
 * does not read a terminal sees a result. But such a page is written by the
 * tool, perhaps from what strangers wrote. So it is never a page OF THIS
 * SITE. The answer carries its own rules, which the browser enforces:
 *
 *   - "sandbox" without same-origin: the page is nobody. It has no cookie,
 *     no storage, no session of the owner, and cannot ask this server for
 *     anything in the owner's name;
 *   - no network at all: it can load nothing and send nothing -- no script,
 *     style, picture or font from anywhere but itself (written in the page,
 *     or as data:);
 *   - no form goes anywhere; it can only be shown inside this site's own
 *     window.
 *
 * So only a self-contained page works, and that is the point.
 * WHAT THIS DOES NOT CLOSE: a page can still send the reader's browser to
 * another address (a link, a redirect), and an address can carry data out.
 * A tool with a network can do that by itself anyway; one whose network was
 * cut could use this as a way out. So a conversation that is OFFLINE has its
 * pages shown as text, never run: see the routes.
 */
export const PAGE_MAX = 5 * 1024 * 1024;
export const PAGE_HEADERS = Object.freeze({
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin',
});
/* THE ZOOM'S RELAY (18-12): the viewer zooms a page from outside it, but a pinch or Ctrl-wheel ON the page is the
   page's own. This short script, added at its end, tells the window around it the pinch's ratio and the wheel's step,
   by message -- nothing else, and in the same box (no same-origin, the rules above unchanged). The window takes them
   only from that frame, only as a bounded number (web/app.js, the preview's zoom). */
export const ZOOM_RELAY = '<script data-clavarium-zoom>(()=>{if(parent===window)return;const P=parent;let a=0;'
    + 'const d=(t)=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);'
    + "addEventListener('touchstart',(e)=>{if(e.touches.length===2)a=Math.max(1,d(e.touches));},{passive:true,capture:true});"
    + "addEventListener('touchmove',(e)=>{if(!a||e.touches.length!==2)return;e.preventDefault();P.postMessage({clavariumZoom:'pinch',ratio:d(e.touches)/a},'*');},{passive:false,capture:true});"
    + "const end=(e)=>{if(e.touches.length<2)a=0;};addEventListener('touchend',end,true);addEventListener('touchcancel',end,true);"
    + "addEventListener('wheel',(e)=>{if(!e.ctrlKey)return;e.preventDefault();P.postMessage({clavariumZoom:'wheel',dy:e.deltaY},'*');},{passive:false,capture:true});"
    + '})();</script>';
const RELAY = Buffer.from(ZOOM_RELAY, 'utf8');
export async function page(root, relative) {
    const file = await download(root, relative);
    file.stream.on('error', () => {});
    if (!/\.html?$/i.test(file.name)) { file.stream.destroy(); throw new Refusal(400, 'Only an HTML file is shown as a page.'); }
    if (file.size > PAGE_MAX) { file.stream.destroy(); throw new Refusal(413, 'This page is too large to be shown here. Download it.'); }
    /* The page as written, then the relay: after its end a browser still runs it, in the body. */
    const source = file.stream;
    const stream = Readable.from((async function* withRelay() { for await (const piece of source) yield piece; yield RELAY; })(), { objectMode: false });
    stream.on('error', () => {});
    return { ...file, size: file.size + RELAY.length, stream };
}

/* A MAIL FILE'S PAGE WITH ITS REMOTE PICTURES (05-11): only when the reader asks for them ("Show them").
 * The page reads the mail itself (web/mail-view.js) and draws it in a frame whose rules are the page's
 * own: nothing remote can load there. So this answer, the same mail made harmless by the same code,
 * carries rules of its own -- pictures from anywhere, and still no script, no form, no same-origin
 * (sandbox), shown only inside this site's window. Read whole: an .eml up to PREVIEW_MAX. */
export const MAIL_MAX = 25 * 1024 * 1024;
let mailCode = null;
const mailReader = () => {
    if (!mailCode) { const holder = {}; new Function('window', readFileSync(new URL('../web/mail-view.js', import.meta.url), 'utf8'))(holder); mailCode = holder.clavariumMail; }
    return mailCode;
};
export const MAIL_HEADERS = Object.freeze({
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin',
});
export function mailPage(bytes) {
    const reader = mailReader();
    const body = reader.pageOf(reader.parse(bytes), { remote: true }).html;
    return { body, headers: { ...MAIL_HEADERS, 'content-length': Buffer.byteLength(body) } };
}
/* A mail's name as a file: its subject, made a plain file name (a mail opened by its reference, downloaded). */
export function mailName(bytes) {
    let subject = '';
    try { subject = mailReader().parse(bytes).subject; } catch { /* no subject read */ }
    const plain = String(subject ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return `${plain || 'mail'}.eml`;
}
/* The bytes of a mail file of a folder, for mailPage. */
export async function mailFile(root, relative) {
    const file = await download(root, relative);
    file.stream.on('error', () => {});
    if (!/\.eml$/i.test(file.name)) { file.stream.destroy(); throw new Refusal(400, 'Only a mail file (.eml) is shown as a mail.'); }
    if (file.size > MAIL_MAX) { file.stream.destroy(); throw new Refusal(413, 'This mail is too large to be shown here. Download it.'); }
    const chunks = [];
    for await (const chunk of file.stream) chunks.push(chunk);
    return new Uint8Array(Buffer.concat(chunks));
}

/* Writes an imported file under `relative` (a folder). By default it never
   overwrites: a taken name becomes "name (2).ext". Returns the name it was given.
   `exists`: 'keep' (both kept, the default), 'replace' (a FILE of that name
   is replaced; a folder never is), 'skip' (nothing written).
   `dir`: subfolders under `relative` to make first (a folder dropped whole).
   `batch`: an id the page gives one drop, bounded as a whole (see BATCH_MAX). */
/* `ok()`: looked at once the file has come, before it is put in place (it throws when the sender lost its right). */
/* `room(path)`: the bytes free there (statfs; a test gives its own). */
export async function importFile(root, relative, name, request, { exists = 'keep', dir = '', batch, ok = () => {}, room = roomAt } = {}) {
    if (!isFileName(name)) throw new Refusal(400, 'A file name has no slash, does not start with a dot, and is at most 120 characters.');
    if (!['keep', 'replace', 'skip'].includes(exists)) throw new Refusal(400, 'A name already taken is kept beside, replaced or skipped.');
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > IMPORT_MAX) throw new Refusal(413, `A file is at most ${sizeSaid(IMPORT_MAX)}.`);
    const spent = counted(batch, Number.isFinite(declared) ? declared : 0);
    const { base, path: folderPath } = await made(root, relative, dir);
    const taken = await lstat(join(folderPath, name)).catch(() => undefined);
    if (taken && exists === 'skip') { request.resume(); return { name, size: 0, skipped: true }; }
    if (taken && exists === 'replace' && !taken.isFile()) throw new Refusal(409, `"${name}" is a folder here: it is not replaced by a file.`);
    if (Number.isFinite(declared) && declared > 0) {
        const free = await room(folderPath).catch(() => Infinity);
        if (declared > free) throw noRoom(free);
    }
    const partial = join(folderPath, `.${name}.${randomBytes(4).toString('hex')}.importing`);
    const file = await open(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    let size = 0;
    /* A slow upload (a large file over the relay) takes as long as it needs; one gone quiet is given up. */
    let idle;
    const wake = () => { clearTimeout(idle); idle = setTimeout(() => request.destroy?.(new Refusal(408, 'The file stopped coming: try again.')), IMPORT_IDLE_MS); idle.unref?.(); };
    try {
        wake();
        for await (const chunk of request) {
            wake();
            size += chunk.length;
            if (size > IMPORT_MAX) throw new Refusal(413, `A file is at most ${sizeSaid(IMPORT_MAX)}.`);
            spent.add(chunk.length);
            await file.write(chunk);
        }
    } catch (error) {
        clearTimeout(idle);
        await file.close(); await unlink(partial).catch(() => {});
        /* The disk filled while it came (no size declared, or something else wrote meanwhile). */
        if (error?.code === 'ENOSPC') throw noRoom(await room(folderPath).catch(() => 0));
        throw error;
    }
    clearTimeout(idle);
    await file.close();
    try {
        await still(base, folderPath);
        let final = name;
        if (exists !== 'replace' || (taken && !taken.isFile())) {
            const dot = name.lastIndexOf('.');
            const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
            for (let i = 2; await lstat(join(folderPath, final)).then(() => true, () => false); i++) final = `${stem} (${i})${ext}`;
        } else if ((await lstat(join(folderPath, name)).catch(() => undefined))?.isDirectory()) throw new Refusal(409, `"${name}" is a folder here: it is not replaced by a file.`);
        ok();
        await rename(partial, join(folderPath, final));
        return { name: final, size, ...(taken && exists === 'replace' && final === name ? { replaced: true } : {}) };
    } catch (error) { await unlink(partial).catch(() => {}); throw error; }
}

/* ---------- CHANGES MADE BY HAND in a folder: make, rename, move, remove, edit ----------
 *
 * Everything below takes a path the page sends, in a folder an agent may
 * have filled with traps. So a path is never resolved by the system: it is
 * WALKED, one name at a time, and each name is looked at (lstat) before the
 * next is taken. A link anywhere on the way is refused, a ".." or a hidden
 * name cannot even be written, and the walk starts at the real folder. The
 * moment before a change, the folder it happens in is checked again: still
 * itself, not a link put there meanwhile.
 */
export const EDIT_MAX = 1024 * 1024;
export const THUMB_MAX = 8 * 1024 * 1024;
/* A sound played in the thread: a few minutes of speech or music. */
export const SOUND_MAX = 40 * 1024 * 1024;
/* One drop of files or of a folder: as a whole, this many bytes and files at most. */
export const BATCH_MAX = 2 * 1024 * 1024 * 1024;
export const BATCH_FILES = 2000;
/* How deep a dropped folder goes, below where it is dropped. */
export const DEPTH_MAX = 16;
const SEGMENT_MAX = 255;

/* A name already there (written by anyone): one segment, not hidden. */
const isSegment = (name) => typeof name === 'string' && name.length > 0 && name.length <= SEGMENT_MAX && !name.startsWith('.') && !name.includes('/') && !name.includes('\\') && !name.includes('\0');
function segments(relative) {
    const text = String(relative ?? '');
    if (text === '') return [];
    const parts = text.split('/');
    if (parts.length > 64 || parts.some((p) => !isSegment(p))) throw new Refusal(403, 'This path leaves the folder, or names something hidden.');
    return parts;
}

/* `relative` walked from the folder: { base, path, parent, name, info } --
   `info` undefined when the last name is not there (yet). */
export async function walk(root, relative) {
    const base = await realpath(root);
    const parts = segments(relative);
    let here = base;
    for (const [i, part] of parts.entries()) {
        const next = join(here, part);
        const info = await lstat(next).catch(() => undefined);
        const last = i === parts.length - 1;
        if (info?.isSymbolicLink()) throw new Refusal(403, 'This path goes through a link: refused.');
        if (last) return { base, path: next, parent: here, name: part, info };
        if (!info) throw new Refusal(404, 'No such file or folder.');
        if (!info.isDirectory()) throw new Refusal(400, 'Not a folder.');
        here = next;
    }
    return { base, path: base, parent: undefined, name: '', info: await lstat(base) };
}
/* Just before a change: the folder it happens in is still itself. */
async function still(base, folder) {
    const real = await realpath(folder).catch(() => '');
    if (real !== folder || (real !== base && !real.startsWith(base + sep))) throw new Refusal(409, 'The folder changed while this was done: nothing was changed.');
}
async function folderAt(root, relative) {
    const at = await walk(root, relative);
    if (!at.info) throw new Refusal(404, 'No such folder.');
    if (!at.info.isDirectory()) throw new Refusal(400, 'Not a folder.');
    return at;
}
/* An existing file or folder, never the folder itself. */
async function thingAt(root, relative) {
    const at = await walk(root, relative);
    if (at.name === '') throw new Refusal(400, 'The folder itself is not changed here.');
    if (!at.info) throw new Refusal(404, 'No such file or folder.');
    if (!at.info.isFile() && !at.info.isDirectory()) throw new Refusal(400, 'Only a file or a folder is changed here.');
    return at;
}
const fileNameRule = 'A name has no slash, does not start with a dot, and is at most 120 characters.';

/* The folder `relative`, with `dir` (subfolders, made when missing) under it. */
async function made(root, relative, dir) {
    const at = await folderAt(root, relative);
    const parts = dir ? String(dir).split('/') : [];
    if (parts.length > DEPTH_MAX) throw new Refusal(413, `A folder dropped here goes ${DEPTH_MAX} levels deep at most.`);
    if (parts.some((p) => !isFileName(p))) throw new Refusal(400, fileNameRule);
    let here = at.path;
    for (const part of parts) {
        const next = join(here, part);
        const info = await lstat(next).catch(() => undefined);
        if (info?.isSymbolicLink()) throw new Refusal(403, 'This path goes through a link: refused.');
        if (info && !info.isDirectory()) throw new Refusal(409, `"${part}" is a file here: the folder of that name cannot be made.`);
        if (!info) { await still(at.base, here); await mkdir(next, 0o755).catch((e) => { if (e.code !== 'EEXIST') throw e; }); }
        here = next;
    }
    await still(at.base, here);
    return { base: at.base, path: here };
}

/* The bytes and files of one drop, counted on this server. */
const batches = new Map();
function counted(id, declared) {
    const none = { add() {} };
    if (id === undefined || id === null || id === '') return none;
    if (!/^[A-Za-z0-9-]{8,64}$/.test(String(id))) throw new Refusal(400, 'Not a valid drop.');
    const now = Date.now();
    for (const [k, v] of batches) if (now - v.at > 3600_000) batches.delete(k);
    const b = batches.get(id) ?? { bytes: 0, files: 0, at: now };
    if (b.files + 1 > BATCH_FILES) throw new Refusal(413, `One drop is ${BATCH_FILES} files at most.`);
    if (b.bytes + declared > BATCH_MAX) throw new Refusal(413, `One drop is ${BATCH_MAX / 1024 / 1024 / 1024} GB at most.`);
    b.files += 1; b.at = now; batches.set(id, b);
    return { add(n) { b.bytes += n; if (b.bytes > BATCH_MAX) throw new Refusal(413, `One drop is ${BATCH_MAX / 1024 / 1024 / 1024} GB at most.`); } };
}

/* Which of `names` (paths under `relative`, as a drop would write them) are already taken. */
export async function taken(root, relative, names) {
    if (!Array.isArray(names) || names.length > BATCH_FILES) throw new Refusal(413, `One drop is ${BATCH_FILES} files at most.`);
    const at = await folderAt(root, relative);
    const out = [];
    for (const name of names) {
        const parts = String(name).split('/');
        if (parts.length > DEPTH_MAX + 1 || parts.some((p) => !isFileName(p))) continue;
        let here = at.path; let found;
        for (const [i, part] of parts.entries()) {
            const info = await lstat(join(here, part)).catch(() => undefined);
            if (!info) break;
            /* A file (or a link) where a folder of the drop goes: that name is taken too. */
            if (i < parts.length - 1 && !info.isDirectory()) { found = 'blocked'; break; }
            if (i === parts.length - 1) found = info.isDirectory() ? 'folder' : 'file';
            here = join(here, part);
        }
        if (found) out.push({ name, as: found });
    }
    return { taken: out };
}

/* A new empty file, or a new folder, named `name` in the folder `relative`. */
export async function make(root, relative, name, folder) {
    if (!isFileName(name)) throw new Refusal(400, fileNameRule);
    const at = await folderAt(root, relative);
    const target = join(at.path, name);
    if (await lstat(target).then(() => true, () => false)) throw new Refusal(409, `"${name}" already exists here.`);
    await still(at.base, at.path);
    if (folder) await mkdir(target, 0o755).catch((e) => { throw e.code === 'EEXIST' ? new Refusal(409, `"${name}" already exists here.`) : e; });
    else await (await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644).catch((e) => { throw e.code === 'EEXIST' ? new Refusal(409, `"${name}" already exists here.`) : e; })).close();
    return { name, folder: Boolean(folder) };
}

/* Renamed in its own folder. Never over something else. */
export async function renameIn(root, relative, name) {
    if (!isFileName(name)) throw new Refusal(400, fileNameRule);
    const at = await thingAt(root, relative);
    if (name === at.name) return { name };
    const target = join(at.parent, name);
    /* A change of case only, on a disk that ignores case, finds itself: not a clash. */
    const there = await lstat(target).catch(() => undefined);
    if (there && !(there.ino === at.info.ino && there.dev === at.info.dev)) throw new Refusal(409, `"${name}" already exists here.`);
    await still(at.base, at.parent);
    await rename(at.path, target);
    return { name };
}

/* Moved into the folder `to` (a path from the top; '' is the top). Never over something else, never into itself. */
export async function move(root, relative, to) {
    const at = await thingAt(root, relative);
    const into = await folderAt(root, to);
    if (into.path === at.parent) throw new Refusal(400, 'It is already in that folder.');
    if (at.info.isDirectory() && (into.path === at.path || into.path.startsWith(at.path + sep))) throw new Refusal(400, 'A folder cannot be moved into itself.');
    const target = join(into.path, at.name);
    if (await lstat(target).then(() => true, () => false)) throw new Refusal(409, `"${at.name}" already exists in that folder.`);
    await still(at.base, at.parent); await still(at.base, into.path);
    await rename(at.path, target);
    return { name: at.name, to: into.path === at.base ? '' : into.path.slice(at.base.length + 1) };
}

/* Removed, a folder with all it holds. A link inside is removed as a link: never followed. */
export async function remove(root, relative) {
    const at = await thingAt(root, relative);
    await still(at.base, at.parent);
    await rm(at.path, { recursive: at.info.isDirectory(), force: false });
    return { removed: at.name };
}

/* What tells one state of a file from another: changed by anyone, it changes. */
const versionOf = (info) => `${info.ino}-${info.size}-${Math.round(info.mtimeMs * 1000)}`;
/* Text a person may edit here: UTF-8, no NUL, at most EDIT_MAX. */
function asText(bytes) {
    if (bytes.includes(0)) throw new Refusal(415, 'This file is not text: it is not edited here.');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Refusal(415, 'This file is not UTF-8 text: it is not edited here.'); }
}
async function regular(root, relative) {
    const at = await walk(root, relative);
    if (!at.info) throw new Refusal(404, 'No such file.');
    if (!at.info.isFile()) throw new Refusal(400, 'Not a file.');
    return at;
}
async function readAll(handle, size) {
    const bytes = Buffer.alloc(size);
    let done = 0;
    while (done < size) { const { bytesRead } = await handle.read(bytes, done, size - done, done); if (bytesRead === 0) break; done += bytesRead; }
    return bytes.subarray(0, done);
}

/* A text file, to edit: { text, version, size }. */
export async function readText(root, relative) {
    const at = await regular(root, relative);
    if (at.info.size > EDIT_MAX) throw new Refusal(413, `This file is too large to be edited here (${EDIT_MAX / 1024 / 1024} MB at most).`);
    const handle = await open(at.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > EDIT_MAX) throw new Refusal(413, `This file is too large to be edited here (${EDIT_MAX / 1024 / 1024} MB at most).`);
        return { text: asText(await readAll(handle, info.size)), version: versionOf(info), size: info.size, modified: info.mtime.toISOString() };
    } finally { await handle.close(); }
}

/* An edited text saved. `version`: the one it was read at -- if the file is
   not at that version any more (the agent wrote it meanwhile), nothing is
   written and the answer says so (409, kind "changed"); 'any' writes over
   it all the same. `copy`: written beside it under a free name instead. */
export async function saveText(root, relative, request, { version, copy = false, ok = () => {}, renamed = () => {} } = {}) {
    const parts = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > EDIT_MAX) throw new Refusal(413, `A text edited here is ${EDIT_MAX / 1024 / 1024} MB at most.`); parts.push(chunk); }
    const bytes = Buffer.concat(parts);
    asText(bytes);
    const at = await regular(root, relative);
    const changed = () => Object.assign(new Refusal(409, 'This file changed since it was opened: the tool may have written it.'), { kind: 'changed' });
    let target = at.path; let name = at.name;
    if (copy) {
        const dot = at.name.lastIndexOf('.');
        const [stem, ext] = dot > 0 ? [at.name.slice(0, dot), at.name.slice(dot)] : [at.name, ''];
        for (let i = 2; ; i++) { name = `${stem} (${i})${ext}`; target = join(at.parent, name); if (!(await lstat(target).then(() => true, () => false))) break; }
    } else if (version !== 'any' && versionOf(at.info) !== version) throw changed();
    const partial = join(at.parent, `.${at.name}.${randomBytes(4).toString('hex')}.saving`);
    const handle = await open(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, at.info.mode & 0o777);
    /* The version we answer with is read from what we wrote, here, before the rename (which keeps inode and times): read from
       the target afterwards, it could be that of the agent's own write just after -- and the editor, holding it, would
       overwrite that write at its next save without a word. */
    let wrote;
    try { await handle.writeFile(bytes); wrote = versionOf(await handle.stat()); } finally { await handle.close(); }
    try {
        await still(at.base, at.parent);
        /* Looked at again, the moment before: a write of the agent in between is not lost silently. */
        if (!copy && version !== 'any') { const now = await lstat(at.path).catch(() => undefined); if (!now?.isFile() || versionOf(now) !== version) throw changed(); }
        if (copy && await lstat(target).then(() => true, () => false)) throw new Refusal(409, `"${name}" was just made by someone else: try again.`);
        ok();
        await rename(partial, target);
    } catch (error) { await unlink(partial).catch(() => {}); throw error; }
    renamed();   /* a seam for tests: the moment just after the file is in place */
    return { name, version: wrote, size: bytes.length };
}

/* A FILE EDITED BY BLOCKS (#456): a .md, .tex, .html, or a .json Boussole page, read and written by Folio. The
   version is Folio's (a hash of the text); a kept block is written back byte for byte. Saved as an edited text is
   (saveText: the same rights, size, atomic write and version guard). */
const BLOCK_FORMATS = { md: 'md', markdown: 'md', tex: 'tex', json: 'json', html: 'html', htm: 'html' };
export const blockFormat = (name) => BLOCK_FORMATS[/\.([^./]+)$/.exec(String(name))?.[1]?.toLowerCase()] ?? null;
function folioRead(at, text) {
    const format = blockFormat(at.name);
    if (!format) throw new Refusal(415, 'This file is not edited by blocks.');
    try { return { format, ...blocksOf(text, format) }; } catch (error) { throw new Refusal(415, `This file is not edited by blocks: ${error.message}`); }
}
export async function readBlocks(root, relative) {
    const { text, size } = await readText(root, relative);
    const at = await regular(root, relative); const read = folioRead(at, text);
    if (read.format === 'json') { const notes = pageNotesRead(at); const ids = pageIds(text); read.blocks = read.blocks.map((b, i) => (notes[ids[i]]?.length ? { ...b, notes: notes[ids[i]] } : b)); }
    return { ...read, size };
}
/* A PAGE'S NOTES (04-12): a Boussole page's JSON has no comments: its blocks' notes are kept beside it
   (« .NAME.notes.json », hidden), by the id of each block: { id: [{ author, text, replies }] }. */
const pageNotesOf = (at) => join(at.parent, `.${at.name}.notes.json`);
function pageNotesRead(at) {
    try { const o = JSON.parse(readFileSync(pageNotesOf(at), 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
const pageIds = (text) => { try { return JSON.parse(text).blocks.map((b) => (typeof b?.id === 'string' ? b.id : null)); } catch { return []; } };
async function besideWrite(at, file, data) {
    const partial = join(at.parent, `.${at.name}.${randomBytes(4).toString('hex')}.saving`);
    const handle = await open(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    try { await handle.writeFile(`${JSON.stringify(data, null, 1)}\n`); } finally { await handle.close(); }
    try { await still(at.base, at.parent); await rename(partial, file); } catch (error) { await unlink(partial).catch(() => {}); throw error; }
}
const noteList = (notes) => {
    const str = (x, most) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, most) : null);
    if (!Array.isArray(notes)) return null;
    return notes.slice(0, 200).map((n) => ({ author: str(n?.author, 200), text: str(n?.text, 4000), replies: (Array.isArray(n?.replies) ? n.replies.slice(0, 200) : []).map((r) => ({ author: str(r?.author, 200), text: str(r?.text, 4000) })).filter((r) => r.author && r.text) })).filter((n) => n.author && n.text);
};
export async function saveBlocks(root, relative, { version, list, copy = false } = {}, ok = () => {}) {
    const read = await readText(root, relative);
    const at = await regular(root, relative);
    const { format } = folioRead(at, read.text);
    if (version !== textVersion(read.text)) throw Object.assign(new Refusal(409, 'This file changed since it was opened: the tool may have written it.'), { kind: 'changed' });
    /* a page (JSON): the notes go beside it, by block id; a block given notes and no id gets one */
    let pageNotes = null;
    if (format === 'json' && Array.isArray(list)) {
        const was = pageNotesRead(at); const ids = pageIds(read.text);
        pageNotes = list.map((x) => { const o = x?.keep ?? x?.from; const given = x?.notes === undefined ? null : noteList(x.notes); return given ?? (Number.isInteger(o) ? was[ids[o]] ?? [] : []); });
        list = list.map((x) => { if (!x || typeof x !== 'object' || x.notes === undefined) return x; const { notes, ...rest } = x; return rest; });
    }
    let next;
    try { next = applyBlocks(read.text, format, list, version, { root, path: at.path }); } catch (error) { throw new Refusal(400, error.message); }
    /* an HTML page saved by a person: its version number one more (pageversion.mjs, #453) */
    if (format === 'html') next = savedByPerson(read.text, next);
    if (pageNotes) {
        const page = JSON.parse(next); let added = false;
        page.blocks.forEach((b, k) => { if (pageNotes[k]?.length && typeof b.id !== 'string') { page.blocks[k] = { id: randomBytes(5).toString('hex'), ...b }; added = true; } });
        if (added) { const indent = /^[{[][^\S\n]*\n([ \t]+)/.exec(next)?.[1] ?? (next.trim().includes('\n') ? 2 : 0); next = JSON.stringify(page, null, indent) + (/\n$/.test(next) ? '\n' : ''); }
        const ids = pageIds(next); const now = {};
        pageNotes.forEach((n, k) => { if (n?.length && ids[k]) now[ids[k]] = n; });
        pageNotes = now;
    }
    /* `copy` (04-12): written beside it under a free name, the file left as its AI made it */
    const saved = await saveText(root, relative, [Buffer.from(next, 'utf8')], { version: read.version, copy: copy === true, ok });
    if (pageNotes) {
        const to = copy ? await regular(root, join(dirname(relative), saved.name)) : at;
        if (Object.keys(pageNotes).length || existsSync(pageNotesOf(to))) await besideWrite(to, pageNotesOf(to), pageNotes);
    }
    return { ...saved, version: textVersion(next) };
}

/* REQUESTS TO THE AI ON A FILE (04-12, batch 5): « ✨ » on a selection in the editor: what to do, on which words of which
   block. Kept beside the file, never in it (« .NAME.asks.json », hidden): [{ id, block, quote, text, at, done }];
   the page also writes it in the conversation's chat, for its AI. Marked done (or opened again) by the person. */
const asksOf = (at) => join(at.parent, `.${at.name}.asks.json`);
async function asksRead(at) {
    try { const list = JSON.parse(readFileSync(asksOf(at), 'utf8')); return Array.isArray(list) ? list : []; } catch { return []; }
}
export async function readAsks(root, relative) {
    const at = await regular(root, relative);
    return { asks: await asksRead(at) };
}
export async function saveAsk(root, relative, body = {}) {
    const at = await regular(root, relative);
    if (!blockFormat(at.name)) throw new Refusal(415, 'This file is not edited by blocks.');
    const list = await asksRead(at);
    const str = (x, most) => (typeof x === 'string' ? x.trim().slice(0, most) : '');
    let one;
    if (typeof body.id === 'string') {
        one = list.find((x) => x.id === body.id);
        if (!one) throw new Refusal(404, 'No such request.');
        if (typeof body.done !== 'boolean') throw new Refusal(400, 'A request is marked done or not (done: true or false).');
        one.done = body.done;
    } else {
        const text = str(body.text, 4000);
        if (!text) throw new Refusal(400, 'Say what the AI should do.');
        if (!Number.isInteger(body.block) || body.block < 0) throw new Refusal(400, 'A request is about a block (its place).');
        if (list.length >= 500) throw new Refusal(409, 'This file has 500 requests: mark some done and remove them first.');
        one = { id: randomBytes(4).toString('hex'), block: body.block, quote: str(body.quote, 1000), text, at: new Date().toISOString(), done: false };
        list.push(one);
    }
    const partial = join(at.parent, `.${at.name}.asks.${randomBytes(4).toString('hex')}.saving`);
    const handle = await open(partial, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    try { await handle.writeFile(`${JSON.stringify(list, null, 1)}\n`); } finally { await handle.close(); }
    try { await still(at.base, at.parent); await rename(partial, asksOf(at)); } catch (error) { await unlink(partial).catch(() => {}); throw error; }
    return { ask: one };
}

/* A REPEATED BOX OF A PAGE (04-12, « macro-blocks »): a card, a slide copied, moved before or after its neighbour of
   the same kind, or removed, in Page mode; Folio does it (applyBox), the rest of the file byte for byte. */
export async function saveBox(root, relative, { version, box, op } = {}, ok = () => {}) {
    const read = await readText(root, relative);
    const at = await regular(root, relative);
    if (blockFormat(at.name) !== 'html') throw new Refusal(400, 'Only an HTML page has boxes to copy or move.');
    if (version !== textVersion(read.text)) throw Object.assign(new Refusal(409, 'This file changed since it was opened: the tool may have written it.'), { kind: 'changed' });
    let next;
    try { next = applyBox(read.text, box, String(op ?? ''), version); } catch (error) { throw new Refusal(400, error.message); }
    next = { ...next, text: savedByPerson(read.text, next.text) };
    const saved = await saveText(root, relative, [Buffer.from(next.text, 'utf8')], { version: read.version, ok });
    return { ...saved, version: textVersion(next.text), box: next.box };
}

/* AN HTML PAGE EDITED WHERE IT IS SEEN (03-12, generic 03-12 evening): the page AS IT RUNS, its own scripts
   included (its buttons, slides, animations), each block Folio reads marked (viewOf). In the same box as any page
   shown here (PAGE_HEADERS: sandbox without same-origin, nothing fetched, no form), so its scripts are nobody.
   One small listener is added at its end (VIEW_LISTENER): told by the editor which blocks are written, it makes them
   writable, keeps the page's own keys and taps away from them, and sends what is typed to the editor by message.
   Nothing else of the page is touched. Its version: the text's, as /files/blocks. */
export const VIEW_HEADERS = PAGE_HEADERS;
const VIEW_MORPH = readFileSync(new URL('../web/view-morph.js', import.meta.url), 'utf8').replace(/<\/script/gi, '<\\/script');
export const VIEW_LISTENER = `<script>${VIEW_MORPH}</script><script>(()=>{
const P=parent,T=new Map();
const tell=(m)=>P.postMessage(Object.assign({folio:1},m),'*');
const box=(t)=>(t&&t.closest?t.closest('[data-folio][contenteditable="true"],[data-folio-in][contenteditable="true"],#folio-bar,#folio-ask'):null);
let A=null;const askBtn=()=>{if(A)return A;A=document.createElement('div');A.id='folio-ask';A.dataset.folioOwn='';A.setAttribute('style','position:fixed;z-index:2147483647;display:none;gap:4px;padding:3px;background:#fffdf7;border:1px solid #7c5cff;border-radius:99px;box-shadow:0 2px 8px rgba(0,0,0,.2);font:14px system-ui,sans-serif');
for(const [k,l] of [['note','📌 Note'],['ask','✨ Demander à l’IA']]){const b=document.createElement('button');b.type='button';b.dataset.act=k;b.textContent=l;b.setAttribute('style','min-height:32px;padding:4px 12px;border:0;border-radius:99px;background:transparent;color:#222;font:inherit;cursor:pointer');A.append(b);}
A.addEventListener('pointerdown',(ev)=>ev.preventDefault());document.body.append(A);return A;};
let Q=null;document.addEventListener('selectionchange',()=>{clearTimeout(Q);Q=setTimeout(()=>{const s=getSelection();const n=s.rangeCount?s.anchorNode:null;const e=n?box(n.nodeType===1?n:n.parentElement):null;
if(!e||e.id){if(A)A.style.display='none';return;}const t=s.toString().replace(/\s+/g,' ').trim();const r=(t&&!s.isCollapsed?s.getRangeAt(0):e).getBoundingClientRect();const b=askBtn();b.dataset.block=e.dataset.folio??e.dataset.folioIn;b.dataset.quote=t.slice(0,1000);b.style.display='flex';b.style.top=Math.max(4,r.top-44)+'px';b.style.left=Math.max(4,Math.min(innerWidth-b.offsetWidth-4,r.left))+'px';
if(B&&B.style.display!=='none'){const x=b.getBoundingClientRect(),y=B.getBoundingClientRect();if(x.left<y.right&&y.left<x.right&&x.top<y.bottom&&y.top<x.bottom)b.style.top=(r.bottom+6)+'px';}},250);});
let B=null,on=null,barClick=null;const bar=()=>{if(B)return B;B=document.createElement('div');B.id='folio-bar';B.dataset.folioOwn='';B.setAttribute('style','position:fixed;z-index:2147483647;display:none;gap:4px;padding:4px;background:#fffdf7;border:1px solid #b8860b;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.2);font:14px system-ui,sans-serif');
for(const [op,l,t] of [['copy','⧉','Dupliquer'],['up','↑','Avant'],['down','↓','Après'],['remove','✕','Supprimer']]){const b=document.createElement('button');b.type='button';b.textContent=l;b.title=t;b.setAttribute('aria-label',t);b.dataset.op=op;b.setAttribute('style','min-width:32px;min-height:32px;border:1px solid #d9c9a3;border-radius:6px;background:#fff;color:#222;cursor:pointer;font:inherit');B.append(b);}
barClick=(ev)=>{const b=ev.target.closest('button');if(!b||!on)return;ev.preventDefault();ev.stopPropagation();if(b.dataset.op==='remove'&&b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='✕ ?';return;}tell({box:Number(on.dataset.folioBox),op:b.dataset.op});};
document.body.append(B);return B;};
const place=()=>{if(!on||!B)return;const r=on.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight||!r.width){B.style.display='none';return;}B.style.display='flex';B.style.top=(r.bottom+B.offsetHeight+8<innerHeight?r.bottom+4:Math.max(4,r.bottom-B.offsetHeight-4))+'px';B.style.left=Math.max(4,Math.min(innerWidth-B.offsetWidth-4,r.right-B.offsetWidth))+'px';};
const pick=(e)=>{if(on)on.classList.remove('folio-on');on=e;if(e)e.classList.add('folio-on');const b=bar();for(const x of b.children){x.dataset.sure='';x.textContent={copy:'⧉',up:'↑',down:'↓',remove:'✕'}[x.dataset.op];}place();};
addEventListener('scroll',place,true);addEventListener('resize',place);
const send=(e)=>{if(e.dataset.folioIn!==undefined){const t=e.closest('[data-folio]');tell({edit:Number(t.dataset.folio),cells:[...t.rows].map((r)=>[...r.cells].map((c)=>c.innerHTML))});return;}const i=Number(e.dataset.folio);tell(/^(UL|OL)$/.test(e.tagName)?{edit:i,items:[...e.children].filter((li)=>li.tagName==='LI').map((li)=>li.innerHTML)}:{edit:i,html:e.innerHTML});};
/* where the page is (04-12): its scroll, told before it is shown again (when it could not be changed in place), and
   given back after */
const outer=()=>[...document.querySelectorAll('[data-folio-box]')].filter((x)=>!x.parentElement.closest('[data-folio-box]'));
const seen=()=>outer().findIndex((x)=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight;});
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||!Array.isArray(d.patch))return;for(const [i,h] of d.patch){if(typeof h!=='string')continue;for(const x of document.querySelectorAll('[data-folio="'+Number(i)+'"]')){if(x.tagName==='TABLE'){const t=document.createElement('table');t.innerHTML=h;const c=[...t.querySelectorAll('td,th')];[...x.querySelectorAll('td,th')].forEach((y,k)=>{if(c[k])y.innerHTML=c[k].innerHTML;});}else x.innerHTML=h;}}});
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||!d.where)return;tell({place:{y:scrollY,x:scrollX,box:seen()}});});
const back=(w)=>{if(w&&typeof w==='object')scrollTo(Number(w.x)||0,Number(w.y)||0);};
const mark=(list)=>{for(const [i,type] of list)for(const e of document.querySelectorAll('[data-folio="'+Number(i)+'"]')){if(type==='table'){if(e.tagName!=='TABLE')continue;for(const c of e.querySelectorAll('td,th')){c.dataset.folioIn=String(i);T.set(c,'cell');c.contentEditable='true';c.spellcheck=true;}continue;}T.set(e,type);e.contentEditable='true';e.spellcheck=true;}};
const ren=(sel,attr,marks)=>{const els=[...document.querySelectorAll('['+sel+']')];if(els.length!==marks.length)return false;els.forEach((e,k)=>e.setAttribute(attr,String(marks[k])));return true;};
const sib=(e,dir)=>{let x=e[dir];while(x&&!(x.hasAttribute&&x.hasAttribute('data-folio-box')))x=x[dir];return x;};
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||typeof d.apply!=='string')return;
const e=on;if(!e){tell({reload:1});return;}let now=e;
if(d.apply==='copy'){const c=e.cloneNode(true);c.classList.remove('folio-on');e.after(c);now=c;}
else if(d.apply==='up'){const x=sib(e,'previousElementSibling');if(x)x.before(e);}
else if(d.apply==='down'){const x=sib(e,'nextElementSibling');if(x)x.after(e);}
else if(d.apply==='remove'){e.remove();now=null;}
if(!ren('data-folio','data-folio',d.marks||[])||!ren('data-folio-box','data-folio-box',d.boxes||[])){tell({reload:1});return;}
for(const c of document.querySelectorAll('[data-folio-in]')){const t=c.closest('[data-folio]');if(t)c.dataset.folioIn=t.dataset.folio;}
T.clear();for(const [i,type] of d.types||[])for(const x of document.querySelectorAll('[data-folio="'+Number(i)+'"]'))if(type==='table')for(const c of x.querySelectorAll('td,th'))T.set(c,'cell');else T.set(x,type);
if(now){now.scrollIntoView({block:'nearest'});pick(now);}else{on=null;if(B)B.style.display='none';}});
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||!Array.isArray(d.noted))return;for(const x of document.querySelectorAll('.folio-noted'))x.classList.remove('folio-noted');for(const i of d.noted)for(const x of document.querySelectorAll('[data-folio="'+Number(i)+'"]'))x.classList.add('folio-noted');});
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||!Array.isArray(d.writable))return;
if(document.querySelector('[data-folio-box]'))addEventListener('pointerdown',(e)=>{if(B&&B.contains(e.target))return;const x=e.target.closest&&e.target.closest('[data-folio-box]');if(x)pick(x);else if(B){if(on)on.classList.remove('folio-on');on=null;B.style.display='none';}},true);
back(d.place);
if(Number.isInteger(d.show)&&d.show>=0){const x=document.querySelector('[data-folio-box="'+d.show+'"]');if(x){x.scrollIntoView({block:'center'});pick(x);}}
const st=document.createElement('style');st.dataset.folioOwn='';st.textContent='[data-folio][contenteditable]{outline:1px dotted rgba(184,134,11,.28);outline-offset:3px;cursor:text}[data-folio][contenteditable]:hover{outline:1px dashed rgba(184,134,11,.7)}[data-folio][contenteditable]:focus{outline:2px solid #b8860b}.folio-on{outline:2px solid rgba(184,134,11,.8)!important;outline-offset:4px}.folio-noted{box-shadow:-6px 0 0 -3px #e0a100}.folio-noted::after{content:" 📌";font-size:.75em}';
(document.head||document.documentElement).append(st);
mark(d.writable);});
addEventListener('message',(ev)=>{const d=ev.data;if(ev.source!==P||!d||d.folio!==1||!Array.isArray(d.morph))return;let ok=false;try{ok=window.folioMorph(String(d.morph[0]),String(d.morph[1]));}catch(e){ok=false;}if(ok){T.clear();mark(d.types||[]);if(on&&!on.isConnected){on=null;if(B)B.style.display='none';}place();}tell({morphed:ok});});
addEventListener('input',(ev)=>{const e=box(ev.target);if(e)send(e);},true);
for(const k of ['keyup','keypress','mousedown','mouseup','pointerdown','pointerup','touchstart','touchend','dblclick'])addEventListener(k,(ev)=>{if(box(ev.target))ev.stopPropagation();},true);
addEventListener('click',(ev)=>{if(A&&A.contains(ev.target)){ev.preventDefault();ev.stopPropagation();const k=ev.target.closest('button');if(!k)return;A.style.display='none';tell({[k.dataset.act]:Number(A.dataset.block),quote:A.dataset.quote||''});return;}if(B&&B.contains(ev.target)){barClick(ev);return;}const a=ev.target.closest&&ev.target.closest('a[href]');const e=box(ev.target);
if(a&&(e||!/^#/.test(a.getAttribute('href')||'')))ev.preventDefault();if(e)ev.stopPropagation();},true);
addEventListener('keydown',(ev)=>{if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='s'){ev.preventDefault();ev.stopPropagation();tell({save:1});return;}
const e=box(ev.target);if(!e)return;ev.stopPropagation();if(ev.key!=='Enter'||ev.isComposing)return;const type=T.get(e);if(type==='cell'){ev.preventDefault();return;}
if(type==='header'||(type==='paragraph'&&!ev.shiftKey))ev.preventDefault();else if(type==='paragraph'){ev.preventDefault();document.execCommand('insertLineBreak');}},true);
addEventListener('paste',(ev)=>{if(!box(ev.target))return;ev.preventDefault();ev.stopPropagation();document.execCommand('insertText',false,(ev.clipboardData&&ev.clipboardData.getData('text/plain')||'').replace(/\\r/g,''));},true);
tell({ready:1});})();</script>`;
let FRAME;
export const annotateFrame = () => (FRAME ??= `<script data-folio-own>${annotateScript('frame').toString('utf8').replace(/<\/script/gi, '<\\/script')}</script>`);
export async function viewPage(root, relative) {
    const at = await regular(root, relative);
    if (blockFormat(at.name) !== 'html') throw new Refusal(400, 'Only an HTML file is edited in its page.');
    const { text } = await readText(root, relative);
    const { html, version } = viewOf(text);
    const end = html.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
    /* And Annotepage's hands (#453): picking an element, its numbers, scrolling to one -- talked to by the client of
       the page around it (« ✨ Ask the AI »), never on the network (the same box forbids it). */
    const added = VIEW_LISTENER + annotateFrame() + ZOOM_RELAY;
    const body = Buffer.from(end < 0 ? html + added : html.slice(0, end) + added + html.slice(end), 'utf8');
    return { body, headers: { ...VIEW_HEADERS, 'content-length': body.length, 'x-folio-version': version, 'x-page-version': String(pageVersion(text)) } };
}

/* A PICTURE, for its thumbnail: only what its first bytes prove it is (never
   its name), never SVG, bounded; answered with rules that run nothing. */
const SIGNATURES = [
    ['image/png', (b) => b.length >= 8 && b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG'],
    ['image/jpeg', (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
    ['image/gif', (b) => b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))],
    ['image/webp', (b) => b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
    /* Sounds, played in the thread as the pictures are shown (Parley's player): proved by their bytes too. */
    ['audio/wav', (b) => b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE'],
    ['audio/mpeg', (b) => b.length >= 3 && (b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))],
    ['audio/ogg', (b) => b.length >= 4 && b.subarray(0, 4).toString('latin1') === 'OggS'],
    ['audio/mp4', (b) => b.length >= 12 && b.subarray(4, 8).toString('latin1') === 'ftyp'],
];
export const IMAGE_HEADERS = Object.freeze({
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
    'content-disposition': 'inline',
    'cross-origin-resource-policy': 'same-origin',
    'cache-control': 'private, max-age=300',
});
export async function picture(root, relative) {
    const at = await regular(root, relative);
    const sound = /\.(wav|mp3|ogg|oga|opus|m4a)$/i.test(at.name);
    if (!sound && !/\.(png|jpe?g|gif|webp)$/i.test(at.name)) throw new Refusal(415, 'Only a PNG, JPEG, GIF or WebP picture, or a WAV, MP3, Ogg or M4A sound, is shown in the thread.');
    const most = sound ? SOUND_MAX : THUMB_MAX;
    if (at.info.size > most) throw new Refusal(413, sound ? 'This sound is too large to play here.' : 'This picture is too large for a thumbnail.');
    const handle = await open(at.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > most) throw new Refusal(413, 'This file is too large to show here.');
        const bytes = await readAll(handle, info.size);
        const type = SIGNATURES.find(([kind, is]) => kind.startsWith(sound ? 'audio/' : 'image/') && is(bytes))?.[0];
        if (!type) throw new Refusal(415, `This file is not the ${sound ? 'sound' : 'picture'} its name says.`);
        return { type, bytes, version: versionOf(info) };
    } finally { await handle.close(); }
}

/* THE ROUTES of the changes above (api.mjs):
 *   GET  .../files/thumb?p=      a picture, for its thumbnail
 *   GET  .../files/text?p=       {text, version, size}: a text file to edit
 *   GET  .../files/blocks?p=     {blocks, version, format}: a file to edit by blocks (Folio)
 *   POST .../files/blocks?p=     {version, list}: its blocks saved
 *   POST .../files/save?p=&version=|&copy=1   the body IS the text (octet-stream)
 *   POST .../files/make?p=       {name, folder}: in the folder p
 *   POST .../files/rename?p=     {name}
 *   POST .../files/move?p=       {to}: a folder, from the top
 *   POST .../files/remove?p=
 *   POST .../files/taken?p=      {names}: which of these a drop would find taken
 * `folder(need)`: the folder this request may reach, 'write' to change it --
 * the caller's own rules (who may write where) are in it. The caller has
 * already checked that a POST comes from this site.
 * Answers [status, body], or { picture }, or undefined: not one of these. */
/* WHAT THE PERSON ATTACHES IN A CHAT is kept in its bridge folder, hidden on purpose (Parley's
   .parley/files/<id>/<name>): no listing ever shows it, but its picture is shown in the message it
   came with. Only that shape, walked from that folder, each step looked at: never a link. */
const ATTACHED_PICTURE = /^\.parley\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([^/]+)$/;
async function bridgeFiles(root) {
    let here = await realpath(root);
    for (const part of ['.parley', 'files']) {
        const next = join(here, part);
        const info = await lstat(next).catch(() => undefined);
        if (!info || info.isSymbolicLink() || !info.isDirectory()) throw new Refusal(404, 'No such file.');
        here = next;
    }
    return here;
}

/* A FILE THE PERSON SENT IN THE CHAT, TO EDIT (03-12): it stays as it was sent; a copy is put at the top of the folder,
   under its name (or "name (2).ext" when taken), and that copy is what is edited. Only the attached shape, read from
   the bridge folder, never through a link; at most what can be edited (EDIT_MAX). Answers { name }. */
export async function keepAttached(root, relative) {
    const attached = ATTACHED_PICTURE.exec(String(relative ?? ''));
    if (!attached) throw new Refusal(400, 'Not a file sent in the chat.');
    const from = await regular(await bridgeFiles(root), `${attached[1]}/${attached[2]}`);
    if (from.info.size > EDIT_MAX) throw new Refusal(413, `This file is too large to be edited here (${EDIT_MAX / 1024 / 1024} MB at most).`);
    const source = await open(from.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let bytes;
    try { const info = await source.stat(); if (!info.isFile() || info.size > EDIT_MAX) throw new Refusal(413, 'This file is too large to be edited here.'); bytes = await readAll(source, info.size); } finally { await source.close(); }
    const base = await realpath(root);
    const sent = attached[2]; segments(sent);
    const dot = sent.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [sent.slice(0, dot), sent.slice(dot)] : [sent, ''];
    for (let i = 1; i <= 100; i++) {
        const name = i === 1 ? sent : `${stem} (${i})${ext}`;
        try {
            const handle = await open(join(base, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
            try { await handle.writeFile(bytes); } finally { await handle.close(); }
            return { name };
        } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    throw new Refusal(409, 'No free name for the copy.');
}

export const CHANGE_ROUTES = ['/files/thumb', '/files/info', '/files/text', '/files/blocks', '/files/view', '/files/boxes', '/files/asks', '/files/save', '/files/make', '/files/rename', '/files/move', '/files/remove', '/files/taken', '/files/keep'];
/* A FILE'S PARTICULARS (18-12, the owner's ask): its size, when it was made (when the disk keeps it), when it
   last changed -- and, only when asked (`sums`), its SHA-256, SHA-1 and MD5, read once through the three. A
   link as the last segment is refused, as for a download: what is described is what is there. */
export async function fileInfo(root, relative, { sums = false } = {}) {
    const { base, real } = await inside(root, relative);
    const info = await lstat(real);
    if (!info.isFile() || (await lstat(join(base, String(relative ?? '')))).isSymbolicLink()) throw new Refusal(400, 'Not a file.');
    const out = { name: real.split(sep).pop(), size: info.size, modified: info.mtime.toISOString(),
        created: info.birthtimeMs > 0 ? info.birthtime.toISOString() : null };
    if (!sums) return out;
    const hashes = { sha256: createHash('sha256'), sha1: createHash('sha1'), md5: createHash('md5') };
    for await (const chunk of createReadStream(real)) for (const h of Object.values(hashes)) h.update(chunk);
    out.sums = Object.fromEntries(Object.entries(hashes).map(([k, h]) => [k, h.digest('hex')]));
    return out;
}

export async function changeRoute(method, route, params, request, folder, ok = () => {}, { offline = false } = {}) {
    if (!CHANGE_ROUTES.includes(route)) return undefined;
    const p = params.get('p') ?? '';
    if (method === 'GET' && route === '/files/thumb') {
        /* A picture the person attached in its chat: shown in their own message too, by that one shape. */
        const attached = ATTACHED_PICTURE.exec(p);
        if (attached) return { picture: await picture(await bridgeFiles(folder()), `${attached[1]}/${attached[2]}`) };
        return { picture: await picture(folder(), p) };
    }
    if (method === 'GET' && route === '/files/info') return [200, await fileInfo(folder(), p, { sums: params.get('sums') === '1' })];
    if (method === 'GET' && route === '/files/text') return [200, await readText(folder(), p)];
    if (method === 'GET' && route === '/files/blocks') return [200, await readBlocks(folder(), p)];
    if (method === 'GET' && route === '/files/asks') return [200, await readAsks(folder(), p)];
    if (method === 'GET' && route === '/files/view') {
        /* the page runs its scripts, as a page shown here does: never for a conversation that is offline */
        if (offline) throw new Refusal(403, 'This conversation is offline: its pages are shown as text, not run.');
        return { page: await viewPage(folder(), p) };
    }
    if (method !== 'POST') return [405, { error: 'Not this way.' }];
    const type = String(request.headers['content-type'] ?? '');
    if (route === '/files/save') {
        if (type !== 'application/octet-stream') return [400, { error: 'A text saved is sent as it is.' }];
        return [200, await saveText(folder('write'), p, request, { version: params.get('version') ?? '', copy: params.get('copy') === '1', ok })];
    }
    if (!type.startsWith('application/json')) return [400, { error: 'The request is not JSON.' }];
    const chunks = []; let size = 0;
    /* blocks saved: as large as an edited text may be (EDIT_MAX), with room for the JSON around it */
    const most = route === '/files/blocks' ? 2 * EDIT_MAX : 256 * 1024;
    for await (const chunk of request) { size += chunk.length; if (size > most) throw new Refusal(413, 'Request too large.'); chunks.push(chunk); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new Refusal(400, 'The request is not JSON.'); }
    if (!body || typeof body !== 'object') body = {};
    const root = folder('write');
    if (route === '/files/blocks') return [200, await saveBlocks(root, p, { version: body.version, list: body.list, copy: body.copy === true }, ok)];
    if (route === '/files/asks') return [200, await saveAsk(root, p, body)];
    if (route === '/files/boxes') return [200, await saveBox(root, p, { version: body.version, box: body.box, op: body.op }, ok)];
    if (route === '/files/make') return [201, await make(root, p, String(body.name ?? ''), body.folder === true)];
    if (route === '/files/keep') return [201, await keepAttached(root, p)];
    if (route === '/files/rename') return [200, await renameIn(root, p, String(body.name ?? ''))];
    if (route === '/files/move') return [200, await move(root, p, String(body.to ?? ''))];
    if (route === '/files/remove') return [200, await remove(root, p)];
    return [200, await taken(root, p, body.names)];
}
