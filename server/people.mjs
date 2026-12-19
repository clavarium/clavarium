/* WHO IS AN ADMINISTRATOR, WHO A MEMBER (24-11, #419).
 *
 * BEFORE ANY MEMBER (no file): every account that may sign in (operators.mjs) is an ADMINISTRATOR, as every account
 * was before this file existed -- an update changes nothing for the accounts already there.
 *
 * THE FIRST MEMBER writes the file, and from then on BOTH lists are written out: the administrators by name (every
 * account there was then, but the new member) and the members. An account in neither -- added outside the page,
 * or between two steps -- is a MEMBER: nothing is ever given by default (audit 24-11).
 *
 * Two rules on top, never broken:
 *   - ONE ACCOUNT, AN ADMINISTRATOR: when only one account exists (enabled or not: a member must never become the
 *     only one by having the others locked out), it is an administrator, whatever was written;
 *   - THE LAST ADMINISTRATOR stays one: it cannot be made a member (nor, in operators.mjs, disabled, removed or
 *     locked out after failed sign-ins).
 *
 * KEPT where nothing half-written is ever read: written to a new file renamed over the old one, the good one before
 * it kept as `.bak`. Both unreadable: the lists last read stay in use; at a start with none, the accounts the
 * server was installed with (`install`, its --operators) are the administrators and every other one a member --
 * never everybody locked out, never a member made an administrator. It is said, loudly.
 */
