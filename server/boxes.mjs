/* VOICE BOXES: a small speaker in a room, bound to one conversation.
 *
 * A press on its button, a sentence: the box streams it here, the dictation
 * engine (voice.mjs) turns it into text, and the text is said in the box's
 * conversation by the box itself, in its own name (Parley's speakers, #215). What the tool
 * then says or asks there is read aloud (speech.mjs) and played by the box.
 * Protocol v1: DEVICES.md.
 *
 *   code      the operator asks for a pairing code for a conversation: 8
 *             characters, one use, CODE_MINUTES
 *   pair      the box gives the code: it gets an id and a key, once. Only
 *             the key's SHA-256 is kept
 *   link      the box connects to /c/api/box/ws with its key; a withdrawn
 *             key gets 401 and the box goes back to its setup
 *
 * Both are under /c/: the edge lets them through without sign-on, as the
 * device door. Nothing is kept of the audio, here or on the box -- but the wake word's own
 * 1.6 s of a box set to learn it (wakelearn.mjs), and what a box hears in a COLLECT session (boxcollect.mjs).
 */
import { CHAT_IN, CHAT_OUT, queued, cutAfter, PCM_BYTES_MS } from './converse.mjs';
import { spawn as spawnProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { Refusal } from './conversations.mjs';
import { WIRE, cutoffOf, scoreOf } from './wakelearn.mjs';
import { STOP_PHRASE } from './boxcollect.mjs';
import { WAKE_FAINT, dropsWake as dropsWakeWith, heardAgain } from './wakecheck.mjs';
import { VOICE_CHOICES, PACES, VOICE_DEFAULT } from './speech.mjs';
import { WAKE_WORDS, wakeWordOf } from '../web/wake-core.js';
import { BoxJournals } from './boxjournal.mjs';
import { compareVersions } from './boxprogram.mjs';
import { DEFAULT_MODEL } from './boxsources.mjs';

export const CODE_MINUTES = 10;
/* ITS WI-FI NETWORKS (#673, firmware 0.1.54): it keeps WIFI_KNOWN_MAX, each `works`, `untried` or `refused`; a network
   added for later (wifi.add) only from WIFI_ADD_FROM -- an older box answers "unknown". Its next builds count as it. */
export const WIFI_KNOWN_MAX = 8;
export const WIFI_ADD_FROM = '0.1.54';
const versionParts = (v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '')) ?? []).slice(1).map(Number);
export function canAddWifi(firmware) {
    const have = versionParts(firmware); const want = versionParts(WIFI_ADD_FROM);
    if (have.length !== 3) return false;
    for (let i = 0; i < 3; i++) if (have[i] !== want[i]) return have[i] > want[i];
    return true;
}
/* What the box would refuse in a network added (PROTOCOL.md "Adding"): '' when fine, else 'ssid' or 'password'. */
export function wifiProblem(ssid, password) {
    const n = Buffer.byteLength(String(ssid ?? ''));
    if (n < 1 || n > 32) return 'ssid';
    const p = String(password ?? '');
    if (p === '' || (p.length >= 8 && p.length <= 63) || /^[0-9a-fA-F]{64}$/.test(p)) return '';
    return 'password';
}
const WIFI_STATES = new Set(['works', 'untried', 'refused']);
/* Its list as the box said it: `known` (0.1.54), else its names, each one that worked. Never a password. */
const knownOf = (r) => (Array.isArray(r?.known)
    ? r.known.map((k) => ({ ssid: String(k?.ssid ?? '').slice(0, 32), state: WIFI_STATES.has(k?.state) ? k.state : 'works' }))
    : (Array.isArray(r?.networks) ? r.networks : []).map((n) => ({ ssid: String(n).slice(0, 32), state: 'works' }))).filter((k) => k.ssid).slice(0, WIFI_KNOWN_MAX);
export const PAIR_PATH = '/c/api/box/pair';
export const LINK_PATH = '/c/api/box/ws';
/* A firmware a box downloads to update itself: a one-use address, kept a few minutes. */
export const FIRMWARE_PATH = '/c/api/box/firmware/';
/* SHOWN ON A TV (16-12, a prototype, path A of the study): a TV fetches what a box had it load at a short-lived
   address under /c/ (no sign-on: the token is the right, it names ONE item and nothing else). An image lives
   CAST_MINUTES; its first fetch starts CAST_AGAIN_MS in which the receiver may fetch it again (Default Media
   Receiver often does, and asks by ranges); then it is gone: 404. Never written in a log. */
export const CAST_PATH = '/c/cast/';
export const CAST_MINUTES = 10;
export const CAST_AGAIN_MS = 30_000;
export const CAST_MAX = 20 * 1024 * 1024;
const CAST_TYPES = /^(image\/(jpeg|png|webp|gif)|video\/mp4|audio\/(mpeg|mp4|aac))$/;
/* WHAT A DEVICE IS, for an AI that casts (19-12): its kind by its Cast model name (mDNS "md") -- a screen (a TV, a
   Chromecast, a Nest Hub), a speaker (a Google Home or Nest, a Chromecast Audio), a group of speakers -- else unknown.
   Each device also says its protocol: Google Cast alone today; another (DLNA, AirPlay) comes beside it, same fields. */
export const CAST_PROTOCOL = 'googlecast';
export function castKind(model = '', name = '') {
    const m = String(model);
    if (/cast group|^group$/i.test(m)) return 'group';
    if (/hub|smart display|show\b|portal/i.test(m)) return 'screen';
    if (/chromecast audio|google home|nest mini|nest audio|home mini|home max|nest wifi|speaker|soundbar|sound bar|\bjbl\b|sonos|bose|harman|marshall|\baudio\b|\blink\b/i.test(m)) return 'speaker';
    if (/chromecast|google tv|android tv|\btv\b|bravia|shield|vizio|hisense|\btcl\b|philips|sony|xiaomi|mi box|projector|display|monitor|fire/i.test(m)) return 'screen';
    if (!m && /\btv\b|t[ée]l[ée]/i.test(String(name))) return 'screen';
    return 'unknown';
}
/* The exact type of what is cast: given whole (image/png), else found from the file's first bytes, else from the
   address's ending, else the kind's usual one. A kind given (image, video, audio) wins over what the bytes suggest
   for MP4 (a video, or a sound in an MP4 box). */
const CAST_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac' };
const CAST_USUAL = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg' };
export function castTypeOf({ type = '', bytes = null, url = '' } = {}) {
    const t = String(type ?? '').toLowerCase().trim();
    if (t.includes('/')) return t;
    if (Buffer.isBuffer(bytes) && bytes.length >= 12) {
        const b = bytes;
        if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
        if (b.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
        if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
        if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
        if (b.subarray(4, 8).toString('latin1') === 'ftyp') return t === 'audio' || /^M4A/.test(b.subarray(8, 12).toString('latin1')) ? 'audio/mp4' : 'video/mp4';
        if (b.subarray(0, 3).toString('latin1') === 'ID3') return 'audio/mpeg';
        if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'audio/aac';
        if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg';
    }
    const ext = /\.([a-z0-9]{2,4})$/i.exec(String(url ?? '').split(/[?#]/)[0])?.[1]?.toLowerCase();
    const byExt = ext ? CAST_EXT[ext] : '';
    if (byExt && (!t || byExt.startsWith(`${t}/`))) return byExt;
    return CAST_USUAL[t] ?? '';
}
export const FIRMWARE_MINUTES = 10;
/* ITS PROGRAM'S UPDATE (#708): two modes per box -- 'auto' (default: Clavarium offers the program it has, as soon as it can, never
   in a conversation) and 'dev' (exceptional, less safe: no automatic offer; its AI installs a version it chooses). */
export const UPDATE_MODES = ['auto', 'dev'];
export const AUTO_GAP_MS = 10 * 60_000;      /* at most one offer per box in that time */
export const AUTO_QUIET_MS = 10_000;         /* nothing heard or said by the box for that long */
export const AUTO_TRIES = 3;                 /* offers of one version that went unanswered or refused: then it stops */
const modeOf = (b) => (b?.updateMode === 'dev' ? 'dev' : 'auto');
/* THE WAKE WORD HEARD AGAIN: the rule is shared with the page (wakecheck.mjs); the box's clip is at most 3 s. */
export const CLIP_MAX_BYTES = 16_000 * 2 * 3;
export { WAKE_HEARD, wakeHeard, wakeBySoundOnly, WAKE_FAINT } from './wakecheck.mjs';
/* Read when this module loads, as before the rule moved (its tests load it again with CLAVARIUM_WAKE_DROP=0). */
export const WAKE_DROP = process.env.CLAVARIUM_WAKE_DROP !== '0';
export const dropsWake = (ok, voice, reason = '', heard = 'x') => dropsWakeWith(ok, voice, reason, heard, WAKE_DROP);
export const SENTENCE_MAX = 300 * 32_000 + 32_000;      /* 5 min of 16 kHz 16-bit mono, and some slack */
export const TRIES_PER_MINUTE = 10;
export const NAME_MAX = 40;
const voiceOf = (v) => (VOICE_CHOICES.some((x) => x.id === v) ? v : VOICE_DEFAULT);
/* The volume a box is given when it connects, until someone sets another (its own default was soft). */
export const VOLUME_DEFAULT = 80;
/* THE BOX'S SETTINGS (#683): what the AI may do with the volume -- `box`: only when someone asked at the box, a few minutes
   ago (the default); `any`: also from the conversation; `never`. A softer volume for the night, in the box's own hours. */
export const VOLUME_BY = Object.freeze(['box', 'any', 'never']);
export const ASKED_WITHIN_MS = 5 * 60_000;
export const NIGHT_DEFAULT = Object.freeze({ from: '22:00', to: '07:00', level: 30 });
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (hhmm) => { const m = HHMM.exec(String(hhmm ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/* Whether `now` falls in the night window, at the box's place (a window may cross midnight). */
export function isNight(night, zone, now) {
    if (!night?.on) return false;
    const from = minutesOf(night.from); const to = minutesOf(night.to);
    if (from === null || to === null || from === to) return false;
    const local = new Date(now + offsetOf(zone, now) * 60_000);
    const at = local.getUTCHours() * 60 + local.getUTCMinutes();
    return from < to ? at >= from && at < to : at >= from || at < to;
}
/* The wake word on its own: from firmware 0.1.49 the box loads another model (wake.model) -- the sizes it takes. */
export const WORD_FROM = '0.1.49';
export const MODEL_MAX = 512 * 1024;
const atLeast = (have, from) => { const a = versionParts(have); const b = versionParts(from); if (a.length !== 3) return false; for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };
const wakeModelFile = (file) => readFileSync(new URL(`../web/wake/${file}`, import.meta.url));
/* Where a box in setup answers, on its own Wi-Fi: ESP-IDF's access point address, the same on
   every box (written from its parts: it is no machine of anybody's). */
export const SETUP_ADDRESS = `http://${[192, 168, 4, 1].join('.')}/`;

/* The setup key: this server's address, the room, a pairing code -- one paste, or one link. */
export function setupKey(origin, room, code) {
    return `GAMBELI-${Buffer.from(JSON.stringify({ u: origin, r: room, c: code })).toString('base64url')}`;
}
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';    /* nothing read two ways: no 0/O, 1/I */

export const hashOf = (key) => createHash('sha256').update(String(key)).digest('hex');

/* `count` signs of `alphabet`, drawn by rejection: a random byte at or above the largest multiple of the alphabet's
   length is thrown away and another taken, so that no sign is likelier than another (a plain `byte % length` would
   favour the first ones whenever 256 is no multiple of the length). */
export function signsFrom(alphabet, count, bytesOf = randomBytes) {
    const limit = 256 - (256 % alphabet.length);
    let out = '';
    while (out.length < count) {
        for (const b of bytesOf(count * 2)) {
            if (out.length < count && b < limit) out += alphabet[b % alphabet.length];
        }
    }
    return out;
}

export function newCode() {
    const s = signsFrom(ALPHABET, 8);
    return `${s.slice(0, 4)}-${s.slice(4)}`;
}
const plainCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* A WAV header for 16 kHz, 16-bit mono PCM: what the dictation engine is given. */
export function wavOf(pcm, rate = 16_000) {
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
    h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([h, pcm]);
}

/* A .wav (16-bit PCM, any rate, mono or stereo) as a box plays it: 16 kHz mono, a minute at most. */
export const PLAY_SECONDS = 70;
export function pcmOfWav(wav) {
    const b = Buffer.isBuffer(wav) ? wav : Buffer.from(wav);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Refusal(400, 'Not a .wav file.');
    let at = 12; let fmt = null; let data = null;
    while (at + 8 <= b.length) {
        const id = b.toString('ascii', at, at + 4); const size = b.readUInt32LE(at + 4);
        if (id === 'fmt ') fmt = { format: b.readUInt16LE(at + 8), channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12), bits: b.readUInt16LE(at + 22) };
        if (id === 'data') { data = b.subarray(at + 8, Math.min(b.length, at + 8 + size)); break; }
        at += 8 + size + (size & 1);
    }
    if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16 || !fmt.channels || !fmt.rate) throw new Refusal(400, 'A .wav of 16-bit PCM, please.');
    const frames = Math.floor(data.length / (2 * fmt.channels));
    const n = Math.min(Math.floor(frames * 16_000 / fmt.rate), PLAY_SECONDS * 16_000);
    const out = Buffer.alloc(n * 2);
    const sample = (f) => { let sum = 0; for (let c = 0; c < fmt.channels; c++) sum += data.readInt16LE((f * fmt.channels + c) * 2); return sum / fmt.channels; };
    for (let i = 0; i < n; i++) {
        const x = i * fmt.rate / 16_000; const j = Math.floor(x); const k = Math.min(j + 1, frames - 1);
        out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample(j) + (sample(k) - sample(j)) * (x - j)))), i * 2);
    }
    return out;
}

/* Text for the ear: what a written message holds and a voice should not read. */
/* `max`: its longest (a box: 1 500 characters; the page's reading cuts it itself, at a sentence, aloud.mjs). */
export function forSpeech(text, { callOthers = false, max = 1500 } = {}) {
    const said = String(text ?? '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[*_#>|~]+/g, ' ')
        /* Times as said: "14h30" -> "14 heures 30", "14h" -> "14 heures" (read "14 H" otherwise, 31-10). */
        .replace(/\b([01]?\d|2[0-3])\s?[hH](?:\s?([0-5]\d))?\b/g, (_, h, m) => `${h} heure${h === '1' || h === '0' ? '' : 's'}${m ? ` ${m}` : ''}`)
        /* Never its own wake word aloud: the box heard itself and cut its own sentence (31-10). */
        .replace(/\b(?:hey|hé|eh)[\s,]+jarvis\b/giu, 'le mot d\'éveil')
        .replace(/(?<![\p{L}])m[ée]sanges?(?![\p{L}])/giu, 'le mot d\'éveil')
        .replace(/(?<![\p{L}])m[eéè]s[\s-]+anges?(?![\p{L}])/giu, 'le mot d\'éveil')   /* what sounds like it: "mes anges" woke it (31-10) */
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    /* Nor another assistant's call: "OK Google" said in an example woke the Google Home beside it (31-10).
       Only speakTo() calls it, on purpose. */
    return callOthers ? said : said.replace(/\b(?:ok|okay|hey|dis)[\s,]+(?:google|siri|alexa)\b/giu, 'l\'appel de l\'enceinte');
}

/* THE BOX'S CLOCK: its lights follow the hours of its place. The time zone is the page's that made its code
   (its browser's), else this server's; the box is told its offset from UTC at each connection and every hour
   after, so summer time comes by itself. */
export function zoneOf(zone) {
    const z = String(zone ?? '').trim();
    try { if (z && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(z)) { new Intl.DateTimeFormat('en', { timeZone: z }); return z; } } catch { /* unknown */ }
    return '';
}
export function offsetOf(zone, now) {
    const z = zoneOf(zone) || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return Math.round((local - Math.floor(now / 60_000) * 60_000) / 60_000);
}

export const RELAY_WITHIN_MS = 20_000;
/* Sentences to say one by one: cut after . ! ? … and kept at 40 characters at least (a tiny one joins the next). */
export function sentencesOf(text) {
    const out = [];
    for (const piece of String(text).split(/(?<=[.!?…])\s+/)) {
        if (out.length && out[out.length - 1].length < 40) out[out.length - 1] += ` ${piece}`; else out.push(piece);
    }
    return out.filter(Boolean);
}

/* The words said while an answer is awaited ("Hmm…", "ca prend plus de temps") -- off (01-11: heard all
   the time while the box misheard, they made it worse; back once the sound path is sound). */
/* 03-11: on again, but only the sentence made for THIS request (never a stock phrase), and only when the agent has
   said nothing within THINKING_AFTER_MS. */
export const WAITING_WORDS = true;
/* WHAT THE BOX MEASURED, its sentence ended (firmware 0.1.38): how long, when a voice was heard, the bar it
   used -- beside the message, with what reached this side. */
export function endOf(ep, reason = '') {
    if (!ep || typeof ep !== 'object') return '';
    const n = (v) => Number.isFinite(v);
    const sec = (v) => `${v.toFixed(1).replace('.', ',')} s`;
    const parts = [`fin ${String(reason).slice(0, 12)}${n(ep.s) ? ` ${sec(ep.s)}` : ''}`.replace(/\s+/g, ' ').trim()];
    /* The four slots of the chip, when the box says them (0.1.43): which one carries the voice. Short, the line is short. */
    if (Array.isArray(ep.slots) && ep.slots.length === 4) { parts.push(`voies ${ep.slots.map((v) => Math.round(Number(v) || 0)).join('/')}`); if (n(ep.voice) && ep.voice > 0) parts.push(`voix ${Math.round(ep.voice)}`); return parts.join(' · '); }
    parts.push(n(ep.heard_at) && ep.heard_at >= 0 ? `voix dès ${sec(ep.heard_at)}` : 'sans voix');
    if (n(ep.bar)) parts.push(`seuil ${Math.round(ep.bar)}`);
    if (n(ep.voice) && ep.voice > 0) parts.push(`voix ${Math.round(ep.voice)}`);
    if (n(ep.mean)) parts.push(`moy ${Math.round(ep.mean)}`);
    return parts.join(' · ');
}
/* 02-11: the light turning says it is at work; a word only when it really takes long. */
export const THINKING_AFTER_MS = 5_000;
export const LONGER_AFTER_MS = 12_000;
export const THINKING = ['Hmm…', 'Voyons…', 'Hmm, voyons voir…'];
/* WHY A BOX LISTENED, in a few words beside the message (01-11): what woke it (and the wake word's score), and
   what it cut short. */
export function whyOf(m) {
    const reason = { wake: 'éveil', button: 'bouton', follow: 'suite', knock: 'toc-toc' }[m?.reason] ?? (m?.reason ? String(m.reason).slice(0, 20) : 'inconnu');
    const score = Number.isFinite(m?.score) ? ` ${Math.round(m.score * 100)} %` : '';
    const cut = m?.cut ? ` · a coupé ${String(m.cut) === 'its own speech' ? 'sa phrase' : 'un son'}` : '';
    return `${reason}${score}${cut}`;
}

/* HOW LOUD WHAT THE BOX SENT WAS (01-11): beside the message, so a sentence that came empty (a wake, then
   silence: Whisper then invents "Sous-titrage") is seen at once, and where it went wrong told apart --
   the box sent nothing, or the dictation misheard. */
export function levelOf(pcm) {
    const n = pcm.length >> 1; if (!n) return 0;
    let sum = 0; for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2); sum += v * v; }
    return Math.round(Math.sqrt(sum / n));
}
export const QUIET_LEVEL = 150;
export function soundOf(pcm) {
    const level = levelOf(pcm);
    return `reçu ${(pcm.length / 32_000).toFixed(1).replace('.', ',')} s niv ${level}${level < QUIET_LEVEL ? ' (silence)' : ''}`;
}

