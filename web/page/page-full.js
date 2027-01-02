/* THE WHOLE PAGE, for page_look with full: true. The screen (this script, not the frame) draws its own shell, the "tour": the top bar, the
   tabs, the pill, the closed menu, the frame's place. It does it as the frame does (page-look.js): the DOM as an SVG foreignObject in a
   canvas, no network, no outside resource, its CSS copied in. The picture the frame made of itself is pasted in the frame's measured place.
   What a conversation may not read is not drawn: the tour shows no name, signal or state of another conversation (TOUR_GONE instead) and
   no frame but its own picture. One picture, at most LIMIT bytes and SIDE pixels, the same bounds as a look of the frame alone. */
export const TOUR_GONE = '…';

/* The picture's scale and size: at most `side` on the longer side, never enlarged. */
export function fullSize(w, h, side) { const k = Math.min(1, side / Math.max(w, h)); return { k, w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; }

/* The tour as an SVG text. `own`: { id } of the asking conversation's frame. */
export function tourSvg(doc, win, own) {
    const copy = doc.documentElement.cloneNode(true), all = (sel) => [...copy.querySelectorAll(sel)];
    for (const e of all('script,meta,link,iframe')) e.remove();
    copy.classList.add('pg-tour');
    /* inside the picture :root is the picture's own svg, and so is the root that rem counts from: the first is aimed at the copy of <html>, the second is counted in px */
    const rem = parseFloat(win.getComputedStyle(doc.documentElement).fontSize) || 16;
    const text = (r) => r.cssText.replace(/(?<![\w-]):root\b/g, 'html.pg-tour').replace(/(?<![\w.-])(\d*\.?\d+)rem\b/g, (_, n) => `${n * rem}px`);
    const css = [...doc.styleSheets].map((s) => { try { return [...s.cssRules].map(text).join('\n'); } catch { return ''; } }).join('\n');
    const style = doc.createElement('style'); style.textContent = css; (copy.querySelector('head') ?? copy).append(style);
    /* What is not mine is rebuilt from an allow-list, never cleaned: another conversation's frame keeps its place and its class, no text,
       no attribute (its name, state, wait, level, id, size); its tab is an empty "..." of the same kind; the signal banner says nothing
       (its source is told by a name, and names can be the same). The tab column keeps the width the screen gave it: one width, not one per name. */
    const keep = ['class', 'role', 'type', 'style'], bare = (e) => { for (const a of [...e.attributes]) if (!keep.includes(a.name)) e.removeAttribute(a.name); };
    for (const e of all('.pg-frame')) if (e.dataset.id !== own.id) { bare(e); const n = doc.createElement('div'); n.className = 'pg-frame-name'; n.textContent = TOUR_GONE; e.replaceChildren(n); }
    const column = doc.getElementById('pg-tabs')?.getBoundingClientRect().width ?? 0;
    for (const e of all('#pg-tabs [data-id]')) { if (e.dataset.id === own.id) { e.removeAttribute('data-signal'); continue; } bare(e); for (const n of e.querySelectorAll('*')) { bare(n); n.textContent = TOUR_GONE; } }
    if (column) copy.querySelector('#pg-tabs')?.style.setProperty('min-width', `${Math.ceil(column)}px`);
    for (const e of all('#pg-sig-from,#pg-sig-text,#pg-sig-more')) e.textContent = e.id === 'pg-sig-from' ? TOUR_GONE : '';
    const sig = copy.querySelector('#pg-signal'); if (sig?.getAttribute('data-level')) sig.setAttribute('data-level', 'info');
    const w = win.innerWidth, h = win.innerHeight;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${new XMLSerializer().serializeToString(copy)}</foreignObject></svg>`;
}

const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('draw')); i.src = src; });
const blobOf = (cv, q) => new Promise((ok) => cv.toBlob(ok, 'image/webp', q));

/* The whole screen as { type, data } or { error }. `frame`: the frame's own picture { data } (base64 WebP). */
export async function fullShot({ doc, win, own, frame, limit, side }) {
    try {
        const box = [...doc.querySelectorAll('.pg-frame')].find((f) => f.dataset.id === own.id)?.querySelector('iframe');
        if (!box) return { error: 'the frame is not shown' };
        const r = box.getBoundingClientRect(), w = win.innerWidth, h = win.innerHeight;
        if (r.width < 1 || r.height < 1) return { error: 'the frame is not shown' };
        const [tour, pic] = await Promise.all([load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tourSvg(doc, win, own))), load('data:image/webp;base64,' + frame.data)]);
        let { k } = fullSize(w, h, side), q = 0.85;
        for (let n = 0; n < 6; n++, k *= 0.8, q = Math.max(0.4, q - 0.15)) {
            const cv = doc.createElement('canvas'); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
            const cx = cv.getContext('2d'); cx.fillStyle = win.getComputedStyle(doc.documentElement).backgroundColor || '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
            cx.drawImage(tour, 0, 0, cv.width, cv.height);
            cx.save(); cx.beginPath(); cx.rect(r.left * k, r.top * k, r.width * k, r.height * k); cx.clip();
            cx.drawImage(pic, r.left * k, r.top * k, r.width * k, pic.height * (r.width / pic.width) * k); cx.restore();
            const b = await blobOf(cv, q);
            if (b && b.type === 'image/webp' && b.size <= limit) return { type: 'webp', data: await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.readAsDataURL(b); }) };
        }
        return { error: 'the picture is too large' };
    } catch { return { error: 'the browser would not draw the screen' }; }
}
