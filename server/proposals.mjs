/* THE AI PROPOSES, THE PERSON DECIDES (Lots #618, 18-12). A conversation cannot change any of its settings: it can
 * only PROPOSE one, through Tether -- exactly as a mail it may not send becomes a card the person approves
 * (demandes.mjs). Tether's generic feature (clavarium-tether, server/settings.mjs): a target lists the settings it
 * accepts proposals for; `tether propose` is checked against that list, ALWAYS asked of a person (whatever the
 * level, never « always »), and applied by the target's connector only once approved.
 *
 *   THE TARGET        one, `settings`, given to every conversation (tethers.mjs); its connector is this file's: what
 *                     it lists, reviews and applies is always the asking conversation's own (who asks is said by its
 *                     folder, never by the call).
 *   THE REGISTRY      below: each thing that may be proposed, explicit -- its fields (bounded as Settings bounds
 *                     them: web/machinesize.js for sizes), the place of Settings that changes it by hand, the
 *                     rights the one access gate asks of whoever says yes (access.mjs, POST /api/tether/decide), and
 *                     the server function that applies it -- the same as Settings uses.
 *   THE CARD          Tether's waiting request, drawn as every approval in the chat (proposalView, Parley's request
 *                     card): what it is now -> what it becomes, Refuse / Apply, « Change... » to the Settings place.
 *   FOR A WHILE       an access given for 1 h, a day, a week: taken back by this server at its end (turn()), to what
 *                     it was before -- unless a person changed it by hand meanwhile.
 *
 * The AI gains nothing by itself: no route its machine reaches applies a proposal (test/proposals.test.mjs). */
import { say as lineSay } from './linewords.mjs';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { growOver, roomRefusal } from './people.mjs';
import { Refusal, WORK_MIN_MB, WORK_MAX_MB } from './conversations.mjs';

/* The sizes' one source, shared with the page (Settings fills its lists from it). */
const box = {};
vm.runInNewContext(readFileSync(new URL('../web/machinesize.js', import.meta.url), 'utf8'), box);
export const SIZES = box.clavariumMachineSize;

export const SETTINGS = 'settings';
export const TURN_MS = 60_000;
const AGENT = 'conversation:';
const conv = (name) => `${AGENT}${name}`;
/* A word of the card: `t` the English already said (as every card's), `v` the values a translation puts in its own words. */
const said = (k, t, v) => ({ k, ...(v ? { v } : {}), t: v ? String(t).replace(/\{(\w+)\}/g, (all, x) => (v[x] !== undefined ? (typeof v[x] === 'object' ? String(v[x]?.t ?? '') : String(v[x])) : all)) : t });
export const DURATIONS = ['1h', '1d', '7d', 'always'];
const MINUTES = { '1h': 60, '1d': 1440, '7d': 10080 };
const FOR_SAID = { '1h': ['req-for-1h', 'for 1 hour'], '1d': ['req-for-1d', 'for 1 day'], '7d': ['req-for-7d', 'for 7 days'], always: ['req-for-always', 'until taken back'] };

/* THE REGISTRY: what a conversation may propose. `place`: the chapter of its Settings that changes it by hand
   (« Change... »). `gate(name, values, ctx)`: what the person who says yes must hold (access.mjs letters). */
export const REGISTRY = Object.freeze([
    { id: 'machine', label: 'Machine size', place: 'machine',
        description: 'more memory, cores, disk or work folder for your machine',
        usage: 'memory=4G cpus=2 disk=32G work=20G (any of them; disk and work with need=GB, the room the job needs) tried="what you already freed or lightened, and the measure since"',
        gate: (name) => [{ asset: conv(name), letter: 'own' }] },
    { id: 'access', label: 'Access to a folder, repository or mailbox', place: 'access',
        description: 'read or write on one of them, for a while or until taken back',
        usage: 'asset=NAME level=read|write [--for 1h|1d|7d; read also always] (1 hour when not said)',
        gate: (name, values, ctx) => [{ asset: conv(name), letter: 'w' }, { asset: ctx.assetOf(String(values?.asset ?? '')), letter: 'give', right: values?.level === 'write' ? 'w' : 'r' }] },
]);
export const itemOf = (id) => REGISTRY.find((x) => x.id === id) ?? null;

/* LIMITS (18-12, the owner and its personas): a proposal comes from a real need, never a reflex -- every number here.
   diskFullPercent    a disk or work folder is short from this use (the one threshold: the guide says the same)
   memoryHighPercent  a memory sample counted high
   pressurePercent    the kernel's pressure (PSI, some avg60) said short from this
   peakRisePoints     after a no, "new pressure" is a new kill for lack of memory or a peak this many points higher
   refusedMachineWeek machine proposals refused in 7 days before another waits (a kill for lack of memory since lets one more)
   pendingPerSetting  proposals waiting at once for one setting
   accessWaiting      access cards waiting at once; accessWeek: access proposals in 7 days
   accessDefault      how long an access is proposed for when the AI does not say (write is always for a while)
   expiryWarnMinutes  the AI is told this long before a timed access ends
   undoMinutes        a refused card offers Undo this long
   topFolders         the folders filling a disk, shown on its card
   workLastPercent    THE SERVER'S OWN CARD (#618/#642, the owner 19-12): its work folder almost COMPLETELY full -- this much
   workLastFreeMb     used, or less free room than this, whichever comes first -- and no proposal of its AI waiting: the
                      server posts the grow-the-folder card itself (its AI may no longer be able to act or ask). Below
                      that, only its AI is told (healthdocket.mjs): it cleans up, and proposes only as a last resort.
   workLastAgainHours that card once an episode: again after this long, or once the folder went back under the threshold
   cooldownDays       after a no, how long the same setting waits, per setting -- unless the server measures new
                      pressure, as EVIDENCE below says for that setting (an access: none, the delay only)
   (A setting added later declares its own cooldown and evidence here.) */
