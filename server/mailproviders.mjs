/* PUBLIC MAIL PROVIDERS (17-12, the owner): an address there says nothing of a "domain" of one's own -- a Gmail user
 * writing to another Gmail user is not "inside", nor anyone else "outside". The one list; `name.*` stands for that
 * name under any country or generic ending (outlook.fr, yahoo.co.uk, gmx.de). */
export const PUBLIC_MAIL_PROVIDERS = Object.freeze([
    'gmail.com', 'googlemail.com', 'outlook.*', 'hotmail.*', 'live.*', 'msn.com', 'yahoo.*', 'icloud.com', 'me.com', 'mac.com',
    'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me', 'gmx.*', 'free.fr', 'orange.fr', 'wanadoo.fr', 'sfr.fr', 'neuf.fr',
    'laposte.net', 'aol.com', 'yandex.*', 'mail.com', 'zoho.com', 'tutanota.com', 'tuta.io', 'bbox.fr', 'numericable.fr',
]);
const exact = new Set(PUBLIC_MAIL_PROVIDERS.filter((d) => !d.endsWith('.*')));
const names = PUBLIC_MAIL_PROVIDERS.filter((d) => d.endsWith('.*')).map((d) => d.slice(0, -2));
/* An ending: a country (fr), a generic one (com, net), or both (co.uk, com.au). */
const ENDING = /^([a-z]{2,6}|(co|com|net|org|ne|or)\.[a-z]{2})$/;

/* Whether a domain (or an address) is a public provider's: the domain itself, never a subdomain of a company's. */
export function isPublicMailDomain(given) {
    const d = String(given ?? '').trim().toLowerCase().replace(/^.*@/, '').replace(/\.$/, '');
    if (!d) return false;
    if (exact.has(d)) return true;
    return names.some((n) => d.startsWith(`${n}.`) && ENDING.test(d.slice(n.length + 1)));
}
