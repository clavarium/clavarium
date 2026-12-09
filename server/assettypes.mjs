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
/* The types of step 2, in the resources store as folders are: no old fields (nothing to import). */
export const STEP2 = Object.freeze(['git', 'mailbox']);
/* The types of step 2b (one level each, the owner's choice): a Tether access (Slack, MCP, a browser, a mail account...)
   "Can use it", a voice box "Can make it speak", a shared machine "Can put a conversation on it". The ceiling at the
   door only; nothing already there is cut. Tether keeps its own levels: "Can use it" says only who may give it. */
export const STEP2B = Object.freeze(['access', 'box', 'machine', 'room', 'list']);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/* A Tether target that is an access of its own: not a device nor a voice box (offered with a conversation), nor the
   requests to the AI (annotepage). */
const isAccess = (t) => Boolean(t) && t.kind !== 'device' && t.kind !== 'voicebox' && t.connector !== 'annotepage';
export const RETRIES = 3;

export function declareCoreTypes(ownership, { conversations, resources, secrets, people, grants = null, guide = () => null, tell = () => {}, retryMs = 2000, tethers = () => null, boxes = () => null, rooms = () => null, binders = () => null, attached = null }) {
    /* WHO ATTACHED WHAT, when a member attached it to a conversation it does not own -- and only when its act made
       or raised it: { "conversation|asset": { by, level, floor } } (a JsonFile; in memory for tests). `level`: what
       its act set; `floor`: what was there before it (a raise), never taken away by it or by a reconcile. That
       attachment never holds more than that member may have of it, down to its floor. */
    const by = attached ?? (() => { let v = {}; return { get: () => structuredClone(v), set: (x) => { v = structuredClone(x); } }; })();
    const entryOf = (x) => (typeof x === 'string' ? { by: x, level: null, floor: null } : x && typeof x === 'object' ? { by: x.by ?? null, level: x.level ?? null, floor: x.floor ?? null } : null);
    const noteAttached = (c, asset, email, { level = null, floor = null } = {}) => { const v = by.get(); v[`${c}|${asset}`] = { by: email, level, floor }; by.set(v); };
    const forgetAttached = (c, asset) => { const v = by.get(); if (v[`${c}|${asset}`] !== undefined) { delete v[`${c}|${asset}`]; by.set(v); } };
    const attachment = (c, asset) => entryOf(by.get()[`${c}|${asset}`]);
    const attachedBy = (c, asset) => attachment(c, asset)?.by ?? null;
    /* A conversation gone: what was noted on it goes too (a new one by its name starts clean). */
    const forgetConversation = (c) => { const v = by.get(); let n = 0; for (const k of Object.keys(v)) if (k.startsWith(`${c}|`)) { delete v[k]; n += 1; } if (n) by.set(v); };
    /* ANY OTHER WAY IN (an administrator's room « give to all », a setup, an import...): whatever changes an
       attachment through the stores clears who attached it -- only a member's own route notes it again after. */
    const wrap = (store, method, assetOf) => {
        if (!store || typeof store[method] !== 'function' || store[method].clearsAttachedBy) return;
        const raw = store[method].bind(store);
        store[method] = Object.assign((c, name, ...rest) => { forgetAttached(String(c), assetOf(name)); return raw(c, name, ...rest); }, { clearsAttachedBy: true });
    };
    wrap(secrets, 'attach', (n) => `secret:${n}`);
    wrap(resources, 'attach', (n) => `folder:${n}`);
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
    /* STEP 2 TYPES (repositories, mailboxes): the ceiling at the door only -- an attachment past what a member's own
       conversation may hold is refused when it is made or raised (the resources store); nothing already there is ever
       cut by a reconcile: lowering or detaching is an administrator's or an owner's own act. The block shows who
       reaches each through a conversation. */
    /* WHAT A MEMBER ATTACHED TO A CONVERSATION IT DOES NOT OWN: bounded by that member's own rights -- lowered or taken
       off when it loses them (the one retroactive rule here, for these alone). Gone attachments forget who made them. */
    const reconcileAttachedBy = async () => {
        if (!trusted()) return;
        const v = by.get(); let changed = false;
        const later = [];
        for (const [key, raw] of Object.entries(v)) {
            const e = entryOf(raw); const email = e?.by;
            const [c, asset] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)];
            const [type, name] = [asset.slice(0, asset.indexOf(':')), asset.slice(asset.indexOf(':') + 1)];
            if (!email) { delete v[key]; changed = true; continue; }
            if (type === 'secret') {
                if (!holdersOf(name).includes(c)) { delete v[key]; changed = true; continue; }
                if (ownership.may(email, asset, 'x')) continue;
                delete v[key]; changed = true;
                later.push(() => attempt(`key ${name} on ${c}`, c, asset, async () => { secrets.attach(c, name, false); const now = conversations.list().find((x) => x.name === c); if (now?.phase === 'ready' && !now.asleep) await secrets.deliver(c); }));
            } else if (type === 'folder') {
                const access = (resources?.list?.() ?? []).find((r) => r.name === name)?.attachments?.[c];
                /* Not what its act left any more (changed by another way): not its to cut -- forgotten. */
                if (!access || (e.level && access !== e.level)) { delete v[key]; changed = true; continue; }
                const has = ownership.rightsOf(email, asset);
                const rank = { none: 0, read: 1, write: 2 };
                let want = has.includes('w') ? access : has.includes('r') ? 'read' : 'none';
                if (e.floor && rank[want] < rank[e.floor]) want = e.floor;
                if (want === access) continue;
                delete v[key]; changed = true;
                const keep = want !== 'none' && want !== e.floor ? { by: email, level: want, floor: e.floor } : null;
                later.push(async () => { await attempt(`folder ${name} on ${c}`, c, asset, async () => { await resources.attach(c, name, want); }); if (keep) noteAttached(c, asset, keep.by, keep); });
            }
        }
        if (changed) by.set(v);
        for (const step of later) await step();
    };
    const reconcileAll = async () => { await reconcileKeys(); await reconcileFolders(); await reconcileAttachedBy(); };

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
        reconcile: async (name) => { await reconcileKeys(); await reconcileFolders(name); await reconcileAttachedBy(); }, reconcileAll,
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
        reconcile: async () => { await reconcileKeys(); await reconcileAttachedBy(); }, reconcileAll,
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
        if (STEP2.includes(type) && resources?.get?.(name)?.type !== type) return '';
        if (type === 'secret' && !ownKeys().includes(name)) return '';
        /* A step 2b thing not there yet (a new shared machine, a box being paired): nobody can have been given it. */
        if (STEP2B.includes(type) && !ownership.thing(`${type}:${name}`)) return '';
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
        /* (No reconcile of its own: nothing already attached is cut; folders and keys are brought in line as always.) */
        reconcile: reconcileAll, reconcileAll,
    });
    const NONE = { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' };
    const READ = { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' };
    const WRITE = { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' };
    ownership.declare('git', resourceType('git', 'repository', [NONE, READ, WRITE], { read: 'r', write: 'w' }));
    /* A mailbox is read only here (nothing sends or files from it). */
    ownership.declare('mailbox', resourceType('mailbox', 'mailbox', [NONE, READ], { read: 'r' }));
    /* ---------- STEP 2b: one level each; the ceiling at the door only ---------- */
    const USE = { id: 'use', label: 'Can use it', word: 'set-who-can-use', letters: 'x' };
    const tetherOf = () => { try { return tethers()?.store() ?? null; } catch { return null; } };
    ownership.declare('access', {
        name: SLUG, letters: 'x', missing: 'No such access.', levels: [NONE, USE], attach: { use: 'x' },
        find: (id) => { const t = tetherOf()?.target(id); return isAccess(t) ? t : undefined; },
        all: () => (tetherOf()?.targets() ?? []).filter(isAccess),
        nameOf: (t) => t.id, stamp: (t) => t.created,
        /* What its conversations hold of it stays Tether's own (its levels); "use" says who may give it. */
        attachedTo: (id) => Object.entries(tetherOf()?.target(id)?.grants ?? {}).filter(([who, g]) => who.startsWith('conversation:') && g?.level).map(([who]) => ({ conversation: who.slice(13), level: 'use' })),
        reconcile: reconcileAll, reconcileAll,
    });
    const boxList = () => { try { return boxes()?.all() ?? []; } catch { return []; } };
    ownership.declare('box', {
        name: UUID, letters: 'rw', missing: 'No such voice box.', levels: [NONE, { id: 'speak', label: 'Can make it speak', word: 'set-who-can-speak', letters: 'rw' }], attach: { speak: 'w' },
        find: (id) => boxList().find((b) => b.id === id),
        all: () => boxList(),
        nameOf: (b) => b.id, stamp: (b) => b.createdAt,
        attachedTo: (id) => { const b = boxList().find((x) => x.id === id); return b?.conversation ? [{ conversation: b.conversation, level: 'speak' }] : []; },
        reconcile: reconcileAll, reconcileAll,
    });
    /* A shared machine is there while a conversation lives in it (its name); its lines go when the last one leaves. */
    /* (One moving out of it still counts: its machine is there until it is really removed.) */
    const machineNames = () => [...new Set(conversations.list().flatMap((c) => [c.sharedMachine, c.movingOutOf?.sharedMachine]).filter((m) => typeof m === 'string' && m))];
    ownership.declare('machine', {
        name: CONVERSATION, letters: 'x', missing: 'No such shared machine.', levels: [NONE, { id: 'use', label: 'Can put a conversation on it', word: 'set-who-can-place', letters: 'x' }], attach: { use: 'x' },
        find: (name) => (machineNames().includes(name) ? { name } : undefined),
        all: () => machineNames().map((name) => ({ name })),
        attachedTo: (name) => conversations.list().filter((c) => c.sharedMachine === name).map((c) => ({ conversation: c.name, level: 'use' })),
        reconcile: reconcileAll, reconcileAll,
    });
    /* A conversation made for, or moved by, a member into a shared machine that is there: only if that member may use it. */
    const joinRefusal = (owner, machine) => {
        if (!isMember(owner) || !ownership.thing(`machine:${machine}`)) return '';
        return ownership.may(owner, `machine:${machine}`, 'x') ? '' : `The shared machine ${machine} was not given to ${owner}: give it to them first.`;
    };
    /* ---------- STEP 4: a room, a list -- the same design, the ceiling at the door only ---------- */
    const roomList = () => { try { return rooms()?.list() ?? []; } catch { return []; } };
    ownership.declare('room', {
        name: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, letters: 'rw', missing: 'No such room.',
        levels: [NONE, READ, { id: 'post', label: 'Post', word: 'set-who-post', letters: 'rw' }], attach: { post: 'w' },
        find: (id) => roomList().find((r) => r.id === id), all: () => roomList(), nameOf: (r) => r.id, stamp: (r) => r.at,
        attachedTo: (id) => (roomList().find((r) => r.id === id)?.members ?? []).filter((m) => m.kind === 'ai' && m.ref).map((m) => ({ conversation: m.ref, level: 'post' })),
        reconcile: reconcileAll, reconcileAll,
    });
    const listList = () => { try { return binders()?.lists() ?? []; } catch { return []; } };
    ownership.declare('list', {
        name: SLUG, letters: 'rw', missing: 'No such list.', levels: [NONE, READ, WRITE], attach: { read: 'r', write: 'w' },
        find: (id) => listList().find((l) => l.id === id), all: () => listList(), nameOf: (l) => l.id, stamp: (l) => l.created,
        attachedTo: (id) => Object.entries(listList().find((l) => l.id === id)?.grants ?? {}).filter(([who]) => who.startsWith('conversation:')).map(([who, g]) => { const v = typeof g === 'string' ? g : g?.access ?? g?.level; return v === 'read' || v === 'write' ? { conversation: who.slice(13), level: v } : null; }).filter(Boolean),
        reconcile: reconcileAll, reconcileAll,
    });
    /* A MEMBER'S OWN CONVERSATION COMES INTO A ROOM: its owner is given the room (read, post) -- the owner's word:
       "access given automatically". Nothing taken when it leaves. */
    const roomJoined = (id, convs) => {
        for (const c of convs) {
            const owner = ownership.ownerAtUse(`conversation:${c}`);
            if (!isMember(owner) || ownership.may(owner, `room:${id}`, 'w')) continue;
            try { grants?.give(`person:${owner}`, `room:${id}`, 'rw'); } catch { /* the type refuses it: none */ }
        }
    };
    return { reconcileKeys, reconcileFolders, reconcileAll, ceiling, isBlocked, mayDeliver, overCeiling, attachRefusal, joinRefusal, roomJoined, noteAttached, forgetAttached, attachedBy, attachment, forgetConversation };
}
