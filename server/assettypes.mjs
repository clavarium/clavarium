/* THE TYPES OF ASSET, EACH DECLARED ONCE (#431, ownership.mjs): how its things are found, its letters and levels by
 * name, its quota for an owner, and what is done again after any change of access (`reconcile`).
 *
 *                   r                      w                       x
 *   conversation    read its chat          write in its chat       use its terminal
 *   folder          list, show, download   import, change          -
 *   secret          -                      -                       be handed to a conversation
 *
 * A type of step 2 plugs in the same way: declare it, with no `stored` nor `mirror` (it never had the old fields).
 *
 * RECONCILE (audit 29-11, decision list 12): a member's own conversation holds no more than its owner may use -- a
 * folder taken back is written down to read or detached, a key taken back leaves it. Run after every change of
 * owner, access group, entry, attachment, group membership, group or account removed. It is idempotent; a step
 * that fails is tried again a few times, then said as an alert -- never left silent.
 */
import { Refusal } from './conversations.mjs';

const CONVERSATION = /^[a-z][a-z0-9-]{0,31}$/;
const KEY = /^[A-Z][A-Z0-9_]{0,39}$/;
/* A Tether target's id, a Binder list's id; a room's. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/* The types of step 2: no old fields (nothing to import), a ceiling once what was held was kept for its owners. */
export const STEP2 = Object.freeze(['git', 'mailbox', 'calendar', 'contacts', 'list', 'room']);
export const RETRIES = 3;

