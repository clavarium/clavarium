/* THE TYPES OF ASSET, EACH DECLARED ONCE (#431, ownership.mjs): how its things are found, its letters and levels by
 * name, its quota for an owner.
 *
 *                   r                      w                       x
 *   conversation    read its chat          write in its chat       use its terminal
 *   folder          list, show, download   import, change          -
 *   secret          -                      -                       be handed to a conversation
 *
 * A type of step 2 plugs in the same way: declare it, with no `stored` nor `mirror` (it never had the old fields).
 *
 * A type declares how its things are found and what they are attached to (shown in "Who has access": through a
 * conversation); never what a conversation's AI may reach through them (out of scope: access.mjs).
 */
import { Refusal } from './conversations.mjs';
import { growOver, roomUsed } from './people.mjs';
import { PAGE_NAME } from './pages.mjs';

const CONVERSATION = /^[a-z][a-z0-9-]{0,31}$/;
const KEY = /^[A-Z][A-Z0-9_]{0,39}$/;
/* The types of step 2, in the resources store as folders are: no old fields (nothing to import). */
export const STEP2 = Object.freeze(['git', 'mailbox']);
/* The types of step 2b (one level each, the owner's choice): a Tether access (Slack, MCP, a browser, a mail account...)
   "Can use it", a voice box "Can make it speak", a shared machine "Can put a conversation on it". Tether keeps its own
   levels: "Can use it" says only who may give it. */
export const STEP2B = Object.freeze(['access', 'box', 'machine', 'room', 'list']);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/* A Tether target that is an access of its own: not a device nor a voice box (offered with a conversation), nor the
   requests to the AI (annotepage). */
const isAccess = (t) => Boolean(t) && t.kind !== 'device' && t.kind !== 'voicebox' && t.connector !== 'annotepage' && t.connector !== 'timers' && t.connector !== 'page';

