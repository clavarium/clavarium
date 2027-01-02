/* THE LOOK OF THE COMPONENTS (components.js), as text that buildSrcdoc puts in a frame. BASE_CSS is the plain look and the one
 * layout; it reads only the variables of the page's style (--bg --text --accent --calm --important --alert --border --font --radius
 * --segments --button*). A style adds a sheet of variables (--c-*) and a few shapes, never script. No image, no font, no address:
 * the frame has no network. Sizes are in em from data-size (s, m, l, xl); text is never under --fmin (20 px), touch targets are 48 px. */
/* the base sheet */
export const BASE_CSS = String.raw`.c { --k: var(--k0, 1); --fmin: 20px; --lv: var(--accent); --dim: color-mix(in srgb, var(--text) 68%, var(--bg));
  --c-track: color-mix(in srgb, var(--text) 15%, var(--bg)); --c-cap: round; --c-stroke: 9; --c-upper: none; --c-track-w: var(--c-stroke);
  box-sizing: border-box; display: block; min-width: 0; margin: 0 0 .6em; font-family: var(--font); color: var(--text); font-size: calc(var(--k) * var(--u, 1rem)); line-height: 1.2; text-transform: var(--c-upper); }
.c[hidden], .c [hidden] { display: none !important; }
.c *, .c *::before, .c *::after { box-sizing: border-box; }
.c[data-size="s"] { --k: .85; --k0: .85; } .c[data-size="l"] { --k: 1.4; --k0: 1.4; } .c[data-size="xl"] { --k: 2; --k0: 2; }
[data-lv="ok"] { --lv: var(--calm); } [data-lv="warn"] { --lv: var(--important); } [data-lv="alert"] { --lv: var(--alert); } [data-lv="off"] { --lv: var(--dim); }
.c-flag { font-size: .55em; margin-left: .15em; vertical-align: .35em; }
.c-label { display: block; font-size: max(var(--fmin), .8em); color: var(--dim); overflow-wrap: anywhere; margin-bottom: .1em; }
.c-value { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.c-unit { font-size: max(var(--fmin), .55em); color: var(--dim); margin-left: .25em; line-height: 1.2; }
.c-mid .c-unit { margin-left: 0; }
.c-ico { width: 1.15em; height: 1.15em; flex: none; fill: var(--lv); stroke: var(--lv); }
.c-label .c-ico { width: 1em; height: 1em; vertical-align: -.15em; margin-right: .3em; }
.c-svg { display: block; width: 100%; overflow: visible; }

/* text */
.c-text { display: block; overflow-wrap: anywhere; container-type: inline-size; font-size: max(var(--fmin), 1em); }
.c-text[data-role="title"] { font-size: max(28px, min(1.6em, 11cqi)); font-weight: 700; color: var(--accent); }
.c-text[data-role="subtitle"] { font-size: max(24px, 1.2em); font-weight: 600; }
.c-text[data-role="note"] { font-size: max(var(--fmin), .8em); color: var(--dim); }
.c-text[data-role="big"] { font-size: max(40px, min(3em, 17cqi)); font-weight: 700; color: var(--accent); line-height: 1.05; }
/* markdown text: normal case, calm weight, in every style (a style's capitals and centring stop at its door) */
.c-text[data-md] { font-size: max(var(--fmin), 1em); font-weight: 400; line-height: 1.45; color: var(--text); text-align: left !important; text-transform: none !important; letter-spacing: normal !important; }
.c-text[data-md][data-role="subtitle"] { font-size: max(24px, 1.2em); } .c-text[data-md][data-role="note"] { font-size: max(var(--fmin), .8em); color: var(--dim); }
.c-text[data-md] > :first-child { margin-top: 0; } .c-text[data-md] > :last-child { margin-bottom: 0; }
.c-text[data-md] p, .c-text[data-md] ul, .c-text[data-md] ol, .c-text[data-md] blockquote, .c-text[data-md] pre { margin: 0 0 .6em; }
.c-text[data-md] h3, .c-text[data-md] h4, .c-text[data-md] h5 { margin: .8em 0 .3em; line-height: 1.2; font-weight: 700; }
.c-text[data-md] .md-h1 { font-size: max(30px, 1.7em); color: var(--accent); } .c-text[data-md] .md-h2 { font-size: max(24px, 1.3em); } .c-text[data-md] .md-h3 { font-size: max(var(--fmin), 1.05em); }
.c-text[data-md] ul, .c-text[data-md] ol { padding-left: 2em; } .c-text[data-md] li { margin: .2em 0; } .c-text[data-md] li > ul, .c-text[data-md] li > ol { margin: .2em 0 0; }
.c-text[data-md] strong { font-weight: 700; } .c-text[data-md] em { font-style: italic; }
.c-text[data-md] blockquote { margin: .8em 0;  padding: .1em .8em; border-left: .2em solid var(--accent); color: var(--dim); }
.c-text[data-md] blockquote blockquote { margin-bottom: 0; }
.c-text[data-md] code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: max(var(--fmin), .9em); padding: .05em .3em; border-radius: calc(var(--radius, 6px) / 2); background: color-mix(in srgb, var(--text) 10%, var(--bg)); overflow-wrap: anywhere; }
.c-text[data-md] pre { padding: .5em .7em; border-radius: calc(var(--radius, 6px) / 2); background: color-mix(in srgb, var(--text) 10%, var(--bg)); white-space: pre-wrap; overflow-wrap: anywhere; } .c-text[data-md] pre code { padding: 0; background: none; }
.c-text[data-md] hr { border: 0; border-top: 1px solid var(--border); margin: .8em 0; }
.c-text[data-md] .md-url { color: var(--dim); overflow-wrap: anywhere; }

/* stat and time: label, big value, unit, trend */
.c-stat, .c-time, .c-meter, .c-gauge, .c-spark, .c-chart, .c-bars { container-type: inline-size; }
.c-stat .c-line, .c-time .c-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 .2em; }
.c-stat .c-value, .c-time .c-value { font-size: max(32px, min(2.4em, 17cqi)); font-weight: 700; color: var(--lv); line-height: 1.3; }
.c-stat[data-lv] .c-value, .c-time[data-lv] .c-value { color: var(--lv); }
.c-time[data-mode="date"] .c-value { font-size: max(28px, min(1.7em, 11cqi)); }
.c-trend { display: inline-flex; align-items: center; gap: .25em; font-size: max(var(--fmin), .7em); color: var(--dim); }
.c-arrow { width: .9em; height: .9em; fill: var(--lv); }
.c-sub { display: block; margin-top: .2em; font-size: max(var(--fmin), .8em); color: var(--dim); }

/* meter: linear bar, smooth or segmented */
.c-head { display: flex; justify-content: space-between; align-items: baseline; gap: .5em; margin-bottom: .25em; }
.c-head .c-value { font-size: max(var(--fmin), 1.1em); font-weight: 700; text-align: right; }
.c-bar { display: block; height: max(.9em, 14px); border-radius: var(--radius, 8px); background: var(--c-track); overflow: hidden; position: relative; }
.c-bar .c-fill { -webkit-mask-image: var(--segments, none); mask-image: var(--segments, none); position: absolute; left: 0; top: 0; bottom: 0; width: var(--p); background: var(--lv); border-radius: inherit; }
.c-bar[data-seg] { display: flex; gap: max(2px, .12em); background: none; overflow: visible; }
.c-bar[data-seg] i { flex: 1; background: var(--c-track); border-radius: calc(var(--radius, 8px) / 3); }
.c-bar[data-seg] i.on { background: var(--lv); }
.c-meter[data-orient="v"] { display: inline-block; width: 6em; }
.c-meter[data-orient="v"] .c-bar { height: 9em; width: 2.4em; margin: 0 auto; }
.c-meter[data-orient="v"] .c-bar .c-fill { top: auto; width: auto; left: 0; right: 0; height: var(--p); }
.c-meter[data-orient="v"] .c-bar[data-seg] { flex-direction: column-reverse; }
.c-meter[data-orient="v"] .c-head { flex-direction: column; align-items: center; }

/* gauge */
.c-dial { display: block; position: relative; width: min(100%, 11em); aspect-ratio: 1; margin: 0 auto; }
.c-gauge[data-shape="arc"] .c-dial { aspect-ratio: 100 / 80; }   /* an arc has no bottom: the box is cut there */
.c-dial .c-svg { position: absolute; inset: 0; height: 100%; }
.c-track, .c-fill, .c-gap { fill: none; stroke-width: var(--c-stroke); stroke-linecap: var(--c-cap); }
.c-track { stroke: var(--c-track); stroke-width: var(--c-track-w); }
.c-fill { stroke: var(--lv); stroke-dasharray: var(--p) 100; }
.c-gap { display: none; stroke: var(--bg); stroke-width: calc(var(--c-stroke) + 1); stroke-dasharray: .9 3.1; stroke-linecap: butt; }
.c-ticks { display: none; stroke: var(--dim); stroke-width: 1; }
.c-needle { display: none; stroke: var(--text); fill: var(--text); stroke-width: 2; stroke-linecap: round; }
.c-gauge[data-shape="dial"] .c-needle { display: inline; }
.c-gauge[data-shape="dial"] .c-fill { stroke-width: 3; opacity: .9; }
.c-gauge[data-shape="dial"] .c-track { stroke-width: 3; }
.c-gauge[data-shape="dial"] .c-ticks { display: inline; }
.c-mid { gap: .1em; position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.c-gauge[data-shape="arc"] .c-mid { padding-top: 20%; }
.c-mid .c-value { font-size: max(28px, min(2.3em, 14cqi)); font-weight: 700; color: var(--lv); line-height: 1.3; }
.c-gauge[data-shape="dial"] .c-mid { justify-content: flex-end; padding: 0; }
.c-gauge[data-shape="dial"] .c-mid .c-value { font-size: max(24px, min(1.4em, 11cqi)); color: var(--text); }
.c-gauge > .c-label { text-align: center; margin-top: .1em; }

/* spark and chart */
.c-spark .c-svg { height: max(2em, 40px); }
.c-pl { fill: none; stroke: var(--lv); stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; }
.c-end { stroke: var(--lv); stroke-width: 8; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.c-body { display: grid; grid-template-columns: auto 1fr; gap: .4em; align-items: stretch; }
.c-axis { display: flex; flex-direction: column; justify-content: space-between; font-size: max(var(--fmin), .7em); color: var(--dim); font-variant-numeric: tabular-nums; }
.c-chart .c-svg { height: max(7em, 140px); }
.c-grid { stroke: var(--c-track); stroke-width: 1; vector-effect: non-scaling-stroke; }
.c-ln { fill: none; stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.c-area { fill: var(--accent); opacity: .16; }
.c-s1 { --sc: var(--accent); } .c-s2 { --sc: var(--calm); } .c-s3 { --sc: var(--important); } .c-s4 { --sc: var(--alert); } .c-s5 { --sc: var(--dim); } .c-s6 { --sc: var(--text); }
.c-ln { stroke: var(--sc); }
.c-ln.c-s2, .c-key.c-s2 { --sc: var(--calm); } .c-ln.c-s3, .c-key.c-s3 { --sc: var(--important); }
.c-ln.c-s2 { stroke-dasharray: 9 5; } .c-ln.c-s3 { stroke-dasharray: 2 5; } .c-ln.c-s4 { stroke-dasharray: 9 4 2 4; } .c-ln.c-s5 { stroke-dasharray: 1 3; }
.c-legend { display: flex; flex-wrap: wrap; gap: .2em 1em; margin-top: .3em; font-size: max(var(--fmin), .75em); color: var(--dim); }
.c-key { display: inline-flex; align-items: center; gap: .4em; } .c-key i { width: 1.4em; height: 0; border-top: .28em solid var(--sc); }
.c-key.c-s2 i { border-top-style: dashed; } .c-key.c-s3 i { border-top-style: dotted; }
.c-nodata { display: block; font-size: max(var(--fmin), .8em); color: var(--dim); }
.c-mid .c-nodata { font-size: max(var(--fmin), .6em); }

/* bars */
.c-cols { display: flex; align-items: stretch; gap: max(3px, .2em); height: max(8em, 160px); }
.c-col { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; }
.c-bf { display: block; height: var(--p); min-height: 2px; background: color-mix(in srgb, var(--accent) 70%, var(--bg)); border-radius: var(--radius, 6px) var(--radius, 6px) 0 0; }
.c-col:first-child .c-tick { text-align: left; } .c-col:last-child .c-tick { text-align: right; }
.c-col[data-top] .c-bf { background: var(--accent); }
.c-bf.gap { height: 2px; background: var(--c-track); }
.c-tick { display: block; min-height: 1.2em; text-align: center; font-size: max(var(--fmin), .65em); color: var(--dim); overflow: visible; white-space: nowrap; }

/* rows: list of states, from JSON */
.c-rows { display: block; border-top: 1px solid var(--border); }
.c-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .5em; min-height: max(48px, 2.4em); border-bottom: 1px solid var(--border); }
.c-row .c-label { overflow-wrap: break-word; color: var(--text); font-size: max(var(--fmin), .85em); margin: 0; }
.c-row .c-value { font-size: max(var(--fmin), .85em); font-weight: 700; color: var(--lv); text-align: right; }
.c-row[data-lv="off"] .c-value { color: var(--dim); }

/* led */
.c-led { display: inline-flex; align-items: center; gap: .5em; min-height: 1.5em; }
.c-led .c-label { color: var(--text); font-size: max(var(--fmin), .85em); }
.c-led .c-ico { width: 1.1em; height: 1.1em; }
.c-led[data-blink="1"] .c-ico { animation: c-blink 1s steps(2, jump-none) infinite; }
@keyframes c-blink { 50% { opacity: .55; } }
.c-cut { fill: var(--bg); stroke: none; } .c-x { fill: none; stroke: var(--bg); stroke-width: 2.4; }
@media (prefers-reduced-motion: reduce) { .c-led[data-blink="1"] .c-ico { animation: none; } }

/* banner */
.c-banner { display: flex; align-items: center; gap: .4em; padding: .5em .7em; border-radius: var(--radius, 8px); font-size: max(var(--fmin), .85em); font-weight: 600; color: var(--bg); background: var(--lv); overflow-wrap: break-word; min-width: 0; }
.c-banner .c-ico { fill: currentColor; stroke: currentColor; width: 1.1em; height: 1.1em; }
.c-banner { --lv: var(--calm); } .c-banner[data-level="attention"] { --lv: var(--important); } .c-banner[data-level="urgent"] { --lv: var(--alert); }

/* buttons and tabs: the look of the page's style (the same variables as every button of the frame) */
.c-button, .c-tab { display: inline-flex; align-items: center; justify-content: center; min-height: max(48px, 2.4em); min-width: 48px; padding: 0 1.1em; font: inherit; font-size: max(var(--fmin), 1em); font-weight: 700; cursor: pointer;
  color: var(--button-text, var(--bg)); background: var(--button, var(--accent)); border: var(--button-border, 2px solid var(--button, var(--accent))); border-radius: var(--button-radius, var(--radius, 10px)); clip-path: var(--button-clip, none); }
.c-button[data-kind="quiet"], .c-tab[aria-selected="false"] { background: transparent; color: var(--accent); border: 2px solid var(--accent); clip-path: none; }
.c-button[data-kind="danger"] { background: var(--alert); border-color: var(--alert); color: var(--bg); }
.c-tab[aria-selected="true"] { background: var(--accent); border-color: var(--accent); color: var(--bg); }
.c-button:focus-visible, .c-tab:focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }
.c-group { display: grid; gap: .6em; --cols: 6; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(9em, calc((100% - (var(--cols) - 1) * .6em) / var(--cols)))), 1fr)); }
.c-group[data-cols="1"] { --cols: 1; } .c-group[data-cols="2"] { --cols: 2; } .c-group[data-cols="3"] { --cols: 3; } .c-group[data-cols="4"] { --cols: 4; } .c-group[data-cols="5"] { --cols: 5; }
.c-group[data-dir="col"] { grid-template-columns: minmax(0, 1fr); }
@media (orientation: portrait) { .c-group:is([data-cols="3"], [data-cols="4"], [data-cols="5"]) { --cols: 2; } }
.c-group > * { min-width: 0; align-self: start; margin: 0; }
.c-tabs { display: block; }
.c-tabbar { display: flex; flex-wrap: wrap; gap: .4em; margin-bottom: .6em; }
`;

