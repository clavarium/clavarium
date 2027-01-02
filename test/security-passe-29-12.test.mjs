/* The security pass of 29-12 (weak findings F1, F2, F4, F6 and the nine alerts rewritten for the analyser). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const timed = (fn) => { const t = process.hrtime.bigint(); const out = fn(); return { out, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

test('F1 screen-watch: an alternation inside a quantified group is no rule (exponential time)', async () => {
    const { sanitizeRegexp } = await import('../config/launch/screen-watch.mjs');
    for (const bad of ['(a|a)+$', '(.|a)*b', '(a|b){2,}', '(a|b){30}', '((a|b))+', '(x(a|a)y)*z', '(?:a|a)+$']) assert.equal(sanitizeRegexp(bad), null, bad);
    for (const ok of ['(a|b)', '(a|b)?', 'yes|no', '(?:Allow|Deny) once', 'a+b*', '(abc)+', '(a|b)\\d+', '[(|]+']) assert.equal(sanitizeRegexp(ok), ok, ok);
    /* what the person is shown is never searched with such a pattern: it is no rule at all */
    const { rulesOf } = await import('../config/launch/screen-watch.mjs');
    assert.equal(rulesOf(['link:(a|a)+$']).length, 0);
});

/* F2: the pasted-page cleaner runs in linear time. */
function stripOf() {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const from = app.indexOf('    /* PASTE-HAZARDS-START */');
    const to = app.indexOf('    /* PASTE-HAZARDS-END */');
    if (from < 0 || to < from) {
        /* before the rewrite: the regex pair */
        const a = app.indexOf('    const HAZARD_ELEMENTS = '); const b = app.indexOf('    /* The marks of what is written in a block');
        return new Function(`${app.slice(a, b)}\nreturn stripHtmlHazards;`)();
    }
    return new Function(`${app.slice(from, to)}\nreturn stripHtmlHazards;`)();
}

test('F2 stripHtmlHazards: hostile pastes take milliseconds, not seconds', () => {
    const strip = stripOf();
    for (const hostile of ['<a' + ' '.repeat(100000), '<script '.repeat(30000), '<a ' + 'on'.repeat(50000), '<a' + ' x=1'.repeat(30000), '<!--'.repeat(30000), '<'.repeat(100000), '<style>'.repeat(30000)]) {
        const { ms } = timed(() => strip(hostile));
        assert.ok(ms < 200, `${hostile.slice(0, 12)}... took ${ms} ms`);
    }
});

test('F2 stripHtmlHazards: the same result on the usual cases', () => {
    const strip = stripOf();
    assert.equal(strip('<p>a<script>x()</script><b onclick="y()">b</b><!-- c --></p>'), '<p>a<b>b</b></p>');
    assert.equal(strip('<p>a<SCRIPT type=x>x()</SCRIPT >b<style>p{}</style><iframe src=x></iframe><img src=x onerror=alert(1)>c</p>'), '<p>ab<img src=x>c</p>');
    assert.equal(strip('<scr<script>x</script>ipt>alert(1)</script>'), '');
    assert.equal(strip('<a href="https://a.b/" onmouseover=\'x()\' title=t>l</a>'), '<a href="https://a.b/" title=t>l</a>');
    assert.equal(strip('<meta charset="utf-8"><b>fort</b> <i>doux</i>'), '<b>fort</b> <i>doux</i>');
    assert.equal(strip('a<script>never closed'), 'a');
    assert.equal(strip('1 < 2 and 3 > 2'), '1 < 2 and 3 > 2');
    assert.equal(strip(undefined), '');
});

