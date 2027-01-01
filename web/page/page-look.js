/* WHAT THE AI SEES OF ITS FRAME. Two scripts that run INSIDE the sandboxed frame (the page cannot read its DOM) and speak to the page with
 * postMessage only:
 *   LAYOUT_JS  measures the frame after it changed (at most once in 3 s) and says { layout }: the rectangles of the components and
 *              text blocks and a few totals. Geometry and component names only: never a text, never a value.
 *   STATE_JS   reads what the frame shows when the page asks { look: 'state' }: its visible text block by block and the values the
 *              components drew (page_state), and says { state }. Only what the AI's own html made visible: no attribute it did not draw.
 *   SHOT_JS    draws the frame as a picture when the page asks { look }: the frame's own DOM as an SVG foreignObject in a canvas, no
 *              network and no outside resource, and says { shot: { type, data } }.
 * The page checks both again (cleanLayout, page-frame.js) and the server again (checkLayout). Bounds are the server's (LOOK_LIMITS). */
export const LOOK_NAMES = Object.freeze(['text', 'stat', 'time', 'meter', 'gauge', 'spark', 'chart', 'bars', 'rows', 'led', 'banner', 'button', 'tabs', 'group']);
const NUM = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo);

/* The page's view of what a frame said: a plain object the server will accept, or null. Out-of-range numbers are brought into range. */
export function cleanLayout(l, names = LOOK_NAMES) {
    if (!l || typeof l !== 'object' || !Array.isArray(l.items) || (l.mode !== 'fit' && l.mode !== 'scroll')) return null;
    const items = l.items.slice(0, 60).filter((i) => i && names.includes(i.c)).map((i) => ({ c: i.c, x: NUM(i.x, 0, 20000), y: NUM(i.y, 0, 20000), w: NUM(i.w, 0, 20000), h: NUM(i.h, 0, 20000), f: NUM(i.f, 0, 7) }));
    return { w: NUM(l.w, 240, 8000), h: NUM(l.h, 240, 8000), mode: l.mode, zoom: NUM(l.zoom, 10, 100), scale: NUM(l.scale, 50, 300), fill: NUM(l.fill, 0, 100), gap: NUM(l.gap, 0, 20000), scrolls: l.scrolls === true, items };
}

/* What the page accepts of a frame's state: a plain object the server will accept, or null. Texts are cut, numbers brought into range, keys closed. */
const STATE_STR = { label: 40, text: 200, value: 40, unit: 8, trend: 8, delta: 10, lv: 8, level: 10, mode: 10, press: 40 };
const STATE_LV = ['ok', 'warn', 'alert', 'off'];
const oneLine = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u00ad\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');
export function cleanState(l, names = LOOK_NAMES, maxBlocks = 200, maxText = 200) {
    if (!l || typeof l !== 'object' || !Array.isArray(l.blocks) || (l.mode !== 'fit' && l.mode !== 'scroll')) return null;
    const blocks = [];
    for (const b of l.blocks) {
        if (blocks.length >= maxBlocks) break;
        if (!b || typeof b !== 'object' || !names.includes(b.c)) continue;
        const o = { c: b.c, label: oneLine(b.label, STATE_STR.label), text: oneLine(b.text, maxText) };
        for (const k of ['value', 'unit', 'trend', 'delta', 'lv', 'level', 'mode', 'press']) if (typeof b[k] === 'string') o[k] = oneLine(b[k], STATE_STR[k]);
        if (Array.isArray(b.rows)) o.rows = b.rows.slice(0, 40).filter((r) => Array.isArray(r) && r.length >= 3).map((r) => [oneLine(r[0], 40), oneLine(r[1], 24), STATE_LV.includes(r[2]) ? r[2] : 'ok']);
        for (const k of ['overflow', 'clipped', 'hidden']) if (b[k] === true) o[k] = true;
        blocks.push(o);
    }
    return { mode: l.mode, zoom: NUM(l.zoom, 10, 100), scale: NUM(l.scale, 50, 300), w: NUM(l.w, 240, 8000), h: NUM(l.h, 240, 8000), scrolls: l.scrolls === true, blocks };
}

