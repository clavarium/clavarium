/* THE INTERACTIVE DISPLAY AS AN ASSET (its pieces; app.js places them): the form that makes one in "New asset" (layout, style,
 * who opens it, name), and the settings of one opened in Assets (open, code, template, who opens it). Everything goes
 * through /api/pages (server/pagehttp.mjs), which is filtered by the one access decision. The name of the function is the
 * server's (PAGE_NAME, pages.mjs), read from GET /api/pages: nothing here writes it.
 *
 * Text only: every name and title is set as text. Words come from the page's label file (`say(key, english)`),
 * English and short (CONVENTIONS section 8). */
(() => {
    const ACCESS_NOTE = { account: ['set-pg-a-account', 'Signed in'], code: ['set-pg-a-code', 'Screen code'], none: ['set-pg-a-none', 'Open to all'] };
    /* A screen code is shown once: kept here until the person says it was noted. */
    const codes = new Map();
    /* The QR of each screen's address, asked once. */
    const qrs = new Map();
    const state = { name: '', pages: [], templates: [], accesses: ['account', 'code', 'none'] };

    const h = (tag, props = {}, ...kids) => {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); }
        e.append(...kids.flat().filter((x) => x != null && x !== false));
        return e;
    };
    async function call(method, path, body) {
        const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(data.error || `Error ${r.status}`); e.status = r.status; throw e; }
        return data;
    }
    /* A card or a select picked redraws its form: the focus goes back to the same control, so a keyboard does not start over. */
    const keepFocus = (root, paint) => {
        const on = root.contains(document.activeElement) ? document.activeElement : null;
        const key = on ? [on.tagName, on.dataset.id, on.dataset.act, on.getAttribute('aria-label')] : null;
        paint();
        if (!key) return;
        const same = [...root.querySelectorAll(key[0].toLowerCase())].find((e) => e.dataset.id === key[1] && e.dataset.act === key[2] && e.getAttribute('aria-label') === key[3]);
        same?.focus();
    };
    const word = (say, [key, english]) => say(key, english);
    const row = (name, control) => h('div', { class: 'set-row' }, h('div', { class: 'set-what' }, h('b', {}, name)), h('div', { class: 'set-control' }, control));

    /* THE ONE CHOICE: a card per template of the server's table, a real screenshot of it and one line. `picked`: the id on now
       ('' for an older pair no template names); `onPick(id)`. A template added to the table shows up here by itself. */
    const templateCards = (say, picked, onPick) => h('div', { class: 'pages-cards', role: 'radiogroup', 'aria-label': say('set-pg-template', 'Template') },
        state.templates.map((t) => h('button', { type: 'button', role: 'radio', class: 'pages-card', 'data-id': t.id, 'aria-checked': String(picked === t.id), onclick: () => onPick(t.id) },
            h('span', { class: 'pages-thumb' }, h('img', { src: t.preview, alt: '', loading: 'lazy', width: '480', height: '300' })),
            h('b', {}, say(`set-pg-k-${t.id}`, t.name)), h('small', {}, say(`set-pg-kd-${t.id}`, t.about)))));
    const shareLine = (say, access) => (access === 'none' ? say('set-pg-share-none', 'Anyone can see what the AI sends here.') : say('set-pg-share-code', 'Anyone with the code can see what the AI sends here.'));

    /* Read the list: the server's name for the function, the templates, the screens this person sees. '' name: not there. */
    async function load() {
        let data;
        try { data = await call('GET', '/api/pages'); } catch { state.name = ''; state.pages = []; return state; }
        state.name = String(data.name ?? '');
        state.pages = data.pages ?? []; state.templates = data.templates ?? []; state.accesses = data.accesses ?? state.accesses;
        return state;
    }

    /* The form of "New asset": `say` the label file; `onMade(page, code)` once made (the code, shown once, for a code screen). */
    function form({ say, onMade, onError = () => {} }) {
        const pick = { template: state.templates[0]?.id ?? 'plain', access: 'account' };
        const root = h('div', { class: 'as-form pages-form', 'data-kind': 'page' });
        const title = h('input', { maxlength: '40', placeholder: say('set-pg-name', 'Name'), 'aria-label': say('set-pg-name', 'Name') });
        /* A code or no sign-in shows what the AI sends: asked before it is made, whatever else was or was not done. */
        const draw = (confirming = false) => keepFocus(root, () => {
            const kept = title.value;
            root.replaceChildren(...[
                row(say('set-pg-template', 'Template'), null), templateCards(say, pick.template, (id) => { pick.template = id; draw(); }),
                row(say('set-pg-who', 'Who opens it'), h('select', { 'aria-label': say('set-pg-who', 'Who opens it'), onchange: (e) => { pick.access = e.target.value; draw(); } },
                    state.accesses.map((a) => h('option', { value: a, selected: pick.access === a }, ACCESS_NOTE[a] ? word(say, ACCESS_NOTE[a]) : a)))),
                h('p', { class: 'hint pages-touch' }, say('set-pg-touch', 'Touches on this screen are sent to the AI, nothing else.')),
                row(say('set-pg-name', 'Name'), title),
                confirming ? h('div', { class: 'callout confirm', role: 'alert' }, h('p', {}, shareLine(say, pick.access)),
                    h('div', { class: 'action-row' }, h('button', { type: 'button', onclick: () => draw() }, say('set-pg-cancel', 'Cancel')),
                        h('button', { type: 'button', class: 'primary', 'data-act': 'share', onclick: create }, say('set-pg-continue', 'Continue'))))
                    : h('div', { class: 'action-row' }, h('button', { type: 'button', class: 'primary', 'data-act': 'create', onclick: ask }, say('set-pg-create', 'Create')))].filter(Boolean));
            title.value = kept;
            if (confirming) root.querySelector('.callout.confirm')?.scrollIntoView({ block: 'center' });
        });
        const ask = () => { if (pick.access === 'account') create(); else draw(true); };
        const create = async () => {
            root.querySelectorAll('button').forEach((x) => { x.disabled = true; });
            try {
                const r = await call('POST', '/api/pages', { title: title.value.trim() || undefined, ...pick, ...(pick.access === 'account' ? {} : { share: true }) });
                title.value = '';
                if (r.code) codes.set(r.page.id, r.code);
                await onMade(r.page, r.code ?? '');
            } catch (error) { onError(error.message); }
            draw();
        };
        draw();
        return root;
    }

    /* The settings of one, in its asset panel. `reload()` paints the panel again; `onError(message)`. */
    function panel(p, { say, reload, onError = () => {} }) {
        const root = h('div', { class: 'pages-panel' });
        const act = (fn) => async () => { try { await fn(); await reload(); } catch (error) { onError(error.message); } };
        const mark = (r) => { if (r?.code) codes.set(p.id, r.code); else codes.delete(p.id); };
        const draw = (confirming = '') => keepFocus(root, () => {
            const kids = [];
            if (codes.get(p.id)) kids.push(h('div', { class: 'callout pages-once', role: 'status' },
                h('p', {}, say('set-pg-code-once', 'Screen code. Shown once: revoke to get a new one.')),
                h('p', { class: 'pages-code', 'aria-label': say('set-pg-code', 'Screen code') }, codes.get(p.id)),
                h('div', { class: 'action-row' }, h('button', { type: 'button', class: 'primary pages-got', onclick: () => { codes.delete(p.id); draw(); } }, say('set-pg-noted', 'I have noted it')))));
            const kit = state.templates.find((t) => t.id === p.kit);
            const line = [kit ? say(`set-pg-k-${kit.id}`, kit.name) : '', ACCESS_NOTE[p.access] ? word(say, ACCESS_NOTE[p.access]) : p.access, p.screens ? `${p.screens} ${say('set-pg-on', 'on')}` : ''].filter(Boolean).join(' · ');
            kids.push(h('p', { class: 'hint' }, line));
            /* The address, whole, and its QR (drawn by the server from the same text): the link of Open, never the code. */
            const url = new URL(`/c/page/${p.id}`, location.origin).href;
            const qrBox = h('div', { class: 'pages-qr', 'aria-label': say('set-pg-qr', 'QR code') });
            if (qrs.has(p.id)) qrBox.innerHTML = qrs.get(p.id);
            else call('GET', `/api/pages/${p.id}/qr?origin=${encodeURIComponent(location.origin)}`).then((r) => { qrs.set(p.id, String(r.qr ?? '')); qrBox.innerHTML = qrs.get(p.id); }).catch(() => {});
            const copy = h('button', { type: 'button', 'data-act': 'copy', onclick: async (e) => {
                try { await navigator.clipboard.writeText(url); e.target.textContent = say('set-pg-copied', 'Copied'); setTimeout(() => { e.target.textContent = say('set-pg-copy', 'Copy'); }, 1500); } catch { /* no clipboard: the address is selectable */ }
            } }, say('set-pg-copy', 'Copy'));
            kids.push(h('div', { class: 'pages-link' }, h('div', { class: 'pages-url' }, h('code', { 'aria-label': say('set-pg-link', 'Address') }, url), copy), qrBox));
            const open = h('a', { class: 'button', href: `/c/page/${p.id}`, target: '_blank', rel: 'noopener', 'data-act': 'open' }, say('set-pg-open', 'Open'));
            const actions = [open];
            if (p.write !== false && p.access !== 'account') actions.push(h('button', { type: 'button', 'data-act': 'revoke', onclick: () => draw('revoke') }, say('set-pg-revoke', 'Revoke')));
            kids.push(h('div', { class: 'action-row' }, actions));
            /* Revoking cuts the screens open now and makes a new code: asked first (a confirm, CONVENTIONS section 8). */
            if (confirming === 'revoke') kids.push(h('div', { class: 'callout confirm', role: 'alert' }, h('p', {}, say('set-pg-revoke-ask', 'Screens open now are cut. A new code is shown once.')),
                h('div', { class: 'action-row' }, h('button', { type: 'button', 'data-act': 'cancel-revoke', onclick: () => draw() }, say('set-pg-cancel', 'Cancel')),
                    h('button', { type: 'button', class: 'primary', 'data-act': 'revoke-go', onclick: act(async () => { mark(await call('POST', `/api/pages/${p.id}/revoke`)); }) }, say('set-pg-revoke', 'Revoke')))));
            if (p.write !== false) {
                const title = h('input', { maxlength: '40', value: p.title, 'aria-label': say('set-pg-name', 'Name'), onchange: (e) => act(() => call('PUT', `/api/pages/${p.id}`, { title: e.target.value }))() });
                const who = h('select', { 'aria-label': say('set-pg-who', 'Who opens it'), 'data-act': 'who', onchange: (e) => {
                    const to = e.target.value;
                    if (to !== 'account' && to !== p.access) { draw(to); return; }
                    act(async () => { mark(await call('PUT', `/api/pages/${p.id}`, { access: to })); })();
                } }, state.accesses.map((a) => h('option', { value: a, selected: (confirming === 'revoke' ? p.access : (confirming || p.access)) === a }, ACCESS_NOTE[a] ? word(say, ACCESS_NOTE[a]) : a)));
                kids.push(row(say('set-pg-template', 'Template'), null), templateCards(say, p.kit, (id) => act(() => call('PUT', `/api/pages/${p.id}`, { template: id }))()), row(say('set-pg-who', 'Who opens it'), who), row(say('set-pg-name', 'Name'), title));
                kids.push(h('p', { class: 'hint pages-touch' }, say('set-pg-touch', 'Touches on this screen are sent to the AI, nothing else.')));
                if (confirming && confirming !== 'revoke') kids.push(h('div', { class: 'callout confirm' }, h('p', {}, shareLine(say, confirming)),
                    h('div', { class: 'action-row' }, h('button', { type: 'button', 'data-act': 'cancel-share', onclick: () => draw() }, say('set-pg-cancel', 'Cancel')),
                        h('button', { type: 'button', class: 'primary', 'data-act': 'share', onclick: act(async () => { mark(await call('PUT', `/api/pages/${p.id}`, { access: confirming, share: true })); }) }, say('set-pg-continue', 'Continue')))));
            }
            root.replaceChildren(...kids);
            if (confirming) root.querySelector('.callout.confirm')?.scrollIntoView({ block: 'center' });
        });
        draw();
        return root;
    }

    /* A conversation put on one, or taken off: the link, made here as anywhere an asset is given. */
    const codeOf = (id) => codes.get(id) ?? '';
    const attach = (id, conversation, on, share) => call('POST', `/api/pages/${id}/${on ? 'attach' : 'detach'}`, { conversation, ...(on ? { share } : {}) });
    const remove = (id) => call('DELETE', `/api/pages/${id}`);

    globalThis.clavariumPages = { state, load, form, panel, attach, remove, codeOf };
})();
