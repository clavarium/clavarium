/* THE ACCESS PAGE'S OVERVIEW (#506): who owns what, who reaches what, what is linked to what -- read whole from the
 * one component (ownership.mjs: its records, its table's lines through `answer`, its types' `attachedTo`, and
 * `effectiveAccess` for a person's reach). Nothing is decided here: a member's answer keeps only the things the one
 * decision lets it read (`may`), the lines between two of them, and what concerns itself or its groups.
 *
 *   people   persons, groups, paired devices        { id, kind, name, email?, role?, members? }
 *   things   conversations and assets               { id, type, title, owner, group, key? }
 *   links    a right or a link, with its reason     { from, to, kind: owner|group|named|device|attached, level }
 *   reach    what a person reaches, and why         { 'person:x': [{ asset, why, through }] }
 *   levels   each type's levels, by id              { type: [{ id, label, word, letters }] }
 *
 * Its types, in the order the page lists them. A room is a conversation-like place of its own (not here). */
export const OVERVIEW_TYPES = Object.freeze(['conversation', 'folder', 'git', 'mailbox', 'secret', 'access', 'box', 'machine', 'list']);

const low = (s) => String(s ?? '').trim().toLowerCase();

/* `ownership`: the one component. `accounts()`: [{ email }]. `people`: roles and groups. `devices()`: paired devices
   ({ id, label, grants: [{ asset, rights }] }). `title(type, thing, name)`: the name a person reads. `member`: the
   member asking ({ email, may(asset, letter) }), or null for an administrator. */
export function accessOverview({ ownership, accounts = () => [], people = null, devices = () => [], title = () => '', member = null }) {
    const roleOf = (e) => people?.roleOf?.(e) ?? 'admin';
    const groups = people?.groups?.() ?? [];
    const levels = {};
    const things = []; const links = [];
    for (const type of OVERVIEW_TYPES) {
        const spec = ownership.type(type);
        if (!spec) continue;
        levels[type] = spec.levels.map(({ id, label, word, letters }) => ({ id, label, word, letters }));
        let all = [];
        try { all = spec.all?.() ?? []; } catch { all = []; }
        for (const thing of all) {
            const name = spec.nameOf ? spec.nameOf(thing) : thing?.name;
            if (typeof name !== 'string' || !name) continue;
            const id = `${type}:${name}`;
            if (!ownership.thing(id)) continue;
            const rec = ownership.record(id) ?? {};
            things.push({ id, type, name, title: title(type, thing, name) || name, owner: rec.owner ?? null, group: rec.group ?? null });
            /* Who has it among people: its owner, its access group at its level, the persons and groups named. */
            let got = null;
            try { got = ownership.answer(id, { admin: true }); } catch { got = null; }
            if (rec.owner) links.push({ from: `person:${rec.owner}`, to: id, kind: 'owner', level: got?.ownerLevel ?? null });
            if (got?.group) links.push({ from: `group:${got.group}`, to: id, kind: 'group', level: got.groupLevel ?? null });
            for (const e of got?.entries ?? []) links.push({ from: e.subject, to: id, kind: 'named', level: e.level });
            /* What it is attached to: a conversation using it, at a level of its type. */
            if (type !== 'conversation') {
                let att = [];
                try { att = spec.attachedTo?.(name) ?? []; } catch { att = []; }
                for (const a of att) links.push({ from: `conversation:${a.conversation}`, to: id, kind: 'attached', level: a.level });
            }
        }
    }
    const known = new Set(things.map((t) => t.id));
    /* A paired device: in the people's column, with what it was given (on the devices' own store). */
    const paired = [];
    for (const d of devices() ?? []) {
        if (!d?.id) continue;
        paired.push({ id: `pairing:${d.id}`, kind: 'device', name: d.label || d.id });
        for (const g of d.grants ?? []) if (known.has(g.asset)) links.push({ from: `pairing:${d.id}`, to: g.asset, kind: 'device', level: ownership.levelOfLetters(g.asset.split(':')[0], g.rights ?? '')?.id ?? g.rights ?? null });
    }
    const persons = (accounts() ?? []).map((a) => low(a.email)).filter(Boolean).map((email) => ({ id: `person:${email}`, kind: 'person', name: email.split('@')[0], email, role: roleOf(email) }));
    const groupNodes = groups.map((g) => ({ id: `group:${g.name}`, kind: 'group', name: g.name, members: [...(g.people ?? [])].map(low) }));
    const reachOf = (email) => things.map((t) => { const e = ownership.effectiveAccess(email, t.id); return { asset: t.id, why: e.why, through: e.through }; }).filter((r) => r.why.length || r.through.length);
    const answerLinks = links.filter((l) => known.has(l.to) && (l.from.startsWith('conversation:') ? known.has(l.from) : true));
    if (!member) {
        const reach = {};
        for (const p of persons) if (p.role === 'member') reach[p.id] = reachOf(p.email);
        return { admin: true, me: null, people: [...persons, ...groupNodes, ...paired], things, links: answerLinks, reach, levels };
    }
    /* A MEMBER: what the one decision lets it read, the lines between two of those, and itself and its groups. */
    const me = low(member.email);
    const mine = new Set([`person:${me}`, ...groupNodes.filter((g) => g.members.includes(me)).map((g) => g.id)]);
    const sees = (id) => ['r', 'x', 'own'].some((letter) => { try { return Boolean(member.may(id, letter)); } catch { return false; } });
    const shown = things.filter((t) => sees(t.id));
    const ids = new Set(shown.map((t) => t.id));
    const kept = answerLinks.filter((l) => ids.has(l.to) && (l.from.startsWith('conversation:') ? ids.has(l.from) : mine.has(l.from)));
    const reach = { [`person:${me}`]: reachOf(me).filter((r) => ids.has(r.asset)).map((r) => ({ ...r, through: r.through.filter((x) => ids.has(`conversation:${x.conversation}`)) })) };
    return {
        admin: false, me,
        people: [...persons.filter((p) => p.email === me), ...groupNodes.filter((g) => mine.has(g.id)).map((g) => ({ ...g, members: g.members }))],
        things: shown, links: kept, reach, levels,
    };
}
