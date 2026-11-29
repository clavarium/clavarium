/* One shared snippet: the site map. It is the home's main visual ([data-map])
   and the menu on every page (the "Menu" button opens it in a dialog).
   Green = feature, orange = use case. "#soon" = page not built yet. */
(function () {
  var F = [
    ['One machine each', 'isolated-agents.html', 'One VM per agent, or several in one.', 'agents stay apart', 'agents stay apart'],
    ['Choose what each sees', 'assets-and-keys.html', 'Keys, folders, accounts: given per agent, taken back.', 'accounts and folders', 'accounts and folders'],
    ['Work from your phone', 'parley.html', 'Chat with your agents from your phone or computer.', 'or computer', 'or computer'],
    ['Connect what you use', 'tether.html', 'Mail, contacts, calendar, files, browser, MCP.', 'mail, calendar, files, more', 'mail, calendar, files, more'],
    ['Speak, it answers', 'voice-boxes.html', 'Talk to your AI from any room.', 'with a voice box', 'with a voice box'],
    ['One room, several AIs', 'rooms.html', 'Several AIs in one room, hand-overs capped.', 'they work together', 'they work together']
  ];
  var U = [
    ['Help the whole family', 'family.html', 'Marcel, 82, talks to a box at home.'],
    ['Fix bugs, review code', 'coding-agents.html', 'Several agents in parallel, you review.'],
    ['Use AI hosted in Europe', 'data-sovereignty.html', 'Your server, a European AI provider.'],
    ['Ask aloud at home', 'home-and-voice.html', 'A voice assistant that runs at home.'],
    ['Sort mail, plan meetings', 'mail-and-calendar.html', 'It drafts; you approve what goes out.'],
    ['Separate work, home, club', 'work-home-club.html', 'One assistant per life, nothing crosses over.']
  ];
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function col(kind, label, items) {
    var c = el('nav', 'col ' + kind);
    c.setAttribute('aria-label', label);
    c.appendChild(el('p', 'lbl', label));
    items.forEach(function (it) {
      var a = el('a');
      a.href = it[1];
      a.title = it[2];
      var t = el('span', 'nm', it[0]);
      if (it[3]) t.appendChild(el('small', 'cmp', it[3]));
      if (it[4]) t.appendChild(el('small', 'cs', ' · ' + it[4]));
      a.appendChild(t);
      a.appendChild(el('span', 'go', '↗'));
      a.appendChild(el('span', 'tip', it[2]));
      c.appendChild(a);
    });
    return c;
  }
  function map() {
    var m = el('div', 'map');
    m.appendChild(col('f', 'Features', F));
    var hub = el('div', 'hub');
    var srv = el('div', 'srv');
    srv.appendChild(el('b', '', 'Your server'));
    var ag = el('div', 'agents');
    ['Claude Code', 'Codex', 'Mistral Vibe', 'Gemini CLI', 'OpenCode'].forEach(function (n) { ag.appendChild(el('span', '', n)); });
    srv.appendChild(ag);
    hub.appendChild(srv);
    m.appendChild(hub);
    m.appendChild(col('u', 'Use cases', U));
    var foot = el('nav', 'foot');
    foot.setAttribute('aria-label', 'Start here');
    [['FAQ', 'faq.html'], ['Security', 'security.html'], ['Built to last', 'built-to-last.html']].forEach(function (l) { var a = el('a', '', l[0]); a.href = l[1]; foot.appendChild(a); });
    m.appendChild(foot);
    return m;
  }
  document.querySelectorAll('[data-map]').forEach(function (h) { h.appendChild(map()); });

  /* the menu: the same map, plus the secondary pages */
  var dlg = el('dialog', 'mapdlg');
  dlg.setAttribute('aria-label', 'Site map');
  var bar = el('div', 'bar');
  bar.appendChild(el('b', '', 'Site map'));
  var x = el('button', 'x', '×');
  x.setAttribute('aria-label', 'Close');
  x.onclick = function () { dlg.close(); };
  bar.appendChild(x);
  dlg.appendChild(bar);
  dlg.appendChild(map());
  var row = el('nav', 'maprow');
  [['Home', 'index.html'], ['Install', 'install.html'], ['Roadmap', 'roadmap.html'], ['GitHub', 'https://github.com/clavarium/clavarium']]
    .forEach(function (l) { var a = el('a', '', l[0]); a.href = l[1]; row.appendChild(a); });
  dlg.appendChild(row);
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  document.body.appendChild(dlg);
  document.querySelectorAll('[data-open-map]').forEach(function (b) {
    b.onclick = function () { dlg.showModal(); };
  });

  /* copy buttons */
  document.querySelectorAll('.cmd button').forEach(function (b) {
    b.onclick = function () {
      var t = b.parentNode.querySelector('code').textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(
        function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1500); },
        function () { b.textContent = 'Select it'; });
    };
  });
})();

