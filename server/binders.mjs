/* BINDER, AS CLAVARIUM USES IT (clavarium-binder, a project of its own, an
 * npm dependency installed in every machine as Parley and Docket are:
 * toolbox.mjs). Lists of records -- batches, tasks, customers, people --
 * kept together by the owner and the tools of the conversations.
 *
 * THE BINDER IS KEPT HERE, in this server's data (binder/), never in a
 * machine: what a tool could write, it could rewrite. A tool asks through
 * its work folder's .binder (beside .parley and .docket), and is answered
 * there; who asks is said by the folder -- conversation:<name> -- never by
 * the ask. The owner changes it from the page: Assets > Lists, and a
 * conversation's Lists tab (only the lists it was given).
 *
 * A TOOL SEES ONLY THE LISTS IT WAS GIVEN (read, or change), and never
 * approves: a gate (Batches: "Approved") is the owner's tick.
 *
 * ITS DOCKET IS TOLD (dockets.mjs) when the owner gives it a record, approves
 * one it owns, or a record it owns comes due.
 *
 * A CARD COMES DUE (Binder's rule: a date alone at 09:00 this server's time,
 * a date and time at that time; not done, not archived): each conversation
 * that owns it is posted one event (kind binder/due, its title and list, data
 * the card), and where a person owns it, the owner's devices are told once
 * (alerts.mjs). A card may also carry a lead time (remindBefore days): then it
 * is told once that many days ahead too -- "Dans 7 jours : ...", the due itself
 * staying "Échéance : ...". Binder keeps what it gave, so a restart says
 * nothing again; a due date or a lead moved says it again when its time comes.
 */
