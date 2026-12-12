/* THE FRONT'S CADDYFILE, owned by Clavarium (#528). install.sh writes it; the updater writes it
   again at each turn from the same text, so a machine installed long ago has what a new one has
   (the maintenance page, a changed TLS setting...). Nobody edits it by hand: the operators have no
   shell on the server. The one source is the heredoc in deploy/install.sh, read from the release
   that runs: what changes there changes here, nothing to keep in step.
   What differs between machines is read back from the file in place: its domain, whether it sits
   behind a relay (it listens on the loopback only), and the probe's token. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const INSTALL_SH = fileURLToPath(new URL('install.sh', import.meta.url));

/* The text between `cat > /etc/caddy/Caddyfile <<CADDY` and `CADDY`, as the shell has it before it
   substitutes: $DOMAIN, $BIND, $PROBE (the heredoc is not quoted: the shell changes nothing else in it, \" stays). */
export function caddyTemplate(installSh = readFileSync(INSTALL_SH, 'utf8')) {
    const m = /cat > \/etc\/caddy\/Caddyfile <<CADDY\n([\s\S]*?)\nCADDY\n/.exec(installSh);
    if (!m) throw new Error('install.sh has no Caddyfile');
    return `${m[1]}\n`;
}

/* What the shell would write, for this machine. A domain or a token that could change the file's
   meaning is refused: only what install.sh itself accepts goes in. */
export function renderCaddyfile({ domain, relay = false, probe }, template = caddyTemplate()) {
    if (!/^[a-z0-9.-]+$/i.test(domain ?? '')) throw new Error(`not a domain: ${JSON.stringify(domain)}`);
    if (!/^[0-9a-f]{32}$/.test(probe ?? '')) throw new Error('the probe token is not 32 hex digits');
    const bind = relay ? '\tbind 127.0.0.1' : '';
    return template
        .replaceAll('$DOMAIN', domain)
        .replaceAll('$BIND', bind)
        .replaceAll('$PROBE', probe); // \" stays as it is: in a heredoc the shell keeps it (Caddy reads it)
}

/* What makes this machine's file its own, read from the file in place; null when it is not one
   Clavarium wrote (no site of a domain): then it is left as it is, and said. */
export function readCaddyfile(text) {
    const site = /^([a-z0-9.-]+) \{\s*$/im.exec(text);
    if (!site) return null;
    return {
        domain: site[1],
        relay: /^\s*bind 127\.0\.0\.1\s*$/m.test(text),
        probe: /respond "([0-9a-f]{32})" 200/.exec(text)?.[1] ?? null,
    };
}
