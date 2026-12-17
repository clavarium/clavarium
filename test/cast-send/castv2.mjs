/* CastV2 on a computer, for the TV e2e (test/cast-e2e.test.mjs): the CastMessage framing (4-byte length, then the
   protobuf of cast_channel.proto: 1 version, 2 source, 3 destination, 4 namespace, 5 payload type, 6 utf8 payload),
   a fake Cast receiver -- TLS, self-signed, Default Media Receiver -- that fetches what it is told to LOAD as a TV
   does, and a sender in JS doing the firmware's steps (main/cast.c), for when its own build (cast-send) is not given. */
import tls from 'node:tls';
import { createHash, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const NS = { conn: 'urn:x-cast:com.google.cast.tp.connection', beat: 'urn:x-cast:com.google.cast.tp.heartbeat', recv: 'urn:x-cast:com.google.cast.receiver', media: 'urn:x-cast:com.google.cast.media' };
export const DEFAULT_APP = 'CC1AD845';

const varint = (n) => { const out = []; do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
const str = (field, s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([varint(field << 3 | 2), varint(b.length), b]); };
const num = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
export function encode(src, dst, ns, payload) {
    const body = Buffer.concat([num(1, 0), str(2, src), str(3, dst), str(4, ns), num(5, 0), str(6, typeof payload === 'string' ? payload : JSON.stringify(payload))]);
    const head = Buffer.alloc(4); head.writeUInt32BE(body.length);
    return Buffer.concat([head, body]);
}
function decode(body) {
    const f = {}; let p = 0;
    const v = () => { let r = 0, m = 1, b; do { b = body[p++]; r += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return r; };
    while (p < body.length) {
        const key = v(), field = key >> 3, wire = key & 7;
        if (wire === 0) f[field] = v();
        else if (wire === 2) { const n = v(); f[field] = body.subarray(p, p + n).toString('utf8'); p += n; }
        else throw new Error(`wire type ${wire}`);
    }
    let data = null; try { data = JSON.parse(f[6] ?? ''); } catch { /* not JSON */ }
    return { src: f[2], dst: f[3], ns: f[4], data };
}
/* Each whole message of a socket, in order. */
function reader(socket, onMessage) {
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
            const n = buf.readUInt32BE(0); const body = buf.subarray(4, 4 + n); buf = buf.subarray(4 + n);
            onMessage(decode(body));
        }
    });
}