/* The looks the page was asked for, one id per frame: two frames looked at together keep their own id. */
export function createLookBook() {
    const asked = new Map();
    return { ask(id, tab) { if (asked.has(tab)) return false; asked.set(tab, id); return true; }, take(tab) { const id = asked.get(tab); asked.delete(tab); return id; } };
}

function layoutEngine(MODE, NAMES) {
    var de = document.documentElement, timer = 0, last = 0, cost = 0;
    function zoom() { return parseFloat(de.style.zoom) || 1; }
    function fontOf(el, z) { return parseFloat(getComputedStyle(el).fontSize) * z; }
    function hasText(el) { for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.nodeValue.trim()) return true; return false; }
    function clipped(el, r, vw, vh, fit) {
        if (r.left < -1 || r.right > vw + 1 || (fit && r.bottom > vh + 1)) return true;
        for (var p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
            var cs = getComputedStyle(p);
            if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
            var q = p.getBoundingClientRect();
            if (r.left < q.left - 1 || r.right > q.right + 1 || r.top < q.top - 1 || r.bottom > q.bottom + 1) return true;
        }
        return false;
    }
    function measure() {
        var z = zoom(), vw = innerWidth, vh = innerHeight, sy = scrollY, fit = MODE === 'fit' && getComputedStyle(de).overflowY === 'hidden', seen = [], out = [], i, el;
        var comps = document.querySelectorAll('[data-c]');
        for (i = 0; i < comps.length && seen.length < 60; i++) seen.push([comps[i], true]);
        if (seen.length < 60) {
            var all = document.body ? document.body.querySelectorAll('*') : [];
            for (i = 0; i < all.length && i < 2000 && seen.length < 60; i++) { el = all[i]; if (!el.closest('[data-c]') && !/^(SCRIPT|STYLE)$/.test(el.tagName) && hasText(el)) seen.push([el, false]); }
        }
        for (i = 0; i < seen.length; i++) {
            el = seen[i][0]; var r = el.getBoundingClientRect();
            if (r.width < 1 && r.height < 1) continue;
            var name = seen[i][1] && NAMES.indexOf(el.getAttribute('data-c')) >= 0 ? el.getAttribute('data-c') : 'text', small = false, big = getComputedStyle(el).display !== 'inline' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
            var kids = seen[i][1] ? el.querySelectorAll('*') : [el];
            for (var k = 0; k < kids.length && k < 40; k++) if (hasText(kids[k]) && fontOf(kids[k], z) < 12) small = true;
            out.push({ c: name, x: r.left, y: r.top + sy, w: r.width, h: r.height, f: (big ? 1 : 0) | (clipped(el, r, vw, vh, fit) ? 2 : 0) | (small ? 4 : 0) });
        }
        out.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
        var top = 0, bottom = 0, used = 0, gap = 0, end = Math.max(vh, (document.scrollingElement || de).scrollHeight * z);
        for (i = 0; i < out.length; i++) {
            var y0 = out[i].y, y1 = out[i].y + out[i].h;
            if (y0 > bottom) { gap = Math.max(gap, y0 - bottom); used += bottom - top; top = y0; }
            bottom = Math.max(bottom, y1);
        }
        if (out.length) { used += bottom - top; gap = Math.max(gap, end - bottom); } else gap = end;
        var sc = parseFloat(getComputedStyle(de).getPropertyValue('--scale')) || 1;
        return { w: vw, h: vh, mode: MODE, zoom: z * 100, scale: sc * 100, fill: out.length ? used * 100 / end : 0, gap: gap, scrolls: (document.scrollingElement || de).scrollHeight > vh + 1, items: out.map(function (o) { return { c: o.c, x: Math.max(0, Math.round(o.x)), y: Math.max(0, Math.round(o.y)), w: Math.round(o.w), h: Math.round(o.h), f: o.f }; }) };
    }
    function run() { timer = 0; last = Date.now(); try { parent.postMessage({ layout: measure() }, '*'); } catch (e) { /* not said */ } cost = Date.now() - last; }
    function soon() { if (!timer) timer = setTimeout(run, Math.max(800, Math.max(3000, cost * 40) - (Date.now() - last))); }
    addEventListener('load', soon); addEventListener('resize', soon);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(soon);
    function go() { new MutationObserver(soon).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); soon(); }
    if (document.body) go(); else addEventListener('DOMContentLoaded', go);
}

