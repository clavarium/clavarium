/* ACCESS: ONE CHECK (#431, CONVENTIONS.md "Access: ONE check"). For a member, the only thing that decides access, on
 * every route it may reach: the route table below declares, for each route, the TARGETS a request touches -- a
 * conversation or an asset, with the letter it needs -- and `gate` checks each one against the one POSIX-like
 * decision (ownership.mjs, may: administrator first, then owner, access group and its level, named entries; default
 * no). No other check, no per-route special case: a route not in the table is refused, and a route in it runs only
 * after the gate passed (main.mjs, before any handler; test/access-gate.test.mjs enumerates them).
 *
 * The model, in short:
 *   - POSIX is between the person (or an API client) and OUR THINGS: a conversation, an asset.
 *   - A LINK between a conversation and something else (an asset attached, a card's owner, a room's AI) is a
 *     SETTING: changing it is a request on the things it modifies -- attaching A to C needs w on C (its settings)
 *     and A's own letter for that level; taking it off, w on C.
 *   - A side effect that writes INTO another conversation (a card given to it, words handed to it by a room) is a
 *     request on that conversation: w on it.
 *   - What a conversation's AI does with what is attached to it is out of scope.
 * Answers say only what the member may read (the handlers filter on the way out, by `request.member`).
 *
 * A target: { asset, letter } with letter
 *   'r' | 'w' | 'x' -- that right on it (ownership.may);
 *   'own'           -- its owner (a chown, a chmod: who has access to it; its machine's life, its deletion);
 *   'self'          -- `asset` names this member itself (a card's owner given in its own name);
 *   'name'          -- `asset` is a person or a group this member may name (its own groups, the people in them):
 *                      no address of its own choosing, so no account is ever revealed;
 *   'chgrp' / 'edit' -- its owner's changes of who has access (`group`; `subject` at `level`), as ownership.mjs says;
 *   'never'         -- an administrator's act only (said by `why`);
 *   'any'           -- one of `of` (each a target as above, each asked of the same decision): a call waiting for a
 *                      person, decided by the owner of its conversation or of the access it uses (#510).
 * Administrators are not looked at here: they reach everything, as before. */

const NAME = '([a-z][a-z0-9-]{0,31})';
const UUID = '([0-9a-f-]{36})';
const conv = (name) => `conversation:${name}`;
const never = (why) => [{ asset: '', letter: 'never', why }];
/* Its settings: w on it (its owner too goes by its line). */
const settings = (hit) => [{ asset: conv(hit[1]), letter: 'w' }];

/* Each line: method, route, its targets (hit, body, ctx) -> [target], and `body: true` when they need the JSON body
   (read by the dispatcher before the gate). An empty list: nothing of anyone's, or an answer filtered by the
   handler to what this member may read (its list), or what is kept per person under its own name (its desk). */
/* Dictation, a phrase or a wake word's clip: w on the conversation or the room it is said in (?c=, ?room=). */
const dictating = (ctx) => (ctx.roomAsked?.() ? [{ asset: `room:${ctx.roomAsked()}`, letter: 'w' }]
    : ctx.conversationAsked?.() ? [{ asset: conv(ctx.conversationAsked()), letter: 'w' }] : never('Dictation is for a conversation or a room: name it.'));
