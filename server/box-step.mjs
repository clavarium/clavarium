/* WHAT THE SHEET OF A NEW BOX DOES IN THE BROWSER, TOLD TO THE JOURNAL (24-12): the writing and the search go through the
   cable of the browser, the server sees nothing of them. The page tells each step as it ends: one short line,
   `box-step <step> <ms> <result>`, only words of letters and numbers; of a Wi-Fi's name, its length at most.
   Never a password, a key, a code or a name. */
const MAX = 512;
const WORD = /^[a-z][a-z-]{0,15}$/;

export async function handleBoxStep(request, response, { originOk, headers, log = console.log }) {
    if (request.method !== 'POST') { response.writeHead(405, headers).end(); return; }
    if (!originOk(request.headers)) { response.writeHead(403, headers).end(); return; }
    const parts = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > MAX) { response.writeHead(413, headers).end(); return; } parts.push(chunk); }
    let said;
    try { said = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') ?? {}; } catch { response.writeHead(400, headers).end(); return; }
    if (!WORD.test(String(said.step)) || !WORD.test(String(said.result)) || !Number.isFinite(said.ms) || said.ms < 0 || said.ms > 86_400_000) { response.writeHead(400, headers).end(); return; }
    const count = (n) => (Number.isInteger(said[n]) && said[n] >= 0 && said[n] < 1000 ? ` ${n}=${said[n]}` : '');
    log(`box-step ${said.step} ${Math.round(said.ms)} ${said.result}${count('ssid')}${count('tries')}`);
    response.writeHead(204, headers).end();
}
