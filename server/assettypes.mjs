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
/* "0.3.1-beta.14" before "0.3.1"; a, b: versions. Negative when a is older. */
export function compareVersions(a, b) {
    const parts = (v) => { const [main, pre] = String(v ?? '').split('-'); return { n: main.split('.').map((x) => Number(x) || 0), pre: pre ?? null }; };
    const x = parts(a); const y = parts(b);
    for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) - (y.n[i] ?? 0);
    if (x.pre === y.pre) return 0; if (x.pre === null) return 1; if (y.pre === null) return -1;
    const [xs, xn] = [x.pre.replace(/\.?\d+$/, ''), Number(/(\d+)$/.exec(x.pre)?.[1] ?? 0)]; const [ys, yn] = [y.pre.replace(/\.?\d+$/, ''), Number(/(\d+)$/.exec(y.pre)?.[1] ?? 0)];
    return xs === ys ? xn - yn : xs < ys ? -1 : 1;
}
export const RETRIES = 3;

export function declareCoreTypes(ownership, { conversations, resources, secrets, people, grants = null, guide = () => null, tell = () => {}, retryMs = 2000, parked = null, kept = null, version = '' }) {
    const memory = () => { let v = {}; return { get: () => structuredClone(v), set: (x) => { v = structuredClone(x); } }; };
    /* WHAT THE CEILING TOOK OFF A REPOSITORY OR A MAILBOX, kept aside (a JsonFile; in memory for tests) with the
       conversation's creation stamp: put back as it was as soon as the ceiling allows it again (its owner made an
       administrator again, or given it) -- never onto a new conversation that took the name. */
    const park = parked ?? memory();
    /* WHAT WAS THERE BEFORE THIS RELEASE: attachments to members' own conversations past their owner, as found the
       first time a release of step 2 ran after an older one -- left as they were (allowed through the ceiling, never
       made a person's line: no direct access from them). { version, kept: { "conversation|asset": level } }. */
    const allowed = kept ?? memory();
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
    /* STEP 2 TYPES (repositories, mailboxes): the same ceiling as folders, once what was there before was found
       (catchUp, after the accounts are read). */
    const others = () => (allowed.get().version ? STEP2.filter((type) => ownership.type(type)) : []);
    const fitsLevel = (type, level, top) => [...(ownership.type(type).levels.find((l) => l.id === level)?.letters ?? 'rw')].every((r) => top.includes(r));
    const fit = (type, level, top, c, asset) => {
        if (fitsLevel(type, level, top)) return level;
        /* Left as it was before this release. */
        const was = c && allowed.get().kept?.[pair(c, asset)];
        if (was && (was === level || (was === 'write' && level === 'read'))) return level;
        if (ownership.type(type).attach?.read && top.includes('r')) return 'read';
        return 'none';
    };
    const stampOf = (c) => conversations.list().find((x) => x.name === c)?.createdAt ?? null;
    const reconcileOthers = async () => {
        if (!trusted()) return;
        const parkedNow = park.get(); const keptNow = allowed.get(); const seen = new Set();
        for (const type of others()) {
            const spec = ownership.type(type);
            for (const thing of spec.all() ?? []) {
                const name = spec.nameOf(thing); const asset = `${type}:${name}`;
                for (const { conversation: c, level } of spec.attachedTo(name) ?? []) {
                    seen.add(pair(c, asset));
                    /* What was kept from before follows the attachment down, never up. */
                    if (keptNow.kept?.[pair(c, asset)] === 'write' && level === 'read') keptNow.kept[pair(c, asset)] = 'read';
                    const top = ceiling(c, asset);
                    if (top === null) { blocked.delete(pair(c, asset)); continue; }
                    const want = fit(type, level, top, c, asset);
                    if (want === level) { blocked.delete(pair(c, asset)); continue; }
                    if (!parkedNow[pair(c, asset)]) parkedNow[pair(c, asset)] = { type, name, conversation: c, level, since: stampOf(c) };
                    park.set(parkedNow);
                    await attempt(`${type} ${name} on ${c}`, c, asset, async () => { await spec.hold(c, name, want); void guide()?.changed(c).catch(() => {}); });
                }
            }
        }
        /* An attachment gone: what was kept of it goes too. */
        if (keptNow.kept) { for (const key of Object.keys(keptNow.kept)) if (!seen.has(key)) delete keptNow.kept[key]; allowed.set(keptNow); }
        /* Put back what the ceiling allows again -- on the same conversation only (its creation stamp). */
        for (const [key, k] of Object.entries(park.get())) {
            const spec = ownership.type(k.type); const asset = `${k.type}:${k.name}`;
            const gone = !spec || !ownership.thing(asset) || stampOf(k.conversation) === null || (k.since ?? null) !== stampOf(k.conversation);
            if (gone) { const now = park.get(); delete now[key]; park.set(now); continue; }
            const top = ceiling(k.conversation, asset);
            if (top !== null && !fitsLevel(k.type, k.level, top)) continue;
            try { await spec.restore(k); const now = park.get(); delete now[key]; park.set(now); } catch (error) { tell('Access could not be put back', `${asset} on ${k.conversation}: ${error.message}`); }
        }
    };
    /* THE FIRST RUN OF A STEP 2 RELEASE AFTER AN OLDER ONE (or ever): attachments of members' own conversations past
       their owner, found as they are, left as they were -- never made a person's line. Run when the accounts are read;
       the release that ran it is written, so a later start of the same release runs nothing. Returns what was kept. */
    const catchUp = () => {
        const now = allowed.get();
        if (ownership.mode !== 'registry') return [];
        if (now.version && compareVersions(now.version, version) >= 0) return [];
        const found = [];
        now.kept ??= {};
        for (const type of STEP2) {
            const spec = ownership.type(type); if (!spec) continue;
            for (const thing of spec.all() ?? []) {
                const name = spec.nameOf(thing); const asset = `${type}:${name}`;
                for (const { conversation: c, level } of spec.attachedTo(name) ?? []) {
                    const owner = ownership.ownerAtUse(`conversation:${c}`);
                    if (!isMember(owner) || fitsLevel(type, level, ownership.rightsOf(owner, asset))) continue;
                    if (now.kept[pair(c, asset)] !== 'write') now.kept[pair(c, asset)] = level;
                    found.push(`${asset} on ${c}`);
                }
            }
        }
        now.version = version || '0';
        allowed.set(now);
        if (found.length) tell('Attachments from before were left as they were', `Members' own conversations keep these, as before this release (no direct access given): ${found.join('; ')}.`);
        return found;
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
            for (const thing of spec.all() ?? []) { const name = spec.nameOf(thing); for (const { conversation: c, level } of spec.attachedTo(name) ?? []) { const asset = `${type}:${name}`; const top = ceiling(c, asset); if (top !== null && fit(type, level, top, c, asset) !== level) out.push({ conversation: c, asset, holds: level, may: fit(type, level, top, c, asset) }); } }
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
        if (STEP2.includes(type) && resources?.get?.(name)?.type !== type) return '';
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
        /* An administrator's decision on it (its owner, group, entries, an attachment): what was left from before no
           longer stands for it -- the ceiling applies as for anything else. */
        reconcile: async (name) => { const now = allowed.get(); if (now.kept) { for (const key of Object.keys(now.kept)) if (key.endsWith(`|${kind}:${name}`)) delete now.kept[key]; allowed.set(now); } await reconcileAll(); }, reconcileAll,
    });
    const NONE = { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' };
    const READ = { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' };
    const WRITE = { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' };
    ownership.declare('git', resourceType('git', 'repository', [NONE, READ, WRITE], { read: 'r', write: 'w' }));
    /* A mailbox is read only here (nothing sends or files from it). */
    ownership.declare('mailbox', resourceType('mailbox', 'mailbox', [NONE, READ], { read: 'r' }));
    return { reconcileKeys, reconcileFolders, reconcileAll, ceiling, isBlocked, mayDeliver, overCeiling, attachRefusal, catchUp };
}
