/* A Tether call waiting for the owner, as the data of Parley's request card (demandes.mjs):
 * one sentence of what will happen, key facts, what to look at twice, the act's own verb;
 * irreversible when it leaves the owner's domain, deletes, or tells guests. Each text is a word
 * and its values ({k, v}): each screen says it in its own language (Parley's requestOf). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demandeView, HOLD_S } from '../server/demandes.mjs';
import { requestOf } from 'clavarium-parley/ui';
import { texts } from 'clavarium-parley/host';

const id = '11111111-2222-3333-4444-555555555555';
const q = (card, more = {}) => ({ id, verb: `${card.kind}.${card.action}`, detail: 'detail', target: { title: 'Work mailbox' }, card, ...more });
const en = (v) => requestOf(v, { words: texts('en'), locale: 'en-GB' });
const fr = (v) => requestOf(v, { words: texts('fr'), locale: 'fr-FR' });
const fact = (r, label) => r.facts.find((f) => f.label === label);
/* Every word it uses is in both dictionaries: none shows as its key. */
const keysOf = (x, found = new Set()) => { if (Array.isArray(x)) x.forEach((y) => keysOf(y, found)); else if (x && typeof x === 'object') { if (typeof x.k === 'string') found.add(x.k); Object.values(x).forEach((y) => keysOf(y, found)); } return found; };
const known = (v) => { for (const k of keysOf(v)) { assert.ok(Object.hasOwn(texts('en'), k), `en: ${k}`); assert.ok(Object.hasOwn(texts('fr'), k), `fr: ${k}`); } };

test('a mail sent outside: its sentence, its recipients marked, its text; irreversible, held with Undo', () => {
    const v = demandeView(q({ kind: 'mail', action: 'send', self: 'me@example.org', to: ['sales@example.com'], cc: ['books@example.org'], subject: 'Quote', body: 'Hello,\n**Yes** to option B.', files: [{ name: 'plan.pdf', kb: 240 }] }, { why: 'you asked' }));
    known(v);
    assert.equal(v.kind, 'mail');
    assert.deepEqual(v.title, { k: 'req-mail-send-to', v: { subject: { k: 'req-quoted', v: { text: 'Quote' } }, to: 'sales@example.com' } }, 'a word and its values; the data as it is');
    const r = en(v);
    assert.equal(r.title, 'Send “Quote” to sales@example.com');
    assert.equal(r.sub, 'Work mailbox · 2 lines · 1 attachment');
    assert.deepEqual(r.risk, ['Goes outside your domain']);
    assert.deepEqual(fact(r, 'To'), { label: 'To', chips: [{ text: 'sales@example.com', ext: true }] });
    assert.deepEqual(fact(r, 'Cc'), { label: 'Cc', chips: [{ text: 'books@example.org', ext: false }] });
    assert.equal(fact(r, 'Joined').text, 'plan.pdf (240 KB)');
    assert.equal(r.quote, 'Hello,\nYes to option B.', 'the Markdown marks taken off');
    assert.equal(r.irreversible, true);
    assert.deepEqual(r.yes, { id: `allow:${id}`, label: 'Send' });
    assert.deepEqual(r.no, { id: `deny:${id}`, label: 'No' }, 'Parley 0.17.122: a plain No');
    assert.equal(v.hold, HOLD_S);
    assert.equal(r.why, 'you asked');
    const f = fr(v);
    assert.equal(f.title, 'Envoyer « Quote » à sales@example.com');
    assert.equal(f.sub, 'Work mailbox · 2 lignes · 1 pièce jointe');
    assert.deepEqual(f.risk, ['Part hors de votre domaine']);
    assert.deepEqual([fact(f, 'À').chips[0].text, fact(f, 'Pièces jointes').text], ['sales@example.com', 'plan.pdf (240 Ko)']);
    assert.deepEqual([f.yes.label, f.no.label], ['Envoyer', 'Non']);
});

