/* THE QUESTION BESIDE ITS ANSWERS (#718, 22-12): when a card waiting for an answer has scrolled out of sight, Parley
 * puts its choices in the bar above the box -- and they were there with no question. Here, one line of the question
 * sits right above them (cut with an ellipsis when long); a tap goes back to the card in the thread and lights it for a
 * moment, where it is read whole. Shown only while those answers are shown: when the card's own buttons are in sight, no
 * line, nothing twice.
 *
 * Pure: questionOf(text) -> the words of a card's question on one line ('' when none).
 * In a page: install(), once; setWords(say) for the screen's language. */
((root) => {
    const FLASH_MS = 1600;
    const questionOf = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
    let say = (key, fallback) => fallback;

    /* The latest card still asking, with its choices, in a chat. */
    const card = (parley) => [...parley.querySelectorAll('.parley-said[data-asking="true"]')].filter((b) => b.querySelector('.parley-choices')).at(-1) ?? null;

    /* Its words alone: without who says it, its buttons, its answer or its closing. */
    function wordsOf(bubble) {
        const copy = bubble.cloneNode(true);
        for (const n of copy.querySelectorAll('.parley-who, .parley-choices, button, .parley-answered, .parley-answered-others, .parley-closed, .parley-react-open, .parley-label, .parley-inreply, .parley-by-why, .tag-marks, .tag-editor')) n.remove();
        return questionOf(copy.textContent);
    }

    function paint(bar) {
        const parley = bar.closest('.parley');
        const line = bar.previousElementSibling?.classList?.contains('ask-line') ? bar.previousElementSibling : null;
        const showing = !bar.hidden && bar.dataset.empty !== 'true' && bar.dataset.choices !== 'seen' && Boolean(bar.querySelector('.parley-answer'));
        const asked = showing && parley ? card(parley) : null;
        const words = asked ? wordsOf(asked) : '';
        if (!words) { if (line && !line.hidden) line.hidden = true; return; }
        const at = line ?? bar.parentNode.insertBefore(Object.assign(root.document.createElement('button'), { type: 'button', className: 'ask-line' }), bar);
        if (at.dataset.words !== words) {
            at.dataset.words = words;
            const text = root.document.createElement('span'); text.className = 'ask-line-text'; text.textContent = words;
            const up = root.document.createElement('span'); up.className = 'ask-line-up'; up.setAttribute('aria-hidden', 'true'); up.textContent = '↑';
            at.replaceChildren(up, text);
            at.title = words;
        }
        at.setAttribute('aria-label', `${say('ask-line-go', 'Go to the card in the thread')}: ${words}`);
        at.onclick = () => {
            const target = card(parley) ?? asked;
            if (!target) return;
            target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            target.classList.add('parley-flash'); root.setTimeout(() => target.classList.remove('parley-flash'), FLASH_MS);
        };
        if (at.hidden) at.hidden = false;
    }

    function install() {
        const all = () => { for (const bar of root.document.querySelectorAll('.parley-quick')) paint(bar); };
        let queued = false;
        const later = () => { if (queued) return; queued = true; root.requestAnimationFrame(() => { queued = false; all(); }); };
        new root.MutationObserver(later).observe(root.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-choices', 'data-empty', 'data-asking'] });
        later();
    }

    const api = { questionOf, install, setWords: (f) => { if (typeof f === 'function') say = f; } };
    root.clavariumAskLine = api;
    if (root.document?.body && root.MutationObserver) install();
})(typeof window !== 'undefined' ? window : globalThis);