/* What the frame shows now: blocks { c, label, text, ...values } in document order. Read from the drawn nodes, never from a script's variables. */
function stateEngine(MODE, NAMES, MAXB, MAXT) {
    var de = document.documentElement;
    var DRAWN = ['stat', 'time', 'meter', 'gauge', 'spark', 'chart', 'bars', 'rows', 'led'], SELF = DRAWN.concat(['text', 'banner', 'button']);
    function cut(s, n) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }
    function ownText(el) { var s = ''; for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) s += ' ' + n.nodeValue; return cut(s, MAXT); }
    function flat(el, n) {   /* the visible words, a space between the nodes that were drawn side by side */
        var out = [], w = document.createTreeWalker(el, 4, null), x;
        while ((x = w.nextNode()) && out.length < 400) { var pe = x.parentElement; if (pe && !/^(SCRIPT|STYLE)$/.test(pe.tagName) && x.nodeValue.trim()) out.push(x.nodeValue); }
        return cut(out.join(' '), n);
    }
    function sub(el, sel, n) { var e = el.querySelector(sel); return e ? cut(e.textContent, n) : ''; }
    function clipped(el, r, vw, vh, fit) {
        if (r.left < -1 || r.right > vw + 1 || (fit && r.bottom > vh + 1)) return true;
        for (var p = el.parentElement; p && p !== document.body && p !== de; p = p.parentElement) {
            var cs = getComputedStyle(p);
            if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
            var q = p.getBoundingClientRect();
            if (r.left < q.left - 1 || r.right > q.right + 1 || r.top < q.top - 1 || r.bottom > q.bottom + 1) return true;
        }
        return false;
    }
    function read() {
        var z = parseFloat(de.style.zoom) || 1, vw = innerWidth, vh = innerHeight, fit = MODE === 'fit' && getComputedStyle(de).overflowY === 'hidden';
        var all = document.body ? document.body.querySelectorAll('*') : [], blocks = [], skipped = 0;
        for (var i = 0; i < all.length && i < 4000; i++) {
            var el = all[i], tag = el.tagName, c = el.getAttribute('data-c'), b = null;
            if (/^(SCRIPT|STYLE|SVG|PATH|LINK|META)$/i.test(tag) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
            var up = el.parentElement && el.parentElement.closest('[data-c]'), upc = up ? up.getAttribute('data-c') : '';
            if (up && SELF.indexOf(upc) >= 0 && !(tag === 'BUTTON' && el.hasAttribute('data-press') && upc !== 'button')) continue;   /* inside a figure: its own text is its figure's */
            if (tag === 'BUTTON' && el.hasAttribute('data-press')) b = { c: 'button', label: '', text: flat(el, MAXT), press: cut(el.getAttribute('data-press'), 40) };
            else if (c !== null) {
                var name = NAMES.indexOf(c) >= 0 ? c : 'text';
                b = { c: name, label: name === 'rows' ? '' : sub(el, '.c-label', 40), text: '' };
                if (name === 'group') b.text = '';
                else if (name === 'tabs') { var t = []; var tb = el.querySelectorAll(':scope > .c-tabbar .c-tab'); for (var k = 0; k < tb.length; k++) t.push(cut(tb[k].textContent, 16)); b.text = cut(t.join(' | '), MAXT); }
                else if (name === 'spark' || name === 'chart' || name === 'bars') b.text = cut(el.getAttribute('aria-label'), MAXT);
                else if (name === 'rows') {
                    var rs = el.querySelectorAll('.c-row'), rows = [];
                    for (var j = 0; j < rs.length && j < 40; j++) rows.push([sub(rs[j], '.c-label', 40), sub(rs[j], '.c-value', 24), rs[j].getAttribute('data-lv') || 'ok']);
                    b.rows = rows;
                } else b.text = flat(el, MAXT);
                var v = sub(el, '.c-value', 40); if (v && (name === 'stat' || name === 'meter' || name === 'gauge' || name === 'time')) b.value = v;
                var u = sub(el, '.c-unit', 8) || cut(el.getAttribute('data-unit'), 8); if (u && (name === 'stat' || name === 'meter' || name === 'gauge')) b.unit = u;
                if (name === 'stat' && el.querySelector('.c-trend')) { b.trend = cut(el.getAttribute('data-trend'), 8); var dl = sub(el, '.c-delta', 10); if (dl) b.delta = dl; }
                if (name === 'meter' || name === 'gauge' || name === 'led') { var lv = el.getAttribute('data-lv'); if (lv) b.lv = cut(lv, 8); else if (name === 'led') b.lv = 'ok'; }
                if (name === 'banner') b.level = cut(el.getAttribute('data-level'), 10) || 'info';
                if (name === 'time') b.mode = cut(el.getAttribute('data-mode'), 10) || 'clock';
                if (name === 'button') b.press = cut(el.getAttribute('data-press'), 40);
            } else {
                var own = ownText(el);
                if (!own || el.closest('.c-tabbar')) continue;
                b = { c: 'text', label: '', text: own };
            }
            var r = el.getBoundingClientRect(), cs2 = getComputedStyle(el);
            if (r.width < 1 && r.height < 1 || cs2.visibility === 'hidden' || cs2.display === 'none') b.hidden = true;
            else {
                if (getComputedStyle(el).display !== 'inline' && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) b.overflow = true;
                if (clipped(el, r, vw, vh, fit)) b.clipped = true;
            }
            if (blocks.length >= MAXB) { skipped++; continue; }
            blocks.push(b);
        }
        var sc = parseFloat(getComputedStyle(de).getPropertyValue('--scale')) || 1;
        return { mode: MODE, zoom: z * 100, scale: sc * 100, w: vw, h: vh, scrolls: (document.scrollingElement || de).scrollHeight > vh + 1, blocks: blocks, more: skipped };
    }
    addEventListener('message', function (e) {
        if (e.source !== parent || !e.data || e.data.look !== 'state') return;
        try { parent.postMessage({ state: read() }, '*'); } catch (x) { parent.postMessage({ shot: { error: 'the frame could not be read' } }, '*'); }
    });
}

