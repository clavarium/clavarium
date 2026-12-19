/* THE CHAT BESIDE A FILE (18-12, the owner): while a file is open in the window, its conversation's chat is there too --
 * the owner reads, scrolls, and goes on talking to its AI (the microphone of the chat, dictating as the page moves).
 *
 * The SAME chat, never a copy: its node (Parley's root, #simple-thread) is MOVED into the window, and put back exactly
 * where it was when the window closes. Its draft, its microphone, its listeners, its menu of dictation modes go with
 * it, as they are: nothing is drawn twice. Wide and on its side, the whole chat sits on the right of the file; upright
 * or narrow, only its bar and its settings button show under the file (style.css), with its AI's last words on one
 * line and the thread on demand. Turning the screen is CSS alone: nothing moves then.
 *
 * Pure (read by test/chatdock.test.mjs with stand-in nodes):
 *   dock(node, into)  -> undock(), or null when there is nothing to move; undock() puts it back where it was
 *                        (before the same sibling, else last of the same parent), once, each part scrolled as it was
 *                        read (#652).
 *   lastReply(root)   -> the words of the last message of its AI, on one line ('' when none): its name, time and
 *                        buttons left out.
 *   wanted(o)         -> whether a file opened now takes the chat with it: its chat on and drawn for this conversation,
 *                        not a mail sheet, not a room's file, not from elsewhere (its Lists, its settings, the owner's
 *                        own Assets). */
((root) => {
    /* WHERE IT WAS READ (#652, 19-12): a node moved loses the scroll of everything in it -- its thread came back at its
       very top. Each part scrolled is kept (at its newest: kept at its newest, what came meanwhile included) and given
       again once moved, in the window and back in place; scrolled by the reader in the window (wide, the whole chat
       there), where it was left there. */
    const NEAR = 2;
    function scrolled(node) {
        const kept = new Map();
        const walk = (n) => {
            if (!n || n.nodeType !== 1) return;
            const top = n.scrollTop ?? 0; const left = n.scrollLeft ?? 0;
            if (top > 0 || left > 0) kept.set(n, { top, left, end: top > 0 && n.scrollHeight - top - n.clientHeight < NEAR, given: null });
            for (const c of n.children ?? []) walk(c);
        };
        walk(node);
        return kept;
    }
    function restore(kept) {
        for (const [n, k] of kept) {
            n.scrollTop = k.end ? n.scrollHeight : k.top;
            if (k.left) n.scrollLeft = k.left;
            k.given = n.clientHeight > 0 ? n.scrollTop : null;
        }
    }
    /* Back from the window: what the reader scrolled there, read again; what was folded away there, as it was. */
    function moved(node, kept) {
        for (const [n, k] of scrolled(node)) if (!kept.has(n)) kept.set(n, k);
        for (const [n, k] of kept) {
            if (!(n.clientHeight > 0) || k.given === null || Math.abs((n.scrollTop ?? 0) - k.given) <= NEAR) continue;
            const top = n.scrollTop ?? 0;
            kept.set(n, { top, left: n.scrollLeft ?? 0, end: n.scrollHeight - top - n.clientHeight < NEAR, given: null });
        }
        return kept;
    }
    function dock(node, into) {
        const parent = node?.parentNode;
        if (!parent || !into || parent === into || node === into || node.contains?.(into)) return null;
        const next = node.nextSibling;
        const kept = scrolled(node);
        into.appendChild(node);
        restore(kept);
        let done = false;
        return function undock() {
            if (done) return false;
            done = true;
            moved(node, kept);
            if (next && next.parentNode === parent) parent.insertBefore(node, next); else parent.appendChild(node);
            restore(kept);
            return true;
        };
    }
    /* What is not its words, in a message: who, when, its buttons, its pin, why a box listened. A chip it cites (a mail,
       a list) is: its name is read; so is a path it links (a file it opens, #662: "The page is ." without it). */
    const META = '.parley-who, .parley-who-person, .parley-time, .parley-react-open, .parley-pinned-person, .parley-by-why, .parley-label, .parley-inreply, .parley-closed, .parley-reactions, button:not(.parley-refchip):not(.parley-pathlink)';
    /* Its text, a space between blocks (two paragraphs are not one word), none inside a line. */
    const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|PRE|BLOCKQUOTE|TABLE|TR|TD|TH|FIGURE|FIGCAPTION|SECTION|DETAILS|SUMMARY|BR|HR)$/;
    function words(node) {
        let out = '';
        for (const c of node.childNodes ?? []) {
            if (c.nodeType === 3) out += c.data ?? '';
            else if (c.nodeType === 1 && !c.matches?.(META)) { const block = BLOCK.test(String(c.tagName ?? '').toUpperCase()); out += block ? ` ${words(c)} ` : words(c); }
        }
        return out;
    }
    function lastReply(root, max = 240) {
        const all = root?.querySelectorAll?.('.parley-said[data-from="agent"]') ?? [];
        const said = all[all.length - 1];
        if (!said) return '';
        /* Its own short version first, when it wrote one (the title of a long message). */
        const text = words(said.querySelector?.('.parley-short') ?? said).replace(/\s+/g, ' ').trim();
        return text.length > max ? `${text.slice(0, max - 1)}…` : text;
    }
    function wanted({ chatOn, mail, room, elsewhere } = {}) {
        return Boolean(chatOn) && !mail && !room && !elsewhere;
    }
    root.clavariumDock = { dock, lastReply, wanted };
})(typeof window !== 'undefined' ? window : globalThis);
