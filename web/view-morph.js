/* A PAGE CHANGED BY ITS AI, PUT IN PLACE (04-12). Runs inside the page shown in Page mode (added to its listener).
   The page as it was written (the file's view before) and as it is now are compared, node by node; only what differs
   between the two is done to the page as it is shown: a text changed, a node added or removed, an attribute written in
   the file. Whatever the page's own scripts did to it (a slide shown, a tab open, a class added, its scroll) is never
   touched, because it is the same in both versions of the file. Nothing is run again (a script added is not run).
   → true when done; false when the page shown no longer follows the file (a script built it otherwise): then it is
   shown again. Nodes the listener adds itself carry data-folio-own and are passed over; so is Annotepage's layer
   (<annotepage-notes>: the numbers on the page of « ✨ Ask the AI », #453), which is no part of the file. */
window.folioMorph = (before, after) => {
    const parse = (t) => new DOMParser().parseFromString(t, 'text/html');
    const a = parse(before); const z = parse(after);
    const own = (n) => n.nodeType === 1 && (n.hasAttribute('data-folio-own') || n.tagName === 'ANNOTEPAGE-NOTES');
    // children that matter: elements and texts with something written; comments (a note) and blank space between
    // elements never count (a note written while the page was shown is in the file, not in the page), nor the
    // listener's own nodes
    const kids = (n) => [...n.childNodes].filter((c) => (c.nodeType === 1 && !own(c)) || (c.nodeType === 3 && c.nodeValue.trim()));
    const same = (x, y) => x.nodeType === y.nodeType && (x.nodeType !== 1 || x.tagName === y.tagName);
    // a node's likeness: its source, the editor's numbers left out (they move when a block is added before it)
    const text = (n) => (n.nodeType === 1 ? n.outerHTML.replace(/ data-folio(?:-box|-in)?="\d+"/g, '') : `${n.nodeType}:${n.nodeValue}`);
    // the attributes of the file set on the node shown (never those its scripts or the editor set: not in the file)
    const attrs = (o, n, live) => {
        for (const { name, value } of [...n.attributes]) if (o.getAttribute(name) !== value) live.setAttribute(name, value);
        for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) live.removeAttribute(name);
    };
    const bring = (n) => document.importNode(n, true);
    // a node kept as it is still gets the editor's new numbers (a block added before it moves them)
    const MARKS = ['data-folio', 'data-folio-box'];
    const marked = (n) => [n, ...n.querySelectorAll('[data-folio],[data-folio-box]')].filter((x) => MARKS.some((m) => x.hasAttribute(m)));
    const renumber = (n, live) => {
        if (n.nodeType !== 1) return;
        const ns = marked(n); const ls = marked(live);
        if (ns.length !== ls.length) { ok = false; return; }
        ns.forEach((x, k) => { for (const m of MARKS) { if (x.hasAttribute(m)) ls[k].setAttribute(m, x.getAttribute(m)); else ls[k].removeAttribute(m); } });
    };
    let ok = true;
    const walk = (o, n, live) => {
        if (!ok) return;
        if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) live.nodeValue = n.nodeValue; return; }
        if (o.tagName === 'SCRIPT') return;
        attrs(o, n, live);
        const O = kids(o); const N = kids(n); const L = kids(live);
        // the page shown must still follow the file here: same count, same kinds
        if (O.length !== L.length || O.some((x, k) => !same(x, L[k]))) { ok = false; return; }
        // the nodes the same in both versions, in order (the longest run), matched first; the others paired by kind
        const tO = O.map(text); const tN = N.map(text);
        const m = O.length; const w = N.length;
        if (m * w > 4e6) { ok = false; return; }
        const T = Array.from({ length: m + 1 }, () => new Uint16Array(w + 1));
        for (let i = m - 1; i >= 0; i -= 1) for (let j = w - 1; j >= 0; j -= 1) T[i][j] = tO[i] === tN[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
        const pairs = []; let i = 0; let j = 0;
        while (i < m && j < w) { if (tO[i] === tN[j]) { pairs.push([i, j]); i += 1; j += 1; } else if (T[i + 1][j] >= T[i][j + 1]) i += 1; else j += 1; }
        pairs.push([m, w]);
        // between two equal nodes: the old ones and the new ones; paired by kind in order, the rest removed or added
        const plan = []; let pi = 0; let pj = 0;
        for (const [qi, qj] of pairs) {
            const olds = []; for (let k = pi; k < qi; k += 1) olds.push(k);
            const news = []; for (let k = pj; k < qj; k += 1) news.push(k);
            while (olds.length && news.length && same(O[olds[0]], N[news[0]])) plan.push(['walk', olds.shift(), news.shift()]);
            for (const k of olds) plan.push(['remove', k]);
            for (const k of news) plan.push(['add', k]);
            if (qi < m) plan.push(['keep', qi, qj]);
            pi = qi + 1; pj = qj + 1;
        }
        // done in the order of the new children: each one placed after the one before it
        let prev = null;
        for (const [kind, x, y] of plan) {
            if (kind === 'remove') { L[x].remove(); continue; }
            if (kind === 'add') { const node = bring(N[x]); if (prev) prev.after(node); else live.prepend(node); prev = node; continue; }
            if (kind === 'walk') walk(O[x], N[y], L[x]); else renumber(N[y], L[x]);
            prev = L[x];
        }
    };
    walk(a.head, z.head, document.head);
    walk(a.body, z.body, document.body);
    return ok;
};
