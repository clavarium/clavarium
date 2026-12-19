/* TUTORIALS (18-12, the owner): a scenario with a `tutorial` part is also a tutorial of the site -- one source,
 * three things that always agree, made again in one command (make.mjs):
 *   docs/tutorials/<name>.html          its page: the film (captions on), what you need, the steps (what to do,
 *                                       what to type, what you see), what it can do, sentences to try, more tutorials;
 *   docs/tutorials/<name>-slides.html   its slides: one file that works offline, a picture and a step per slide,
 *                                       to show someone (arrow keys, Home, End, or a tap);
 *   docs/tutorials/<name>.json          its stamp: what it was made from (the scenario and the tests it names), and
 *                                       what the index of tutorials shows of it;
 *   docs/tutorials/index.html           all the tutorials, from their stamps (writeIndex).
 * A stamp that no longer matches (stale.mjs) says the tutorial must be made again. The pictures are the film's own
 * frames, each step's answer (just before the next line). v2 (18-12, the personas' review): a real how-to, captions, no install line.
 * v3 (18-12, the owner): a tutorial must not look like the welcome film. From its first frame it says it is a
 * tutorial of ONE feature; it ends on « Interested in other features? See our other tutorials », a few related
 * pages named, and a QR code (bottom right) to the index of tutorials. The film, the slides and the page alike.
 *
 * tutorial: { feature, lead, needs[], steps[{ do, type?, see? }] (one per line but the last), can[], tryIt[],
 *             related[{ title, href (from docs/), line }], tests[] } */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { REPO } from './stage.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sha = (file) => createHash('sha256').update(readFileSync(join(REPO, file))).digest('hex');
const SITE = `https://${readFileSync(join(REPO, 'docs', 'CNAME'), 'utf8').trim()}/`;