/* A self-signed certificate, as a TV has (openssl); null without openssl. */
export function selfSigned() {
    const dir = mkdtempSync(join(tmpdir(), 'clv-cast-cert-'));
    try {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=Simulated TV'], { stdio: 'pipe' });
        return { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
    } catch { return null; } finally { rmSync(dir, { recursive: true, force: true }); }
}

/* The fake TV. `resolve(url)`: where it really fetches a contentId (the public address of the test server is not
   reachable from here). Its record: what it was asked, what it fetched (status, bytes), whether it heard PONG. */
export async function fakeReceiver({ key, cert, resolve = (u) => u, port = 0 }) {
    const seen = { messages: [], fetches: [], pong: false };
    const server = tls.createServer({ key, cert, minVersion: 'TLSv1.2' }, (socket) => {
        const from = (src, dst, ns, payload) => socket.write(encode(src, dst, ns, payload));
        reader(socket, async ({ src, dst, ns, data }) => {
            seen.messages.push({ src, dst, ns, type: data?.type, data });
            if (ns === NS.beat && data?.type === 'PONG') seen.pong = true;
            if (ns === NS.beat && data?.type === 'PING') from(dst, src, NS.beat, { type: 'PONG' });
            if (ns === NS.conn && data?.type === 'CONNECT' && dst === 'receiver-0') from('receiver-0', src, NS.beat, { type: 'PING' });
            if (ns === NS.recv && data?.type === 'LAUNCH') {
                if (data.appId !== DEFAULT_APP) return from('receiver-0', src, NS.recv, { type: 'LAUNCH_ERROR', requestId: data.requestId, reason: 'NOT_FOUND' });
                /* A status before the app runs, then the one with its transport (as a TV does). */
                from('receiver-0', src, NS.recv, { type: 'RECEIVER_STATUS', requestId: 0, status: { applications: [] } });
                from('receiver-0', src, NS.recv, { type: 'RECEIVER_STATUS', requestId: data.requestId, status: { applications: [{ appId: DEFAULT_APP, displayName: 'Default Media Receiver', sessionId: 'session-1', transportId: 'web-5' }] } });
            }
            if (ns === NS.media && data?.type === 'LOAD' && dst === 'web-5') {
                const url = data.media?.contentId;
                let status = 0; let bytes = Buffer.alloc(0);
                try { const r = await fetch(resolve(url)); status = r.status; bytes = Buffer.from(await r.arrayBuffer()); } catch { status = -1; }
                seen.fetches.push({ url, status, bytes, contentType: data.media?.contentType });
                const st = status === 200 ? { playerState: 'PLAYING' } : { playerState: 'IDLE', idleReason: 'ERROR' };
                from('web-5', src, NS.media, { type: 'MEDIA_STATUS', requestId: data.requestId, status: [{ mediaSessionId: 1, ...st }] });
            }
        });
        socket.on('error', () => {});
    });
    await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
    const fingerprint = createHash('sha256').update(new X509Certificate(cert).raw).digest('hex');
    return { port: server.address().port, seen, fingerprint, close: () => new Promise((ok) => server.close(ok)) };
}

/* The firmware's steps (main/cast.c show()), in JS: the answer the box gives to cast.show. */
export function jsSender({ ip, port, url, type, device }) {
    return new Promise((done) => {
        const failed = (why, extra = {}) => { clearTimeout(timer); socket.destroy(); done({ t: 'cast.failed', why, ...extra }); };
        const timer = setTimeout(() => failed('no answer'), 25_000);
        const socket = tls.connect({ host: ip, port, rejectUnauthorized: false, maxVersion: 'TLSv1.2' });
        let fp = ''; let transport = '';
        const send = (dst, ns, payload) => socket.write(encode('sender-gambeli', dst, ns, payload));
        socket.on('error', (e) => failed(`cannot reach ${ip}:${port} (${e.code ?? e.message})`));
        socket.on('secureConnect', () => {
            fp = createHash('sha256').update(socket.getPeerCertificate().raw).digest('hex');
            send('receiver-0', NS.conn, { type: 'CONNECT' });
            send('receiver-0', NS.recv, { type: 'LAUNCH', appId: DEFAULT_APP, requestId: 1 });
        });
        reader(socket, ({ src, ns, data }) => {
            if (ns === NS.beat && data?.type === 'PING') return send(src, NS.beat, { type: 'PONG' });
            if (!transport && ns === NS.recv && (data?.type === 'LAUNCH_ERROR' || data?.type === 'INVALID_REQUEST')) return failed(`launch refused (${data.type})`);
            if (!transport && ns === NS.recv && data?.type === 'RECEIVER_STATUS') {
                transport = data.status?.applications?.find((a) => a.appId === DEFAULT_APP && a.transportId)?.transportId ?? '';
                if (!transport) return;
                send(transport, NS.conn, { type: 'CONNECT' });
                send(transport, NS.media, { type: 'LOAD', requestId: 2, autoplay: true, media: { contentId: url, contentType: type, streamType: 'BUFFERED', metadata: { metadataType: type.startsWith('image/') ? 4 : type.startsWith('audio/') ? 3 : 0 } } });
            }
            if (ns === NS.media && data?.requestId === 2) {
                send(transport, NS.conn, { type: 'CLOSE' }); send('receiver-0', NS.conn, { type: 'CLOSE' });
                clearTimeout(timer); socket.end();
                if (data.type !== 'MEDIA_STATUS') return done({ t: 'cast.failed', why: `load refused (${data.type})` });
                if (data.status?.[0]?.idleReason === 'ERROR') return done({ t: 'cast.failed', why: 'the receiver could not play it' });
                done({ t: 'cast.done', device, fingerprint: fp });
            }
        });
    });
}