export function declareCoreTypes(ownership, { conversations, resources, secrets, people, grants = null, tethers = () => null, boxes = () => null, rooms = () => null, binders = () => null, pages = () => null }) {
    const isMember = (email) => Boolean(email) && people?.roleOf?.(email) === 'member';
    const keyNames = () => (secrets?.list?.() ?? []).filter((k) => !k.hostOnly).map((k) => k.name);
    const folders = () => (resources?.list?.() ?? []).filter((r) => r.type === 'folder');
    const holdersOf = (key) => ((secrets?.list?.() ?? []).find((k) => k.name === key)?.conversations ?? []).map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);

    /* What a member's own conversations take together, but one. */
    const usedBy = (owner, but) => roomUsed(conversations.list().filter((c) => c.name !== but && ownership.owns(owner, `conversation:${c.name}`)), (c) => conversations.workGb?.(c) ?? 0);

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
            /* Given to it whole: nothing of it counted there before (growOver from nothing), its work folder at its full size. */
            const over = growOver(people?.quotaOf?.(owner) ?? { mb: 0, diskGb: 0, cpus: 0 }, usedBy(owner, name), { mb: 0, diskGb: 0, cpus: 0 }, { mb: thing.memoryMb ?? 0, diskGb: (thing.diskGb ?? 0) + (conversations.workGb?.(thing) ?? 0), cpus: thing.cpus ?? 1 });
            if (over?.none) throw new Refusal(409, `${owner} has no room for conversations of its own: give it some first (Settings > Accounts).`);
            if (over?.past) throw new Refusal(409, `${owner} is past its room already (${over.used}${over.unit ? ` ${over.unit}` : ''} of ${over.what} used of ${over.of}${over.unit ? ` ${over.unit}` : ''}): nothing more can be given to it until it is back under.`);
            if (over) throw new Refusal(409, `Not enough ${over.what} left in ${owner}'s room for this conversation.`);
        },
    });

    ownership.declare('folder', {
        route: 'resources', name: CONVERSATION, letters: 'rw', missing: 'No such folder.',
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
    });

    /* ---------- STEP 2: each type declared once, through its own store ---------- */
    const resourcesOf = (kind) => (resources?.list?.() ?? []).filter((r) => r.type === kind);
    const resourceType = (kind, word, levels, attach) => ({
        route: undefined, name: CONVERSATION, letters: levels.at(-1).letters, missing: `No such ${word}.`, levels, attach,
        find: (name) => { const r = resources?.get?.(name); return r?.type === kind ? r : undefined; },
        all: () => resourcesOf(kind),
        stamp: (r) => r.createdAt,
        attachedTo: (name) => Object.entries(resourcesOf(kind).find((r) => r.name === name)?.attachments ?? {}).map(([conversation, access]) => ({ conversation, level: access === 'write' ? 'write' : 'read' })),
    });
    const NONE = { id: 'none', label: 'Nothing', word: 'set-who-none', letters: '' };
    const READ = { id: 'read', label: 'Read', word: 'set-who-read', letters: 'r' };
    const WRITE = { id: 'write', label: 'Write', word: 'set-who-write', letters: 'rw' };
    ownership.declare('git', resourceType('git', 'repository', [NONE, READ, WRITE], { read: 'r', write: 'w' }));
    /* A mailbox is read only here (nothing sends or files from it). */
    ownership.declare('mailbox', resourceType('mailbox', 'mailbox', [NONE, READ], { read: 'r' }));
    /* ---------- STEP 2b: one level each ---------- */
    const USE = { id: 'use', label: 'Can use it', word: 'set-who-can-use', letters: 'x' };
    const tetherOf = () => { try { return tethers()?.store() ?? null; } catch { return null; } };
    ownership.declare('access', {
        name: SLUG, letters: 'x', missing: 'No such access.', levels: [NONE, USE], attach: { use: 'x' },
        find: (id) => { const t = tetherOf()?.target(id); return isAccess(t) ? t : undefined; },
        all: () => (tetherOf()?.targets() ?? []).filter(isAccess),
        nameOf: (t) => t.id, stamp: (t) => t.created,
        /* What its conversations hold of it stays Tether's own (its levels); "use" says who may give it. */
        attachedTo: (id) => Object.entries(tetherOf()?.target(id)?.grants ?? {}).filter(([who, g]) => who.startsWith('conversation:') && g?.level).map(([who]) => ({ conversation: who.slice(13), level: 'use' })),
    });
    const boxList = () => { try { return boxes()?.all() ?? []; } catch { return []; } };
    /* A voice box: r its state, w make it speak, x let its conversation's AI cast through it (19-12: its owner's or an
       administrator's to give -- a line for that conversation, boxes.mjs castRights; never a person's level). */
    ownership.declare('box', {
        name: UUID, letters: 'rwx', missing: 'No such voice box.', levels: [NONE, { id: 'speak', label: 'Can make it speak', word: 'set-who-can-speak', letters: 'rw' }], attach: { speak: 'w' },
        find: (id) => boxList().find((b) => b.id === id),
        all: () => boxList(),
        nameOf: (b) => b.id, stamp: (b) => b.createdAt,
        attachedTo: (id) => { const b = boxList().find((x) => x.id === id); return b?.conversation ? [{ conversation: b.conversation, level: 'speak' }] : []; },
    });
    /* A shared machine is there while a conversation lives in it (its name); its lines go when the last one leaves. */
    /* (One moving out of it still counts: its machine is there until it is really removed.) */
    const machineNames = () => [...new Set(conversations.list().flatMap((c) => [c.sharedMachine, c.movingOutOf?.sharedMachine]).filter((m) => typeof m === 'string' && m))];
    ownership.declare('machine', {
        name: CONVERSATION, letters: 'x', missing: 'No such shared machine.', levels: [NONE, { id: 'use', label: 'Can put a conversation on it', word: 'set-who-can-place', letters: 'x' }], attach: { use: 'x' },
        find: (name) => (machineNames().includes(name) ? { name } : undefined),
        all: () => machineNames().map((name) => ({ name })),
        attachedTo: (name) => conversations.list().filter((c) => c.sharedMachine === name).map((c) => ({ conversation: c.name, level: 'use' })),
    });
    /* A conversation made for, or moved by, a member into a shared machine that is there: only if that member may use it. */
    /* ---------- STEP 4: a room, a list -- the same design ---------- */
    const roomList = () => { try { return rooms()?.list() ?? []; } catch { return []; } };
    ownership.declare('room', {
        name: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, letters: 'rw', missing: 'No such room.',
        levels: [NONE, READ, { id: 'post', label: 'Post', word: 'set-who-post', letters: 'rw' }], attach: { post: 'w' },
        find: (id) => roomList().find((r) => r.id === id), all: () => roomList(), nameOf: (r) => r.id, stamp: (r) => r.at,
        attachedTo: (id) => (roomList().find((r) => r.id === id)?.members ?? []).filter((m) => m.kind === 'ai' && m.ref).map((m) => ({ conversation: m.ref, level: 'post' })),
    });
    const listList = () => { try { return binders()?.lists() ?? []; } catch { return []; } };
    ownership.declare('list', {
        name: SLUG, letters: 'rw', missing: 'No such list.', levels: [NONE, READ, WRITE], attach: { read: 'r', write: 'w' },
        find: (id) => listList().find((l) => l.id === id), all: () => listList(), nameOf: (l) => l.id, stamp: (l) => l.created,
        /* (Its conversations: the table's lines, the one component's.) */
        attachedTo: (id) => (grants?.on?.(`list:${id}`) ?? []).filter((g) => g.subject.startsWith('conversation:')).map((g) => ({ conversation: g.subject.slice(13), level: g.rights.includes('w') ? 'write' : 'read' })),
    });
    /* A INTERACTIVE DISPLAY (pages.mjs): r its state and its screen, w its settings and the conversations on it (the frames are the
       link, as a voice box's conversation is). Its tools reach a conversation only through that link (tethers.mjs). */
    const pageList = () => { try { return pages()?.assets() ?? []; } catch { return []; } };
    ownership.declare('page', {
        name: /^[0-9a-f]{20}$/, letters: 'rw', missing: `No such ${PAGE_NAME.toLowerCase()}.`,
        levels: [NONE, READ, { id: 'show', label: 'Can show on it', word: 'set-who-can-show', letters: 'rw' }], attach: { show: 'w' },
        find: (id) => pageList().find((p) => p.id === id), all: () => pageList(), nameOf: (p) => p.id, stamp: (p) => p.created,
        attachedTo: (id) => (pageList().find((p) => p.id === id)?.conversations ?? []).map((conversation) => ({ conversation, level: 'show' })),
    });
    /* A MEMBER'S OWN CONVERSATION COMES INTO A ROOM: its owner is given the room (read, post) -- the owner's word:
       "access given automatically". Nothing taken when it leaves. */
    const roomJoined = (id, convs) => {
        for (const c of convs) {
            const owner = ownership.ownerAtUse(`conversation:${c}`);
            if (!isMember(owner) || ownership.may(owner, `room:${id}`, 'w')) continue;
            /* Through the one component's own writer: queued per room, said in What happened. */
            void ownership.setEntry(`room:${id}`, `person:${owner}`, 'post', { actor: 'clavarium' }).catch(() => { /* the type refuses it: none */ });
        }
    };
    /* A LIST'S CONVERSATIONS AND API KEYS (#431): kept by Binder on each list (its own store, read by an older release
       and by its keeper), and in the one table, so that the one component decides -- brought in step at a start and
       after every change Binder makes (binders.mjs, grantsChanged). */
    const syncLists = () => {
        let n = 0;
        for (const l of listList()) {
            const wanted = {};
            for (const [who, g] of Object.entries(l.grants ?? {})) { const v = typeof g === 'string' ? g : g?.access ?? g?.level; if (/^(conversation|apikey):/.test(who) && (v === 'read' || v === 'write')) wanted[who] = v === 'write' ? 'rw' : 'r'; }
            if (ownership.links(`list:${l.id}`, ['conversation', 'apikey'], wanted)) n += 1;
        }
        return n;
    };
    return { roomJoined, syncLists };
}