export const DOING_WITHIN_MS = 120_000;
/* The words that start and end a conversation: one rule for the boxes and the page (converse.mjs, 17-12). */
export { CHAT_IN, CHAT_OUT };
export const TEST_SOUND = 'Test du son. Un, deux, trois. Si tu m\'entends, le son marche.';
export const TEST_MIC = 'Test du micro. Parle-moi, je t\'écoute.';
export const TEST_MIC_MS = 45_000;
/* A LONG RECORDING (a meeting, a class): asked in words, stopped by the button or the wake word. */
export const RECORD_ASKED = /\b(?:lance|d[ée]marre|commence|d[ée]bute)\w*\b.{0,25}\benregistrement\b|\benregistre\b.{0,20}\b(?:r[ée]union|conversation|cours|discussion|consultation)\b/i;
/* Off (01-11): a recording started without being asked, twice in a morning; back once it is asked for on
   purpose (a button on the page). */
export const RECORD_BY_VOICE = false;
export const RECORD_MAX_BYTES = 4 * 3600 * 32_000;   /* four hours */
export const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/* THE MIXER of a box that plays a stream: words said meanwhile go over it, the stream lowered to DUCK while
   they last, with a fade down and up (a quarter of a second) rather than a jump. One 20 ms chunk at a time. */
export const DUCK = 0.2;
/* LEVELS (01-11): like a phone, one volume for the whole box (set, and eased to the room by the box itself),
   and under it each kind of sound brought to its own steady level -- a loud radio and a quiet one played alike
   (ffmpeg's loudnorm, EBU R128), the radio a step below the box's voice, its voice always at one loudness. */
export const STREAM_LUFS = -26;
export const STREAM_LEVEL = 1;
export const VOICE_RMS = 3300;   /* about -20 dBFS: the loudness the voice was found right at */
export function levelled(pcm, target = VOICE_RMS) {
    let sum = 0; let n = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) { const v = pcm.readInt16LE(i); if (Math.abs(v) > 300) { sum += v * v; n++; } }
    if (n < 100) return pcm;
    const gain = Math.min(4, target / Math.sqrt(sum / n));
    if (Math.abs(gain - 1) < 0.05) return pcm;
    const out = Buffer.alloc(pcm.length & ~1);
    for (let i = 0; i + 1 < pcm.length; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i) * gain))), i);
    return out;
}
export function mix(stream, chunk) {
    const words = stream.over[0];
    const target = words ? DUCK : 1;
    const out = Buffer.alloc(chunk.length);
    const step = (1 - DUCK) / (0.25 * 16_000);
    for (let i = 0; i < chunk.length; i += 2) {
        stream.gain += Math.max(-step, Math.min(step, target - stream.gain));
        let v = chunk.readInt16LE(i) * stream.gain * STREAM_LEVEL;
        if (words && stream.gain <= DUCK + 0.05) {
            stream.at ??= 0;
            if (stream.at + 1 < words.length) { v += words.readInt16LE(stream.at); stream.at += 2; }
        }
        out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i);
    }
    if (words && stream.at + 1 >= words.length) { stream.over.shift(); stream.at = 0; }
    return out;
}

export const ANSWER_WITHIN_MS = 90_000;
export const CHAT_WITHIN_MS = 3 * 60_000;
export const LISTEN_AHEAD = 3 * 32_000;   /* bytes: what a box is sent ahead of what it plays (its buffer holds 16 s) */

/* A LONG SENTENCE, IN PIECES: dictation takes 16 s at most (voice.mjs, AUDIO_MAX), a box a minute; five
   long sentences were lost so (31-10). Each piece ends at the quietest 20 ms between 8 and 14 s: a pause,
   most often, rather than a word cut in two. PCM 16 kHz 16-bit mono in, pieces out. */
export function piecesOf(pcm, { least = 8, most = 14 } = {}) {
    const second = 32_000; const step = 640; const out = [];
    let at = 0;
    while (pcm.length - at > most * second) {
        let best = at + most * second; let quietest = Infinity;
        for (let i = at + least * second; i + step <= at + most * second; i += step) {
            let e = 0;
            for (let k = i; k < i + step; k += 2) { const v = pcm.readInt16LE(k); e += v * v; }
            if (e < quietest) { quietest = e; best = i + step / 2; }
        }
        best -= best % 2;
        out.push(pcm.subarray(at, best)); at = best;
    }
    out.push(pcm.subarray(at));
    return out;
}

export class Boxes {
    #file; #codes = new Map(); #links = new Map(); #journals = new BoxJournals(); #tries = []; #now;
    #exists; #hear; #say; #note; #speak; #log; #removed; #changed; #images = new Map(); #casts = new Map(); #castSeen = new Map(); #castAgainMs; #origin; #spawn; #fetch; #streams = new Map(); #recordDir; #parts; #keep; #react; #learn; #collect; #stopSay = new Map(); #flashImage; #wakeModel; #program; #offers = new Map(); #sources;

    /* file: a JsonFile holding [{ id, name, conversation, keyHash, firmware, createdAt, seenAt }].
       exists(conversation), hear(wav) -> text, say(conversation, text, room), speak(text) -> PCM 16 kHz. */
    constructor({ file, removed = () => {}, exists = () => true, hear, say, note = null, speak, changed = () => {}, origin = () => null, now = () => Date.now(), log = () => {}, castAgainMs = CAST_AGAIN_MS, spawn = spawnProcess, fetcher = fetch, recordDir = null, parts = null, keep = null, react = async () => null, learn = null, collect = null, flashImage = () => null, wakeModel = wakeModelFile, program = () => null, sources = null }) {
        this.#program = program; this.#sources = sources; this.#flashImage = flashImage; this.#wakeModel = wakeModel;
        this.#removed = removed; this.#react = react; this.#learn = learn; this.#collect = collect;
        this.#spawn = spawn; this.#fetch = fetcher; this.#recordDir = recordDir; this.#parts = parts; this.#keep = keep;
        this.#castAgainMs = castAgainMs; this.#file = file; this.#changed = changed; this.#origin = origin; this.#exists = exists; this.#hear = hear; this.#say = say; this.#note = note; this.#speak = speak; this.#now = now; this.#log = log;
    }

    /* The voice and pace a box speaks with: its own, kept with it (never the conversation's). */
    #how(boxOrId) { const b = typeof boxOrId === 'string' ? this.#all().find((x) => x.id === boxOrId) : boxOrId; return { voice: voiceOf(b?.voice), pace: PACES.includes(b?.pace) ? b.pace : 'normal' }; }
    /* What its volume is at this hour: the night one inside its window, else its own. */
    #volumeNow(b) { return isNight(b.night, b.zone, this.#now()) ? b.night.level : (b.volume ?? VOLUME_DEFAULT); }

    #all() { const v = this.#file.get(); return Array.isArray(v) ? v : []; }
    #save(list) { this.#file.set(list); try { this.#changed(); } catch { /* the caller's */ } }