/* What a style adds on top of the base. */
export const STYLE_CSS = Object.freeze({
    lcars: String.raw`.c { --c-cap: butt; --c-stroke: 7; --c-track-w: 7; --c-upper: uppercase; --c-track: #6a5580; --dim: #cc99cc; --c1: #cc99cc; --c2: #9999ff; --el: var(--accent); }
.c-gap { display: inline; }
.c-ticks { display: inline; stroke: var(--c1); }
.c-gauge[data-shape="dial"] .c-gap { display: none; }
.c:nth-child(3n+2) { --el: var(--c2); } .c:nth-child(3n) { --el: var(--c1); }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows { border-top: .35em solid var(--el); border-left: .55em solid var(--el); border-radius: 1.7em 0 0 0; padding: .45em .5em .7em 1em; background: linear-gradient(var(--el), var(--el)) left bottom / 1.6em .35em no-repeat; }
.c-flag { font-size: max(var(--fmin), .55em); }
/* a group is a row of boxes of one height: each card fills its cell and centres its content, a chart or bars take what is left */
.c-group > .c { align-self: stretch; } .c-group > .c-button { align-self: center; } .c-group > .c-group { align-content: center; }
.c-group > .c-stat, .c-group > .c-time, .c-group > .c-gauge, .c-group > .c-meter, .c-group > .c-spark, .c-group > .c-chart, .c-group > .c-bars, .c-group > .c-rows { display: flex; flex-direction: column; justify-content: center; }
.c-group > .c-chart .c-body { flex: 1; } .c-group > .c-chart .c-svg { height: 100%; min-height: max(7em, 140px); } .c-group > .c-bars .c-cols { flex: 1; height: auto; min-height: max(8em, 160px); }
.c-bar, .c-bar .c-fill { border-radius: .2em .9em .9em .2em; } .c-bar { outline: 1px solid var(--c1); outline-offset: 2px; } .c-bar[data-seg] i { border-radius: .08em; }
.c-banner { border-radius: 1.6em .3em .3em 1.6em; padding-left: 1.2em; color: #000; }
.c-button, .c-tab { padding: 0 1.4em; letter-spacing: .06em; }
.c-tab { border-radius: 1.6em .2em .2em 1.6em; }
.c-tab[aria-selected="true"] { text-decoration: underline .15em; text-underline-offset: .2em; }
.c-text[data-role="title"] { border-bottom: .3em solid var(--c1); border-radius: 0 0 0 1em; padding-bottom: .1em; }
.c-grid { stroke: #3a2848; }
.c-ln.c-s2, .c-key.c-s2 { --sc: var(--c2); } .c-ln.c-s3, .c-key.c-s3 { --sc: var(--c1); }
.c-area { opacity: .22; }
.c-row { border-bottom: .2em solid #1a1020; }
@media (max-width: 600px) { .c { margin-bottom: .35em; } .c-group { gap: .35em; }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows { border-radius: 1.1em 0 0 0; border-top-width: .25em; border-left-width: .4em; padding: .25em .4em .55em .7em; }
.c-group:is([data-cols="2"], [data-cols="3"], [data-cols="4"], [data-cols="5"]) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.c-dial { width: min(100%, 7em); } .c-chart .c-svg { height: max(5em, 100px); } .c-cols { height: max(6em, 120px); } .c-row { min-height: max(40px, 2em); } }
.c-col[data-top]::before { content: "\25B2"; text-align: center; color: var(--accent); font-size: var(--fmin); line-height: 1.2; }
.c-bf { border-radius: 0; background: var(--c1); } .c-col[data-top] .c-bf { background: var(--accent); border-top: .3em solid var(--text); }`,
    sober: String.raw`.c{--c-track:color-mix(in srgb,var(--text) 52%,var(--cd));--dim:color-mix(in srgb,var(--text) 72%,var(--bg));--cd:color-mix(in srgb,var(--text) 4%,var(--bg));
  --ac:color-mix(in srgb,var(--accent) 80%,var(--text));--lv:var(--ac);--ok:color-mix(in srgb,var(--calm) 75%,var(--text));--wn:color-mix(in srgb,var(--important) 70%,var(--text));--al:color-mix(in srgb,var(--alert) 62%,var(--text));}
[data-lv="ok"],.c-banner{--lv:var(--ok);} [data-lv="warn"],.c-banner[data-level="attention"]{--lv:var(--wn);} [data-lv="alert"],.c-banner[data-level="urgent"]{--lv:var(--al);}
.c-stat,.c-time,.c-gauge,.c-meter,.c-spark,.c-chart,.c-bars,.c-rows,.c-led,.c-group > .c-group[data-cols],.c-group[data-dir="col"]:has(> .c-text[data-role="subtitle"]){background:var(--cd);border:1px solid color-mix(in srgb,var(--text) 16%,var(--bg));border-radius:14px;padding:.3em 1em;margin-bottom:.2em;} .c-group > .c{margin:0;} .c-group > :is(.c-stat,.c-time,.c-gauge,.c-meter,.c-spark,.c-chart,.c-bars,.c-rows,.c-group[data-cols]),.c-group[data-dir="col"]:has(> .c-text[data-role="subtitle"]){padding-block:.7em;}
.c-stat,.c-time,.c-gauge,.c-meter,.c-spark,.c-chart,.c-bars,.c-rows{display:flex;flex-direction:column;justify-content:center;text-align:center;}
.c-rows{text-align:left;padding-block:0;} .c-stat,.c-time{padding-block:.4em;} .c-chart,.c-bars{padding-block:.45em;} .c-led{border-radius:999px;padding:.4em 1em;} .c-head{justify-content:center;}
.c-line{justify-content:center;} .c-row{border-bottom-color:color-mix(in srgb,var(--text) 14%,var(--cd));} .c-rows{border-top-color:transparent;} .c-row:last-child{border-bottom:0;}
.c-flag{font-size:max(var(--fmin),.55em);} .c-grid{stroke:color-mix(in srgb,var(--text) 18%,var(--cd));}
.c-group{display:flex;flex-wrap:wrap;justify-content:center;gap:.6rem;} .c-group > *{flex:1 1 max(9em,calc((100% - (var(--cols) - 1) * .6rem) / var(--cols)));}
.c-group[data-dir="col"]{flex-direction:column;flex-wrap:nowrap;} .c-group[data-dir="col"] > *{flex:1 1 auto;} .c-group[data-dir="col"] > .c-banner,.c-group[data-dir="col"] > .c-text{flex:none;}
.c-group[data-dir="col"] > .c-text{text-align:center;} .c-group > .c{align-self:stretch;} .c-group > .c-button{align-self:center;flex:1 1 5em;min-height:max(56px,2.8em);} .c-group > .c-group{align-content:center;justify-content:center;} .c-group > .c-group .c-button{min-height:max(72px,3.6em);} .c-group > .c-group .c-bar{height:max(2em,32px);} .c-group > .c-group .c-banner{font-size:max(var(--fmin),1em);padding:.7em 1em;}
.c-chart .c-body{flex:1;} .c-group > .c-chart .c-svg{height:100%;min-height:max(7em,140px);} .c-group > .c-bars .c-cols{flex:1;height:auto;min-height:max(8em,160px);}
.c-col[data-top]::before{content:"\25B2";text-align:center;color:var(--accent);font-size:calc(var(--fmin) * 1.4);line-height:1.2;}
.c-banner{color:var(--text);border:1px solid var(--lv);border-left-width:.45em;background:color-mix(in srgb,var(--lv) 14%,var(--bg));} .c-banner .c-ico{fill:var(--lv);stroke:var(--lv);}
.c-button[data-kind="danger"]{background:var(--al);border-color:var(--al);} .c-button[data-kind="quiet"],.c-tab[aria-selected="false"]{color:var(--ac);} .c-text[data-role="note"]{text-align:center;} .c-tab[aria-selected="true"]::before{content:"\25B8";margin-right:.3em;}
.c-meter{justify-content:space-evenly;}.c-meter .c-bar{height:max(1.5em,30px);} .c-group[data-dir="col"] > .c-group[data-cols]{flex:1;align-content:stretch;background:none;border:0;padding:0;} .c-group > .c-group .c-button{align-self:stretch;}
@media (max-width:600px){.c{margin-bottom:.35em;} .c-group > .c-bars,.c-group > .c-rows,.c-group > .c-chart,.c-group > .c-time{min-width:100%;} .c-group{gap:.4em;} .c-group:not([data-dir="col"]) > *:not(.c-button){flex-basis:calc(50% - .3em);}
.c-stat,.c-time,.c-gauge,.c-meter,.c-spark,.c-chart,.c-bars,.c-rows{padding:.7em .8em;} .c-dial{width:min(100%,8em);} .c-chart .c-svg{height:max(5em,100px);} .c-cols{height:max(6em,120px);}}`,
    cyan: String.raw`.c { --c-cap: butt; --c-stroke: 6; --c-track-w: 6; --c-upper: uppercase; --c-track: #4f6f7d; --dim: color-mix(in srgb, var(--text) 78%, var(--bg)); --ln: var(--text); }
.c-gap, .c-ticks { display: inline; } .c-ticks { stroke: var(--border); }
.c-gauge[data-shape="dial"] .c-gap { display: none; }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows, .c-led, .c-group > .c-group { border: 1px solid var(--border); padding: .5em .8em; background: linear-gradient(var(--ln), var(--ln)) left top / 1em 3px no-repeat, linear-gradient(var(--ln), var(--ln)) left top / 3px 1em no-repeat, linear-gradient(var(--ln), var(--ln)) right bottom / 1em 3px no-repeat, linear-gradient(var(--ln), var(--ln)) right bottom / 3px 1em no-repeat, color-mix(in srgb, var(--accent) 3%, var(--bg)); background-origin: border-box; }
.c-led { display: flex; align-items: center; padding: .45em .8em; } .c-group > .c-group { padding: .5em .8em; }
.c-group > .c-group > :is(.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows, .c-led) { border: 0; background: none; padding: 0; } .c-group > .c-group > .c-banner { border: 1px solid var(--lv); border-left-width: .45em; background: color-mix(in srgb, var(--lv) 20%, var(--bg)); padding: .5em .7em; }
.c-flag { font-size: max(var(--fmin), .55em); }
.c-group > .c { align-self: stretch; } .c-group > .c-button { align-self: center; }
.c-group > .c-stat, .c-group > .c-time, .c-group > .c-gauge, .c-group > .c-meter, .c-group > .c-spark, .c-group > .c-chart, .c-group > .c-bars, .c-group > .c-rows { display: flex; flex-direction: column; justify-content: center; }
.c-group > .c-group { align-content: center; }
.c-group > .c-chart .c-body { flex: 1; } .c-group > .c-chart .c-svg { height: 100%; min-height: max(7em, 140px); } .c-group > .c-bars .c-cols { flex: 1; height: auto; min-height: max(8em, 160px); }
.c-gauge > .c-label { text-align: center; }
.c-bar, .c-bar .c-fill, .c-banner { border-radius: 0; } .c-bar[data-seg] i { border-radius: 0; }
.c-bf { border-radius: 0; -webkit-mask-image: repeating-linear-gradient(0deg, #000 0 .5em, transparent .5em .62em); mask-image: repeating-linear-gradient(0deg, #000 0 .5em, transparent .5em .62em); }
.c-col[data-top]::before { content: "\25B2"; text-align: center; color: var(--accent); font-size: var(--fmin); line-height: 1.2; }
.c-banner { border: 1px solid var(--lv); border-left-width: .45em; background: color-mix(in srgb, var(--lv) 20%, var(--bg)); color: var(--text); }
.c-banner .c-ico { fill: var(--lv); stroke: var(--lv); }
.c-grid { stroke: color-mix(in srgb, var(--border) 60%, var(--bg)); stroke-dasharray: 2 4; }
.c-rows { padding: .2em .8em; } .c-row:last-child { border-bottom: 0; } .c-rows { border-top: 1px solid var(--border); }
.c-row { border-bottom-style: dotted; }
.c-button, .c-tab { letter-spacing: .1em; }
.c-tab[aria-selected="true"]::before { content: "\25B8"; margin-right: .4em; }
.c-text[data-role="title"] { border-bottom: 1px solid var(--border); padding-bottom: .15em; }
@media (max-width: 600px) { .c { margin-bottom: .35em; } .c-group { gap: .35em; }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows, .c-led { padding: .4em .6em; }
.c-group:not([data-dir="col"]) { display: flex; flex-wrap: wrap; } .c-group:not([data-dir="col"]) > * { flex: 1 1 calc(50% - .3em); }
.c-dial { width: min(100%, 8em); } .c-chart .c-svg { height: max(5em, 100px); } .c-cols { height: max(6em, 120px); } }`,
    cockpit: String.raw`.c { --c-cap: butt; --c-stroke: 5; --c-track-w: 5; --c-upper: uppercase; --c-track: #3f7552; --dim: color-mix(in srgb, var(--text) 78%, var(--bg)); --pn: color-mix(in srgb, var(--accent) 4%, var(--bg)); --sc: radial-gradient(circle, var(--text) 0 2px, transparent 3px); }
.c-ticks { display: inline; stroke: var(--border); }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows, .c-led, .c-group > .c-group[data-cols] { border: 2px solid var(--border); border-radius: .6em; padding: .55em 1em; background: var(--sc) left .3em top .3em / .5em .5em no-repeat, var(--sc) right .3em top .3em / .5em .5em no-repeat, var(--sc) left .3em bottom .3em / .5em .5em no-repeat, var(--sc) right .3em bottom .3em / .5em .5em no-repeat, linear-gradient(var(--pn), var(--bg)); box-shadow: inset 0 0 1em #000; }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows, .c-led { display: flex; flex-direction: column; justify-content: center; text-align: center; }
.c-rows { text-align: left; } .c-led { flex-direction: row; text-align: left; align-items: center; }
.c-head { justify-content: center; } .c-group[data-dir="col"] > .c-text { flex: none; text-align: center; color: var(--dim); text-transform: uppercase; letter-spacing: .08em; }
.c-line { justify-content: center; margin-top: auto; } .c-line:last-child, .c-sub { margin-bottom: auto; }
.c-value { text-shadow: 0 0 .3em color-mix(in srgb, var(--lv) 35%, transparent); }
.c-flag { font-size: max(var(--fmin), .55em); }
.c-group { display: flex; flex-wrap: wrap; justify-content: center; gap: .6rem; } .c-group > * { --b: calc((100% - 3rem) / 6); flex: 1 1 max(9em, var(--b)); }
.c-group[data-cols="1"] > * { --b: 100%; } .c-group[data-cols="2"] > * { --b: calc((100% - .6rem) / 2); } .c-group[data-cols="3"] > * { --b: calc((100% - 1.2rem) / 3); } .c-group[data-cols="4"] > * { --b: calc((100% - 1.8rem) / 4); } .c-group[data-cols="5"] > * { --b: calc((100% - 2.4rem) / 5); }
@media (orientation: portrait) { .c-group:is([data-cols="3"], [data-cols="4"], [data-cols="5"]) > * { --b: calc((100% - .6rem) / 2); } }
.c-group[data-dir="col"] { flex-direction: column; flex-wrap: nowrap; } .c-group[data-dir="col"] > * { flex: 1 1 auto; }
.c-group > .c { align-self: stretch; } .c-banner { display: flex; align-items: center; font-size: calc(var(--fmin) * 1.2); } .c-group > .c-group > .c-button { align-self: center; min-height: max(64px, 3em); }
.c-button:focus-visible, .c-tab:focus-visible { outline: 0; box-shadow: inset 0 0 0 3px var(--bg), inset 0 0 0 6px var(--text); }
.c-chart .c-body { flex: 1; } .c-group > .c-chart .c-svg { height: 100%; min-height: max(7em, 140px); } .c-group > .c-bars .c-cols { flex: 1; height: auto; min-height: max(8em, 160px); }
.c-bar, .c-bar .c-fill, .c-bf { border-radius: 0; } .c-bar[data-seg] i { border-radius: 0; }
.c-bf { -webkit-mask-image: repeating-linear-gradient(0deg, #000 0 .5em, transparent .5em .62em); mask-image: repeating-linear-gradient(0deg, #000 0 .5em, transparent .5em .62em); }
.c-col[data-top]::before { content: "\25B2"; text-align: center; color: var(--accent); font-size: calc(var(--fmin) * 1.4); line-height: 1.2; }
.c-banner { border-radius: 0; border: 1px solid var(--lv); border-left-width: .45em; background: color-mix(in srgb, var(--lv) 20%, var(--bg)); color: var(--text); clip-path: polygon(.6em 0, 100% 0, 100% calc(100% - .6em), calc(100% - .6em) 100%, 0 100%, 0 .6em); }
.c-banner .c-ico { fill: var(--lv); stroke: var(--lv); }
.c-grid { stroke-dasharray: 1 5; } .c-row { border-bottom: 1px dotted var(--border); } .c-row:last-child { border-bottom: 0; }
.c-button, .c-tab { letter-spacing: .1em; }
@media (max-width: 600px) { .c { margin-bottom: .35em; } .c-group { gap: .35em; } .c-group:not([data-dir="col"]) > * { flex-basis: calc(50% - .3em); }
.c-stat, .c-time, .c-gauge, .c-meter, .c-spark, .c-chart, .c-bars, .c-rows { padding: .4em .7em; }
.c-dial { width: min(100%, 8em); } .c-chart .c-svg { height: max(5em, 100px); } .c-cols { height: max(6em, 120px); } }`,
});