test('a mail inside the domain, or a draft: reversible', () => {
    assert.equal(demandeView(q({ kind: 'mail', action: 'send', self: 'me@example.org', to: ['you@example.org'], subject: 'Hi' })).irreversible, false);
    const draft = demandeView(q({ kind: 'mail', action: 'send', self: 'me@example.org', to: ['x@example.com'], subject: 'Hi', draft: true }));
    assert.equal(draft.irreversible, false);
    assert.equal(en(draft).yes.label, 'Save draft');
    assert.equal(fr(draft).yes.label, 'Enregistrer le brouillon');
});

test('an event moved: before -> after, its guests told; irreversible; days said by the screen', () => {
    const v = demandeView(q({ kind: 'calendar', action: 'update', start: '2030-01-10T15:00', end: '2030-01-10T16:00', about: { title: 'Project', start: '2030-01-08T10:00', end: '2030-01-08T11:00', where: 'Room 2', attendees: ['team@example.com', 'client@example.net'] } }));
    known(v);
    assert.deepEqual(v.before, [{ at: '2030-01-08T10:00', end: '2030-01-08T11:00' }, 'Room 2'], 'a day as ISO: the screen writes it');
    const r = en(v);
    assert.equal(r.title, 'Move “Project” to Thu 10 Jan · 15:00–16:00');
    assert.deepEqual(r.before, ['Tue 8 Jan · 10:00–11:00', 'Room 2']);
    assert.deepEqual(r.after, ['Thu 10 Jan · 15:00–16:00', 'Room 2']);
    assert.match(r.sub, /was Tue 8 Jan · 10:00–11:00 · 2 guests told/);
    assert.equal(r.yes.label, 'Move');
    assert.equal(r.irreversible, true);
    const f = fr(v);
    assert.equal(f.title, 'Déplacer « Project » au jeu. 10 janv. · 15:00–16:00');
    assert.match(f.sub, /avant : mar\. 8 janv\. · 10:00–11:00 · 2 invités prévenus/);
    assert.equal(f.yes.label, 'Déplacer');
});

test('a contact added is reversible; a file deleted is not; a rule offers "Always allow" behind the dots', () => {
    const add = demandeView(q({ kind: 'contacts', action: 'create', name: 'Ann Example', email: 'ann@example.com' }));
    assert.equal(en(add).title, 'Add Ann Example');
    assert.equal(fr(add).title, 'Ajouter Ann Example');
    assert.equal(en(add).yes.label, 'Add');
    assert.equal(add.irreversible, false);
    const del = demandeView(q({ kind: 'files', action: 'delete', path: 'drafts/old.txt' }, { rule: { value: 'drafts/' } }));
    known(del);
    assert.equal(en(del).title, 'Delete drafts/old.txt');
    assert.equal(del.irreversible, true);
    assert.deepEqual(en(del).others, [{ id: `always:${id}`, label: 'Always allow drafts/' }]);
    assert.deepEqual(fr(del).others, [{ id: `always:${id}`, label: 'Toujours autoriser drafts/' }]);
    const run = demandeView(q({ kind: 'terminal', action: 'run', command: 'sudo apt update' }, { target: { title: 'box' } }));
    assert.equal(en(run).title, 'Run a command on box');
    assert.equal(run.code, 'sudo apt update');
    assert.deepEqual(en(run).risk, ['As administrator']);
    assert.deepEqual(fr(run).risk, ['En administrateur']);
});

