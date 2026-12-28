/* THE WAKE WORD HEARD AGAIN (03-11): « Mésange » and what a dictation makes of it (mes anges, mais sange...).
   ONE RULE for every place that wakes on the word (16-12): a voice box (boxes.mjs, its wake.clip) and the page
   (web/wake-core.js, POST /api/voice/wake). The clip -- the 1.6 s that held the word -- is dictated again here, and
   what is written decides. Moved here from boxes.mjs unchanged; boxes.mjs exports it as before. */
/* TODO (lot 2, 16-12 study): "message(s)" is still taken for the word -- added for the server's own voice, but common on a
   TV or a radio; to be dropped once the kept clips (wakelearn) show no real call written so. Not before. */
export const WAKE_HEARD = /\bm[ae]i?s+\s?an?ge?s?\b|\b[ml][ae]s anges?\b|\bmesange|\bmaisange|\bmessage?s?\b|\bmessenge?s?\b/;   /* « Messenges »: Whisper's reading of the server's own voice saying it */
/* ON BY DEFAULT since 21-11 (the owner, #396: a box woke on the radio some 8 times a morning, the word never heard,
   each time a sentence sent): a wake whose word is not heard again sends nothing. CLAVARIUM_WAKE_DROP=0 turns it off. */
export const WAKE_DROP = process.env.CLAVARIUM_WAKE_DROP !== '0';
/* THE WORD BY ITS SOUND (05-11): on a lone word, Whisper writes « Mise en jeu », « Les ongles », « Mes doigts »
   for « Mésange » -- 14 of 21 real calls of 05-11 were marked ✗ by the spelling alone. Read by its sound: a first
   word in m/l ending on an s/z sound, then a word in an/en/on (« mise en… », « les ongles », « mes anges »), or
   « mes doigts ». Measured on the 22 real cases of 05-11: 19 of 21 calls heard (11 before), the one talk of
   the room (« Oui, à l'ombre ») not. */
const WAKE_SOUND = /^(?:\S+ )?[ml](?:a|e|i|ai|ei)(?:s|z|ss|se|ze|sse) (?:a|e|o)n|^m[ae]s doi/;
export const wakeHeard = (text) => { const t = plainWords(text); return WAKE_HEARD.test(t) || WAKE_SOUND.test(t.replace(/^l /, '')); };
/* Heard by its sound only (« Mise en œuvre », « Mise en jeu »), not by its spelling: the real calls read so had a
   firm voice; with a faint one it is the room's talk (06-11, 23h20: « Mise en œuvre… moment », voice 396). */
export const wakeBySoundOnly = (text) => { const t = plainWords(text); return !WAKE_HEARD.test(t) && WAKE_SOUND.test(t.replace(/^l /, '')); };
/* DROPPED IN SILENCE (05-11, the owner's go): a wake whose word is not heard again AND whose voice was faint --
   the room's talk from afar, not someone speaking to the box. Every real call of 05-11 that the word missed
   had a firm voice or none measured; the false wake of 05-11, 429. Said by one discreet line in the thread. */
export const WAKE_FAINT = 600;
/* 06-11: a radio or a TV read a whole news flash after a false wake (120 s, cut by the length limit, no voice measured):
   a sentence never ended is not someone speaking to the box -- not heard AND cut by the length limit is dropped too. */
/* 06-11 (again): the wake's own 1.6 s held no word at all (heard: nothing) -- the word was certainly not said: a radio's
   music or jingle. A real call missed by the check always held words (its sentence begun). */
/* NOT "a second miss within 10 min": checked against the owner's calls of 05-11, it would have dropped a real one (05:18,
   five minutes after a missed 05:13). A radio that says words after a false wake still comes through; nothing is answered. */
/* `drop`: WAKE_DROP as read where it is used -- boxes.mjs reads its own when it loads (its tests load it again with
   CLAVARIUM_WAKE_DROP=0), the page's check takes this module's. */
export const dropsWake = (ok, voice, reason = '', heard = 'x', drop = WAKE_DROP) => !ok && (drop || reason === 'timeout' || !String(heard ?? '').trim() || (Number.isFinite(voice) && voice > 0 && voice < WAKE_FAINT));
const plainWords = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();

/* The clip dictated again: its words, and whether they read as the word. `hear(wav, lang)` -> text. */
export async function heardAgain(hear, wav, lang, word = undefined) {
    const heard = String(await hear(wav, lang) ?? '').trim();
    return { heard, ok: word === undefined ? wakeHeard(heard) : wakeHeardFor(word, heard) };
}

/* THE OTHER WORDS A PAGE MAY WAKE ON (19-12, #540; web/wake-core.js WAKE_WORDS): each read in what the clip is
   dictated into -- the name itself, as Whisper writes it in French or English (« Et Jarvis », « Ok Nabou »,
   « Alexia », « Mycroft »). Mésange keeps its own rule above (wakeHeard). The voice box keeps « Mésange ». */
const WORD_HEARD = {
    hey_jarvis: /\b(?:j|dj|ch|g)[ae]r?v[iy]s?\b|\bjarv|\bjervi|\bjavis\b/,
    /* Measured (19-12, Whisper on synthetic voices): « Okinabu », « OKNabu », « Okay Nabus », « Okay, Nobu », and with a
       French accent « Aucun abus », « Ok, n'a bu », « OK, l'amu ». */
    okay_nabu: /n[aoe]bu|nabou|\bnabo\b|\bna ?bou?\b|\bn a bu|\baucun (?:n )?abu|\bok(?:ay|e)? l amu\b/,
    alexa: /\b[ao]?l[ae]x[ae]\b|\balexia\b|\blexa\b/,
    /* « Hey, McCroft », « Macroft », « McRoth », « mickroff », « Hey McRav », « Et Mitroft » (19-12). */
    hey_mycroft: /\bm[aiy]?c+ ?r[ao](?:f|th|v|ugh)|\bmi[ck]+ ?r[ao]f|\bmy ?cr[ao]ft|\bmitro?ft/,
};
/* The word a page woke on, by its id: one offered, else Mésange (an old page, a word no longer offered). */
export const wakeHeardFor = (word, text) => {
    const rule = Object.hasOwn(WORD_HEARD, String(word ?? '')) ? WORD_HEARD[word] : null;
    return rule ? rule.test(plainWords(text)) : wakeHeard(text);
};

/* THE PAGE'S VERDICT (16-12): the box's own rule, with what the page cannot tell -- no voice level measured on its
   scale (WAKE_FAINT is the box microphone's), and no end reason yet (the clip is checked as the sentence starts).
   `send` false: what was dictated stays in its box, not sent. `word`: the one it woke on (#540), Mésange unsaid. */
export const pageVerdict = (heard, word) => {
    const ok = wakeHeardFor(word, heard);
    return { heard: String(heard ?? ''), ok, send: !dropsWake(ok, NaN, '', heard) };
};