export const LIMITS = Object.freeze({ diskFullPercent: 85, memoryHighPercent: 90, pressurePercent: 10, peakRisePoints: 5,
    cooldownDays: Object.freeze({ memory: 7, cpus: 7, disk: 3, work: 3, access: 1 }),
    refusedMachineWeek: 3, pendingPerSetting: 1, accessWaiting: 2, accessWeek: 10, accessDefault: '1h', expiryWarnMinutes: 5, undoMinutes: 10, topFolders: 3,
    workLastPercent: 98, workLastFreeMb: 100, workLastAgainHours: 12 });
/* NEW PRESSURE since a no, per setting: `was` the measure when it was refused, `is` now, `need` the room asked (MB). */
export const EVIDENCE = Object.freeze({
    memory: (was, is) => (is?.oomTotal ?? 0) > (was?.oomTotal ?? 0) || (is?.peak ?? 0) >= (was?.peak ?? 0) + LIMITS.peakRisePoints || (is?.psi ?? 0) >= (was?.psi ?? 0) + LIMITS.peakRisePoints,
    cpus: (was, is) => (is?.psi ?? 0) >= (was?.psi ?? 0) + LIMITS.peakRisePoints,
    disk: (was, is, need) => (need > 0 && is?.freeMb !== undefined && is.freeMb < need) || (is?.pct ?? 0) >= (was?.pct ?? 0) + LIMITS.peakRisePoints,
    work: (was, is, need) => (need > 0 && is?.freeMb !== undefined && is.freeMb < need) || (is?.pct ?? 0) >= (was?.pct ?? 0) + LIMITS.peakRisePoints,
    access: () => false,
});
export const ACCESS_DURATIONS = [LIMITS.accessDefault, ...DURATIONS.filter((d) => d !== LIMITS.accessDefault)];

/* WHAT ITS AI IS TOLD (guide.mjs, /etc/clavarium/conversation.md): made from the registry, so it never drifts. */
const COOLDOWN_SAID = { memory: 'memory', cpus: 'cores', disk: 'disk', work: 'work folder', access: 'an access' };
export const CLEANUP = 'disk or work folder: caches, build outputs, old logs, /tmp, package caches; memory: one job at a time, smaller test sets, stop idle services';
export function guideLines() {
    return [
        `- You cannot change your own settings. You may PROPOSE a change, and the person says yes or no on a card in the chat: tether propose ${SETTINGS} ITEM field=value ... --why "one line" (MCP: propose, target ${SETTINGS}); \`tether\` lists the bounds.`,
        `- Propose only for a REAL, measured need (a program killed for lack of memory, a disk or work folder over ${LIMITS.diskFullPercent} % or with less free room than the job needs, a job that failed for lack of room), never "just in case". Clean up FIRST, several real attempts (${CLEANUP}); then say in tried= what you did and in --why the measure ("freed 3 GB of caches; build still fails at 97 %").`,
        `- After a no, the same setting waits: ${Object.entries(LIMITS.cooldownDays).map(([k, d]) => `${COOLDOWN_SAID[k] ?? k} ${d} day${d === 1 ? '' : 's'}`).join(', ')} -- unless the server measures new pressure (an access: the delay only). At most ${LIMITS.refusedMachineWeek} machine proposals refused a week.`,
        `- Your work folder almost completely full (${LIMITS.workLastPercent} % or less than ${LIMITS.workLastFreeMb} MB free) and nothing of yours waiting: the server proposes a bigger one itself, as a last resort.`,
        '- What you may propose:',
        ...REGISTRY.map((x) => `  - ${x.id}: ${x.description} -- ${x.usage}`),
    ];
}

const DAY = 86_400_000;
const pctOf = (d) => (d?.sizeMb > 0 && Number.isFinite(d.availableMb) ? Math.round(100 * (1 - d.availableMb / d.sizeMb)) : null);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const SIZE_KEYS = ['memory', 'cpus', 'disk', 'work'];
const keysOf = (item, values) => (item === 'machine' ? SIZE_KEYS.filter((k) => values?.[k] !== undefined).map((k) => `machine.${k}`) : item === 'access' ? [`access.${values?.asset ?? ''}`] : []);
const gbOf = (mb) => Math.round((mb / 1024) * 10) / 10;

/* What the server measured of a machine, per setting -- its own numbers, never the AI's words.
   `kept`: its days (peaks, high samples, kills for lack of memory), `record`: health.mjs's last look. */
export function measuresOf(kept, record, now) {
    const today = dayOf(now); const week = (kept?.days ?? []).filter((d) => now - Date.parse(d.day) < 7 * DAY);
    const day = (kept?.days ?? []).find((d) => d.day === today);
    const psi = record?.psi ?? {};
    const oomWeek = week.reduce((n, d) => n + (d.oom ?? 0), 0);
    const out = {};
    const memPsi = Number.isFinite(psi.memory) ? psi.memory : null;
    out.memory = { ...(day ? { peak: day.peak, high: day.high } : {}), oomWeek, oomTotal: kept?.oomTotal ?? 0, ...(memPsi !== null ? { psi: memPsi } : {}),
        short: oomWeek > 0 || (day?.peak ?? 0) >= LIMITS.memoryHighPercent || (memPsi ?? 0) >= LIMITS.pressurePercent };
    if (Number.isFinite(psi.cpu)) out.cpus = { psi: psi.cpu, short: psi.cpu >= LIMITS.pressurePercent };
    for (const [k, path] of [['disk', '/'], ['work', '/work']]) {
        const d = record?.disks?.[path]; const pct = pctOf(d);
        if (pct !== null) out[k] = { pct, freeMb: d.availableMb, short: pct >= LIMITS.diskFullPercent };
    }
    return out;
}