test('every kind and act: only words both dictionaries know', () => {
    const about = { title: 'Project', subject: 'Plan', from: 'Ann <ann@example.com>', date: '2030-01-08T10:00', start: '2030-01-08T10:00', end: '2030-01-08T11:00', attendees: ['a@example.com'], clashes: ['Lunch'], files: [{ name: 'a.pdf', kb: 2048 }], organizer: 'b@example.com' };
    const cards = [
        ...['send', 'reply', 'forward', 'move', 'flag', 'delete'].flatMap((action) => [{ kind: 'mail', action, about, to: ['x@example.com'], subject: 'S', at: '2030-01-09T08:00' }, { kind: 'mail', action, all: true, keep: 'none', draft: true }]),
        ...['respond', 'create', 'delete', 'update', 'attach'].flatMap((action) => [{ kind: 'calendar', action, about, answer: 'maybe', start: '2030-01-09T09:00', with: ['x@example.com'], self: 'me@example.org', files: [{ name: 'b.txt' }] }, { kind: 'calendar', action }]),
        ...['create', 'update', 'delete', 'attach'].map((action) => ({ kind: 'contacts', action })),
        ...['run', 'type', 'open'].map((action) => ({ kind: 'terminal', action })),
        ...['write', 'delete', 'move'].map((action) => ({ kind: 'files', action, path: 'a.txt', from: 'a', to: 'b', bytes: 12 })),
        { kind: 'browser', action: 'open', url: 'https://example.com' },
    ];
    for (const card of cards) {
        const v = demandeView(q(card, { rule: {} }));
        known(v);
        for (const r of [en(v), fr(v)]) assert.ok(r && r.title && !/req-/.test(JSON.stringify(r)), `${card.kind}.${card.action}: said, no key left`);
    }
    assert.equal(en(demandeView(q({ kind: 'calendar', action: 'respond', answer: 'decline', about }))).title, 'Decline “Project” (Tue 8 Jan · 10:00–11:00)');
    assert.equal(fr(demandeView(q({ kind: 'calendar', action: 'respond', answer: 'decline', about }))).title, 'Décliner « Project » (mar. 8 janv. · 10:00–11:00)');
});

test('a call without a card keeps its technical words', () => {
    const v = demandeView({ id, verb: 'screen.type', detail: 'hello' });
    assert.equal(v.title, 'screen.type hello');
    assert.equal(v.kind, 'other');
});

test('a contact changed or deleted: the card names who it is now (Tether reads it first, 05-11), not an id', async () => {
    const { demandeView } = await import('../server/demandes.mjs');
    const del = demandeView({ id: 'r9', card: { kind: 'contacts', action: 'delete', id: 'abc123', about: { name: 'Alice Martin', email: 'alice@example.com' } } });
    assert.match(JSON.stringify(del.title), /Alice Martin/);
    assert.ok(JSON.stringify(del.facts).includes('alice@example.com'));
    const up = demandeView({ id: 'r10', card: { kind: 'contacts', action: 'update', id: 'abc123', phone: '+33 6 00 00 00 00', about: { name: 'Alice Martin', email: 'alice@example.com' } } });
    assert.match(JSON.stringify(up.title), /Alice Martin/);
});

test('a reply card says to whom, with the address (06-11): the original sender, outside the domain marked', async () => {
    const { demandeView } = await import('../server/demandes.mjs');
    const v = demandeView({ id: 'r1', card: { kind: 'mail', action: 'reply', self: 'me@example.org', about: { from: 'Gabrielle <gabrielle@example.com>', subject: 'Pour Suez' }, body: 'Ok pour moi' } });
    const to = JSON.stringify(v.facts);
    assert.ok(to.includes('gabrielle@example.com'), to);
    assert.ok(to.includes('"ext":true'), 'outside the domain marked');
    assert.equal(v.irreversible, true);
    const all = demandeView({ id: 'r2', card: { kind: 'mail', action: 'reply', all: true, self: 'me@example.org', about: { from: 'a@example.org', to: ['me@example.org', 'b@example.org'], cc: ['c@example.com'] } } });
    const s = JSON.stringify(all.facts);
    assert.ok(s.includes('b@example.org') && s.includes('c@example.com') && !s.includes('"me@example.org"'), s);
    /* The original goes quoted under the answer (Tether's quoteReply): one line says so (06-11). */
    assert.deepEqual(v.facts.find((f) => f[0]?.k === 'req-fact-quoted'), [{ k: 'req-fact-quoted' }, { k: 'req-quoted-original' }]);
    known(v);
    const sent = demandeView({ id: 's1', card: { kind: 'mail', action: 'send', to: ['a@example.org'], subject: 'S' } });
    assert.ok(!sent.facts.some((f) => f[0]?.k === 'req-fact-quoted'), 'a new mail quotes nothing');
});