/* The demo's play button: starts the film and steps aside. */
document.querySelectorAll('.play').forEach(function (box) {
  var v = box.querySelector('video'), b = box.querySelector('.playbtn');
  if (!v || !b) return;
  b.addEventListener('click', function () { box.classList.add('on'); v.controls = true; v.play(); });
  v.addEventListener('play', function () { box.classList.add('on'); });
  /* Paused or ended: the big button comes back, so the state is plain; a tap on the film pauses it (phones hide their controls while it plays). */
  v.addEventListener('pause', function () { box.classList.remove('on'); });
  v.addEventListener('click', function (e) { if (!v.paused && box.classList.contains('explainer-play') && e.offsetY < v.clientHeight * 0.78) { e.preventDefault(); v.pause(); } });
  /* A pause button of its own while it plays (29-11): on a tablet or a phone, the player's bar may have none,
     and a tap only shows the bar. */
  if (box.classList.contains('explainer-play')) {
    var pz = document.createElement('button'); pz.type = 'button'; pz.className = 'pausebtn'; pz.setAttribute('aria-label', 'Pause the explainer');
    pz.innerHTML = '<span aria-hidden="true">&#10074;&#10074;</span> Pause';
    pz.addEventListener('click', function (e) { e.stopPropagation(); v.pause(); });
    box.appendChild(pz);
  }
});

  /* Every film says what it is: invented data, scripted agents. */
  document.querySelectorAll('video.demo').forEach(function (v) {
    var n = document.createElement('p'); n.className = 'film-note'; n.textContent = 'Demo: invented data, scripted agents.';
    var box = v.closest('.play');
    if (box) box.appendChild(n); else v.insertAdjacentElement('afterend', n);
  });
  /* The changing words of the home subtitle: they go round and round (24-11, its owner's ask). As accessibility asks of
     anything that moves for more than 5 s: they stop while the pointer or the focus is on them; a small button, shown on
     hover or focus, pauses them for good, and on a phone a tap on the words does it, and nothing moves for people who ask for less motion. Without script, the last ones stay. */
  document.querySelectorAll('[data-rotate]').forEach(function (box) {
    var words = box.children, last = words.length - 1, at = last, timer = null, held = false, stopped = false;
    var fit = function () { box.style.width = words[at].getBoundingClientRect().width + 'px'; };
    var show = function (i) { words[at].classList.remove('on'); at = i; words[at].classList.add('on'); fit(); };
    fit();
    window.addEventListener('resize', fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var line = box.parentNode;
    var pause = document.createElement('button');
    pause.type = 'button'; pause.className = 'rot-pause'; pause.setAttribute('aria-pressed', 'false');
    pause.setAttribute('aria-label', 'Pause the changing words'); pause.title = 'Pause';
    pause.textContent = '\u275a\u275a';
    line.appendChild(pause);
    var tick = function () { if (!held && !stopped) show(at === last ? 0 : at + 1); };
    var start = function () { if (!timer) timer = setInterval(tick, 2200); };
    var toggle = function () {
      stopped = !stopped;
      pause.setAttribute('aria-pressed', String(stopped));
      pause.setAttribute('aria-label', stopped ? 'Play the changing words' : 'Pause the changing words');
      pause.title = stopped ? 'Play' : 'Pause';
      pause.textContent = stopped ? '\u25b6' : '\u275a\u275a';
      line.classList.toggle('rot-stopped', stopped);
    };
    pause.addEventListener('click', toggle);
    /* On a phone, with no pointer to hover with: a tap on the changing words pauses them, or starts them again. */
    box.addEventListener('click', toggle);
    /* A pointer that can hover only: a tap on a phone also says "mouseenter", and nothing ever leaves after it. */
    if (!window.matchMedia || matchMedia('(hover: hover)').matches) {
      line.addEventListener('mouseenter', function () { held = true; });
      line.addEventListener('mouseleave', function () { held = false; });
    }
    line.addEventListener('focusin', function () { held = true; });
    line.addEventListener('focusout', function () { held = false; });
    show(0);
    start();
  });

/* REMARKS ON THE SITE (annotepage, 28-11): off for every visitor. The owner turns it on in their own browser by typing
   in the console:  annotepage.on()  (and annotepage.off() to stop). The choice is kept in this browser only. The key
   is in the page on purpose (open mode, as annotepage.com itself does): it reads and writes the review notes only,
   and only pages of https://clavarium.org may write with it. */
(function () {
  var FLAG = 'annotepage/on';
  function load() {
    if (document.querySelector('script[data-annotepage-on]')) return;
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/annotepage-client@2/dist/annotepage.js';
    s.setAttribute('data-server', 'https://api.annotepage.com/api.php');
    s.setAttribute('data-key', 'Xr-PorSCs-5SoXgLw4mi-BDfExKvFuXIcPaNbxHpkh4');
    s.setAttribute('data-annotepage-on', '');
    s.defer = true;
    document.body.appendChild(s);
  }
  window.annotepage = {
    on: function () { try { localStorage.setItem(FLAG, '1'); } catch (e) { /* private mode: this page only */ } load(); return 'on in this browser, on every page; annotepage.off() turns it off'; },
    off: function () { try { localStorage.removeItem(FLAG); } catch (e) { /* nothing kept */ } location.reload(); return 'off'; }
  };
  var wanted = false;
  try { wanted = localStorage.getItem(FLAG) === '1'; } catch (e) { /* stays off */ }
  if (wanted) { if (document.body) load(); else document.addEventListener('DOMContentLoaded', load); }
})();
