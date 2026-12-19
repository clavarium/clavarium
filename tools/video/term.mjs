/* A TERMINAL IN A FILMED BROWSER (18-12, the install tutorials): a terminal window drawn with the app's own
 * xterm.js, served under a made-up origin, where a film types a command and plays back what a REAL run printed
 * (recorded with `script --log-timing` on a test VM: tools/video/recordings/<name>/, the output without script's
 * own first and last lines). The play back is faster than
 * the run; a clock in the window's corner shows the run's real time, so that nothing is hidden.
 *
 *   const t = terminal({ title: 'you@ubuntu: ~', prompt: 'you@ubuntu:~$ ' });
 *   await offline(context, { [t.origin]: t.serve });   await page.goto(t.url);
 *   await t.type(page, 'curl … | sudo bash');           await t.play(page, recording, { seconds: 8 });  */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './stage.mjs';

const XTERM = join(REPO, 'node_modules', '@xterm', 'xterm');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* A recording: what was printed (`--log-out`) and when (`--log-timing`, classic "delay bytes" lines or the
   advanced "O delay bytes" ones). Returns [{ at (seconds of the real run), data (text) }]. */
export function recording(dir) {
    const out = readFileSync(join(dir, 'install.out'));
    const lines = readFileSync(join(dir, 'install.tm'), 'utf8').split('\n').filter(Boolean);
    let at = 0; let pos = 0; const chunks = [];
    for (const l of lines) {
        const p = l.trim().split(/\s+/);
        const [kind, delay, size] = p.length === 3 ? p : ['O', p[0], p[1]];
        at += Number(delay) || 0;
        if (kind !== 'O') continue;
        chunks.push({ at, data: out.subarray(pos, pos + Number(size)).toString('utf8') });
        pos += Number(size);
    }
    if (pos !== out.length) throw new Error(`${dir}: the timing counts ${pos} bytes, the output has ${out.length}`);
    return chunks;
}

export function terminal({ title = 'you@ubuntu: ~', prompt = 'you@ubuntu:~$ ', origin = 'https://terminal.example' } = {}) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/xterm.css">
<style>
html,body{margin:0;height:100%;background:#f7f6f2;font:14px system-ui,sans-serif}
.win{position:absolute;inset:28px 40px 40px;display:flex;flex-direction:column;border-radius:10px;overflow:hidden;box-shadow:0 8px 30px rgba(0,0,0,.25);background:#1d1d1b}
.bar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#2b2b28;color:#cfccc4;font-weight:600}
.bar i{width:12px;height:12px;border-radius:50%;background:#5d5b55;display:inline-block}
.bar span{flex:1;text-align:center;margin-right:52px}
.clock{position:absolute;right:16px;bottom:12px;color:#cfccc4;background:rgba(43,43,40,.9);border-radius:999px;padding:3px 10px;font:600 12px system-ui,sans-serif;display:none;z-index:5}
#t{flex:1;padding:10px 12px}
</style></head><body><div class="win"><div class="bar"><i></i><i></i><i></i><span>${esc(title)}</span></div><div id="t"></div><div class="clock" id="clock"></div></div>
<script src="/xterm.js"></script>
<script>
const term = new Terminal({ fontSize: 15, fontFamily: 'DejaVu Sans Mono, monospace', cols: 110, rows: 30, convertEol: true, cursorBlink: false, theme: { background: '#1d1d1b', foreground: '#eeece6' } });
term.open(document.getElementById('t'));
window.term = term;
window.say = (s) => new Promise((ok) => term.write(s, ok));
window.clock = (s) => { const c = document.getElementById('clock'); c.style.display = s ? 'block' : 'none'; c.textContent = s; };
term.write(${JSON.stringify(prompt)});
</script></body></html>`;
    const files = { '/': [html, 'text/html'], '/xterm.js': [() => readFileSync(join(XTERM, 'lib', 'xterm.js')), 'text/javascript'], '/xterm.css': [() => readFileSync(join(XTERM, 'css', 'xterm.css')), 'text/css'] };
    const serve = (url) => { const f = files[url.pathname]; return f ? { contentType: f[1], body: typeof f[0] === 'function' ? f[0]() : f[0] } : null; };
    /* Typed like a person: a key at a time. */
    const type = async (page, text, delay = 28) => { for (const ch of text) { await page.evaluate((c) => window.say(c), ch); await new Promise((r) => setTimeout(r, delay)); } };
    const enter = (page) => page.evaluate(() => window.say('\r\n'));
    /* Plays a recording back in `seconds` (its pauses shortened in proportion, each at most `gap`), the run's
       real time on the clock (`clock: false`: a file printed at once has no times of its own to show). */
    const play = async (page, chunks, { seconds = 8, clock = true } = {}) => {
        const real = chunks.at(-1)?.at ?? 0;
        const k = real > 0 ? seconds / real : 0;
        const t0 = Date.now();
        const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
        const says = (s) => (clock ? `Sped up · real time ${mmss(s)}` : '');
        for (const c of chunks) {
            /* The clock runs on through a long step (the build: minutes with nothing printed). */
            for (let wait; (wait = c.at * k * 1000 - (Date.now() - t0)) > 0;) {
                await new Promise((r) => setTimeout(r, Math.min(wait, 150)));
                await page.evaluate((clk) => window.clock(clk), says(Math.min(c.at, (Date.now() - t0) / 1000 / k)));
            }
            await page.evaluate(([d, clk]) => { window.clock(clk); return window.say(d); }, [c.data, says(c.at)]);
        }
        return real;
    };
    return { origin, url: `${origin}/`, serve, type, enter, play, prompt };
}
