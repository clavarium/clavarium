/* Experimental install page (18-12): builds the settings file, writes it into the
   install image in the browser, or builds the install command. Nothing leaves the browser.
   The image comes in pieces (under 100 MB each, the GitHub limit) from the install-image
   repository's Pages; its manifest gives each piece's size, the whole image's SHA-256, and
   where the 4096-byte settings file sits in it (clavarium/settings.json, padded with spaces). */
(function () {
  'use strict';
  var BASE = 'https://clavarium.github.io/install-image/';
  var SLOT = 4096;
  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (q) { return Array.prototype.slice.call(document.querySelectorAll(q)); };
  var pick = function (name) { var el = document.querySelector('input[name=' + name + ']:checked'); return el ? el.value : ''; };
  var OCT = '(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
  /* The same rules as the stick's settings-v1 schema (install-image repository). */
  var RX = {
    name: /^([A-Za-z0-9]([A-Za-z0-9 ._-]{0,28}[A-Za-z0-9.])?)?$/,
    dom: /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/,
    host: new RegExp('^((([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,24})|((' + OCT + '\\.){3}' + OCT + '))$'),
    mail: /^[a-z0-9._+-]{1,64}@([a-z0-9-]{1,63}\.)+[a-z]{2,24}$/,
    user: /^[a-z_][a-z0-9_-]{0,31}$/,
    tz: /^([A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}|UTC)$/,
    key: /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/=]{40,}( [ -~]{0,100})?$/
  };
  var val = function (id) { return $(id).value.trim(); };
  /* A pasted URL keeps only its host: https://home.example.org/x -> home.example.org */
  var host = function (id) { return val(id).toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[\/?#].*$/, '').replace(/:\d+$/, ''); };
  /* Accents are typed freely; the stick takes plain letters (é -> e). */
  var plain = function (x) { return x.normalize('NFD').replace(/[̀-ͯ]/g, ''); };
  /* The stick's messages follow the locale's language (English when it has no translation). */
  var LANG = (navigator.language || 'en-US').toLowerCase().split('-')[0];
  var LOCALE = ({ fr: 'fr_FR', de: 'de_DE', es: 'es_ES', it: 'it_IT' })[LANG] || 'en_US';
  LOCALE += '.UTF-8';

  /* The cases that take a command, not an image. */
  function byCommand() { var k = pick('case'); return k === 'ubuntu' || k === 'cloud'; }
  /* THE FIRST QUESTION (19-12): try it (this computer only, a command) or install it for good; "add this machine"
     is a checkbox, for a stick or a VM image only (the image's join mode). */
  function mode() {
    if (pick('goal') === 'try') return 'trial';
    return ($('join').checked && !byCommand()) ? 'join' : 'main';
  }
  /* From outside: a relay, or this machine answers itself (the router sends 80 and 443 to it); a rented server
     always answers itself. The image takes no relay as "direct" (firstboot.sh: clavarium online --port). */
  function reach() { return pick('case') === 'cloud' ? 'direct' : pick('reach'); }

  /* THE ADMIN'S PASSWORD, CHOSEN (18-12): asked where nobody watches a terminal (a stick, a VM, a cloud server's
     post-install script); a command typed in a terminal shows a made one there. Only its bcrypt hash goes out,
     made in this browser at download (withPassword): the password never leaves the page. */
  function wantsPassword() {
    var k = pick('case');
    return mode() !== 'trial' && (k === 'pc' || k === 'vm' || (k === 'cloud' && pick('way') === 'script'));
  }
  function password() { return wantsPassword() ? $('mdp').value : ''; }
  /* ITS STRENGTH (18-12, the owner: "based on entropy"): zxcvbn (Dropbox, MIT) estimates how many guesses would
     find it -- words, names, dates, keyboard rows and l33t spellings counted for what they are -- and here, its
     own words too (the address, the e-mail). Score 4, ten billion guesses or more, is asked: the hash in the
     script could be tried offline. In the page, nothing sent. Not loaded yet (a moment): no score, no refusal
     by it; the download waits for it (withPassword). */
  var STRONG = 4;
  var SAYS = ['very weak', 'weak', 'fair', 'good', 'strong'];
  function strength(pw, s) {
    if (!pw || typeof window.zxcvbn !== 'function') return null;
    var own = [s && s.domain, 'clavarium'].concat((s && s.operators) || []).filter(Boolean);
    var r = window.zxcvbn(pw.slice(0, 100), own);
    var why = (r.feedback && (r.feedback.warning || (r.feedback.suggestions || [])[0])) || '';
    return { score: r.score, why: why.replace(/\.$/, '').toLowerCase() };
  }
  async function withPassword(s) {
    var pw = password();
    if (!pw) return s;
    var b = window.dcodeIO && window.dcodeIO.bcrypt;
    if (!b) throw new Error('the password could not be scrambled here (reload the page)');
    var f = strength(pw, s);
    if (!f || f.score < STRONG) throw new Error('the strength of the password could not be checked here (reload the page)');
    var hash = await new Promise(function (ok, no) { b.hash(pw, 12, function (e, h) { if (e) no(e); else ok(h); }); });
    if (!/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/.test(hash)) throw new Error('the password could not be scrambled here');
    s.password_hash = hash;
    return s;
  }

  function settings() {
    var m = mode(), stick = !byCommand();
    var s = { '$schema': 'https://clavarium.org/install/settings-v1.json', version: 1 };
    if (stick) s.name = plain(val('nom'));
    if (m !== 'trial') {
      s.domain = host('domaine');
      s.operators = ($('ops').value.match(/[^\s<>,;]+@[^\s<>,;]+/g) || []).map(function (x) { return x.toLowerCase(); });
    }
    if (m === 'main' && reach() === 'relay') s.relay = host('relais');
    if (m === 'main' && stick && reach() === 'relay') s.relay_user = val('compte');
    if (m === 'join') s.relay = host('principal');
    if (stick) { s.timezone = $('fuseau').value; s.locale = LOCALE; s.keyboard = $('clavier').value; }
    s.channel = $('canal').value;
    if (stick && val('cle')) s.ssh_key = val('cle');
    return s;
  }

  /* What is wrong, and in which field: [message, field id], or null. */
  function problem(s) {
    var m = mode();
    if (s.name !== undefined && (!/^[\p{L}\p{N} ._-]*$/u.test(val('nom')) || !RX.name.test(s.name))) return ['Name: letters, digits, spaces, dots or dashes.', 'nom'];
    if (s.domain !== undefined) {
      if (!s.domain) return [m === 'join' ? "Type this PC's address." : 'Type your address, or go back up and choose Try it.', 'domaine'];
      if (!RX.dom.test(s.domain)) return [m === 'join' ? 'Address: for example pc2.example.org' : 'Address: for example home.example.org', 'domaine'];
      if (!s.operators.length) return ['Type at least one email.', 'ops'];
      if (byCommand() && s.operators.length > 1) return ['One email here; add others later in Clavarium.', 'ops'];
      for (var i = 0; i < s.operators.length; i++) if (!RX.mail.test(s.operators[i])) return ['This email does not look right: ' + s.operators[i], 'ops'];
    }
    if (s.relay !== undefined) {
      var f = m === 'join' ? 'principal' : 'relais';
      if (!s.relay) return [m === 'join' ? 'Type the address of your main Clavarium.' : 'Type your relay: its name or IPv4 address.', f];
      if (!RX.host.test(s.relay)) return [m === 'join' ? 'Main Clavarium: for example main.example.org' : 'Relay: a name like relay.example.net, or an IPv4 address.', f];
    }
    var pw = password();
    var f = strength(pw, s);
    if (f && f.score < STRONG) return ['Choose a stronger admin password, or leave it empty.', 'mdp'];
    if (pw && new TextEncoder().encode(pw).length > 72) return ['Admin password: 72 characters at most.', 'mdp'];
    if (s.relay_user !== undefined && !RX.user.test(s.relay_user)) return ['Relay SSH account: a user name like root or ubuntu.', 'compte'];
    if (s.timezone !== undefined && !RX.tz.test(s.timezone)) return ['Time zone: for example Europe/Paris.', 'fuseau'];
    if (s.ssh_key && !RX.key.test(s.ssh_key)) return ['SSH key: one line, like ssh-ed25519 AAAA… you@laptop', 'cle'];
    return null;
  }

  function q(x) { return /^[A-Za-z0-9._@\/:+-]+$/.test(x) ? x : "'" + x.replace(/'/g, "'\\''") + "'"; }
  /* WHAT clavarium.org/install.sh TAKES (docs/install.sh, the script people run; checked 18-12 against it, not
     against deploy/install.sh): --local to try; --channel; and to go online in the same command --domain, --admin,
     with --relay (a relay passes visitors in) or --direct (this server answers on 80 and 443 itself). Those last go
     to `clavarium online`, which reads its questions from the keyboard. */
  function online(s) {
    var a = ['--domain', q(s.domain), '--admin', q(s.operators[0])];
    if (s.relay) a.push('--relay', q(s.relay)); else a.push('--direct');
    return a;
  }
  function args(s) {
    var a = s.domain ? online(s) : ['--local'];
    if (s.channel !== 'latest') a.push('--channel', s.channel);
    return a.join(' ');
  }
  function command(s) { return 'curl -fsSL https://clavarium.org/install.sh | sudo bash -s -- ' + args(s); }
  /* The post-install script: run once as root at the server's first start (cloud-init user data). No keyboard
     there: it installs (this machine only), then goes online by `clavarium online --port` itself, the chosen
     password's hash with it. Online fails (the domain does not point here yet): it says so in its log, and the
     same line run by hand later finishes it. */
  function script(s) {
    /* Fetched to a file, then run with no keyboard (18-12, a real run on a test VM): `curl … | bash -s -- < /dev/null`
       gave bash /dev/null in place of the pipe, so nothing was installed (curl: failure writing output). */
    var install = 'bash /root/clavarium-install.sh' + (s.channel !== 'latest' ? ' --channel ' + s.channel : '');
    var lines = ['#!/bin/bash',
      '# Clavarium setup, made by clavarium.org/install-new.html. Runs once, as root,',
      '# at the server\'s first start. What it did: /var/log/clavarium-setup.log',
      'set -euo pipefail',
      'exec >> /var/log/clavarium-setup.log 2>&1',
      'echo "clavarium-setup: start $(date -u +%FT%TZ)"',
      '# The network first: up to 10 minutes.',
      'for i in $(seq 1 60); do curl -fsSI https://clavarium.org/ >/dev/null && break; sleep 10; done',
      'curl -fsSL --retry 5 -o /root/clavarium-install.sh https://clavarium.org/install.sh',
      install + ' < /dev/null'];
    if (s.domain) {
      var on = ['/usr/local/bin/clavarium', 'online', '--port', '--domain', q(s.domain), '--admin', q(s.operators[0]), '--yes'];
      if (s.password_hash) on.push('--password-hash', q(s.password_hash));
      lines.push('# Online: HTTPS on ports 80 and 443 of this server, its administrator.', on.join(' ') + ' < /dev/null');
    }
    lines.push('echo "clavarium-setup: done $(date -u +%FT%TZ)"', '');
    return lines.join('\n');
  }

  function slug(s) { return (s.name || 'clavarium').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'clavarium'; }

  var busy = false, touched = false;
  function refresh() {
    var m = mode(), k = pick('case'), w = k === 'cloud' ? pick('way') : 'ssh', g = pick('goal'), r = reach();
    $$('[data-for],[data-case],[data-way],[data-goal],[data-reach]').forEach(function (el) {
      el.hidden = (el.dataset.goal && el.dataset.goal !== g) ||
                  (g === 'install' && el.dataset.for && el.dataset.for.split(' ').indexOf(m) < 0) ||
                  (el.dataset.case && el.dataset.case.split(' ').indexOf(k) < 0) ||
                  (el.dataset.way && el.dataset.way !== w) ||
                  (el.dataset.reach && el.dataset.reach !== r);
    });
    $('domaine').placeholder = m === 'join' ? 'pc2.example.org' : 'home.example.org';
    $('pwrow').hidden = !wantsPassword();
    $('mdp').type = $('mdpvoir').checked ? 'text' : 'password';
    var s = settings(), p = problem(s), e = p ? p[0] : '';
    var pf = strength(password(), s);
    $('mdpforce').hidden = !pf;
    if (pf) { $('mdpbar').value = Math.max(pf.score, 0.4); $('mdpdit').textContent = SAYS[pf.score]; }
    $('mdpwhy').hidden = !(pf && pf.score < STRONG);
    $('mdpwhy').textContent = pf && pf.score < STRONG ? (pf.why ? pf.why.charAt(0).toUpperCase() + pf.why.slice(1) + '. ' : '') + 'A few unusual words make it strong.' : '';
    $$('#f [aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
    if (p && touched) { $(p[1]).setAttribute('aria-invalid', 'true'); $(p[1]).setAttribute('aria-describedby', 'err'); }
    /* The password's own reason is under its field (18-12 review): not said twice. */
    var near = p && p[1] === 'mdp';
    $('mdp').setAttribute('aria-describedby', 'mdpdit mdpwhy');
    $('err').hidden = !(e && touched) || near; $('err').textContent = touched && !near ? e : '';
    $('json').textContent = JSON.stringify(password() ? Object.assign({}, s, { password_hash: '(scrambled when you download)' }) : s, null, 2);
    $('dl').setAttribute('aria-disabled', String(!!e || busy));
    $('cmd').textContent = e ? '' : command(s);
    if (e) $('cmd').parentNode.hidden = true; $('cmd').parentNode.querySelector('button').disabled = !!e;
    $('dlscript').setAttribute('aria-disabled', String(!!e));
    $('cmdwait').hidden = !e;
  }

  function stage(t, pct) { $('stage').textContent = t; if (pct !== undefined) $('bar').style.width = pct + '%'; }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  async function fetchInto(url, img, at, size, onBytes) {
    var r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('download failed (' + r.status + ')');
    var rd = r.body.getReader(), got = 0;
    for (;;) {
      var c = await rd.read();
      if (c.done) break;
      if (got + c.value.length > size) throw new Error('a piece is larger than announced');
      img.set(c.value, at + got); got += c.value.length; onBytes(c.value.length);
    }
    if (got !== size) throw new Error('a piece is incomplete');
  }

  async function build() {
    if (busy) return;
    var s = settings();
    if (problem(s)) { touched = true; refresh(); return; }
    try { s = await withPassword(s); } catch (err) { $('err').hidden = false; $('err').textContent = 'Not done: ' + err.message + '.'; return; }
    var text = JSON.stringify(s, null, 2) + '\n', bytes = new TextEncoder().encode(text);
    if (bytes.length > SLOT) { $('err').hidden = false; $('err').textContent = 'Settings too long.'; return; }
    busy = true; refresh(); $('done').hidden = true; $('prog').hidden = false;
    try {
      stage('Getting the image list…', 0);
      var r = await fetch(BASE + 'manifest.json', { cache: 'no-store' });
      if (!r.ok) throw new Error('the image is not published yet');
      var man = await r.json();
      if (!man || !man.parts || !man.size || !/^[0-9a-f]{64}$/.test(man.sha256) || typeof man.settings_offset !== 'number') throw new Error('the image list is not readable');
      var img = new Uint8Array(man.size), at = 0, done = 0;
      for (var i = 0; i < man.parts.length; i++) {
        var p = man.parts[i];
        stage('Downloading part ' + (i + 1) + ' of ' + man.parts.length + '…');
        await fetchInto(BASE + p.name, img, at, p.size, function (n) { done += n; $('bar').style.width = Math.round(done / man.size * 90) + '%'; });
        at += p.size;
      }
      if (at !== man.size) throw new Error('the pieces do not add up');
      stage('Checking the checksum…', 92);
      var sum = hex(await crypto.subtle.digest('SHA-256', img));
      if (sum !== man.sha256) throw new Error('the checksum does not match; nothing was saved');
      var o = man.settings_offset;
      if (img[o] !== 0x7b) throw new Error('this image has no settings slot');
      stage('Adding your settings…', 96);
      img.fill(0x20, o, o + SLOT); img.set(bytes, o);
      var name = 'clavarium-install-' + slug(s) + '.img';
      var url = URL.createObjectURL(new Blob([img], { type: 'application/octet-stream' }));
      var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      $('fname').textContent = name; $('sum').textContent = 'sha256 ' + sum.slice(0, 8) + '…' + sum.slice(-6);
      $('prog').hidden = true; $('done').hidden = false;
    } catch (err) {
      $('prog').hidden = true; $('err').hidden = false;
      $('err').textContent = 'Not done: ' + (err && err.message ? err.message : 'download failed') + '.';
      busy = false; $('dl').setAttribute('aria-disabled', 'false'); return;
    }
    busy = false; refresh();
  }

  /* Time zones: the browser's list, the browser's own zone first chosen. */
  (function () {
    var here = 'Europe/Paris', list;
    try { here = Intl.DateTimeFormat().resolvedOptions().timeZone || here; } catch (e) { /* keep Paris */ }
    try { list = Intl.supportedValuesOf('timeZone'); } catch (e) { list = ['UTC', 'Europe/Paris']; }
    if (list.indexOf(here) < 0) list = list.concat(here);
    if (list.indexOf('UTC') < 0) list = list.concat('UTC');
    list.filter(function (z) { return RX.tz.test(z); }).sort().forEach(function (z) {
      var o = document.createElement('option'); o.value = o.textContent = z; o.selected = z === here; $('fuseau').appendChild(o);
    });
    /* Keyboard: from the browser's language (fr-BE -> be, de-CH -> ch, en-GB -> gb). */
    var l = (navigator.language || 'en-US').toLowerCase(), c = l.split('-')[1] || '', g = l.split('-')[0];
    var kb = c === 'be' ? 'be' : c === 'ch' ? 'ch' : c === 'gb' ? 'gb' : ({ fr: 'fr', de: 'de', es: 'es', it: 'it' })[g] || 'us';
    $('clavier').value = kb;
  })();

  /* The image's size, from its manifest, on the button. */
  fetch(BASE + 'manifest.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (man) {
    if (man && man.size > 0) $('dl').textContent = 'Download your install image (' + Math.max(10, Math.round(man.size / 1e7) * 10) + ' MB)';
  }).catch(function () { /* the button keeps its text */ });

  var main = document.querySelector('main');
  main.addEventListener('input', function () { if (!busy) $('done').hidden = true; refresh(); });
  main.addEventListener('change', function () { if (!busy) $('done').hidden = true; refresh(); });
  $('f').addEventListener('focusout', function () { touched = true; refresh(); });
  $('dl').addEventListener('click', build);
  /* "How to choose?", "how to check?", "how to get one?": open the panel they point to, then go there. */
  $$('a[data-open]').forEach(function (a) {
    a.addEventListener('click', function (ev) {
      var d = document.querySelector(a.getAttribute('href'));
      if (!d) return;
      ev.preventDefault(); d.open = true; d.scrollIntoView({ block: 'start' });
    });
  });
  $('dlscript').addEventListener('click', async function () {
    var s = settings(); if (problem(s)) { touched = true; refresh(); return; }
    try { s = await withPassword(s); } catch (err) { $('err').hidden = false; $('err').textContent = 'Not done: ' + err.message + '.'; return; }
    var url = URL.createObjectURL(new Blob([script(s)], { type: 'text/x-shellscript' }));
    var a = document.createElement('a'); a.href = url; a.download = 'clavarium-setup.sh'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  });
  refresh();
})();
