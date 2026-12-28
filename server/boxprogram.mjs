/* THE PROGRAM A VOICE BOX IS OFFERED (#708): the update image (an ESP32 app image, not the merged one for a cable
   flash) kept in one folder of this server -- by default `box-firmware` in its data folder, or the one named by
   CLAVARIUM_BOX_PROGRAM_DIR. Its file is `gambeli.bin`; its version is read from the image itself (the program's
   description, at byte 48) -- `version.txt` beside it says it when the image carries none. Nothing is invented:
   no folder, no file, or a file that is not an app image: no program, nothing is offered. */
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const PROGRAM_FILE = 'gambeli.bin';
const DESC_MAGIC = 0xabcd5432;
const DESC_AT = 32;        /* 24-byte image header + 8-byte first segment header */
const VERSION_AT = DESC_AT + 16;

/* The version a program image says of itself, or '' (no description in it). */
export function imageVersion(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length < VERSION_AT + 32 || bytes.readUInt32LE(DESC_AT) !== DESC_MAGIC) return '';
    const raw = bytes.subarray(VERSION_AT, VERSION_AT + 32);
    const end = raw.indexOf(0);
    return raw.subarray(0, end < 0 ? 32 : end).toString('latin1').replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 20);
}

/* 1 when a is a later version than b, -1 earlier, 0 the same: 0.1.54-next.6 < 0.1.54-next.7 < 0.1.54 < 0.1.55. */
export function compareVersions(a, b) {
    const parse = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?/.exec(String(v ?? '')); return m ? { n: m.slice(1, 4).map(Number), pre: m[4] ? m[4].split('.') : null } : null; };
    const x = parse(a); const y = parse(b);
    if (!x || !y) return 0;
    for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] > y.n[i] ? 1 : -1;
    if (!x.pre && !y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
        const p = x.pre[i]; const q = y.pre[i];
        if (p === undefined) return -1;
        if (q === undefined) return 1;
        if (p === q) continue;
        const pn = /^\d+$/.test(p); const qn = /^\d+$/.test(q);
        if (pn && qn) return Number(p) > Number(q) ? 1 : -1;
        if (pn !== qn) return pn ? -1 : 1;
        return p > q ? 1 : -1;
    }
    return 0;
}

/* The program in a folder: { bytes, version, size, sha256 }, or null. Read again only when the file changed. */
export function programReader(dir) {
    let seen = null;
    return () => {
        if (!dir) return null;
        try {
            const file = `${dir}/${PROGRAM_FILE}`;
            const st = statSync(file);
            const key = `${st.mtimeMs}:${st.size}`;
            if (seen?.key === key) return seen.program;
            const bytes = readFileSync(file);
            let version = imageVersion(bytes);
            if (!version) { try { version = readFileSync(`${dir}/version.txt`, 'utf8').trim().slice(0, 20); } catch { /* none */ } }
            const program = bytes.length >= 1024 && bytes[0] === 0xe9 && /^\d+\.\d+\.\d+/.test(version)
                ? { bytes, version, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } : null;
            seen = { key, program };
            return program;
        } catch { seen = null; return null; }
    };
}