/* A MEMBER'S ROOM (people.mjs, growOver -- one rule with Settings' routes, api.mjs): why it may not grow so much, or
   null. `work`: what its kept work folder counts of its disk. */
export function machineRoom(member, c, asked, work = 0) {
    const quota = member.quota(); const used = member.used();
    const want = { mb: asked.memoryMb ?? c.memoryMb ?? 0, diskGb: asked.diskGb ?? c.diskGb ?? 0, cpus: asked.cpus ?? c.cpus ?? 1 };
    const was = { mb: c.memoryMb ?? 0, diskGb: c.diskGb ?? 0, cpus: c.cpus ?? 1 };
    for (const [k, what] of [['mb', 'memory'], ['diskGb', 'disk'], ['cpus', 'cores']]) if (!Number.isFinite(Number(want[k]))) return { status: 400, error: `Its ${what} is a number.` };
    const over = growOver(quota, { mb: used.mb - was.mb, diskGb: used.diskGb - was.diskGb - work, cpus: used.cpus - was.cpus }, { ...was, diskGb: was.diskGb + work }, { ...want, diskGb: Number(want.diskGb) + work });
    if (over?.none) return { status: 409, error: 'An administrator has not given you room for conversations: it can only be made smaller.' };
    if (over?.past) return { status: 409, error: roomRefusal(over) };
    if (over) { const u = over.unit ? ` ${over.unit}` : ''; return { status: 409, error: `Not enough ${over.what} left: ${over.left}${u} for this conversation, of your ${over.of}${u}.` }; }
    return null;
}
export function workRoom(member, wasGb, wantGb) {
    const quota = member.quota(); const used = member.used();
    const over = growOver(quota, { ...used, diskGb: used.diskGb - wasGb }, { mb: 0, diskGb: wasGb, cpus: 0 }, { mb: 0, diskGb: wantGb, cpus: 0 });
    if (over?.none) return { status: 409, error: 'An administrator has not given you room for conversations: its work folder can only be made smaller.' };
    if (over?.past) return { status: 409, error: roomRefusal(over) };
    if (over) return { status: 409, error: `Not enough disk left: this work folder can have ${Math.floor(Math.max(0, over.left))} GB at most, of your ${over.of} GB.` };
    return null;
}

const LINE = { memory: ['req-set-memory', 'Memory'], cpus: ['req-set-cpus', 'Cores'], disk: ['req-set-disk', 'Disk'], work: ['req-set-work', 'Work folder'] };
const LEVEL_SAID = { none: ['req-level-none', 'none'], read: ['req-level-read', 'read'], write: ['req-level-write', 'write'] };
const levelSaid = (l) => said(LEVEL_SAID[l]?.[0] ?? 'req-level-none', LEVEL_SAID[l]?.[1] ?? String(l));
const MEASURED = 'req-fact-measured';

/* What the card says the server measured, one line a measure, for the settings proposed (`about.measured`). */
function measuredLines(m) {
    const out = [];
    const x = m?.memory;
    if (x?.peak !== undefined) out.push(said('req-measured-peak', 'Memory peak {peak} % today, {high}× ≥ {limit} %', { peak: x.peak, high: x.high ?? 0, limit: LIMITS.memoryHighPercent }));
    if (x?.oomWeek > 0) out.push(said('req-measured-oom', '{n} stopped for lack of memory this week', { n: x.oomWeek }));
    if (x?.psi !== undefined) out.push(said('req-measured-memory-psi', 'Memory pressure {psi} %', { psi: x.psi }));
    if (m?.cpus?.psi !== undefined) out.push(said('req-measured-cpu-psi', 'CPU pressure {psi} %', { psi: m.cpus.psi }));
    for (const [k, w, t] of [['disk', 'req-measured-disk', 'Disk {pct} % full, {free} GB free'], ['work', 'req-measured-work', 'Work folder {pct} % full, {free} GB free']]) {
        if (m?.[k]) out.push(said(w, t, { pct: m[k].pct, free: gbOf(m[k].freeMb) }));
    }
    return out;
}

/* THE CARD of a waiting proposal (Tether's request: q.card { kind: 'propose', item, values, fields: [{ id, label,
   now?, after }], for?, about? }), as every approval of the chat: one line what, its before -> after, Refuse / Apply,
   « Change... » to the place of Settings that does it by hand. Never « Always ». What the SERVER measured is kept
   apart from what the AI says and what it tried. */