import { mkdirSync, lstatSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { keeper } from 'clavarium-binder/host';

export const FOLDER = '.binder';
export const PUMP_MS = 1000;
export const DUE_MS = 30_000;
export const DUE_KIND = 'binder/due';
export const REPORTS_TITLE = 'Reports';
export const REPORTS_MS = 60_000;
const AGENT = 'conversation:';
/* What Binder writes that changes who holds a list. */
const GRANTS_OPS = ['grant', 'create-list', 'new-list', 'delete-list', 'retype', 'archive-list'];
const PERSON = 'person:';
/* A lead time in words: "Dans 1 jour", "Dans 7 jours". */
const ahead = (days) => `Dans ${days} jour${days > 1 ? 's' : ''}`;

export class Binders {
    #keeper; #resources; #conversations; #dockets; #team; #alert; #timers = []; #changes = 0; #ready = new Set();

    /* `conversations()`: the names of the conversations. `dockets`: Dockets (optional): a tool told.
       `team`: the operators (optional), each a person who may own a record. `alert({title, body, url})`:
       the owner's devices (optional), told of a card a person owns that came due. */
    constructor({ dataDir, resources, conversations, dockets = null, team = null, alert = null, about = () => '', reportsDefault = () => false, now = () => Date.now() }) {
        this.#resources = resources; this.#conversations = conversations; this.#dockets = dockets; this.#team = team; this.#alert = alert; this.#about = about;
        this.#reportsDefault = reportsDefault;
        this.#reportsFile = `${dataDir}/binder/reports.json`;
        this.#state = `${dataDir}/binder/state.json`;
        this.#keeper = keeper(`${dataDir}/binder`, { sides: () => this.#sides(), now, people: () => this.people() });
        this.#keeper.store.onChange((line) => { this.#changes++; this.#heard(line); this.#noteReport(line); if (GRANTS_OPS.includes(line?.op)) { try { this.grantsChanged(); } catch { /* brought in step at the next start */ } } });
    }

    /* Each conversation's folder, made when missing; one that is anything but a folder of its own is left out. */
    #sides() {
        const out = [];
        for (const name of this.#conversations()) {
            let dir;
            try { dir = `${this.#resources.workFolder(name)}/${FOLDER}`; } catch { continue; }
            const info = lstatSync(dir, { throwIfNoEntry: false });
            if (info === undefined) { try { mkdirSync(dir); } catch { continue; } }
            else if (!info.isDirectory() || info.isSymbolicLink()) continue;
            out.push({ dir, who: { id: `${AGENT}${name}`, kind: 'agent', name } });
        }
        return out;
    }

    /* A tool told, through its docket, of what concerns it. */
    #tell(id, text, kind = 'binder', data = undefined) {
        if (!this.#dockets || !id.startsWith(AGENT)) return;
        const name = id.slice(AGENT.length);
        try { this.#dockets.post(name, { kind, text, ...(data ? { data } : {}) }); } catch { /* its docket may be off */ }
    }
    /* The moments come since the last look: told to who owns them, once each.
       The lead reminder (kind due-soon) leads with "Dans N jours", the due itself
       with "Échéance"; both short, high level, the card in the event's data. */
    remind() {
        const told = [];
        for (const { kind, days, record: r, list: l } of this.#keeper.due()) {
            const soon = kind === 'due-soon';
            const head = soon ? ahead(days) : 'Échéance';
            for (const id of r.owners) this.#tell(id, `${head} : #${r.id} ${r.title} (${l.title})`, DUE_KIND, { card: r.id, list: l.id, due: r.due, ...(soon ? { days } : {}) });
            if (this.#alert && r.owners.some((id) => id.startsWith(PERSON))) {
                try { void Promise.resolve(this.#alert({ title: head, body: `${r.title} (${l.title})`, url: `/?open=lists&a=${encodeURIComponent(`list:${l.id}`)}` })).catch(() => {}); } catch { /* as said */ }
            }
            told.push(r.id);
        }
        return told;
    }
    /* Told when who holds a list may have changed (main.mjs: the one table brought in step). */
    grantsChanged = () => {};
    #heard(line) {
        if (line.by?.kind !== 'person' || !line.record) return;
        let r;
        try { r = this.#keeper.store.record(line.record, line.by).record; } catch { return; }
        if (line.op === 'edit' && Array.isArray(line.change?.owners)) {
            for (const id of line.change.owners) this.#tell(id, `Given to you in Binder: #${r.id} ${r.title} (binder get ${r.id})`);
        }
        if (line.op === 'move' && r.approved) for (const id of r.owners) this.#tell(id, `Approved in Binder: #${r.id} ${r.title}`);
    }

    /* REPORTS (13-12): one list on every server where any AI notes a bug or a problem it met -- of Clavarium, a tool,
       anything. Given "add" to every conversation: each adds, and sees only what it added; a person sees all, and an
       API key given the list reads it from elsewhere (clavarium_binder_records). Made once; its id kept beside the
       store, so a person may rename it. A record added by an AI gets a note: its tool and this server's version. */
    /* ON OR OFF (13-12): by default on where this server follows the beta or the development channel, off on the
       stable one; an administrator turns it on or off (Settings > Automatic > Binders). Off: the conversations'
       "add" taken back, the list and its records kept. */
    #about; #reportsFile; #reportsId = null; #reportsDefault;
    #reportsKept() { try { return JSON.parse(readFileSync(this.#reportsFile, 'utf8')) ?? {}; } catch { return {}; } }
    #reportsWrite(kept) { writeFileSync(this.#reportsFile, `${JSON.stringify(kept)}\n`); }
    reportsSetting() {
        const kept = this.#reportsKept();
        /* Its default not known yet (the channel not read at the very start): on only if chosen so, and never taken back. */
        let fallback = null;
        try { fallback = Boolean(this.#reportsDefault()); } catch { fallback = null; }
        return { on: typeof kept.on === 'boolean' ? kept.on : fallback === true, default: fallback, chosen: typeof kept.on === 'boolean', known: typeof kept.on === 'boolean' || fallback !== null, list: kept.id ?? null };
    }
    reportsOn() { return this.reportsSetting().on; }
    /* `on`: true, false, or null (back to the default). */
    setReports(on) {
        if (on !== true && on !== false && on !== null) throw new Error('on: true, false or null');
        const kept = this.#reportsKept();
        if (on === null) delete kept.on; else kept.on = on;
        this.#reportsWrite(kept);
        this.reports();
        return this.reportsSetting();
    }
    reports() {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        const kept = this.#reportsKept();
        if (this.#reportsId === null) this.#reportsId = String(kept.id ?? '') || null;
        let list = this.#reportsId ? this.#keeper.store.lists(keeper).find((l) => l.id === this.#reportsId) : undefined;
        const setting = this.reportsSetting();
        if (!setting.known) return null;
        if (!setting.on) {
            if (list) for (const [who, level] of Object.entries(list.grants ?? {})) if (who.startsWith(AGENT) && level === 'add') { try { this.#keeper.store.grant(list.id, who, null, keeper); } catch { /* the next turn */ } }
            return null;
        }
        if (!list) {
            list = this.#keeper.store.createList({ template: 'simple', title: REPORTS_TITLE }, keeper);
            this.#reportsId = list.id;
            this.#reportsWrite({ ...this.#reportsKept(), id: list.id });
        }
        if (list.archived) return list.id;
        for (const name of this.#conversations()) if (list.grants?.[`${AGENT}${name}`] === undefined) { try { this.#keeper.store.grant(list.id, `${AGENT}${name}`, 'add', keeper); } catch { /* the next turn */ } }
        return list.id;
    }
    #noteReport(line) {
        if (line.op !== 'add' || !line.record || line.list !== this.#reportsId || line.by?.kind !== 'agent') return;
        const name = String(line.by.id ?? '').startsWith(AGENT) ? String(line.by.id).slice(AGENT.length) : '';
        let about = '';
        try { about = String(this.#about(name) ?? ''); } catch { about = ''; }
        try { this.#keeper.store.note(line.record, [`From ${name || line.by.id}`, about].filter(Boolean).join(' · '), { id: 'person:keeper', kind: 'person', name: 'keeper' }); } catch { /* left without */ }
    }

    start() {
        try { this.reports(); } catch { /* the next turn */ }
        this.#timers.push(setInterval(() => { try { this.reports(); } catch { /* the next turn */ } }, REPORTS_MS));
        this.#timers.push(setInterval(() => { try { this.#keeper.pump(); } catch { /* the next turn */ } }, PUMP_MS));
        this.#timers.push(setInterval(() => { try { this.remind(); } catch { /* the next turn */ } }, DUE_MS));
        for (const t of this.#timers) t.unref?.();
        return () => { for (const t of this.#timers) clearInterval(t); this.#timers = []; };
    }
    pump() { return this.#keeper.pump(); }

    /* The owner, from the page: `identity` is who signed in ('' on a server without sign-in). */
    act(op, args, identity = '') {
        const who = { id: `person:${identity || 'owner'}`, kind: 'person', name: identity || 'Owner' };
        return this.#keeper.act(String(op ?? ''), args && typeof args === 'object' ? args : {}, who);
    }
    /* A MEMBER (#431 step 4): the same act, but the people it is told of are itself alone (a matrix's roster never
       lists the other accounts). The checks of what it may do are the server's (api.mjs). */
    #scoped = null;
    memberAct(op, args, email) {
        const me = String(email ?? '').toLowerCase();
        this.#scoped = [{ id: `person:${me}`, kind: 'person', name: me, me: true }];
        try { return this.act(op, args, me); } finally { this.#scoped = null; }
    }
    /* Who may own a record, or be given a list. */
    people(identity = '') {
        if (this.#scoped) return this.#scoped;
        /* Who signed in, as the store names their ownership ('me' resolves to this). The matrix
           colours a card "à moi" by matching this, so the page is told which entry is the viewer. */
        const meId = `person:${identity || 'owner'}`;
        const persons = (this.#team?.list?.() ?? []).map((o) => ({ id: `person:${String(o.email ?? o.id ?? '').toLowerCase()}`, kind: 'person', name: String(o.email ?? o.id ?? '') })).filter((p) => p.name);
        if (!persons.length) persons.push({ id: meId, kind: 'person', name: identity || 'Owner' });
        return [...persons.map((p) => (p.id === meId ? { ...p, me: true } : p)), ...this.#conversations().map((name) => ({ id: `${AGENT}${name}`, kind: 'agent', name }))];
    }
    /* What each conversation was given: { name: { lists, waiting } }, waiting being the
       records of those lists that wait for a person's tick (a list with a gate, not approved). */
    given() {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        const out = {};
        for (const l of this.#keeper.store.lists(keeper)) {
            const to = Object.keys(l.grants ?? {}).filter((id) => id.startsWith(AGENT));
            if (l.archived || !to.length) continue;
            const waiting = l.states.some((s) => s.gate) ? this.#keeper.store.list(l.id, keeper).records.filter((r) => !r.approved).length : 0;
            for (const id of to) { const one = (out[id.slice(AGENT.length)] ??= { lists: 0, waiting: 0 }); one.lists++; one.waiting += waiting; }
        }
        return out;
    }
    /* The lists each conversation was given, by id: { name: [id...] } (not archived) -- a member's count of them. */
    givenIds() {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        const out = {};
        for (const l of this.#keeper.store.lists(keeper)) {
            if (l.archived) continue;
            for (const id of Object.keys(l.grants ?? {}).filter((x) => x.startsWith(AGENT))) (out[id.slice(AGENT.length)] ??= []).push(l.id);
        }
        return out;
    }
    /* A COPY of a conversation (#221) is given the lists its original was given, with the same access. */
    copyGrants(from, to) {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        for (const l of this.#keeper.store.lists(keeper)) {
            const given = l.grants?.[`${AGENT}${from}`];
            const level = typeof given === 'string' ? given : given?.access ?? given?.level;
            if (level === 'read' || level === 'write') this.#keeper.store.grant(l.id, `${AGENT}${to}`, level, keeper);
        }
    }
    /* A conversation archived or deleted (audit 29-11): its lists are no longer given to its name. */
    forgetConversation(name) {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        for (const l of this.#keeper.store.lists(keeper)) if (l.grants?.[`${AGENT}${name}`] !== undefined) { try { this.#keeper.store.grant(l.id, `${AGENT}${name}`, null, keeper); } catch { /* gone meanwhile */ } }
    }
    /* WHAT IT WAS GIVEN, for a whole export (carry.mjs): each list by its id, with its access; and the same given
       again, on an import, where the list exists here -> the ids not found. */
    grantsOf(name) {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        const out = [];
        for (const l of this.#keeper.store.lists(keeper)) {
            const given = l.grants?.[`${AGENT}${name}`];
            const level = typeof given === 'string' ? given : given?.access ?? given?.level;
            if (level === 'read' || level === 'write') out.push({ id: l.id, level });
        }
        return out;
    }
    regrant(name, given = []) {
        const keeper = { id: 'person:keeper', kind: 'person', name: 'keeper' };
        const here = new Set(this.#keeper.store.lists(keeper).map((l) => l.id));
        const missing = [];
        for (const g of given) {
            if (here.has(g?.id) && (g.level === 'read' || g.level === 'write')) this.#keeper.store.grant(g.id, `${AGENT}${name}`, g.level, keeper); else missing.push(g?.id);
        }
        return missing;
    }
    /* FOR API KEYS (apikeys.mjs): every list with who was given it, as a person sees them; a key given a list, or
       taken back, on the list's own access -- as a conversation is. `identity`: the person, as its history says. */
    lists() { const made = this.#createdAll(); return this.#keeper.store.lists({ id: 'person:keeper', kind: 'person', name: 'keeper' }).map((l) => ({ id: l.id, title: l.title, archived: Boolean(l.archived), grants: { ...(l.grants ?? {}) }, ...((l.created ?? made[l.id]) ? { created: l.created ?? made[l.id] } : {}) })); }
    /* Whether Binder's store has been written at all (an unread one never clears anything). */
    stored() { return existsSync(this.#state); }
    /* EACH LIST'S CREATION STAMP, read from Binder's own state (its answers do not carry it): a list deleted and made
       again under the same id is another one (#431, the registry's stamp). Read again when the file changes. */
    #state; #made = { at: 0, by: {} };
    #createdAll() {
        try { const at = statSync(this.#state).mtimeMs; if (at !== this.#made.at) { const s = JSON.parse(readFileSync(this.#state, 'utf8')); this.#made = { at, by: Object.fromEntries(Object.values(s?.lists ?? {}).filter((l) => l?.id && l.created).map((l) => [l.id, l.created])) }; } } catch { /* none yet */ }
        return this.#made.by;
    }
    grant(list, subject, level, identity = '') {
        if (!/^apikey:[0-9a-f-]{36}$/.test(String(subject))) throw new Error('A list is given here to an API key only.');
        this.#keeper.store.grant(list, subject, level, { id: `person:${identity || 'owner'}`, kind: 'person', name: identity || 'Owner' });
    }
    /* An API key asks, as an agent (never a person: Binder's gates hold). */
    asKey(op, args, who) {
        if (!who || who.kind !== 'agent' || !/^apikey:/.test(String(who.id))) throw new Error('Not an API key.');
        return this.#keeper.act(String(op ?? ''), args && typeof args === 'object' ? args : {}, who);
    }
    /* A number that moves with every change: the page reads again when it moved. */
    changes() { return this.#changes; }
}