test('the mail a reply answers (about.ref): a chip under the title, « en réponse à ✉ Subject · sender »; forward, move, delete say theirs; no ref, none', () => {
    const ref = 'mail:work/CAF12%40mail.example.com?in=INBOX&uid=42';
    const reply = demandeView(q({ kind: 'mail', action: 'reply', self: 'me@example.org', about: { from: 'Plomberie <devis@example.com>', subject: 'Re: Fuite', ref }, body: 'Ok' }));
    known(reply);
    assert.deepEqual(reply.re, { ref, label: 'Re: Fuite', note: 'Plomberie' });
    assert.deepEqual(fr(reply).re, { ref, label: 'Re: Fuite', note: 'Plomberie', lead: '' }, 'Parley says « en réponse à » itself');
    const forward = demandeView(q({ kind: 'mail', action: 'forward', to: ['b@example.org'], about: { from: 'a@example.org', ref } }));
    known(forward);
    assert.equal(fr(forward).re.lead, 'transfert de');
    assert.equal(fr(forward).re.label, 'un message', 'no subject: a word');
    assert.equal(en(demandeView(q({ kind: 'mail', action: 'delete', about: { subject: 'Old', ref } }))).re.lead, 'the mail');
    assert.equal(demandeView(q({ kind: 'mail', action: 'reply', about: { subject: 'No ref' } })).re, undefined);
    assert.equal(demandeView(q({ kind: 'mail', action: 'send', to: ['b@example.org'], about: { ref } })).re, undefined, 'a new mail answers none');
    assert.equal(demandeView(q({ kind: 'mail', action: 'reply', about: { ref: 'https://example.com/x' } })).re, undefined, 'only a mail reference');
});

/* An external MCP server's tool (Tether's mcp card, 07-11): drawn as Parley's generic card (it has no mcp kind nor its
   words yet), each word with its English; its server, tool, kind, arguments in short and why. */
test('a call of an MCP server\'s tool: server, tool, kind, arguments in short, why; destructive is irreversible', () => {
    const args = [{ name: 'id', value: '42' }, { name: 'note', value: 'x'.repeat(400) }, ...Array.from({ length: 6 }, (_, i) => ({ name: `a${i}`, value: String(i) }))];
    const v = demandeView({ id, verb: 'mcp.call', detail: 'erase id=42', target: { title: 'CRM' }, why: 'the duplicate you named', rule: undefined,
        card: { kind: 'mcp', action: 'call', server: 'CRM', tool: 'erase', class: 'destructive', open: true, fresh: true, args } });
    assert.equal(v.kind, 'other', 'Parley\'s generic card');
    /* Each screen in its language (Parley 0.17.87 has the words). */
    const said = {
        en: ['Use erase on CRM', 'CRM · Deletes or overwrites', [['Server', 'CRM'], ['Tool', 'erase'], ['Kind', 'Deletes or overwrites']], ['New or changed on its server', 'May delete or overwrite', 'Reaches outside']],
        fr: ['Utiliser erase sur CRM', 'CRM · Supprime ou écrase', [['Serveur', 'CRM'], ['Outil', 'erase'], ['Nature', 'Supprime ou écrase']], ['Nouveau ou modifié sur son serveur', 'Peut supprimer ou écraser', 'Va à l’extérieur']],
    };
    for (const [lang, r] of [['en', en(v)], ['fr', fr(v)]]) {
        const [title, sub, facts, risk] = said[lang];
        assert.equal(r.title, title);
        assert.equal(r.sub, sub);
        assert.deepEqual(r.facts.map((f) => [f.label, f.text]), facts);
        assert.deepEqual(r.risk, risk);
        assert.equal(r.why, 'the duplicate you named');
        assert.equal(r.irreversible, true);
        assert.equal(r.others.length, 0, 'no Always for a destructive tool (Tether gives no rule)');
    }
    const lines = v.code.split('\n');
    assert.equal(lines[0], 'id: 42');
    assert.ok(lines[1].length < 180 && lines[1].endsWith('…'), 'a long value cut');
    assert.equal(lines.length, 7);
    assert.equal(lines[6], '… +2');
    assert.equal(fr(v).yes.label, 'Accepter');
});

