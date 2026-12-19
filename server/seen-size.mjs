/* WHAT A TOUCH SCREEN SEES WHILE A FIELD IS WRITTEN IN (02-12): the field stayed under a tablet's row of
   suggestions though the page held to what the browser said was seen. The page tells, once per field
   written in, the sizes it was given; one line in the journal, numbers only, at most one each 10 s. A turned screen tells its heights too
   (turn=1, app.js, 18-12: a window cut in two on a turned tablet). */
const MAX = 2048;
const NAMES = ['inner', 'vvH', 'vvTop', 'vvW', 'bodyH', 'boxBottom', 'screenH', 'dpr', 'kbdTop', 'kbdH', 'held', 'late', 'formBottom', 'sendBottom', 'seenH', 'seenTop', 'lines', 'guard', 'kept', 'kbdSeen', 'vk', 'turn', 'appH', 'roomH', 'mainH', 'mainTop', 'afterMain', 'viewerH', 'dvhH', 'scrollY'];
let last = 0;

export async function handleSeenSize(request, response, { originOk, headers, log = console.log, now = Date.now }) {
    if (request.method !== 'POST') { response.writeHead(405, headers).end(); return; }
    if (!originOk(request.headers)) { response.writeHead(403, headers).end(); return; }
    const parts = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > MAX) { response.writeHead(413, headers).end(); return; } parts.push(chunk); }
    let said = {};
    try { said = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') ?? {}; } catch { response.writeHead(400, headers).end(); return; }
    if (now() - last >= 10_000) {
        last = now();
        const nums = NAMES.filter((n) => Number.isFinite(said[n])).map((n) => `${n}=${Math.round(said[n] * 100) / 100}`);
        log(`seen-size ${nums.join(' ')}`);
    }
    response.writeHead(204, headers).end();
}
