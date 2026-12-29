/* THE CERTIFICATE THIS SITE SERVES, as a browser gets it: asked of the front
 * itself (Caddy, on this machine), by its public name, so that what is said is
 * what a visitor is given -- never a file read on the disk, which this server
 * may not read and which may not be the one served.
 *
 *   { domain, issuer, validTo, daysLeft, trusted, why, local }
 *   trusted  a browser accepts it (a known authority, the right name, in date)
 *   local    Caddy's own authority: the site answers, with a warning, until
 *            Let's Encrypt gives one (sudo clavarium doctor --certificate)
 *
 * Looked at once an hour at most; the owner is told, once a day, when it is
 * not trusted or ends within ALERT_DAYS (its renewal should have happened).
 */
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { spawn } from 'node:child_process';

export const ALERT_DAYS = 10;
const EVERY_MS = 3600_000;
const ALERT_EVERY_MS = 24 * 3600_000;
/* The codes of a certificate that is REFUSED (an authority nobody knows, a name that does not fit, a date): the
   connection is verified like a browser's, and only these send us to look at what was refused. A network failure is none. */
const REFUSED = /^(?:ERR_TLS_CERT_ALTNAME_INVALID|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_\w+|CERT_\w+|INVALID_\w+|ERROR_IN_CERT_\w+|PATH_LENGTH_EXCEEDED|HOSTNAME_MISMATCH)$/;

/* The first certificate a server presents, as `openssl s_client` prints it: { issuer: { O, CN }, validTo }, or null. The
   connection is only READ (nothing is sent, nothing trusted): it is how a certificate that the verified connection
   refused is still described, without this program ever turning its own verification off. */
export function peekCertificate({ host, port, domain, timeoutMs = 5000 }) {
    return new Promise((resolve) => {
        if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(String(domain)) || !/^[A-Za-z0-9.:-]+$/.test(String(host))) { resolve(null); return; }
        let text = ''; let done = false;
        const end = (value) => { if (done) return; done = true; clearTimeout(timer); try { child.kill(); } catch { /* gone */ } resolve(value); };
        const child = spawn('openssl', ['s_client', '-connect', host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`, '-servername', domain], { stdio: ['pipe', 'pipe', 'ignore'] });
        const timer = setTimeout(() => end(null), timeoutMs);
        child.on('error', () => end(null));
        child.stdout.on('data', (d) => { if (text.length < 200_000) text += d; });
        child.on('close', () => {
            const pem = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/.exec(text)?.[0];
            if (!pem) { end(null); return; }
            try {
                const x = new X509Certificate(pem);
                const field = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(x.issuer)?.[1];
                end({ issuer: { O: field('O'), CN: field('CN') }, validTo: new Date(x.validTo) });
            } catch { end(null); }
        });
        child.stdin.on('error', () => {});
        child.stdin.end();
    });
}

const shape = (domain, seen, now, trusted, why) => {
    const issuer = [seen?.issuer?.O, seen?.issuer?.CN].filter(Boolean).join(', ') || '?';
    const validTo = seen?.validTo ?? null;
    return {
        domain, issuer, validTo: validTo ? validTo.toISOString() : null,
        daysLeft: validTo ? Math.floor((validTo.getTime() - now()) / 86_400_000) : null,
        trusted, why, local: /Caddy Local Authority/i.test(issuer),
    };
};

/* What the front serves for `domain`, or { none, why }. The connection VERIFIES the certificate as a browser does:
   `trusted` is the answer of that verification. When it refuses, the certificate is described from the refusal itself or,
   failing that, from a read-only look (peekCertificate). */
export function served(domain, { host = '127.0.0.1', port = 443, connect = tls.connect, peek = peekCertificate, now = Date.now, timeoutMs = 5000 } = {}) {
    return new Promise((resolve) => {
        let done = false;
        const end = (value) => { if (done) return; done = true; try { socket.destroy(); } catch { /* gone */ } resolve(value); };
        const socket = connect({ host, port, servername: domain, timeout: timeoutMs }, () => {
            const cert = socket.getPeerCertificate();
            if (!cert || !cert.valid_to) { end({ domain, none: true, why: 'no certificate was served' }); return; }
            end(shape(domain, { issuer: cert.issuer, validTo: new Date(cert.valid_to) }, now, socket.authorized === true, socket.authorized ? '' : String(socket.authorizationError ?? 'not trusted')));
        });
        socket.on('timeout', () => end({ domain, none: true, why: `nothing answered on ${port} in time` }));
        socket.on('error', (error) => {
            const code = String(error?.code ?? '');
            if (!REFUSED.test(code)) { end({ domain, none: true, why: code === 'ECONNREFUSED' ? `nothing answers on ${port}` : String(error?.message ?? error) }); return; }
            const given = error.cert?.valid_to ? { issuer: error.cert.issuer, validTo: new Date(error.cert.valid_to) } : null;
            Promise.resolve(given ?? peek({ host, port, domain, timeoutMs })).catch(() => null)
                .then((seen) => end(shape(domain, seen, now, false, code)));
        });
    });
}

export class Certificate {
    #domain; #look; #alerts; #now; #last = null; #at = 0; #alertedAt = 0;
    /* `origin`: the public address (none in local mode: nothing to say). */
    constructor({ origin, alerts, look = (domain) => served(domain), now = Date.now }) {
        this.#domain = origin && origin.startsWith('https:') ? new URL(origin).hostname : null;
        this.#look = look; this.#alerts = alerts; this.#now = now;
    }
    /* For the page: { local: true } in local mode, else what the front serves. */
    async about({ fresh = false } = {}) {
        if (!this.#domain) return { local: true };
        if (fresh || !this.#last || this.#now() - this.#at > EVERY_MS) {
            this.#last = await this.#look(this.#domain).catch((error) => ({ domain: this.#domain, none: true, why: String(error?.message ?? error) }));
            this.#at = this.#now();
            this.#warn(this.#last);
        }
        return this.#last;
    }
    #warn(c) {
        const bad = c.none || !c.trusted || c.daysLeft < ALERT_DAYS;
        if (!bad || !this.#alerts || this.#now() - this.#alertedAt < ALERT_EVERY_MS) return;
        this.#alertedAt = this.#now();
        const body = c.none ? `No certificate: ${c.why}.` : !c.trusted ? `Browsers do not trust it: ${c.why}.` : `It ends in ${c.daysLeft} day(s) and was not renewed.`;
        void this.#alerts.tell({ title: `The certificate of ${c.domain}`, body, url: '/?open=settings&at=updates' })?.catch?.(() => {});
    }
}