function shotEngine(LIMIT, SIDE) {
    function fail(why) { parent.postMessage({ shot: { error: why } }, '*'); }
    function draw(svg, w, h, k, q, done) {
        var img = new Image();
        img.onerror = function () { fail('the frame could not be drawn'); };
        img.onload = function () {
            try {
                var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
                var cx = cv.getContext('2d'); cx.fillStyle = getComputedStyle(document.documentElement).backgroundColor || '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
                cv.toBlob(function (b) { if (!b) { fail('the frame could not be drawn'); return; } done(b, cv.width, cv.height); }, 'image/webp', q);
            } catch (e) { fail('the browser would not draw the frame'); }
        };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    function look() {
        var de = document.documentElement, sc = document.scrollingElement || de, w = innerWidth, h = Math.min(Math.max(innerHeight, sc.scrollHeight), SIDE), k = Math.min(1, SIDE / w), q = 0.85, tries = 0;
        var copy = de.cloneNode(true), bad = copy.querySelectorAll('script,meta');
        for (var i = 0; i < bad.length; i++) bad[i].remove();
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject x="0" y="0" width="' + w + '" height="' + h + '">' + new XMLSerializer().serializeToString(copy) + '</foreignObject></svg>';
        (function once() {
            draw(svg, w, h, k, q, function (b, cw, ch) {
                if (b.size > LIMIT && tries++ < 5) { k *= 0.8; q = Math.max(0.4, q - 0.15); once(); return; }
                if (b.size > LIMIT || b.type !== 'image/webp') { fail('the picture is too large'); return; }
                var fr = new FileReader(); fr.onload = function () { parent.postMessage({ shot: { type: 'webp', data: String(fr.result).split(',')[1] || '' } }, '*'); }; fr.readAsDataURL(b);
            });
        })();
    }
    addEventListener('message', function (e) { if (e.source === parent && e.data && e.data.look === 'shot') look(); });
}
export const layoutJs = (mode) => `(${layoutEngine.toString()})(${JSON.stringify(mode)},${JSON.stringify(LOOK_NAMES)});`;
export const stateJs = (mode, maxBlocks, maxText) => `(${stateEngine.toString()})(${JSON.stringify(mode)},${JSON.stringify(LOOK_NAMES)},${maxBlocks},${maxText});`;
export const shotJs = (limit, side) => `(${shotEngine.toString()})(${limit},${side});`;
