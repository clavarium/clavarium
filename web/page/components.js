import { markdownParser } from './markdown.js';

/* THE COMPONENTS ENGINE of the interactive display. The AI writes one element per figure, <div data-c="gauge" data-value="81">, and
 * the HOST draws it in the style of the page. This is host code: buildSrcdoc (page-core.js) puts it in the frame beside the CSP,
 * the press helper and a sheet (components-css.js). It reads ONLY data-* attributes of elements marked data-c, through closed
 * lists and number parsing, and builds nodes with createElement / textContent: no markup is parsed, no text becomes code, a
 * value is never a style, an address or a handler. It cannot reach the network (the CSP) and says nothing to the page.
 * A change of an attribute redraws the element; everything without data-c stays as the AI wrote it. Lists are JSON.
 * The function is sent to the frame as its own source text: it must stay self-contained (no import, no outer name). */
export function componentsEngine() {
    'use strict';
    var NS = 'http://www.w3.org/2000/svg';
    var MAX_COMPONENTS = 200, MAX_POINTS = 300, MAX_SERIES = 6, MAX_ROWS = 40, MAX_SEG = 40, MAX_TABS = 8, MAX_ATTR = 20000;
    var LEVELS = ['ok', 'warn', 'alert', 'off'];

    /* ---------- what comes from the AI goes through these ---------- */
    function num(v) { if (v == null || String(v).trim() === '') return NaN; var n = Number(v); return isFinite(n) && Math.abs(n) <= 1e12 ? n : NaN; }
    function jn(v) { return typeof v === 'number' && isFinite(v) && Math.abs(v) <= 1e12 ? v : NaN; }   /* NaN = a gap */
    function clamp(n, a, b) { return Math.min(b, Math.max(a, n)); }
    function text(s, max) {   /* plain text: invisible and control signs out, stacked accents cut, length capped */
        if (typeof s !== 'string' && typeof s !== 'number') return '';
        return String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u00ad\u061c\u2800\u3164\ufe00-\ufe0f\ufeff]+/g, ' ')
            .replace(/[\u{e0000}-\u{e007f}]+/gu, '').replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\s+/g, ' ').trim().slice(0, max || 40);
    }
    function pick(v, list, dflt) { return typeof v === 'string' && list.indexOf(v) >= 0 ? v : dflt; }
    function parse(s) { if (!s || s.length > MAX_ATTR) return []; try { var v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
    function nums(a, max) { return (Array.isArray(a) ? a : []).slice(-max).map(jn); }
    function fmt(n, dig) {
        var d = isNaN(dig) ? (n % 1 === 0 || Math.abs(n) >= 100 ? 0 : 1) : clamp(Math.round(dig), 0, 3);
        try { return n.toLocaleString(undefined, Math.abs(n) >= 1e6 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: d }); } catch (e) { return String(n); }
    }
    /* ok / warn / alert from two thresholds; a warn over the alert means that low is bad (a battery) */
    function level(v, warn, alert) {
        if (isNaN(v)) return 'off';
        if (!isNaN(alert) && !isNaN(warn) && alert < warn) return v <= alert ? 'alert' : v <= warn ? 'warn' : 'ok';
        if (!isNaN(alert) && v >= alert) return 'alert';
        if (!isNaN(warn) && v >= warn) return 'warn';
        return 'ok';
    }
    function levelOf(ok, v, d) { return !ok ? 'off' : isNaN(num(d.warn)) && isNaN(num(d.alert)) ? '' : level(v, num(d.warn), num(d.alert)); }
    function when(s) { var t = Date.parse(s); return t > 0 && t < 4102444800000 ? t : NaN; }   /* 1970..2100 */

    /* ---------- nodes ---------- */
    function h(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
    function s(tag, attrs, cls) {
        var e = document.createElementNS(NS, tag);
        if (cls) e.setAttribute('class', cls);
        for (var k in attrs) e.setAttribute(k, String(attrs[k]));
        return e;
    }
    function svg(box, cls) { return s('svg', { viewBox: box, 'aria-hidden': 'true', focusable: 'false' }, cls); }
    function attr(el, k, v) { if (el.getAttribute(k) !== String(v)) el.setAttribute(k, v); }   /* a write that changes nothing makes no mutation: no redraw loop */
    /* A redraw changes the nodes that are there, it does not empty the element and build it again: the height never dips (a scroll position
       would be clamped at that moment), a transition has its node, and an unchanged figure makes no mutation at all. The new kids are built
       off the page, then each is made into what is already at its place (same kind of node: its attributes, its text, its children), else it
       takes the place. */
    function same(a, b) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName && a.namespaceURI === b.namespaceURI; }
    function morph(a, b) {
        if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; return; }
        var i, n, v;
        for (i = a.attributes.length - 1; i >= 0; i--) if (!b.hasAttribute(a.attributes[i].name)) a.removeAttribute(a.attributes[i].name);
        for (i = 0; i < b.attributes.length; i++) { n = b.attributes[i].name; v = b.attributes[i].value; if (a.getAttribute(n) !== v) a.setAttribute(n, v); }
        put(a, [].slice.call(b.childNodes));
    }
    function put(el, kids) {
        kids = kids.filter(Boolean);
        for (var i = 0; i < kids.length; i++) {
            var old = el.childNodes[i];
            if (!old) el.appendChild(kids[i]);
            else if (same(old, kids[i])) { if (old !== kids[i]) morph(old, kids[i]); } else el.replaceChild(kids[i], old);
        }
        while (el.childNodes.length > kids.length) el.removeChild(el.lastChild);
    }
    function mark(el, aria, lv) {
        if (lv) attr(el, 'data-lv', lv); else el.removeAttribute('data-lv');
        attr(el, 'role', 'img'); attr(el, 'aria-label', aria);
        var lab = el.querySelector('.c-label');
        if ((lv === 'warn' || lv === 'alert') && lab && !el.querySelector('.c-ico')) lab.insertBefore(icon(lv), lab.firstChild);   /* a state is never only a colour */
    }
    function meterRole(el, ok, v, mn, mx) {
        attr(el, 'role', 'meter');
        if (ok) { attr(el, 'aria-valuenow', v); attr(el, 'aria-valuemin', mn); attr(el, 'aria-valuemax', mx); }
    }
    /* a state is never only a colour: circle ok, triangle warn, square alert, ring off */
    function icon(lv) {
        var v = svg('0 0 20 20', 'c-ico'), g;
        if (lv === 'warn') {
            g = s('g', {}); g.appendChild(s('path', { d: 'M10 1 L19.5 18.5 H.5 Z' }));
            g.appendChild(s('path', { d: 'M9 7 H11 L10.6 13 H9.4 Z M9 14.3 H11 V16.3 H9 Z' }, 'c-cut'));
        } else if (lv === 'alert') {
            g = s('g', {}); g.appendChild(s('rect', { x: 1, y: 1, width: 18, height: 18 }));
            g.appendChild(s('path', { d: 'M6 6 L14 14 M14 6 L6 14' }, 'c-cut c-x'));
        } else g = lv === 'off' ? s('circle', { cx: 10, cy: 10, r: 6, fill: 'none', 'stroke-width': 3 }) : s('circle', { cx: 10, cy: 10, r: 8 });
        v.appendChild(g);
        return v;
    }
    function polar(r, a) { var t = a * Math.PI / 180; return [50 + r * Math.cos(t), 50 + r * Math.sin(t)]; }
    function arc(r, a0, a1) {
        var p = polar(r, a0), q = polar(r, a1);
        return 'M' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + ' A' + r + ' ' + r + ' 0 ' + (a1 - a0 > 180 ? 1 : 0) + ' 1 ' + q[0].toFixed(2) + ' ' + q[1].toFixed(2);
    }
    /* one rule for a value out of its bounds or missing: min over max is "no data", a value outside keeps its number and an arrow */
    function range(d) {
        var mn = num(d.min), mx = num(d.max);
        if (isNaN(mn)) mn = 0;
        var bad = !isNaN(mx) && mx <= mn;
        if (isNaN(mx) || mx <= mn) mx = mn + 100;
        return [mn, mx, bad];
    }
    function flag(v, mn, mx) { return v > mx ? '\u25b2' : v < mn ? '\u25bc' : ''; }
    function valueOf(d) { var rg = range(d), v = rg[2] ? NaN : num(d.value); return { v: v, ok: !isNaN(v), mn: rg[0], mx: rg[1], p: isNaN(v) ? 0 : (clamp(v, rg[0], rg[1]) - rg[0]) / (rg[1] - rg[0]) }; }
    function valueNode(x, d, unit) {
        var n = h('span', 'c-value', x.ok ? fmt(x.v, num(d.digits)) + (unit ? ' ' + unit : '') : '\u2014');
        if (x.ok && flag(x.v, x.mn, x.mx)) n.appendChild(h('small', 'c-flag', flag(x.v, x.mn, x.mx)));
        return n;
    }

    /* ---------- the components ---------- */
    var R = {};

    /* button and group have no drawing: the sheet styles them from their data-* words, the engine only marks them */
    R.button = R.group = function () {};

    /* text keeps what the AI wrote, unless it carries data-md: its words (data-text, else its own content) are markdown, drawn by the
       host from a tree of data (markdown.js) into real nodes. No markup is parsed; a link is text; the content read once is kept. */
    R.text = function (el, d) {
        if (d.md == null) { if (el._md) { el._md = 0; el.textContent = el._src || ''; } return; }
        var src = d.text != null ? d.text : el._src != null ? el._src : (el._src = el.textContent);
        el._md = 1;
        put(el, mdParse(src).map(mdNode));
        if (obs) obs.takeRecords();   /* our own drawing is not a change made by the page */
    };
    var obs = null, MD_TAG = { p: 'p', b: 'strong', i: 'em', c: 'code', q: 'blockquote', ul: 'ul', ol: 'ol', li: 'li', pre: 'pre', hr: 'hr', br: 'br', h1: 'h3', h2: 'h4', h3: 'h5' };
    function mdNode(n) {
        if (n.t === 'x') return document.createTextNode(n.s);
        var e = h(n.t === 'u' ? 'span' : MD_TAG[n.t], n.t === 'u' ? 'md-url' : n.t.charAt(0) === 'h' && n.t.length === 2 ? 'md-' + n.t : '');
        if (n.t === 'u' || n.t === 'c') e.textContent = n.s;
        else if (n.t === 'pre') e.appendChild(h('code', '', n.s));
        else if (n.t === 'ol' && n.s !== '1' && n.s) e.setAttribute('start', n.s);
        n.k.forEach(function (x) { e.appendChild(mdNode(x)); });
        return e;
    }

    R.stat = function (el, d) {
        var v = num(d.value), ok = !isNaN(v), lab = text(d.label), unit = text(d.unit, 8), tr = pick(d.trend, ['up', 'down', 'flat'], ''), delta = text(d.delta, 10);
        var line = h('span', 'c-line');
        line.appendChild(h('span', 'c-value', ok ? fmt(v, num(d.digits)) : '\u2014'));
        if (unit && ok) line.appendChild(h('span', 'c-unit', unit));
        if (tr && ok) {
            var t = h('span', 'c-trend'), a = svg('0 0 12 12', 'c-arrow');
            a.appendChild(s('path', { d: tr === 'up' ? 'M6 1 L11 10 H1 Z' : tr === 'down' ? 'M6 11 L11 2 H1 Z' : 'M1 5 H11 V7 H1 Z' }));
            t.appendChild(a); if (delta) t.appendChild(h('span', 'c-delta', delta));
            line.appendChild(t);
        }
        put(el, [h('span', 'c-label', lab), line, ok ? null : h('span', 'c-nodata', 'No data')]);
        mark(el, lab + ' ' + (ok ? fmt(v, num(d.digits)) + ' ' + unit + (tr ? ', ' + tr + ' ' + delta : '') : 'no data'), levelOf(ok, v, d));
    };

    function span(ms) {
        var t = Math.floor(ms / 1000), dd = Math.floor(t / 86400), hh = Math.floor(t % 86400 / 3600), mm = Math.floor(t % 3600 / 60), ss = t % 60;
        function p(n) { return n < 10 ? '0' + n : String(n); }
        return dd > 0 ? dd + 'd ' + p(hh) + ':' + p(mm) : hh > 0 ? hh + ':' + p(mm) + ':' + p(ss) : p(mm) + ':' + p(ss);
    }
    var mine = [];   /* the components drawn, counted here and not searched for: a flood costs nothing more */
    var live = [];   /* the clocks, countdowns and stopwatches that tick */
    R.time = function (el, d) {
        var mode = pick(d.mode, ['clock', 'date', 'countdown', 'elapsed'], 'clock'), lab = text(d.label), now = Date.now(), out = '\u2014', lv = '', sub = '';
        var DAY = { weekday: 'short', day: 'numeric', month: 'short' }, HM = { hour: '2-digit', minute: '2-digit' };
        if (mode === 'clock') {
            out = new Date(now).toLocaleTimeString(undefined, d.format === 'hms' ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : HM);
            sub = new Date(now).toLocaleDateString(undefined, DAY);
        } else {
            var at = when(d.at), secs = num(d.seconds);
            if (mode === 'countdown' && isNaN(at) && secs > 0 && secs <= 604800) {   /* a length: counted from the first draw, not restarted by a redraw */
                if (el._secs !== secs) { el._secs = secs; el._end = now + secs * 1000; }
                at = el._end;
            }
            if (isNaN(at)) lv = 'off';
            else if (mode === 'date') {
                out = new Date(at).toLocaleDateString(undefined, DAY);
                sub = d.format === 'datetime' ? new Date(at).toLocaleTimeString(undefined, HM) : '';
            } else if (mode === 'countdown') { out = at <= now ? '00:00' : span(at - now + 999); lv = at <= now ? 'alert' : ''; }
            else out = span(Math.max(0, now - at));
        }
        var line = h('span', 'c-line'); line.appendChild(h('span', 'c-value', out));
        put(el, [h('span', 'c-label', lab), line, sub ? h('span', 'c-sub', sub) : null]);
        mark(el, (lab ? lab + ' ' : '') + out + (sub ? ' ' + sub : ''), lv);
        attr(el, 'data-mode', mode);
        if (mode !== 'date' && live.indexOf(el) < 0) live.push(el);
    };

    R.meter = function (el, d) {
        var x = valueOf(d), unit = text(d.unit, 8), lab = text(d.label), seg = clamp(Math.round(num(d.segments) || 0), 0, MAX_SEG), bar = h('span', 'c-bar');
        if (seg > 1) { var on = Math.round(x.p * seg); for (var i = 0; i < seg; i++) bar.appendChild(h('i', i < on ? 'on' : '')); bar.setAttribute('data-seg', '1'); }
        else { var f = h('i', 'c-fill'); f.style.setProperty('--p', (x.p * 100).toFixed(1) + '%'); bar.appendChild(f); }
        var head = h('span', 'c-head');
        head.appendChild(h('span', 'c-label', lab)); head.appendChild(valueNode(x, d, unit));
        put(el, [head, bar, x.ok ? null : h('span', 'c-nodata', 'No data')]);
        mark(el, lab + ' ' + (x.ok ? fmt(x.v, num(d.digits)) + ' ' + unit : 'no data'), levelOf(x.ok, x.v, d));
        attr(el, 'data-orient', pick(d.orient, ['h', 'v'], 'h'));
        meterRole(el, x.ok, x.v, x.mn, x.mx);
    };

    R.gauge = function (el, d) {
        var x = valueOf(d), unit = text(d.unit, 8), lab = text(d.label), shp = pick(d.shape, ['arc', 'ring', 'dial'], 'arc');
        var ring = shp === 'ring', a0 = ring ? -90 : 150, a1 = ring ? 270 : 390, g = svg(shp === 'arc' ? '0 0 100 80' : '0 0 100 100', 'c-svg'), track, fill;
        if (ring) {
            track = s('circle', { cx: 50, cy: 50, r: 40, pathLength: 100, transform: 'rotate(-90 50 50)' }, 'c-track');
            fill = s('circle', { cx: 50, cy: 50, r: 40, pathLength: 100, transform: 'rotate(-90 50 50)' }, 'c-fill');
        } else {
            track = s('path', { d: arc(40, a0, a1), pathLength: 100 }, 'c-track');
            fill = s('path', { d: arc(40, a0, a1), pathLength: 100 }, 'c-fill');
        }
        fill.style.setProperty('--p', (x.p * 100).toFixed(2));
        g.appendChild(track);
        var ticks = s('g', {}, 'c-ticks');
        for (var i = 0; i <= (ring ? 9 : 10); i++) {
            var ang = a0 + (a1 - a0) * i / 10, o = polar(47, ang), n = polar(i % 5 ? 43.5 : 41.5, ang);
            ticks.appendChild(s('line', { x1: o[0].toFixed(2), y1: o[1].toFixed(2), x2: n[0].toFixed(2), y2: n[1].toFixed(2) }));
        }
        g.appendChild(ticks);
        if (x.ok) g.appendChild(fill);
        g.appendChild(ring ? s('circle', { cx: 50, cy: 50, r: 40, pathLength: 100, transform: 'rotate(-90 50 50)' }, 'c-gap') : s('path', { d: arc(40, a0, a1), pathLength: 100 }, 'c-gap'));   /* a style may show it: a segmented track */
        if (shp === 'dial' && x.ok) {
            var nd = s('g', { transform: 'rotate(' + (a0 + (a1 - a0) * x.p).toFixed(1) + ' 50 50)' }, 'c-needle');
            nd.appendChild(s('line', { x1: 50, y1: 50, x2: 86, y2: 50 })); nd.appendChild(s('circle', { cx: 50, cy: 50, r: 4 }));
            g.appendChild(nd);
        }
        var mid = h('span', 'c-mid'), box = h('span', 'c-dial');
        mid.appendChild(valueNode(x, d)); if (unit && x.ok) mid.appendChild(h('span', 'c-unit', unit)); if (!x.ok) mid.appendChild(h('span', 'c-nodata', 'No data'));
        box.appendChild(g); box.appendChild(mid);
        put(el, [box, h('span', 'c-label', lab)]);
        mark(el, lab + ' ' + (x.ok ? fmt(x.v, num(d.digits)) + ' ' + unit : 'no data'), levelOf(x.ok, x.v, d));
        attr(el, 'data-shape', shp);
        meterRole(el, x.ok, x.v, x.mn, x.mx);
    };

    /* one series (an array of numbers, null = a gap) or up to six (an array of such arrays) */
    function series(d) {
        var a = parse(d.values), names = parse(d.names), keep = clamp(Math.round(num(d.points) || 60), 2, MAX_POINTS);
        return (Array.isArray(a[0]) ? a.slice(0, MAX_SERIES) : [a]).map(function (v, i) { return { n: text(names[i], 16), v: nums(v, keep) }; });
    }
    function extent(ss, d) {
        var lo = Infinity, hi = -Infinity;
        ss.forEach(function (x) { x.v.forEach(function (n) { if (!isNaN(n)) { lo = Math.min(lo, n); hi = Math.max(hi, n); } }); });
        var mn = num(d.min), mx = num(d.max);
        if (isNaN(mn)) mn = isFinite(lo) ? lo : 0;
        if (isNaN(mx)) mx = isFinite(hi) ? hi : mn + 1;
        if (mx <= mn) mx = mn + 1;
        return [mn, mx];
    }
    function lines(v, mn, mx, W, H) {   /* the points of each run; a gap breaks the line */
        var parts = [], cur = [], n = v.length;
        for (var i = 0; i < n; i++) {
            if (isNaN(v[i])) { if (cur.length) parts.push(cur); cur = []; continue; }
            cur.push((i / Math.max(1, n - 1) * W).toFixed(1) + ',' + (H - clamp((v[i] - mn) / (mx - mn), 0, 1) * H).toFixed(1));
        }
        if (cur.length) parts.push(cur);
        return parts;
    }
    function count(v) { return v.filter(function (n) { return !isNaN(n); }).length; }

    R.spark = function (el, d) {
        var ss = series({ values: d.values, points: d.points }), v = ss[0].v, ex = extent(ss, d), lab = text(d.label), have = count(v) >= 2, g = svg('0 0 100 30', 'c-svg');
        g.setAttribute('preserveAspectRatio', 'none');
        if (have) lines(v, ex[0], ex[1], 100, 28).forEach(function (pts) {
            g.appendChild(s('polyline', { points: pts.join(' '), transform: 'translate(0 1)' }, 'c-pl'));
            var last = pts[pts.length - 1].split(',');
            g.appendChild(s('line', { x1: last[0], y1: Number(last[1]) + 1, x2: last[0], y2: Number(last[1]) + 1 }, 'c-end'));
        });
        var fin = v.filter(isFinite);
        put(el, [h('span', 'c-label', lab), g, have ? null : h('span', 'c-nodata', 'No data')]);
        mark(el, lab + (have ? ' trend from ' + fmt(fin[0]) + ' to ' + fmt(fin[fin.length - 1]) : ' no data'), have ? '' : 'off');
    };

    R.chart = function (el, d) {
        var ss = series(d), ex = extent(ss, d), mn = ex[0], mx = ex[1], unit = text(d.unit, 6), lab = text(d.label), W = 200, H = 80;
        var have = ss.some(function (x) { return count(x.v) >= 2; }), g = svg('0 0 ' + W + ' ' + H, 'c-svg');
        g.setAttribute('preserveAspectRatio', 'none');
        for (var i = 0; i <= 4; i++) g.appendChild(s('line', { x1: 0, x2: W, y1: i * H / 4, y2: i * H / 4 }, 'c-grid'));
        if (have) ss.forEach(function (x, k) {
            lines(x.v, mn, mx, W, H).forEach(function (pts) {
                if (d.fill === '1' && k === 0 && pts.length > 1) g.appendChild(s('polygon', { points: pts.join(' ') + ' ' + pts[pts.length - 1].split(',')[0] + ',' + H + ' ' + pts[0].split(',')[0] + ',' + H }, 'c-area'));
                g.appendChild(s('polyline', { points: pts.join(' ') }, 'c-ln c-s' + (k + 1)));
            });
        });
        var ax = h('span', 'c-axis'), body = h('span', 'c-body'), kids = [h('span', 'c-label', lab)];
        if (have) {
            ax.appendChild(h('span', '', fmt(mx) + unit)); ax.appendChild(h('span', '', fmt(mn) + unit));
            body.appendChild(ax); body.appendChild(g); kids.push(body);
        }
        if (ss.length > 1 || ss[0].n) {
            var lg = h('span', 'c-legend');
            ss.forEach(function (x, k) { if (x.n) { var it = h('span', 'c-key c-s' + (k + 1)); it.appendChild(h('i', '')); it.appendChild(document.createTextNode(x.n)); lg.appendChild(it); } });
            kids.push(lg);
        }
        if (!have) kids.push(h('span', 'c-nodata', 'No data'));
        put(el, kids);
        mark(el, (lab || 'Chart') + (have ? ', ' + ss.length + ' series, from ' + fmt(mn) + ' to ' + fmt(mx) + unit : ', no data'), have ? '' : 'off');
    };

    function labelStep(el, n) { return Math.max(1, Math.ceil(56 * n / (el.clientWidth || 320))); }   /* one label in `step`: none is cut */
    R.bars = function (el, d) {
        var v = nums(parse(d.values), 24), labels = parse(d.labels).map(function (x) { return text(x, 8); }), lab = text(d.label), unit = text(d.unit, 6);
        var fin = v.filter(function (n) { return !isNaN(n); }), top = Math.max.apply(null, fin), mn = Math.min(0, isNaN(num(d.min)) ? Math.min.apply(null, fin) : num(d.min)), mx = num(d.max);
        if (isNaN(mx)) mx = fin.length ? top : mn + 1;
        if (mx <= mn) mx = mn + 1;
        var step = el._step = labelStep(el, v.length), row = h('span', 'c-cols'), seen = false;
        v.forEach(function (n, i) {
            var b = h('span', 'c-col'), f = h('i', isNaN(n) ? 'c-bf gap' : 'c-bf');
            if (!isNaN(n)) { f.style.setProperty('--p', (clamp((n - mn) / (mx - mn), 0, 1) * 100).toFixed(1) + '%'); if (n === top && !seen) { seen = true; b.setAttribute('data-top', '1'); } }
            b.appendChild(f); b.appendChild(h('span', 'c-tick', i % step === 0 ? labels[i] || '' : ''));
            row.appendChild(b);
        });
        put(el, [h('span', 'c-label', lab), row]);
        mark(el, (lab || 'Bars') + (fin.length ? ', max ' + fmt(top) + ' ' + unit : ', no data'), fin.length ? '' : 'off');
    };

    R.rows = function (el, d) {   /* [[label, value, state], ...] */
        var all = parse(d.rows), more = all.length - MAX_ROWS, kids = all.slice(0, more > 0 ? MAX_ROWS - 1 : MAX_ROWS).map(function (r) {
            r = Array.isArray(r) ? r : [];
            var lv = pick(r[2], LEVELS, 'ok'), lab = text(r[0], 40), val = text(r[1], 24), p = h('div', 'c-row');
            p.setAttribute('data-lv', lv); p.setAttribute('role', 'listitem'); p.setAttribute('aria-label', lab + ' ' + val + ' ' + lv);
            put(p, [icon(lv), h('span', 'c-label', lab), h('span', 'c-value', val || '\u2014')]);
            return p;
        });
        if (more > 0) kids.push(h('div', 'c-row', '+' + (more + 1) + ' more'));   /* what is cut is said, never silent */
        put(el, kids); attr(el, 'role', 'list');
    };

    R.led = function (el, d) {
        var lv = pick(d.state, LEVELS, 'ok'), lab = text(d.label);
        put(el, [icon(lv), h('span', 'c-label', lab)]);
        mark(el, lab + ' ' + lv, lv);
        attr(el, 'data-blink', d.blink === '1' && lv === 'alert' ? '1' : '0');
    };

    R.banner = function (el, d) {   /* keeps its text */
        var lv = pick(d.level, ['info', 'attention', 'urgent'], 'info');
        attr(el, 'data-level', lv); attr(el, 'role', lv === 'urgent' ? 'alert' : 'status');
        if (!el.querySelector('.c-ico')) el.insertBefore(icon(lv === 'urgent' ? 'alert' : lv === 'attention' ? 'warn' : 'ok'), el.firstChild);
    };

    R.tabs = function (el) {   /* built once: its children carrying data-tab="Label" become the panels */
        if (el._built) return;
        el._built = true;
        var panels = [].slice.call(el.querySelectorAll(':scope > [data-tab]')).slice(0, MAX_TABS), bar = h('div', 'c-tabbar'), btns = [];
        bar.setAttribute('role', 'tablist');
        function show(k) { panels.forEach(function (pn, i) { pn.hidden = i !== k; btns[i].setAttribute('aria-selected', i === k ? 'true' : 'false'); btns[i].tabIndex = i === k ? 0 : -1; }); }
        panels.forEach(function (pn, i) {
            var b = h('button', 'c-tab', text(pn.getAttribute('data-tab'), 16)); b.type = 'button'; b.setAttribute('role', 'tab');
            b.addEventListener('click', function () { show(i); });
            b.addEventListener('keydown', function (e) { var k = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1; if (k >= 0 && k < panels.length) { show(k); btns[k].focus(); } });
            pn.setAttribute('role', 'tabpanel'); btns.push(b); bar.appendChild(b);
        });
        el.insertBefore(bar, el.firstChild);
        show(0);
    };

    /* ---------- the engine: find, draw, redraw on change ---------- */
    var ATTRS = ['value', 'min', 'max', 'unit', 'label', 'trend', 'delta', 'warn', 'alert', 'digits', 'shape', 'orient', 'segments', 'values', 'names', 'labels', 'points', 'fill',
        'rows', 'mode', 'at', 'seconds', 'format', 'state', 'blink', 'level', 'md', 'text'];
    function data(el) { var d = {}; for (var i = 0; i < ATTRS.length; i++) { var v = el.getAttribute('data-' + ATTRS[i]); if (v != null) d[ATTRS[i]] = v.length > MAX_ATTR ? '' : v; } return d; }
    function draw(el) {
        var t = el.getAttribute('data-c'), f = Object.prototype.hasOwnProperty.call(R, t) ? R[t] : null;
        if (!f) return;
        var real = el.tagName === 'BUTTON';
        if (!real) el.removeAttribute('data-press');   /* a touch is sent by a real <button> only */
        if ((t === 'button') !== real) return;   /* the button component is a <button>, and only that */
        if (el._c === 2) return;   /* over the ceiling: left as it is */
        if (!el._c) {
            if (mine.length >= MAX_COMPONENTS) mine = mine.filter(function (e) { return e.isConnected; });
            if (mine.length >= MAX_COMPONENTS) { el._c = 2; el.textContent = '\u2014'; return; }   /* a dash, not silence */
            el._c = 1; mine.push(el); el.classList.add('c', 'c-' + t);
        }
        if (t === 'bars' && !el._ro && window.ResizeObserver) {
            el._ro = new ResizeObserver(function () { if (labelStep(el, nums(parse(el.getAttribute('data-values')), 24).length) !== el._step) draw(el); });
            el._ro.observe(el);
        }
        try { f(el, data(el)); } catch (e) { el._err = 1; el.textContent = '\u2014'; }
    }
    function all(root) { var l = root.querySelectorAll('[data-c]'); for (var i = 0; i < l.length; i++) draw(l[i]); }
    function start() {
        all(document);
        var q = [], timer = 0;
        var mo = new MutationObserver(function (recs) {
            recs.forEach(function (r) {
                if (r.type !== 'attributes') {
                    var own = r.target.nodeType === 1 ? r.target : r.target.parentElement, md = own && own.closest ? own.closest('[data-c][data-md]') : null;
                    if (md && md._md && !md._q) { md._src = null; md._q = 1; q.push(md); }   /* the page rewrote a markdown text: read it again */
                }
                if (r.type === 'childList') {   /* a component added by the AI's script (our own nodes carry no data-c) */
                    for (var k = 0; k < r.addedNodes.length; k++) { var a = r.addedNodes[k]; if (a.nodeType === 1) { if (a.hasAttribute('data-c')) draw(a); all(a); } }
                    return;
                }
                var c = r.target.closest ? r.target.closest('[data-c]') : null;
                if (c && !c._q) { c._q = 1; q.push(c); }
            });
            if (!timer) timer = setTimeout(function () { timer = 0; q.splice(0).forEach(function (e) { e._q = 0; draw(e); }); mo.takeRecords(); }, 60);
        });
        obs = mo;
        mo.observe(document.body, { characterData: true, attributes: true, attributeFilter: ATTRS.map(function (a) { return 'data-' + a; }), subtree: true, childList: true });
        setInterval(function () {
            if (document.hidden) return;
            live = live.filter(function (e) { return e.isConnected; });
            live.forEach(draw); mo.takeRecords();
        }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}

/* The source text the host puts in a frame. */
export const ENGINE_JS = `(function(){var mdParse=(${markdownParser.toString()})();(${componentsEngine.toString()})();})();`;
