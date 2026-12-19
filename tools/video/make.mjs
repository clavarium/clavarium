#!/usr/bin/env node
/* DEMO VIDEOS, MADE AGAIN IN ONE COMMAND: each scenario (tools/video/scenarios/<name>.mjs) is voiced, played
 * on the end-to-end bench at each of its formats while the voice is timed, and assembled with its subtitles.
 *
 *   PLAYWRIGHT=/path/playwright-core/index.mjs node tools/video/make.mjs [name ...] [--burn] [--out DIR]
 *
 * Needs: Pocket TTS serving (see voice.mjs), ffmpeg (FFMPEG or on PATH), tmux (the bench).
 * Out, per scenario and format: <out>/<name>-<format>.mp4 (subtitles as a track, English, on by default;
 * --burn: drawn into the picture, for X), <name>.srt, <name>-<format>-poster.png. Default out: docs/shots. */
import { readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync as ls } from 'node:fs';
import { writeTutorial, writeIndex, vttOf, openingOf } from './tutorial.mjs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { voiceLines, ready } from './voice.mjs';
import { loadBench, filmed, cueing, REPO, FORMATS } from './stage.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const burn = args.includes('--burn');
const outAt = args.indexOf('--out');
const OUT = resolve(outAt >= 0 ? args[outAt + 1] : join(REPO, 'docs', 'shots'));
const asked = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const TAIL = 1.4;

const ts = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(Math.floor(x)).padStart(2, '0')},${String(Math.round((x % 1) * 1000)).padStart(3, '0').slice(0, 3)}`; };

/* The colour of a corner of the film at a time (its top-left tenth, averaged): to check what a frame shows. */
function corner(file, at) {
    const r = spawnSync(FFMPEG, ['-loglevel', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'crop=iw/10:ih/10:0:0,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 });
    return [...(r.stdout ?? [])].slice(0, 3);
}
const CARD = [247, 246, 242];
const isCard = (rgb) => rgb.length === 3 && rgb.every((v, i) => Math.abs(v - CARD[i]) <= 14);

/* The key frames: the first, one in each line (where its words are on screen), the last, side by side in one
   picture, to be looked at before a film is used; and the checks a machine can make: the film opens and ends
   on its card. */
function keyFrames(file, starts, said, total, sheet) {
    const times = [0.05, ...starts.map((s, i) => s + Math.min(1.2, said[i].seconds * 0.6)), Math.max(0, total - 0.3)];
    const dir = mkdtempSync(join(tmpdir(), 'clv-keys-'));
    try {
        times.forEach((t, i) => ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=-1:360', join(dir, `k${String(i).padStart(2, '0')}.png`)]));
        ffmpeg(['-framerate', '1', '-i', join(dir, 'k%02d.png'), '-vf', `tile=${times.length}x1:padding=6:color=white`, '-frames:v', '1', sheet]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const problems = [];
    if (!isCard(corner(file, 0.05))) problems.push('the first frame is not the opening card');
    if (!isCard(corner(file, Math.max(0, total - 0.3)))) problems.push('the last frame is not the closing card');
    return problems;
}

function ffmpeg(argv) {
    const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', ...argv], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr || r.error}`);
}