export function proposalView(q, { conv = '' } = {}) {
    const c = q?.card ?? {}; const id = String(q?.id ?? '');
    const name = String(q?.agent?.id ?? '').startsWith(AGENT) ? String(q.agent.id).slice(AGENT.length) : '';
    const item = itemOf(c.item);
    const fields = (c.fields ?? []).filter((f) => !['asset', 'tried', 'need'].includes(f.id) && f.now !== 'same');
    /* An access: one word for each change (« read → write »), said whole in each language. */
    const level = (l) => (LEVEL_SAID[l] ? l : 'none');
    const lines = fields.map((f) => (f.id === 'level'
        ? said(`req-level-${level(f.now)}-${level(f.after)}`, level(f.now) === level(f.after) ? `Access ${LEVEL_SAID[level(f.after)][1]}` : `Access ${LEVEL_SAID[level(f.now)][1]} → ${LEVEL_SAID[level(f.after)][1]}`)
        : said(`${(LINE[f.id] ?? ['req-set-field'])[0]}-change`, `${(LINE[f.id] ?? [, String(f.label ?? f.id)])[1]} {before} → {after}`, { before: String(f.now ?? '?'), after: String(f.after ?? '') })));
    const before = fields.map((f) => (f.id === 'level' ? levelSaid(level(f.now)) : String(f.now ?? '?')));
    const after = fields.map((f) => (f.id === 'level' ? levelSaid(level(f.after)) : String(f.after ?? '')));
    const asset = String(c.values?.asset ?? '');
    const title = c.item === 'machine' ? said('req-propose-machine', 'Bigger machine')
        : c.item === 'access' ? said('req-propose-access', 'Access to {name}', { name: asset })
        : said('req-propose-other', String(c.label ?? c.item ?? 'A setting'));
    const sub = [...lines, ...(c.for ? [said(FOR_SAID[c.for]?.[0] ?? 'req-for', FOR_SAID[c.for]?.[1] ?? String(c.for))] : [])];
    const risk = c.about?.restarts ? [said('req-risk-restarts', 'Restarts its machine')] : c.about?.asleep ? [said('req-risk-at-wake', 'Applied when it wakes')] : [];
    const measured = c.item === 'machine' ? (c.about?.short ? measuredLines(c.about.measured) : []) : null;
    const top = (c.about?.top ?? []).slice(0, LIMITS.topFolders).filter((x) => Array.isArray(x) && x.length === 2);
    const need = Number(c.values?.need) || 0;
    const server = c.about?.by === 'server';
    return {
        kind: c.item === 'access' ? 'files' : 'other', title, sub, risk,
        detail: [q?.verb, q?.detail].filter(Boolean).join(' — '),
        before, after,
        facts: [
            /* The server's own measure first; nothing short measured: said plainly. */
            ...(measured === null ? [] : measured.length ? measured.map((x) => [said(MEASURED, 'Measured'), x]) : [[said(MEASURED, 'Measured'), said('req-measured-none', 'The server sees no shortage')]]),
            ...(need ? [[said('req-fact-need', 'Needs'), `${need} GB`]] : []),
            ...(top.length ? [[said('req-fact-top', 'Filling it'), top.map(([path, mb]) => `${path} ${gbOf(mb)} GB`).join(' · ')]] : []),
            /* Then the AI's own words, named as such. */
            ...(q?.why ? [[server ? said('req-fact-server-says', 'The server says') : said('req-fact-ai-says', 'The AI says'), String(q.why)]] : []),
            ...(c.values?.tried ? [[said('req-fact-tried', 'Already tried'), String(c.values.tried)]] : []),
        ],
        yes: { id: `allow:${id}`, label: said('req-yes-apply', 'Apply') }, no: { id: `deny:${id}`, label: said('req-no-refuse', 'Refuse') },
        /* « Change... »: the place of Settings that does it by hand, these values already picked there (app.js). */
        ...(item && name ? { more: { id: `settings:${item.place}.${name}${c.item === 'machine' ? `.${Object.entries(c.values ?? {}).filter(([k, x]) => ['memory', 'cpus', 'disk', 'work'].includes(k) && Number.isFinite(Number(x))).map(([k, x]) => `${k}=${Number(x)}`).join(',')}` : ''}`, label: said('req-change-dots', 'Change…') } } : {}),
        ...(conv.trim() ? { conv: conv.trim() } : {}),
        /* Who proposes (#642): the server's own card (a work folder almost completely full) says it is the server's --
           Parley's band « The server proposes » instead of « The AI asks for your permission ». */
        ...(server ? { from: 'server' } : {}),
    };
}

/* THE SERVER'S SIDE: the connector Tether is given for the target `settings`, the timed accesses, the checks of the
   decision, the limits. `conversations`, `resources` the server's; `attach(name, resource, access)` the very function
   of Settings › Access (api.mjs, giveResource); `mayList(name, resource)`: whether its owner may see that resource's
   name at all (none listed otherwise: a proposal never reveals another person's folder). `timed`, `past`, `kept`:
   its files (timed accesses; what was asked and refused; what it measured, day by day). */
const memoryFile = (v) => ({ v, get() { return structuredClone(this.v); }, set(x) { this.v = structuredClone(x); } });
export class Proposals {
    #conversations; #resources; #attach; #mayList; #timed; #now; #timer = null; #past; #kept;
    /* Set by the server: `health` (its last look, health.mjs), `pending(name)` (its proposals waiting, Tether's),
       `ask(name, args)` (a proposal in its name), `tell(name, line)` (a line to its AI), `say(name, event)` (a line
       of its thread), `exec(name, argv)` (a command in its machine), `enabled(name)` (its owner's « AI proposals »). */
    health = null; pending = () => []; ask = null; tell = null; say = null; exec = null; enabled = () => true;
    constructor({ conversations, resources, attach, mayList = () => true, timed, past = null, kept = null, now = () => Date.now() }) {
        this.#conversations = conversations; this.#resources = resources; this.#attach = attach; this.#mayList = mayList;
        this.#timed = timed; this.#now = now;
        this.#past = past ?? memoryFile({ asked: [], refused: [] });
        this.#kept = kept ?? memoryFile({});
    }

