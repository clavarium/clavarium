/* The bounded scans of web/mail-view.js give exactly what the regular expressions they replaced gave
   (24-12): every small string over a small alphabet, then long random ones, compared with those
   expressions kept here as the reference; and the sanitizer still blocks what it blocked. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const holder = {};
new Function('window', readFileSync(new URL('../web/mail-view.js', import.meta.url), 'utf8'))(holder);
const { scan, sanitize, parse } = holder.clavariumMail;

const DEEP = process.env.MAIL_SCAN_DEEP ? 1 : 0; /* MAIL_SCAN_DEEP=1: one more character everywhere */
/* Every string over `alphabet` up to `max` long: check(s) is called on each; returns how many. */
function every(alphabet, max, check) {
    let count = 0;
    const walk = (s) => { check(s); count++; if (s.length < max) for (const c of alphabet) walk(s + c); };
    walk('');
    return count;
}
function seeded(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
function randoms(tokens, count, maxTokens, check, seed) {
    const rnd = seeded(seed);
    for (let n = 0; n < count; n++) { let s = ''; const k = Math.floor(rnd() * maxTokens); for (let i = 0; i < k; i++) s += tokens[Math.floor(rnd() * tokens.length)]; check(s); }
    return count;
}
const same = (a, b, s) => assert.deepEqual(a, b, `differs on ${JSON.stringify(s)}`);

/* The previous expressions. */
const OLD = {
    qp: (s) => s.replace(/[ \t]+(\r?\n)/g, '$1'),
    end: (s) => s.replace(/[ \t]+$/, ''),
    comment: (s) => s.replace(/\s*\(([^)]*)\)\s*$/, ''),
    note: (s) => { const m = /\(([^)]*)\)\s*$/.exec(s); return m ? m[1] : null; },
    angle: (s) => { const m = /^(.*?)<([^>]*)>\s*$/.exec(s); return m ? { name: m[1], address: m[2] } : null; },
    url: (s) => s.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (all, q, v) => `[${v}]`),
};

test('isBlank is the \\s of a regular expression, on every UTF-16 unit', () => {
    for (let c = 0; c < 65536; c++) { const ch = String.fromCharCode(c); assert.equal(scan.isBlank(ch), /\s/.test(ch), `U+${c.toString(16)}`); }
});

test('quoted-printable line ends, trailing blanks of a line: as before', () => {
    let n = every([' ', '\t', '\r', '\n', 'a', '='], 8, (s) => same(scan.trimLineEnds(s), OLD.qp(s), s));
    n += every([' ', '\t', 'a', '\n', '\r'], 8, (s) => same(scan.trimEndBlanks(s), OLD.end(s), s));
    n += randoms([' ', '\t', '\r\n', '\n', '\r', 'a', '=', '  '], 100000, 30, (s) => { same(scan.trimLineEnds(s), OLD.qp(s), s); same(scan.trimEndBlanks(s), OLD.end(s), s); }, 11);
    console.log(`  ${n} strings`);
});

test('a comment at the end of an address or a date: as before', () => {
    let n = every(['(', ')', ' ', '\t', 'a', '\n', '\u00a0'], 7 + DEEP, (s) => {
        same(scan.dropEndComment(s), OLD.comment(s), s);
        const c = scan.endComment(s); same(c ? c.note : null, OLD.note(s), s);
        const t = s.trim(); const ct = scan.endComment(t); same(ct ? t.slice(0, ct.start) : t, OLD.comment(t), t);
    });
    n += randoms(['(', ')', ' ', '\t', 'ab', '\n', '\u2003', ',', '('], 200000, 30, (s) => { same(scan.dropEndComment(s), OLD.comment(s), s); const c = scan.endComment(s); same(c ? c.note : null, OLD.note(s), s); }, 12);
    console.log(`  ${n} strings`);
});

test('a name and an address in angle brackets: as before', () => {
    const check = (raw) => { const s = raw.trim(); const m = scan.endAngle(s); same(m, OLD.angle(s), s); };
    let n = every(['<', '>', ' ', 'a', '\n', '\r', '\u2028', '"'], 7, check);
    n += randoms(['<', '>', ' ', 'ab', '\n', '"', '\u2029', ',', '<a', 'c>'], 200000, 30, check, 13);
    console.log(`  ${n} strings`);
});

