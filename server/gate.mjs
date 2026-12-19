/* WHO IS ASKING. This server does not sign anybody in: an authenticating
   proxy stands in front of it and names the person in a header.
 *
 * That header is only worth something because of WHERE this server listens:
 * on the loopback interface, where the proxy is the one that reaches it. The
 * proxy strips the header from anything it lets through unauthenticated, so
 * a visitor cannot bring their own.
 *
 * Two modes, and no third:
 *   - no operator declared: development on one machine. Everybody who can
 *     reach the loopback interface is the operator.
 *   - operators declared: every request, page, API call or terminal, must
 *     carry the header with one of those addresses. Anything else is refused,
 *     including a request with no header at all.
 */
export const IDENTITY_HEADER = 'x-forwarded-email';

export function readOperators(text) {
    const list = String(text ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const address of list) {
        if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(address)) throw new Error(`not an email address: ${address}`);
    }
    return list;
}

/* Returns a function: (headers) -> the operator's address, or undefined when
   the request is not from an operator. In development mode it returns 'local'. */
/* `operators`: the list, or a function that gives it as it is now (they are
   added and disabled from the page: see operators.mjs). */
export function makeGate(operators = []) {
    if (typeof operators !== 'function' && operators.length === 0) return () => 'local';
    const now = typeof operators === 'function' ? operators : () => operators;
    return (headers) => {
        const allowed = new Set(now());
        const value = headers[IDENTITY_HEADER];
        /* A header sent twice arrives as one string joined by commas: two
           identities is not an identity. */
        if (typeof value !== 'string' || value.includes(',')) return undefined;
        const address = value.trim().toLowerCase();
        return allowed.has(address) ? address : undefined;
    };
}

/* Whether a request that changes something, or a WebSocket, comes from this
   site's own pages. Behind the edge the public address is declared, because
   the Host header seen here is whatever the proxies made of it. */
export function makeOriginCheck(publicOrigin) {
    if (publicOrigin) {
        const expected = new URL(publicOrigin).origin;
        return (headers) => headers.origin === expected;
    }
    return (headers) => {
        const { origin, host } = headers;
        if (typeof origin !== 'string' || typeof host !== 'string') return false;
        return origin === `http://${host}` || origin === `https://${host}`;
    };
}

/* LOCAL MODE (no public address, the server on 127.0.0.1): whom the request was addressed to (#650). A page of
   another site whose name was made to point at 127.0.0.1 (DNS rebinding) reaches this port with its own name in
   Host -- and Origin == Host then holds. So in local mode, Host must be a name of this machine itself: 127.0.0.1,
   localhost or [::1]. Any port: a browser through ssh -L may use another one on its side; the name alone is what a
   foreign page cannot choose. Behind the edge (a public address declared), the proxies make Host: not looked at. */
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
export function makeHostCheck(publicOrigin) {
    if (publicOrigin) return () => true;
    return (headers) => typeof headers.host === 'string' && LOOPBACK_HOST.test(headers.host);
}
