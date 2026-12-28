/* WHERE A VOICE BOX'S PROGRAM COMES FROM (#711): the program is never copied into Clavarium. This server keeps a LIST OF
   SOURCES -- git repositories of box programs. Gambeli's is the one by default (embedded); the owner adds or removes others
   (an explicit gesture, noted in What happened). Each repository says what it offers in one file at its root,
   `box-program.json` (docs/box-programs.md): { name, kind: "voicebox", models, releases: [{ version, channel, file, sha256, size }] }.
   Only PUBLISHED versions listed there are ever offered -- never a branch in progress, never a program built here.
   The repository is read, not run: a bare, shallow fetch (no checkout, no hook, no code of it executed), the files read
   with `git cat-file`; the descriptor is small, the image has the size it says; sha256 AND size are checked, the image must
   begin with 0xE9 (an app image: a merged flash image is refused) and say the version the descriptor says.
   The channel follows the instance's: stable offers stable; beta (and next) accept beta too.
   WHAT A SOURCE FOLLOWS (#714): one short value, '' = the main branch of the repository (as before); « stable » or « beta » =
   the channel for this source; a version (0.1.54-beta.1) = only that one, whatever the channel; anything else = the name of
   a branch, where box-program.json is read. The value is checked by a strict pattern (sourceFollow) and given to git only
   after « -- », as a ref under refs/heads/, never as an option. A source that fails is a calm
   line in the page, never an alert and never in the way of another.
   A PROGRAM IS A NAME + A REPOSITORY + A BRANCH (card #734, the platform's administration, Settings): each line of the list has its
   own name (unique), the same repository may be listed several times with other branches, one line is the DEFAULT (Gambeli's to begin
   with), a box follows one by its id (kept when its name or branch is edited) or the default. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { isIP } from 'node:net';
import { Refusal } from './conversations.mjs';
import { compareVersions, imageVersion } from './boxprogram.mjs';

export const GAMBELI_URL = 'https://github.com/clavarium/clavarium-gambeli.git';
export const GAMBELI_ID = 'gambeli';
export const DEFAULT_MODEL = 'waveshare-esp32s3';
export const DESCRIPTOR = 'box-program.json';
const MAX_DESCRIPTOR = 64 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_FULL = 12 * 1024 * 1024;     /* the merged image (bootloader, partitions, program): 6.7 MB today */
const MAX_BOOT = 300 * 1024;            /* the picture of the boot button a program may bring */
const BOOT_TYPES = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const APP_AT = 0x20000;                 /* where the program starts in it (ota_0 of Gambeli's partitions.csv) */
const MAX_SOURCES = 8;
const MAX_RELEASES = 200;
const TRIES = 3;                    /* releases tried, newest first, until one is whole */
const EVERY_MS = 6 * 3600_000;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const BRANCH = /^[0-9A-Za-z][0-9A-Za-z._/-]*$/;
const REPO_PATH = /^[0-9A-Za-z_][0-9A-Za-z_./-]*$/;
const NAME_MAX = 40;

/* A repository address a server may be given: https, a host name (no IP, no localhost), no credentials; file:// only where
   the server was started for local tests. */
export function sourceAddress(text, { local = false } = {}) {
    const s = String(text ?? '').trim();
    if (!s || s.length > 200 || /[\s\u0000-\u001f]/.test(s)) return '';
    let u; try { u = new URL(s); } catch { return ''; }
    if (u.protocol === 'file:') return local && !u.host ? s : '';
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return '';
    const h = u.hostname.toLowerCase();
    if (isIP(h.replace(/^\[|\]$/g, '')) || h === 'localhost' || !h.includes('.')) return '';
    return s;
}

/* A repository as an administrator writes it, as the one https address git is given: « owner/repo » (GitHub), « github.com/o/r », a link
   (with or without .git, a /tree/... tail cut), the ssh forms (git@host:path, ssh://git@host/path -> https://host/path). A GitHub address
   always ends in .git. The result is checked by sourceAddress (strict) -- this only rewrites; '' when it is none of those. */