/* The targets of a call waiting for a person (#510): its conversation's owner, or the owner of the access it uses. */
function decideTargets(b, ctx) {
    const q = ctx.approval?.(String(b?.id ?? ''));
    if (!q) return never('This request is no longer waiting.');
    /* A SETTING ITS AI PROPOSES (#618, proposals.mjs): the rights its registry names for that item -- a machine's
       size, its owner's; an access, w on the conversation and that asset's own right for that level (as Settings
       asks them). Its own conversation's only: the target is the one Clavarium gives, the agent a conversation. */
    if (q.verb === 'propose') {
        const agent = String(q.agent?.id ?? '');
        if (q.target?.id !== 'settings' || !agent.startsWith('conversation:')) return never('This proposal is not one of a conversation\'s settings.');
        return ctx.proposalGate?.(agent.slice('conversation:'.length), q.card) ?? never('Proposals are not available here.');
    }
    const asset = q.target?.id ? ctx.tetherAsset(q.target.id) : '';
    const agent = String(q.agent?.id ?? '');
    return [{ asset: '', letter: 'any', of: [...(agent.startsWith('conversation:') ? [{ asset: agent, letter: 'own' }] : []), ...(asset ? [{ asset, letter: 'own' }] : [])], why: 'Only the owner of this conversation, or of what it uses, decides this.' }];
}
export const MEMBER_ROUTES = Object.freeze([
    ['GET', /^\/api\/conversations$/, () => []],
    /* The Access page's overview (#506): answered with what this member may read only (accessmap.mjs). */
    ['GET', /^\/api\/access\/overview$/, () => []],
    ['POST', /^\/api\/conversations$/, () => []],
    ['GET', /^\/api\/tools$/, () => []],
    ['GET', /^\/api\/desktop$/, () => []],
    ['PUT', /^\/api\/desktop$/, () => []],
    ['GET', /^\/api\/talk\/words$/, () => []],
    /* Its own page's language (#515): its own account's only -- nothing of anyone's. */
    ['GET', /^\/api\/me\/lang$/, () => []],
    ['POST', /^\/api\/me\/lang$/, () => []],
    /* DICTATION (#510): whether it is there, for anyone; a phrase made text, for the conversation it is said in (?c=): w on it. */
    ['GET', /^\/api\/voice$/, () => []],
    ['POST', /^\/api\/voice$/, (h, b, ctx) => dictating(ctx)],
    /* Its wake word's clip heard again (POST /api/voice/wake, 16-12): as a phrase, for that conversation or room. */
    ['POST', /^\/api\/voice\/wake$/, (h, b, ctx) => dictating(ctx)],
    /* An answer read aloud (POST /api/voice/speak, 16-12): as dictation, for the conversation or room it is read in. */
    ['POST', /^\/api\/voice\/speak$/, (h, b, ctx) => dictating(ctx)],
    /* A conversation: its chat read (r), written in (w). */
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk/search$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk/tags$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['GET', new RegExp(`^/api/conversations/${NAME}/talk/topic$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk/remind$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk/file$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    /* Its chat's other actions -- a reaction, a pin, a split, the tool invited: w on it, as writing. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/talk/(react|pin|split|invite|topic|retag)$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    /* Its health: who may change its settings (TWO LEVELS, 19-12): one who only reads it is never called for its machine. */
    ['GET', new RegExp(`^/api/conversations/${NAME}/health$`), settings],
    /* A tool's sign-in code pasted (signincode.mjs): typed into its terminal, so x on it -- as the members' older page had it. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/signin-code$`), (h) => [{ asset: conv(h[1]), letter: 'x' }]],
    /* Its terminal that does not come, though its machine runs (16-12): its channel closed and opened again, its tmux
       looked at -- what its screen does to come back; one who writes in it may ask (the other screens are carried
       over, bridge.mjs). Its machine restarted: its owner's (above). */
    ['POST', new RegExp(`^/api/conversations/${NAME}/terminal/repair$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    /* Its settings: w on it. Its machine's life and its deletion: its owner's. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/title$`), settings],
    ['POST', new RegExp(`^/api/conversations/${NAME}/chat-name$`), settings],
    ['POST', new RegExp(`^/api/conversations/${NAME}/health/seen$`), settings],
    ['POST', new RegExp(`^/api/conversations/${NAME}/sleep$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/resume$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/restart$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    /* Its fresh start (18-12): its owner's, as its restart; its AI asks its own through its docket, never through this. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/fresh-start$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/erase$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    /* Its machine: its owner starts, stops or cuts it off, or sizes it within its room; the rest is an administrator's. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/machine$`), (h, b) => [{ asset: conv(h[1]), letter: 'own' },
        ...((typeof b?.action === 'string' && !['start', 'stop', 'force'].includes(b.action)) || ['machineMb', 'machineDiskGb', 'machineCpus', 'watchdog', 'escalate'].some((k) => b?.[k] !== undefined) ? never('This is for administrators.') : [])], true],
    /* Its kept work folder's size (#509): its owner's, as its machine's size (within its room: api.mjs). */
    ['GET', new RegExp(`^/api/conversations/${NAME}/work-size$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/work-size$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    /* Its history (retention.mjs): seen by who reads it; archived, deleted or restored by its owner -- it removes data. */
    ['GET', new RegExp(`^/api/conversations/${NAME}/history$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/history$`), (h) => [{ asset: conv(h[1]), letter: 'own' }]],
    /* Its timers (#715): seen by who reads it; more time or stopped by who writes in it. */
    ['GET', new RegExp(`^/api/conversations/${NAME}/timers$`), (h) => [{ asset: conv(h[1]), letter: 'r' }]],
    ['POST', new RegExp(`^/api/conversations/${NAME}/timers/([^/]{1,64})/(extend|stop|lap)$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    /* Its meal planning (#715, phase 2): the same rights. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/plan/(delay|done|cancel)$`), (h) => [{ asset: conv(h[1]), letter: 'w' }]],
    /* Undo a no to a setting its AI proposed (#618): the rights of saying yes to it, as its registry names them. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/proposals/undo$`), (h, b, ctx) => ctx.proposalUndoGate?.(h[1], b?.token) ?? never('Proposals are not available here.'), true],
    /* Its folders and keys: listed (filtered), made (its own), removed or replaced (its owner). */
    /* Its own address (16-12): nothing of anybody else. */
    ['GET', /^\/api\/me$/, () => []],
    ['GET', /^\/api\/resources$/, () => []],
    /* Its mailboxes' state (16-12): filtered (api.mjs), what it may read. */
    ['GET', /^\/api\/mailboxes$/, () => []],
    /* A mail cited by its reference (16-12, members see every asset as an administrator does): let through; the one
       gate is mailref.mjs's may(target) -- a read on that mailbox, its own or through a conversation it reads (api.mjs). */
    ['GET', /^\/api\/mail\/(open|page)$/, () => []],
    ['POST', /^\/api\/resources$/, () => []],
    ['POST', new RegExp(`^/api/resources/${NAME}/remove$`), (h) => [{ asset: `folder:${h[1]}`, letter: 'own' }]],
    ['GET', /^\/api\/secrets$/, () => []],
    ['POST', /^\/api\/secrets$/, () => []],
    ['POST', /^\/api\/secrets\/([A-Z][A-Z0-9_]{0,39})\/(replace|remove)$/, (h) => [{ asset: `secret:${h[1]}`, letter: 'own' }]],
    /* A LINK: an asset attached to a conversation (w on it), at a level its own letter allows; taken off: w on it. */
    ['POST', new RegExp(`^/api/conversations/${NAME}/resources$`), (h, b, ctx) => {
        const name = String(b?.resource ?? ''); const access = String(b?.access ?? '');
        if (b?.shared === true) return never('A second writer is an administrator\'s choice.');
        const asset = ctx.resourceAsset(name);
        /* (Handed on: its own right on the folder -- never one it has only through a conversation, 16-12.) */
        return [{ asset: conv(h[1]), letter: 'w' }, ...(access === 'read' ? [{ asset, letter: 'give', right: 'r' }] : access === 'write' ? [{ asset, letter: 'give', right: 'w' }] : [])];
    }, true],
    ['POST', new RegExp(`^/api/conversations/${NAME}/secrets$`), (h, b) => [{ asset: conv(h[1]), letter: 'w' }, ...(b?.attached === true ? [{ asset: `secret:${String(b?.secret ?? '')}`, letter: 'x' }] : [])], true],
    /* WHO HAS ACCESS TO A THING (a chmod, a chgrp): its owner's. A person or a group named: one it may name. Its
       owner changed (a chown): an administrator's. */
    ['GET', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/access$/, (h, b, ctx) => [{ asset: ctx.asset(h[1], h[2]), letter: 'own' }]],
    ['PUT', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/(group|access|owner)$/, (h, b, ctx) => {
        const asset = ctx.asset(h[1], h[2]);
        if (h[3] === 'owner') return never('Only an administrator changes an owner.');
        /* Its owner's acts, as the component says them (ownership.mjs, mayChgrp, mayEdit): a group it is in or the one
           it has; one it may name, or one already there. */
        if (h[3] === 'group') return [{ asset, letter: 'chgrp', group: String(b?.group ?? '') }];
        return [{ asset, letter: 'edit', subject: ctx.subjectOf(b), level: String(b?.level ?? '') }];
    }, true],
    /* ROOMS: listed (filtered), read (r), posted in (w) -- and the words handed to its AIs write into each of their
       conversations: w on each one named, or on every AI of the room when none is. */
    ['GET', /^\/api\/rooms$/, () => []],
    ['GET', new RegExp(`^/api/rooms/${UUID}/talk$`), (h) => [{ asset: `room:${h[1]}`, letter: 'r' }]],
    ['GET', new RegExp(`^/api/rooms/${UUID}/file$`), (h) => [{ asset: `room:${h[1]}`, letter: 'r' }]],
    /* What an AI of the room showed or cited there (#member rooms, 14-12): read by whoever reads the room, as its page offers it;
       the file itself is read with that AI's conversation's rights, and only when it was shown in this room (rooms.shownFile). */
    ['GET', new RegExp(`^/api/rooms/${UUID}/shown$`), (h) => [{ asset: `room:${h[1]}`, letter: 'r' }]],
    ['POST', new RegExp(`^/api/rooms/${UUID}/talk$`), (h, b, ctx) => [{ asset: `room:${h[1]}`, letter: 'w' }, ...ctx.roomAIs(h[1], b?.to).map((c) => ({ asset: conv(c), letter: 'w' }))], true],
    /* INTERACTIVE DISPLAYS (pages.mjs, an asset of type page): listed (filtered) and made by anyone (its maker owns it); one is
       read (r), changed (w: title, style, who opens it), removed by its owner; a conversation put on it or taken off is a
       link: w on the page and w on the conversation. */
    ['GET', /^\/api\/pages$/, () => []],
    ['POST', /^\/api\/pages$/, () => []],
    ['GET', /^\/api\/pages\/([0-9a-f]{20})$/, (h) => [{ asset: `page:${h[1]}`, letter: 'r' }]],
    ['PUT', /^\/api\/pages\/([0-9a-f]{20})$/, (h) => [{ asset: `page:${h[1]}`, letter: 'w' }]],
    ['DELETE', /^\/api\/pages\/([0-9a-f]{20})$/, (h) => [{ asset: `page:${h[1]}`, letter: 'own' }]],
    ['POST', /^\/api\/pages\/([0-9a-f]{20})\/(attach|detach)$/, (h, b) => [{ asset: `page:${h[1]}`, letter: 'w' }, { asset: conv(String(b?.conversation ?? '')), letter: 'w' }], true],
    ['POST', /^\/api\/pages\/([0-9a-f]{20})\/revoke$/, (h) => [{ asset: `page:${h[1]}`, letter: 'w' }]],
    ['POST', /^\/api\/pages\/([0-9a-f]{20})\/open$/, (h) => [{ asset: `page:${h[1]}`, letter: 'r' }]],
    /* TETHER ACCESSES AND VOICE BOXES (#431, the owner's word): the same screens, filtered -- the accesses it may use
       or owns, given to a conversation (a link: the access used, w on the conversation; taken back, w on it), removed
       by its owner; a voice box managed by its owner, moved to a conversation it may write in. */
    ['GET', /^\/api\/tether$/, () => []],
    ['POST', /^\/api\/tether\/level$/, (h, b, ctx) => {
        const agent = String(b?.agent ?? '');
        if (!agent.startsWith('conversation:')) return never('An access is given here to a conversation.');
        /* (A voice box handed on: its own right on it, never one it has through a conversation -- 16-12.) */
        return [{ asset: agent, letter: 'w' }, ...(b?.level ? [ctx.tetherAsset(b?.target).startsWith('box:') ? { asset: ctx.tetherAsset(b?.target), letter: 'give', right: 'w' } : { asset: ctx.tetherAsset(b?.target), letter: 'x' }] : [])];
    }, true],
    /* A CALL WAITING FOR A PERSON (#510: the Send of a mail its AI wrote, any act of an access that asks first): decided
       by the owner of the conversation that asks, or of the access it uses -- nobody else. */
    ['POST', /^\/api\/tether\/decide$/, (h, b, ctx) => decideTargets(b, ctx), true],
    /* THE USB AUTHORIZATION WINDOW (27-12, usbwindow.mjs): each person's own -- opened, stopped, read, its trace kept -- with nothing
       of anyone else's; "until stopped" (minutes 0) is an administrator's. Its yes for a call waiting is the decision of a call
       waiting (same targets: the owner of the conversation that asks, or of what it uses), and only inside the window (the handler). */
    ['GET', /^\/api\/usb-window$/, () => []],
    ['POST', /^\/api\/usb-window$/, (h, b) => (Number(b?.minutes) === 0 ? never('« Until stopped » is for administrators.') : [])],
    ['POST', /^\/api\/usb-window\/(stop|audit)$/, () => []],
    ['POST', /^\/api\/usb-window\/decide$/, (h, b, ctx) => decideTargets(b, ctx), true],
    /* AN AUTONOMY STOPPED (#515, its banner's Stop): as a call waiting is decided -- the owner of the conversation that
       holds it, or of an access it uses. Every autonomy at once (no id): an administrator's. */
    ['POST', /^\/api\/tether\/lease-stop$/, (h, b, ctx) => {
        if (!b?.id) return never('Stopping every autonomy is for administrators.');
        const l = ctx.lease?.(String(b.id));
        if (!l) return never('This autonomy is no longer running.');
        const agent = String(l.agent ?? '');
        const assets = [...new Set((l.lines ?? []).map((x) => ctx.tetherAsset(String(x?.target ?? ''))).filter(Boolean))];
        return [{ asset: '', letter: 'any', of: [...(agent.startsWith('conversation:') ? [{ asset: agent, letter: 'own' }] : []), ...assets.map((a) => ({ asset: a, letter: 'own' }))], why: 'Only the owner of this conversation, or of what it uses, stops this.' }];
    }, true],
    /* AN ACCESS'S MAIL, CONTACTS OR AGENDA, SHOWN IN ITS PANEL (16-12, the owner's bug: a member's own mailbox said
       "for administrators"): read-only views, nothing changed. Its owner (or one given it) -- or one who reads a
       conversation it is given to, as that conversation's lists: never more than was given there. */
    ['POST', /^\/api\/tether\/(mail-list|mail-read|contacts|contact|agenda|calendars|files-list)$/, (h, b, ctx) => {
        const asset = ctx.tetherAsset(b?.target);
        if (!asset.startsWith('access:')) return never('This is for administrators.');
        return [{ letter: 'any', of: [{ asset, letter: 'x' }, ...ctx.tetherGivenTo(b?.target).map((c) => ({ asset: conv(c), letter: 'r' }))], why: `Not shared with you for that: access ${asset.slice(7)} (read).` }];
    }, true],
    /* AN ONLINE FOLDER'S FILE, DOWNLOADED (28-12): the same right as its list -- the access (x), or a conversation it is given to (r). */
    ['GET', /^\/api\/tether\/files-download$/, (h, b, ctx) => {
        const asset = ctx.tetherAsset(ctx.query?.get('target'));
        if (!asset.startsWith('access:')) return never('This is for administrators.');
        return [{ letter: 'any', of: [{ asset, letter: 'x' }, ...ctx.tetherGivenTo(ctx.query?.get('target')).map((c) => ({ asset: conv(c), letter: 'r' }))], why: `Not shared with you for that: access ${asset.slice(7)} (read).` }];
    }],
    /* AN ACCESS RENAMED (28-12): its owner's, as removing it is. */
    ['POST', /^\/api\/tether\/rename-target$/, (h, b, ctx) => [{ asset: ctx.tetherAsset(b?.target), letter: 'own' }], true],
    ['POST', /^\/api\/tether\/remove-target$/, (h, b, ctx) => [{ asset: ctx.tetherAsset(b?.target), letter: 'own' }], true],
    ['GET', /^\/api\/boxes$/, () => []],
    ['GET', new RegExp(`^/api/boxes/${UUID}/wake$`), (h) => [{ asset: `box:${h[1]}`, letter: 'own' }]],
    /* Its conversation's AI may cast through it (19-12): a right handed on, so the giver's own x on the box -- its owner,
       an administrator; never one who only makes it speak. */
    ['POST', new RegExp(`^/api/boxes/${UUID}/cast-right$`), (h) => [{ asset: `box:${h[1]}`, letter: 'give', right: 'x' }]],
    ['POST', new RegExp(`^/api/boxes/${UUID}/(rename|place|zone|volume|revoke|reboot|alert|wifi-scan|wifi-join|wifi-known|wifi-add|wifi-forget|journal|wake-mode|wake-erase|test-sound|test-mic|test-result|voice|test-voice|night|volume-by|update-mode|language|word|cast-device)$`), (h) => [{ asset: `box:${h[1]}`, letter: 'own' }]],
    /* Moved to a conversation (w on it) or to a room (13-12: w there, as posting in it; was checked as a conversation
       named room:<id>, and always refused). */
    ['POST', new RegExp(`^/api/boxes/${UUID}/move$`), (h, b) => { const to = String(b?.conversation ?? ''); return [{ asset: `box:${h[1]}`, letter: 'own' },
        ...(!to ? [] : /^room:[0-9a-f-]{36}$/.test(to) ? [{ asset: to, letter: 'w' }] : [{ asset: conv(to), letter: 'w' }])]; }, true],
    /* LISTS, by Binder's own route: each op on the list it acts on (found as the store finds it), and the
       conversations a card's owners name (a card given to a conversation tells it: w on it). */
    ['POST', /^\/api\/binder$/, (h, b, ctx) => binderTargets(String(b?.op ?? ''), b?.args && typeof b.args === 'object' ? b.args : {}, ctx), true],
    /* FILES: a folder, a repository or a mailbox read (r) or written (w); a conversation's work folder, its terminal's
       (x) or its owner's. */
    ['GET', /^\/api\/files$/, (h, b, ctx) => ctx.filesTargets('r')],
    ['GET', /^\/api\/files\/(download|page|thumb|text)$/, (h, b, ctx) => ctx.filesTargets('r')],
    ['POST', /^\/api\/files\/(import|make|move|remove|rename|save|taken)$/, (h, b, ctx) => ctx.filesTargets('w')],
    /* BACKUPS (#609, backups.mjs): their target is this server itself -- its settings, a pass, a whole restore -- whose
       w is an administrator's alone. Declared here so that no later line lets one through. */
    ['GET', /^\/api\/backup$/, () => never('Backups are this server\'s: for administrators.')],
    ['GET', /^\/api\/backup\/(ssh-key|snapshots|restore)$/, () => never('Backups are this server\'s: for administrators.')],
    ['POST', /^\/api\/backup\/(test|setup|change|rekey|now|connect|restore|rebuild)$/, () => never('Backups are this server\'s: for administrators.')],
]);

const RECORD_WRITES = ['edit', 'move', 'note', 'attach', 'detach', 'archive', 'approve', 'delete', 'edit-note'];
/* A card's owners: itself by name ('me' too), or conversations -- each written into (w). */
const ownersTargets = (owners) => (Array.isArray(owners) ? owners : owners === undefined || owners === null ? [] : [owners]).map((o) => String(o ?? '').trim()).filter((o) => o && o !== 'me')
    .map((o) => (o.startsWith('conversation:') ? { asset: o, letter: 'w' } : { asset: o, letter: 'self' }));
export function binderTargets(op, a, ctx) {
    if (op === 'lists') return [];
    if (op === 'show') return [{ asset: `list:${ctx.listId(a.list) ?? ''}`, letter: 'r' }];
    if (op === 'get') return [{ asset: `list:${ctx.recordList(a.id) ?? ''}`, letter: 'r' }];
    /* "This is me" on a People list: the reader's own say, theirs alone -- reading the list is enough (19-12, #648). */
    if (op === 'me') return [{ asset: `list:${ctx.listId(a.list) ?? ''}`, letter: 'r' }];
    if (op === 'add') return [{ asset: `list:${ctx.listId(a.list) ?? ''}`, letter: 'w' }, ...ownersTargets(a.owners)];
    if (RECORD_WRITES.includes(op)) return [{ asset: `list:${ctx.recordList(a.id) ?? ''}`, letter: 'w' }, ...ctx.recordOwners(a.id).map((o) => ({ asset: o, letter: 'w' })), ...ownersTargets(a.owners)];
    return never('This is for administrators.');
}

/* The route a member's request takes: { line, hit } or null (refused: not in the table). */
export function memberRoute(method, pathname) {
    for (const line of MEMBER_ROUTES) {
        if (line[0] !== method) continue;
        const hit = line[1].exec(pathname);
        if (hit) return { line, hit, needsBody: line[3] === true };
    }
    return null;
}

/* THE GATE: every target checked; the first one missing refuses, named. `check(target)` -> boolean is the one
   decision (main.mjs: ownership.may and its owner, for this member). Each call is noted (the enumeration test). */
export const gateLog = [];
export function gate(targets, check) {
    gateLog.push(targets); if (gateLog.length > 500) gateLog.shift();
    for (const t of targets) {
        if (t.letter === 'never') return { ok: false, why: t.why ?? 'This is for administrators.' };
        if (t.letter === 'any') { if (!(t.of ?? []).some((x) => x.asset && check(x))) return { ok: false, why: t.why ?? 'This is for administrators.', missing: t }; continue; }
        if (!t.asset || !check(t)) return { ok: false, why: refusalOf(t), missing: t };
    }
    return { ok: true };
}
const refusalOf = (t) => {
    const [type, name] = [String(t.asset).slice(0, String(t.asset).indexOf(':')), String(t.asset).slice(String(t.asset).indexOf(':') + 1)];
    if (t.letter === 'own') return `Only its owner does that (${type} ${name}).`;
    if (t.letter === 'name' || t.letter === 'self') return 'Only one of your groups, or someone in them.';
    return `Not shared with you for that: ${type || 'thing'} ${name || '?'} (${t.letter}).`;
};

/* What of a conversation a member's list shows: what the list draws, never what is the server's (its keys, its
   folders, its machine's user, its wake-ups, its answerer). */
export const MEMBER_FIELDS = Object.freeze(['name', 'title', 'chatName', 'group', 'tool', 'toolLabel', 'phase', 'step', 'progress', 'error', 'asleep', 'stopped', 'owner', 'memoryMb', 'cpus', 'diskGb', 'voiceMark', 'hidden']);
export function memberView(c, rights, email) {
    return {
        ...Object.fromEntries(MEMBER_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])),
        mine: c.owner === email,
        /* Its settings for one it may write in (#431 step 4). */
        manage: rights.includes('w'),
        parts: { terminal: rights.includes('x'), chat: rights.includes('r') ? (rights.includes('w') ? 'write' : 'read') : null },
    };
}