async function make(sc, { bench, bridge }) {
    const work = mkdtempSync(join(tmpdir(), `clv-video-${sc.name}-`));
    try {
        /* 1. The voice, then the time of each line. */
        const said = await voiceLines(sc.lines, work);
        mkdirSync(OUT, { recursive: true });
        for (const format of sc.formats) {
            /* 2. Played on a fresh bench, filmed. */
            const after = [];
            const vids = join(work, `rec-${format}`);
            let cut = 0; let starts = []; let total = 0; let cuts = []; const insets = []; let laid = [];
            try {
                const b = await bench({ after: (fn) => after.push(fn) }, { tools: sc.tools, ...(sc.bench ?? {}) });
                const setup = await b.person();
                const ctx = { b, bridge, ...(await sc.seed(b, setup, { bridge })) };
                await setup.page.close();
                const f = await filmed(b, format, vids, { opening: sc.tutorial ? openingOf(sc) : sc.opening });
                const cued = cueing(f, said, sc.gaps);
                /* A second screen in the corner (a phone that scans a code, a device that is shared): filmed beside
                   the first from when it is opened, laid over it at assembly. */
                f.inset = async (fmt, at) => { const g = await filmed(b, fmt, `${vids}-inset${insets.length}`, { at }); insets.push(g); return g; };
                await sc.play(f, cued.cue, ctx);
                cuts = f.cuts;
                /* Times in the film as assembled: what the ellipses took out before each moment, removed. */
                const taken = (t) => cuts.reduce((n, [a, b]) => n + (t > a ? Math.min(t, b) - a : 0), 0);
                starts = cued.starts.map((t) => t - taken(t));
                if (starts.length !== said.length) throw new Error(`${sc.name}/${format}: ${starts.length} cues for ${said.length} lines`);
                total = starts.at(-1) + said.at(-1).seconds + TAIL;
                const left = (total + taken(Infinity)) * 1000 - (Date.now() - f.t0);
                if (left > 0) await new Promise((r) => setTimeout(r, left));
                if (f.me.errors.length) throw new Error(`${sc.name}/${format}: ${f.me.errors.join('; ')}`);
                cut = (f.t0 - f.videoStart) / 1000;
                for (const g of insets) await g.context.close();
                laid = insets.map((g, i) => ({ dir: `${vids}-inset${i}`, from: (g.videoStart - f.t0) / 1000, until: f.cardAt ?? 1e6, format: g.format }));
                await f.context.close();
            } finally { for (const fn of after.reverse()) await fn(); }
            const webm = join(vids, ls(vids).find((n) => n.endsWith('.webm')));
            const srt = said.map((l, i) => `${i + 1}\n${ts(starts[i])} --> ${ts(starts[i] + l.seconds + 0.15)}\n${l.text}\n`).join('\n');
            writeFileSync(join(work, 'subs.srt'), srt);
            writeFileSync(join(OUT, `${sc.name}-${format}.srt`), srt);
            /* 3. Assembled: the picture, each line at its time, the subtitles. */
            const ins = said.flatMap((l) => ['-i', l.file]);
            const mix = said.map((_, i) => `[${i + 1}]adelay=${Math.round(starts[i] * 1000)}|${Math.round(starts[i] * 1000)}[a${i}]`).join(';') + ';' + said.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${said.length}:normalize=0,apad[a]`;
            const out = join(OUT, `${sc.name}-${format}${process.env.THEME ? `-${process.env.THEME}` : ''}${burn ? '-burned' : ''}.mp4`);
            const { width: W, height: H } = FORMATS[format].out;
            const drop = cuts.length ? `fps=30,select='not(${cuts.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+')})',setpts=N/30/TB,` : '';
            const up = `${drop}scale=${W}:${H}:flags=lanczos,setsar=1`;
            /* The insets: each its own film, put at its time, scaled into the right side, with a thin frame. */
            const insetIns = laid.flatMap((l) => ['-itsoffset', Math.max(0, l.from).toFixed(3), '-i', join(l.dir, ls(l.dir).find((n) => n.endsWith('.webm')))]);
            const page = FORMATS[format].viewport;
            const over = (base) => laid.reduce((acc, l, i) => {
                const k = said.length + 1 + i;
                const h = Math.round(page.height * 0.8); const w = Math.round(h * FORMATS[l.format].viewport.width / FORMATS[l.format].viewport.height);
                return `${acc};[${k}:v]scale=${w}:${h},pad=${w + 6}:${h + 6}:3:3:color=0x1d1d1b[in${i}];[${i ? `o${i - 1}` : base}][in${i}]overlay=x=W-w-${Math.round(page.width * 0.04)}:y=(H-h)/2:eof_action=pass:enable='between(t,${Math.max(0, l.from).toFixed(3)},${l.until.toFixed(3)})'[o${i}]`;
            }, '');
            const base = laid.length ? `o${laid.length - 1}` : '0:v';
            const pre = laid.length ? over('0:v').slice(1) + ';' : '';
            const tail = ['-t', total.toFixed(2), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out];
            if (burn) {
                const style = `FontName=DejaVu Sans,FontSize=${format === 'phone' ? 12 : 13},PrimaryColour=&H00FFFFFF,OutlineColour=&H20201C1A,BackColour=&H20201C1A,BorderStyle=3,Outline=5,Shadow=0,MarginV=${format === 'phone' ? 70 : 22}`;
                ffmpeg(['-ss', cut.toFixed(3), '-i', webm, ...ins, ...insetIns, '-filter_complex', `${mix};${pre}[${base}]${up},subtitles=${join(work, 'subs.srt')}:force_style='${style}'[v]`, '-map', '[v]', '-map', '[a]', ...tail]);
            } else {
                ffmpeg(['-ss', cut.toFixed(3), '-i', webm, ...ins, ...insetIns, '-i', join(work, 'subs.srt'), '-filter_complex', `${mix};${pre}[${base}]${up}[v]`, '-map', '[v]', '-map', '[a]', '-map', `${said.length + 1 + laid.length}:s`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'default', ...tail]);
            }
            ffmpeg(['-ss', String(Math.min(total - 0.5, starts[3] ?? starts.at(-1))), '-i', out, '-frames:v', '1', join(OUT, `${sc.name}-${format}-poster.png`)]);
            const problems = keyFrames(out, starts, said, total, join(OUT, `${sc.name}-${format}-keys.png`));
            if (problems.length) throw new Error(`${sc.name}-${format}: ${problems.join('; ')} (see ${sc.name}-${format}-keys.png)`);
            console.log(`${sc.name}-${format}: ${out} (${total.toFixed(1)} s), key frames: ${sc.name}-${format}-keys.png`);
            /* A tutorial: its slides and its page, from the same film, one picture per step (the end of its line). */
            if (sc.tutorial && format === sc.formats[0]) {
                /* Its captions for the page (a <track> reads WebVTT), and a poster from a still moment: the frame
                   before the closing line, not one where something is loading (18-12 review: a spinner on it). */
                writeFileSync(join(OUT, `${sc.name}-${format}.vtt`), vttOf(srt));
                /* `posterLine`: the end of that line instead (18-12, the owner: the poster promises the simple use). */
                const posterAt = sc.posterLine !== undefined ? Math.min(total - 0.5, starts[sc.posterLine] + said[sc.posterLine].seconds + 0.3) : Math.max(0, starts.at(-1) - 0.4);
                ffmpeg(['-ss', posterAt.toFixed(2), '-i', out, '-frames:v', '1', join(OUT, `${sc.name}-${format}-poster.png`)]);
                const shots = sc.lines.slice(0, -1).map((_, i) => {
                    /* The screen's answer to the step: just before the next line (v8 review: the end of the line came
                       before the answer, "Received, thinking..." on the slide). */
                    const at = Math.min(total - 0.5, Math.max(starts[i] + said[i].seconds + 0.3, starts[i + 1] - 0.25));
                    const jpg = join(work, `step${i}.jpg`);
                    ffmpeg(['-ss', at.toFixed(2), '-i', out, '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '4', jpg]);
                    return readFileSync(jpg);
                });
                console.log(`${sc.name}: tutorial ${await writeTutorial(sc, shots, `${sc.name}-${format}.mp4`)}`);
            }
        }
    } finally { rmSync(work, { recursive: true, force: true }); }
}

if (!(await ready())) { console.error('Pocket TTS is not serving: start it first (see tools/video/voice.mjs).'); process.exit(2); }
const all = readdirSync(join(HERE, 'scenarios')).filter((n) => n.endsWith('.mjs')).map((n) => n.slice(0, -4));
for (const n of asked) if (!all.includes(n)) { console.error(`no scenario ${n}: ${all.join(', ')}`); process.exit(2); }
const tools = await loadBench();
for (const name of asked.length ? asked : all) {
    const sc = (await import(pathToFileURL(join(HERE, 'scenarios', `${name}.mjs`)).href)).default;
    await make(sc, tools);
}
/* The index of tutorials, from their stamps: made again each time, so it never misses one. */
console.log(`tutorials index: ${writeIndex()}`);
process.exit(0);
