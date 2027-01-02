/* THE MARKDOWN MINI-ENGINE of the text component (<p data-c="text" data-md>). HOST code, no library. It turns plain text into a tree of
 * DATA (no DOM, no markup): the components engine builds nodes from it with createElement / textContent, so nothing is ever parsed as HTML.
 * Subset: paragraphs, **bold**, *italic*, `code`, ``` fences, # ## ### titles, - and 1. lists (3 deep), > quotes, ---, line breaks, and
 * [text](url) shown AS TEXT, the address visible in brackets and never a link. Raw HTML, images, tables and entities stay plain text.
 * Bounds: 8192 characters, 200 nodes, 3 list levels, 3 quote levels, 4 inline levels; every scan moves forward, none backtracks.
 * Node: { t: kind, s: text, k: kids }. Kinds: x text, b bold, i italic, c code, u address, br, p, h1 h2 h3, ul, ol, li, q, pre, hr.
 * The function is sent to the frame inside the engine: it must stay self-contained (no import, no outer name). */
export function markdownParser() {
    'use strict';
    var MAX_SRC = 8192, MAX_NODES = 200, MAX_LIST = 3, MAX_QUOTE = 3, MAX_INL = 4, MAX_URL = 80;
    var nodes = 0;
    var SIGNS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u00ad\u061c\u2800\u3164\ufe00-\ufe0f\ufeff]/g;
    var ITEM = /^( {0,15})([-*+]|\d{1,9}[.)]) +(\S.*)$/;
    function node(t, k, s) { nodes++; return { t: t, s: s == null ? '' : s, k: k || [] }; }
    function full() { return nodes >= MAX_NODES; }

    /* inline: one forward pass; a marker with no closing one is plain text */
    function inline(s, d, out) {
        var buf = '', i = 0, n = s.length, c, j, k, mk, kid;
        function flush() { if (buf) { out.push(node('x', null, buf)); buf = ''; } }
        while (i < n && !full()) {
            c = s.charAt(i);
            if (c === '\\' && i + 1 < n && '\\`*[]()#>-_!.+{}~|<&'.indexOf(s.charAt(i + 1)) >= 0) { buf += s.charAt(i + 1); i += 2; continue; }
            if (c === '\n') { flush(); out.push(node('br')); i++; continue; }
            if (c === '`') {
                j = s.indexOf('`', i + 1);
                if (j > i + 1) { flush(); out.push(node('c', null, s.slice(i + 1, j))); i = j + 1; continue; }
            }
            if (c === '*' && d < MAX_INL) {
                mk = s.charAt(i + 1) === '*' ? '**' : '*';
                j = s.indexOf(mk, i + mk.length);
                if (j > i + mk.length && s.charAt(i + mk.length) !== ' ') {
                    flush(); kid = []; inline(s.slice(i + mk.length, j), d + 1, kid);
                    out.push(node(mk === '**' ? 'b' : 'i', kid)); i = j + mk.length; continue;
                }
            }
            if ((c === '[' || (c === '!' && s.charAt(i + 1) === '[')) && d < MAX_INL) {
                var a = c === '!' ? i + 1 : i;
                j = s.indexOf('](', a + 1); k = j < 0 ? -1 : s.indexOf(')', j + 2);
                if (j > 0 && k > j && s.slice(a + 1, j).indexOf('[') < 0) {
                    flush(); kid = []; inline(s.slice(a + 1, j), d + 1, kid);
                    var url = s.slice(j + 2, k).replace(/\s+/g, '');
                    if (url.length > MAX_URL) url = url.slice(0, MAX_URL) + '\u2026';
                    /* the words of the link, then the address as text: nothing to click */
                    kid.forEach(function (x) { out.push(x); });
                    if (url) out.push(node('u', null, (kid.length ? ' (' : '(') + url + ')'));
                    i = k + 1; continue;
                }
            }
            buf += c; i++;
        }
        flush();
    }
    function para(lines, out) { if (lines.length && !full()) { var kids = []; inline(lines.join('\n'), 0, kids); out.push(node('p', kids)); } }

    function isHr(ln) { return /^ {0,3}[-*_ ]+$/.test(ln) && /^(-{3,}|\*{3,}|_{3,})$/.test(ln.replace(/ /g, '')); }
    function title(ln) {
        var m = /^ {0,3}(#{1,6})( +|$)/.exec(ln);
        if (!m) return null;
        var rest = ln.slice(m[0].length).trim(), e = rest.length;
        while (e > 0 && rest.charAt(e - 1) === '#') e--;
        if (e < rest.length && (e === 0 || rest.charAt(e - 1) === ' ')) rest = rest.slice(0, e).trim();
        return { l: Math.min(3, m[1].length), s: rest };
    }
    function starts(ln) { return isHr(ln) || !!title(ln) || /^ {0,3}>/.test(ln) || /^ {0,3}`{3}/.test(ln) || ITEM.test(ln); }

    function blocks(lines, qd, out) {
        var i = 0, p = [], m, t;
        while (i < lines.length && !full()) {
            var ln = lines[i];
            if (!ln.trim()) { para(p, out); p = []; i++; continue; }
            if (/^ {0,3}`{3}/.test(ln)) {
                para(p, out); p = []; var code = []; i++;
                while (i < lines.length && !/^ {0,3}`{3}/.test(lines[i])) code.push(lines[i++]);
                i++; out.push(node('pre', null, code.join('\n'))); continue;
            }
            if (isHr(ln)) { para(p, out); p = []; out.push(node('hr')); i++; continue; }
            if ((t = title(ln))) { para(p, out); p = []; var hk = []; inline(t.s, 0, hk); out.push(node('h' + t.l, hk)); i++; continue; }
            if (/^ {0,3}>/.test(ln) && qd < MAX_QUOTE) {
                para(p, out); p = []; var inner = [];
                while (i < lines.length && /^ {0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^ {0,3}> ?/, ''));
                var q = node('q'); blocks(inner, qd + 1, q.k); out.push(q); continue;
            }
            if ((m = ITEM.exec(ln))) {
                para(p, out); p = [];
                var stack = [], pend = [], last = null;
                while (i < lines.length && !full()) {
                    ln = lines[i]; m = ITEM.exec(ln);
                    if (!m) {
                        if (!ln.trim()) { var nx = i + 1; while (nx < lines.length && !lines[nx].trim()) nx++; if (nx < lines.length && nx - i < 3 && (ITEM.test(lines[nx]) || /^ {2}/.test(lines[nx]))) { i = nx; continue; } break; }
                        if (starts(ln)) break;
                        last.txt += '\n' + ln.trim();   /* a line under an item belongs to it */
                        i++; continue;
                    }
                    var ind = m[1].length, ord = /\d/.test(m[2].charAt(0)), li = node('li'), top;
                    while (stack.length > 1 && ind < stack[stack.length - 1].ind) stack.pop();
                    top = stack[stack.length - 1];
                    if (top && ind >= top.ind + 2 && stack.length < MAX_LIST) {   /* deeper: a list inside the last item */
                        top = { ind: ind, ord: ord, list: node(ord ? 'ol' : 'ul'), li: null }; stack[stack.length - 1].li.k.push(top.list); stack.push(top);
                    } else if (!top || top.ord !== ord) {   /* first list, or the other kind at the same level */
                        top = { ind: top ? top.ind : ind, ord: ord, list: node(ord ? 'ol' : 'ul'), li: null };
                        (stack.length > 1 ? stack[stack.length - 2].li.k : out).push(top.list);
                        stack[Math.max(0, stack.length - 1)] = top;
                    }
                    if (ord && !top.list.k.length) top.list.s = String(Math.min(9999, parseInt(m[2], 10) || 1));
                    top.list.k.push(li); top.li = li; last = { li: li, txt: m[3].trim() }; pend.push(last); i++;
                }
                pend.forEach(function (x) { var kids = []; inline(x.txt, 0, kids); x.li.k = kids.concat(x.li.k); });
                continue;
            }
            p.push(ln.trim()); i++;
            while (i < lines.length && lines[i].trim() && !starts(lines[i])) p.push(lines[i++].trim());
        }
        para(p, out);
    }

    return function parse(src) {
        nodes = 0;
        var out = [];
        if (typeof src !== 'string') return out;
        var cut = src.length > MAX_SRC;
        if (cut) { src = src.slice(0, MAX_SRC); if (/[\ud800-\udbff]$/.test(src)) src = src.slice(0, -1); }
        src = src.replace(/\r\n?/g, '\n').replace(SIGNS, ' ').replace(/(\p{M}{2})\p{M}+/gu, '$1');
        var lines = src.split('\n'), pad = 1e9;
        lines.forEach(function (l) { if (l.trim()) pad = Math.min(pad, /^ */.exec(l)[0].length); });   /* text indented inside the page keeps its shape */
        if (pad > 0 && pad < 1e9) lines = lines.map(function (l) { return l.slice(pad); });
        blocks(lines, 0, out);
        if (cut || full()) out.push(node('p', [node('x', null, '\u2026')]));
        return out;
    };
}