export function declareCoreTypes(ownership, { conversations, resources, secrets, people, grants = null, guide = () => null, tell = () => {}, retryMs = 2000, tethers = () => null, binders = () => null, rooms = () => null, parked = null }) {
    /* WHAT THE CEILING TOOK OFF A STEP 2 TYPE, kept (a JsonFile; in memory alone for tests): put back as it was --
       its Tether level and rules, its room membership -- as soon as the ceiling allows it again (its owner made an
       administrator again, or given it). Nothing is lost for good by a change of role (audit step 2, #4). */
    const park = parked ?? (() => { let v = {}; return { get: () => structuredClone(v), set: (x) => { v = structuredClone(x); } }; })();
    const isMember = (email) => Boolean(email) && people?.roleOf?.(email) === 'member';
    /* BLOCKED ATTACHMENTS (decision list 12): a step that still fails after its tries leaves no access through that
       attachment -- its line taken off the table (never mounted again, never delivered), and kept here as blocked
       (a key is not delivered) until a later reconcile finds it in line. Said as an alert. */
    const blocked = new Set();
    const pair = (conversation, asset) => `${conversation}|${asset}`;
    const attempt = async (what, conversation, asset, step, tries = 0) => {
        try { await step(); blocked.delete(pair(conversation, asset)); return true; } catch (error) {
            if (tries + 1 >= RETRIES) {
                blocked.add(pair(conversation, asset));
                try { grants?.take(`conversation:${conversation}`, asset); } catch { /* blocked here all the same */ }
                tell('Access could not be brought in line', `${what}: ${error.message}. Blocked: nothing reaches it through ${conversation} until it is fixed.`);
                return false;
            }
            const t = setTimeout(() => { void attempt(what, conversation, asset, step, tries + 1); }, retryMs); t.unref?.();
            return false;
        }
    };
    const isBlocked = (conversation, asset) => blocked.has(pair(conversation, asset));
    const keyNames = () => (secrets?.list?.() ?? []).filter((k) => !k.hostOnly).map((k) => k.name);
    /* Keys the ceiling looks at: not a short-lived one pasted in a chat (made by the server for that conversation). */
    const ownKeys = () => (secrets?.list?.() ?? []).filter((k) => !k.hostOnly && !k.ephemeral).map((k) => k.name);
    /* Folders the ceiling looks at: a FOLDER only -- a repository or a mailbox is not a type of this registry yet, and
       keeps exactly what it did (no owner, no ceiling). */
    const folders = () => (resources?.list?.() ?? []).filter((r) => r.type === 'folder');
    const holdersOf = (key) => ((secrets?.list?.() ?? []).find((k) => k.name === key)?.conversations ?? []).map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);

    /* THE SHARING CEILING: a member's own conversation never holds more of an asset than its owner may have of it
       (an administrators' conversation: no ceiling). The letters it may hold, or null for no ceiling. */
    const ceiling = (conversation, asset) => {
        const owner = ownership.ownerAtUse(`conversation:${conversation}`);
        return isMember(owner) ? ownership.rightsOf(owner, asset) : null;
    };
    /* A registry that cannot be read: nothing is changed on what cannot be trusted -- members are refused at the point
       of use instead (may(), a key's delivery). */
    const trusted = () => { if (ownership.mode !== 'damaged') return true; ownership.reconcileSkipped(); return false; };

    /* A KEY TAKEN BACK: off every member's own conversation whose owner may no longer use it. */
    const reconcileKeys = async () => {
        if (!trusted()) return;
        for (const key of ownKeys()) {
            for (const c of holdersOf(key)) {
                const top = ceiling(c, `secret:${key}`);
                if (top === null || top.includes('x')) { blocked.delete(pair(c, `secret:${key}`)); continue; }
                await attempt(`key ${key} on ${c}`, c, `secret:${key}`, async () => {
                    secrets.attach(c, key, false);
                    const now = conversations.list().find((x) => x.name === c);
                    if (now?.phase === 'ready' && !now.asleep) await secrets.deliver(c);
                    void guide()?.changed(c).catch(() => {});
                });
            }
        }
    };
    /* A FOLDER TAKEN BACK: wherever a member had attached it to its own conversation, the attachment follows what the
       member still has of it -- written down to read, or detached. Never left writing. */
    const reconcileFolders = async (only) => {
        if (!trusted()) return;
        for (const r of folders()) {
            if (only && r.name !== only) continue;
            const asset = `folder:${r.name}`;
            for (const [c, access] of Object.entries(r.attachments ?? {})) {
                const top = ceiling(c, `folder:${r.name}`);
                if (top === null) { blocked.delete(pair(c, asset)); continue; }
                const want = top.includes('w') ? access : top.includes('r') ? 'read' : 'none';
                if (want === access) { blocked.delete(pair(c, asset)); continue; }
                await attempt(`folder ${r.name} on ${c}`, c, asset, async () => { await resources.attach(c, r.name, want); void guide()?.changed(c).catch(() => {}); });
            }
        }
    };
    /* STEP 2 TYPES (repositories, mailboxes, calendars, address books, lists, rooms): the same ceiling, each through
       its own adapter (resources, Tether, Binder, rooms) -- never before what conversations held of them that day was
       kept for their owners (preserveOnce): their existing attachments are never cut by the update itself. */
    const others = () => STEP2.filter((type) => ownership.type(type) && ownership.done(`preserved:${type}`));
    const fit = (type, level, top) => {
        const spec = ownership.type(type);
        const need = spec.levels.find((l) => l.id === level)?.letters ?? spec.letters;
        if ([...need].every((r) => top.includes(r))) return level;
        if (spec.attach?.read && top.includes('r')) return 'read';
        return 'none';
    };
    /* A LIST ITS OWN AI MADE (or carried with it) belongs to that conversation's owner: adopted for a member owner
       before any ceiling, so the AI never loses what it made (audit step 2, #2 and #6). */
    const adoptAgentLists = () => {
        const spec = ownership.type('list'); if (!spec || ownership.mode !== 'registry') return;
        for (const l of spec.all() ?? []) {
            const by = String(l.by ?? '');
            if (!by.startsWith('conversation:') || ownership.ownerOf(`list:${l.id}`)) continue;
            const owner = ownership.ownerAtUse(by);
            if (isMember(owner)) ownership.adopt(`list:${l.id}`, owner);
        }
    };
    const reconcileOthers = async () => {
        if (!trusted()) return;
        adoptAgentLists();
        const kept = park.get();
        for (const type of others()) {
            const spec = ownership.type(type);
            for (const thing of spec.all() ?? []) {
                const name = spec.nameOf(thing); const asset = `${type}:${name}`;
                for (const { conversation: c, level } of spec.attachedTo(name) ?? []) {
                    const top = ceiling(c, asset);
                    if (top === null) { blocked.delete(pair(c, asset)); continue; }
                    const want = fit(type, level, top);
                    if (want === level) { blocked.delete(pair(c, asset)); continue; }
                    /* Kept as it was (once: the first time it is lowered), to be put back. */
                    const key = pair(c, asset);
                    if (!kept[key]) kept[key] = { type, name, conversation: c, level, ...(spec.parkOf ? { as: spec.parkOf(c, name) } : {}) };
                    park.set(kept);
                    await attempt(`${type} ${name} on ${c}`, c, asset, async () => { await spec.hold(c, name, want); void guide()?.changed(c).catch(() => {}); });
                }
            }
        }
        /* Put back what the ceiling allows again. */
        for (const [key, k] of Object.entries(park.get())) {
            const spec = ownership.type(k.type); const asset = `${k.type}:${k.name}`;
            if (!spec || !ownership.thing(asset) || !conversations.list().some((x) => x.name === k.conversation)) { const now = park.get(); delete now[key]; park.set(now); continue; }
            const top = ceiling(k.conversation, asset);
            if (top !== null && fit(k.type, k.level, top) !== k.level) continue;
            try { await spec.restore(k); const now = park.get(); delete now[key]; park.set(now); } catch (error) { tell('Access could not be put back', `${asset} on ${k.conversation}: ${error.message}`); }
        }
    };
    /* WHAT A MEMBER'S OWN CONVERSATIONS HELD OF A STEP 2 TYPE THE DAY IT CAME: given to their owner, once, so that the
       ceiling changes nothing for what was there (#431 step 2, "no change for existing data"). Run after the accounts
       are read (the roles are true then); until then, no ceiling for that type. Returns what was given. */
    const preserveOnce = () => {
        const given = [];
        if (ownership.mode !== 'registry') return given;
        for (const type of STEP2) {
            const spec = ownership.type(type);
            if (!spec) continue;
            /* AT EVERY START, not once: what an older release attached meanwhile (a going back, then forward again) is
               kept the same way. What the ceiling itself took off is parked, not attached: it is never given back here. */
            if (type === 'list') adoptAgentLists();
            for (const thing of spec.all() ?? []) {
                const name = spec.nameOf(thing); const asset = `${type}:${name}`;
                for (const { conversation: c, level } of spec.attachedTo(name) ?? []) {
                    const owner = ownership.ownerAtUse(`conversation:${c}`);
                    if (!isMember(owner)) continue;
                    const need = spec.levels.find((l) => l.id === level)?.letters ?? '';
                    const has = grants?.rightsOf(`person:${owner}`, asset) ?? '';
                    const add = [...need].filter((r) => !has.includes(r));
                    if (!add.length) continue;
                    try { grants.give(`person:${owner}`, asset, `${has}${add.join('')}`); given.push(`${asset} → ${owner}`); } catch { /* the type refuses it: no ceiling either */ }
                }
            }
            ownership.markDone(`preserved:${type}`);
        }
        if (given.length) tell('What members\' conversations held was kept for them', `Given to their owners, as they had it through their conversations: ${given.join('; ')}.`);
        return given;
    };
    const reconcileAll = async () => { await reconcileKeys(); await reconcileFolders(); await reconcileOthers(); };

    /* What a member's own conversations take together, but one. */
    const usedBy = (owner, but) => conversations.list().filter((c) => c.name !== but && ownership.owns(owner, `conversation:${c.name}`))
        .reduce((n, c) => ({ mb: n.mb + (c.memoryMb ?? 0), diskGb: n.diskGb + (c.diskGb ?? 0), cpus: n.cpus + (c.cpus ?? 1) }), { mb: 0, diskGb: 0, cpus: 0 });

    ownership.declare('conversation', {
        route: 'conversations', name: CONVERSATION, letters: 'rwx', missing: 'No such conversation.',
        /* Its member owner's line in the table, written in step for one release (ownership.mjs). */
        ownerLine: true,
        levels: [
            { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' },
            { id: 'read', label: 'Read only', word: 'set-give-read', letters: 'r' },
            { id: 'chat', label: 'Chat', word: 'set-give-chat', letters: 'rw' },
            { id: 'chat-terminal', label: 'Chat + terminal', word: 'set-give-both', letters: 'rwx' },
            { id: 'read-terminal', label: 'Read only + terminal', word: 'set-give-read-terminal', letters: 'rx' },
            { id: 'terminal', label: 'Terminal', word: 'set-give-terminal', letters: 'x' },
        ],
        group: 'chat',
        find: (name) => conversations.list().find((c) => c.name === name),
        all: () => conversations.list(),
        stamp: (c) => c.createdAt,
        stored: (c) => ({ owner: c.owner, group: c.accessGroup }),
        mirror: (name, field, value) => (field === 'owner' ? conversations.setOwner?.(name, value) : conversations.setAccessGroup?.(name, value)),
        /* Within the new owner's room (audit 29-11): its own conversations count there. */
        quota: (name, owner, thing) => {
            const q = people?.quotaOf?.(owner) ?? { mb: 0, diskGb: 0, cpus: 0 };
            if (!(q.mb > 0)) throw new Refusal(409, `${owner} has no room for conversations of its own: give it some first (Settings > Accounts).`);
            const used = usedBy(owner, name);
            for (const [k, what, field, def] of [['mb', 'memory', 'memoryMb', 0], ['diskGb', 'disk', 'diskGb', 0], ['cpus', 'cores', 'cpus', 1]]) {
                if (q[k] > 0 && used[k] + (thing[field] ?? def) > q[k]) throw new Refusal(409, `Not enough ${what} left in ${owner}'s room for this conversation.`);
            }
        },
        /* Its owner changed, its entries: what it holds follows its (new) owner -- folders and keys both. */
        reconcile: reconcileAll, reconcileAll,
    });

    ownership.declare('folder', {
        route: 'resources', name: CONVERSATION, letters: 'rw', missing: 'No such folder.',
        exposes: true,
        levels: [
            { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' },
            { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' },
            { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' },
        ],
        group: 'read',
        find: (name) => { const r = resources?.get?.(name); return r?.type === 'folder' ? r : undefined; },
        all: () => folders(),
        stamp: (r) => r.createdAt,
        stored: (r) => ({ owner: r.owner, group: r.accessGroup }),
        mirror: (name, field, value) => (field === 'owner' ? resources.setOwner?.(name, value) : resources.setAccessGroup?.(name, value)),
        /* Attached at a level by name: "read" needs r, "write" needs w. */
        attach: { read: 'r', write: 'w' },
        attachedTo: (name) => Object.entries(folders().find((r) => r.name === name)?.attachments ?? {}).map(([conversation, access]) => ({ conversation, level: access === 'write' ? 'write' : 'read' })),
        reconcile: async (name) => { await reconcileKeys(); await reconcileFolders(name); }, reconcileAll,
    });

    ownership.declare('secret', {
        route: 'secrets', name: KEY, letters: 'x', missing: 'No such key.',
        exposes: true,
        levels: [
            { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' },
            { id: 'use', label: 'Use', word: 'set-who-use', letters: 'x' },
        ],
        group: 'use',
        find: (name) => secrets?.record?.(name),
        all: () => keyNames().map((n) => secrets.record(n)).filter(Boolean),
        stamp: (k) => k.createdAt,
        stored: (k) => ({ owner: k.owner, group: k.accessGroup }),
        mirror: (name, field, value) => (field === 'owner' ? secrets.setOwner(name, value) : secrets.setAccessGroup(name, value)),
        attach: { use: 'x' },
        /* Its terminal reads a key's value: whoever has it reaches the key. */
        attachedTo: (name) => holdersOf(name).map((conversation) => ({ conversation, level: 'use' })),
        reconcile: reconcileKeys, reconcileAll,
    });

    /* A KEY AT THE POINT OF USE (secrets.mjs, its delivery): never through a blocked attachment; with a damaged
       registry, never to a member's conversation (its owner read from the old field); a key pasted in a chat, always,
       as before. Otherwise as before: what a member no longer may have is taken off by the reconcile, at once. */
    const mayDeliver = (conversation, key, ephemeral = false) => {
        if (ephemeral) return true;
        if (isBlocked(conversation, `secret:${key}`)) return false;
        if (ownership.mode !== 'damaged') return true;
        const owner = ownership.ownerAtUse(`conversation:${conversation}`);
        return !owner || ownership.isAdmin(owner);
    };
    /* What the ceiling cuts now: [{ conversation, asset, holds, may }] -- said once at a start, before anything is cut. */
    const overCeiling = () => {
        const out = [];
        for (const key of ownKeys()) for (const c of holdersOf(key)) { const top = ceiling(c, `secret:${key}`); if (top !== null && !top.includes('x')) out.push({ conversation: c, asset: `secret:${key}`, holds: 'use', may: 'none' }); }
        for (const type of others()) {
            const spec = ownership.type(type);
            for (const thing of spec.all() ?? []) { const name = spec.nameOf(thing); for (const { conversation: c, level } of spec.attachedTo(name) ?? []) { const top = ceiling(c, `${type}:${name}`); if (top !== null && fit(type, level, top) !== level) out.push({ conversation: c, asset: `${type}:${name}`, holds: level, may: fit(type, level, top) }); } }
        }
        for (const r of folders()) for (const [c, access] of Object.entries(r.attachments ?? {})) {
            const top = ceiling(c, `folder:${r.name}`);
            if (top !== null && !(access === 'write' ? top.includes('w') : top.includes('r'))) out.push({ conversation: c, asset: `folder:${r.name}`, holds: access, may: top.includes('r') ? 'read' : 'none' });
        }
        return out;
    };
    /* An administrator attaching something to a member's own conversation, past what its owner may have: refused,
       and said why (never attached then silently taken off). */
    const attachRefusal = (conversation, type, name, level) => {
        const owner = ownership.ownerAtUse(`conversation:${conversation}`);
        if (!isMember(owner)) return '';
        /* Only what the registry knows: a folder (not a repository nor a mailbox), a key (not a pasted one). */
        if (type === 'folder' && resources?.get?.(name)?.type !== 'folder') return '';
        if (STEP2.includes(type) && !others().includes(type)) return '';
        if (type === 'secret' && !ownKeys().includes(name)) return '';
        const letter = ownership.type(type)?.attach?.[level];
        if (!letter) return '';
        return ownership.may(owner, `${type}:${name}`, letter) ? '' : `${conversation} belongs to ${owner}, who was not given ${name}${level === 'write' ? ' to write' : ''}: give it to them first.`;
    };
    /* ---------- STEP 2: each type declared once, through its own store ---------- */
    const resourcesOf = (kind) => (resources?.list?.() ?? []).filter((r) => r.type === kind);
    const resourceType = (kind, word, levels, attach) => ({
        route: undefined, name: CONVERSATION, letters: levels.at(-1).letters, missing: `No such ${word}.`, levels, attach,
        find: (name) => { const r = resources?.get?.(name); return r?.type === kind ? r : undefined; },
        all: () => resourcesOf(kind),
        stamp: (r) => r.createdAt,
        attachedTo: (name) => Object.entries(resourcesOf(kind).find((r) => r.name === name)?.attachments ?? {}).map(([conversation, access]) => ({ conversation, level: access === 'write' ? 'write' : 'read' })),
        hold: (conversation, name, level) => resources.attach(conversation, name, level),
        restore: (k) => resources.attach(k.conversation, k.name, k.level),
        reconcile: reconcileAll, reconcileAll,
    });
    const NONE = { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' };
    const READ = { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' };
    const WRITE = { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' };
    ownership.declare('git', resourceType('git', 'repository', [NONE, READ, WRITE], { read: 'r', write: 'w' }));
    /* A mailbox is read only here (nothing sends or files from it). */
    ownership.declare('mailbox', resourceType('mailbox', 'mailbox', [NONE, READ], { read: 'r' }));
    /* A calendar, an address book: Tether targets. Read is its level "watch"; any other level writes. What a person or a
       group has is a line of the table; what a conversation holds stays Tether's own. */
    const tetherType = (kind, word) => ({
        name: SLUG, letters: 'rw', missing: `No such ${word}.`, levels: [NONE, READ, WRITE], attach: { read: 'r', write: 'w' },
        find: (id) => { try { const t = tethers()?.store().target(id); return t?.kind === kind ? t : undefined; } catch { return undefined; } },
        all: () => { try { return (tethers()?.store().targets() ?? []).filter((t) => t.kind === kind); } catch { return []; } },
        nameOf: (t) => t.id, stamp: (t) => t.created,
        attachedTo: (id) => { try { const t = tethers()?.store().target(id); return Object.entries(t?.grants ?? {}).filter(([who, g]) => who.startsWith('conversation:') && g?.level).map(([who, g]) => ({ conversation: who.slice(13), level: g.level === 'watch' ? 'read' : 'write' })); } catch { return []; } },
        hold: async (conversation, id, level) => { const r = await tethers().act('level', { target: id, agent: `conversation:${conversation}`, level: level === 'read' ? 'watch' : null }, ''); if (r && r.ok === false) throw new Error(r.text ?? 'refused'); },
        /* Its grant as it was: its level and its rules (deleted with a grant taken off). */
        parkOf: (conversation, id) => { try { return structuredClone(tethers()?.store().target(id)?.grants?.[`conversation:${conversation}`] ?? null); } catch { return null; } },
        restore: async (k) => {
            const agent = `conversation:${k.conversation}`; const g = k.as ?? {};
            const r = await tethers().act('level', { target: k.name, agent, level: g.level ?? (k.level === 'read' ? 'watch' : 'propose') }, ''); if (r && r.ok === false) throw new Error(r.text ?? 'refused');
            for (const rule of g.rules ?? []) await tethers().act('allow', { target: k.name, agent, rule }, '');
        },
        reconcile: reconcileAll, reconcileAll,
    });
    ownership.declare('calendar', tetherType('calendar', 'calendar'));
    ownership.declare('contacts', tetherType('contacts', 'address book'));
    /* A list: Binder's; what a conversation holds of it stays on the list (Binder's own grants). */
    ownership.declare('list', {
        name: SLUG, letters: 'rw', missing: 'No such list.', levels: [NONE, READ, WRITE], attach: { read: 'r', write: 'w' },
        find: (id) => { try { return binders()?.lists().find((l) => l.id === id); } catch { return undefined; } },
        all: () => { try { return binders()?.lists() ?? []; } catch { return []; } },
        nameOf: (l) => l.id, stamp: (l) => l.created,
        attachedTo: (id) => { try { const l = binders()?.lists().find((x) => x.id === id); return Object.entries(l?.grants ?? {}).filter(([who]) => who.startsWith('conversation:')).map(([who, g]) => { const v = typeof g === 'string' ? g : g?.access ?? g?.level; return v === 'read' || v === 'write' ? { conversation: who.slice(13), level: v } : null; }).filter(Boolean); } catch { return []; } },
        hold: (conversation, id, level) => binders().setConversation(id, conversation, level === 'none' ? null : level),
        restore: (k) => binders().setConversation(k.name, k.conversation, k.level),
        reconcile: reconcileAll, reconcileAll,
    });
    /* A room: read its thread, post in it. A conversation in it posts (its AI is a member). */
    ownership.declare('room', {
        name: UUID, letters: 'rw', missing: 'No such room.', levels: [NONE, { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' }, { id: 'post', label: 'Post', word: 'set-who-post', letters: 'rw' }], attach: { post: 'w' },
        find: (id) => { try { return rooms()?.list().find((r) => r.id === id); } catch { return undefined; } },
        all: () => { try { return rooms()?.list() ?? []; } catch { return []; } },
        nameOf: (r) => r.id, stamp: (r) => r.at,
        attachedTo: (id) => { try { return (rooms()?.list().find((r) => r.id === id)?.members ?? []).filter((m) => m.kind === 'ai' && m.ref).map((m) => ({ conversation: m.ref, level: 'post' })); } catch { return []; } },
        hold: (conversation, id) => { const r = rooms(); const m = r.get(id).members.find((x) => x.kind === 'ai' && x.ref === conversation); if (m) r.change(id, { remove: [m.id] }); },
        restore: (k) => rooms().change(k.name, { add: { conversations: [k.conversation] } }),
        reconcile: reconcileAll, reconcileAll,
    });

    return { reconcileKeys, reconcileFolders, reconcileAll, ceiling, isBlocked, mayDeliver, overCeiling, attachRefusal, preserveOnce };
}
