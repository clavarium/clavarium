/* Demo states of the interactive display: the four templates with rich frame documents (a timer, a checklist, a table, a gauge).
 * Shapes are the ones the server sends in its `state` message, so the page, the fake server and the static copies all read
 * the same thing. Every document reads the page's theme variables only (--bg --text --accent --font --calm
 * --important --alert --border) and sets no colour of its own. */

import { PAGE_NAME } from '../server/pages.mjs';

export const TEMPLATES = ['full', 'tabs', 'boxes', 'focus'];
export const STYLES = ['sober', 'lcars', 'cyan', 'cockpit'];

const BASE = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
body{margin:0;padding:.3em .8em;font:1rem/1.35 var(--font);display:flex;flex-direction:column;justify-content:safe center;gap:.4em;min-height:100vh}
h2{margin:0;font-size:1em;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:.06em}
button{min-height:48px;min-width:48px;padding:0 1em;border:2px solid var(--accent);border-radius:var(--radius,.4em);background:transparent;color:var(--accent);font:inherit;font-weight:700;cursor:pointer}
button.main{background:var(--accent);color:var(--bg)}
small,.scale{color:var(--calm);font-size:max(20px,1.1rem)}
.seg{-webkit-mask-image:var(--segments);mask-image:var(--segments)}
.row{display:flex;gap:.6em;flex-wrap:wrap;align-items:center}
</style>`;

export const timerDoc = (label = 'Pasta', seconds = 370) => `<!doctype html><html><head>${BASE}
<style>.big{font-size:max(2.6em,12vmin);font-weight:700;line-height:1;font-variant-numeric:tabular-nums;color:var(--accent)}
.bar{height:.7em;border:1px solid var(--border);border-radius:99px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--accent)}
.done .big{color:var(--important)}</style></head><body>
<h2>Timer · ${label}</h2><div class="big" id="t">--:--</div><div class="bar"><i id="b" class="seg"></i></div>
<div class="row"><button class="main" id="go">Pause</button><button id="plus">+1 min</button><small id="s"></small></div>
<script>
var total=${seconds},left=total,run=true,told=false,t=document.getElementById('t'),b=document.getElementById('b'),s=document.getElementById('s');
function show(){var m=Math.floor(left/60),r=left%60;t.textContent=(m<10?'0':'')+m+':'+(r<10?'0':'')+r;b.style.width=(100-left*100/total)+'%';document.body.className=left?'':'done';s.textContent=left?'':'Ready'}
document.getElementById('go').onclick=function(){run=!run;this.textContent=run?'Pause':'Resume'};
document.getElementById('plus').onclick=function(){left+=60;total+=60;told=false;show()};
setInterval(function(){if(run&&left>0){left--;show();if(!left&&!told){told=true;parent.postMessage({signal:['attention','${label}: done']},'*')}}},1000);show();
</script></body></html>`;

export const listDoc = (title = 'Shopping', items = ['Milk', 'Eggs', 'Bread', 'Tomatoes', 'Coffee', 'Rice']) => `<!doctype html><html><head>${BASE}
<style>ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(10em,1fr));gap:.3em}
label{display:flex;align-items:center;gap:.7em;min-height:48px;padding:0 .6em;border:1px solid var(--border);border-radius:.4em;cursor:pointer}
input{width:1.4em;height:1.4em;accent-color:var(--accent)}input:checked+span{text-decoration:line-through;color:var(--calm)}</style></head><body>
<h2>This week</h2><ul>${items.map((x, i) => `<li><label><input type="checkbox"${i === 1 ? ' checked' : ''}><span>${x}</span></label></li>`).join('')}</ul>
<small id="n"></small>
<script>var n=document.getElementById('n');function c(){n.textContent=document.querySelectorAll('input:checked').length+' of '+document.querySelectorAll('input').length+' done'}
document.addEventListener('change',c);c();</script></body></html>`;

export const tableDoc = (title = 'Today') => `<!doctype html><html><head>${BASE}
<style>table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.1em .6em;border-bottom:1px solid var(--border)}
th{color:var(--accent);font-size:max(20px,.9em);text-transform:uppercase;letter-spacing:.06em}td:first-child{font-variant-numeric:tabular-nums;white-space:nowrap}
.now td{color:var(--important);font-weight:700}</style></head><body>
<h2>${title}</h2><table><tr><th>Time</th><th>What</th><th>Who</th></tr>
<tr><td>08:30</td><td>School run</td><td>Alex</td></tr><tr class="now"><td>12:15</td><td>Lunch with Sam</td><td>All</td></tr>
<tr><td>16:00</td><td>Dentist</td><td>Robin</td></tr><tr><td>19:30</td><td>Football practice</td><td>Alex</td></tr></table></body></html>`;

export const gaugeDoc = (title = 'Solar and battery', value = 82, unit = '%') => `<!doctype html><html><head>${BASE}
<style>.v{font-size:1.9em;font-weight:700;line-height:1;color:var(--accent)}.v small{font-size:max(20px,.45em);color:var(--text)}
.g{height:1em;border:2px solid var(--border);border-radius:.3em;overflow:hidden}.g i{display:block;height:100%;width:${value}%;background:var(--calm)}
.scale{display:flex;justify-content:space-between;}svg{width:min(6em,40%);align-self:flex-end}</style></head><body>
<h2>${title}</h2><div class="row"><div class="v">${value}<small> ${unit}</small></div>
<svg viewBox="0 0 100 60" role="img" aria-label="${title} gauge"><path d="M10 55 A40 40 0 0 1 90 55" fill="none" stroke="var(--border)" stroke-width="10"/><path d="M10 55 A40 40 0 0 1 ${(50 - 40 * Math.cos(Math.PI * value / 100)).toFixed(1)} ${(55 - 40 * Math.sin(Math.PI * value / 100)).toFixed(1)}" fill="none" stroke="var(--accent)" stroke-width="10"/></svg></div>
<div class="g"><i class="seg"></i></div><div class="scale"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>
<small>Solar 3.1 kW · charging</small></body></html>`;

/* One frame of a state. The emitter is written by the server (the page never trusts a frame for it). */
const frame = (id, name, html, extra = {}) => ({ id, name, html, emitter: name, ...extra });

const FRAMES = {
    full: () => [frame('f1', 'Home', `<!doctype html><html><head>${BASE}<style>body{font-size:max(1rem,min(1.5vw,2.6rem));align-items:stretch}.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(12em,1fr));gap:1em}</style></head><body>