    /* EACH LOOK OF HEALTH (health.mjs, measured): its memory's peak of the day, its high samples, its kills for lack
       of memory -- counted across restarts (the kernel's count starts again at each boot). */
    sample(name, record) {
        if (!record?.memory?.totalMb) return;
        const all = this.#kept.get() ?? {}; const k = all[name] ?? { days: [], oomTotal: 0 };
        const day = dayOf(this.#now()); let d = k.days.find((x) => x.day === day);
        if (!d) { d = { day, peak: 0, high: 0, samples: 0, oom: 0 }; k.days = [...k.days, d].slice(-8); }
        const pct = Math.round(100 * (1 - record.memory.availableMb / record.memory.totalMb));
        d.peak = Math.max(d.peak, pct); d.samples += 1; if (pct >= LIMITS.memoryHighPercent) d.high += 1;
        const seen = Number(record.oomKills) || 0;
        const added = k.oomSeen === undefined ? seen : seen < k.oomSeen ? seen : seen - k.oomSeen;
        k.oomSeen = seen; k.oomTotal += added; d.oom += added;
        all[name] = k; this.#kept.set(all);
    }
    #measures(name) { let record = null; try { record = this.health?.of?.(name) ?? null; } catch { record = null; } return measuresOf((this.#kept.get() ?? {})[name], record, this.#now()); }
    #history() {
        const h = this.#past.get() ?? {}; const since = this.#now() - 30 * DAY; const live = (x) => Date.parse(x.at) > since;
        return { asked: (h.asked ?? []).filter(live), refused: (h.refused ?? []).filter(live), cards: (h.cards ?? []).filter(live) };
    }

