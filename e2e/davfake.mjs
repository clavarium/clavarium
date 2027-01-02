/* A small WebDAV server on a local port, for the pages that browse a Nextcloud folder: Basic auth, PROPFIND (depth 0/1 with
   type and size), GET with its length; `files` is { '/Shared/a.pdf': { buf, type } }, `broken` a path that answers 500. The
   address of a Nextcloud (https://cloud.example.com) is turned into this one by `viaFetch`. example.com only. */
import { createServer } from 'node:http';
import { posix } from 'node:path';

export const PREFIX = '/remote.php/dav/files/alice';
export async function davFake({ user = 'alice', password, files = {}, broken = [] } = {}) {
    const nodes = new Map([['/', { dir: true }]]);
    const put = (path, f) => { nodes.set(path, f); let d = posix.dirname(path); while (d !== '/' && !nodes.has(d)) { nodes.set(d, { dir: true }); d = posix.dirname(d); } };
    for (const [p, f] of Object.entries(files)) put(p, f);
    const seen = { gets: 0, propfinds: [] };
    const prop = (abs, n) => `<d:response><d:href>${PREFIX}${abs.split('/').map(encodeURIComponent).join('/')}${n.dir && abs !== '/' ? '/' : ''}</d:href><d:propstat><d:prop><d:resourcetype>${n.dir ? '<d:collection/>' : ''}</d:resourcetype>${n.dir ? '' : `<d:getcontentlength>${n.buf.length}</d:getcontentlength><d:getcontenttype>${n.type ?? 'application/octet-stream'}</d:getcontenttype>`}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const server = createServer((req, res) => {
        if (req.headers.authorization !== `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`) { res.writeHead(401); res.end(); return; }
        let abs = new URL(req.url, 'http://localhost').pathname.split('/').map((s) => decodeURIComponent(s)).join('/');
        abs = abs.slice(PREFIX.length).replace(/\/+$/, '') || '/';
        if (req.method === 'PROPFIND') seen.propfinds.push(abs);
        if (broken.includes(abs)) { res.writeHead(500); res.end(); return; }
        const node = nodes.get(abs);
        if (req.method === 'PROPFIND') {
            if (!node) { res.writeHead(404); res.end(); return; }
            const parts = [prop(abs, node)];
            if (req.headers.depth !== '0' && node.dir) for (const k of nodes.keys()) if (k !== abs && posix.dirname(k) === abs) parts.push(prop(k, nodes.get(k)));
            res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8' });
            res.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${parts.join('')}</d:multistatus>`);
            return;
        }
        if (req.method === 'GET') {
            seen.gets++;
            if (!node || node.dir) { res.writeHead(node ? 405 : 404); res.end(); return; }
            res.writeHead(200, { 'content-length': node.buf.length, 'content-type': node.type ?? 'application/octet-stream' });
            res.end(node.buf);
            return;
        }
        res.writeHead(405); res.end();
    });
    await new Promise((r) => server.listen(0, 'localhost', r));
    const port = server.address().port;
    return { seen, put, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
        viaFetch: (url, opts) => fetch(String(url).replace('https://cloud.example.com', `http://localhost:${port}`), opts) };
}