<h2>Home</h2><div class="cols"><div><div style="font-size:3em;font-weight:700;color:var(--accent)">18:42</div><small>Tuesday 31 December</small></div>
<div><div style="font-size:1.6em;font-weight:700">Dinner at 19:30</div><small>Pasta · 6 minutes left</small></div>
<div><div style="font-size:1.6em;font-weight:700;color:var(--important)">Garage door open</div><small>since 18:12</small></div></div>
<div class="row"><button class="main">Close garage</button><button>Lights off</button><button>Night mode</button></div></body></html>`)],
    tabs: () => [frame('f1', 'Kitchen', timerDoc('Pasta')), frame('f2', 'Shopping', listDoc()), frame('f3', 'Energy', gaugeDoc()), frame('f4', 'Agenda', tableDoc())],
    boxes: () => [frame('f1', 'Kitchen', timerDoc('Pasta'), { size: 'S' }), frame('f2', 'Shopping', listDoc(), { size: 'M' }), frame('f3', 'Energy', gaugeDoc(), { size: 'S' }), frame('f4', 'Agenda', tableDoc(), { size: 'M' })],
    focus: () => [frame('f1', 'Agenda', tableDoc(), { zone: 'main' }), frame('f2', 'Kitchen', timerDoc('Pasta'), { zone: 'rail' }), frame('f3', 'Energy', gaugeDoc('Energy', 64), { zone: 'rail' }), frame('f4', 'Shopping', listDoc('Shopping', ['Milk', 'Eggs', 'Bread']), { zone: 'rail' })],
};

/* The state message for a template and a style. Options: access ('account' | 'code' | 'none'), signal (a level, or null),
 * now (the clock, so a static copy can be built for a given moment), rev. */
export function demoState(template, style, { access = 'account', signal = 'attention', now = Date.now(), rev = 1, title = 'Home' } = {}) {
    const frames = FRAMES[template]();
    const texts = { info: 'Shopping list updated', attention: 'Pasta: 1 minute left', urgent: 'Garage door open for 30 minutes' };
    const emitters = { info: 'Shopping', attention: 'Kitchen', urgent: frames[Math.min(2, frames.length - 1)].emitter };
    return {
        t: 'state', rev, name: PAGE_NAME, now,
        page: {
            title, template, style, access, active: frames[0].id, frames,
            signals: signal ? [{ id: 's1', level: signal, text: texts[signal], emitter: emitters[signal] ?? frames[0].emitter, until: now + 6 * 3600 * 1000 }] : [],
        },
    };
}