    /* The boxes of one conversation, as its thread names them: { id, name, place }. */
    speakersOf(conversation) { return this.#all().filter((b) => b.conversation === conversation).map((b) => ({ id: b.id, name: b.name, ...(b.place ? { place: b.place } : {}) })); }

    /* What the operator sees: never the key, nor its hash. */
    all() {
        return this.#all().map(({ keyHash, ...b }) => { const l = this.#links.get(b.id);
            const volume = b.volume ?? (isNight(b.night, b.zone, this.#now()) ? undefined : l?.volume) ?? VOLUME_DEFAULT;
            return { ...b, online: Boolean(l), wifiAdd: canAddWifi(b.firmware), muted: l?.muted ?? null, volume,
                voice: voiceOf(b.voice), pace: PACES.includes(b.pace) ? b.pace : 'normal', night: b.night ?? null, volumeNow: this.#volumeNow(b), volumeBy: VOLUME_BY.includes(b.volumeBy) ? b.volumeBy : 'box',
                follow: b.follow !== false, word: wakeWordOf(b.word).id, wordFrom: WORD_FROM, updateMode: modeOf(b), firmwareState: b.firmwareState ?? null, rollback: b.rollback ?? null, program: b.program ?? null, programName: this.#programName(b.program), castDevices: this.#castList(b), heardAt: l?.heardAt ? new Date(l.heardAt).toISOString() : null }; });
    }

    /* The name of the program a box follows (the one chosen, else the default): for what the page says, never an address. */
    #programName(id) {
        try {
            const want = id || this.#sources?.defaultId?.();
            return want ? (this.#sources?.list?.().find((r) => r.id === want)?.name ?? '') : '';
        } catch { return ''; }
    }
    code(conversation, name, zone = '', program = '') {
        if (!this.#exists(conversation)) throw new Refusal(404, 'No such conversation.');
        const chosen = String(program ?? '').trim();
        if (chosen && !this.#sources?.has?.(chosen)) throw new Refusal(404, 'No such program.');
        const code = newCode();
        const label = String(name ?? '').trim().slice(0, NAME_MAX);
        this.#codes.set(plainCode(code), { conversation, since: this.stampOf(conversation), name: label, zone: zoneOf(zone), ...(chosen ? { program: chosen } : {}), until: this.#now() + CODE_MINUTES * 60_000 });
        return { code, minutes: CODE_MINUTES };
    }

    pair(body) {
        const now = this.#now();
        this.#tries = this.#tries.filter((t) => t > now - 60_000);
        if (this.#tries.length >= TRIES_PER_MINUTE) throw new Refusal(429, 'Too many tries: wait a minute.');
        this.#tries.push(now);
        for (const [c, v] of this.#codes) if (v.until < now) this.#codes.delete(c);
        const wanted = this.#codes.get(plainCode(body?.code));
        if (!wanted) throw new Refusal(403, 'Unknown or expired code.');
        /* Made for one conversation: never paired with another that took its name meanwhile. */
        if ((this.stampOf(wanted.conversation) ?? null) !== (wanted.since ?? null)) { this.#codes.delete(plainCode(body.code)); throw new Refusal(409, 'The conversation this code was made for is no longer there: make a new code.'); }
        this.#codes.delete(plainCode(body.code));
        const key = randomBytes(32).toString('base64url');
        const name = wanted.name || String(body.room ?? '').trim().slice(0, NAME_MAX) || 'Voice box';
        const box = {
            id: randomUUID(), name, conversation: wanted.conversation, keyHash: hashOf(key),
            type: String(body.type ?? '').slice(0, 40), firmware: String(body.firmware ?? '').slice(0, 20),
            capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String).slice(0, 20) : [],
            createdAt: new Date(now).toISOString(), seenAt: null,
            ...(wanted.zone ? { zone: wanted.zone } : {}),
            ...(wanted.program && this.#sources?.has?.(wanted.program) ? { program: wanted.program } : {}),
        };
        this.#save([...this.#all(), box]);
        this.#log(`voice box paired: ${name} (${box.conversation})`);
        return { id: box.id, key, name };
    }

    byKey(key) {
        if (!key) return undefined;
        const h = Buffer.from(hashOf(key), 'hex');
        return this.#all().find((b) => timingSafeEqual(Buffer.from(b.keyHash, 'hex'), h));
    }

    rename(id, name) {
        const label = String(name ?? '').trim().slice(0, NAME_MAX);
        if (!label) throw new Refusal(400, 'A name, please.');
        this.#change(id, { name: label });
    }

    /* Louder or softer: kept, and given to the box now if it is connected. `period`: 'day' changes the day volume
       only (the page's day slider); none: the volume of the hour -- at night, the night one ("louder" is heard now). */
    async setVolume(id, level, { period = null } = {}) {
        const n = Math.round(Number(level));
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Refusal(400, 'A volume from 0 to 100.');
        const b = this.#box(id);
        const night = period !== 'day' && isNight(b.night, b.zone, this.#now());
        this.#change(id, night ? { night: { ...b.night, level: n } } : { volume: n });
        return this.#giveVolume(id);
    }
    /* The box holds the volume of the hour: told only when it is not so already. */
    async #giveVolume(id) {
        const link = this.#links.get(id);
        if (!link) return { ok: true, offline: true };
        const want = this.#volumeNow(this.#box(id));
        if (link.volume === want) return { ok: true };
        const a = await this.command(id, { t: 'volume', level: want });
        if (a?.ok !== false) link.volume = want;
        return a;
    }
    /* A SOFTER VOLUME BY NIGHT, in the hours of the box's place. Kept with its hours when turned off. */
    setNight(id, { on, from, to, level } = {}) {
        const b = this.#box(id);
        const was = b.night ?? { on: false, ...NIGHT_DEFAULT };
        const next = { on: on === undefined ? was.on : on === true, from: from ?? was.from, to: to ?? was.to, level: level ?? was.level };
        if (minutesOf(next.from) === null || minutesOf(next.to) === null) throw new Refusal(400, 'Hours such as 22:00.');
        if (next.from === next.to) throw new Refusal(400, 'The night starts and ends at different hours.');
        const n = Math.round(Number(next.level));
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Refusal(400, 'A volume from 0 to 100.');
        next.level = n;
        this.#change(id, { night: next });
        void this.#giveVolume(id).catch(() => {});
        return { ok: true };
    }
    /* Called every minute: a box whose hour changed (dusk, dawn) is given the volume of the new one. */
    async volumeTick() {
        for (const l of [...this.#links.values()]) {
            const id = l.box().id;
            if (l.volume === this.#volumeNow(l.box())) continue;
            try { await this.#giveVolume(id); } catch (error) { this.#log(`voice box ${l.box().name}: its volume of the hour not given (${error.message})`); }
        }
    }
    /* WHO MAY SET IT: the AI -- only when someone asked at the box a few minutes ago, unless its owner chose otherwise. */
    setVolumeBy(id, mode) {
        if (!VOLUME_BY.includes(mode)) throw new Refusal(400, 'When may the AI set the volume: box, any or never.');
        this.#change(id, { volumeBy: mode });
        return { ok: true };
    }
    async volumeForAi(id, level) {
        const b = this.#box(id);
        const mode = VOLUME_BY.includes(b.volumeBy) ? b.volumeBy : 'box';
        const link = this.#links.get(id);
        if (mode === 'never') throw new Refusal(403, 'This voice box: its owner does not let the AI set the volume (the page of the box, Access).');
        if (mode === 'box' && !(link?.heardAt && this.#now() - link.heardAt < ASKED_WITHIN_MS)) throw new Refusal(403, 'The volume is set only when someone asks for it at the box: nobody did just now.');
        return this.setVolume(id, level);
    }

    /* ITS VOICE AND ITS PACE, per box: the box says one short sentence in the new voice. */
    #voiceChoice({ voice, pace }) {
        if (voice !== undefined && !VOICE_CHOICES.some((v) => v.id === voice)) throw new Refusal(400, 'A voice of the list.');
        if (pace !== undefined && !PACES.includes(pace)) throw new Refusal(400, 'A pace: normal or slow.');
    }
    setVoice(id, { voice, pace } = {}) {
        this.#voiceChoice({ voice, pace });
        const b = this.#box(id);
        this.#change(id, { ...(voice !== undefined ? { voice } : {}), ...(pace !== undefined ? { pace } : {}) });
        const link = this.#links.get(id);
        if (link && !link.recording) void (async () => { try { link.play(await this.#speak(/^fr/.test(b.lang ?? 'fr') || !b.lang ? 'Voilà ma voix.' : 'This is my voice.', this.#how(id))); } catch { /* the light says it */ } })();
        return { ok: true };
    }
    /* "Try": a sentence in the voice and pace asked for (the page's choice not kept yet), on the box. */
    async tryVoice(id, { voice, pace } = {}) {
        this.#voiceChoice({ voice, pace });
        const b = this.#box(id);
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        const how = { ...this.#how(b), ...(voice !== undefined ? { voice } : {}), ...(pace !== undefined ? { pace } : {}) };
        link.play(await this.#speak(/^fr/.test(b.lang ?? 'fr') || !b.lang ? 'Bonjour, voici ma voix.' : 'Hello, this is my voice.', how));
        return { ok: true };
    }

    /* ITS LANGUAGE, and whether it follows the language spoken (off: a sentence is heard in its language only). */
    setLanguage(id, { lang, follow } = {}) {
        if (lang !== undefined && !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(String(lang))) throw new Refusal(400, 'A language such as fr or en.');
        this.#change(id, { ...(lang !== undefined ? { lang: String(lang) } : {}), ...(follow !== undefined ? { follow: follow !== false } : {}) });
        return { ok: true };
    }
    #hearHow(b) { return b.follow === false ? { only: true } : undefined; }

    /* ITS WAKE WORD (firmware 0.1.49, wake.model): the model of the word is offered at a one-use address and the box takes
       it, then restarts; at its next hello its cutoff is set and it says the word once. Mesange is the one built in. */
    async setWord(id, word) {
        const w = WAKE_WORDS.find((x) => x.id === word);
        if (!w) throw new Refusal(400, 'A word of the list.');
        const b = this.#box(id);
        if (!this.#links.has(id)) throw new Refusal(409, 'This voice box is not connected: its word is changed when it is online.');
        if (!atLeast(b.firmware, WORD_FROM)) throw new Refusal(409, `This voice box needs its program ${WORD_FROM} or later to take another word: update it first.`);
        let message;
        let token = null;
        if (w.id === 'mesange') message = { t: 'wake.model', builtin: true };
        else {
            const bytes = this.#wakeModel(w.model);
            if (!bytes?.length || bytes.length > MODEL_MAX) throw new Refusal(500, 'The model of this word is not available here.');
            const origin = this.#origin();
            if (!origin) throw new Refusal(409, 'This server does not know its public address: the box could not fetch the model.');
            token = randomBytes(24).toString('base64url');
            this.#images.set(token, { bytes, until: this.#now() + FIRMWARE_MINUTES * 60_000 });
            message = { t: 'wake.model', url: `${origin}${FIRMWARE_PATH}${token}.bin`, size: bytes.length, crc32: crc32(bytes), version: `${w.id}-1`.slice(0, 31) };
        }
        let a;
        try { a = await this.command(id, message, 90_000); } finally { if (token) this.#images.delete(token); }
        if (a?.ok === false) throw new Refusal(502, `The voice box said: ${a.detail ?? 'no'}.`);
        this.#change(id, { word: w.id, wordPending: { cutoff: w.cutoff, say: true } });
        this.#log(`voice box ${b.name}: its wake word is now ${w.name}`);
        return { ok: true, word: w.id };
    }
    /* After its restart: its cutoff is the word's, and it says the word once. */
    #wordArrived(link, cut) {
        const b = link.box();
        const pending = b.wordPending;
        if (!pending) return;
        const w = wakeWordOf(b.word);
        if (link.tunable && cut !== pending.cutoff) this.command(b.id, { t: WIRE.cutoff, value: pending.cutoff }).then((a) => { if (a?.ok !== false) this.#change(b.id, { cutoff: pending.cutoff }); }, () => { /* sent again at its next hello */ });
        else if (cut === pending.cutoff || !link.tunable) this.#change(b.id, { wordPending: null });
        if (pending.say && !link.recording) {
            this.#change(b.id, { wordPending: { ...pending, say: false } });
            void (async () => { try { link.play(await this.#speak(/^fr/.test(b.lang ?? 'fr') || !b.lang ? `Je réponds maintenant à ${w.name}.` : `I now answer to ${w.name}.`, this.#how(link.box()))); } catch { /* the light says it */ } })();
        }
    }

    /* THE DEVICES ITS AI MAY CAST TO, one by one (Access). Before the owner chose, every device found is allowed (nothing was
       taken away); once a device is found with a choice made, the ones found later come in as "no". */
    #castList(b) {
        const on = Array.isArray(b.castOn) ? b.castOn : null;
        return (b.castKnown ?? []).map((d) => ({ ...d, on: on === null ? true : on.includes(d.id) }));
    }
    castDevices(id) { return this.#castList(this.#box(id)); }
    castAllowed(id, device) {
        const b = this.#box(id);
        return Array.isArray(b.castOn) ? b.castOn.includes(String(device)) : true;
    }
    setCastDevice(id, device, on) {
        const b = this.#box(id);
        const known = b.castKnown ?? [];
        if (!known.some((d) => d.id === String(device))) throw new Refusal(404, 'No such device: search first.');
        const now = Array.isArray(b.castOn) ? b.castOn : known.map((d) => d.id);
        this.#change(id, { castOn: on === true ? [...new Set([...now, String(device)])] : now.filter((x) => x !== String(device)) });
        return { devices: this.castDevices(id) };
    }

    /* TESTED FROM ITS CARD (01-11): the sound -- it says a test sentence -- and the microphone -- it listens
       once, and what it heard is shown on the page, not sent to the conversation. */
    async testSound(id) {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        link.play(await this.#speak(TEST_SOUND, this.#how(id)));
        return { ok: true };
    }
    async testMic(id) {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        link.testing = { until: this.#now() + TEST_MIC_MS, state: 'listening', text: '' };
        link.play(await this.#speak(TEST_MIC, this.#how(id)), 'listen');
        return { ok: true };
    }
    testResult(id) {
        const t = this.#links.get(id)?.testing;
        if (!t) return { state: 'none', text: '' };
        if (t.state === 'listening' && this.#now() > t.until) t.state = 'nothing';
        return { state: t.state, text: t.text };
    }
    #tested(link, state, text = '') {
        const t = link.testing;
        if (!t || t.state !== 'listening' || this.#now() > t.until) return false;
        t.state = state; t.text = text;
        return true;
    }

    /* A sound played on a box (a sample, a recorded message), as its answers are. */
    play(id, wav) {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        const pcm = pcmOfWav(wav);
        link.play(pcm);
        return { seconds: Math.round(pcm.length / 32_000) };
    }

    /* UPDATED OVER ITS WI-FI: the image is offered at a one-use address on this server (under /c/,
       no sign-on: the token is the right), the box told to fetch it with its sha256 and size; it answers
       once installed, then restarts on the new program, on trial. By its AI (the verb): only in dev mode.
       By Clavarium itself (`auto`, offerAuto): only in automatic mode. */
    async update(id, image, version = '', { auto = false, from = '' } = {}) {
        const box = this.#box(id);
        if (!auto && modeOf(box) !== 'dev') throw new Refusal(403, 'This voice box is not in Dev mode: its owner turns it on in the page of the box, Settings, « Program update ». It is updated by Clavarium itself, automatically, otherwise.');
        if (!this.#links.has(id)) throw new Refusal(409, 'This voice box is not connected: it is updated when it is online.');
        const bytes = Buffer.isBuffer(image) ? image : Buffer.from(String(image ?? ''), 'base64');
        if (bytes.length < 1024 || bytes[0] !== 0xe9) throw new Refusal(400, 'Not an ESP32 program image (it starts with 0xE9; a merged image is for a cable flash only).');
        const origin = this.#origin();
        if (!origin) throw new Refusal(409, 'This server does not know its public address: the box could not fetch the image.');
        const token = randomBytes(24).toString('base64url');
        this.#images.set(token, { bytes, until: this.#now() + FIRMWARE_MINUTES * 60_000 });
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        try {
            const a = await this.command(id, { t: 'ota', url: `${origin}${FIRMWARE_PATH}${token}.bin`, sha256, size: bytes.length }, 5 * 60_000);
            if (a?.ok === false) throw new Refusal(502, `The box did not install it: ${a.detail ?? 'no reason given'}.`);
            if (auto && version && from) this.#change(id, { programFrom: { name: String(from).slice(0, 40), version: String(version).slice(0, 20) } });
            this.#log(`voice box ${box.name}: updated${version ? ` to ${version}` : ''}${auto ? ' (automatic)' : ''}, restarting`);
            return { ok: true };
        } finally { this.#images.delete(token); }
    }

    /* Where its program comes from (#711, boxsources.mjs): the list of sources, or none. */
    get sources() { return this.#sources; }

    /* HOW ITS PROGRAM IS UPDATED (#708): 'auto' or 'dev', the owner's. Back to automatic: offered at once if it is due. */
    setUpdateMode(id, mode) {
        if (!UPDATE_MODES.includes(mode)) throw new Refusal(400, 'The update mode is auto or dev.');
        this.#change(id, { updateMode: mode });
        if (mode === 'auto') this.offerAuto(id);
        return { ok: true, mode };
    }

    /* A BOX'S PROGRAM CHOSEN ("Mettre a jour", administrators): the program of the list it follows from now on, installed at once --
       only if it is online and the program offers something; the choice is kept once the box has taken it. */
    async setProgram(id, program) {
        const box = this.#box(id);
        const want = String(program ?? '').trim();
        if (!want || !this.#sources?.has?.(want)) throw new Refusal(404, 'No such program.');
        const offer = this.#program?.(DEFAULT_MODEL, want);
        if (!offer) throw new Refusal(409, 'This program has nothing to install yet.');
        if (!this.#links.has(id)) throw new Refusal(409, 'This voice box is not connected: change its program when it is online.');
        await this.update(id, offer.bytes, offer.version, { auto: true, from: offer.name });
        this.#change(id, { program: want });
        this.#log(`voice box ${box.name}: program ${offer.name} ${offer.version}`);
        return { ok: true, program: want, name: offer.name, version: offer.version };
    }

    /* AUTOMATIC (#708): the program this server has, offered to each connected box in automatic mode that has an older one --
       called when a box says hello, when the mode goes back to automatic, and every few minutes. Never while the box is in a
       conversation (it listens, a conversation is on, it spoke or heard a moment ago, something plays); never a program it is
       trying out; never the one it went back from; one offer in ten minutes; three that fail, and it stops (until a restart). */
    offerAuto(only = null) {
        for (const [id, link] of this.#links) {
            if (only && id !== only) continue;
            const b = link.box();
            /* The program it follows: the one chosen for it, else the default one (the list, boxsources.mjs forBox). */
            const program = this.#program?.(DEFAULT_MODEL, b.program ?? null);
            if (!program) continue;
            if (modeOf(b) !== 'auto' || b.firmwareState === 'trial' || !b.firmware) continue;
            if (compareVersions(program.version, b.firmware) <= 0) continue;
            if (b.rollback?.version && compareVersions(program.version, b.rollback.version) === 0) continue;
            if (!this.#quiet(link)) continue;
            const o = this.#offers.get(id) ?? { at: 0, version: '', tries: 0 };
            if (o.version === program.version && o.tries >= AUTO_TRIES) continue;
            if (this.#now() - o.at < AUTO_GAP_MS) continue;
            this.#offers.set(id, { at: this.#now(), version: program.version, tries: o.version === program.version ? o.tries + 1 : 1 });
            this.update(id, program.bytes, program.version, { auto: true, from: program.name }).catch((error) => { this.#log(`voice box ${b.name}: automatic update to ${program.version} not done: ${error.message}`); });
        }
    }
    #quiet(link) {
        if (link.listening || link.chat || link.recording || link.clip || link.near || this.#streams.has(link.box().id)) return false;
        if (link.saying?.length && this.#now() <= link.saying.at(-1).end) return false;
        return this.#now() - Math.max(link.heardAt ?? 0, link.answeredAt ?? 0, link.listenedAt ?? 0) > AUTO_QUIET_MS;
    }
    /* What the box can cast to on its Wi-Fi: each device with its protocol and kind (castKind), kept as last seen so
       that a cast knows what it casts to. */
    async castFind(id) {
        const a = await this.command(id, { t: 'cast.find' }, 20_000);
        if (a?.t === 'cast.failed') throw new Refusal(502, `The box could not search: ${String(a.why ?? 'no reason given')}.`);
        const devices = (Array.isArray(a?.devices) ? a.devices : []).map((d) => ({ id: String(d?.id ?? ''), name: String(d?.name ?? ''), model: String(d?.model ?? ''), ip: String(d?.ip ?? ''), port: Number(d?.port) || 8009, protocol: CAST_PROTOCOL, kind: castKind(d?.model, d?.name) })).filter((d) => d.id);
        this.#castSeen.set(id, devices);
        /* Kept with the box, for its Access page: the ones found now, then those found before and not now. */
        const b = this.#box(id);
        const keep = (d) => ({ id: d.id, name: d.name, model: d.model, kind: d.kind });
        const known = [...devices.map(keep), ...(b.castKnown ?? []).filter((k) => !devices.some((d) => d.id === k.id))].slice(0, 20);
        /* First time a search is made: what is found now is allowed, as it was; later arrivals are not. */
        this.#change(id, { castKnown: known, ...(Array.isArray(b.castOn) ? {} : { castOn: known.map((d) => d.id) }) });
        return { devices };
    }
    /* An item shown or played on one of them: its bytes offered at a one-item address (see CAST_PATH), the box told to
       have the device load it -- or an http(s) address given, which the device fetches itself. The one-item address
       goes to the box alone, never back to whoever asked; a new one from the same box takes the place of the last.
       A speaker is never sent a picture or a video. `repin`: the person chose that device again after its certificate
       changed. */
    async castShow(id, { device, bytes = null, url = '', type, repin = false } = {}) {
        if (!this.#links.has(id)) throw new Refusal(409, 'This voice box is not connected.');
        if (!String(device ?? '').trim()) throw new Refusal(400, 'Which device? Search first.');
        const given = typeof url === 'string' && url !== '';
        if (given && !/^https?:\/\/[^\s]{3,500}$/.test(url)) throw new Refusal(400, 'An http(s) address under 500 characters.');
        type = castTypeOf({ type, bytes, url });
        if (given ? !/^(image|video|audio)\/[a-z0-9.+-]{1,60}$/.test(type) : !CAST_TYPES.test(type)) throw new Refusal(400, 'Only a picture (JPEG, PNG, WebP, GIF), an MP4 video or a sound (MP3, AAC) is shown.');
        const seen = (this.#castSeen.get(id) ?? []).find((d) => d.id === String(device));
        if (seen?.kind === 'speaker' && !type.startsWith('audio/')) throw new Refusal(400, `${seen.name || 'This device'} is a speaker: a sound only.`);
        let address = url;
        let token = null;
        if (!given) {
            if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Refusal(400, 'Nothing to show.');
            if (bytes.length > CAST_MAX) throw new Refusal(413, 'Too large to show (20 MB at most).');
            const origin = this.#origin();
            if (!origin || !/^https:\/\//.test(origin)) throw new Refusal(409, 'This server has no public https address: a TV could not fetch it.');
            for (const [k, v] of this.#casts) if (v.box === id) this.#casts.delete(k);
            token = randomBytes(24).toString('base64url');
            this.#casts.set(token, { box: id, bytes, type, until: this.#now() + CAST_MINUTES * 60_000, usedAt: 0 });
            address = `${origin}${CAST_PATH}${token}`;
        }
        let a;
        try { a = await this.command(id, { t: 'cast.show', device: String(device), url: address, type, ...(repin ? { repin: true } : {}) }, 40_000); }
        catch (error) { if (token) this.#casts.delete(token); throw error; }
        if (a?.t !== 'cast.done') {
            if (token) this.#casts.delete(token);
            throw Object.assign(new Refusal(502, `The device did not take it: ${String(a?.why ?? a?.detail ?? 'no reason given')}.`), a?.fingerprint ? { fingerprint: String(a.fingerprint) } : {});
        }
        this.#log(`voice box ${this.#all().find((b) => b.id === id)?.name ?? id}: cast to ${seen?.name || 'a device'} (${type}${bytes ? `, ${Math.round(bytes.length / 1024)} KB` : ''})`);
        return { ok: true, device: String(a.device ?? device), fingerprint: String(a.fingerprint ?? ''), type };
    }
    /* What a cast address serves: its item while it lives (see CAST_PATH), its first fetch starting its last window;
       undefined for anything else. */
    castItem(token) {
        const now = this.#now();
        for (const [k, v] of this.#casts) if (v.until < now || (v.usedAt && now - v.usedAt > this.#castAgainMs)) this.#casts.delete(k);
        const item = this.#casts.get(String(token ?? ''));
        if (!item) return undefined;
        if (!item.usedAt) item.usedAt = now;
        return { bytes: item.bytes, type: item.type };
    }

    image(token) {
        const now = this.#now();
        for (const [k, v] of this.#images) if (v.until < now) this.#images.delete(k);
        return this.#images.get(String(token).replace(/\.bin$/, ''))?.bytes;
    }

    /* SPEAKING TO ANOTHER DEVICE in the room (a Google Home: "OK Google, baisse la clim"): said as given, its
       call included, then the box listens; what it hears within twenty seconds comes back to the conversation as
       that device's answer, not as the person's words (31-10: the box set the heating that way). */
    async speakTo(id, text, { listen = true } = {}) {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        const words = forSpeech(text, { callOthers: true });
        if (!words) throw new Refusal(400, 'Nothing to say.');
        link.play(await this.#speak(words, this.#how(id)), listen ? 'listen' : null);
        if (listen) link.relay = this.#now();
        this.#log(`voice box ${link.box().name}: spoke to a device in the room`);
        return { ok: true };
    }

    /* SAID ALOUD FOR AN API KEY (apikeys.mjs, "speak"): a short text, as given -- never another assistant's call, the
       box does not listen after, nothing of its settings touched. `by`: the key's signature, for the log. */
    async announce(id, text, by = null) {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        /* A meeting being recorded is not spoken over. */
        if (link.recording) throw new Refusal(409, 'This voice box is recording: not now.');
        const words = forSpeech(text);
        if (!words) throw new Refusal(400, 'Nothing to say.');
        const pcm = await this.#speak(words, this.#how(id));
        link.play(pcm);
        this.#log(by?.timer ? `voice box ${link.box().name}: said aloud by a timer` : `voice box ${link.box().name}: said aloud for the API key "${String(by?.name ?? '?').slice(0, 40)}"`);
        return { ok: true, seconds: Math.round(pcm.length / 32_000) };
    }

    /* LISTENING TO THE INTERNET: a radio, a podcast, a music file, a playlist, read by this server (ffmpeg,
       any format it knows) and sent on to the box at the pace it is played, a few seconds ahead -- until it
       ends, stop(), or the person presses the button or says the wake word (the box then starts a sentence). */
    async listen(id, url, name = '') {
        const link = this.#links.get(id);
        if (!link) throw new Refusal(409, 'This voice box is not connected.');
        this.stop(id);
        const source = await this.#resolve(url);
        let child;
        try { child = this.#spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-i', source, '-vn', '-af', `loudnorm=I=${STREAM_LUFS}:TP=-3:LRA=11`, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }); }
        catch { throw new Refusal(501, 'This server cannot read sounds: ffmpeg is not installed (an update installs it).'); }
        const box = link.box(); const label = name || new URL(url).host;
        const stream = { child, queue: [], queued: 0, sent: 0, started: this.#now(), timer: null, ended: false, failed: '', over: [], gain: 1 };
        this.#streams.set(id, stream);
        link.send({ t: 'speak.start', rate: 16_000, kind: 'stream' });   /* not its own voice: the box still hears its word, near-certain only */
        child.stdout.on('data', (d) => { stream.queue.push(d); stream.queued += d.length; if (stream.queued > LISTEN_AHEAD * 4) child.stdout.pause(); });
        child.stderr.on('data', (d) => { stream.failed = `${stream.failed}${d}`.slice(-300); });
        child.on('error', (e) => { stream.failed = e.code === 'ENOENT' ? 'ffmpeg is not installed on this server' : e.message; stream.ended = true; });
        child.on('close', () => { stream.ended = true; });
        let carry = Buffer.alloc(0);
        stream.timer = setInterval(() => {
            if (this.#streams.get(id) !== stream) return;
            const due = (this.#now() - stream.started) * 32 + LISTEN_AHEAD;   /* bytes the box should have by now, a few seconds ahead */
            while (stream.sent + 640 <= due && (carry.length >= 640 || stream.queue.length)) {
                if (carry.length < 640) { const d = stream.queue.shift(); stream.queued -= d.length; carry = Buffer.concat([carry, d]); continue; }
                if (link.socket.readyState === 1) link.socket.send(mix(stream, carry.subarray(0, 640)));
                carry = carry.subarray(640); stream.sent += 640;
            }
            if (stream.queued < LISTEN_AHEAD) child.stdout.resume();
            if (stream.ended && !stream.queue.length && carry.length < 640) {
                this.#log(`voice box ${box.name}: ${label} ended after ${Math.round(stream.sent / 32_000)} s${stream.failed && stream.sent < 32_000 ? ` (${stream.failed.trim().split('\n').pop()})` : ''}`);
                this.stop(id);
            }
        }, 100);
        stream.timer.unref?.();
        this.#log(`voice box ${box.name}: plays ${label}`);
        return { ok: true };
    }
    stop(id) {
        const stream = this.#streams.get(id);
        if (!stream) return false;
        this.#streams.delete(id);
        clearInterval(stream.timer);
        try { stream.child.kill('SIGTERM'); } catch { /* gone */ }
        this.#links.get(id)?.send({ t: 'speak.end' });
        return true;
    }
    /* A playlist (.m3u, .pls) is a list of addresses: its first one. */
    async #resolve(url) {
        if (!/\.(m3u|pls)(\?|$)/i.test(new URL(url).pathname)) return url;
        try {
            const r = await this.#fetch(url, { signal: AbortSignal.timeout(10_000) });
            const text = await r.text();
            return text.split(/\r?\n/).map((l) => l.replace(/^File\d+=/i, '').trim()).find((l) => /^https?:\/\//.test(l)) ?? url;
        } catch { return url; }
    }

    /* Where it is (a home, a family house): grouped by it, named with it. */
    zone(id, zone, lang) {
        const z = zoneOf(zone);
        if (!z) throw new Refusal(400, 'Not a time zone.');
        /* Its language too, from the page that manages it (02-11: unsaid, the dictation guessed Danish on a
           short French sentence). A tag such as fr or fr-FR, nothing else. */
        const l = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(String(lang ?? '')) ? String(lang) : null;
        this.#change(id, { zone: z, ...(l ? { lang: l } : {}) });
        this.#links.get(id)?.send({ t: 'clock', offset: offsetOf(z, this.#now()) });
    }
        place(id, place) { this.#change(id, { place: String(place ?? '').trim().slice(0, NAME_MAX) }); }

    /* A conversation's creation stamp (null: none), so that a pairing code goes to that one only (main.mjs). */
    stampOf = () => null;
    move(id, conversation) {
        if (!this.#exists(conversation)) throw new Refusal(404, 'No such conversation.');
        this.#change(id, { conversation });
    }

    /* Withdrawn: its link closes now, and its key opens nothing any more. */
    revoke(id) {
        const list = this.#all();
        if (!list.some((b) => b.id === id)) throw new Refusal(404, 'No such voice box.');
        this.#save(list.filter((b) => b.id !== id));
        this.#links.get(id)?.socket.close(4001, 'withdrawn');
        try { this.#learn?.forget(id); } catch { /* nothing kept */ }
        this.#journals.forget(id);
        try { this.#removed(id); } catch { /* the caller's */ }
    }

    /* THE WAKE WORD THAT LEARNS (wakelearn.mjs): "normal" keeps nothing, "learn" keeps each wake clip with
       its label. Its counts are made either way. */
    #box(id) { const b = this.#all().find((x) => x.id === id); if (!b) throw new Refusal(404, 'No such voice box.'); return b; }
    #learning() { if (!this.#learn) throw new Refusal(501, 'This server keeps no wake clips.'); return this.#learn; }
    wakeMode(id, mode) {
        if (!['normal', 'learn'].includes(mode)) throw new Refusal(400, 'A mode: normal or learn.');
        this.#change(id, { wake: mode });
        return this.wakeStats(id);
    }
    wakeStats(id) { const b = this.#box(id); return { ...this.#learning().stats(id, b.wake ?? 'normal'), cutoff: this.#cutoff(b), wakeModel: b.model ?? null, modelProblem: b.modelProblem ?? null }; }
    #cutoff(b) { return cutoffOf(b.cutoff) ?? WIRE.firmwareCutoff; }
    wakeErase(id) { const b = this.#box(id); const n = this.#learning().erase(id); this.#log(`voice box ${b.name}: ${n} wake clip(s) erased`); return this.wakeStats(id); }
    /* "Improve now": the threshold tuned at once; nothing better, the trainer (phase 2) is asked. */
    wakeImprove(id) {
        const b = this.#box(id);
        const tuning = this.wakeTune(id, 'asked');
        if (tuning.better) return { queued: false, at: tuning.at, tuning };
        const at = this.#learning().improve(id); this.#log(`voice box ${b.name}: a better wake word asked`);
        return { queued: true, at, tuning };
    }
    /* THRESHOLD TUNING (wakelearn.mjs, tuneCutoff): a better cutoff found is sent to the box (wake.cutoff);
       once it confirms (its ack, or its hello showing it), said in its conversation. Not connected: sent at
       its next hello. */
    wakeTune(id, why = 'asked') {
        const b = this.#box(id);
        const r = this.#learning().tune(id, this.#cutoff(b));
        const t = this.#learn.tuned(id, { ...r, why, state: r.better ? 'sent' : 'none' });
        this.#log(`voice box ${b.name}: wake threshold tuning (${why}): ${r.better ? `${r.from} -> ${r.to}` : r.reason}`);
        if (r.better) this.#sendCutoff(id, r.to);
        return t;
    }
    #sendCutoff(id, value) {
        if (!this.#links.get(id)?.tunable) return;   /* not connected, or a firmware without wake.cutoff (its hello says none) */
        this.command(id, { t: WIRE.cutoff, value }).then(
            (a) => { if (a?.ok === false) this.#tuneState(id, 'refused'); else void this.#cutoffSet(id, value); },
            () => { /* no answer: sent again at its next hello */ });
    }
    #tuneState(id, state) { const t = this.#learn?.tuning(id); if (t) this.#learn.tuned(id, { ...t, state }); }
    /* The box holds `value` (its ack, or its hello): kept; a tuning sent for it is said, once. */
    async #cutoffSet(id, value) {
        let b; try { b = this.#box(id); } catch { return null; }
        if (b.cutoff !== value) this.#change(id, { cutoff: value });
        const t = this.#learn?.tuning(id);
        if (!t || t.state !== 'sent' || t.to !== value) return null;
        this.#learn.tuned(id, { ...t, state: 'applied', appliedAt: new Date(this.#now()).toISOString() });
        const fr = /^fr/.test(b.lang ?? '');
        const n = (v, d = 1) => String(Math.round(Number(v) * 10 ** d) / 10 ** d).replace('.', fr ? ',' : '.');
        const c = (v) => Number(v).toFixed(2).replace('.', fr ? ',' : '.');
        const text = fr
            ? `Mot d'éveil réglé : seuil ${c(t.from)} → ${c(t.to)} (faux réveils ${n(t.falsePerDayBefore)} → ${n(t.falsePerDayAfter)} par jour sur tes ${t.clips} extraits ; appels manqués ${t.missedBefore} → ${t.missedAfter}).`
            : `Wake word tuned: threshold ${c(t.from)} → ${c(t.to)} (false wakes ${n(t.falsePerDayBefore)} → ${n(t.falsePerDayAfter)} a day on your ${t.clips} clips; missed calls ${t.missedBefore} → ${t.missedAfter}).`;
        this.#log(`voice box ${b.name}: wake threshold now ${value}`);
        try { await this.#say(b.conversation, text, { id: b.id, name: b.name, ...(b.place ? { place: b.place } : {}) }); } catch (error) { this.#log(`voice box ${b.name}: the tuning not said (${error.message})`); }
        return text;
    }
    /* WEEKLY (Sunday from 03:00, the box's own time): each learning box tuned once a week. Called often. */
    wakeWeekly() {
        const now = this.#now(); const ran = [];
        for (const b of this.#all()) {
            if (b.wake !== 'learn' || !this.#learn) continue;
            const local = new Date(now + offsetOf(b.zone, now) * 60_000);
            if (local.getUTCDay() !== 0 || local.getUTCHours() < 3) continue;
            if (now - (Date.parse(b.wakeWeeklyAt ?? '') || 0) < 6 * 86_400_000) continue;
            this.#change(b.id, { wakeWeeklyAt: new Date(now).toISOString() });
            try { ran.push(this.wakeTune(b.id, 'weekly')); } catch (error) { this.#log(`voice box ${b.name}: weekly tuning failed (${error.message})`); }
        }
        return ran;
    }
    /* Phase 2's trainer put a better model on the box: kept, and said in its conversation in its name. */
    async modelInstalled(id, { before, after }) {
        const b = this.#box(id);
        const m = this.#learning().installed(id, { before, after });
        const { kept } = this.#learn.stats(id, b.wake);
        const n = (v) => String(Math.round(Number(v) * 10) / 10).replace('.', /^fr/.test(b.lang ?? '') ? ',' : '.');
        const text = /^fr/.test(b.lang ?? '')
            ? `Nouveau mot d'éveil installé (faux réveils ${n(before)} \u2192 ${n(after)} par jour sur tes ${kept} extraits).`
            : `New wake word installed (false wakes ${n(before)} \u2192 ${n(after)} a day on your ${kept} clips).`;
        this.#log(`voice box ${b.name}: new wake word installed`);
        try { await this.#say(b.conversation, text, { id: b.id, name: b.name, ...(b.place ? { place: b.place } : {}) }); } catch (error) { this.#log(`voice box ${b.name}: the new wake word not said (${error.message})`); }
        return { ...m, text };
    }

    /* A conversation removed or renamed: its boxes follow, or are left without one. */
    /* Its conversation archived or deleted: a box pointing at it waits to be moved to another (never handed to a new
       conversation that takes the name). */
    detachConversation(name) { for (const b of this.#all()) if (b.conversation === name) this.#change(b.id, { conversation: null }); }
    conversationRenamed(from, to) { for (const b of this.#all()) if (b.conversation === from) this.#change(b.id, { conversation: to }); }

    #change(id, changes) {
        const list = this.#all();
        const i = list.findIndex((b) => b.id === id);
        if (i < 0) throw new Refusal(404, 'No such voice box.');
        list[i] = { ...list[i], ...changes };
        this.#save(list);
    }

    /* ITS WI-FI NETWORKS (#673): read from the box when it is online, and kept (names and states, never a password),
       so that its page shows them while it is offline -- with when they were read. */
    async wifiKnown(id) {
        const b = this.#all().find((x) => x.id === id);
        if (!b) throw new Refusal(404, 'No such voice box.');
        if (!this.#links.has(id)) return { known: b.wifi?.known ?? [], current: '', at: b.wifi?.at ?? null, offline: true, networks: (b.wifi?.known ?? []).map((k) => k.ssid) };
        const r = await this.command(id, { t: 'wifi.list' });
        const known = knownOf(r);
        const at = new Date(this.#now()).toISOString();
        /* Written when it changed, or its date is over an hour old: a page read often does not rewrite the file. */
        const same = JSON.stringify(b.wifi?.known ?? null) === JSON.stringify(known);
        if (!same || !b.wifi?.at || this.#now() - Date.parse(b.wifi.at) > 3_600_000) this.#change(id, { wifi: { known, at } });
        return { known, current: String(r?.current ?? ''), at, offline: false, networks: known.map((k) => k.ssid) };
    }
    /* A network kept for later (wifi.add), not tried now: checked first as the box checks it; a box too old for it is
       told nothing (409, `update`). Answers the one it dropped to make room, and its list read again. */
    async wifiAdd(id, ssid, password) {
        const b = this.#all().find((x) => x.id === id);
        if (!b) throw new Refusal(404, 'No such voice box.');
        const name = String(ssid ?? ''); const pass = String(password ?? '');
        const bad = wifiProblem(name, pass);
        if (bad) throw new Refusal(400, bad === 'ssid' ? 'A Wi-Fi name has 1 to 32 characters.' : 'A Wi-Fi password has 8 to 63 characters (none for an open network).');
        if (!this.#links.has(id)) throw new Refusal(409, 'This voice box is not connected.');
        if (!canAddWifi(b.firmware)) throw Object.assign(new Refusal(409, `Update the voice box first (${WIFI_ADD_FROM}): it cannot keep a Wi-Fi for later.`), { update: true });
        const a = await this.command(id, { t: 'wifi.add', ssid: name, password: pass });
        if (a?.ok === false) throw new Refusal(502, `The voice box said: ${a.detail ?? 'no'}.`);
        const read = await this.wifiKnown(id).catch(() => null);
        return { ok: true, replaced: a?.replaced ? String(a.replaced) : '', ...(read ?? {}) };
    }
    /* Forgotten by the box: gone from the list kept here too. */
    async wifiForget(id, ssid) {
        const name = String(ssid ?? '').slice(0, 32);
        const a = await this.command(id, { t: 'wifi.forget', ssid: name });
        if (a?.ok !== false) { const b = this.#all().find((x) => x.id === id); if (b?.wifi) this.#change(id, { wifi: { ...b.wifi, known: b.wifi.known.filter((k) => k.ssid !== name) } }); }
        return a;
    }

    /* THE IMAGE A NEW BOX IS PROGRAMMED WITH, by cable from the page (#673, "Programmer le boitier"): a merged image
       (written at 0x0) this server keeps, or null. */
    flashImage(program = '') { return this.flashAbout(program)?.bytes ?? null; }
    /* ... with what is known of it: { bytes, version, name, source } (the program of the list it comes from), a bare Buffer when only bytes are kept. */
    flashAbout(program = '') {
        try {
            const g = this.#flashImage(program); const bytes = Buffer.isBuffer(g) ? g : g?.bytes;
            if (!bytes?.length) return null;
            return Buffer.isBuffer(g) ? { bytes } : { bytes, version: String(g.version ?? '').slice(0, 20), name: String(g.name ?? '').slice(0, 40), source: String(g.source ?? '').slice(0, 40) };
        } catch { return null; }
    }

    /* ITS LOG (#707): the lines the box sent, kept in memory only. `refresh`: asked of the box first (it answers with `log`
       messages, then an ack); a box too old, or silent, leaves what was received before. */
    async journal(id, { refresh = false } = {}) {
        if (!this.#all().some((b) => b.id === id)) throw new Refusal(404, 'No such voice box.');
        let asked = false;
        if (refresh && this.#links.has(id)) {
            try { const a = await this.command(id, { t: 'log' }, 10_000); asked = a?.ok !== false; } catch { asked = false; }
        }
        return { ...this.#journals.read(id), online: this.#links.has(id), asked };
    }

    /* A command to a box (led, volume, wifi.scan, wifi.join, alert, reboot): resolves with its answer. */
    command(id, message, timeoutMs = 30_000) {
        const link = this.#links.get(id);
        if (!link) return Promise.reject(new Refusal(409, 'This voice box is not connected.'));
        const ask = randomUUID();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { link.waiting.delete(ask); reject(new Refusal(504, 'The voice box did not answer.')); }, timeoutMs);
            timer.unref?.();
            link.waiting.set(ask, (answer) => { clearTimeout(timer); resolve(answer); });
            link.send({ ...message, id: ask });
        });
    }

    /* The tool said or asked something in a conversation: said aloud only by the boxes it is
       addressed to (`to`: box ids, #215). Anything else stays in the thread, silent -- a box
       read a whole technical message aloud once (31-10), which nobody wants. */
    /* WHILE THE ANSWER IS THOUGHT (01-11): no long silence after a sentence. A short "hmm" if nothing has
       come after a little while, then a word that it takes longer; whatever the assistant says first (an answer,
       what it is doing) ends the wait. A longer question (many words) is told sooner that it takes a moment. */
    #waitFor(link, text = '') {
        clearTimeout(link.thinkingA); clearTimeout(link.thinkingB);
        const said = link.heardAt;
        const still = () => link.heardAt === said && !((link.answeredAt ?? 0) >= said);
        const long = String(text).length > 160;   /* a long question: told sooner that it takes a moment */
        const say = async (words) => { if (!still() || link.recording || this.#streams.has(link.box().id)) return; try { link.play(await this.#speak(words, this.#how(link.box()))); } catch { /* the light says it */ } };
        /* Made at once, used if the answer is still not there: a reaction to THIS sentence, in its language. */
        let made = null;
        this.#react(text).then((t) => { made = t; }).catch(() => {});
        link.thinkingA = setTimeout(() => { if (made) void say(made); }, THINKING_AFTER_MS);
        /* One word of waiting, not two (02-11: "je regarde, un instant" again and again). */
        link.thinkingA.unref?.();
    }

    async agentSaid(conversation, text, to = null, { doing = false, asked = false } = {}) {
        /* What it is doing is written for a screen ("Tache de fond : beta 0.2.113…"): read aloud, it was words
           from nowhere (31-10). Aloud, only a short plain one; otherwise a word that it is at work. */
        const plain = forSpeech(text);
        /* 02-11: not even "Je regarde, un instant" in its place -- said each time the agent wrote what it does, it
           came back again and again. A long or technical one is not said at all. */
        /* Sent to a box on purpose (03-11: "dis au plus tot ce que tu vas faire"): said as it is written. */
        const aimed = doing && Array.isArray(to) && to.length > 0;
        const words = doing && !aimed && (plain.length > 70 || /[\d:;/()[\]→=_]/.test(plain)) ? '' : plain;
        if (!words) return;
        let boxes;
        if (aimed) boxes = [...this.#links.values()].filter((l) => l.box().conversation === conversation && to.includes(l.box().id));
        else if (doing) {
            /* "I'm looking in the calendar": once per sentence heard, on the box that heard it, within two minutes. */
            /* 02-11: what it really does, in its words ("je regarde dans ton agenda"); never a stock phrase. */
            boxes = [...this.#links.values()].filter((l) => l.box().conversation === conversation && l.heardAt && !l.doingSaid && this.#now() - l.heardAt < DOING_WITHIN_MS);
            for (const l of boxes) l.doingSaid = true;
        } else {
            if (!Array.isArray(to) || to.length === 0) return;
            boxes = [...this.#links.values()].filter((l) => l.box().conversation === conversation && to.includes(l.box().id));
        }
        if (boxes.length === 0) return;
        /* A question: the box listens again right after, no wake word needed. So does a box in CONVERSATION:
           asked for ("mode conversation") -- never by itself any more (01-11);
           it ends when nobody answers, or on "fin de la conversation". */
        /* Only a question asked on purpose (parley ask) opens listening; one that merely ends in "?" does not
           any more (01-11: each follow-up listen took in the room and came back as invented words). */
        const question = !doing && asked;
        for (const l of boxes) { l.answeredAt = this.#now(); clearTimeout(l.thinkingA); clearTimeout(l.thinkingB); }
        for (const l of boxes) {
            /* An answer -- to a sentence heard within a minute -- may open the conversation; something said
               of itself (a news item, a reminder) does not: the box listened after it for nothing (31-10). */
            const answering = l.heardAt && this.#now() - l.heardAt < ANSWER_WITHIN_MS;
            const chatting = !doing && answering && this.#chatting(l);
            const opening = chatting && !l.chat;
            if (chatting && !l.chat) l.send({ t: 'chat', on: true });
            if (chatting) l.chat = true;
            /* SENTENCE BY SENTENCE: the first is said while the next ones are made -- the answer starts sooner
               (31-10: a few seconds of silence before each answer). The box queues them, one after the other. */
            const parts = sentencesOf(opening ? `On discute. ${words}` : words);
            /* What it says, part by part, timed: where it was when its word or its button cuts it (17-12). */
            if (!l.saying?.length || this.#now() > l.saying.at(-1).end) l.saying = [];
            let next = this.#speak(parts[0], this.#how(l.box()));
            for (const [i, part] of parts.entries()) {
                let pcm;
                try { pcm = await next; } catch (error) { this.#log(`voice box: no voice for the answer (${error.message})`); l.send({ t: 'cue', name: 'error' }); break; }
                if (i + 1 < parts.length) { next = this.#speak(parts[i + 1], this.#how(l.box())); next.catch(() => {}); }
                /* Listened after only when what it says calls for an answer (03-11: "en fonction de la reponse"): the
                   agent says so by asking (parley ask), not the box by guessing. */
                l.play(pcm, i + 1 === parts.length && (question || chatting) ? 'listen' : null);
                l.saying = queued(l.saying, part, pcm.length / PCM_BYTES_MS, this.#now());
            }
        }
    }
    /* Only when asked ("mode conversation"): opened by itself after two sentences, it stayed listening and
       took in the room's talk -- the circle kept lit, stray words sent (01-11). */
    #chatting(link) {
        return Boolean(link.chat);
    }

    /* A box connected with its key: speaks protocol v1 on `socket` (a ws WebSocket). */
    accept(socket, box) {
        this.#links.get(box.id)?.socket.close(4000, 'replaced');
        const send = (o) => { if (socket.readyState === 1) socket.send(JSON.stringify(o)); };
        const link = {
            socket, send, waiting: new Map(), heardAt: 0, muted: null, volume: null,
            box: () => this.#all().find((b) => b.id === box.id) ?? box,
            play: (pcm, then = null) => {
                pcm = levelled(pcm.subarray(0, pcm.length & ~1));   /* whole samples only (an odd byte shifts every sample after it), at the voice's level */
                /* Something is playing (a radio): the words go over it, the radio lowered meanwhile (the mixer, listen()). */
                const playing = this.#streams.get(box.id);
                if (playing) { playing.over.push(pcm); return; }
                send({ t: 'speak.start', rate: 16_000 });
                for (let at = 0; at < pcm.length; at += 640) if (socket.readyState === 1) socket.send(pcm.subarray(at, at + 640));
                send({ t: 'speak.end', ...(then ? { then } : {}) });
            },
        };
        this.#links.set(box.id, link);
        this.#log(`voice box ${box.name}: connected`);
        let sentence = null; let size = 0;
        const seen = () => { try { this.#change(box.id, { seenAt: new Date(this.#now()).toISOString() }); } catch { /* withdrawn meanwhile */ } };
        seen();
        socket.on('message', (data, binary) => {
            if (binary) {
                if (link.recording) {
                    const r = link.recording;
                    if (r.bytes + data.length > RECORD_MAX_BYTES) { if (!r.full) { r.full = true; send({ t: 'record', on: false }); } return; }
                    r.out.write(data); r.bytes += data.length;
                    return;
                }
                /* The wake word's own 1.6 s (wake.clip): kept apart, heard again before the word is trusted. */
                if (link.clip) { if (link.clip.bytes < CLIP_MAX_BYTES) { link.clip.parts.push(Buffer.from(data)); link.clip.bytes += data.length; } return; }
                if (link.near) { if (link.near.bytes < CLIP_MAX_BYTES) { link.near.parts.push(Buffer.from(data)); link.near.bytes += data.length; } return; }
                if (!sentence || link.muted) return;
                size += data.length;
                if (size <= SENTENCE_MAX) sentence.push(Buffer.from(data));
                return;
            }
            let m;
            try { m = JSON.parse(String(data)); } catch { return; }
            if (!m || typeof m !== 'object') return;
            if (m.t === 'ping') { send({ t: 'pong' }); return; }
            if (m.t === 'log') { this.#journals.add(box.id, m.lines); return; }   /* its log (#707): in memory, never on disk */
            if (m.t === 'hello' && typeof m.problem === 'string' && m.problem) this.#log(`voice box ${box.name}: back online after ${Number(m.tries) || '?'} tries; it had: ${m.problem.slice(0, 160)}`);
            if (m.t === 'hello') {
                /* Its volume, as set here: given at each connection (a box keeps its own, softer, otherwise). */
                const wanted = this.#volumeNow(link.box());
                if (m.volume !== wanted) { send({ t: 'volume', id: randomUUID(), level: wanted }); m.volume = wanted; }
            }
            if (m.t === 'hello') send({ t: 'clock', offset: offsetOf(link.box().zone, this.#now()) });
            if (m.t === 'ping' && this.#now() - (link.clockAt ?? 0) > 3_600_000) { link.clockAt = this.#now(); send({ t: 'clock', offset: offsetOf(link.box().zone, this.#now()) }); }
            if (m.t === 'hello') {
                /* Its threshold and model (0.1.49): a tuning it holds is confirmed; one it missed, sent again. */
                const cut = cutoffOf(m.cutoff); link.tunable = cut !== null;
                const model = typeof m.model === 'string' ? m.model.slice(0, 40) : null;
                const modelProblem = typeof m.model_problem === 'string' && m.model_problem ? m.model_problem.slice(0, 160) : null;
                const was = link.box();
                if (model !== (was.model ?? null) || modelProblem !== (was.modelProblem ?? null)) this.#change(box.id, { model, modelProblem });
                if (modelProblem) this.#log(`voice box ${box.name}: its wake model: ${modelProblem}`);
                const t = this.#learn?.tuning(box.id);
                if (cut !== null) void this.#cutoffSet(box.id, cut);
                else if (was.cutoff != null) this.#change(box.id, { cutoff: null });   /* an older firmware: 0.94, built in */
                if (t?.state === 'sent' && t.to !== cut) this.#sendCutoff(box.id, t.to);
                this.#wordArrived(link, cut);
            }
            if (m.t === 'hello') {
                link.muted = m.muted === true; link.volume = Number.isFinite(m.volume) ? m.volume : null;
                /* Its program (0.1.54-next.6): on trial or valid; why the last trial went back (once) -- kept while it stays on that older program. */
                const firmware = String(m.firmware ?? '').slice(0, 20);
                const state = ['trial', 'valid'].includes(m.firmware_state) ? m.firmware_state : null;
                const said = typeof m.rollback === 'string' && m.rollback ? m.rollback.slice(0, 200) : '';
                const was = link.box();
                const rollback = said ? { version: said.split(':')[0].trim().slice(0, 20), why: said.includes(':') ? said.slice(said.indexOf(':') + 1).trim() : '', on: firmware }
                    : (was.rollback && was.rollback.on === firmware ? was.rollback : null);
                if (said) this.#log(`voice box ${box.name}: back to its old program (${said})`);
                this.#change(box.id, { firmware, firmwareState: state, rollback });
                seen(); this.offerAuto(box.id); return;
            }
            if (m.t === 'firmware' && m.state === 'valid') { this.#change(box.id, { firmware: String(m.version ?? link.box().firmware ?? '').slice(0, 20), firmwareState: 'valid' }); return; }
            if (m.t === 'record.start' && this.#recordDir) {
                mkdirSync(this.#recordDir, { recursive: true });
                const file = `${this.#recordDir}/${box.id}-${this.#now()}.pcm`;
                link.recording = { file, out: createWriteStream(file), bytes: 0, at: this.#now() };
                this.#log(`voice box ${box.name}: recording`);
                return;
            }
            if (m.t === 'record.end' && link.recording) {
                const r = link.recording; link.recording = null;
                r.out.end(() => { void this.#recorded(link, r); });
                return;
            }
            if (m.t === WIRE.clip && m.edge === 'start') { link.clip = { parts: [], bytes: 0, score: scoreOf(m.score) };   /* none (before 0.1.49): unknown, left out of tuning */ return; }
            if (m.t === WIRE.clip && m.edge === 'end' && link.clip) { const { parts, score } = link.clip; link.clip = null; link.clipPcm = Buffer.concat(parts); link.clipScore = score; link.wakeCheck = this.#checkWake(link, link.clipPcm, { score }); return; }
            if (m.t === WIRE.near && m.edge === 'start') { link.near = { parts: [], bytes: 0, score: scoreOf(m.score) }; return; }
            if (m.t === WIRE.near && m.edge === 'end' && link.near) { const { parts, score } = link.near; link.near = null; void this.#checkNear(link, Buffer.concat(parts), score); return; }
            if (m.t === 'event' && m.name === 'wake.own') { this.#log(`voice box ${box.name}: heard its own voice say the wake word, ignored`); return; }
            if (m.t === 'event' && m.name === 'noise.dropped') { this.#log(`voice box ${box.name}: a sound near full scale was cut by its noise guard`); return; }
            /* The box listens for a sentence while this side still records: the two disagree (a reconnection, a
               lost record.end). The recording is closed here, or the sentence would go into it and arrive empty. */
            if (m.t === 'listen.start' && link.recording) {
                const r = link.recording; link.recording = null;
                this.#log(`voice box ${box.name}: a sentence while recording here, the recording closed`);
                r.out.end(() => { void this.#recorded(link, r); });
            }
            if (m.t === 'listen.start') { link.listening = true; link.listenedAt = this.#now(); link.startScore = scoreOf(m.score); link.clipPcm = null; link.clipScore = null; }
            /* ITS ANSWER CUT SHORT by its word or its button (17-12): the sentence it was saying goes with what is said next. */
            if (m.t === 'listen.start') { link.cutAfter = m.cut === 'its own speech' && ['wake', 'button'].includes(String(m.reason)) ? { after: cutAfter(link.saying, this.#now()) } : null; link.saying = []; }
            if (m.t === 'listen.start') { link.why = whyOf(m); link.wakeCheck = null; link.voice = NaN; link.endReason = ''; link.startReason = String(m.reason ?? ''); link.clipSeen = false; }   /* its clip, if any, comes after listen.start: an older check never carries over */
            if (m.t === 'listen.start') { if (this.stop(box.id)) this.#log(`voice box ${box.name}: stopped playing, someone speaks`); sentence = []; size = 0; return; }
            if (m.t === 'listen.end') { link.listening = false; link.listenedAt = this.#now(); }
            /* A COLLECT SESSION (boxcollect.mjs): nothing goes to the conversation, nothing is answered; kept. */
            if (m.t === 'listen.end' && sentence && this.#collect?.on(box.id)) {
                const pcm = Buffer.concat(sentence); sentence = null;
                link.endReason = String(m.reason ?? ''); link.voice = Number(m.ep?.voice);
                void this.#collected(link, pcm);
                return;
            }
            if (m.t === 'listen.end' && sentence && m.reason === 'nobody') {
                /* Listened again, nobody spoke: a conversation ends there, in silence. */
                sentence = null;
                if (this.#tested(link, 'nothing')) { link.send({ t: 'cue', name: 'done' }); return; }
                if (link.chat) { this.#log(`voice box ${box.name}: conversation ended, nobody answered`); link.send({ t: 'chat', on: false }); }
                link.chat = false; link.recent = [];
                link.send({ t: 'cue', name: 'done' });
                return;
            }
            /* How this sentence ended, said with or without its measures (a radio cut at the length limit may have none). */
            if (m.t === 'listen.end') link.endReason = String(m.reason ?? '');
            if (m.t === 'listen.end' && m.ep) {
                const end = endOf(m.ep, m.reason ?? '');
                link.why = `${link.why ? `${link.why} · ` : ''}${end}`;
                link.voice = Number(m.ep.voice);
                this.#log(`voice box ${box.name}: ${end}`);
            }
            if (m.t === 'listen.end' && sentence) {
                const pcm = Buffer.concat(sentence);
                sentence = null;
                /* RADIO OR TV IN A CONVERSATION (03-11): a "sentence" that never stopped (cut by its length) is not
                   talk to it -- asked once "Tu me parles ?"; a second one ends the conversation. Nothing sent. */
                if (link.chat && m.reason === 'timeout') {
                    if (link.chatDoubt) { link.chat = false; link.chatDoubt = false; link.recent = []; link.send({ t: 'chat', on: false }); this.#log(`voice box ${box.name}: conversation ended, the room talks`); link.send({ t: 'cue', name: 'done' }); return; }
                    link.chatDoubt = true;
                    void (async () => { try { link.play(await this.#speak('Tu me parles ?', this.#how(link.box())), 'listen'); } catch { link.send({ t: 'cue', name: 'done' }); } })();
                    return;
                }
                link.chatDoubt = false;
                void this.#heard(link, pcm);
                return;
            }
            if (m.t === 'event') {
                if (m.name === 'mute.on') link.muted = true;
                if (m.name === 'mute.off') link.muted = false;
                return;
            }
            /* An answer to a command waiting for it (`command`): its ack, a Wi-Fi scan, a TV search or a TV shown. */
            if (['ack', 'wifi.scan.result', 'cast.found', 'cast.done', 'cast.failed'].includes(m.t) && typeof m.id === 'string') { link.waiting.get(m.id)?.(m); link.waiting.delete(m.id); }
        });
        socket.on('close', () => { if (link.recording) { const r = link.recording; link.recording = null; r.out.end(() => { void this.#recorded(link, r); }); }
            if (this.#links.get(box.id) === link) { this.stop(box.id); this.#links.delete(box.id); this.#log(`voice box ${box.name}: disconnected`); } });
        socket.on('error', () => {});
    }

    /* A recording ended: transcribed in parts of five minutes (cut at a quiet moment), who speaks noted when the
       engine tells voices apart; the text kept beside the conversation, and said there in a short line, so its
       assistant writes what was asked of it. The sound itself is not kept. */
    async #recorded(link, r) {
        const box = link.box();
        const minutes = Math.round(r.bytes / 32_000 / 60);
        this.#log(`voice box ${box.name}: recording ended, ${minutes} min, transcribing`);
        try { if (link.socket.readyState === 1) link.play(await this.#speak(`Enregistrement terminé, ${minutes} minute${minutes > 1 ? 's' : ''}. Je transcris, je te dis quand c'est prêt.`, this.#how(box))); } catch { /* the light says it */ }
        let pcm;
        try { pcm = readFileSync(r.file); } catch (error) { this.#log(`voice box ${box.name}: the recording cannot be read (${error.message})`); return; }
        const lines = []; let offset = 0; let failed = 0;
        const pieces = piecesOf(pcm, { least: 270, most: 300 });
        for (const [i, piece] of pieces.entries()) {
            try {
                const parts = await this.#parts(wavOf(piece));
                for (const p of parts) lines.push(`[${mmss(offset + p.start)}]${p.speaker === null ? '' : ` Voix ${p.speaker + 1}${pieces.length > 1 ? ` (partie ${i + 1})` : ''}`} : ${p.text}`);
            } catch (error) { failed++; lines.push(`[${mmss(offset)}] (cette partie n'a pas pu être transcrite : ${error.message})`); }
            offset += piece.length / 32_000;
        }
        rmSync(r.file, { force: true });
        const stamp = new Date(r.at).toISOString().slice(0, 16).replace(/[-:T]/g, '');
        const head = `Enregistrement du boîtier ${box.name}${box.place ? ` (${box.place})` : ''}, ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')} UTC, ${minutes} min.\nLes voix sont numérotées par partie de 5 minutes : une même personne peut changer de numéro d'une partie à l'autre.\n\n`;
        let path = null;
        try { path = this.#keep?.(box.conversation, `enregistrement-${stamp}.txt`, head + lines.join('\n')) ?? null; } catch (error) { this.#log(`voice box ${box.name}: the transcript cannot be kept (${error.message})`); }
        this.#log(`voice box ${box.name}: recording transcribed (${lines.length} lines${failed ? `, ${failed} part(s) failed` : ''})`);
        const note = path ? `Enregistrement de ${minutes} min terminé et transcrit (qui parle, minute par minute) : ${path}. Fais-en ce que la personne demande ; sinon un compte rendu court : sujets, décisions, choses à faire.` : `Enregistrement de ${minutes} min terminé, mais la transcription n'a pas pu être rangée.`;
        try { await this.#say(box.conversation, note, { id: box.id, name: box.name, ...(box.place ? { place: box.place } : {}) }); } catch (error) { this.#log(`voice box ${box.name}: the recording's line not said (${error.message})`); }
    }

    /* Each step said in the server's log, never what was said: its length only. */
    /* The 1.6 s before the sentence, heard again: is the wake word in it? Its words, and whether it reads as the word. */
    async #checkWake(link, pcm, { score = null, near = false } = {}) {
        if (pcm.length < 8_000) return null;
        const { heard, ok } = await heardAgain(this.#hear, wavOf(pcm), link.box().lang, link.box().word);
        /* Counted, and kept when the box learns (the clip only: never the sentence), with the box's score. */
        const box = link.box();
        /* Not during a collect session: a radio asked for on purpose would count as the room's false wakes (tuning). */
        if (!this.#collect?.on(box.id)) try { this.#learn?.checked(box.id, pcm, ok, { keep: box.wake === 'learn', heard, score, near }); } catch (error) { this.#log(`voice box ${box.name}: wake clip not kept (${error.message})`); }
        return { heard, ok };
    }
    /* A NEAR MISS (wake.near): checked the same way, only when the box learns; one at a time; nothing said. */
    async #checkNear(link, pcm, score) {
        if (link.box().wake !== 'learn' || link.nearBusy) return;
        link.nearBusy = true;
        try { await this.#checkWake(link, pcm, { score, near: true }); } catch { /* not heard: not kept */ } finally { link.nearBusy = false; }
    }
    async #heard(link, pcm) {
        const box0 = link.box();
        const seconds = (pcm.length / 32_000).toFixed(1);
        if (pcm.length < 16_000) { this.#log(`voice box ${box0.name}: ${seconds} s heard, too short for a sentence`); this.#tested(link, 'nothing'); link.send({ t: 'cue', name: 'done' }); return; }   /* under half a second: a press, not a sentence */
        link.send({ t: 'cue', name: 'thinking' });
        /* Its sound, kept beside its conversation (the ten last, a week): its assistant can listen to what the box
           really sent when the dictation goes wrong (02-11: "regarde la qualite de l'audio arrivant"). */
        try { this.#keep?.(box0.conversation, 'phrase-boitier.wav', wavOf(pcm)); } catch { /* its chat may be off */ }
        let text;
        /* A sentence that goes nowhere is said so, in words, rather than with a beep nobody can read (31-10). */
        const lost = async (words) => {
            try { link.play(await this.#speak(words, this.#how(link.box()))); } catch { link.send({ t: 'cue', name: 'error' }); }   /* not listened after: a loop of "pardon" on room noise (01-11) */
        };
        try {
            const said = [];
            /* The dictation fails now and then (the network, the engine): tried again by itself, twice, before
               anything is said to the person -- who should not have to repeat (31-10). */
            const hear = async (wav) => {
                for (let attempt = 0; ; attempt++) {
                    try { return await this.#hear(wav, box0.lang, this.#hearHow(box0)); } catch (error) {
                        if (attempt >= 2 || error?.status === 413 || error?.status === 400) throw error;
                        this.#log(`voice box ${box0.name}: dictation failed (${error.message}), tried again`);
                        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
                    }
                }
            };
            /* A part the engine fails on is left out (02-11: "la dictee ne repond pas" said while the rest was
               understood); only when every part fails is it said. */
            let failed = null;
            for (const piece of piecesOf(pcm)) { try { said.push(String(await hear(wavOf(piece)) ?? '').trim()); } catch (error) { failed = error; } }
            if (failed && !said.some(Boolean)) throw failed;
            text = said.filter(Boolean).join(' ');
        } catch (error) { this.#log(`voice box ${box0.name}: ${seconds} s heard, dictation failed (${error.message})`); try { this.#keep?.(box0.conversation, 'dictee-echec.txt', `${new Date(this.#now()).toISOString()} ${seconds} s: ${error.message}\n`); } catch { /* its chat may be off */ } if (this.#tested(link, 'failed', error.message)) { link.send({ t: 'cue', name: 'error' }); return; } await lost('Pardon, la dictée ne répond pas. Tu peux répéter ?'); return; }
        if (link.testing?.state === 'listening' && this.#now() <= link.testing.until) {
            this.#tested(link, text ? 'heard' : 'nothing', text);
            this.#log(`voice box ${box0.name}: microphone test, ${seconds} s heard`);
            link.send({ t: 'cue', name: 'done' });
            return;
        }
        if (!text) { this.#log(`voice box ${box0.name}: ${seconds} s heard, nothing recognised (${soundOf(pcm)})`); await lost("Pardon, je n'ai rien compris. Tu peux répéter ?"); return; }
        const box = link.box();
        /* The wake word heard again (wake.clip): said beside the message; not heard, dropped in silence (WAKE_DROP, on
           since 21-11, #396), one discreet line in the thread. */
        const check = link.wakeCheck ? await link.wakeCheck.catch(() => null) : null; link.wakeCheck = null;
        /* WOKEN BY THE WORD, BUT NO CLIP TO CHECK IT (06-11: "ce ne sera pas au niveau de fond", voice 195, passed): as a
           clip with no word in it -- dropped only when faint too; a firm voice, a button, a knock still go. */
        if (!check && link.startReason === 'wake' && dropsWake(false, link.voice, link.endReason, '')) {
            if (Number.isFinite(link.voice) && link.voice > 0 && link.voice < WAKE_FAINT) {
                link.send({ t: 'cue', name: 'done' });
                this.#log(`voice box ${box.name}: wake ignored (no wake clip to check, faint voice ${Math.round(link.voice)})`);
                try { this.#note?.(box.conversation, { kind: 'box-wake-ignored', text: `Wake ignored on ${box.name}: no wake word to check, faint voice`, topic: 'Voice box', tone: 'info' }); } catch { /* the log has it */ }
                return;
            }
        }
        if (check) {
            /* First in the line: Parley keeps 120 characters of `why`, and the end stats after it can pass that. */
            link.why = `mot ${check.ok ? '\u2713' : '\u2717'} « ${check.heard.slice(0, 30)} »${link.why ? ` · ${link.why}` : ''}`;
            this.#log(`voice box ${box.name}: wake word heard again: ${check.ok ? 'yes' : 'NO'} (« ${check.heard.slice(0, 40)} »)`);
            /* 07-11: "heard by its sound only + faint voice = dropped" was taken back -- replayed on the logs it would have
               lost 3 real whispered calls (05-11); the owner's rule stands: never lose a real call. */
            if (dropsWake(check.ok, link.voice, link.endReason, check.heard)) {
                link.send({ t: 'cue', name: 'done' });
                this.#log(`voice box ${box.name}: wake ignored (word not heard again, ${link.endReason === 'timeout' ? 'a sentence that never ended' : !check.heard.trim() ? 'no word in its clip' : `faint voice ${Math.round(link.voice || 0)}`})`);
                try { this.#note?.(box.conversation, { kind: 'box-wake-ignored', text: `Wake ignored on ${box.name}: « ${check.heard.slice(0, 40)} », ${link.endReason === 'timeout' ? 'a sound that never stopped (radio, TV)' : !check.heard.trim() ? 'no word where the wake word should be' : 'faint voice'}`, topic: 'Voice box', tone: 'info' }); } catch { /* the log has it */ }
                return;
            }
        }
        /* Only a short order starts a recording ("lance l'enregistrement de la reunion"): a sentence that merely
           mentions recording does not (01-11). */
        if (RECORD_BY_VOICE && RECORD_ASKED.test(text) && text.split(/\s+/).length <= 10 && this.#recordDir && this.#parts) {
            this.#log(`voice box ${box.name}: a recording asked`);
            try { link.play(await this.#speak("J'enregistre. Pour arrêter, appuie sur le bouton ou dis le mot d'éveil.", this.#how(link.box()))); } catch { /* no voice: the light says it */ }
            link.send({ t: 'record', on: true });
            return;
        }
        if (link.relay && this.#now() - link.relay < RELAY_WITHIN_MS) {
            link.relay = 0;
            text = `(réponse entendue de l'appareil, pas de la personne) ${text}`;
        }
        const cut = link.cutAfter; link.cutAfter = null;
        try { await this.#say(box.conversation, text, { id: box.id, name: box.name, kind: 'box', ...(box.place ? { place: box.place } : {}), why: `${(link.chat || CHAT_IN.test(text)) && !CHAT_OUT.test(text) ? 'en conversation : réponse courte, parlée · ' : ''}${link.why ? `${link.why} · ` : ''}${soundOf(pcm)}` }, ...(cut ? [{ cut }] : [])); } catch (error) { this.#log(`voice box ${box.name}: ${seconds} s heard and dictated, but not said in ${box.conversation} (${error.message})`); await lost("Pardon, je n'ai pas pu transmettre ta phrase. Tu peux répéter ?"); return; }
        this.#log(`voice box ${box.name}: ${seconds} s heard, said in ${box.conversation}`);
        link.heardAt = this.#now();
        if (WAITING_WORDS) this.#waitFor(link, text);
        link.recent = [...(link.recent ?? []), link.heardAt];
        /* CONVERSATION MODE (03-11, as he set it): in by "on discute" (or "mode conversation"), out by "merci, c'est tout"
           (or "fin de la conversation"), or by nobody speaking after an answer. */
        if (CHAT_IN.test(text) && !link.chat) { link.chat = true; link.send({ t: 'chat', on: true }); }   /* its ring, its chime (0.1.46) */
        if (CHAT_OUT.test(text) && link.chat) { link.chat = false; link.recent = []; link.send({ t: 'chat', on: false }); }
        link.doingSaid = false;
    }

    /* COLLECT (boxcollect.mjs): a listen of the box, kept, never sent on. The box is told "done" at once. After
       it asked the speaker for a station (reason follow), what it heard is the speaker's answer: dictated, logged. */
    async #collected(link, pcm) {
        const box = link.box();
        link.send({ t: 'cue', name: 'done' });
        const reason = link.startReason;
        const clip = link.clipPcm; const score = link.clipScore ?? link.startScore; link.clipPcm = null;
        if (reason === 'follow') {
            link.wakeCheck = null;
            if (pcm.length < 16_000) return;
            try {
                const text = String(await this.#hear(wavOf(pcm.subarray(0, 20 * 32_000)), box.lang, this.#hearHow(box)) ?? '').trim();
                this.#log(`voice box ${box.name}: collect, the speaker answered « ${text.slice(0, 60)} »`);
                this.#collect.answered(box.id, text);
            } catch (error) { this.#log(`voice box ${box.name}: collect, the speaker's answer not dictated (${error.message})`); }
            return;
        }
        const check = link.wakeCheck ? await link.wakeCheck.catch(() => null) : null; link.wakeCheck = null;
        let line = null;
        try { line = this.#collect.keep(box.id, { clip, after: pcm, reason, score, heard: check?.heard ?? null, word: check?.ok ?? null, voice: link.voice, end: link.endReason }); } catch (error) { this.#log(`voice box ${box.name}: collect, not kept (${error.message})`); return; }
        this.#log(line ? `voice box ${box.name}: collect, ${reason} #${line.n} kept (mot ${check ? (check.ok ? '\u2713' : '\u2717') : '?'}, ${link.endReason})` : `voice box ${box.name}: collect, ${reason} not kept (full, or the session ended)`);
    }
    collectStart(id, body) { this.#box(id); return this.#collecting().start(id, body); }
    collectStop(id) {
        this.#box(id);
        const was = this.#collecting().stop(id, 'asked');
        if (was?.radio) this.#stopSay.set(id, this.#now());
        void this.collectTick();
        return this.#collect.state(id);
    }
    collectState(id) { this.#box(id); return this.#collecting().state(id); }
    collectExport(tag, days) { return this.#collecting().exportZip({ tag, days }); }
    #collecting() { if (!this.#collect) throw new Refusal(501, 'This server collects no wake clips.'); return this.#collect; }
    /* Its clock (every half minute, main.mjs): stations asked, the end, "Ok Google, stop" once the box is free. */
    async collectTick() {
        if (!this.#collect) return;
        const tell = async (id, text, listen) => { await this.speakTo(id, text, { listen }); this.#log(`voice box ${id.slice(0, 8)}: collect, said « ${text} »`); };
        for (const id of this.#collect.boxes()) {
            const link = this.#links.get(id);
            const d = this.#collect.due(id, { online: Boolean(link), busy: Boolean(link?.listening) });
            if (!d) continue;
            if (d.end) { const was = this.#collect.stop(id, d.end); if (was?.radio) this.#stopSay.set(id, this.#now()); continue; }
            if (d.warn) { this.#log(`voice box ${id.slice(0, 8)}: collect, ${d.warn}`); continue; }
            try { await tell(id, d.say, true); } catch (error) { this.#log(`voice box ${id.slice(0, 8)}: collect, « ${d.say} » not said (${error.message})`); }
        }
        for (const [id, at] of this.#stopSay) {
            const link = this.#links.get(id);
            if (link && !link.listening) { this.#stopSay.delete(id); try { await tell(id, STOP_PHRASE, false); } catch (error) { this.#log(`voice box ${id.slice(0, 8)}: collect, the speaker not stopped (${error.message})`); } }
            else if (this.#now() - at > 10 * 60_000) { this.#stopSay.delete(id); this.#log(`voice box ${id.slice(0, 8)}: collect, the speaker could not be told to stop (box ${link ? 'busy' : 'offline'})`); }
        }
    }

    /* Wires the box link on an HTTP server: the key in Authorization, else 401. */
    attach(server, WebSocketServer) {
        const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
        server.on('upgrade', (request, socket, head) => {
            const { pathname } = new URL(request.url ?? '/', 'http://local');
            if (pathname !== LINK_PATH) return;
            const key = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
            const box = this.byKey(key);
            if (!box) { socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); return; }
            wss.handleUpgrade(request, socket, head, (ws) => this.accept(ws, box));
        });
        return wss;
    }
}

/* The operator's side, behind the sign-on:
 *   GET  /api/boxes                       the boxes, online or not
 *   GET  /api/boxes/firmware-about        -> {present, size}: the image kept for a cable flash ("Programmer le boitier")
 *   GET  /api/boxes/sources/<id>/boot-image  the picture of the boot button a program brought (png, webp or jpg; 404 when none)
 *   GET  /api/boxes/firmware              the image itself (written at 0x0 by the page), or 404
 *   POST /api/boxes/code                  {conversation, name?, origin?} -> {code, minutes, key?, link?, qr?}
 *   POST /api/boxes/<id>/rename           {name}
 *   POST /api/boxes/<id>/move             {conversation}: one conversation at a time
 *   POST /api/boxes/<id>/place            {place}: where it is (a home), shown with its name
 *   POST /api/boxes/<id>/zone             {zone}: its time zone (IANA), for its clock; the page gives its own
 *   POST /api/boxes/<id>/test-sound       it says a test sentence
 *   POST /api/boxes/<id>/test-mic         it listens once; what it heard stays here, not in the conversation
 *   POST /api/boxes/<id>/test-result      -> {state: listening|heard|nothing|failed|none, text}
 *   POST /api/boxes/<id>/revoke
 *   POST /api/boxes/<id>/volume           {level 0-100, period?: 'day'}: kept and given now (the volume of the hour; 'day': the day volume only)
 *   POST /api/boxes/<id>/voice            {voice?, pace?} (#683): its voice (calm-f, clear-f, calm-m) and pace (normal, slow), per box; it says a short sentence
 *   POST /api/boxes/<id>/test-voice       {voice?, pace?}: a sentence in that voice on the box, nothing kept
 *   POST /api/boxes/<id>/night            {on?, from?, to?, level?}: a softer volume between two hours (HH:MM) of its place
 *   POST /api/boxes/<id>/volume-by        {mode: box|any|never}: when its AI may set the volume (box: only when asked at the box)
 *   POST /api/boxes/<id>/update-mode      {mode: auto|dev}: how its program is updated (#708); dev: no automatic offer, its AI may install one
 *   POST /api/boxes/<id>/language         {lang?, follow?}: its language; follow false: a sentence is heard in it only
 *   POST /api/boxes/<id>/word             {word}: its wake word (wake.model, program 0.1.49 or later); it restarts and says it
 *   POST /api/boxes/<id>/cast-device      {device, on}: a TV or speaker its AI may cast to (a new one arrives on off)
 *   POST /api/boxes/<id>/wifi-scan        -> {networks}
 *   POST /api/boxes/<id>/wifi-join        {ssid, password}: the password goes to the box, and is kept nowhere here;
 *                                          the box ADDS it to the networks it knows (8 at most) and goes to the strongest
 *   POST /api/boxes/<id>/wifi-known       -> {known: [{ssid, state: works|untried|refused}], current, at, offline, networks}:
 *                                          what it knows (never a password); offline, the list read last (at: when; null: never)
 *   POST /api/boxes/<id>/wifi-add         {ssid, password}: kept for later, not tried (0.1.54; older: 409 with update: true)
 *                                          -> {ok, replaced, known, current, at, offline}
 *   POST /api/boxes/<id>/wifi-forget      {ssid}: not the one it uses now
 *   POST /api/boxes/<id>/journal          {refresh?} -> {lines, at, online, asked}: the box's log, kept in memory only (#707); refresh asks the box first
 *   POST /api/boxes/<id>/alert            {text?}
 *   POST /api/boxes/<id>/reboot
 *   GET  /api/boxes/<id>/wake            -> {mode, kept, real, false, near, missed, oldest, falsePerDay, missedPerDay,
 *                                          cutoff, wakeModel, tuning: {at, why, state, better, reason, from, to, clips,
 *                                          falsePerDayBefore, falsePerDayAfter, missedBefore, missedAfter} | null,
 *                                          model: {installedAt, falsePerDayBefore, falsePerDayAfter} | null, improveAsked}
 *   POST /api/boxes/<id>/wake-mode       {mode: normal|learn} -> the same
 *   POST /api/boxes/<id>/wake-erase      every clip of the box deleted -> the same
 *   POST /api/boxes/<id>/wake-improve    -> 202 {queued, at, tuning}: the threshold tuned now; nothing better, the
 *                                          trainer asked (queued)
 *   POST /api/boxes/<id>/program          {program: id}: its program, installed at once (administrators; the id of a line of the list)
 *   POST /api/boxes/sources/edit          {id, name?, url?, follow?, confirm: true}: a line changed (its id stays)
 *   POST /api/boxes/sources/default       {id}: the program of the boxes that chose none
 *   POST /api/boxes/sources/probe         {url, follow?} -> {ok, name, version} | {ok: false, problem}: the repository looked at, nothing kept
 *   GET  /api/boxes/sources               -> {sources: [{id, name, url, builtin, state, version, problem}]}: where programs come from (#711)
 *   POST /api/boxes/sources               {url, follow?, confirm: true} -> {sources}: one added (https git address; confirm = its warning read; follow = '', stable, beta, a version or a branch: #714)
 *   POST /api/boxes/sources/follow        {id, follow, confirm: true} -> {sources}: what a source follows, changed
 *   POST /api/boxes/sources/remove        {id, confirm?} -> {sources} (the default one only with confirm: true)
 *   POST /api/boxes/sources/check         -> {sources}: all read again now
 *   GET  /api/boxes/<id>/collect         -> the COLLECT session (boxcollect.mjs): {on, from, until, tag, kept, ...}
 *   POST /api/boxes/<id>/collect         {until, from?, tag?, after?, radio?, every?, volume?, stations?} -> the same;
 *                                          {on: false}: stopped now
 *   GET  /api/boxes/collect-export?tag=radio&day=YYYY-MM-DD   -> a zip of the wake clips kept (any day: all)
 *   POST /api/boxes/<id>/cast-right       {on} -> {cast}: its conversation's AI may cast through it (Tether
 *                                          voicebox-cast-find, voicebox-cast) -- off until given; taken when it moves
 *   POST /api/boxes/<id>/cast/find        -> {devices: [{id, name, model, ip, port}]}: the TVs its Wi-Fi has (a prototype,
 *                                          administrators only: not in the members' table, not a tool of any AI)
 *   POST /api/boxes/<id>/cast/show        {device, conversation, path} (a file of its work folder) or {device, image
 *                                          (base64), type}; repin? -> {ok, device, fingerprint}: the TV loads it from a
 *                                          one-item address (CAST_PATH) that is never handed back
 */
export async function handleBoxes(request, response, boxes, originOk, headers = {}, qr = null, castFile = null, castRight = null) {
    const { pathname } = new URL(request.url ?? '/', 'http://local');
    const send = (status, body) => { response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body)); return true; };
    try {
        const chosenProgram = new URL(request.url ?? '/', 'http://local').searchParams.get('program') ?? '';
        if (request.method === 'GET' && pathname === '/api/boxes/firmware-about') { const a = boxes.flashAbout(chosenProgram); return send(200, { present: Boolean(a), size: a?.bytes.length ?? 0, ...(a?.version ? { version: a.version } : {}), ...(a?.name ? { name: a.name } : {}), ...(a?.source ? { source: a.source } : {}) }); }
        if (request.method === 'GET' && pathname === '/api/boxes/firmware') {
            const b = boxes.flashImage(chosenProgram);
            if (!b) return send(404, { error: 'No program for a voice box on this server.' });
            response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': b.length, 'cache-control': 'no-store' }).end(b);
            return true;
        }
        /* The picture of the boot button a program brought (by its id): its type was checked by its bytes; nothing of it runs. */
        const bootOf = request.method === 'GET' && /^\/api\/boxes\/sources\/([0-9A-Za-z_-]{1,40})\/boot-image$/.exec(pathname);
        if (bootOf) {
            const pic = boxes.sources?.bootImage(bootOf[1]);
            if (!pic) return send(404, { error: 'No picture.' });
            response.writeHead(200, { ...headers, 'content-type': pic.type, 'content-length': pic.bytes.length, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=300' }).end(pic.bytes);
            return true;
        }
        if (request.method === 'GET' && pathname === '/api/boxes/sources') return send(200, { sources: boxes.sources?.list() ?? [] });
        if (request.method === 'GET' && pathname === '/api/boxes') return send(200, castRight ? boxes.all().map((b) => ({ ...b, cast: castRight.has(b.id) })) : boxes.all());
        const asked = request.method === 'GET' && /^\/api\/boxes\/([0-9a-f-]{36})\/wake$/.exec(pathname);
        if (asked) return send(200, boxes.wakeStats(asked[1]));
        const collecting = request.method === 'GET' && /^\/api\/boxes\/([0-9a-f-]{36})\/collect$/.exec(pathname);
        if (collecting) return send(200, boxes.collectState(collecting[1]));
        if (request.method === 'GET' && pathname === '/api/boxes/collect-export') {
            const q = new URL(request.url ?? '/', 'http://local').searchParams;
            const { zip, clips } = boxes.collectExport(q.get('tag') ?? 'radio', q.getAll('day'));
            response.writeHead(200, { ...headers, 'content-type': 'application/zip', 'content-length': zip.length, 'content-disposition': `attachment; filename="faux-reveils-${q.get('tag') ?? 'radio'}.zip"`, 'x-clips': String(clips) }).end(zip);
            return true;
        }
        if (request.method !== 'POST') return false;
        if (!originOk(request.headers)) return send(403, { error: 'This request does not come from this site.' });
        /* (A member's body: read once already, before the gate -- main.mjs.) */
        let body = request.readFirst;
        /* (A picture sent to be shown on a TV: up to CAST_MAX, as base64.) */
        const most = /\/cast\/show$/.test(pathname) ? Math.ceil(CAST_MAX * 4 / 3) + 8192 : 8192;
        if (body === undefined) { let text = ''; for await (const piece of request) { text += piece; if (text.length > most) return send(413, { error: 'Too long.' }); } body = text ? JSON.parse(text) : {}; }
        /* WHERE THE PROGRAMS COME FROM (#711): the owner's list of git sources (administrators only: not in the members' table). */
        if (['/api/boxes/sources', '/api/boxes/sources/remove', '/api/boxes/sources/check', '/api/boxes/sources/follow', '/api/boxes/sources/edit', '/api/boxes/sources/default', '/api/boxes/sources/probe'].includes(pathname)) {
            const sources = boxes.sources;
            if (!sources) return send(404, { error: 'No sources of programs on this server.' });
            if (pathname === '/api/boxes/sources/probe') return send(200, await sources.probe(String(body.url ?? ''), body.follow));
            if (pathname === '/api/boxes/sources/default') return send(200, { sources: sources.setDefault(String(body.id ?? '')) });
            if (pathname === '/api/boxes/sources/edit') { sources.edit(String(body.id ?? ''), { name: body.name, url: body.url, follow: body.follow }, { confirm: body.confirm === true }); return send(200, { sources: await sources.refresh() }); }
            if (pathname === '/api/boxes/sources/check') return send(200, { sources: await sources.refresh() });
            if (pathname === '/api/boxes/sources/follow') { sources.follow(String(body.id ?? ''), body.follow, { confirm: body.confirm === true }); return send(200, { sources: await sources.refresh() }); }
            if (pathname === '/api/boxes/sources/remove') return send(200, { sources: sources.remove(String(body.id ?? ''), { confirm: body.confirm === true }) });
            return send(201, { sources: await sources.add(String(body.url ?? ''), { confirm: body.confirm === true, follow: body.follow, name: body.name }) });
        }
        if (pathname === '/api/boxes/code') {
            const made = boxes.code(String(body.conversation ?? ''), body.name, body.zone, body.program);
            /* With this page's address: the key, and a link (its QR code) that opens the box's page filled in. */
            const origin = /^https?:\/\/[^/\s]+$/.test(String(body.origin ?? '')) ? String(body.origin) : '';
            if (!origin) return send(201, made);
            const key = setupKey(origin, String(body.name ?? '').trim().slice(0, NAME_MAX), made.code);
            const link = `${SETUP_ADDRESS}?k=${key}`;
            return send(201, { ...made, key, link, qr: qr ? await qr(link) : undefined });
        }
        /* TV (a prototype): searched, then shown -- the item from a conversation's work folder (read as its Files read
           it: castFile) or a picture given. */
        const cast = /^\/api\/boxes\/([0-9a-f-]{36})\/cast\/(find|show)$/.exec(pathname);
        if (cast) {
            if (cast[2] === 'find') { const found = await boxes.castFind(cast[1]); return send(200, { ...found, list: boxes.castDevices(cast[1]) }); }
            let item;
            if (typeof body.image === 'string') item = { bytes: Buffer.from(body.image, 'base64'), type: String(body.type ?? '') };
            else if (castFile && typeof body.path === 'string') item = await castFile(String(body.conversation ?? ''), body.path);
            else return send(400, { error: 'Show what? A file of a conversation (conversation, path), or a picture (image, type).' });
            try { return send(200, await boxes.castShow(cast[1], { device: body.device, ...item, repin: body.repin === true })); }
            catch (error) { if (error?.fingerprint) return send(error.status ?? 502, { error: error.message, fingerprint: error.fingerprint }); throw error; }
        }
        /* Whether its conversation's AI may cast through it (19-12): a line of the one table, given or taken here. */
        const right = /^\/api\/boxes\/([0-9a-f-]{36})\/cast-right$/.exec(pathname);
        if (right && castRight) return send(200, { cast: await castRight.set(right[1], body.on === true) });
        const m = /^\/api\/boxes\/([0-9a-f-]{36})\/([a-z-]+)$/.exec(pathname);
        if (!m) return false;
        const [, id, what] = m;
        const answered = (a) => send(a?.ok === false ? 502 : 200, a?.ok === false ? { error: `The voice box said: ${a.detail ?? 'no'}.` } : { ok: true });
        switch (what) {
        case 'rename': boxes.rename(id, body.name); return send(200, { ok: true });
        case 'move': boxes.move(id, String(body.conversation ?? '')); return send(200, { ok: true });
        case 'place': boxes.place(id, body.place); return send(200, { ok: true });
        case 'zone': boxes.zone(id, body.zone, body.lang); return send(200, { ok: true });
        case 'revoke': boxes.revoke(id); return send(200, { ok: true });
        case 'volume': return answered(await boxes.setVolume(id, body.level, { period: body.period === 'day' ? 'day' : null }));
        case 'voice': return send(200, boxes.setVoice(id, body));
        case 'test-voice': return send(200, await boxes.tryVoice(id, body));
        case 'night': return send(200, boxes.setNight(id, body));
        case 'volume-by': return send(200, boxes.setVolumeBy(id, body.mode));
        case 'language': return send(200, boxes.setLanguage(id, body));
        case 'program': return send(200, await boxes.setProgram(id, body.program));
        case 'update-mode': return send(200, boxes.setUpdateMode(id, String(body.mode ?? '')));
        case 'word': return send(200, await boxes.setWord(id, String(body.word ?? '')));
        case 'cast-device': return send(200, boxes.setCastDevice(id, body.device, body.on === true));
        case 'wifi-scan': { const r = await boxes.command(id, { t: 'wifi.scan' }); return send(200, { networks: Array.isArray(r.networks) ? r.networks : [] }); }
        case 'wifi-known': return send(200, await boxes.wifiKnown(id));
        case 'wifi-add': return send(200, await boxes.wifiAdd(id, body.ssid, body.password));
        case 'wifi-forget': return answered(await boxes.wifiForget(id, body.ssid));
        case 'wifi-join': return answered(await boxes.command(id, { t: 'wifi.join', ssid: String(body.ssid ?? ''), password: String(body.password ?? '') }, 90_000));
        case 'alert': return answered(await boxes.command(id, { t: 'alert', text: String(body.text ?? '').slice(0, 300) }, 10 * 60_000));
        case 'test-sound': return send(200, await boxes.testSound(id));
        case 'test-mic': return send(200, await boxes.testMic(id));
        case 'test-result': return send(200, boxes.testResult(id));
        case 'reboot': return answered(await boxes.command(id, { t: 'reboot' }));
        case 'journal': return send(200, await boxes.journal(id, { refresh: body.refresh === true }));
        case 'wake-mode': return send(200, boxes.wakeMode(id, String(body.mode ?? '')));
        case 'wake-erase': return send(200, boxes.wakeErase(id));
        case 'wake-improve': return send(202, boxes.wakeImprove(id));
        case 'collect': return send(200, body.on === false ? boxes.collectStop(id) : boxes.collectStart(id, body));
        default: return false;
        }
    } catch (error) {
        return send(error.status ?? (error instanceof SyntaxError ? 400 : 500), { error: error instanceof SyntaxError ? 'Not JSON.' : error.message, ...(error?.update ? { update: true } : {}) });
    }
}

/* VOICE BOXES AS TETHER TARGETS (kind voicebox): what an assistant may do to the boxes of its
   own conversation -- louder, softer, an alert -- through Tether's rights and journal. One
   target per box, given to its conversation at "free" (nothing in it is risky), taken back when
   the box moves or goes. */
export const targetOf = (box) => `voicebox-${box.id.slice(0, 8)}`;
export function voiceboxConnector(boxes, { mayCast = () => false } = {}) {
    return {
        async run(verb, t, a = {}) {
            const id = t.config?.box;
            /* CASTING (19-12): a right of its own on the box, given by a person to its conversation (POST
               /api/boxes/<id>/cast-right; off until then) and asked of the one decision at each call -- never implied by
               making it speak. */
            if (verb === 'voicebox.cast-find' || verb === 'voicebox.cast') {
                if (!mayCast(id)) throw new Refusal(403, 'This voice box may not cast for this conversation: its owner turns « Show and play elsewhere » on in the page of the box, Access.');
                if (verb === 'voicebox.cast-find') {
                    const devices = (await boxes.castFind(id)).devices.filter((d) => boxes.castAllowed(id, d.id));
                    if (!devices.length) return { text: 'Nothing to cast to was found on its Wi-Fi.' };
                    return { text: `${devices.length} found:\n${devices.map((d) => `- ${d.name || d.id} (id ${d.id}): ${d.kind}${d.model ? `, ${d.model}` : ''}, ${d.protocol}`).join('\n')}` };
                }
                if (!boxes.castAllowed(id, a.device)) throw new Refusal(403, 'This voice box may not cast to that device: its owner turns it on in the page of the box, Access.');
                const r = await boxes.castShow(id, { device: a.device, ...(a.url ? { url: String(a.url) } : { bytes: Buffer.from(String(a.image ?? ''), 'base64') }), type: a.type });
                return { text: `Cast (${r.type}): the device shows or plays it now, until something else is cast.` };
            }
            if (verb === 'voicebox.log') {
                const j = await boxes.journal(id, { refresh: true });
                if (!j.lines.length) return { text: 'Nothing received: the box must be up to date and connected.' };
                const n = Math.min(Math.max(Number(a.lines) || 100, 1), 400);
                return { text: `The last ${Math.min(n, j.lines.length)} lines of the box's log (names of Wi-Fi networks are in it; never a password):\n${j.lines.slice(-n).join('\n')}` };
            }
            if (verb === 'voicebox.volume') { const r = await boxes.volumeForAi(id, a.level); return { text: r?.offline ? `Volume ${a.level} kept: the box is offline, it gets it when it comes back.` : `Volume set to ${a.level}.` }; }
            if (verb === 'voicebox.listen') { await boxes.listen(id, String(a.url), String(a.name ?? '')); return { text: `Playing ${a.name || a.url}: it goes on until it ends, voicebox-stop, or the person presses the button or says the wake word.` }; }
            if (verb === 'voicebox.speak') { await boxes.speakTo(id, String(a.text ?? '')); return { text: 'Said aloud; the box listens now: what it hears in the next 20 s comes back in the conversation, marked as the device\'s answer.' }; }
            if (verb === 'voicebox.stop') return { text: boxes.stop(id) ? 'Stopped.' : 'Nothing was playing.' };
            if (verb === 'voicebox.play') { const r = boxes.play(id, Buffer.from(String(a.image ?? ''), 'base64')); return { text: `Played (${r.seconds} s).` }; }
            if (verb === 'voicebox.update') { await boxes.update(id, a.image, a.version); return { text: `Installed${a.version ? ` (${a.version})` : ''}: the box restarts and comes back in a moment.` }; }
            if (verb === 'voicebox.alert') { await boxes.command(id, { t: 'alert', text: String(a.text ?? '').slice(0, 300) }, 10 * 60_000); return { text: 'The alert was seen: someone pressed its button.' }; }
            throw new Error(`${verb} is not for a voice box`);
        },
    };
}
/* THE RIGHT TO CAST (19-12, the owner's word: a box given to a conversation has rights of their own -- listen and answer,
   speak, cast): a line of the one table, `box:<id>` for `conversation:<name>` with 'x', given by a person (the route's
   gate: 'give' x, the box's owner or an administrator), read by the one decision at each cast. For the conversation the
   box is in now alone: moved, or in a room, its lines go (prune). */
export function castRights(ownership, boxes) {
    const boxOf = (id) => boxes.all().find((b) => b.id === id);
    const holder = (b) => (b?.conversation && !String(b.conversation).startsWith('room:') ? `conversation:${b.conversation}` : '');
    const may = (id) => { const who = holder(boxOf(id)); return Boolean(who && ownership?.decide(who, `box:${id}`, 'x')); };
    return {
        has: may, may,
        async set(id, on) {
            const b = boxOf(id);
            if (!b) throw new Refusal(404, 'No such voice box.');
            const who = holder(b);
            if (on && !who) throw new Refusal(409, 'This voice box speaks in no conversation: place it in one first.');
            ownership?.links(`box:${id}`, ['conversation'], on ? { [who]: 'x' } : {});
            return may(id);
        },
        /* Lines left for a conversation the box no longer speaks in: taken. */
        prune() {
            for (const b of boxes.all()) {
                const who = holder(b);
                const keep = who && ownership?.decide(who, `box:${b.id}`, 'x');
                ownership?.links(`box:${b.id}`, ['conversation'], keep ? { [who]: 'x' } : {});
            }
        },
    };
}
export function syncTargets(store, list) {
    const wanted = new Map(list.map((b) => [targetOf(b), b]));
    for (const t of store.targets()) if (t.kind === 'voicebox' && !wanted.has(t.id)) store.removeTarget(t.id);
    for (const [id, b] of wanted) {
        const before = store.target(id);
        /* Where it was placed when last seen (kept with the target): "free" is offered when it is FIRST placed in a
           conversation (paired to it, or moved to it) -- never just because the level is missing, so that an
           administrator's take-back holds across restarts. A target from before this was kept: as placed already. */
        const placed = before ? (before.config?.placed === undefined ? b.conversation ?? null : before.config.placed) : undefined;
        store.putTarget({ id, title: `Voice box ${b.name}${b.place ? ` (${b.place})` : ''}`, kind: 'voicebox', connector: 'voicebox', config: { box: b.id, placed: b.conversation ?? null } });
        const agent = b.conversation ? `conversation:${b.conversation}` : '';
        for (const who of Object.keys(store.target(id)?.grants ?? {})) if (who !== agent) store.grant(id, who, null);
        if (agent && (!before || placed !== b.conversation)) store.grant(id, agent, 'free');
    }
}
