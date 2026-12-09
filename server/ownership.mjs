/* OWNER AND GROUP, ONE MECHANISM FOR EVERY ASSET (#431, 08-12, step 1 of the transverse access).
 *
 * Every asset ("conversation:a", "folder:reports", "secret:MODEL_KEY"...) has:
 *   - an OWNER: a person, or none -- none means the ADMINISTRATORS (what an administrator makes stays theirs, so it
 *     never changes hands if that administrator is one day made a member);
 *   - an ACCESS GROUP: one group of people, its level being its line in the one table of rights (grants.mjs);
 *   - ENTRIES BESIDES: other lines of that table, for a person or another group (as POSIX named user:/group:).
 * Owner and access group are kept HERE, in one registry keyed by the asset's id, and nowhere else is read for them.
 * Every level -- the access group's, the entries' -- lives only in grants.mjs. The owner's rights are never a line
 * there: being its owner is enough.
 *
 *      may(person, asset, letter)          the one decision, in this order:
 *        1. an administrator: yes, always -- looked at first, so that nothing here can ever lock one out;
 *        2. its owner: yes, every letter its type takes;
 *        3. else the union of the person's own line and its groups' lines (not the first that matches);
 *        4. else no. Unknown type, a thing that does not exist, a malformed person or letter, a damaged
 *           registry: no (an administrator still has everything).
 * RIGHTS ONLY ADD: there is no deny line. Taking access away is taking a line away, or a person out of a group.
 * Three deliberate differences from POSIX: a union, not the first entry that matches; the owner always has
 * everything (no owner bits); "w" brings "r" where the type reads (a Clavarium rule).
 *
 * EACH TYPE DECLARES ITSELF ONCE (declare(), about ten lines: assettypes.mjs): how its things are found, its
 * letters and its levels by name ({ id, label, letters }), its quota for an owner, what is done again after any
 * change (`reconcile`: a folder written down on a conversation, a key taken off a machine), and what it is
 * attached to (who reaches it through a conversation).
 *
 * THE OLD FIELDS (`owner`, `accessGroup` written on a conversation, a folder, a key, before this file) are copied
 * here once, at the first start (a version stamp; a second run changes nothing), then only WRITTEN -- kept in step
 * so that going back to the release before still reads them -- and never read again. Only when the registry could
 * not be written at all does the server stay on them, as before (it never fails open). A registry written once
 * then unreadable is DAMAGED: members are refused, administrators keep everything, it is said loudly.
 *
 * A line is stamped with its thing's creation time: a thing removed and made again under the same name is never
 * taken for the old one. Each change to one asset waits for the one before (a queue per asset): validated,
 * written once, reconciled, then said in What happened.
 *
 * KEPT where nothing half-written is ever read, as people.json: a new file renamed over the old one, the good one
 * kept as `.bak`.
 */
import { readFileSync, writeFileSync, renameSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Refusal } from './conversations.mjs';

export const OWNERSHIP_VERSION = 1;
const GROUP = /^[a-z][a-z0-9-]{0,31}$/;
const EMAIL = /^[a-z0-9._+-]{1,64}@([a-z0-9-]{1,63}\.)+[a-z]{2,24}$/;
const ORDER = 'rwxm';
const low = (e) => String(e ?? '').trim().toLowerCase();
/* "type:name", split at the FIRST colon only; '' when it is not one. */
const split = (asset) => { const s = String(asset ?? ''); const i = s.indexOf(':'); return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : ['', '']; };
const ordered = (letters) => [...ORDER].filter((r) => String(letters ?? '').includes(r)).join('');

export class Ownership {
    #path; #grants; #people; #accounts; #tell; #events;
    #types = new Map(); #lines = {}; #imported = new Set();
    /* 'legacy' (no registry yet, or it could not be written: the old fields are read), 'registry', 'damaged'. */
    #mode = 'legacy';
    #queues = new Map();
    #changed = () => {};

