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
export const RETRIES = 3;

export function declareCoreTypes(ownership, { conversations, resources, secrets, people, guide = () => null, tell = () => {}, retryMs = 2000 }) {
    const isMember = (email) => Boolean(email) && people?.roleOf?.(email) === 'member';
    /* A step tried now; failing, again later, a few times; then said. */
    const attempt = async (what, step, tries = 0) => {
        try { await step(); return true; } catch (error) {
            if (tries + 1 >= RETRIES) { tell('Access could not be brought in line', `${what}: ${error.message}. Look at it in its conversation's panel.`); return false; }
            const t = setTimeout(() => { void attempt(what, step, tries + 1); }, retryMs); t.unref?.();
            return false;
        }
    };
    const ownerOfConversation = (name) => ownership.ownerOf(`conversation:${name}`);
    const keyNames = () => (secrets?.list?.() ?? []).filter((k) => !k.hostOnly).map((k) => k.name);
    const holdersOf = (key) => ((secrets?.list?.() ?? []).find((k) => k.name === key)?.conversations ?? []).map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);

    /* A KEY TAKEN BACK: off every member's own conversation whose owner may no longer use it. */
    const reconcileKeys = async () => {
        for (const key of keyNames()) {
            for (const c of holdersOf(key)) {
                const owner = ownerOfConversation(c);
                if (!isMember(owner) || ownership.may(owner, `secret:${key}`, 'x')) continue;
                await attempt(`key ${key} on ${c}`, async () => {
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
        for (const r of resources?.list?.() ?? []) {
            if (only && r.name !== only) continue;
            for (const [c, access] of Object.entries(r.attachments ?? {})) {
                const owner = ownerOfConversation(c);
                if (!isMember(owner)) continue;
                const has = ownership.rightsOf(owner, `folder:${r.name}`);
                const want = has.includes('w') ? access : has.includes('r') ? 'read' : 'none';
                if (want !== access) await attempt(`folder ${r.name} on ${c}`, async () => { await resources.attach(c, r.name, want); void guide()?.changed(c).catch(() => {}); });
            }
        }
    };
    const reconcileAll = async () => { await reconcileKeys(); await reconcileFolders(); };

    /* What a member's own conversations take together, but one. */
    const usedBy = (owner, but) => conversations.list().filter((c) => c.name !== but && ownership.owns(owner, `conversation:${c.name}`))
        .reduce((n, c) => ({ mb: n.mb + (c.memoryMb ?? 0), diskGb: n.diskGb + (c.diskGb ?? 0), cpus: n.cpus + (c.cpus ?? 1) }), { mb: 0, diskGb: 0, cpus: 0 });

    ownership.declare('conversation', {
        route: 'conversations', name: CONVERSATION, letters: 'rwx', missing: 'No such conversation.',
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
        levels: [
            { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' },
            { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' },
            { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' },
        ],
        group: 'read',
        find: (name) => resources?.get?.(name),
        all: () => resources?.list?.() ?? [],
        stamp: (r) => r.createdAt,
        stored: (r) => ({ owner: r.owner, group: r.accessGroup }),
        mirror: (name, field, value) => (field === 'owner' ? resources.setOwner?.(name, value) : resources.setAccessGroup?.(name, value)),
        only: (r) => (r.type === 'folder' ? '' : 'Only a folder has an owner and a group here.'),
        /* Attached at a level by name: "read" needs r, "write" needs w. */
        attach: { read: 'r', write: 'w' },
        attachedTo: (name) => Object.entries((resources?.list?.() ?? []).find((r) => r.name === name)?.attachments ?? {}).map(([conversation, access]) => ({ conversation, level: access === 'write' ? 'write' : 'read' })),
        reconcile: async (name) => { await reconcileKeys(); await reconcileFolders(name); }, reconcileAll,
    });

    ownership.declare('secret', {
        route: 'secrets', name: KEY, letters: 'x', missing: 'No such key.',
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

    return { reconcileKeys, reconcileFolders, reconcileAll };
}
