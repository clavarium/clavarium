/* TUTORIALS (18-12, the owner): a scenario with a `tutorial` part is also a tutorial of the site -- one source,
 * three things that always agree, made again in one command (make.mjs):
 *   docs/tutorials/<name>.html          its page: the film, then the same steps as text, and a link to its slides;
 *   docs/tutorials/<name>-slides.html   its slides: one file that works offline, a picture and a line per step,
 *                                       to show someone (arrow keys, or a tap);
 *   docs/tutorials/<name>.json          its stamp: what it was made from (the scenario and the tests it names).
 * A stamp that no longer matches (stale.mjs) says the tutorial must be made again: its tests were added to,
 * taken from or changed, or its scenario was. The pictures are the film's own frames, taken at each line. */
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

/* The page, in the site's own frame (style.css, the header and the footer every page has). */
function page(sc, film) {
    const steps = sc.lines.slice(0, -1);
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sc.title)} · Clavarium tutorial</title>
<meta name="description" content="${esc(sc.tutorial.lead)}">
<meta name="robots" content="noindex">
<link rel="stylesheet" href="../style.css?v=20261218">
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
  <main>
    <div class="exp-banner">Experimental page, being fine-tuned.</div>
    <div class="page-hero">
      <span class="kind f">Tutorial</span>
      <h1>${esc(sc.title)}</h1>
      <p class="lead">${esc(sc.tutorial.lead)}</p>
    </div>
    <section>
      <video class="demo" muted playsinline controls preload="none" poster="../shots/${esc(sc.name)}-desk-poster.png" aria-label="${esc(sc.title)}"><source src="../shots/${esc(film)}" type="video/mp4"></video>
      <p class="small">Demo: invented data, scripted assistant. <a href="${esc(sc.name)}-slides.html">The same as slides</a> (one file, works offline).</p>
    </section>
    <section>
      <h2>Step by step</h2>
      <ol>
${steps.map((l) => `        <li>${esc(l)}</li>`).join('\n')}
      </ol>
    </section>
  </main>
  <footer>
    <p class="cmd-label">Install on your server, in one line:</p>
    <div class="cmd"><code>curl -fsSL https://clavarium.org/install.sh | sudo bash</code><button type="button">Copy</button></div>
    <div class="meta"><span>Free and open source, MIT.</span><a href="../index.html">Home</a><a href="../install.html">Install</a><a href="../faq.html">FAQ</a></div>
  </footer>
</div>
</body>
</html>
`;
}

/* The slides: everything inside (pictures as data), so the file can be sent and opened anywhere. */
function slides(sc, shots) {
    const items = [`<section class="s on"><div class="t"><h1>${esc(sc.title)}</h1><p>${esc(sc.tutorial.lead)}</p></div></section>`,
        ...sc.lines.slice(0, -1).map((l, i) => `<section class="s"><img alt="" src="data:image/jpeg;base64,${shots[i].toString('base64')}"><p>${i + 1}. ${esc(l)}</p></section>`),
        `<section class="s"><div class="t"><h1>${esc(sc.lines.at(-1))}</h1><p>clavarium.org</p></div></section>`];
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sc.title)} · Clavarium slides</title>
<style>
:root{--bg:#f7f6f2;--ink:#1d1d1b;--mute:#5d5b55;--line:#dcd9d0}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--ink:#eeece6;--mute:#a9a69e;--line:#3a3934}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:18px/1.45 system-ui,sans-serif}
.s{display:none;height:100%;box-sizing:border-box;padding:16px max(16px,env(safe-area-inset-left)) 56px;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.s.on{display:flex}
.s img{max-width:100%;max-height:calc(100% - 90px);border:1px solid var(--line);border-radius:10px}
.s p{margin:0;max-width:60ch;text-align:center}
.t{text-align:center;max-width:40ch}.t h1{font-size:2rem;margin:0 0 .4em}.t p{color:var(--mute)}
nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center;gap:12px;padding:8px}
nav button{font:inherit;padding:6px 16px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit}
nav span{align-self:center;color:var(--mute);font-size:.9rem}
</style></head><body>
<!-- Made by tools/video/make.mjs from tools/video/scenarios/${esc(sc.name)}.mjs: never edited by hand. -->
${items.join('\n')}
<nav><button type="button" id="b" aria-label="Previous">‹</button><span id="n"></span><button type="button" id="f" aria-label="Next">›</button></nav>
<script>
var s=document.querySelectorAll('.s'),i=0;function go(k){i=Math.max(0,Math.min(s.length-1,k));s.forEach(function(x,j){x.classList.toggle('on',j===i)});document.getElementById('n').textContent=(i+1)+' / '+s.length}
document.getElementById('b').onclick=function(){go(i-1)};document.getElementById('f').onclick=function(){go(i+1)};
addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' ')go(i+1);if(e.key==='ArrowLeft')go(i-1)});go(0);
</script></body></html>
`;
}

export function writeTutorial(sc, shots, film) {
    if (shots.length < sc.lines.length - 1 || shots.slice(0, sc.lines.length - 1).some((x) => !x)) throw new Error(`${sc.name}: a picture is missing for a step`);
    const dir = join(REPO, 'docs', 'tutorials');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sc.name}.html`), page(sc, film));
    writeFileSync(join(dir, `${sc.name}-slides.html`), slides(sc, shots));
    writeFileSync(join(dir, `${sc.name}.json`), `${JSON.stringify({ name: sc.name, made: new Date().toISOString().slice(0, 10), from: stampOf(sc) }, null, 2)}\n`);
    return join(dir, `${sc.name}.html`);
}