    /* `path`: where the registry is kept (none: in memory, for tests). `grants`: the one table. `people`: roles and
       groups (people.mjs); none: nobody is a member, every account an administrator, as before members existed.
       `accounts()`: the accounts there are ([{ email }]). `events`: What happened (events.mjs). */
    constructor({ path, grants, people = null, accounts = () => [], tell = () => {}, events = null } = {}) {
        this.#path = path; this.#grants = grants; this.#people = people; this.#accounts = accounts; this.#tell = tell; this.#events = events;
        if (path) { mkdirSync(dirname(path), { recursive: true }); this.#load(); }
    }
    /* Told after any change of access: the terminals of whoever lost something end at once (bridge.recheck). */
    useChanged(fn) { this.#changed = fn; }
    useEvents(events) { this.#events = events; }
    get mode() { return this.#mode; }

    /* ---------- the types ---------- */

    /* spec: { name: RegExp, letters, levels: [{ id, label, word, letters }], group (an access group's default level),
       find(name), all(), nameOf?(thing), stamp?(thing), stored?(thing) -> { owner, group }, mirror?(name, field, value),
       missing, route?, only?(thing) -> refusal words or '', quota?(name, owner, thing) (throws 409),
       reconcile?(name) (async), attachedTo?(name) -> [{ conversation, level }], attach?: { [level id]: letter } } */
    declare(type, spec) {
        if (!/^[a-z]{2,16}$/.test(type)) throw new Error(`not a type: ${type}`);
        for (const k of ['name', 'letters', 'levels', 'find', 'all']) if (spec[k] === undefined) throw new Error(`type ${type}: ${k} missing`);
        for (const l of spec.levels) if ([...l.letters].some((r) => !spec.letters.includes(r))) throw new Error(`type ${type}: level ${l.id} takes letters it does not have`);
        if (!spec.levels.some((l) => l.id === 'none' && l.letters === '')) throw new Error(`type ${type}: a level "none" is needed`);
        this.#types.set(type, { stamp: () => undefined, nameOf: (t) => t.name, missing: 'No such thing.', group: spec.levels.find((l) => l.letters)?.id, ...spec });
        return this;
    }
    type(type) { return this.#types.get(type); }
    types() { return [...this.#types.keys()]; }
    /* The type an old route names ('conversations', 'resources', 'secrets'), or its own name. */
    typeOfRoute(word) { if (this.#types.has(word)) return word; for (const [t, s] of this.#types) if (s.route === word) return t; return undefined; }
    /* The asset's id, checked against its type's grammar (one name, one asset), or ''. */
    assetOf(type, name) { const spec = this.#types.get(type); return spec && typeof name === 'string' && spec.name.test(name) ? `${type}:${name}` : ''; }
    /* A level by its name, for a type; undefined when it has none of that name. */
    level(type, id) { return this.#types.get(type)?.levels.find((l) => l.id === id); }
    /* The level whose letters are these exactly ('' is "none"); undefined when none says them. */
    levelOfLetters(type, letters) { const o = ordered(letters); return this.#types.get(type)?.levels.find((l) => ordered(l.letters) === o); }

    /* ---------- the registry ---------- */

    #read(file) {
        const data = JSON.parse(readFileSync(file, 'utf8'));
        if (!data || typeof data !== 'object' || !Number.isInteger(data.version) || data.version < 1 || typeof data.assets !== 'object' || data.assets === null || !Array.isArray(data.imported)) throw new Error('not an ownership file');
        const lines = {};
        for (const [asset, l] of Object.entries(data.assets)) {
            if (!l || typeof l !== 'object' || !split(asset)[0]) continue;
            const line = { ...(typeof l.owner === 'string' && EMAIL.test(low(l.owner)) ? { owner: low(l.owner) } : {}), ...(typeof l.group === 'string' && GROUP.test(l.group) ? { group: l.group } : {}), ...(typeof l.since === 'string' ? { since: l.since } : {}), ...(l.archived === true ? { archived: true } : {}), ...(typeof l.limit === 'string' && /^r?w?x?$/.test(l.limit) ? { limit: l.limit } : {}), ...(l.archived === true && typeof l.groupRights === 'string' && /^r?w?x?$/.test(l.groupRights) ? { groupRights: l.groupRights } : {}) };
            if (line.owner || line.group || line.archived) lines[asset] = line;
        }
        return { lines, imported: new Set(data.imported.filter((t) => typeof t === 'string')) };
    }
    #load() {
        if (!existsSync(this.#path) && !existsSync(`${this.#path}.bak`)) return;
        for (const file of [this.#path, `${this.#path}.bak`]) {
            try { const { lines, imported } = this.#read(file); this.#lines = lines; this.#imported = imported; this.#mode = 'registry'; return; } catch { /* the next one */ }
        }
        this.#mode = 'damaged';
        this.#tell('The file of who owns what cannot be read', `${this.#path}: until it is repaired, members are refused everything; administrators keep all.`);
    }
    /* Written whole, or not at all (then nothing changed, and it throws). */
    #save(lines, imported) {
        if (this.#path) {
            const tmp = `${this.#path}.new`;
            writeFileSync(tmp, `${JSON.stringify({ version: OWNERSHIP_VERSION, imported: [...imported].sort(), assets: lines }, null, 1)}\n`, { mode: 0o600 });
            if (existsSync(this.#path)) { try { this.#read(this.#path); copyFileSync(this.#path, `${this.#path}.bak`); } catch { /* the old one was bad: no copy of it */ } }
            renameSync(tmp, this.#path);
        }
        this.#lines = lines; this.#imported = imported; this.#mode = 'registry';
    }
    #writable() {
        if (this.#mode === 'damaged') throw new Refusal(503, 'The file of who owns what cannot be read: repair it first.');
        if (this.#mode === 'legacy') throw new Refusal(503, 'Who owns what could not be written yet: try again in a moment.');
    }

    /* WHAT THE OLD FIELDS SAY OF A THING: its owner, its group, and for a conversation owned by a member the line
       its owner has in the table when it is narrower than everything (an administrator restricted it: before this
       registry, a conversation's chat and terminal came from that line alone) -- kept as a `limit`, never widened. */
    #legacyView(type, spec, thing, known) {
        const asset = `${type}:${spec.nameOf(thing)}`;
        const was = spec.stored?.(thing) ?? {};
        let owner = was.owner ? low(was.owner) : ''; let group = typeof was.group === 'string' ? was.group : '';
        const cleared = [];
        if (owner && (!EMAIL.test(owner) || (known.accounts.size && !known.accounts.has(owner)))) { cleared.push(`${asset}: owner ${owner}`); owner = ''; }
        if (group && (!GROUP.test(group) || !known.groups.has(group))) { cleared.push(`${asset}: group ${group}`); group = ''; }
        let limit;
        if (owner && spec.ownerLine && this.#people?.roleOf(owner) === 'member') {
            const line = ordered(this.#grants?.rightsOf(`person:${owner}`, asset) ?? '');
            if (line !== 'rwx') limit = line;
        }
        return { asset, owner, group, limit, cleared, stamp: spec.stamp(thing) };
    }
    #known() {
        /* Known: listed by the host now, or named by the roles (at a start, the host's list may not be read yet). */
        return { accounts: new Set([...(this.#accounts() ?? []).map((a) => low(a.email)), ...(this.#people?.known?.() ?? []).map(low)]),
            groups: this.#people ? new Set((this.#people.groups?.() ?? []).map((g) => g.name)) : new Set() };
    }
    /* AT EVERY START: the types never imported are taken in (a version stamp, the list of types done); for those
       already imported, the old fields are compared with the registry -- they are written in step, so a difference
       means an older release changed them (a going back, then forward again): the older release's change is taken
       in, said in the log. An owner or a group no longer there becomes none (said). Nothing is ever taken from the
       table. Failing to write: nothing changes, the old fields go on being read. Returns { taken, caught, cleared }. */
    importOnce() {
        const done = { taken: 0, caught: [], cleared: [] };
        if (this.#mode === 'damaged') return done;
        const known = this.#known();
        const lines = { ...this.#lines }; const imported = new Set(this.#imported); const fix = [];
        for (const [type, spec] of this.#types) {
            if (!spec.stored) { imported.add(type); continue; }
            const first = !imported.has(type);
            for (const thing of spec.all() ?? []) {
                const v = this.#legacyView(type, spec, thing, known);
                const line = lines[v.asset];
                const now = line && (line.since ?? undefined) === (v.stamp ?? undefined) ? line : {};
                const same = (now.owner ?? '') === v.owner && (now.group ?? '') === v.group && (now.limit ?? undefined) === v.limit;
                if (!first && same) continue;
                if (!first) done.caught.push(`${v.asset}: owner ${now.owner ?? 'none'} → ${v.owner || 'none'}, group ${now.group ?? 'none'} → ${v.group || 'none'}${v.limit !== now.limit ? `, owner's line ${v.limit ?? 'all'}` : ''}`);
                done.cleared.push(...v.cleared);
                if (v.cleared.length) fix.push([spec, spec.nameOf(thing), v]);
                if (!v.owner && !v.group) { delete lines[v.asset]; continue; }
                lines[v.asset] = { ...(v.owner ? { owner: v.owner } : {}), ...(v.group ? { group: v.group } : {}), ...(v.limit !== undefined ? { limit: v.limit } : {}), ...(v.stamp ? { since: v.stamp } : {}) };
                if (first) done.taken++;
            }
            imported.add(type);
        }
        const changed = done.taken || done.caught.length || done.cleared.length || imported.size !== this.#imported.size || this.#mode !== 'registry';
        if (!changed) return done;
        try { this.#save(lines, imported); } catch (error) {
            this.#tell('Who owns what could not be written', `${this.#path}: ${error.message}. Each thing's own owner and group are read meanwhile, as before.`);
            return { taken: 0, caught: [], cleared: [] };
        }
        /* An owner or group cleared: its old field too, so that it is not taken for an older release's change. */
        for (const [spec, name, v] of fix) for (const c of v.cleared) { try { spec.mirror?.(name, c.includes(': owner ') ? 'owner' : 'group', c.includes(': owner ') ? (v.owner || undefined) : (v.group || undefined)); } catch { /* said below */ } }
        if (done.caught.length) this.#tell('Changes made by an older release were taken in', done.caught.join('; '));
        if (done.cleared.length) this.#tell('Some owners or groups were no longer there', `Set to none while taking them in: ${done.cleared.join('; ')}.`);
        return done;
    }
    imported(type) { return this.#imported.has(type); }

    /* ---------- reading ---------- */

    /* The thing itself, or undefined (unknown type, a name its grammar refuses, none of that name). */
    thing(asset) {
        const [type, name] = split(asset); const spec = this.#types.get(type);
        if (!spec || !spec.name.test(name)) return undefined;
        return spec.find(name) ?? undefined;
    }
    /* { owner, group } (null each when none), or null when there is no such thing. */
    record(asset) {
        const [type] = split(asset); const spec = this.#types.get(type);
        const thing = this.thing(asset); if (!thing) return null;
        if (this.#mode === 'damaged') return { owner: null, group: null };
        if (this.#mode === 'legacy' || !this.#imported.has(type)) {
            const s = spec.stored?.(thing) ?? {};
            return { owner: s.owner ? low(s.owner) : null, group: typeof s.group === 'string' && s.group ? s.group : null };
        }
        const line = this.#lines[asset];
        if (!line || (line.since ?? undefined) !== (spec.stamp(thing) ?? undefined)) return { owner: null, group: null };
        return { owner: line.owner ?? null, group: line.group ?? null, ...(line.limit !== undefined ? { limit: line.limit } : {}) };
    }
    ownerOf(asset) { return this.record(asset)?.owner ?? null; }
    /* ITS OWNER, FOR A REFUSAL AT THE POINT OF USE (a key delivered, a terminal): as ownerOf, but with a damaged
       registry the thing's own old field is read -- a member's thing is then refused (may() says no to members),
       an administrators' one goes on working. Never used to give anything. */
    ownerAtUse(asset) {
        if (this.#mode !== 'damaged') return this.ownerOf(asset);
        const [type] = split(asset); const thing = this.thing(asset);
        const s = thing ? this.#types.get(type)?.stored?.(thing) : null;
        return s?.owner ? low(s.owner) : null;
    }
    groupOf(asset) { return this.record(asset)?.group ?? null; }
    owns(email, asset) { const o = this.ownerOf(asset); return Boolean(o) && o === low(email); }
    /* The names of a type's things this person owns. */
    ownedBy(email, type) {
        const spec = this.#types.get(type); const e = low(email); if (!spec || !e) return [];
        return (spec.all() ?? []).map((t) => spec.nameOf(t)).filter((n) => this.ownerOf(`${type}:${n}`) === e);
    }

    /* An administrator. Without the roles (no members yet), every account is one, as before members existed. */
    isAdmin(email) { return !this.#people || this.#people.roleOf(low(email)) === 'admin'; }
    /* Who a person is, for the table: itself and each of its groups (a group with nobody in it is nobody's). */
    subjectsOf(email) { const e = low(email); return EMAIL.test(e) ? [`person:${e}`, ...(this.#people?.groupsOf?.(e) ?? []).filter((g) => GROUP.test(g)).map((g) => `group:${g}`)] : []; }

    /* What a person has of an asset: the letters, in their one order ('' when nothing). */
    rightsOf(email, asset) {
        const [type] = split(asset); const spec = this.#types.get(type);
        if (!spec) return '';
        /* 1. THE ADMINISTRATOR FIRST: never refused anything here, whatever the registry says. */
        if (this.isAdmin(email)) return this.thing(asset) ? spec.letters : '';
        if (this.#mode === 'damaged') return '';
        const e = low(email);
        if (!EMAIL.test(e) || !this.thing(asset)) return '';
        /* 2. Its owner: all its type takes -- but a conversation whose owner's line was narrowed by an administrator
           (`limit`), or any conversation while the registry is not written yet (as before it), is read from the
           lines, as it always was. */
        const rec = this.record(asset);
        if (rec?.owner === e && !(spec.ownerLine && (rec.limit !== undefined || this.#mode === 'legacy'))) return spec.letters;
        /* 3. The union of its own line and its groups' lines. 4. Else nothing. */
        const got = this.subjectsOf(e).map((s) => this.#grants?.rightsOf(s, asset) ?? '').join('');
        return [...spec.letters].filter((r) => got.includes(r)).join('');
    }
    /* THE ONE DECISION. Default: no. */
    may(email, asset, letter) {
        const [type] = split(asset); const spec = this.#types.get(type);
        if (!spec || typeof letter !== 'string' || letter.length !== 1 || !spec.letters.includes(letter)) return false;
        if (this.isAdmin(email)) return Boolean(this.thing(asset));
        return this.rightsOf(email, asset).includes(letter);
    }

    /* WHO MAY CHANGE WHAT (coded and tested now; the routes stay the administrators' in step 1):
       chown: an administrator only; chgrp: an administrator, or its owner to a group it is in; entries: an
       administrator, or its owner -- only accounts and groups there are, only its type's levels. */
    mayChown(actor) { return this.isAdmin(actor); }
    mayChgrp(actor, asset, group) {
        if (this.isAdmin(actor)) return true;
        return this.#mode === 'registry' && this.owns(actor, asset) && (!group || (this.#people?.groupsOf?.(low(actor)) ?? []).includes(group));
    }
    mayEdit(actor, asset, subject, levelId) {
        const [type] = split(asset);
        if (!this.level(type, levelId) || !this.#subjectThere(subject)) return false;
        if (this.isAdmin(actor)) return true;
        return this.#mode === 'registry' && this.owns(actor, asset);
    }
    #subjectThere(subject) {
        const s = String(subject ?? '');
        if (s.startsWith('person:')) { const e = s.slice(7); return EMAIL.test(e) && (this.#accounts() ?? []).some((a) => low(a.email) === e); }
        if (s.startsWith('group:')) { const g = s.slice(6); return GROUP.test(g) && (this.#people?.groups?.() ?? []).some((x) => x.name === g); }
        return false;
    }

    /* ---------- indirect access ---------- */

    /* Who reaches a conversation, and how: its chat (r or w), its terminal (x) -- its owner, its groups, the people,
       devices and API keys given it. The administrators always; never listed. */
    reachOf(conversation) {
        const asset = `conversation:${conversation}`;
        const chat = []; const terminal = [];
        const add = (who, rights) => { if (/[rw]/.test(rights)) chat.push(who); if (rights.includes('x')) terminal.push(who); };
        const owner = this.ownerOf(asset);
        if (owner) add({ kind: 'owner', name: owner }, 'rwx');
        for (const g of this.#grants?.on(asset) ?? []) {
            const [kind, name] = split(g.subject);
            if (kind === 'person' && name === owner) continue;
            if (['person', 'group', 'pairing', 'apikey'].includes(kind)) add({ kind: kind === 'pairing' ? 'device' : kind, name }, g.rights);
        }
        return { chat, terminal };
    }
    /* The conversations a thing is attached to, each with who has its chat and who its terminal (the terminal reaches
       the files directly, and a key's value; the chat, through the assistant). */
    through(asset) {
        const [type, name] = split(asset); const spec = this.#types.get(type);
        if (!spec?.attachedTo || !this.thing(asset)) return [];
        return (spec.attachedTo(name) ?? []).map(({ conversation, level }) => ({ conversation, level, title: this.#types.get('conversation')?.find(conversation)?.title ?? null, ...this.reachOf(conversation) }));
    }
    /* WHAT ONE PERSON REACHES OF AN ASSET, AND WHY: directly (administrator, owner, its own line, a group's line),
       and through each conversation holding it -- by its terminal (the level it is attached at) or by its chat
       ("through the assistant"). The block, `?for=` and the audit read this. */
    effectiveAccess(email, asset) {
        const [type] = split(asset); const e = low(email);
        const why = [];
        if (!this.thing(asset)) return { direct: '', why, through: [] };
        if (this.isAdmin(e)) why.push({ kind: 'admin' });
        else if (this.#mode !== 'damaged') {
            if (this.owns(e, asset)) why.push({ kind: 'owner' });
            for (const s of this.subjectsOf(e)) { const r = this.#grants?.rightsOf(s, asset) ?? ''; if (r) why.push({ kind: s.startsWith('group:') ? 'group' : 'person', name: split(s)[1], level: this.levelOfLetters(type, r)?.id ?? r }); }
        }
        const via = [];
        for (const t of this.through(asset)) {
            const c = `conversation:${t.conversation}`;
            if (this.may(e, c, 'x')) via.push({ conversation: t.conversation, by: 'terminal', level: t.level });
            else if (this.may(e, c, 'w')) via.push({ conversation: t.conversation, by: 'assistant', level: t.level });
        }
        return { direct: this.rightsOf(e, asset), why, through: via };
    }
    /* What giving `letters` of a conversation to a subject would expose that it does not have itself: the folders and
       keys attached to it ([asset]). Only the terminal exposes them directly. */
    exposedBy(conversation, subject, letters) {
        if (!String(letters).includes('x')) return [];
        const has = (asset) => {
            const [kind, name] = split(subject);
            if (kind === 'person') return this.rightsOf(name, asset);
            return this.#grants?.rightsOf(subject, asset) ?? '';
        };
        const out = [];
        for (const [type, spec] of this.#types) {
            if (!spec.attachedTo) continue;
            for (const t of spec.all() ?? []) {
                const name = spec.nameOf(t); const asset = `${type}:${name}`;
                const at = (spec.attachedTo(name) ?? []).find((x) => x.conversation === conversation);
                if (!at) continue;
                const need = this.level(type, at.level)?.letters ?? spec.letters;
                if ([...need].some((r) => !has(asset).includes(r))) out.push(asset);
            }
        }
        return out;
    }

    /* ---------- changing: one at a time per asset, all or nothing ---------- */

    #queued(asset, work) {
        const before = this.#queues.get(asset) ?? Promise.resolve();
        const run = before.catch(() => {}).then(work);
        const tail = run.catch(() => {});
        this.#queues.set(asset, tail);
        void tail.then(() => { if (this.#queues.get(asset) === tail) this.#queues.delete(asset); });
        return run;
    }
    /* Any other change to an asset (attaching it) waits its turn the same way. */
    serial(asset, work) { return this.#queued(asset, work); }

    #say(asset, who, text) { try { this.#events?.add?.({ kind: 'access', text: `${asset}: ${text}`, who: who || null, ...(asset.startsWith('conversation:') ? { conversation: split(asset)[1] } : {}) }); } catch { /* never in the way */ } }
    #line(asset, change) {
        const [type, name] = split(asset); const spec = this.#types.get(type); const thing = this.thing(asset);
        const now = this.record(asset);
        const line = { owner: now.owner, group: now.group, limit: now.limit, ...change };
        /* A new owner starts with everything: no limit of the one before. */
        if ('owner' in change && change.owner !== now.owner && !('limit' in change)) line.limit = undefined;
        const out = { ...(line.owner ? { owner: line.owner } : {}), ...(line.group ? { group: line.group } : {}), ...(line.owner && line.limit !== undefined ? { limit: line.limit } : {}) };
        const stamp = spec.stamp(thing); if (stamp && (out.owner || out.group)) out.since = stamp;
        const lines = { ...this.#lines };
        if (out.owner || out.group) lines[asset] = out; else delete lines[asset];
        this.#save(lines, this.#imported);
        /* The old fields, written in step (going back a release reads them); never read here again. */
        for (const k of Object.keys(change)) { if (k === 'limit') continue; try { spec.mirror?.(name, k, change[k] || undefined); } catch (error) { this.#tell('An old field could not be written', `${asset} ${k}: ${error.message}`); } }
        /* AND ITS OWNER'S LINE in the table, for a conversation, written in step for one release (going back to the
           release before reads a member's own conversation from that line alone): taken from the one before, given
           to a member owner at its limit (everything when none). may() never reads it for its owner. */
        if (spec.ownerLine) this.#ownerLine(asset, now.owner, out.owner ?? null, out.limit);
    }
    #ownerLine(asset, before, owner, limit) {
        try {
            if (before && before !== owner) this.#grants?.take(`person:${before}`, asset);
            if (owner && this.#people?.roleOf(owner) === 'member') { const l = limit ?? 'rwx'; if (l) this.#grants?.give(`person:${owner}`, asset, l); else this.#grants?.take(`person:${owner}`, asset); }
        } catch (error) { this.#tell('An owner\'s line could not be written', `${asset}: ${error.message}`); }
    }
    async #after(asset) {
        const [type, name] = split(asset);
        await this.#types.get(type)?.reconcile?.(name);
        try { this.#changed(); } catch { /* the minute's recheck sees it */ }
    }
    #need(asset) {
        const [type] = split(asset); const spec = this.#types.get(type);
        if (!spec) throw new Refusal(404, 'No such kind of thing.');
        const thing = this.thing(asset);
        if (!thing) throw new Refusal(404, spec.missing);
        const no = spec.only?.(thing); if (no) throw new Refusal(400, no);
        return { type, spec, thing };
    }

    /* CHOWN: the administrators only (checked by the route). A person there is, or none (the administrators). Within
       the new owner's quota for a type that has one (409, nothing changed). Never touches the group nor the entries. */
    setOwner(asset, owner, { actor = '' } = {}) {
        return this.#queued(asset, async () => {
            this.#writable();
            const { spec, thing } = this.#need(asset);
            const o = low(owner);
            if (o && !(this.#accounts() ?? []).some((a) => low(a.email) === o)) throw new Refusal(404, 'No such account.');
            const before = this.ownerOf(asset);
            if ((before ?? '') === o) return { owner: before };
            if (o && this.#people?.roleOf(o) === 'member') spec.quota?.(asset.slice(asset.indexOf(':') + 1), o, thing);
            this.#line(asset, { owner: o || null });
            await this.#after(asset);
            this.#say(asset, actor, `owner ${before ?? 'administrators'} → ${o || 'administrators'}`);
            return { owner: o || null };
        });
    }
    /* A thing just made by a member: its owner at once (no quota: counted where it was made). */
    adopt(asset, owner) {
        const o = low(owner);
        if (!EMAIL.test(o) || !this.thing(asset)) return;
        /* Not written yet: its own old field was written where it was made; its owner's line too, as before. */
        if (this.#mode !== 'registry') { if (this.#types.get(split(asset)[0])?.ownerLine) this.#ownerLine(asset, null, o, undefined); return; }
        this.#line(asset, { owner: o });
    }
    /* A thing that stopped being its owner's by another way (a member's key written over by an administrator). */
    disown(asset) {
        if (this.#mode !== 'registry' || !this.ownerOf(asset)) return;
        try { this.#line(asset, { owner: null }); } catch (error) { this.#tell('An owner could not be cleared', `${asset}: ${error.message}`); }
    }
    /* CHGRP: its access group and that group's level, by name. A group there is, or none ('' takes its line too). */
    setGroup(asset, group, levelId, { actor = '' } = {}) {
        return this.#queued(asset, async () => {
            this.#writable();
            const { type, spec } = this.#need(asset);
            const g = String(group ?? '');
            if (g && !this.#subjectThere(`group:${g}`)) throw new Refusal(404, 'No such group.');
            const level = g ? this.level(type, levelId ?? spec.group) : this.level(type, 'none');
            if (!level) throw new Refusal(400, `A ${type} takes these levels: ${spec.levels.map((l) => l.id).join(', ')}.`);
            const before = this.groupOf(asset); const beforeRights = before ? this.#grants.rightsOf(`group:${before}`, asset) : '';
            const keep = g && level.letters ? g : null;
            /* The table first (it refuses what a type does not take), then the registry; undone if that fails. */
            if (before) this.#grants.take(`group:${before}`, asset);
            try {
                if (keep) this.#grants.give(`group:${keep}`, asset, level.letters);
                this.#line(asset, { group: keep });
            } catch (error) {
                if (keep) this.#grants.take(`group:${keep}`, asset);
                if (before && beforeRights) this.#grants.give(`group:${before}`, asset, beforeRights);
                throw error;
            }
            await this.#after(asset);
            this.#say(asset, actor, `access group ${before ?? 'none'} → ${keep ? `${keep} (${level.id})` : 'none'}`);
            return { group: keep, level: keep ? level.id : 'none', rights: keep ? this.#grants.rightsOf(`group:${keep}`, asset) : '' };
        });
    }
    /* AN ENTRY BESIDES: a person or a group, at a level by name; "none" takes it away. Giving a terminal that would
       expose folders or keys the subject does not have asks to be confirmed (409, kind confirm-exposed, the list). */
    setEntry(asset, subject, levelId, { actor = '', confirm = false } = {}) {
        return this.#queued(asset, async () => {
            /* Lines of the table only: an administrator gives and takes them back even while the registry cannot be
               written or read (as before it); only owner and group need it. */
            const { type, spec } = this.#need(asset);
            const s = String(subject ?? '');
            const level = this.level(type, levelId);
            if (!level) throw new Refusal(400, `A ${type} takes these levels: ${spec.levels.map((l) => l.id).join(', ')}.`);
            if (!this.#subjectThere(s)) throw new Refusal(404, s.startsWith('group:') ? 'No such group.' : 'No such account.');
            if (s.startsWith('person:') && this.#people?.roleOf(s.slice(7)) !== 'member') throw new Refusal(409, 'An administrator has everything already.');
            if (s === `person:${this.ownerOf(asset)}`) {
                /* A conversation's member owner, from the Members page: its line is its chat and terminal, as always
                   (a limit in the registry, its line in the table); anything else's owner has everything. */
                if (!spec.ownerLine) throw new Refusal(409, 'Its owner has everything already.');
                const before = this.#grants.rightsOf(s, asset);
                if (this.#mode === 'registry') this.#line(asset, { limit: ordered(level.letters) === 'rwx' ? undefined : ordered(level.letters) });
                else if (level.letters) this.#grants.give(s, asset, level.letters); else this.#grants.take(s, asset);
                await this.#after(asset);
                this.#say(asset, actor, `its owner ${s} ${this.levelOfLetters(type, before)?.id ?? (before || 'none')} → ${level.id}`);
                return { subject: s, level: level.id, rights: this.#grants.rightsOf(s, asset) };
            }
            if (s === `group:${this.groupOf(asset)}`) throw new Refusal(409, 'This is its access group: set its level there.');
            if (type === 'conversation' && !confirm) {
                const exposed = this.exposedBy(split(asset)[1], s, level.letters);
                if (exposed.length) throw Object.assign(new Refusal(409, `Its terminal reaches what ${split(s)[1]} was not given: ${exposed.map((a) => split(a)[1]).join(', ')}. Confirm to give it.`), { kind: 'confirm-exposed', exposed });
            }
            const before = this.#grants.rightsOf(s, asset);
            if (level.letters) this.#grants.give(s, asset, level.letters); else this.#grants.take(s, asset);
            await this.#after(asset);
            this.#say(asset, actor, `${s} ${this.levelOfLetters(type, before)?.id ?? (before || 'none')} → ${level.id}`);
            return { subject: s, level: level.id, rights: this.#grants.rightsOf(s, asset) };
        });
    }

    /* ---------- things, people and groups that go ---------- */

    /* A THING'S RECORD GONE FROM ITS STORE (archived, moved), not deleted: its line is kept, marked, with the stamp of
       the record that went -- the same record coming back (a restore, a move) finds its owner, its group and its
       gifts again. */
    gone(asset, stamp) {
        if (this.#mode !== 'registry' || !split(asset)[0]) return false;
        const line = this.#lines[asset] ?? {};
        if (line.archived && line.since === (stamp ?? line.since)) return true;
        /* Its access group's level too: its gifts go with the archive (the table), the group comes back with it. */
        const groupRights = line.group ? (this.#grants?.rightsOf(`group:${line.group}`, asset) ?? '') : '';
        const lines = { ...this.#lines, [asset]: { ...line, archived: true, ...(stamp ? { since: stamp } : {}), ...(groupRights ? { groupRights } : {}) } };
        try { this.#save(lines, this.#imported); return true; } catch (error) { this.#tell('An archived owner could not be kept', `${asset}: ${error.message}`); return false; }
    }
    /* A RECORD MADE IN ITS STORE: the same one coming back keeps what it had; ANOTHER by that name (a new
       conversation where one was archived) has nothing of the old one -- its line and every gift of it go. */
    created(asset, stamp) {
        if (this.#mode !== 'registry') return;
        const line = this.#lines[asset];
        /* None kept for it: nothing given on an older thing of that name carries over. */
        if (!line) { if (this.#grants?.on(asset)?.length) this.#grants.forgetAsset(asset); return; }
        const lines = { ...this.#lines };
        let restored = null;
        let groupRights = '';
        if ((line.since ?? undefined) === (stamp ?? undefined)) { if (!line.archived) return; const { archived: _a, groupRights: g, ...rest } = line; groupRights = g ?? ''; if (rest.owner || rest.group) lines[asset] = rest; else delete lines[asset]; restored = rest; }
        else { this.#grants?.forgetAsset(asset); delete lines[asset]; }
        try { this.#save(lines, this.#imported); } catch (error) { this.#tell('An old owner could not be cleared', `${asset}: ${error.message}`); return; }
        /* The same one back: its owner's line in the table again (its gifts went with the archive). */
        if (restored?.owner && this.#types.get(split(asset)[0])?.ownerLine) this.#ownerLine(asset, null, restored.owner, restored.limit);
        if (restored?.group && groupRights && this.#subjectThere(`group:${restored.group}`)) { try { this.#grants.give(`group:${restored.group}`, asset, groupRights); } catch { /* none then */ } }
    }
    /* A thing removed, of any type: what was given of it, and its line here, go with it -- a thing made again by that
       name is nobody's but its maker's. */
    removed(asset) {
        this.#grants?.forgetAsset(asset);
        if (!this.#lines[asset]) return;
        const lines = { ...this.#lines }; delete lines[asset];
        try { this.#save(lines, this.#imported); } catch { /* its stamp keeps a new thing of that name apart */ }
    }
    /* A thing renamed (a key): its line follows it. */
    renamed(from, to) {
        const line = this.#lines[from]; if (!line) return;
        const lines = { ...this.#lines }; delete lines[from]; lines[to] = line;
        try { this.#save(lines, this.#imported); } catch { /* the stamp no longer matches: none until set again */ }
    }
    /* An account removed: what it owned goes to the administrators, its lines go; then everything is reconciled. */
    async accountRemoved(email) {
        const e = low(email); if (!e) return;
        this.#grants?.forgetSubject(`person:${e}`);
        for (const [type, spec] of this.#types) for (const t of spec.all() ?? []) {
            const asset = `${type}:${spec.nameOf(t)}`;
            if (this.#mode === 'registry' && this.ownerOf(asset) === e) { try { this.#line(asset, { owner: null }); } catch (error) { this.#tell('An owner could not be cleared', `${asset}: ${error.message}`); } }
        }
        this.#archivedWithout('owner', e);
        await this.reconcileAll();
    }
    /* A group of people removed: its lines go, and its name from every thing whose access group it was. */
    async groupRemoved(group) {
        this.#grants?.forgetSubject(`group:${group}`);
        for (const [type, spec] of this.#types) for (const t of spec.all() ?? []) {
            const asset = `${type}:${spec.nameOf(t)}`;
            if (this.#mode === 'registry' && this.groupOf(asset) === group) { try { this.#line(asset, { group: null }); } catch (error) { this.#tell('A group could not be cleared', `${asset}: ${error.message}`); } }
            /* Before the import (or failing): its old field too, never left showing a group that is gone. */
            else if (this.#mode !== 'registry' && spec.stored?.(t)?.group === group) { try { spec.mirror?.(spec.nameOf(t), 'group', undefined); } catch { /* gone meanwhile */ } }
        }
        this.#archivedWithout('group', group);
        await this.reconcileAll();
    }
    /* An archived thing's line no longer names an account or a group that went: it never comes back with them. */
    #archivedWithout(field, value) {
        if (this.#mode !== 'registry') return;
        const lines = { ...this.#lines }; let changed = false;
        for (const [asset, line] of Object.entries(lines)) if (line.archived && line[field] === value) { const { [field]: _gone, ...rest } = line; lines[asset] = rest; changed = true; }
        if (changed) { try { this.#save(lines, this.#imported); } catch (error) { this.#tell('An archived owner could not be cleared', error.message); } }
    }
    /* Every type's reconcile, then the terminals looked at again. */
    async reconcileAll() {
        const seen = new Set();
        for (const spec of this.#types.values()) if (spec.reconcileAll && !seen.has(spec.reconcileAll)) { seen.add(spec.reconcileAll); await spec.reconcileAll(); }
        try { this.#changed(); } catch { /* the minute's recheck sees it */ }
    }

    /* ---------- the block ---------- */

    /* GET …/access: its owner, its access group and level, the entries besides, the levels its type offers (by name,
       with their words), and who reaches it through a conversation. `admin`: the accounts and groups to choose from
       (an owner-member sees only the subjects already on it). */
    answer(asset, { admin = true } = {}) {
        const { type, spec } = this.#need(asset);
        const rec = this.record(asset);
        const on = this.#grants?.on(asset) ?? [];
        const levelOf = (r) => this.levelOfLetters(type, r)?.id ?? r;
        const groupRights = rec.group ? (on.find((g) => g.subject === `group:${rec.group}`)?.rights ?? '') : '';
        const entries = on.filter((g) => (g.subject.startsWith('person:') || g.subject.startsWith('group:')) && g.subject !== `person:${rec.owner}` && g.subject !== `group:${rec.group}`)
            .map((g) => ({ subject: g.subject, kind: split(g.subject)[0], name: split(g.subject)[1], level: levelOf(g.rights), rights: g.rights }));
        return {
            type, name: split(asset)[1], owner: rec.owner, ...(rec.owner && rec.limit !== undefined ? { ownerLevel: levelOf(rec.limit) } : {}), group: rec.group, groupLevel: rec.group ? levelOf(groupRights) : 'none', groupRights,
            entries,
            /* As before (the old routes' answer): the people besides. */
            people: entries.filter((x) => x.kind === 'person').map((x) => ({ email: x.name, rights: x.rights })),
            levels: spec.levels.map((l) => ({ id: l.id, label: l.label, word: l.word })), groupDefault: spec.group,
            through: this.through(asset),
            ...(admin ? { groups: (this.#people?.groups?.() ?? []).map((g) => g.name), accounts: (this.#accounts() ?? []).map((a) => ({ email: low(a.email), role: this.#people?.roleOf(low(a.email)) ?? 'admin' })) } : {}),
            ...(this.#mode === 'damaged' ? { damaged: true } : {}),
        };
    }
}
