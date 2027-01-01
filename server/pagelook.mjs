/* WHAT THE AI SEES OF ITS FRAME (pages.mjs): the layout a signed-in screen measures, and the picture it draws when asked. Memory only,
   nothing written, one entry per screen and frame (replaced in place, the oldest goes), gone with the session or when old. The screen
   is not trusted: every field is bounded, and only geometry and component names ever get here (checkLayout, pagetemplates.mjs). */
import { LOOK_LIMITS as L } from './pagetemplates.mjs';

/* Width and height of a WHOLE WebP, or null: chunk lengths that add up to the end, exactly one image chunk (with its start code), at most a
   header (VP8X, never an animation), a colour profile and an alpha chunk, nothing after. Not decoded: a screen that lies inside the
   bitstream lies to its own AI, but what is sent on is never a file with something else in it. */
export function sizeOf(b) {
    if (b.length < 26 || b.length % 2 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP' || b.readUInt32LE(4) !== b.length - 8) return null;
    let off = 12, canvas = null, image = null;
    while (off < b.length) {
        if (off + 8 > b.length) return null;
        const k = b.toString('latin1', off, off + 4), n = b.readUInt32LE(off + 4), d = off + 8, end = d + n + (n & 1);
        if (end > b.length) return null;
        if (k === 'VP8X' && off === 12 && n === 10 && !(b[d] & 0x02)) canvas = { w: 1 + b.readUIntLE(d + 4, 3), h: 1 + b.readUIntLE(d + 7, 3) };
        else if (k === 'VP8 ' && !image && n >= 10 && b[d + 3] === 0x9d && b[d + 4] === 0x01 && b[d + 5] === 0x2a) image = { w: b.readUInt16LE(d + 6) & 0x3fff, h: b.readUInt16LE(d + 8) & 0x3fff };
        else if (k === 'VP8L' && !image && n >= 5 && b[d] === 0x2f) image = { w: 1 + (((b[d + 2] & 0x3f) << 8) | b[d + 1]), h: 1 + (((b[d + 4] & 0xf) << 10) | (b[d + 3] << 2) | (b[d + 2] >> 6)) };
        else if (!((k === 'ICCP' || k === 'ALPH') && canvas)) return null;
        off = end;
    }
    return image && (!canvas || (canvas.w === image.w && canvas.h === image.h)) ? image : null;
}

export class Looks {
    #now; #alive; #layouts = new Map(); #times = new Map(); #shots = new Map(); #gen = new Map();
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
        if (body?.type !== 'webp' || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { ok: false, reason: 'not an image' };
        const buf = Buffer.from(data, 'base64');
        if (buf.toString('base64') !== data) return { ok: false, reason: 'not an image' };
        if (buf.length > L.bytes) return { ok: false, reason: `picture too large (${L.bytes / 1024} KB at most)` };
        const size = sizeOf(buf);
        if (!size) return { ok: false, reason: 'not an image' };
        if (size.w < 1 || size.h < 1 || size.w > L.side || size.h > L.side) return { ok: false, reason: `picture too wide or too tall (${L.side} px at most)` };
        return { ok: true, shot: { type: 'webp', w: size.w, h: size.h, bytes: buf.length, data } };
    }
    /* Changes each time a frame's html does: a look asked before is not answered by what was drawn of the old one. */
    gen(pageId, frameId) { return this.#gen.get(`${pageId}/${frameId}`) ?? 0; }
    putShot(pageId, hash, tab, shot) {
        const key = `${pageId}/${hash}/${tab}`;
        this.#shots.delete(key); this.#shots.set(key, { ...shot, at: this.#now() });
        this.#cap(this.#shots, pageId, L.shotsPerPage);
        for (const k of [...this.#shots.keys()].slice(0, Math.max(0, this.#shots.size - L.shotsTotal))) this.#shots.delete(k);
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

    /* A frame got another html: what was measured or drawn of the old one is forgotten. */
    forget(pageId, frameId) {
        this.#gen.set(`${pageId}/${frameId}`, this.gen(pageId, frameId) + 1);
        for (const map of [this.#layouts, this.#shots]) for (const k of [...map.keys()]) { const [pid, , frame] = k.split('/'); if (pid === pageId && frame === frameId) map.delete(k); }
    }
    #cap(map, pageId, max = L.perPage) { const mine = [...map.keys()].filter((k) => k.startsWith(`${pageId}/`)); for (const k of mine.slice(0, Math.max(0, mine.length - max))) map.delete(k); }
    /* Each tick: what is old, or whose session or page is gone. */
    sweep(has) {
        const t = this.#now();
        for (const [k, at] of this.#times) { const keep = at.filter((x) => t - x < L.windowMs); if (keep.length) this.#times.set(k, keep); else this.#times.delete(k); }
        for (const [map, keep] of [[this.#layouts, L.layoutKeepMs], [this.#shots, L.keepMs]]) for (const [k, v] of map) { const [pid, hash] = k.split('/'); if (!this.#alive(hash) || t - v.at >= keep || !has(pid)) map.delete(k); }
    }
    dropPage(pageId) { for (const map of [this.#layouts, this.#shots, this.#times, this.#gen]) for (const k of [...map.keys()]) if (k === pageId || k.startsWith(`${pageId}/`)) map.delete(k); }
}