test('a read tool, its title known, not fresh: reversible, no risk; Always offered when Tether gives the rule', () => {
    const v = demandeView({ id, verb: 'mcp.call', rule: { kind: 'tool', value: 'search' }, card: { kind: 'mcp', action: 'call', server: 'CRM', tool: 'search', title: 'Search contacts', class: 'read', args: [] } });
    const r = en(v);
    assert.equal(r.title, 'Use Search contacts on CRM');
    assert.equal(r.facts[1].text, 'Search contacts (search)');
    assert.deepEqual(r.risk, []);
    assert.equal(r.irreversible, false);
    assert.equal(r.code, '');
    assert.equal(r.others.length, 1);
    const w = en(demandeView({ id, verb: 'mcp.call', card: { kind: 'mcp', action: 'call', server: 'CRM', tool: 'update', class: 'write', open: true, args: [] } }));
    assert.deepEqual([w.sub, w.risk, w.irreversible], ['CRM · Writes', ['Reaches outside'], false]);
});

/* AN ACT IN A PAIRED BROWSER (browsers.mjs gives the tab, the script, the point in card.about): the tab by its title, its
   site; a script shown whole, irreversible. Parley has words for Open only: the others carry their English, and their
   French comes with the settings words (served with the chat screen's, talk.mjs). */