import { readFileSync, writeFileSync, renameSync, existsSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { Refusal } from './conversations.mjs';

const GROUP = /^[a-z][a-z0-9-]{0,31}$/;
/* A member's room, as kept: { mb, diskGb, cpus }, whole numbers; none without memory. */
const cleanQuota = (v) => {
    const n = (x) => (Number.isInteger(x) && x >= 0 ? x : 0);
    const q = typeof v === 'number' ? { mb: n(v), diskGb: 0, cpus: 0 } : v && typeof v === 'object' ? { mb: n(v.mb), diskGb: n(v.diskGb), cpus: n(v.cpus) } : null;
    return q && q.mb > 0 ? q : null;
};

export const ROLES = Object.freeze(['admin', 'member']);
/* What deploy/updater.mjs looks for in a release before going back to it: it reads these lists (#419). */
export const PEOPLE_LISTS = 1;
const low = (e) => String(e ?? '').trim().toLowerCase();

/* A MEMBER'S ROOM (#419), one rule wherever it is counted (a new conversation, a resize, a conversation given to it):
   a memory of 0 is no room at all; a disk or cores of 0, no limit of their own. `used`: what it holds already, the
   conversation counted left out. Null when it fits; else { none } or what goes past it. */
export function roomOver(quota, used, want) {
    if (!(Number(quota?.mb) > 0)) return { none: true };
    for (const [k, what, unit] of [['mb', 'memory', 'MB'], ['diskGb', 'disk', 'GB'], ['cpus', 'cores', '']]) {
        if (quota[k] > 0 && Number(used[k] ?? 0) + Number(want[k] ?? 0) > quota[k]) return { k, what, unit, left: quota[k] - Number(used[k] ?? 0), of: quota[k], want: Number(want[k] ?? 0) };
    }
    return null;
}

const KEYS = [['mb', 'memory', 'MB'], ['diskGb', 'disk', 'GB'], ['cpus', 'cores', '']];
/* WHAT IS PAST A ROOM (#509: a room lowered, or its whole work folders counted now): each part used beyond what was
   given, for the pages -- [{ k, what, unit, used, of }]; none without a room. */
export function overRoom(quota, used) {
    if (!(Number(quota?.mb) > 0)) return [];
    return KEYS.filter(([k]) => quota[k] > 0 && Number(used?.[k] ?? 0) > quota[k]).map(([k, what, unit]) => ({ k, what, unit, used: Number(used[k]), of: quota[k] }));
}
/* A THING OF A MEMBER'S CHANGED, from `was` to `want` ({ mb, diskGb, cpus }), the others of its own taking `others`:
   refused only when something GROWS -- and then when it does not fit, or when the member is past its room already
   (`past`: nothing grows until it is back under). Smaller, or the same, always passes: past its room, it keeps
   working. A new thing: `was` all zero. No room at all: only smaller. */
export function growOver(quota, others, was, want) {
    const grows = KEYS.some(([k]) => Number(want?.[k] ?? 0) > Number(was?.[k] ?? 0));
    if (!grows) return null;
    if (!(Number(quota?.mb) > 0)) return { none: true };
    const now = Object.fromEntries(KEYS.map(([k]) => [k, Number(others?.[k] ?? 0) + Number(was?.[k] ?? 0)]));
    const past = overRoom(quota, now)[0];
    if (past) return { k: past.k, what: past.what, unit: past.unit, left: past.of - past.used, of: past.of, used: past.used, want: Number(want[past.k] ?? 0), past: true };
    return roomOver(quota, others, want);
}
/* Its refusal, in words. */
export function roomRefusal(over) {
    const u = over.unit ? ` ${over.unit}` : '';
    if (over.past) return `You are past your room: ${over.used}${u} of ${over.what} used of your ${over.of}${u}. Nothing can grow until you are back under it: make something smaller, or ask an administrator for more.`;
    return `Not enough ${over.what} left: ${Math.max(0, over.left)}${u} of your ${over.of}${u}, this needs ${over.want}${u}.`;
}
/* What a member's own conversations take together: memory, cores, and disk -- its machine's and its kept work
   folder's WHOLE size (`workGb`, conversations.mjs). */
export function roomUsed(list, workGb = () => 0) {
    return list.reduce((n, c) => ({ mb: n.mb + (c.memoryMb ?? 0), diskGb: n.diskGb + (c.diskGb ?? 0) + (workGb(c) ?? 0), cpus: n.cpus + (c.cpus ?? 1) }), { mb: 0, diskGb: 0, cpus: 0 });
}

export class People {
    #path; #lists = null; #damaged = false; #accounts; #tell; #install; #changed = () => {};
    /* `accounts()`: every account there is, enabled or not ([{ email, enabled }], operators.mjs).
       `install`: the accounts the server was started with (--operators), the administrators of last resort. */
    #leaving;
    /* `leaving()`: the accounts being disabled or removed right now (operators.mjs), already not counted. */
    constructor({ path, accounts = () => [], tell = () => {}, install = [], leaving = () => [] }) {
        this.#path = path; this.#accounts = accounts; this.#tell = tell; this.#install = install.map(low); this.#leaving = leaving;
        mkdirSync(dirname(path), { recursive: true });
        this.#load();
    }
    /* Told when a role changes: the terminals of whoever lost something end at once (bridge.recheck). */
    useChanged(fn) { this.#changed = fn; }
    changed() { try { this.#changed(); } catch { /* the minute's recheck sees it */ } }

    #read(file) {
        const data = JSON.parse(readFileSync(file, 'utf8'));
        if (!data || !Array.isArray(data.admins) || !Array.isArray(data.members)) throw new Error('not a roles file');
        const quotas = {};
        for (const [k, v] of Object.entries(data.quotas && typeof data.quotas === 'object' ? data.quotas : {})) { const q = cleanQuota(v); if (q) quotas[low(k)] = q; }
        const groups = {};
        for (const [g, people] of Object.entries(data.groups && typeof data.groups === 'object' ? data.groups : {})) if (GROUP.test(g) && Array.isArray(people)) groups[g] = [...new Set(people.map(low))];
        const noProposals = Array.isArray(data.noProposals) ? [...new Set(data.noProposals.filter((x) => typeof x === 'string').map(low))] : [];
        return { admins: [...new Set(data.admins.map(low))], members: [...new Set(data.members.map(low))], quotas, groups, ...(noProposals.length ? { noProposals } : {}) };
    }
    #load() {
        if (!existsSync(this.#path) && !existsSync(`${this.#path}.bak`)) { this.#lists = null; return; }
        for (const file of [this.#path, `${this.#path}.bak`]) {
            try { this.#lists = this.#read(file); this.#damaged = false; return; } catch { /* the next one */ }
        }
        this.#damaged = true;
        this.#tell('The file of who is an administrator cannot be read', `${this.#path}: until it is repaired, the accounts this server was installed with are its administrators, every other one a member.`);
    }
    #save() {
        const tmp = `${this.#path}.new`;
        const { quotas, groups, ...lists } = this.#lists;
        /* No room given to anyone, no group: the file as before it existed (going back reads it the same). */
        writeFileSync(tmp, `${JSON.stringify({ ...lists, ...(quotas && Object.keys(quotas).length ? { quotas } : {}), ...(groups && Object.keys(groups).length ? { groups } : {}) }, null, 1)}\n`, { mode: 0o600 });
        if (existsSync(this.#path)) { try { this.#read(this.#path); copyFileSync(this.#path, `${this.#path}.bak`); } catch { /* the old one was bad: no copy of it */ } }
        renameSync(tmp, this.#path);
        this.#damaged = false;
    }

    #all() { return (this.#accounts() ?? []).map((a) => ({ email: low(a.email), enabled: a.enabled !== false })); }

    /* 'admin' or 'member'. */
    roleOf(email) {
        const e = low(email);
        if (this.#all().length <= 1) return 'admin';
        if (this.#damaged) return this.#install.includes(e) ? 'admin' : 'member';
        if (this.#lists === null) return 'admin';
        return this.#lists.admins.includes(e) && !this.#lists.members.includes(e) ? 'admin' : 'member';
    }
    /* Every address the lists name, administrators and members (none before the first member): an account the host
       has not listed yet at a start is still known by them (ownership.mjs, its import). */
    known() { return this.#lists ? [...new Set([...this.#lists.admins, ...this.#lists.members])] : []; }
    /* The enabled administrators. */
    admins() { const out = new Set([...this.#leaving()].map(low)); return this.#all().filter((a) => a.enabled && !out.has(a.email) && this.roleOf(a.email) === 'admin').map((a) => a.email); }
    /* Whether taking `email` out of the administrators (made a member, disabled, removed, locked out) leaves none. */
    isLastAdmin(email) {
        const e = low(email);
        const admins = this.admins();
        return admins.length <= 1 && (admins.length === 0 || admins[0] === e);
    }

    /* The lists written out at the first member: every account there is now an administrator, as it was. */
    #seed() { if (this.#lists === null) this.#lists = { admins: this.#all().map((a) => a.email), members: [], quotas: {}, groups: {} }; this.#lists.quotas ??= {}; this.#lists.groups ??= {}; }
    /* GROUPS OF PEOPLE (#431 step 3): a name and its people; what is given to a group (grants.mjs, `group:<name>`) is
       each of theirs. Kept with the roles. */
    groups() { return Object.entries(this.#lists?.groups ?? {}).map(([name, people]) => ({ name, people: [...people] })).sort((a, b) => a.name.localeCompare(b.name)); }
    groupsOf(email) { const e = low(email); return Object.entries(this.#lists?.groups ?? {}).filter(([, people]) => people.includes(e)).map(([name]) => name); }
    setGroup(name, people) {
        if (this.#damaged) throw new Refusal(409, 'The file of the roles cannot be read: repair it first.');
        if (typeof name !== 'string' || !GROUP.test(name)) throw new Refusal(400, 'A group\'s name is 1 to 32 lower-case letters, digits or hyphens; it starts with a letter.');
        if (!Array.isArray(people) || people.length > 200) throw new Refusal(400, 'A group\'s people are a list of accounts.');
        const here = new Set(this.#all().map((a) => a.email));
        const list = [...new Set(people.map(low))];
        /* An empty name is no account either (test-c 29-11: `find` returned '' and let it through). */
        const unknown = list.findIndex((e) => !e || !here.has(e));
        if (unknown >= 0) throw new Refusal(404, `No such account: ${list[unknown] || '(empty)'}.`);
        this.#seed(); this.#lists.groups[name] = list; this.#save(); this.changed();
        return this.groups();
    }
    removeGroup(name) {
        if (this.#damaged) throw new Refusal(409, 'The file of the roles cannot be read: repair it first.');
        if (!this.#lists?.groups?.[name]) throw new Refusal(404, 'No such group.');
        delete this.#lists.groups[name]; this.#save(); this.changed();
        return this.groups();
    }
    /* A MEMBER'S OWN CONVERSATIONS (29-11): what all of them may take together -- memory (MB), disk (GB), cores --
       set by an administrator. A memory of 0: it makes none; a disk or cores of 0: not counted. */
    /* AI PROPOSALS (#618): on unless an administrator turned them off for this member -- its conversations' AIs then
       propose nothing (proposals.mjs). */
    proposalsOn(email) { return !(this.#lists?.noProposals ?? []).includes(low(email)); }
    setProposals(email, on) {
        const e = low(email);
        if (this.#damaged) throw new Refusal(409, 'The file of the roles cannot be read: repair it first.');
        if (this.roleOf(e) !== 'member') throw new Refusal(409, 'AI proposals are turned off for a member only: an administrator decides them anyway.');
        if (typeof on !== 'boolean') throw new Refusal(400, 'Say on: true or false.');
        this.#seed(); const off = new Set(this.#lists.noProposals ?? []); if (on) off.delete(e); else off.add(e);
        if (off.size) this.#lists.noProposals = [...off].sort(); else delete this.#lists.noProposals;
        this.#save();
        return this.proposalsOn(e);
    }
    quotaOf(email) { const q = this.#lists?.quotas?.[low(email)]; return q ? { ...q } : { mb: 0, diskGb: 0, cpus: 0 }; }
    setQuota(email, given) {
        const e = low(email);
        if (this.#damaged) throw new Refusal(409, 'The file of the roles cannot be read: repair it first.');
        if (this.roleOf(e) !== 'member') throw new Refusal(409, 'Only a member is given room of its own: an administrator makes what it wants.');
        const q = { mb: Number(given?.mb ?? 0), diskGb: Number(given?.diskGb ?? 0), cpus: Number(given?.cpus ?? 0) };
        if (!Number.isInteger(q.mb) || q.mb < 0 || q.mb > 262144) throw new Refusal(400, 'Its memory is 0 (makes none) to 262144 MB.');
        if (!Number.isInteger(q.diskGb) || q.diskGb < 0 || q.diskGb > 10000) throw new Refusal(400, 'Its disk is 0 to 10000 GB.');
        if (!Number.isInteger(q.cpus) || q.cpus < 0 || q.cpus > 256) throw new Refusal(400, 'Its cores are 0 to 256.');
        this.#seed(); if (q.mb === 0) delete this.#lists.quotas[e]; else this.#lists.quotas[e] = q; this.#save();
        return this.quotaOf(e);
    }
    #put(e, role) {
        this.#lists.admins = this.#lists.admins.filter((x) => x !== e);
        this.#lists.members = this.#lists.members.filter((x) => x !== e);
        (role === 'admin' ? this.#lists.admins : this.#lists.members).push(e);
    }

    setRole(email, role) {
        const e = low(email);
        if (!ROLES.includes(role)) throw new Refusal(400, 'A role is admin or member.');
        if (!this.#all().some((a) => a.email === e)) throw new Refusal(404, 'No such account.');
        if (this.#damaged) throw new Refusal(503, 'The file of who is an administrator cannot be read: repair it first.');
        if (role === this.roleOf(e)) return this.list();
        if (role === 'member' && this.isLastAdmin(e)) throw new Refusal(409, 'The last administrator cannot be made a member.');
        this.#seed(); this.#put(e, role); this.#save();
        this.changed();
        return this.list();
    }
    /* An account ABOUT TO BE added, its role said first: never an administrator for a moment by mistake, and an
       account removed then added again does not come back as it was. */
    /* Returns what puts it back as it was, when the account could not be added after all (audit 13): no file left
       where there was none -- an owner without members keeps everything as before. */
    adding(email, role) {
        const e = low(email);
        if (!ROLES.includes(role) || this.#damaged) return () => {};
        if (this.#lists === null && role === 'admin') return () => {};
        const before = this.#lists === null ? null : { admins: [...this.#lists.admins], members: [...this.#lists.members], quotas: { ...(this.#lists.quotas ?? {}) }, groups: structuredClone(this.#lists.groups ?? {}) };
        this.#seed(); this.#put(e, role); this.#save();
        return () => {
            if (before === null) { this.#lists = null; rmSync(this.#path, { force: true }); rmSync(`${this.#path}.bak`, { force: true }); return; }
            this.#lists = before; this.#save();
        };
    }
    /* An account removed: its role forgotten with it. */
    removed(email) {
        const e = low(email);
        if (this.#lists === null || this.#damaged) return;
        this.#lists.admins = this.#lists.admins.filter((x) => x !== e);
        this.#lists.members = this.#lists.members.filter((x) => x !== e);
        if (this.#lists.quotas) delete this.#lists.quotas[e];
        for (const g of Object.values(this.#lists.groups ?? {})) { const i = g.indexOf(e); if (i >= 0) g.splice(i, 1); }
        this.#save();
    }
    /* Accounts gone outside the page (the host program): their roles forgotten. Returns the addresses forgotten. */
    prune() {
        if (this.#lists === null || this.#damaged) return [];
        const here = new Set(this.#all().map((a) => a.email));
        if (here.size === 0) return [];
        const gone = [...this.#lists.admins, ...this.#lists.members].filter((e) => !here.has(e));
        if (!gone.length) return [];
        this.#lists.admins = this.#lists.admins.filter((e) => here.has(e)); this.#lists.members = this.#lists.members.filter((e) => here.has(e));
        for (const e of gone) if (this.#lists.quotas) delete this.#lists.quotas[e];
        for (const g of Object.values(this.#lists.groups ?? {})) for (const e of gone) { const i = g.indexOf(e); if (i >= 0) g.splice(i, 1); }
        this.#save();
        return gone;
    }
    /* The role a new account gets when none is said: a member (24-11, its owner's choice); an administrator is ticked. */
    defaultRole() { return 'member'; }
    list() { return this.#all().map((a) => ({ ...a, role: this.roleOf(a.email), ...(this.roleOf(a.email) === 'member' ? { quota: this.quotaOf(a.email), proposals: this.proposalsOn(a.email) } : {}) })); }
}