test('alert 4 (boxes): signs are drawn by rejection: a byte of the biased tail is thrown away, never folded in', async () => {
    const { signsFrom, newCode } = await import('../server/boxes.mjs');
    const digits = '0123456789';              /* 256 % 10 = 6: bytes 250..255 would favour 0..5 */
    const calls = [];
    const bytes = (n) => { calls.push(n); return Buffer.from(calls.length === 1 ? [255, 250, 253, 9, 7, 249, 0] : [1, 2, 3, 4, 5, 6, 7, 8]); };
    assert.equal(signsFrom(digits, 4, bytes), '9790', '255, 250 and 253 are thrown away; 9, 7, 249 and 0 are kept');
    assert.ok(calls.length >= 1);
    assert.equal(signsFrom('AB', 6, () => Buffer.from([0, 1, 2, 3, 255, 254])), 'ABABBA');
    assert.match(newCode(), /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
});

test('alert 35 (main): the inline script of the maintenance page is found whatever the case or the attributes of its tag', async () => {
    const { inlineScript } = await import('../server/main.mjs');
    assert.equal(inlineScript('<p>a</p><script>let a = 1;</script><p>b</p>'), 'let a = 1;');
    assert.equal(inlineScript('<SCRIPT>let a = 1;</SCRIPT>'), 'let a = 1;');
    assert.equal(inlineScript('<script type="module" defer>x()</script >'), 'x()');
    assert.equal(inlineScript('<script>x()</script\t\n bar>'), 'x()', 'an end tag may hold anything up to its ">"');
    assert.equal(inlineScript('<p>no script</p>'), '');
    const page = readFileSync(new URL('../deploy/maintenance.html', import.meta.url), 'utf8');
    assert.equal(inlineScript(page), page.slice(page.indexOf('<script>') + 8, page.indexOf('</script>')), 'the real page: the same script as before');
});

test('alerts 19 and 25 (mail view): a style keeps its pictures and loses every scheme that runs or carries a page, and every "<"', async () => {
    const holder = {};
    new Function('window', readFileSync(new URL('../web/mail-view.js', import.meta.url), 'utf8'))(holder);
    const { sanitize } = holder.clavariumMail;
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const kept = sanitize(`<div style="background:url(${png});color:red">x</div>`).html;
    assert.match(kept, /background:url\((?:&quot;|")data:image\/png;base64,iVBORw0KGgo=/, kept);
    for (const bad of ['background:javascript:alert(1)', 'behavior:url(a.htc)', 'x:vbscript:msgbox', 'x:data:text/html,<b>', 'background:url(data:text/html;base64,PGI+)', 'width:expression(alert(1))']) {
        const out = sanitize(`<div style="${bad}">x</div>`).html;
        assert.doesNotMatch(out, /javascript:|vbscript:|data:text|expression\s*\(|behaviou?r\s*:/i, `${bad} -> ${out}`);
    }
    const sheet = sanitize('<style>p{color:red}</style\n><b>x</b><style>a{x:y}</STYLE ><script>alert(1)</script><style>q{}</ style><i>y</i>').html;
    assert.doesNotMatch(sheet, /<script|alert/i);
    for (const tag of sheet.match(/<style>[\s\S]*?<\/style>/g) ?? []) assert.doesNotMatch(tag.slice(7, -8), /</, tag);
    const hostile = sanitize('<style>p{x:y}</sty</style>le><img src=x onerror=alert(1)>{}</style>').html;
    assert.doesNotMatch(hostile, /<img[^>]*onerror/i, hostile);
});

test('alerts 26 and 27 (app): a label is the TEXT of a block, markup spans taken out in one linear scan', () => {
    const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const from = app.indexOf('    function textOnly(');
    assert.ok(from > 0, 'textOnly exists');
    const to = app.indexOf('\n    }\n', from) + 7;
    const textOnly = new Function(`${app.slice(from, to)}\nreturn textOnly;`)();
    assert.equal(textOnly('a <b>bold</b> and <i>it</i>'), 'a bold and it');
    assert.equal(textOnly('<scr<script>ipt>x</script>'), 'ipt>x');
    assert.equal(textOnly('if a < b and c > d'), 'if a  d', 'a "<" that has its ">" further on opens a span, as before');
    assert.equal(textOnly('1 < 2'), '1 < 2');
    assert.equal(textOnly(undefined), '');
    const t = process.hrtime.bigint(); textOnly('<'.repeat(200000)); textOnly('<a '.repeat(100000));
    assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 300, 'linear');
    assert.doesNotMatch(app, /replace\(\/<\[\^>\]\*>\/g, ''\)/, 'no regular expression of the kind is left');
});

test('F6 nextcloudBase: a Nextcloud at home stays allowed; the link-local range, the "this host" range, disguised numbers and known metadata names are refused', async () => {
    const { nextcloudBase } = await import('../server/accounts.mjs');
    const ip = (...parts) => parts.join('.');   /* addresses are written from their parts: they are no machine of anybody's */
    for (const [typed, base] of [
        ['cloud.example.com', 'https://cloud.example.com'],
        ['https://cloud.example.com/sub/index.php/apps/files', 'https://cloud.example.com/sub'],
        [`https://${ip(192, 168, 1, 20)}:8443/nextcloud/`, `https://${ip(192, 168, 1, 20)}:8443/nextcloud`],
        [`${ip(10, 0, 0, 5)}`, `https://${ip(10, 0, 0, 5)}`],
        [`https://${ip(127, 0, 0, 1)}:8443`, `https://${ip(127, 0, 0, 1)}:8443`],
        [`${ip(172, 20, 0, 4)}`, `https://${ip(172, 20, 0, 4)}`],
        ['nas.home.arpa', 'https://nas.home.arpa'],
    ]) assert.equal(nextcloudBase(typed), base, typed);
    for (const bad of [
        `https://${ip(169, 254, 169, 254)}`, `${ip(169, 254, 0, 1)}`, `https://${ip(169, 254, 169, 254)}:443/latest/meta-data`, `https://[::ffff:${ip(169, 254, 169, 254)}]`,
        `https://${ip(0, 0, 0, 0)}`, `${ip(0, 0, 0, 0)}:8443`, `https://${ip(0, 1, 2, 3)}`,
        'https://0x7f.1', 'https://2130706433', 'https://0177.0.0.1', 'https://127.1', 'https://0xa9.0xfe.0xa9.0xfe', 'https://3232235777',
        'https://metadata.google.internal', 'https://metadata.google.internal./x', 'https://thing.internal', 'https://a.b.internal', 'https://metadata.example.com', 'https://METADATA.tencentyun.com',
        'https://user:pw@cloud.example.com', 'http://cloud.example.com', 'localhost', 'https://[::1]',
    ]) assert.throws(() => nextcloudBase(bad), (e) => e.status === 400 && String(e.message).length < 80, bad);
});
