/* THE ACCESS PAGE (#506, direction D): three columns -- People (persons, groups, paired devices), Conversations,
 * Assets -- the conversations and assets grouped by their owner, an owner's colour on each edge; an owner filter and a
 * search. Lines are drawn ONLY for what is touched: it lights its links (the reason written on each lit row), the rest
 * fades, and its detail opens -- the SAME detail as everywhere (app.js hands it: the asset's panel, the conversation's
 * "People with access", a device's card). Nothing is set here. On a phone: one column at a time, the detail rising
 * from the bottom with a small chain (people -> conversation -> assets), each step tappable.
 *
 * Its data: GET /api/access/overview (server/accessmap.mjs), already kept to what the person may read.
 * The pure part (`clavariumAccessModel`) is read by test/accessboard.test.mjs; text is always text. */
((root) => {
    const COL = { person: 'people', group: 'people', device: 'people', conversation: 'convs' };
    const colOf = (id) => COL[kindOfId(id)] ?? 'assets';
    function kindOfId(id) { const k = String(id).split(':')[0]; return k === 'pairing' ? 'device' : k; }
    const PALETTE = ['#3d6fb6', '#b3478f', '#2f8f5b', '#c0702a', '#6b5bd2', '#1f8a8a', '#a3412f'];

    /* ---------- the model: pure, on the overview ---------- */
    function index(data) {
        const nodes = new Map();
        for (const p of data.people ?? []) nodes.set(p.id, { ...p, col: 'people' });
        for (const t of data.things ?? []) nodes.set(t.id, { ...t, kind: t.type, col: t.type === 'conversation' ? 'convs' : 'assets' });
        const out = new Map(); const into = new Map();
        for (const l of data.links ?? []) {
            if (!nodes.has(l.from) || !nodes.has(l.to)) continue;
            (out.get(l.from) ?? out.set(l.from, []).get(l.from)).push(l);
            (into.get(l.to) ?? into.set(l.to, []).get(l.to)).push(l);
        }
        return { nodes, out, into };
    }
    const typeOf = (id) => String(id).split(':')[0];
    const lettersOf = (data, type, level) => (data.levels?.[type] ?? []).find((l) => l.id === level)?.letters ?? '';
    /* A conversation reached by its chat (w) or its terminal (x) hands what is attached to it on (ownership.effectiveAccess). */
    const handsOn = (data, l) => /[wx]/.test(lettersOf(data, 'conversation', l.level)) || l.kind === 'owner';

    /* The owners, in order: the administrators first, then each person by name. '' stands for the administrators. */
    function owners(data) {
        const set = new Set((data.things ?? []).map((t) => t.owner ?? ''));
        return [...set].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
    }
    function colourOf(data, owner) { if (!owner) return ''; const list = owners(data).filter(Boolean); return PALETTE[list.indexOf(owner) % PALETTE.length]; }

    /* What a column shows: its rows, grouped by owner for conversations and assets; kept by the owner chosen and the
       words searched (a person is kept by the search only). */
    function columns(data, { owner = null, query = '' } = {}) {
        const q = String(query ?? '').trim().toLowerCase();
        const hit = (n) => !q || [n.title, n.name, n.email].some((x) => String(x ?? '').toLowerCase().includes(q));
        const people = (data.people ?? []).filter(hit);
        const grouped = (things) => owners(data).filter((o) => owner === null || o === owner).map((o) => ({ owner: o, items: things.filter((t) => (t.owner ?? '') === o && hit(t)) })).filter((g) => g.items.length);
        const things = data.things ?? [];
        return { people, convs: grouped(things.filter((t) => t.type === 'conversation')), assets: grouped(things.filter((t) => t.type !== 'conversation')) };
    }

    /* WHAT ONE TOUCHED THING LIGHTS: each related id with its reason, and the lines between. Reasons:
       owner | group (level) | named (level) | device (level) | attached (level) | through (via) | admin | member | ingroup. */
    function related(data, id) {
        const { nodes, out, into } = index(data);
        const lit = new Map(); const lines = [];
        const light = (x, why) => { if (x !== id && nodes.has(x) && !lit.has(x)) lit.set(x, why); };
        const line = (l) => { if (!lines.some((m) => m.from === l.from && m.to === l.to)) lines.push(l); };
        const n = nodes.get(id);
        if (!n) return { lit, lines };
        const admins = [...nodes.values()].filter((p) => p.kind === 'person' && p.role === 'admin');
        const throughOf = (who, conv) => { for (const a of out.get(conv) ?? []) if (a.kind === 'attached') { light(a.to, { kind: 'through', via: conv }); line(a); } void who; };
        if (n.col === 'convs' || n.col === 'assets') {
            for (const l of into.get(id) ?? []) {
                light(l.from, l.kind === 'attached' ? { kind: 'attached', level: l.level, type: n.type } : { kind: l.kind, level: l.level, type: n.type });
                line(l);
                /* Who reaches it through a conversation it is attached to (its chat or its terminal). */
                if (l.kind === 'attached') for (const p of into.get(l.from) ?? []) if (p.kind !== 'attached' && handsOn(data, p)) { light(p.from, { kind: 'through', via: l.from }); line(p); }
            }
            if (n.col === 'convs') for (const l of out.get(id) ?? []) { light(l.to, { kind: 'attached', level: l.level, type: typeOf(l.to) }); line(l); }
            for (const a of admins) light(a.id, { kind: 'admin' });
            return { lit, lines };
        }
        if (n.kind === 'person' && n.role === 'admin') { for (const [x, m] of nodes) if (m.col !== 'people') light(x, { kind: 'admin' }); return { lit, lines }; }
        if (n.kind === 'person') {
            const groups = [...nodes.values()].filter((g) => g.kind === 'group' && (g.members ?? []).includes(n.email));
            for (const g of groups) light(g.id, { kind: 'ingroup' });
            const reach = data.reach?.[id];
            const subjects = new Set([id, ...groups.map((g) => g.id)]);
            if (reach) {
                for (const r of reach) {
                    const w = r.why?.find((x) => x.kind === 'owner') ?? r.why?.find((x) => x.kind === 'person') ?? r.why?.find((x) => x.kind === 'group');
                    if (w) light(r.asset, w.kind === 'owner' ? { kind: 'owner' } : w.kind === 'group' ? { kind: 'group', level: w.level, name: w.name, type: typeOf(r.asset) } : { kind: 'named', level: w.level, type: typeOf(r.asset) });
                    else if (r.through?.length) light(r.asset, { kind: 'through', via: `conversation:${r.through[0].conversation}`, by: r.through[0].by });
                    for (const l of into.get(r.asset) ?? []) if (subjects.has(l.from)) line(l);
                    for (const x of r.through ?? []) { const conv = `conversation:${x.conversation}`; const l = (out.get(conv) ?? []).find((m) => m.to === r.asset); if (l) line(l); for (const p of into.get(conv) ?? []) if (subjects.has(p.from)) line(p); }
                }
                return { lit, lines };
            }
        }
        /* A group, a device (or a person without its reach): its own lines, then what comes with a conversation. */
        if (n.kind === 'group') for (const m of n.members ?? []) light(`person:${m}`, { kind: 'member' });
        /* Its own lines first (a reason of its own wins over one through a conversation: #508), then the ways through. */
        for (const l of out.get(id) ?? []) { light(l.to, { kind: n.kind === 'device' ? 'device' : l.kind, level: l.level, type: typeOf(l.to), ...(l.kind === 'group' ? { name: n.name } : {}) }); line(l); }
        for (const l of out.get(id) ?? []) if (typeOf(l.to) === 'conversation' && handsOn(data, l)) throughOf(id, l.to);
        return { lit, lines };
    }

    /* The chain on a phone: the lit people, then conversations, then assets -- the touched one in its place. */
    function chain(data, id) {
        const { lit } = related(data, id);
        const ids = [id, ...lit.keys()];
        return ['people', 'convs', 'assets'].map((c) => ids.filter((x) => colOf(x) === c)).filter((l) => l.length);
    }

    /* « ONLY THE LINKED » (#508): the columns kept to the touched one and what it lights -- nothing else, not faded but
       out of the way -- the touched one first in its column; and how many were put away. */
    function onlyLinked(cols, data, focus) {
        if (!focus) return { cols, hidden: 0 };
        const { lit } = related(data, focus);
        let hidden = 0;
        const keep = (x) => { const k = x.id === focus || lit.has(x.id); if (!k) hidden += 1; return k; };
        const people = cols.people.filter(keep);
        const grouped = (groups) => {
            const out = groups.map((g) => ({ owner: g.owner, items: g.items.filter(keep) })).filter((g) => g.items.length);
            const at = out.findIndex((g) => g.items.some((t) => t.id === focus));
            if (at < 0) return out;
            const [g] = out.splice(at, 1);
            return [{ owner: g.owner, items: [...g.items.filter((t) => t.id === focus), ...g.items.filter((t) => t.id !== focus)] }, ...out];
        };
        return { cols: { people: [...people.filter((p) => p.id === focus), ...people.filter((p) => p.id !== focus)], convs: grouped(cols.convs), assets: grouped(cols.assets) }, hidden };
    }
    /* What of a column's lit rows is out of its sight (#508): above, below -- by their place in the column, its seen part
       from `top` to `bottom` (a row more than half out counts as out). */
    function offscreen(rows, top, bottom) {
        const above = []; const below = [];
        for (const r of rows) {
            const mid = (r.top + r.bottom) / 2;
            if (mid < top) above.push(r.id); else if (mid > bottom) below.push(r.id);
        }
        return { above, below };
    }
    /* Who has a conversation besides its owner, named (#508: never a bare « +2 »). */
    function alsoWith(data, id) {
        const { nodes, into } = index(data);
        const n = nodes.get(id);
        return (into.get(id) ?? []).filter((l) => l.kind !== 'owner' && l.kind !== 'attached' && l.from !== `person:${n?.owner}`).map((l) => nodes.get(l.from)?.name ?? l.from);
    }

    const MODEL = { index, owners, colourOf, columns, related, chain, colOf, kindOfId, onlyLinked, offscreen, alsoWith };
    root.clavariumAccessModel = MODEL;

    /* ---------- the page ---------- */
    /* `env`: { API(), say(key, en, vars), detail(node, host, data) -> Promise ('head': it drew its own head), actions: { account(email)?, add(kind)? },
       sheetOpened(close), sheetClosed() } */
    root.clavariumAccessBoard = (env) => {
        const $ = (id) => document.getElementById(id);
        const say = env.say;
        const h = (tag, props = {}, ...kids) => {
            const e = document.createElement(tag);
            for (const [k, v] of Object.entries(props)) {
                if (v === undefined || v === null || v === false) continue;
                if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
                else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : String(v));
            }
            for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
            return e;
        };
        const SVG = 'http://www.w3.org/2000/svg';
        let data = { people: [], things: [], links: [], reach: {}, levels: {} };
        let focus = null; let owner = null; let query = ''; let tab = 'convs'; let loaded = false; let errorText = '';
        let detailFor = ''; let sheetOpen = false;
        /* « Only the linked » (#508): on by itself on a tablet or a computer, the person's choice kept while the page lives. */
        let onlyOn = null; let hiddenNow = 0;
        const onlyShown = () => Boolean(focus) && !phone() && (onlyOn ?? true);
        const narrow = () => matchMedia('(max-width: 1099px)').matches;
        const phone = () => matchMedia('(max-width: 600px)').matches;
        const nodeOf = (id) => index(data).nodes.get(id);
        const nameOf = (id) => { const n = nodeOf(id); return n ? (n.title ?? n.name) : id; };
        const ownerName = (o) => (o ? o.split('@')[0] : say('set-ab-admins', 'The administrators'));
        const KIND_WORD = { conversation: ['set-ab-k-conv', 'conversation'], folder: ['set-ab-k-folder', 'folder'], git: ['set-ab-k-git', 'repository'], mailbox: ['set-ab-k-mailbox', 'mailbox'],
            secret: ['set-ab-k-secret', 'key'], access: ['set-ab-k-access', 'access'], box: ['set-ab-k-box', 'voice box'], machine: ['set-ab-k-machine', 'shared machine'], list: ['set-ab-k-list', 'list'],
            person: ['set-ab-k-person', 'person'], group: ['set-ab-k-group', 'group'], device: ['set-ab-k-device', 'device'] };
        const kindWord = (k) => say(...(KIND_WORD[k] ?? ['', k]));
        const ICON = { conversation: 'message-square', folder: 'folder', git: 'git-branch', mailbox: 'mail', secret: 'key-round', access: 'link', box: 'mic', machine: 'monitor', list: 'file-text', person: 'user', group: 'globe', device: 'smartphone' };
        const icon = (k) => h('span', { class: 'ab-ic', 'aria-hidden': 'true' }, root.clavariumIcons?.icon(ICON[k] ?? 'link', 'ab-svg') ?? '');
        const levelName = (type, id) => { const l = (data.levels?.[type] ?? []).find((x) => x.id === id); return l ? say(l.word, l.label) : String(id); };
        /* A reason in words (never a colour alone). */
        function because(why) {
            if (!why) return '';
            const lv = why.level ? levelName(why.type, why.level) : '';
            switch (why.kind) {
                case 'owner': return say('set-ab-r-owner', 'owner');
                case 'group': return lv ? say('set-ab-r-group', 'access group · {level}', { level: lv }) : say('set-ab-r-group-0', 'access group');
                case 'named': return lv ? say('set-ab-r-named', 'named · {level}', { level: lv }) : say('set-ab-r-named-0', 'named');
                case 'device': case 'attached': return lv || say('set-ab-r-linked', 'linked');
                case 'through': return say('set-ab-r-through', 'through {name}', { name: nameOf(why.via) });
                case 'admin': return say('set-ab-r-admin', 'administrator');
                case 'member': return say('set-ab-r-member', 'in this group');
                case 'ingroup': return say('set-ab-r-ingroup', 'its group');
                default: return '';
            }
        }
        const avatar = (o) => h('span', { class: 'ab-av', style: o ? `background:${MODEL.colourOf(data, o)}` : '', title: ownerName(o), 'aria-hidden': 'true' }, ownerName(o).slice(0, 1).toUpperCase());
        function subOf(n) {
            if (n.col === 'people') return n.kind === 'person' ? (n.role === 'admin' ? say('set-ab-admin', 'administrator') : say('set-ab-member', 'member')) : n.kind === 'group' ? say('set-ab-group-of', 'group · {n} people', { n: (n.members ?? []).length }) : kindWord('device');
            const { out, into } = index(data);
            if (n.col === 'convs') {
                const k = (out.get(n.id) ?? []).filter((l) => l.kind === 'attached').length;
                const also = MODEL.alsoWith(data, n.id);
                const names = also.length > 3 ? `${also.slice(0, 2).join(', ')} +${also.length - 2}` : also.join(', ');
                return [k ? say(k === 1 ? 'set-ab-assets-1' : 'set-ab-assets-n', k === 1 ? '1 asset' : '{n} assets', { n: k }) : say('set-ab-nothing-linked', 'nothing linked'), also.length ? say('set-ab-with', 'with {names}', { names }) : ''].filter(Boolean).join(' · ');
            }
            const by = (into.get(n.id) ?? []).filter((l) => l.kind === 'attached').map((l) => nameOf(l.from));
            return [kindWord(n.type), by.length ? by.join(', ') : say('set-ab-unused', 'not used')].join(' · ');
        }
        function row(n) {
            const o = n.col === 'people' ? null : (n.owner ?? '');
            const sub = subOf(n);
            const b = h('button', { type: 'button', class: 'ab-row', 'data-id': n.id, 'aria-pressed': 'false', title: `${n.title ?? n.name} — ${sub}`, style: o ? `--ab-o:${MODEL.colourOf(data, o)}` : '', onclick: () => pick(n.id) },
                n.kind === 'person' ? avatar(n.email) : icon(n.kind),
                h('span', { class: 'ab-t' }, h('span', { class: 'ab-n', text: n.title ?? n.name }), h('span', { class: 'ab-s', text: sub }), h('span', { class: 'ab-why', text: '' })),
                o ? avatar(o) : null);
            return b;
        }
        function paintColumns() {
            const all = MODEL.columns(data, { owner, query });
            const only = onlyShown() ? MODEL.onlyLinked(all, data, focus) : { cols: all, hidden: 0 };
            const cols = only.cols; hiddenNow = only.hidden;
            const nodes = index(data).nodes;
            const fill = (box, groups, empty) => {
                box.replaceChildren();
                if (!groups.length) { box.append(h('p', { class: 'hint ab-empty', text: empty })); return; }
                for (const g of groups) {
                    box.append(h('div', { class: 'ab-own' }, g.owner ? avatar(g.owner) : null, h('span', { text: g.owner === '' ? say('set-ab-own-admins', 'The administrators\'') : say('set-ab-own', '{name}\'s', { name: ownerName(g.owner) }) })));
                    for (const t of g.items) box.append(row(nodes.get(t.id)));
                }
            };
            const people = $('ab-people'); people.replaceChildren(...cols.people.map((p) => row(nodes.get(p.id))));
            if (!cols.people.length) people.append(h('p', { class: 'hint ab-empty', text: say('set-ab-none', 'Nothing here.') }));
            fill($('ab-convs'), cols.convs, loaded ? (query || owner !== null ? say('set-ab-none', 'Nothing here.') : say('set-ab-no-conv', 'No conversation yet.')) : '');
            fill($('ab-assets'), cols.assets, loaded ? (query || owner !== null ? say('set-ab-none', 'Nothing here.') : say('set-ab-no-asset', 'No asset yet.')) : '');
            $('ab-n-convs').textContent = String(cols.convs.reduce((a, g) => a + g.items.length, 0));
            $('ab-n-assets').textContent = String(cols.assets.reduce((a, g) => a + g.items.length, 0));
            paintOnly();
            $('ab-error').textContent = errorText; $('ab-error').hidden = !errorText;
        }
        function paintOwners() {
            const box = $('ab-owners');
            const list = [null, ...MODEL.owners(data)];
            box.replaceChildren(h('span', { class: 'hint', text: say('set-ab-owner', 'Owner') }), ...list.map((o) => h('button', { type: 'button', class: 'ab-chip', 'aria-pressed': String(owner === o),
                onclick: () => { owner = owner === o ? null : o; paintOwners(); paintColumns(); light(); redraw(); } }, o ? avatar(o) : null, o === null ? say('set-ab-all', 'All') : ownerName(o))));
        }
        function paintTabs() {
            for (const b of document.querySelectorAll('#ab-tabs [data-col]')) b.setAttribute('aria-selected', String(b.dataset.col === tab));
            for (const c of document.querySelectorAll('#access-board .ab-col')) c.classList.toggle('ab-shown', c.dataset.col === tab);
        }
        /* The « only the linked » button: there once something is touched (a tablet or a computer), with how many it put away. */
        function paintOnly() {
            const b = $('ab-only');
            b.hidden = !focus || phone();
            const on = onlyShown();
            b.setAttribute('aria-pressed', String(on));
            $('ab-only-n').textContent = on && hiddenNow ? say('set-ab-hidden', '{n} hidden', { n: hiddenNow }) : '';
        }
        /* EACH COLUMN SCROLLS ON ITS OWN (#508, a tablet or a computer): the page itself stays; a lit row out of a column's
           sight is said at its edge (« 3 more ↓ », a tap brings it), and a line to it ends there. */
        const lists = () => ['ab-people', 'ab-convs', 'ab-assets'].map((x) => $(x));
        function edges() {
            const out = new Map();
            for (const list of lists()) {
                const col = list.closest('.ab-col'); const up = col.querySelector('.ab-more-up'); const down = col.querySelector('.ab-more-down');
                const lb = list.getBoundingClientRect();
                const lit = [...list.querySelectorAll('.ab-row.ab-lit, .ab-row.ab-on')].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.id, top: r.top, bottom: r.bottom, e }; });
                const { above, below } = phone() || !focus ? { above: [], below: [] } : MODEL.offscreen(lit, lb.top, lb.bottom);
                const tell = (btn, ids, word, en) => { btn.hidden = !ids.length; btn.textContent = ids.length ? say(word, en, { n: ids.length }) : ''; btn.dataset.to = ids[word === 'set-ab-more-up' ? ids.length - 1 : 0] ?? ''; };
                tell(up, above, 'set-ab-more-up', '{n} more ↑'); tell(down, below, 'set-ab-more-down', '{n} more ↓');
                up.style.top = `${list.offsetTop + 4}px`;
                for (const id of above) out.set(id, up); for (const id of below) out.set(id, down);
            }
            return out;
        }
        /* Touched: each column brought to its first lit row, when none is in sight (at once: no animation). */
        function bringLit() {
            if (phone() || !focus) return;
            for (const list of lists()) {
                const rows = [...list.querySelectorAll('.ab-row.ab-lit, .ab-row.ab-on')];
                if (!rows.length) continue;
                const lb = list.getBoundingClientRect();
                if (rows.some((e) => { const r = e.getBoundingClientRect(); return r.bottom > lb.top && r.top < lb.bottom; })) continue;
                list.scrollTop += rows[0].getBoundingClientRect().top - lb.top - 36;
            }
        }
        let frame = 0;
        const redraw = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; if (!$('access-board').hidden) wires(focus ? related(data, focus) : null); }); };
        /* The page's own height on a tablet or a computer: what is left under its bar (its columns scroll, not it). */
        function fit() {
            const b = $('access-board');
            if (phone() || b.hidden || !b.offsetParent) { b.style.removeProperty('--ab-avail'); return; }
            const top = b.getBoundingClientRect().top + (b.closest('.sheet')?.scrollTop ?? 0);
            const avail = Math.max(320, Math.floor(innerHeight - top - 8));
            b.style.setProperty('--ab-avail', `${avail}px`);
            /* What its place adds under it (a margin, a padding) taken off too: the page itself never scrolls. */
            const sheet = b.closest('.sheet'); const over = sheet ? sheet.scrollHeight - sheet.clientHeight : 0;
            if (over > 0) b.style.setProperty('--ab-avail', `${Math.max(320, avail - over)}px`);
        }
        /* Lit, faded, the reasons written; then the lines, then the detail. */
        function light() {
            const rel = focus ? related(data, focus) : null;
            for (const r of document.querySelectorAll('#access-board .ab-row')) {
                const id = r.dataset.id; const on = id === focus; const why = rel?.lit.get(id);
                r.classList.toggle('ab-on', on); r.classList.toggle('ab-lit', Boolean(why)); r.classList.toggle('ab-dim', Boolean(rel) && !on && !why);
                r.setAttribute('aria-pressed', String(on));
                r.querySelector('.ab-why').textContent = why ? because(why) : '';
            }
            $('ab-said').textContent = focus ? [say('set-ab-said', '{name}: {n} linked', { name: nameOf(focus), n: rel.lit.size }), onlyShown() && hiddenNow ? say('set-ab-hidden', '{n} hidden', { n: hiddenNow }) : ''].filter(Boolean).join(' · ') : '';
            wires(rel);
        }
        function wires(rel) {
            const svg = $('ab-wires'); svg.replaceChildren();
            if (!rel || phone()) { edges(); return; }
            const board = $('ab-board').getBoundingClientRect();
            const away = edges();
            const at = (id, side) => {
                const row = document.querySelector(`#access-board .ab-row[data-id="${CSS.escape(id)}"]`);
                const e = away.get(id) ?? row;
                if (!e || !e.offsetParent) return null;
                const r = e.getBoundingClientRect(); return { x: (side === 'r' ? r.right : r.left) - board.left, y: r.top + r.height / 2 - board.top };
            };
            for (const l of rel.lines) {
                const a = at(l.from, 'r'); const b = at(l.to, 'l');
                if (!a || !b) continue;
                const dx = Math.max(24, (b.x - a.x) / 2);
                const p = document.createElementNS(SVG, 'path');
                p.setAttribute('d', `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`);
                const letters = /[wx]/.test((data.levels?.[typeOf(l.to)] ?? []).find((x) => x.id === l.level)?.letters ?? '') || l.kind === 'owner';
                p.setAttribute('class', `ab-wire ab-w-${['box', 'machine'].includes(typeOf(l.to)) ? 'strong' : letters ? 'write' : 'read'}`);
                svg.append(p);
            }
        }
        /* THE DETAIL: a person's or a group's reach, made here from the one component's answer; a thing's or a device's,
           the page's own (app.js: the same panel as in Assets, a conversation's "People with access", a device's card). */
        async function paintDetail() {
            const host = $('ab-detail-body'); const box = $('ab-detail');
            if (!focus) { box.hidden = narrow(); detailFor = ''; host.replaceChildren(...summary()); $('ab-chain').replaceChildren(); closeSheet(); return; }
            const n = nodeOf(focus); if (!n) return;
            box.hidden = false;
            paintChain();
            if (detailFor === focus) return;
            detailFor = focus;
            const head = h('div', { class: 'ab-head' }, n.kind === 'person' ? avatar(n.email) : icon(n.kind), h('div', {}, h('h3', { text: n.title ?? n.name }), h('small', { class: 'hint', text: n.col === 'people' ? subOf(n) : `${kindWord(n.kind)} · ${say('set-ab-owned-by', 'owner: {name}', { name: ownerName(n.owner ?? '') })}` })));
            host.replaceChildren(head);
            if (n.col === 'people' && n.kind !== 'device') { host.append(...reachList(n)); return; }
            const part = h('div', { class: 'ab-shared' }); host.append(part);
            const mine = focus;
            try { if (await env.detail(n, part, data) === 'head') head.remove(); } catch (e) { if (focus === mine) part.append(h('p', { class: 'error', text: e.message })); }
            /* Far down a long detail, « who has access »: one tap to it, from its head (kept in sight). */
            const who = part.querySelector('.access-who');
            const top = host.querySelector('.kit-aspanel-top') ?? host.querySelector('.ab-head');
            if (who && top && who.getBoundingClientRect().top - host.getBoundingClientRect().top > 360) {
                top.append(h('button', { type: 'button', class: 'as-link ab-jump', onclick: () => who.scrollIntoView({ block: 'start', behavior: 'instant' }) }, say('set-ab-jump-who', 'Who has access ↓')));
            }
        }
        function summary() {
            const rows = MODEL.owners(data).map((o) => {
                const c = data.things.filter((t) => (t.owner ?? '') === o);
                return h('div', { class: 'ab-reason' }, h('span', {}, o ? avatar(o) : null, ownerName(o)), h('small', { class: 'hint', text: say('set-ab-sum', '{c} conversations · {a} assets', { c: c.filter((t) => t.type === 'conversation').length, a: c.filter((t) => t.type !== 'conversation').length }) }));
            });
            return [h('p', { class: 'hint', text: say('set-ab-touch', 'Touch one: its links light up, its detail opens.') }), ...rows];
        }
        function reachList(n) {
            if (n.kind === 'person' && n.role === 'admin') return [h('p', { class: 'hint', text: say('set-ab-admin-all', 'An administrator reaches everything.') }), env.actions.account ? h('button', { type: 'button', onclick: () => env.actions.account(n.email) }, say('set-ab-account', 'Its account')) : null];
            const rel = related(data, n.id);
            const things = [...rel.lit].filter(([id]) => colOf(id) !== 'people');
            const people = [...rel.lit].filter(([id]) => colOf(id) === 'people');
            const out = [];
            if (n.kind === 'group' || people.length) out.push(h('h4', { text: n.kind === 'group' ? say('set-ab-its-people', 'Its people') : say('set-ab-its-groups', 'Its groups') }), ...people.map(([id]) => h('div', { class: 'ab-reason' }, h('span', { text: nameOf(id) }))));
            out.push(h('h4', { text: say('set-ab-reach', 'Can reach, and why') }));
            if (!things.length) out.push(h('p', { class: 'hint', text: say('set-ab-reach-none', 'Nothing yet.') }));
            for (const [id, why] of things) out.push(h('button', { type: 'button', class: 'ab-reason ab-go', onclick: () => pick(id) }, h('span', {}, icon(nodeOf(id)?.kind), ' ', nameOf(id)), h('small', { class: 'hint', text: because(why) })));
            out.push(h('div', { class: 'ab-reason' }, h('span', { text: say('set-ab-rest', 'Everything else') }), h('small', { class: 'hint', text: say('set-who-r-none', 'no access') })));
            if (n.kind === 'person' && env.actions.account) out.push(h('p', {}, h('button', { type: 'button', onclick: () => env.actions.account(n.email) }, say('set-ab-account', 'Its account'))));
            return out;
        }
        function paintChain() {
            const box = $('ab-chain'); box.replaceChildren();
            if (!focus || !narrow()) return;
            const words = { people: say('set-ab-col-people', 'People'), convs: say('set-ab-col-convs', 'Conversations'), assets: say('set-ab-col-assets', 'Assets') };
            const levels = MODEL.chain(data, focus);
            levels.forEach((ids, i) => {
                if (i) box.append(h('div', { class: 'ab-arrow', 'aria-hidden': 'true', text: '↓' }));
                box.append(h('div', { class: 'ab-step-name hint', text: words[colOf(ids[0])] }), h('div', { class: 'ab-step' }, ids.map((id) => {
                    const n = nodeOf(id); const o = n.col === 'people' ? null : (n.owner ?? '');
                    return h('button', { type: 'button', class: `ab-pill${id === focus ? ' ab-me' : ''}`, style: o ? `--ab-o:${MODEL.colourOf(data, o)}` : '', 'aria-current': id === focus ? 'true' : null, onclick: () => pick(id) }, n.title ?? n.name);
                })));
            });
        }
        function openSheet() { if (sheetOpen || !narrow()) return; sheetOpen = true; $('ab-detail').classList.add('ab-open'); env.sheetOpened?.(() => pick(null)); }
        function closeSheet() { if (!sheetOpen) return; sheetOpen = false; $('ab-detail').classList.remove('ab-open'); env.sheetClosed?.(); }
        function pick(id) {
            focus = id && (id !== focus || narrow()) ? id : null;
            paintColumns(); light(); bringLit(); redraw(); void paintDetail();
            if (focus) { openSheet(); if (narrow()) $('ab-detail').scrollTop = 0; } else closeSheet();
        }
        async function load() {
            try {
                const r = await fetch(`${env.API()}/access/overview`);
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || say('set-ab-unread', 'Access could not be read.'));
                data = j; errorText = '';
            } catch (e) { errorText = e.message; }
            loaded = true;
            if (focus && !nodeOf(focus)) focus = null;
            if (owner !== null && !MODEL.owners(data).includes(owner)) owner = null;
        }
        /* Opened (`pin`: one thing touched at once, from a conversation). */
        async function open({ pin = null } = {}) {
            await load();
            if (pin && nodeOf(pin)) { focus = pin; tab = colOf(pin); }
            detailFor = '';
            paintOwners(); paintTabs(); paintColumns(); fit(); light(); bringLit(); redraw(); await paintDetail();
            if (focus) openSheet();
        }
        /* Something changed (in the detail, or elsewhere): read again, the same thing kept touched, its detail left as is. */
        let again = 0;
        async function changed() {
            const was = focus ? nameOf(focus) : '';
            await load(); paintOwners(); paintColumns(); light(); redraw();
            /* Gone, or renamed in its detail (a device): its detail drawn again; otherwise left as it is, mid-change. */
            if (!focus || nameOf(focus) !== was) { detailFor = ''; await paintDetail(); } else paintChain();
        }
        const soon = () => { clearTimeout(again); again = setTimeout(() => { if (!$('access-board').hidden) void changed(); }, 700); };
        $('ab-detail-body').addEventListener('change', soon);
        $('ab-detail-body').addEventListener('click', (e) => { if (e.target.closest('button')) soon(); });
        $('ab-q').addEventListener('input', () => { query = $('ab-q').value; paintColumns(); light(); redraw(); });
        for (const b of document.querySelectorAll('#ab-tabs [data-col]')) b.addEventListener('click', () => { tab = b.dataset.col; paintTabs(); });
        $('ab-close').addEventListener('click', () => pick(null));
        $('ab-only').addEventListener('click', () => { onlyOn = !onlyShown(); paintColumns(); light(); bringLit(); redraw(); });
        for (const list of lists()) list.addEventListener('scroll', redraw, { passive: true });
        for (const b of document.querySelectorAll('#access-board .ab-more')) b.addEventListener('click', () => {
            const row = document.querySelector(`#access-board .ab-row[data-id="${CSS.escape(b.dataset.to ?? '')}"]`);
            row?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); redraw();
        });
        for (const b of document.querySelectorAll('#access-board [data-add]')) b.addEventListener('click', () => env.actions.add?.(b.dataset.add));
        /* Escape lets the touched one go first (from the page, or nowhere in particular: a button of its detail gone), Access
           itself only after. */
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !focus || $('access-board').hidden || !$('access-board').offsetParent) return;
            const at = document.activeElement;
            if (at && at !== document.body && !$('access-board').contains(at)) return;
            e.stopPropagation(); e.preventDefault(); pick(null);
        }, true);
        addEventListener('resize', () => { if (!$('access-board').hidden && loaded) { fit(); paintColumns(); light(); paintChain(); redraw(); if (!focus) $('ab-detail').hidden = narrow(); } });
        return { open, changed, pick, close: () => pick(null) };
    };
})(typeof window !== 'undefined' ? window : globalThis);
