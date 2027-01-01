/* WHAT THE AI SEES OF ITS FRAME (pages.mjs): the layout a signed-in screen measures, and the picture it draws when asked. Memory only,
   nothing written, one entry per screen and frame (replaced in place, the oldest goes), gone with the session or when old. The screen
   is not trusted: every field is bounded, and only geometry and component names ever get here (checkLayout, pagetemplates.mjs). */
import { LOOK_LIMITS as L } from './pagetemplates.mjs';

const MIME = { png: 'image/png', webp: 'image/webp' };
/* Width and height of a PNG or a WebP from its first bytes, or null when it is neither. */
export function sizeOf(b) {
    if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
        const k = b.toString('latin1', 12, 16);
        if (k === 'VP8 ') return { type: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
        if (k === 'VP8L') return { type: 'webp', w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | (b[22] >> 6)) };
        if (k === 'VP8X') return { type: 'webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    }
    return null;
}

export class Looks {
    #now; #alive; #layouts = new Map(); #times = new Map(); #shots = new Map();
    /* @param alive (session hash) -> whether that signed-in session still lives */
    constructor({ now, alive }) { this.#now = now; this.#alive = alive; }

    /* A layout said by a screen: { status, reason }. */
    putLayout(pageId, hash, clean) {
        const t = this.#now(), key = `${pageId}/${hash}/${clean.tab}`, old = this.#layouts.get(key);
        if (old && t - old.at < L.everyMs) return { status: 'limited', reason: 'one layout every 2 seconds' };
        const times = (this.#times.get(pageId) ?? []).filter((x) => t - x < L.windowMs);
        this.#times.set(pageId, times);
        if (times.length >= L.perWindow) return { status: 'limited', reason: 'too many layouts for this page' };
        times.push(t);
        const { tab, ...rest } = clean;
        this.#layouts.delete(key); this.#layouts.set(key, { ...rest, at: t });
        this.#cap(this.#layouts, pageId);
        return { status: 'shown', reason: 'ok' };
    }
    /* The newest layouts of one frame, as its conversation reads them: rounded ages, flags only when true, no identity. */
    layoutsOf(pageId, frameId) {
        const t = this.#now(), out = [];
        for (const [k, v] of [...this.#layouts].reverse()) {
            const [pid, hash, frame] = k.split('/');
            if (pid !== pageId || frame !== frameId || !this.#alive(hash) || t - v.at >= L.layoutKeepMs) continue;
            const { at, items, ...rest } = v;
            out.push({ ...rest, items: items.map(({ f, ...r }) => ({ ...r, ...(f & 1 ? { overflow: true } : {}), ...(f & 2 ? { clipped: true } : {}), ...(f & 4 ? { tooSmall: true } : {}) })), age_s: Math.round((t - at) / 10_000) * 10 });
            if (out.length >= L.listMax) break;
        }
        return out;
    }

    /* A picture sent by the screen that was asked. `body`: { type, data } (base64). Returns { ok, shot } or { ok: false, reason }. */
    checkShot(body) {
        if (typeof body?.error === 'string') return { ok: false, reason: 'the screen could not draw the frame' };
        const data = typeof body?.data === 'string' ? body.data : '';
        if (data.length > Math.ceil(L.bytes * 4 / 3) + 4) return { ok: false, reason: `picture too large (${L.bytes / 1024} KB at most)` };
        if (!MIME[body?.type] || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, reason: 'not an image' };
        const buf = Buffer.from(data, 'base64');
        if (buf.length > L.bytes) return { ok: false, reason: `picture too large (${L.bytes / 1024} KB at most)` };
        const size = sizeOf(buf);
        if (!size || size.type !== body.type) return { ok: false, reason: 'not an image' };
        if (size.w < 1 || size.h < 1 || size.w > L.side || size.h > L.side) return { ok: false, reason: `picture too wide or too tall (${L.side} px at most)` };
        return { ok: true, shot: { type: size.type, w: size.w, h: size.h, bytes: buf.length, data } };
    }
    putShot(pageId, hash, tab, shot) {
        const key = `${pageId}/${hash}/${tab}`;
        this.#shots.delete(key); this.#shots.set(key, { ...shot, at: this.#now() });
        this.#cap(this.#shots, pageId, L.shotsPerPage);
    }
    /* The newest picture of a frame, still good: { type, w, h, bytes, data, age_s } or undefined. */
    lastShot(pageId, frameId) {
        const t = this.#now();
        for (const [k, v] of [...this.#shots].reverse()) {
            const [pid, hash, frame] = k.split('/');
            if (pid === pageId && frame === frameId && this.#alive(hash) && t - v.at < L.keepMs) { const { at, ...r } = v; return { ...r, age_s: Math.round((t - at) / 1000) }; }
        }
        return undefined;
    }
    mime(type) { return MIME[type]; }

    /* A frame got another html: what was measured or drawn of the old one is forgotten. */
    forget(pageId, frameId) {
        for (const map of [this.#layouts, this.#shots]) for (const k of [...map.keys()]) { const [pid, , frame] = k.split('/'); if (pid === pageId && frame === frameId) map.delete(k); }
    }
    #cap(map, pageId, max = L.perPage) { const mine = [...map.keys()].filter((k) => k.startsWith(`${pageId}/`)); for (const k of mine.slice(0, Math.max(0, mine.length - max))) map.delete(k); }
    /* Each tick: what is old, or whose session or page is gone. */
    sweep(has) {
        const t = this.#now();
        for (const [k, at] of this.#times) { const keep = at.filter((x) => t - x < L.windowMs); if (keep.length) this.#times.set(k, keep); else this.#times.delete(k); }
        for (const [map, keep] of [[this.#layouts, L.layoutKeepMs], [this.#shots, L.keepMs]]) for (const [k, v] of map) { const [pid, hash] = k.split('/'); if (!this.#alive(hash) || t - v.at >= keep || !has(pid)) map.delete(k); }
    }
    dropPage(pageId) { for (const map of [this.#layouts, this.#shots, this.#times]) for (const k of [...map.keys()]) if (k === pageId || k.startsWith(`${pageId}/`)) map.delete(k); }
}