test('url( in a style: the same pictures taken, the same text left', () => {
    const check = (s) => same(scan.replaceUrls(s, (v) => `[${v}]`), OLD.url(s), s);
    let n = every(['u', 'r', 'l', '(', ')', '"', "'", ' ', '\t', 'a'], 6 + DEEP, check);
    /* from "url(": every ending of up to 7 over the signs that matter, newline and capitals too */
    n += every(['"', "'", ' ', '\n', ')', 'a', '(', 'U'], 7, (t) => check(`url(${t}`));
    n += every(['"', "'", ' ', '\n', ')', 'a'], 7, (t) => check(`xurl(${t}url(${t.slice(0, 3)}`));
    n += randoms(['url(', 'URL(', 'uRl(', '"', "'", ' ', '\t', '\n', '\r', '\u2028', ')', 'a', 'b', '(', ';', '\u00a0'], 400000, 40, check, 14);
    console.log(`  ${n} strings`);
});

test('the sanitizer still blocks remote pictures, scripts and expressions, in every spelling of url(', () => {
    const remote = ['http://example.com/a.png', '//example.com/a.png', ' HTTPS://example.com/a.png '];
    const spell = (u) => [`url(${u})`, `url( ${u} )`, `URL("${u}")`, `url('${u}')`, `url(\t"${u}"\n)`, `u\\rl(${u})`, `&#117;rl(${u})`];
    for (const u of remote) for (const css of spell(u)) {
        const attr = css.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const out = sanitize(`<div style="background:${attr}">x</div><style>p{background:${css}}</style><img src="${u}">`).html;
        assert.ok(!/example\.com/.test(out), `leaked: ${css}`);
        const open = sanitize(`<div style="background:${attr}">x</div>`, { remote: true }).html;
        assert.ok(/example\.com/.test(open), `lost with remote on: ${css}`);
    }
    const bad = sanitize('<div style="width:expression(alert(1));background:url(javascript:alert(1));x:behavior:url(a.htc)">x</div>').html;
    assert.ok(!/expression\s*\(|javascript:|behaviou?r\s*:/i.test(bad), bad);
    assert.ok(/background:none/.test(sanitize('<p style="background:url(javascript:alert(1))">').html));
    const kept = sanitize('<p style="background:url(data:image/png;base64,AAAA)">').html;
    assert.ok(/url\(&quot;data:image\/png;base64,AAAA&quot;\)/.test(kept), kept);
});

test('parse: addresses with a comment, a date with a comment, as before', () => {
    const mail = parse(new TextEncoder().encode('From: ann@example.com (Ann E)\r\nTo: Bo <bo@example.org>, "Doe, Cy" <cy@example.org>\r\nDate: Tue, 04 Nov 2025 10:00:00 +0000 (UTC)\r\nSubject: s\r\n\r\nx'));
    assert.deepEqual(mail.from, [{ name: 'Ann E', address: 'ann@example.com' }]);
    assert.deepEqual(mail.to.map((a) => a.address), ['bo@example.org', 'cy@example.org']);
    assert.equal(mail.date.toISOString(), '2025-11-04T10:00:00.000Z');
});

test('links found in plain words: the same links, the same words, as before', () => {
    const OLD = (text) => {
        const out = []; const re = /\b(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
        let last = 0; let m; const t = String(text ?? '');
        while ((m = re.exec(t))) {
            let link = m[0]; const trail = /[.,;:!?)\]]+$/.exec(link); if (trail) link = link.slice(0, -trail[0].length);
            if (m.index > last) out.push({ text: t.slice(last, m.index) });
            out.push({ text: link, href: /^(https?|mailto):/i.test(link) ? link : `mailto:${link}` });
            last = m.index + link.length; re.lastIndex = last;
        }
        if (last < t.length) out.push({ text: t.slice(last) });
        return out;
    };
    const check = (s) => same(holder.clavariumMail.linkify(s), OLD(s), s);
    let n = every(['h', 't', 'p', ':', '/', '@', '.', 'a', '-', ' '], 6, check);
    n += every(['http://', 'https://', 'mailto:', '@', '.', 'a', 'bc', '-', ' ', ')', '_'], 6, check);
    n += randoms(['http://', 'https://', 'http', 's', 'mailto:', 'mailto', '@', '.', '..', 'a', 'bc', 'Z9', '-', '_', '%', '+', ' ', '\n', ')', ']', '(', ',', '<', '>', '"', "'", 'com', 'x.y', 'é', '!'], 400000, 14, check, 31);
    console.log(`  ${n} strings`);
});
