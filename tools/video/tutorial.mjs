/* TUTORIALS (18-12, the owner): a scenario with a `tutorial` part is also a tutorial of the site -- one source,
 * three things that always agree, made again in one command (make.mjs):
 *   docs/tutorials/<name>.html          its page: the film (captions on), what you need, the steps (what to do,
 *                                       what to type, what you see), what it can do, sentences to try, what next;
 *   docs/tutorials/<name>-slides.html   its slides: one file that works offline, a picture and a step per slide,
 *                                       to show someone (arrow keys, Home, End, or a tap);
 *   docs/tutorials/<name>.json          its stamp: what it was made from (the scenario and the tests it names).
 * A stamp that no longer matches (stale.mjs) says the tutorial must be made again. The pictures are the film's own
 * frames, at the end of each line. v2 (18-12, the personas' review): a real how-to, captions, no install line.
 *
 * tutorial: { lead, needs[], steps[{ do, type?, see? }] (one per line but the last), can[], tryIt[], next[[t, href]],
 *             tests[] } */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './stage.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sha = (file) => createHash('sha256').update(readFileSync(join(REPO, file))).digest('hex');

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

/* The page, in the site's own frame (style.css, the header and the footer every page has). */
function page(sc, film) {
    const t = sc.tutorial;
    const sections = [
        t.needs?.length ? `    <section>\n      <h2>What you need</h2>\n      ${list(t.needs.map(esc))}\n    </section>` : '',
        `    <section>\n      <h2>Step by step</h2>\n      <ol class="tuto-steps">\n${stepsOf(sc).map((s) => `        <li>${stepHtml(s)}</li>`).join('\n')}\n      </ol>\n    </section>`,
        t.can?.length ? `    <section>\n      <h2>What it can do</h2>\n      ${list(t.can.map(esc))}\n    </section>` : '',
        t.tryIt?.length ? `    <section>\n      <h2>Sentences to try</h2>\n      ${list(t.tryIt.map((x) => `<code class="say">${esc(x)}</code>`), 'tuto-tries')}\n    </section>` : '',
        t.next?.length ? `    <section>\n      <h2>Next</h2>\n      <p class="tuto-next">${t.next.map(([w, h]) => `<a href="${esc(h)}">${esc(w)}</a>`).join(' · ')}</p>\n    </section>` : '',
    ].filter(Boolean).join('\n');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sc.title)} · Clavarium tutorial</title>
<meta name="description" content="${esc(t.lead)}">
<meta name="robots" content="noindex">
<link rel="stylesheet" href="../style.css?v=20261218c">
<script src="../site.js?v=20261129" defer></script>
</head>
<body>
<div class="wrap">
  <header class="top">
    <a class="logo" href="../index.html">&gt;_ clavarium</a>
    <button class="menu" data-open-map>☰ Menu</button>
    <a class="gh" href="https://github.com/clavarium/clavarium">GitHub</a>
  </header>
  <!-- Made by tools/video/make.mjs from tools/video/scenarios/${esc(sc.name)}.mjs: never edited by hand. -->
  <main class="tuto">
    <div class="exp-banner">Experimental page, being fine-tuned.</div>
    <div class="page-hero">
      <span class="kind f">Tutorial</span>
      <h1>${esc(sc.title)}</h1>
      <p class="lead">${esc(t.lead)}</p>
    </div>
    <section>
      <video class="demo tuto-film" width="1920" height="1080" muted playsinline controls preload="none" poster="../shots/${esc(sc.name)}-desk-poster.png" aria-label="${esc(sc.title)}"><source src="../shots/${esc(film)}" type="video/mp4"><track kind="captions" src="../shots/${esc(film.replace(/\.mp4$/, '.vtt'))}" srclang="en" label="English" default></video>
      <p class="small"><a href="${esc(sc.name)}-slides.html">The same as slides</a>: one file, works offline, to show someone.</p>
    </section>
${sections}
  </main>
  <footer>
    <div class="meta"><span>Free and open source, MIT.</span><a href="../index.html">Home</a><a href="../install.html">Install</a><a href="../faq.html">FAQ</a></div>
  </footer>
</div>
</body>
</html>
`;
}

/* The slides: everything inside (pictures as data), so the file can be sent and opened anywhere. */
function slides(sc, shots) {
    const steps = stepsOf(sc);
    const n = steps.length + 2;
    const items = [`<section class="s on" aria-label="1 of ${n}"><div class="t"><span class="k">Clavarium tutorial</span><h1>${esc(sc.title)}</h1><p>${esc(sc.tutorial.lead)}</p></div></section>`,
        ...steps.map((s, i) => `<section class="s" aria-label="${i + 2} of ${n}"><img alt="" src="data:image/jpeg;base64,${shots[i].toString('base64')}"><p><b>${i + 1}.</b> ${esc(s.do)}${s.type ? `<br><code>${esc(s.type)}</code>` : ''}${s.see ? `<br><small>You see: ${esc(s.see)}</small>` : ''}</p><p class="zoom">Tap the picture to enlarge it; on a phone, turn it sideways.</p></section>`),
        `<section class="s" aria-label="${n} of ${n}"><div class="t"><h1>${esc(sc.lines.at(-1))}</h1><p>clavarium.org</p></div></section>`];
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sc.title)} · Clavarium slides</title>
<style>
:root{--bg:#f7f6f2;--ink:#1d1d1b;--mute:#5d5b55;--line:#dcd9d0;--code:#ecebe5}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--ink:#eeece6;--mute:#a9a69e;--line:#3a3934;--code:#26261f}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:18px/1.45 system-ui,sans-serif}
.s{display:none;height:100%;box-sizing:border-box;padding:16px max(16px,env(safe-area-inset-left)) 64px;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.s.on{display:flex}
.s img{max-width:100%;max-height:calc(100% - 120px);object-fit:contain;border:1px solid var(--line);border-radius:10px;cursor:zoom-in}
.s img.big{position:fixed;inset:0;max-width:none;max-height:none;width:100vw;height:100vh;object-fit:contain;background:var(--bg);border:0;border-radius:0;cursor:zoom-out;z-index:2}
.s p{margin:0;max-width:60ch;text-align:center}
.s code{display:inline-block;margin-top:6px;padding:2px 8px;border-radius:6px;background:var(--code);font:.95em ui-monospace,monospace}
.zoom{color:var(--mute);font-size:.8rem}@media (min-width:900px){.zoom{display:none}}
.t{text-align:center;max-width:30ch}.t h1{font-size:2rem;margin:0 0 .4em;text-wrap:balance}.t p{color:var(--mute)}.t .k{display:block;font:700 .8rem/1 system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--mute);margin:0 0 .8em}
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

export function writeTutorial(sc, shots, film) {
    const steps = stepsOf(sc);
    if (steps.length !== sc.lines.length - 1) throw new Error(`${sc.name}: ${steps.length} steps for ${sc.lines.length - 1} lines`);
    if (shots.length < steps.length || shots.slice(0, steps.length).some((x) => !x)) throw new Error(`${sc.name}: a picture is missing for a step`);
    const dir = join(REPO, 'docs', 'tutorials');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sc.name}.html`), page(sc, film));
    writeFileSync(join(dir, `${sc.name}-slides.html`), slides(sc, shots));
    writeFileSync(join(dir, `${sc.name}.json`), `${JSON.stringify({ name: sc.name, made: new Date().toISOString().slice(0, 10), from: stampOf(sc) }, null, 2)}\n`);
    return join(dir, `${sc.name}.html`);
}