    /* SAID NO by a person (api.mjs, POST /api/tether/decide): each setting waits its own delay, unless new pressure;
       its thread offers Undo for a few minutes. */
    refused(name, card, q = {}) {
        const m = this.#measures(name); const h = this.#history(); const at = new Date(this.#now()).toISOString();
        const token = randomUUID().replace(/-/g, '').slice(0, 24);
        for (const key of keysOf(card?.item, card?.values)) { const k = key.split('.')[0] === 'access' ? 'access' : key.split('.')[1]; h.refused.push({ conversation: name, key, at, token, mark: m[k] ?? null }); }
        h.cards.push({ conversation: name, token, at, item: card?.item, ...(card?.about?.by === 'server' ? { by: 'server' } : {}), oomTotal: m.memory?.oomTotal ?? 0, args: { item: card?.item, values: card?.values ?? {}, ...(card?.for ? { for: card.for } : {}), why: String(q?.why ?? 'proposed again') } });
        this.#past.set(h);
        try { this.say?.(name, { kind: 'proposal-refused', text: lineSay('line-refused', { what: String(card?.label ?? card?.item ?? ''), minutes: LIMITS.undoMinutes }), actions: [`unrefuse:${token}`] }); } catch { /* its chat is off */ }
        return token;
    }
    #refusedCard(name, token) { return this.#history().cards.find((x) => x.conversation === name && x.token === token && this.#now() - Date.parse(x.at) < LIMITS.undoMinutes * 60_000) ?? null; }
    /* What the one gate asks of whoever undoes a no: the rights of saying yes to it. */
    undoGate(name, token) { const c = this.#refusedCard(name, token); return c ? this.gate(name, c.args, this.gateCtx ?? { assetOf: (n) => `folder:${n}` }) : [{ asset: '', letter: 'never', why: 'Too late to undo: ask the AI to propose it again.' }]; }
    /* UNDO: the no forgotten, the same proposal asked again (the person still decides). */
    async undo(name, token) {
        const c = this.#refusedCard(name, token);
        if (!c) throw new Refusal(409, 'Too late to undo: ask the AI to propose it again.');
        const h = this.#history();
        this.#past.set({ ...h, refused: h.refused.filter((x) => x.token !== token), cards: h.cards.filter((x) => x.token !== token) });
        if (typeof this.ask !== 'function') throw new Refusal(503, 'Proposals are not available here.');
        /* Its own card again if it was the server's (« The server proposes »), else its AI's (the checks skipped: the person asks). */
        this.#serverAsks.set(name, c.by === 'server' ? 'server' : 'undo');
        void Promise.resolve(this.ask(name, { target: SETTINGS, ...c.args })).catch(() => {});
        return { ok: true };
    }

    /* Why it may not be proposed now, or null. */
    #limited(name, p, server, m) {
        const keys = keysOf(p.item, p.values); const now = this.#now(); const h = this.#history();
        const waitingCards = (this.pending(name) ?? []);
        const waiting = waitingCards.flatMap((c) => keysOf(c?.item, c?.values));
        const twice = keys.find((k) => waiting.filter((x) => x === k).length >= LIMITS.pendingPerSetting);
        if (twice) return `A proposal for ${twice.split('.')[1]} is already waiting for the person: wait for the answer (or withdraw it).`;
        if (p.item === 'access' && !server) {
            if (waitingCards.filter((c) => c?.item === 'access').length >= LIMITS.accessWaiting) return `${LIMITS.accessWaiting} access proposals are already waiting for the person: wait for their answers.`;
            const week = h.asked.filter((x) => x.conversation === name && x.item === 'access' && now - Date.parse(x.at) < 7 * DAY);
            if (week.length >= LIMITS.accessWeek) return `${LIMITS.accessWeek} access proposals this week already: not again before ${dayOf(Date.parse(week[0].at) + 7 * DAY)}.`;
        }
        const need = (Number(p.values?.need) || 0) * 1024;
        for (const key of keys) {
            const k = p.item === 'access' ? 'access' : key.split('.')[1];
            const days = LIMITS.cooldownDays[k] ?? 7;
            const no = h.refused.filter((x) => x.conversation === name && x.key === key && now - Date.parse(x.at) < days * DAY).at(-1);
            if (!no) continue;
            const evidence = EVIDENCE[k] ?? (() => false);
            if (!server && !evidence(no.mark, m[k], need)) {
                const what = p.item === 'access' ? `access to ${p.values?.asset}` : k;
                return `The person said no to ${what} on ${dayOf(Date.parse(no.at))}: ${what} waits ${days} day${days === 1 ? '' : 's'} after a no (until ${dayOf(Date.parse(no.at) + days * DAY)})${p.item === 'access' ? '' : ', unless the server measures new pressure'}.`;
            }
        }
        if (p.item === 'machine' && !server) {
            const week = h.cards.filter((x) => x.conversation === name && x.item === 'machine' && x.by !== 'server' && now - Date.parse(x.at) < 7 * DAY);
            if (week.length >= LIMITS.refusedMachineWeek && !((m.memory?.oomTotal ?? 0) > (week.at(-1).oomTotal ?? 0))) return `${LIMITS.refusedMachineWeek} machine proposals were refused this week: not again before ${dayOf(Date.parse(week[0].at) + 7 * DAY)}, unless a program is stopped for lack of memory.`;
        }
        return null;
    }
    #asked(name, item) { const h = this.#history(); h.asked.push({ conversation: name, item, at: new Date(this.#now()).toISOString() }); this.#past.set(h); }
    #here(name) {
        const c = this.#conversations.list().find((x) => x.name === name);
        if (!c) throw new Refusal(404, 'No such conversation.');
        return c;
    }
    async #work(c) { return c.work === 'kept' ? await this.#conversations.workSize(c.name).catch(() => null) : null; }
    #assets(name) {
        return (this.#resources?.list?.() ?? []).filter((r) => this.#mayList(name, r)).map((r) => r.name).sort();
    }
    /* The folders filling a disk, measured in its machine: [[path, MB], ...], the largest first. */
    async #top(name, path) {
        if (typeof this.exec !== 'function') return [];
        const cmd = `( sudo -n du -xm -d1 -- "$1" 2>/dev/null || du -xm -d1 -- "$1" 2>/dev/null ) | sort -rn | head -n ${LIMITS.topFolders + 1}`;
        try {
            const r = await this.exec(name, ['sh', '-c', cmd, 'top', path], { timeoutMs: 20_000, maxBytes: 4096 });
            return String(r?.stdout ?? '').split('\n').map((l) => /^(\d{1,12})\s+(\/[^\n]{0,200})$/.exec(l.trim())).filter(Boolean)
                .map((x) => [x[2], Number(x[1])]).filter(([p]) => p !== path).slice(0, LIMITS.topFolders);
        } catch { return []; }
    }

    /* What a conversation may propose now, as Tether's schema: each size on the steps Settings offers it. */
    async settings(name) {
        const c = this.#here(name); const work = await this.#work(c);
        const o = SIZES.sizeOptions(c);
        const fields = [
            { id: 'memory', label: 'Memory', type: 'size', unit: 'MB', steps: [...o.memory.map((x) => x.value)] },
            ...(c.sharedMachine ? [] : [
                { id: 'cpus', label: 'Cores', type: 'number', steps: [...o.cpus.map((x) => x.value)] },
                { id: 'disk', label: 'Disk', type: 'size', unit: 'GB', steps: [...o.disk.map((x) => x.value)] },
            ]),
            ...(work ? [{ id: 'work', label: 'Work folder', type: 'size', unit: 'MB', steps: [...SIZES.workOptions(work).filter((x) => !x.disabled).map((x) => x.value)] }] : []),
            { id: 'need', label: 'Room the job needs', type: 'size', unit: 'GB' },
            { id: 'tried', label: 'Already tried', type: 'text' },
        ];
        const assets = this.#assets(name);
        const items = { machine: { fields }, access: assets.length ? { fields: [{ id: 'asset', label: 'Asset', type: 'choice', values: assets, required: true }, { id: 'level', label: 'Access', type: 'choice', values: ['read', 'write'], required: true }], durations: ACCESS_DURATIONS } : null };
        return REGISTRY.filter((x) => items[x.id]).map((x) => ({ id: x.id, label: x.label, description: x.description, ...items[x.id] }));
    }

    /* Before it is shown: what it is now, or why it cannot be. */
    async review(name, p) {
        const c = this.#here(name);
        if (c.phase !== 'ready') return { problem: 'Its machine is not ready: propose it again once it is.' };
        const by = this.#serverAsks.get(name); this.#serverAsks.delete(name);
        const server = by !== undefined;
        if (!this.enabled(name)) return { problem: 'An administrator turned off AI proposals for the owner of this conversation: you cannot propose; tell the person in the chat what is short instead.' };
        const v = p.values ?? {};
        if (p.item === 'machine' && !server && !String(v.tried ?? '').trim()) return { problem: `Clean up first, then say what you did: tried="..." (${CLEANUP}).` };
        if (p.item === 'access' && v.level === 'write' && (p.for ?? 'always') === 'always') return { problem: `Write access is only for a while: --for ${ACCESS_DURATIONS.filter((d) => d !== 'always').join('|')}.` };
        const m = this.#measures(name);
        for (const k of ['disk', 'work']) {
            if (v[k] === undefined) continue;
            if (!server && !(Number(v.need) > 0)) return { problem: `Say how much room the job needs: need=12G (with ${k}=...).` };
            const x = m[k]; const need = (Number(v.need) || 0) * 1024;
            if (!server && x && x.pct < LIMITS.diskFullPercent && !(x.freeMb < need)) return { problem: `${k === 'disk' ? 'Its disk' : 'Its work folder'} is ${x.pct} % used with ${gbOf(x.freeMb)} GB free (measured by the server): enough for ${gbOf(need)} GB. Clean up if needed; propose only above ${LIMITS.diskFullPercent} % or when the free room is less than the need.` };
        }
        const limit = this.#limited(name, p, server, m);
        if (limit) return { problem: limit };
        const out = await this.#review(name, p, c);
        if (out.problem) return out;
        if (!server) this.#asked(name, p.item);
        if (p.item === 'machine') {
            const keys = SIZE_KEYS.filter((k) => v[k] !== undefined);
            const measured = Object.fromEntries(keys.filter((k) => m[k]).map((k) => [k, m[k]]));
            const top = v.disk !== undefined ? await this.#top(name, '/') : v.work !== undefined ? await this.#top(name, '/work') : [];
            out.about = { ...(out.about ?? {}), ...(by === 'server' ? { by: 'server' } : {}), measured, short: keys.some((k) => m[k]?.short || (['disk', 'work'].includes(k) && Number(v.need) > 0 && m[k]?.freeMb < Number(v.need) * 1024)), ...(top.length ? { top } : {}) };
        }
        return out;
    }
    async #review(name, p, c) {
        if (p.item === 'machine') {
            const work = await this.#work(c);
            const v = p.values;
            const next = SIZES.proposed(c, work, { memoryMb: v.memory, cpus: v.cpus, diskGb: v.disk, workMb: v.work });
            if (!Object.keys(next).length) return { problem: 'Nothing would change: it already has that (or more).' };
            const now = {};
            if (next.memoryMb !== undefined) now.memory = SIZES.sizeWords(c.memoryMb);
            if (next.cpus !== undefined) now.cpus = String(c.cpus ?? 1);
            if (next.diskGb !== undefined) now.disk = `${c.diskGb ?? SIZES.DISK_DEFAULT_GB} GB`;
            if (next.workMb !== undefined) now.work = SIZES.sizeWords(work.sizeMb);
            /* Only what changes is on the card (a size already there is left out of it by Tether's `now`: kept here). */
            for (const k of SIZE_KEYS) if (v[k] !== undefined && now[k] === undefined) now[k] = 'same';
            return { now, about: { restarts: SIZES.restarts(next, c) && c.asleep !== true, asleep: c.asleep === true } };
        }
        if (p.item === 'access') {
            const r = this.#resources.list().find((x) => x.name === p.values.asset);
            if (!r) return { problem: `No asset ${p.values.asset}.` };
            if (r.type === 'mailbox' && p.values.level === 'write') return { problem: 'A mailbox is read-only: propose level=read.' };
            const has = this.#resources.of(name).find((x) => x.name === r.name)?.access ?? 'none';
            if (has === p.values.level && (p.for ?? 'always') === 'always') return { problem: `It already has ${has} on ${r.name}.` };
            return { now: { asset: r.name, level: has } };
        }
        return { problem: 'Nothing of that can be proposed.' };
    }

    /* Approved (the gate and the room were checked on the way, api.mjs): applied by the functions Settings uses. */
    async apply(name, p) {
        const c = this.#here(name);
        if (p.item === 'machine') {
            const work = await this.#work(c);
            const v = p.values;
            const next = SIZES.proposed(c, work, { memoryMb: v.memory, cpus: v.cpus, diskGb: v.disk, workMb: v.work });
            if (!Object.keys(next).length) return { text: 'Nothing to change: it already has that.' };
            const done = [];
            if (next.workMb !== undefined) { await this.#conversations.resizeWork(name, next.workMb); done.push(`work folder ${SIZES.sizeWords(next.workMb)}`); }
            const { workMb: _w, ...machine } = next;
            if (Object.keys(machine).length) {
                await this.#conversations.resize(name, { memoryMb: machine.memoryMb, diskGb: machine.diskGb, cpus: machine.cpus });
                done.push(SIZES.changes(c, work, machine).map((x) => `${x.key} ${x.after}`).join(', '));
            }
            const restarts = SIZES.restarts(machine, c) && c.asleep !== true;
            return { text: `Applied: ${done.join(', ')}.${restarts ? ' Your machine restarts now: your tool starts again.' : c.asleep === true && Object.keys(machine).length ? ' Applied when it wakes.' : ''}` };
        }
        if (p.item === 'access') {
            const { asset, level } = p.values;
            const had = this.#resources.of(name).find((x) => x.name === asset)?.access ?? 'none';
            await this.#attach(name, asset, level);
            const list = this.#timed.get().filter((x) => !(x.conversation === name && x.asset === asset));
            const earlier = this.#timed.get().find((x) => x.conversation === name && x.asset === asset);
            if (p.for && p.for !== 'always') {
                const until = new Date(this.#now() + MINUTES[p.for] * 60_000).toISOString();
                list.push({ id: randomUUID(), conversation: name, asset, level, before: earlier?.before ?? had, until });
                this.#timed.set(list);
                return { text: `Given: ${level} on ${asset} until ${until}; taken back then by itself (you are told ${LIMITS.expiryWarnMinutes} minutes before).` };
            }
            this.#timed.set(list);
            return { text: `Given: ${level} on ${asset}, until taken back.` };
        }
        throw new Refusal(400, 'Nothing of that can be proposed.');
    }

    /* What the one gate asks of the person who says yes to a waiting proposal (access.mjs, /api/tether/decide). */
    gate(name, card, ctx) {
        const item = itemOf(card?.item);
        return item ? item.gate(name, card.values ?? {}, ctx) : [{ asset: '', letter: 'never', why: 'Nothing of that can be proposed.' }];
    }

    /* A member says yes: within the room an administrator gave it, as Settings checks it. Throws a Refusal. */
    async room(name, card, member) {
        if (!member || card?.item !== 'machine') return;
        const c = this.#here(name); const work = await this.#work(c); const v = card.values ?? {};
        const next = SIZES.proposed(c, work, { memoryMb: v.memory, cpus: v.cpus, diskGb: v.disk, workMb: v.work });
        const gb = (cc) => this.#conversations.workGb?.(cc) ?? 0;
        if (next.workMb !== undefined) { const r = workRoom(member, gb(c), gb({ ...c, workMb: next.workMb })); if (r) throw new Refusal(r.status, r.error); }
        const { workMb: _w, ...machine } = next;
        if (Object.keys(machine).length) { const r = machineRoom(member, c, machine, gb(c)); if (r) throw new Refusal(r.status, r.error); }
    }

    /* THE SERVER'S OWN CARD, A LAST RESORT (#618/#642, the owner 19-12): its work folder almost full is told to its
       AI only (healthdocket.mjs: clean up first, propose as a last resort). Almost COMPLETELY full (LIMITS.workLast*)
       and no proposal of its AI waiting, the server proposes the next size Settings offers itself -- in its
       conversation's name (`ask`: Tether's propose, the same card), marked as the server's (« The server proposes »).
       Each look of its health (talk.mjs) while its folder is short: once an episode. Whether the card was posted. */
    #lastCard = new Map();
    #serverAsks = new Map();
    static workLast(disk) {
        if (!(disk?.sizeMb > 0)) return false;
        const free = Math.max(0, disk.availableMb ?? 0);
        return Math.round(100 * (disk.sizeMb - free) / disk.sizeMb) >= LIMITS.workLastPercent || free < LIMITS.workLastFreeMb;
    }
    workShort(name, disk) {
        if (!Proposals.workLast(disk)) {
            /* Back under the threshold (by a margin, not a flicker): the next time is a new episode. */
            const free = disk?.availableMb ?? 0; const pct = disk?.sizeMb > 0 ? 100 * (disk.sizeMb - free) / disk.sizeMb : 0;
            if (pct < LIMITS.workLastPercent - LIMITS.peakRisePoints && free >= 2 * LIMITS.workLastFreeMb) this.#lastCard.delete(name);
            return false;
        }
        if (typeof this.ask !== 'function' || !this.enabled(name)) return false;
        const last = this.#lastCard.get(name);
        if (last !== undefined && this.#now() - last < LIMITS.workLastAgainHours * 3_600_000) return false;
        /* Its AI's own proposal waiting for the person: that one is the card. */
        if ((this.pending(name) ?? []).some((c) => c?.item === 'machine')) return false;
        const next = SIZES.nextWork({ sizeMb: disk.sizeMb, usedMb: Math.max(0, disk.sizeMb - (disk.availableMb ?? 0)), minMb: WORK_MIN_MB, maxMb: WORK_MAX_MB, running: true });
        if (!next) return false;
        this.#lastCard.set(name, this.#now()); this.#serverAsks.set(name, 'server');
        const pct = Math.round(100 * (disk.sizeMb - Math.max(0, disk.availableMb ?? 0)) / disk.sizeMb);
        const said = `Its work folder is ${pct} % full: ${Math.max(0, disk.availableMb ?? 0)} MB left of ${disk.sizeMb} MB.`;
        void Promise.resolve(this.ask(name, { target: SETTINGS, item: 'machine', values: { work: `${next}M` }, why: said })).catch(() => {})
            .finally(() => { if (this.#serverAsks.get(name) === 'server') this.#serverAsks.delete(name); });
        return true;
    }

    /* TIMED ACCESSES: its AI told a few minutes before; at their end, put back as they were -- unless a person changed
       it since (it is theirs then). */
    async turn() {
        const at = this.#now();
        for (const t of this.#timed.get()) {
            const end = Date.parse(t.until);
            if (end > at) {
                if (!t.warned && end - at <= LIMITS.expiryWarnMinutes * 60_000) {
                    this.#timed.set(this.#timed.get().map((x) => (x.id === t.id ? { ...x, warned: true } : x)));
                    try { await this.tell?.(t.conversation, `Your ${t.level} access to ${t.asset} ends in ${Math.max(1, Math.round((end - at) / 60_000))} minutes (${t.until}): finish with it, or propose it again if you still need it.`); } catch { /* told at its next look, or not */ }
                }
                continue;
            }
            const has = this.#resources.of(t.conversation).find((x) => x.name === t.asset)?.access ?? 'none';
            const gone = () => this.#timed.set(this.#timed.get().filter((x) => x.id !== t.id));
            if (has !== t.level || !this.#conversations.list().some((c) => c.name === t.conversation)) { gone(); continue; }
            try { await this.#attach(t.conversation, t.asset, t.before); gone(); } catch { /* tried again at the next turn */ }
        }
    }
    timedOf(name) { return this.#timed.get().filter((x) => x.conversation === name); }
    start() { this.#timer = setInterval(() => { void this.turn().catch(() => {}); }, TURN_MS); this.#timer.unref?.(); return () => clearInterval(this.#timer); }

    /* THE CONNECTOR of the target `settings`: always the asking conversation's own. */
    connector() {
        const nameOf = (ctx) => { const a = String(ctx?.agent ?? ''); if (!a.startsWith(AGENT)) throw new Error('only a conversation proposes its own settings'); return a.slice(AGENT.length); };
        return {
            settings: async (t, ctx) => this.settings(nameOf(ctx)),
            review: async (t, p, ctx) => this.review(nameOf(ctx), p),
            run: async (verb, t, p, ctx) => {
                if (verb !== 'propose') throw new Error(`${verb} is not for its settings`);
                return this.apply(nameOf(ctx), p);
            },
        };
    }
}