/* Where every tutorial points at its end: the index of tutorials, its address as written under the QR code. */
export const INDEX_URL = `${SITE}tutorials/`;
export const INDEX_SAYS = INDEX_URL.replace(/^https:\/\//, '').replace(/\/$/, '');
export const MORE = { title: 'Interested in other features?', sub: 'See our other tutorials.' };
export const qrSvg = () => QRCode.toString(INDEX_URL, { type: 'svg', margin: 1 });
/* The line under the title, everywhere (film, slides, page, index): what kind of thing this is. */
export const featureLine = (sc) => `How to use one Clavarium feature: ${sc.tutorial.feature}.`;

/* The film's first and last cards, the same for every tutorial; the first is also there from the very first frame
   (make.mjs gives it to filmed() as its opening). */
export const openingOf = (sc) => ({ text: sc.title, kicker: 'Tutorial', sub: featureLine(sc) });
export const openingCard = (card, sc) => card(sc.title, openingOf(sc));
export const endingCard = async (card, sc) => card(MORE.title, { sub: MORE.sub, linesSay: 'Related features:', lines: (sc.tutorial.related ?? []).map((r) => r.title), qr: await qrSvg(), qrSays: INDEX_SAYS });

/* What a tutorial stands on: its scenario and each test it names, by their content. */
export function stampOf(sc) {
    const files = [`tools/video/scenarios/${sc.name}.mjs`, ...(sc.tutorial.tests ?? [])];
    const missing = files.filter((f) => !existsSync(join(REPO, f)));
    if (missing.length) throw new Error(`${sc.name}: no such test: ${missing.join(', ')}`);
    return Object.fromEntries(files.map((f) => [f, sha(f)]));
}

/* The steps of a tutorial: its own, else the film's lines. */
const stepsOf = (sc) => sc.tutorial.steps ?? sc.lines.slice(0, -1).map((l) => ({ do: l }));
const stepHtml = (s) => `${esc(s.do)}${s.type ? `\n          <code class="say">${esc(s.type)}</code>` : ''}${s.see ? `\n          <span class="see">You see: ${esc(s.see)}</span>` : ''}`;
const list = (items, cls = '') => `<ul${cls ? ` class="${cls}"` : ''}>\n${items.map((i) => `        <li>${i}</li>`).join('\n')}\n      </ul>`;
const relatedHtml = (related, up) => list(related.map((r) => `<a href="${esc(up + r.href)}">${esc(r.title)}</a>${r.line ? `<br><span class="small">${esc(r.line)}</span>` : ''}`), 'tuto-related');

/* Every tutorial's slides, two ways (18-12, the owner): open them here, or download the one file (pictures inside,
   works offline) to show someone. */
export const slidesFile = (name) => `clavarium-tutorial-${name}-slides.html`;
const slideLinks = (name) => `<a href="${esc(name)}-slides.html">Open the slides</a> · <a href="${esc(name)}-slides.html" download="${esc(slidesFile(name))}">Download the slides (one file, works offline)</a>`;

/* The frame every page of the site has: style.css, the header, the footer. */
const frame = ({ title, description, body }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="noindex">
<link rel="stylesheet" href="../style.css?v=20261218d">
<script src="../site.js?v=20261129" defer></script>
</head>
<body>
<div class="wrap">
  <header class="top">
    <a class="logo" href="../index.html">&gt;_ clavarium</a>
    <button class="menu" data-open-map>☰ Menu</button>
    <a class="gh" href="https://github.com/clavarium/clavarium">GitHub</a>
  </header>
${body}
  <footer>
    <div class="meta"><span>Free and open source, MIT.</span><a href="../index.html">Home</a><a href="../install.html">Install</a><a href="../faq.html">FAQ</a></div>
  </footer>
</div>
</body>
</html>
`;

/* The page of one tutorial. */
function page(sc, film) {
    const t = sc.tutorial;
    const sections = [
        t.needs?.length ? `    <section>\n      <h2>What you need</h2>\n      ${list(t.needs.map(esc))}\n    </section>` : '',
        `    <section>\n      <h2>Step by step</h2>\n      <ol class="tuto-steps">\n${stepsOf(sc).map((s) => `        <li>${stepHtml(s)}</li>`).join('\n')}\n      </ol>\n    </section>`,
        t.can?.length ? `    <section>\n      <h2>What it can do</h2>\n      ${list(t.can.map(esc))}\n    </section>` : '',
        t.tryIt?.length ? `    <section>\n      <h2>Sentences to try</h2>\n      ${list(t.tryIt.map((x) => `<code class="say">${esc(x)}</code>`), 'tuto-tries')}\n    </section>` : '',
        `    <section class="tuto-more">\n      <h2>More tutorials</h2>\n      <p>${esc(MORE.title)} <a href="index.html">${esc(MORE.sub.replace(/\.$/, ''))}</a>.</p>${t.related?.length ? `\n      <p class="small">Related features:</p>\n      ${relatedHtml(t.related, '../')}` : ''}\n    </section>`,
    ].filter(Boolean).join('\n');
    return frame({ title: `${sc.title} · Clavarium tutorial`, description: `${featureLine(sc)} ${t.lead}`, body: `  <!-- Made by tools/video/make.mjs from tools/video/scenarios/${esc(sc.name)}.mjs: never edited by hand. -->
  <main class="tuto">
    <div class="exp-banner">Experimental page, being fine-tuned.</div>
    <div class="page-hero">
      <span class="kind f">Tutorial</span>
      <h1>${esc(sc.title)}</h1>
      <p class="tuto-one">${esc(featureLine(sc))}</p>
      <p class="lead">${esc(t.lead)}</p>
    </div>
    <section>
      <video class="demo tuto-film" width="1920" height="1080" muted playsinline controls preload="none" poster="../shots/${esc(sc.name)}-desk-poster.png" aria-label="${esc(sc.title)}"><source src="../shots/${esc(film)}" type="video/mp4"><track kind="captions" src="../shots/${esc(film.replace(/\.mp4$/, '.vtt'))}" srclang="en" label="English" default></video>
      <p class="tuto-slides">${slideLinks(sc.name)}</p>
    </section>
${sections}
  </main>` });
}

/* The index of tutorials: one entry per stamp, then the related pages they name. */
export function writeIndex() {
    const dir = join(REPO, 'docs', 'tutorials');
    const all = readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8'))).filter((x) => x.title).sort((a, b) => a.title.localeCompare(b.title));
    const related = [...new Map(all.flatMap((x) => x.related ?? []).map((r) => [r.href, r])).values()];
    const entries = all.map((x) => `      <li class="tuto-entry">
        <a class="tuto-poster" href="${esc(x.name)}.html" tabindex="-1" aria-hidden="true"><img src="../shots/${esc(x.poster)}" alt="" width="1920" height="1080" loading="lazy"></a>
        <div>
          <h2><a href="${esc(x.name)}.html">${esc(x.title)}</a></h2>
          <p class="tuto-one">${esc(x.feature)}</p>
          <p>${esc(x.lead)}</p>
          <p class="small"><a href="${esc(x.name)}.html">Watch and read</a> · ${slideLinks(x.name)}</p>
        </div>
      </li>`).join('\n');
    const html = frame({ title: 'Tutorials · Clavarium', description: 'Clavarium, one feature at a time: a short film, the steps, and slides to show someone.', body: `  <!-- Made by tools/video/make.mjs from docs/tutorials/*.json: never edited by hand. -->
  <main class="tuto">
    <div class="exp-banner">Experimental page, being fine-tuned.</div>
    <div class="page-hero">
      <span class="kind f">Tutorials</span>
      <h1>Clavarium, one feature at a time</h1>
      <p class="lead">Each tutorial: a short film, the steps, and slides to show someone.</p>
    </div>
    <section>
      <ul class="tuto-index">
${entries}
      </ul>
    </section>${related.length ? `
    <section class="tuto-more">
      <h2>Related features</h2>
      ${relatedHtml(related, '../')}
    </section>` : ''}
  </main>` });
    writeFileSync(join(dir, 'index.html'), html);
    return join(dir, 'index.html');
}

/* The slides: everything inside (pictures as data), so the file can be sent and opened anywhere. */
function slides(sc, shots, qr) {
    const steps = stepsOf(sc);
    const n = steps.length + 2;
    const related = sc.tutorial.related ?? [];
    const items = [`<section class="s on" aria-label="1 of ${n}"><div class="t"><span class="k">Tutorial</span><h1>${esc(sc.title)}</h1><p class="one">${esc(featureLine(sc))}</p><p>${esc(sc.tutorial.lead)}</p></div></section>`,
        ...steps.map((s, i) => `<section class="s" aria-label="${i + 2} of ${n}"><img alt="" src="data:image/jpeg;base64,${shots[i].toString('base64')}"><p><b>${i + 1}.</b> ${esc(s.do)}${s.type ? `<br><code>${esc(s.type)}</code>` : ''}${s.see ? `<br><small>You see: ${esc(s.see)}</small>` : ''}</p><p class="zoom">Tap the picture to enlarge it; on a phone, turn it sideways.</p></section>`),
        `<section class="s end" aria-label="${n} of ${n}"><div class="t"><h1>${esc(MORE.title)}</h1><p><a href="${esc(INDEX_URL)}">${esc(MORE.sub)}</a></p>${related.length ? `<p class="rel">Related features:</p><ul>${related.map((r) => `<li><a href="${esc(SITE + r.href)}">${esc(r.title)}</a></li>`).join('')}</ul>` : ''}</div><a class="qr" href="${esc(INDEX_URL)}" aria-label="All tutorials: ${esc(INDEX_SAYS)}">${qr}<span>${esc(INDEX_SAYS)}</span></a></section>`];
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sc.title)} · Clavarium tutorial slides</title>
<style>
:root{--bg:#f7f6f2;--ink:#1d1d1b;--mute:#5d5b55;--line:#dcd9d0;--code:#ecebe5;--f:#2f6f5e;--on:#f7f6f2}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--ink:#eeece6;--mute:#a9a69e;--line:#3a3934;--code:#26261f;--f:#7cc7ae;--on:#10201b}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:18px/1.45 system-ui,sans-serif}
a{color:var(--f)}
.s{display:none;position:relative;height:100%;box-sizing:border-box;padding:16px max(16px,env(safe-area-inset-left)) 64px;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.s.on{display:flex}
.s img{max-width:100%;max-height:calc(100% - 120px);object-fit:contain;border:1px solid var(--line);border-radius:10px;cursor:zoom-in}
.s img.big{position:fixed;inset:0;max-width:none;max-height:none;width:100vw;height:100vh;object-fit:contain;background:var(--bg);border:0;border-radius:0;cursor:zoom-out;z-index:2}
.s p{margin:0;max-width:60ch;text-align:center}
.s code{display:inline-block;margin-top:6px;padding:2px 8px;border-radius:6px;background:var(--code);font:.95em ui-monospace,monospace}
.zoom{color:var(--mute);font-size:.8rem}@media (min-width:900px){.zoom{display:none}}
.t{text-align:center;max-width:34ch}.t h1{font-size:2rem;margin:0 0 .4em;text-wrap:balance}.t p{color:var(--mute);margin-top:.6em}
.t .k{display:inline-block;font:800 .8rem/1 system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--on);background:var(--f);border-radius:999px;padding:.55em 1.1em;margin:0 0 1em}
.t p.one{color:var(--f);font-weight:600;font-size:1.1rem;text-wrap:balance}
.t p.rel{margin-top:1.2em;font-size:.85rem}
.t ul{list-style:none;padding:0;margin:.4em 0 0;display:grid;gap:.5em;font-weight:600}
.t li::before{content:"→ ";color:var(--mute)}
.qr{position:absolute;right:max(16px,env(safe-area-inset-right));bottom:72px;display:grid;justify-items:center;gap:6px;color:var(--mute);font-size:.8rem;text-decoration:none}
.qr svg{width:clamp(88px,14vmin,150px);height:auto;background:#fff;padding:6px;border-radius:8px}
@media (max-height:560px),(max-width:420px){.s.end{justify-content:flex-start;padding-top:32px}.qr{position:static;margin-top:8px}}
nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center;gap:12px;padding:8px}
nav button{font:inherit;min-width:48px;min-height:44px;padding:6px 16px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit}
nav span{align-self:center;color:var(--mute);font-size:.9rem}
</style></head><body>
<!-- Made by tools/video/make.mjs from tools/video/scenarios/${esc(sc.name)}.mjs: never edited by hand. -->
${items.join('\n')}
<nav><button type="button" id="b" aria-label="Previous slide">‹</button><span id="n" aria-live="polite"></span><button type="button" id="f" aria-label="Next slide">›</button></nav>
<script>
var s=document.querySelectorAll('.s'),i=0;function go(k){i=Math.max(0,Math.min(s.length-1,k));s.forEach(function(x,j){x.classList.toggle('on',j===i)});document.getElementById('n').textContent=(i+1)+' / '+s.length;var b=document.querySelector('img.big');if(b)b.classList.remove('big')}
document.getElementById('b').onclick=function(){go(i-1)};document.getElementById('f').onclick=function(){go(i+1)};
document.querySelectorAll('.s img').forEach(function(m){m.onclick=function(){m.classList.toggle('big')}});
addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown')go(i+1);else if(e.key==='ArrowLeft'||e.key==='PageUp')go(i-1);else if(e.key==='Home')go(0);else if(e.key==='End')go(s.length-1);else if(e.key==='Escape'){var b=document.querySelector('img.big');if(b)b.classList.remove('big')}});go(0);
</script></body></html>
`;
}

/* Captions for the page's film: the subtitles as WebVTT (a <track> reads no SRT). */
export const vttOf = (srt) => `WEBVTT\n\n${srt.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2')}`;

export async function writeTutorial(sc, shots, film) {
    const steps = stepsOf(sc);
    if (steps.length !== sc.lines.length - 1) throw new Error(`${sc.name}: ${steps.length} steps for ${sc.lines.length - 1} lines`);
    if (shots.length < steps.length || shots.slice(0, steps.length).some((x) => !x)) throw new Error(`${sc.name}: a picture is missing for a step`);
    if (!sc.tutorial.feature) throw new Error(`${sc.name}: tutorial.feature is missing (the one feature it teaches)`);
    for (const r of sc.tutorial.related ?? []) if (!existsSync(join(REPO, 'docs', r.href))) throw new Error(`${sc.name}: related page docs/${r.href} does not exist`);
    const dir = join(REPO, 'docs', 'tutorials');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sc.name}.html`), page(sc, film));
    writeFileSync(join(dir, `${sc.name}-slides.html`), slides(sc, shots, await qrSvg()));
    const shown = { title: sc.title, feature: featureLine(sc), lead: sc.tutorial.lead, poster: film.replace(/\.mp4$/, '-poster.png'), related: sc.tutorial.related ?? [] };
    writeFileSync(join(dir, `${sc.name}.json`), `${JSON.stringify({ name: sc.name, made: new Date().toISOString().slice(0, 10), ...shown, from: stampOf(sc) }, null, 2)}\n`);
    writeIndex();
    return join(dir, `${sc.name}.html`);
}