test('a browser act: « Cliquer dans l\'onglet … », « Exécuter un script dans … » with the script; the active tab when none named', async () => {
    const { settingsWords } = await import('../server/settingswords.mjs');
    const frAll = (v) => requestOf(v, { words: { ...texts('fr'), ...settingsWords('fr') }, locale: 'fr-FR' });
    const tab = { id: 7, title: 'Basket', url: 'https://shop.example.com/basket', site: 'shop.example.com' };
    const click = demandeView({ id, verb: 'browser.click', detail: '.buy', target: { title: 'Laptop' }, why: 'you asked to buy it', card: { kind: 'browser', action: 'click', selector: '.buy', about: { tab, selector: '.buy' } } });
    assert.equal(click.kind, 'browser');
    let r = en(click);
    assert.equal(r.title, 'Click in the tab « Basket »');
    assert.equal(r.sub, 'shop.example.com · Laptop');
    assert.deepEqual(r.facts.map((f) => [f.label, f.text]), [['Page', 'https://shop.example.com/basket'], ['Element', '.buy']]);
    assert.equal(r.yes.label, 'Click');
    assert.equal(r.irreversible, false);
    assert.equal(r.why, 'you asked to buy it');
    r = frAll(click);
    assert.equal(r.title, 'Cliquer dans l\'onglet « Basket »');
    assert.equal(r.yes.label, 'Cliquer');
    const script = 'document.querySelector(".buy").click();\nreturn document.title;';
    const ev = demandeView({ id, verb: 'browser.eval', detail: script, target: { title: 'Laptop' }, card: { kind: 'browser', action: 'eval', about: { tab, script } } });
    for (const [lang, f, title, risk, yes] of [['en', en, 'Run a script in « Basket »', 'Has this page\'s rights: it can do anything there', 'Run'], ['fr', frAll, 'Exécuter un script dans « Basket »', 'Droits de la page : il peut tout y faire', 'Lancer']]) {
        const x = f(ev);
        assert.equal(x.title, title, lang);
        assert.deepEqual(x.risk, [risk], lang);
        assert.equal(x.code, script, 'the script shown whole');
        assert.equal(x.irreversible, true, 'never in Accept all');
        assert.equal(x.yes.label, yes, lang);
        assert.equal(x.others.length, 0);
    }
    /* No tab named: the active one, said so; each act its own words. */
    const said = (action, more = {}) => frAll(demandeView({ id, verb: `browser.${action}`, card: { kind: 'browser', action, ...more } })).title;
    assert.equal(said('key', { key: 'Enter' }), 'Appuyer sur Enter dans l\'onglet actif');
    assert.equal(said('type', { text: 'hello' }), 'Écrire dans l\'onglet actif');
    assert.equal(said('scroll'), 'Défiler dans l\'onglet actif');
    assert.equal(said('drag'), 'Glisser dans l\'onglet actif');
    const drag = en(demandeView({ id, verb: 'browser.drag', card: { kind: 'browser', action: 'drag', about: { tab, from: '#a', to: '#b' } } }));
    assert.deepEqual([drag.before, drag.after], [['#a'], ['#b']]);
    const typed = en(demandeView({ id, verb: 'browser.type', card: { kind: 'browser', action: 'type', text: 'hello', about: { tab } } }));
    assert.equal(typed.quote, 'hello');
    /* Open keeps Parley's own word, with Always for its site. */
    const open = en(demandeView({ id, verb: 'browser.open', rule: { kind: 'site', value: 'example.com' }, target: { title: 'Laptop' }, card: { kind: 'browser', action: 'open', url: 'https://example.com/a' } }));
    assert.equal(open.title, 'Open https://example.com/a');
    assert.equal(open.others.length, 1);
    /* Every word of these cards is said in French. */
    const fr2 = { ...texts('fr'), ...settingsWords('fr') };
    for (const v of [click, ev]) for (const k of keysOf(v)) assert.ok(Object.hasOwn(fr2, k), `fr: ${k}`);
});

test('an event renamed, its time unchanged (or written another way): « Modifier », never « Déplacer » (16-12)', () => {
    const about = { title: 'Project', start: '2030-01-08T10:00', end: '2030-01-08T11:00' };
    for (const start of [undefined, '2030-01-08T10:00', '2030-01-08T10:00:00']) {
        const v = demandeView(q({ kind: 'calendar', action: 'update', title: 'Project kickoff', ...(start ? { start } : {}), about }));
        known(v);
        const r = fr(v);
        assert.doesNotMatch(r.title, /Déplacer/, `start ${start}`);
        assert.equal(r.yes.label, 'Modifier');
        assert.deepEqual(v.before, ['Project']); assert.deepEqual(v.after, ['Project kickoff']);
    }
    const moved = fr(demandeView(q({ kind: 'calendar', action: 'update', start: '2030-01-09T10:00', about })));
    assert.match(moved.title, /Déplacer/);
});

test('the conversation that asks: named on the card only when given (a caller that knows the person sees it)', () => {
    const card = { kind: 'mail', action: 'send', to: ['a@example.com'], subject: 'Hi' };
    assert.equal(demandeView(q(card), { conv: 'Famille' }).conv, 'Famille');
    for (const conv of [undefined, '', '  ']) assert.equal('conv' in demandeView(q(card), conv === undefined ? undefined : { conv }), false);
});

/* A SENDER AT A PUBLIC PROVIDER (17-12, the owner): Gmail, Outlook, Free... is nobody's own domain -- no « externe »,
   no "outside your domain"; a work address, its subdomains too, keeps them. */