export const BAD_ADDRESS = 'Format: owner/repo or GitHub link';
export function repoAddress(text, { local = false } = {}) {
    let t = String(text ?? '').trim();
    if (!t || t.length > 200 || /[\s\u0000-\u001f]/.test(t) || t.startsWith('-')) return '';
    let host = ''; let path = '';
    let m;
    if ((m = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(t))) { host = m[1]; path = m[2]; }
    else if ((m = /^ssh:\/\/(?:[\w.-]+@)?([\w.-]+)(?::\d+)?\/(.+)$/i.exec(t))) { host = m[1]; path = m[2]; }
    else if ((m = /^https:\/\/([^/@?#]+)\/([^?#]*)$/i.exec(t))) { host = m[1]; path = m[2]; }
    else if (/^[\w.-]+\/[\w.-]+$/.test(t) && !t.includes('..')) { host = 'github.com'; path = t; }
    else if ((m = /^((?:www\.)?github\.com)\/(.+)$/i.exec(t))) { host = m[1]; path = m[2]; }
    else return sourceAddress(t, { local });
    host = host.toLowerCase().replace(/^www\./, '');
    if (!/^[a-z0-9]/.test(host)) return '';
    path = path.replace(/\/+$/, '');
    if (host === 'github.com') { const [o, r] = path.split('/'); if (!o || !r) return ''; path = `${o}/${r.replace(/\.git$/, '')}.git`; }
    else if (!path || path.split('/').some((p) => !p || p === '.' || p === '..' || p.startsWith('-'))) return '';
    return sourceAddress(`https://${host}/${path}`, { local });
}
const sameUrl = (a, b) => String(a).replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase() === String(b).replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();

/* What a source follows, as the page and the list say it: '' (main branch), 'stable', 'beta', a version, or a branch name; null if it
   is none of those (letters, digits . - _ / only; no « .. », no « // », no leading dash or dot, no trailing slash, no « .lock »). */
export function sourceFollow(text) {
    const s = String(text ?? '').trim();
    if (!s) return '';
    if (s.length > 80 || !BRANCH.test(s) || s.includes('..') || s.includes('//') || s.endsWith('/') || s.endsWith('.') || s.endsWith('.lock') || s.split('/').some((p) => p.startsWith('.') || p.endsWith('.lock'))) return null;
    const low = s.toLowerCase();
    return low === 'stable' || low === 'beta' ? low : s;
}
const followKind = (f) => (!f ? 'main' : f === 'stable' || f === 'beta' ? 'channel' : VERSION.test(f) ? 'version' : 'branch');
const BAD_FOLLOW = 'A branch, a version, stable or beta, please.';
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
/* A name given: one short line; null when it is not one. '' = none given. */
function programName(text) {
    const s = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.length > NAME_MAX || /[\u0000-\u001f]/.test(s) ? null : s;
}
/* The name a line gets when none is given: the repository's, then its branch (« Radio cuisine », « Radio cuisine dev »); a free one. */
function sensibleName(url, follow, taken) {
    const last = String(url).replace(/\/+$/, '').replace(/\.git$/, '').split('/').pop() || 'Program';
    const words = last.replace(/[-_]+/g, ' ').trim() || 'Program';
    const base = `${words.charAt(0).toUpperCase()}${words.slice(1)}${follow ? ` ${follow}` : ''}`.slice(0, NAME_MAX - 3).trim();
    let name = base;
    for (let n = 2; [...taken].some((t) => sameName(t, name)); n++) name = `${base} ${n}`;
    return name;
}

/* The type a picture says of itself by its first bytes (png, jpeg, webp), or '': what its name says counts for nothing. Never svg. */
export function pictureType(b) {
    if (!Buffer.isBuffer(b) || b.length < 12) return '';
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return '';
}
/* `bootImage` of a descriptor: a path inside the repository to a .png, .webp or .jpg; { bootImage } or { bootProblem } (said in the page), {} when none. */
function readBoot(v) {
    if (v === undefined || v === null || v === '') return {};
    const f = typeof v === 'string' ? v : '';
    const ext = /\.([A-Za-z]+)$/.exec(f)?.[1]?.toLowerCase();
    if (!f || f.length > 120 || !REPO_PATH.test(f) || f.split('/').some((p) => p === '' || p === '.' || p === '..') || !BOOT_TYPES[ext]) return { bootProblem: 'bootImage is not a path to a png, webp or jpg picture in the repository' };
    return { bootImage: f };
}

/* A release's `full` (the merged image a cable flash writes at 0x0): { file, sha256, size } by the same rules as its program; or null. */
function readFull(f) {
    if (!f || typeof f !== 'object') return null;
    const file = typeof f.file === 'string' ? f.file : '';
    const where = /^https:\/\//.test(file) ? (sourceAddress(file) ? 'url' : '') : (REPO_PATH.test(file) && !file.split('/').some((p) => p === '..' || p === '.' || !p) ? 'path' : '');
    if (!where || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(f.sha256) || !Number.isInteger(f.size) || f.size < 1024 || f.size > MAX_FULL) return null;
    return { file, where, sha256: f.sha256.toLowerCase(), size: f.size };
}

/* The image a new box is programmed with by cable: the full image of the followed source, else the file kept in this server's
   folder, else none. { bytes, version, name, source } ('local': the folder; its version, when the image says it). */
export function flashImageFrom(sources, readLocal, model = DEFAULT_MODEL, program = '') {
    try { const got = sources?.fullImage?.(model, program && program !== 'local' ? program : null); if (got?.bytes?.length) return got; } catch { /* the folder, then */ }
    /* A program chosen by name has its own image or none: never another one in its place. */
    if (program && program !== 'local') return null;
    try {
        const bytes = readLocal();
        if (!bytes?.length) return null;
        return { bytes, version: imageVersion(bytes.subarray(APP_AT)), name: '', source: 'local' };
    } catch { return null; }
}

/* The descriptor as it was read: { name, models, releases } with only the releases that are well made, or { error }. */
export function readDescriptor(text) {
    let d; try { d = JSON.parse(text); } catch { return { error: 'not JSON' }; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { error: 'not a descriptor' };
    if (d.kind !== 'voicebox') return { error: 'not for voice boxes' };
    const name = typeof d.name === 'string' ? d.name.trim().slice(0, 40) : '';
    const models = Array.isArray(d.models) ? d.models.filter((m) => typeof m === 'string' && /^[\w.-]{1,40}$/.test(m)) : [];
    if (!name || !models.length || !Array.isArray(d.releases)) return { error: 'incomplete' };
    const releases = [];
    for (const r of d.releases.slice(0, MAX_RELEASES)) {
        if (!r || typeof r !== 'object') continue;
        const file = typeof r.file === 'string' ? r.file : '';
        const where = /^https:\/\//.test(file) ? (sourceAddress(file) ? 'url' : '') : (REPO_PATH.test(file) && !file.split('/').some((p) => p === '..' || p === '.' || !p) ? 'path' : '');
        if (typeof r.version !== 'string' || r.version.length > 20 || !VERSION.test(r.version) || !['stable', 'beta'].includes(r.channel) || !where
            || typeof r.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(r.sha256) || !Number.isInteger(r.size) || r.size < 1024 || r.size > MAX_IMAGE) continue;
        const full = readFull(r.full);
        releases.push({ version: r.version, channel: r.channel, file, where, sha256: r.sha256.toLowerCase(), size: r.size, ...(full ? { full } : {}) });
    }
    return { name, models, releases, ...readBoot(d.bootImage) };
}

/* git, read only, nothing of the repository executed: no prompt, no hook, no system or user configuration, https (and file
   where local tests allow it). */
export function runGit(args, { allow, timeoutMs, buffer = 1 << 20 }) {
    return new Promise((resolve, reject) => {
        execFile('git', args, { timeout: timeoutMs, maxBuffer: buffer, encoding: 'buffer', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: allow, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', HOME: '/nonexistent', LC_ALL: 'C' } },
            (error, stdout) => (error ? reject(error) : resolve(stdout)));
    });
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

export class BoxSources {
    #file; #dir; #channel; #local; #allow; #url; #said; #now; #git; #fetch; #timeout; #changed; #state = new Map(); #running = null; #again = false; #timer = null; #localOk;
    constructor({ file, dir, channel = () => 'stable', local = () => null, localOk = false, url = GAMBELI_URL, said = () => {}, now = () => Date.now(), git = runGit, fetcher = fetch, timeoutMs = 60_000, changed = () => {} }) {
        this.#file = file; this.#dir = dir; this.#channel = channel; this.#local = local; this.#localOk = localOk; this.#url = url; this.#said = said; this.#now = now;
        this.#git = git; this.#fetch = fetcher; this.#timeout = timeoutMs; this.#changed = changed;
        this.#allow = localOk ? 'https:file' : 'https';
        this.#migrate();
    }

    /* The lists recorded before names existed: each line gets a sensible one, written once; ids, addresses, branches, dates stay. */
    #migrate() {
        const s = this.#store();
        if (s.added.every((a) => typeof a.name === 'string' && a.name)) return;
        const taken = [s.removedDefault ? '' : s.defaultName || 'Gambeli'];
        const added = s.added.map((a) => { if (typeof a.name === 'string' && a.name) { taken.push(a.name); return a; } const name = sensibleName(a.url, sourceFollow(a.follow) ?? '', taken); taken.push(name); return { ...a, name }; });
        this.#file.set({ ...this.#raw(), added });
    }
    #raw() { const v = this.#file.get(); return v && typeof v === 'object' ? v : {}; }

    /* The list: the default (unless the owner took it away), those the owner added, the folder of this server if it has a program. */
    #store() {
        const v = this.#file.get();
        return { added: Array.isArray(v?.added) ? v.added : [], removedDefault: v?.removedDefault === true, defaultFollow: sourceFollow(v?.defaultFollow) ?? '', defaultName: programName(v?.defaultName) || '', defaultId: typeof v?.defaultId === 'string' ? v.defaultId : '', defaultUrl: typeof v?.defaultUrl === 'string' ? (sourceAddress(v.defaultUrl, { local: this.#localOk }) || '') : '' };
    }
    #all() {
        const s = this.#store(); const out = [];
        if (!s.removedDefault) out.push({ id: GAMBELI_ID, url: s.defaultUrl || this.#url, builtin: true, follow: s.defaultFollow, name: s.defaultName || 'Gambeli' });
        for (const a of s.added) out.push({ id: a.id, url: a.url, builtin: false, follow: sourceFollow(a.follow) ?? '', name: programName(a.name) || sensibleName(a.url, sourceFollow(a.follow) ?? '', []) });
        return out;
    }
    has(id) { return this.#all().some((s) => s.id === id); }
    /* The program a box follows when none was chosen: the one the administrator marked, else Gambeli, else the first; none when the list is empty. */
    defaultId() {
        const all = this.#all(); const want = this.#store().defaultId;
        if (want && all.some((s) => s.id === want)) return want;
        return all.some((s) => s.id === GAMBELI_ID) ? GAMBELI_ID : (all[0]?.id ?? null);
    }
    list() {
        const dflt = this.defaultId();
        const rows = this.#all().map((s) => {
            const st = this.#state.get(s.id) ?? { state: 'waiting' };
            return { id: s.id, name: s.name, url: s.url, builtin: s.builtin, follow: s.follow, default: s.id === dflt, found: st.name ? { name: st.name, version: st.program?.version ?? '' } : null, bootImage: Boolean(st.boot), bootProblem: st.bootProblem ?? '',
                state: st.state, version: st.program?.version ?? '', problem: st.problem ?? '', missing: st.missing ?? '', checkedAt: st.checkedAt ?? null,
                /* The sheet: the channel, size, fingerprint and models of that version, what the repository holds (never the image). */
                channel: st.program?.channel ?? '', size: st.program?.size ?? 0, sha256: st.program?.sha256 ?? '', models: st.program?.models ?? [], releases: st.releases ?? [] };
        });
        /* « newer »: the highest version read on another line of the SAME repository (another branch), when this line is behind it; a line
           pinned to one version chose it, so it is never « old ». */
        for (const r of rows) {
            r.newer = null;
            if (!r.version || followKind(r.follow) === 'version') continue;
            let top = null;
            for (const o of rows) if (o !== r && o.version && sameUrl(o.url, r.url) && (!top || compareVersions(o.version, top.version) > 0)) top = o;
            if (top && compareVersions(top.version, r.version) > 0) r.newer = { version: top.version, follow: top.follow };
        }
        const folder = this.#local?.();
        if (folder) rows.push({ id: 'local', name: 'Local folder', url: '', builtin: false, follow: '', default: false, found: null, local: true, state: 'ok', version: folder.version, problem: '', checkedAt: null });
        return rows;
    }
    /* The picture of the boot button a program brought, { bytes, type } (its type checked), or null. */
    bootImage(id) { return this.has(id) ? (this.#state.get(id)?.boot ?? null) : null; }
    sourceCount() { return this.#all().length; }

    /* The newest program for a box model, over every source and the folder; a tie goes to the first listed. */
    best(model = DEFAULT_MODEL) {
        let best = null;
        for (const s of this.#all()) {
            const p = this.#state.get(s.id)?.program;
            if (p && p.models.includes(model) && (!best || compareVersions(p.version, best.version) > 0)) best = p;
        }
        const folder = this.#local?.();
        if (folder && (!best || compareVersions(folder.version, best.version) > 0)) best = folder;
        return best;
    }

    /* The program a box is offered: the one it follows (by id); none chosen, the default one, and when that offers nothing the newest of the
       list, as before names existed; a chosen one that offers nothing offers nothing -- never another program instead. */
    forBox(id, model = DEFAULT_MODEL) {
        const own = (i) => { const p = this.has(i) ? this.#state.get(i)?.program : null; return p && p.models.includes(model) ? p : null; };
        if (id) return own(id);
        const dflt = this.defaultId();
        return (dflt && own(dflt)) || this.best(model);
    }
    /* A program asked for by its name (an AI's request): its line, or a refusal that names the known ones. */
    resolve(text) {
        const rows = this.#all();
        const hit = rows.find((r) => sameName(r.name, text)) ?? null;
        if (hit) return this.list().find((r) => r.id === hit.id);
        throw new Refusal(404, `No program named “${String(text ?? '').trim()}”. Known: ${rows.map((r) => r.name).join(', ') || 'none'}.`);
    }

    /* The merged image for a cable flash: the one of the program named (by id), else the default's, else the newest that has one. */
    fullImage(model = DEFAULT_MODEL, id = null) {
        if (id) { const p = this.has(id) ? this.#state.get(id)?.program : null; return p?.full && p.models.includes(model) ? { bytes: p.full, version: p.version, name: p.name, source: p.source } : null; }
        const dflt = this.defaultId(); const mine = dflt ? this.#state.get(dflt)?.program : null;
        if (mine?.full && mine.models.includes(model)) return { bytes: mine.full, version: mine.version, name: mine.name, source: mine.source };
        let best = null;
        for (const s of this.#all()) {
            const p = this.#state.get(s.id)?.program;
            if (p?.full && p.models.includes(model) && (!best || compareVersions(p.version, best.version) > 0)) best = p;
        }
        return best ? { bytes: best.full, version: best.version, name: best.name, source: best.source } : null;
    }

    /* THE OWNER'S GESTURE: add (confirmed in the page, after its warning) or remove; both noted in What happened. */
    async add(url, { confirm = false, by = '', follow = '', name = '' } = {}) {
        if (confirm !== true) throw new Refusal(400, 'Confirm first: this program will run on your voice boxes.');
        const address = repoAddress(url, { local: this.#localOk });
        if (!address) throw new Refusal(400, BAD_ADDRESS);
        const ref = sourceFollow(follow);
        if (ref === null) throw new Refusal(400, BAD_FOLLOW);
        const given = programName(name);
        if (given === null) throw new Refusal(400, `A name of ${NAME_MAX} characters at most, please.`);
        const s = this.#store();
        const key = address.replace(/\/+$/, '').toLowerCase();
        const same = (u) => sameUrl(u, address);
        const base = s.removedDefault ? this.#url : (s.defaultUrl || this.#url);
        const taken = this.#all().map((r) => r.name);
        if (given && taken.some((t) => sameName(t, given))) throw new Refusal(409, 'Name already used.');
        const label = given || sensibleName(address, ref, taken);
        /* The same repository may be listed again for another branch or version: a duplicate is the same address AND the same « follow ». */
        if (s.added.some((a) => same(a.url) && (sourceFollow(a.follow) ?? '') === ref)) throw new Refusal(409, 'Already in the list.');
        if (same(base)) {
            if (s.removedDefault) {
                this.#file.set({ ...s, removedDefault: false, defaultFollow: ref, defaultName: given || '', defaultUrl: '' });
                this.#state.delete(GAMBELI_ID);
                this.#said(`Box program source added: ${address}${ref ? ` (follows ${ref})` : ''}${by ? ` (by ${by})` : ''}`);
                void this.refresh();
                return this.list();
            }
            if (s.defaultFollow === ref) throw new Refusal(409, 'Already in the list.');
        }
        if (this.sourceCount() >= MAX_SOURCES) throw new Refusal(409, `${MAX_SOURCES} sources at most.`);
        this.#file.set({ ...s, added: [...s.added, { id: sha(Buffer.from(ref ? `${key}\n${ref}` : key)).slice(0, 10), url: address, name: label, ...(ref ? { follow: ref } : {}), at: new Date(this.#now()).toISOString() }] });
        this.#said(`Box program source added: ${address}${ref ? ` (follows ${ref})` : ''}${by ? ` (by ${by})` : ''}`);
        void this.refresh();
        return this.list();
    }
    /* A line changed (« Modifier »): its name, its branch, and the address of one that was added. The id stays, so a box keeps its program. Confirmed, noted. */
    edit(id, { name, url, follow } = {}, { confirm = false, by = '' } = {}) {
        const s = this.#store();
        const line = this.#all().find((r) => r.id === id);
        if (!line) throw new Refusal(404, 'No such source.');
        if (confirm !== true) throw new Refusal(400, 'Confirm first: this program will run on your voice boxes.');
        const label = name === undefined ? line.name : programName(name);
        if (label === null) throw new Refusal(400, `A name of ${NAME_MAX} characters at most, please.`);
        if (!label) throw new Refusal(400, 'A name, please.');
        if (this.#all().some((o) => o.id !== id && sameName(o.name, label))) throw new Refusal(409, 'Name already used.');
        const ref = follow === undefined ? line.follow : sourceFollow(follow);
        if (ref === null) throw new Refusal(400, BAD_FOLLOW);
        let address = line.url;
        if (url !== undefined && String(url).trim() !== line.url) {
            address = repoAddress(url, { local: this.#localOk });
            if (!address) throw new Refusal(400, BAD_ADDRESS);
        }
        if (this.#all().some((o) => o.id !== id && sameUrl(o.url, address) && (o.follow ?? '') === ref)) throw new Refusal(409, 'Already in the list.');
        if (line.builtin) this.#file.set({ ...s, defaultFollow: ref, defaultName: label, defaultUrl: sameUrl(address, this.#url) ? '' : address });
        else this.#file.set({ ...s, added: s.added.map((a) => { if (a.id !== id) return a; const { follow: _old, ...rest } = a; return { ...rest, url: address, name: label, ...(ref ? { follow: ref } : {}) }; }) });
        this.#state.delete(id);
        this.#said(`Box program source edited: ${address}${ref ? ` (follows ${ref})` : ''}${by ? ` (by ${by})` : ''}`);
        void this.refresh();
        return this.list();
    }
    /* The program the boxes that chose none follow. */
    setDefault(id, { by = '' } = {}) {
        const line = this.#all().find((r) => r.id === id);
        if (!line) throw new Refusal(404, 'No such source.');
        this.#file.set({ ...this.#store(), defaultId: id });
        this.#said(`Box program by default: ${line.name}${by ? ` (by ${by})` : ''}`);
        return this.list();
    }
    /* Looked at before adding: what the repository says on that branch (its name, its newest version) or why not -- nothing is kept. */
    async probe(url, follow = '') {
        const address = repoAddress(url, { local: this.#localOk });
        if (!address) return { ok: false, problem: BAD_ADDRESS };
        const ref = sourceFollow(follow);
        if (ref === null) return { ok: false, problem: BAD_FOLLOW };
        const r = await this.#look({ id: 'probe', url: address, follow: ref, name: '', scratch: true }, undefined);
        if (r.state === 'ok' || (r.program && r.state === 'refused')) return { ok: true, name: r.name, version: r.program.version };
        return { ok: false, ...(r.missing ? { missing: r.missing } : {}), problem: r.problem || (r.state === 'none' ? 'Nothing to offer.' : 'Not reached.') };
    }
    /* What a source follows, changed: the same gesture as adding one (confirmed, noted), read again at once. */
    follow(id, follow, { confirm = false, by = '' } = {}) {
        const ref = sourceFollow(follow);
        if (ref === null) throw new Refusal(400, BAD_FOLLOW);
        const s = this.#store();
        const at = id === GAMBELI_ID && !s.removedDefault ? { url: s.defaultUrl || this.#url } : s.added.find((a) => a.id === id);
        if (!at) throw new Refusal(404, 'No such source.');
        if (confirm !== true) throw new Refusal(400, 'Confirm first: this program will run on your voice boxes.');
        if (this.#all().some((o) => o.id !== id && sameUrl(o.url, at.url) && (o.follow ?? '') === ref)) throw new Refusal(409, 'Already in the list.');
        if (id === GAMBELI_ID) this.#file.set({ ...s, defaultFollow: ref });
        else this.#file.set({ ...s, added: s.added.map((a) => { if (a.id !== id) return a; const { follow: _old, ...rest } = a; return ref ? { ...rest, follow: ref } : rest; }) });
        this.#state.delete(id);
        this.#said(`Box program source followed: ${at.url} -> ${ref || 'main branch'}${by ? ` (by ${by})` : ''}`);
        void this.refresh();
        return this.list();
    }
    remove(id, { confirm = false, by = '' } = {}) {
        const s = this.#store();
        if (id === GAMBELI_ID && !s.removedDefault) {
            if (confirm !== true) throw new Refusal(400, 'Confirm first: this is the source Clavarium comes with.');
            this.#file.set({ ...s, removedDefault: true });
        } else {
            const at = s.added.find((a) => a.id === id);
            if (!at) throw new Refusal(404, 'No such source.');
            this.#file.set({ ...s, added: s.added.filter((a) => a.id !== id) });
        }
        const url = id === GAMBELI_ID ? (s.defaultUrl || this.#url) : s.added.find((a) => a.id === id)?.url;
        this.#state.delete(id);
        if (this.#store().defaultId === id) this.#file.set({ ...this.#store(), defaultId: '' });
        this.#said(`Box program source removed: ${url}${by ? ` (by ${by})` : ''}`);
        return this.list();
    }

    /* Looked at again: now (the button), at the start and every six hours (start). One look at a time. */
    refresh() {
        if (this.#running) { this.#again = true; return this.#running; }
        this.#running = (async () => {
            try {
                do {
                    this.#again = false;
                    for (const s of this.#all()) {
                        const before = this.#state.get(s.id);
                        this.#state.set(s.id, { ...(before ?? {}), state: 'checking' });
                        this.#state.set(s.id, await this.#look(s, before));
                    }
                    for (const id of [...this.#state.keys()]) if (!this.#all().some((s) => s.id === id)) this.#state.delete(id);
                } while (this.#again);
            } finally { this.#running = null; }
            try { this.#changed(); } catch { /* the offer is made again at the next beat */ }
            return this.list();
        })();
        return this.#running;
    }
    start(everyMs = EVERY_MS) {
        void this.refresh();
        this.#timer = setInterval(() => { void this.refresh(); }, everyMs); this.#timer.unref?.();
        return () => clearInterval(this.#timer);
    }

    /* One source, read: its state in a word (ok, none, refused, failed) -- what was found before is kept when it could not be read. */
    async #look(source, before) {
        const checkedAt = new Date(this.#now()).toISOString();
        const keep = (state, problem) => ({ name: before?.name, program: before?.program, boot: before?.boot, bootProblem: before?.bootProblem, releases: before?.releases, state, problem, checkedAt });
        const at = `${this.#dir}/${source.scratch ? 'probe-' : ''}${sha(Buffer.from(source.url)).slice(0, 16)}`;
        const follow = source.follow ?? ''; const kind = followKind(follow);
        const place = kind === 'branch' ? `refs/heads/${follow}` : 'HEAD';
        try {
            mkdirSync(at, { recursive: true });
            if (!existsSync(`${at}/HEAD`)) await this.#git(['init', '--bare', '-q', at], { allow: this.#allow, timeoutMs: this.#timeout });
            const fetchRef = (ref) => this.#git([`--git-dir=${at}`, '-c', 'core.hooksPath=/dev/null', 'fetch', '-q', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', source.url, ref], { allow: this.#allow, timeoutMs: this.#timeout });
            /* « beta » / « stable »: the branch of that name when the repository has one (Gambeli's beta), else the main branch. */
            if (kind === 'channel') { try { await fetchRef(`refs/heads/${follow}`); } catch (error) { if (!/couldn't find remote ref/.test(String(error.stderr ?? error.message))) throw error; await fetchRef(place); } }
            else await fetchRef(place);
        } catch (error) {
            if (kind === 'branch' && /couldn't find remote ref/.test(String(error.stderr ?? error.message))) return { state: 'none', problem: `no branch ${follow}`, missing: 'branch', checkedAt }; return keep('failed', `not reached: ${String(error.message).split('\n')[0].slice(0, 120)}`); }
        const read = async (path, max) => {
            const size = Number((await this.#git([`--git-dir=${at}`, 'cat-file', '-s', `FETCH_HEAD:${path}`], { allow: this.#allow, timeoutMs: this.#timeout })).toString().trim());
            if (!(size >= 0) || size > max) throw new Error('too large');
            return this.#git([`--git-dir=${at}`, 'cat-file', 'blob', `FETCH_HEAD:${path}`], { allow: this.#allow, timeoutMs: this.#timeout, buffer: max + 1024 });
        };
        let d;
        try { d = readDescriptor((await read(DESCRIPTOR, MAX_DESCRIPTOR)).toString('utf8')); } catch { d = { error: `no ${DESCRIPTOR}` }; }
        if (d.error) return { name: before?.name, state: 'refused', problem: d.error, checkedAt };
        const boot = await this.#boot(d, read);
        const releases = d.releases.map((r) => ({ version: r.version, channel: r.channel, size: r.size })).sort((a, b) => compareVersions(b.version, a.version));
        const channel = kind === 'channel' ? follow : this.#channel();
        const wanted = channel === 'stable' ? ['stable'] : ['stable', 'beta'];
        const candidates = d.releases.filter((r) => (kind === 'version' ? r.version === follow : wanted.includes(r.channel))).sort((a, b) => compareVersions(b.version, a.version)).slice(0, TRIES);
        if (!candidates.length) return kind === 'version' ? { name: d.name, state: 'none', problem: `no version ${follow}`, missing: 'version', checkedAt, releases, ...boot } : { name: d.name, state: 'none', problem: '', checkedAt, releases, ...boot };
        let problem = '';
        for (const r of candidates) {
            try {
                const bytes = r.where === 'path' ? await read(r.file, MAX_IMAGE) : await this.#download(r.file, r);
                if (bytes.length !== r.size) throw new Error(`${r.version}: not the size said`);
                if (sha(bytes) !== r.sha256) throw new Error(`${r.version}: not the sha256 said`);
                if (bytes[0] !== 0xe9) throw new Error(`${r.version}: not an app image (0xE9)`);
                const said = imageVersion(bytes);
                if (said && said !== r.version) throw new Error(`${r.version}: the image says ${said}`);
                const full = r.full ? await this.#full(r, read) : null;
                return { name: d.name, state: problem ? 'refused' : 'ok', problem, checkedAt, releases, ...boot, program: { bytes, version: r.version, channel: r.channel, size: bytes.length, sha256: r.sha256, models: d.models, source: source.id, name: source.name || d.name, full } };
            } catch (error) { problem ||= String(error.message).slice(0, 120); }
        }
        return { name: d.name, state: 'refused', problem, checkedAt, releases, ...boot };
    }

    /* The picture of the boot button the descriptor names, read as the descriptor is (same fetch, same trust): the right size, its
       type by its bytes and the one its name says; else none and a reason for the page. Never run, never svg. */
    async #boot(d, read) {
        if (d.bootProblem) return { bootProblem: d.bootProblem };
        if (!d.bootImage) return {};
        try {
            const bytes = await read(d.bootImage, MAX_BOOT);
            const type = pictureType(bytes);
            if (!type || type !== BOOT_TYPES[d.bootImage.split('.').pop().toLowerCase()]) return { bootProblem: 'the boot picture is not a png, webp or jpg of its name' };
            return { boot: { bytes, type } };
        } catch (error) { return { bootProblem: /too large/.test(String(error.message)) ? 'the boot picture is over 300 KB' : 'the boot picture is not in the repository' }; }
    }

    /* A release's full image, whole or none: a full image that fails never takes the program with it. */
    async #full(r, read) {
        const f = r.full;
        try {
            const bytes = f.where === 'path' ? await read(f.file, MAX_FULL) : await this.#download(f.file, { ...f, version: r.version });
            if (bytes.length !== f.size || sha(bytes) !== f.sha256 || bytes[0] !== 0xe9) return null;
            const said = imageVersion(bytes.subarray(APP_AT));
            return said && said !== r.version ? null : bytes;
        } catch { return null; }
    }

    /* An image at an https address: its size is the one said, redirects only to https, a time limit; kept once checked. */
    async #download(file, r) {
        const cached = `${this.#dir}/cache/${r.sha256}.bin`;
        try { const b = readFileSync(cached); if (b.length === r.size && sha(b) === r.sha256) return b; } catch { /* not kept yet */ }
        const answer = await this.#fetch(file, { signal: AbortSignal.timeout(this.#timeout), redirect: 'follow' });
        if (!answer.ok || !String(answer.url || file).startsWith('https://')) throw new Error(`${r.version}: not downloaded`);
        const parts = []; let total = 0;
        for await (const piece of answer.body) { total += piece.length; if (total > r.size) throw new Error(`${r.version}: more than its size`); parts.push(piece); }
        const bytes = Buffer.concat(parts);
        try { mkdirSync(`${this.#dir}/cache`, { recursive: true }); writeFileSync(`${cached}.part`, bytes); renameSync(`${cached}.part`, cached); } catch { /* kept or not, it is whole */ }
        return bytes;
    }
}
