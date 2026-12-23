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
   line in the page, never an alert and never in the way of another. */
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
const APP_AT = 0x20000;                 /* where the program starts in it (ota_0 of Gambeli's partitions.csv) */
const MAX_SOURCES = 8;
const MAX_RELEASES = 200;
const TRIES = 3;                    /* releases tried, newest first, until one is whole */
const EVERY_MS = 6 * 3600_000;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const BRANCH = /^[0-9A-Za-z][0-9A-Za-z._/-]*$/;
const REPO_PATH = /^[0-9A-Za-z_][0-9A-Za-z_./-]*$/;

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
export function flashImageFrom(sources, readLocal, model = DEFAULT_MODEL) {
    try { const got = sources?.fullImage?.(model); if (got?.bytes?.length) return got; } catch { /* the folder, then */ }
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
    return { name, models, releases };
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
    }

    /* The list: the default (unless the owner took it away), those the owner added, the folder of this server if it has a program. */
    #store() { const v = this.#file.get(); return { added: Array.isArray(v?.added) ? v.added : [], removedDefault: v?.removedDefault === true, defaultFollow: sourceFollow(v?.defaultFollow) ?? '' }; }
    #all() {
        const s = this.#store(); const out = [];
        if (!s.removedDefault) out.push({ id: GAMBELI_ID, url: this.#url, builtin: true, follow: s.defaultFollow });
        for (const a of s.added) out.push({ id: a.id, url: a.url, builtin: false, follow: sourceFollow(a.follow) ?? '' });
        return out;
    }
    list() {
        const rows = this.#all().map((s) => {
            const st = this.#state.get(s.id) ?? { state: 'waiting' };
            const name = st.name ?? (s.builtin ? 'Gambeli' : String(s.url).replace(/\/+$/, '').replace(/\.git$/, '').split('/').pop());
            return { id: s.id, name, url: s.url, builtin: s.builtin, follow: s.follow, state: st.state, version: st.program?.version ?? '', problem: st.problem ?? '', missing: st.missing ?? '', checkedAt: st.checkedAt ?? null };
        });
        const folder = this.#local?.();
        if (folder) rows.push({ id: 'local', name: 'Local folder', url: '', builtin: false, follow: '', local: true, state: 'ok', version: folder.version, problem: '', checkedAt: null });
        return rows;
    }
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

    /* The merged image for a cable flash, of the newest program that has one (same choice as best(): channel, followed version). */
    fullImage(model = DEFAULT_MODEL) {
        let best = null;
        for (const s of this.#all()) {
            const p = this.#state.get(s.id)?.program;
            if (p?.full && p.models.includes(model) && (!best || compareVersions(p.version, best.version) > 0)) best = p;
        }
        return best ? { bytes: best.full, version: best.version, name: best.name, source: best.source } : null;
    }

    /* THE OWNER'S GESTURE: add (confirmed in the page, after its warning) or remove; both noted in What happened. */
    async add(url, { confirm = false, by = '', follow = '' } = {}) {
        if (confirm !== true) throw new Refusal(400, 'Confirm first: this program will run on your voice boxes.');
        const address = sourceAddress(url, { local: this.#localOk });
        if (!address) throw new Refusal(400, 'An https address of a git repository, please.');
        const ref = sourceFollow(follow);
        if (ref === null) throw new Refusal(400, BAD_FOLLOW);
        const s = this.#store();
        const key = address.replace(/\/+$/, '').toLowerCase();
        const same = (u) => String(u).replace(/\/+$/, '').toLowerCase() === key;
        /* The same repository may be listed again for another branch or version: a duplicate is the same address AND the same « follow ». */
        if (s.added.some((a) => same(a.url) && (sourceFollow(a.follow) ?? '') === ref)) throw new Refusal(409, 'Already in the list.');
        if (same(this.#url)) {
            if (s.removedDefault) {
                this.#file.set({ ...s, removedDefault: false, defaultFollow: ref });
                this.#state.delete(GAMBELI_ID);
                this.#said(`Box program source added: ${address}${ref ? ` (follows ${ref})` : ''}${by ? ` (by ${by})` : ''}`);
                void this.refresh();
                return this.list();
            }
            if (s.defaultFollow === ref) throw new Refusal(409, 'Already in the list.');
        }
        if (this.sourceCount() >= MAX_SOURCES) throw new Refusal(409, `${MAX_SOURCES} sources at most.`);
        this.#file.set({ ...s, added: [...s.added, { id: sha(Buffer.from(ref ? `${key}\n${ref}` : key)).slice(0, 10), url: address, ...(ref ? { follow: ref } : {}), at: new Date(this.#now()).toISOString() }] });
        this.#said(`Box program source added: ${address}${ref ? ` (follows ${ref})` : ''}${by ? ` (by ${by})` : ''}`);
        void this.refresh();
        return this.list();
    }
    /* What a source follows, changed: the same gesture as adding one (confirmed, noted), read again at once. */
    follow(id, follow, { confirm = false, by = '' } = {}) {
        const ref = sourceFollow(follow);
        if (ref === null) throw new Refusal(400, BAD_FOLLOW);
        const s = this.#store();
        const at = id === GAMBELI_ID && !s.removedDefault ? { url: this.#url } : s.added.find((a) => a.id === id);
        if (!at) throw new Refusal(404, 'No such source.');
        if (confirm !== true) throw new Refusal(400, 'Confirm first: this program will run on your voice boxes.');
        const norm = (u) => String(u).replace(/\/+$/, '').toLowerCase();
        if (this.#all().some((o) => o.id !== id && norm(o.url) === norm(at.url) && (o.follow ?? '') === ref)) throw new Refusal(409, 'Already in the list.');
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
        const url = id === GAMBELI_ID ? this.#url : s.added.find((a) => a.id === id)?.url;
        this.#state.delete(id);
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
        const keep = (state, problem) => ({ name: before?.name, program: before?.program, state, problem, checkedAt });
        const at = `${this.#dir}/${sha(Buffer.from(source.url)).slice(0, 16)}`;
        const follow = source.follow ?? ''; const kind = followKind(follow);
        const place = kind === 'branch' ? `refs/heads/${follow}` : 'HEAD';
        try {
            mkdirSync(at, { recursive: true });
            if (!existsSync(`${at}/HEAD`)) await this.#git(['init', '--bare', '-q', at], { allow: this.#allow, timeoutMs: this.#timeout });
            await this.#git([`--git-dir=${at}`, '-c', 'core.hooksPath=/dev/null', 'fetch', '-q', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', source.url, place], { allow: this.#allow, timeoutMs: this.#timeout });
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
        const channel = kind === 'channel' ? follow : this.#channel();
        const wanted = channel === 'stable' ? ['stable'] : ['stable', 'beta'];
        const candidates = d.releases.filter((r) => (kind === 'version' ? r.version === follow : wanted.includes(r.channel))).sort((a, b) => compareVersions(b.version, a.version)).slice(0, TRIES);
        if (!candidates.length) return kind === 'version' ? { name: d.name, state: 'none', problem: `no version ${follow}`, missing: 'version', checkedAt } : { name: d.name, state: 'none', problem: '', checkedAt };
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
                return { name: d.name, state: problem ? 'refused' : 'ok', problem, checkedAt, program: { bytes, version: r.version, size: bytes.length, sha256: r.sha256, models: d.models, source: source.id, name: d.name, full } };
            } catch (error) { problem ||= String(error.message).slice(0, 120); }
        }
        return { name: d.name, state: 'refused', problem, checkedAt };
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