test('from a public provider: no domain notion at all; from a work address (a subdomain too): outside said and marked', async () => {
    const { isPublicMailDomain, PUBLIC_MAIL_PROVIDERS } = await import('../server/mailproviders.mjs');
    /* (Made here, not written: an address at a real provider's domain is never in the code.) */
    const addr = (user, domain) => [user, domain].join('@');
    for (const d of ['gmail.com', 'outlook.fr', 'hotmail.co.uk', 'yahoo.com.br', 'gmx.de', 'proton.me', 'protonmail.ch', 'free.fr', addr('me', 'orange.fr'), 'tuta.io']) assert.equal(isPublicMailDomain(d), true, d);
    for (const d of ['example.org', 'mail.example.org', 'outlook.example.org', 'mail.gmail.com', 'gmail.example.com', '']) assert.equal(isPublicMailDomain(d), false, d);
    assert.ok(PUBLIC_MAIL_PROVIDERS.includes('numericable.fr'));
    const send = (self, to) => en(demandeView(q({ kind: 'mail', action: 'send', self, to, subject: 'Hi', body: 'Hello' })));
    const chipsOf = (r) => fact(r, 'To').chips;
    /* Gmail: neither the other Gmail user nor a company is "outside". */
    const gmail = send(addr('me', 'gmail.com'), [addr('friend', 'gmail.com'), 'sales@example.com']);
    assert.ok(!gmail.risk?.length, JSON.stringify(gmail.risk));
    assert.ok(chipsOf(gmail).every((c) => !c.ext), 'no externe chip');
    /* (17-12, the owner) But it leaves for real: irreversible, as any mail that leaves. A reply too. */
    assert.equal(gmail.irreversible, true, 'what leaves leaves');
    const reply = en(demandeView(q({ kind: 'mail', action: 'reply', self: addr('me', 'gmail.com'), about: { from: addr('friend', 'gmail.com'), subject: 'Plans' } })));
    assert.equal(reply.irreversible, true);
    assert.ok(!reply.risk?.length && fact(reply, 'To').chips.every((c) => !c.ext));
    const draft = en(demandeView(q({ kind: 'mail', action: 'send', self: addr('me', 'gmail.com'), to: ['sales@example.com'], subject: 'Hi', body: 'Hello', draft: true })));
    assert.equal(draft.irreversible, false, 'a draft stays a draft');
    const invite = en(demandeView(q({ kind: 'calendar', action: 'create', self: addr('me', 'outlook.fr'), title: 'Dinner', start: '2030-01-10T19:00', end: '2030-01-10T21:00', with: ['ann@example.com'] })));
    assert.ok(!(invite.risk ?? []).some((x) => /outside/i.test(x)), JSON.stringify(invite.risk));
    assert.ok(!(fact(invite, 'Guests')?.chips ?? []).some((c) => c.ext));
    const workInvite = en(demandeView(q({ kind: 'calendar', action: 'create', self: 'me@example.org', title: 'Dinner', start: '2030-01-10T19:00', end: '2030-01-10T21:00', with: ['ann@example.com'] })));
    assert.ok((workInvite.risk ?? []).some((x) => /outside/i.test(x)), 'from work: the invite outside is said');
    /* A work address: as before. */
    const inside = send('me@example.org', ['team@example.org']);
    assert.equal(inside.irreversible, false, 'inside the company: reversible, as before');
    assert.ok(!inside.risk?.length);
    const work = send('me@example.org', ['team@example.org', 'sales@example.com']);
    assert.deepEqual(work.risk, ['Goes outside your domain']);
    assert.deepEqual(chipsOf(work).map((c) => [c.text, Boolean(c.ext)]), [['team@example.org', false], ['sales@example.com', true]]);
    /* A subdomain of a company: its own domain still, the rest outside. */
    const sub = send('me@eu.example.org', ['ann@eu.example.org', 'sales@example.com']);
    assert.deepEqual(sub.risk, ['Goes outside your domain']);
    assert.deepEqual(chipsOf(sub).map((c) => Boolean(c.ext)), [false, true]);
});
