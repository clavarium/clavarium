/* DICTATION IN THE PAGE: the microphone stays open, each spoken phrase is
   transcribed and handed to whoever listens. The page types it into the
   terminal. See voice-core.js for how a phrase is found. */
import { RATE, BLOCK, hearing, levelOf, levelBars, toWav, inOrder } from './voice-core.js';
import { WakeListener, detector, endWordsOf, endPhrases, END_SILENCE_MS, START_MS, LONGEST_MS, dingSamples, WAKE_WORDS, wakeWordOf } from './wake-core.js';

/* Every page asks /api (a member's as an administrator's: the server decides). */
const api = () => '/api';

/* The language this device speaks, sent with each phrase: the server asks the
   engine for it unless another is chosen in Settings (server/voice.mjs). */
const withLanguage = (to) => {
    const lang = navigator.languages?.[0] || navigator.language || '';
    /* The conversation it is said in (#510): a member dictates into one it may write in, and the server checks it. */
    /* Or the room (#515): there, the room it is said in. */
    const d = document.documentElement.dataset;
    const room = d.room ?? ''; const c = room ? '' : d.conversation ?? '';
    const add = (url, k, v) => (v ? `${url}${url.includes('?') ? '&' : '?'}${k}=${encodeURIComponent(v)}` : url);
    return add(add(add(to, 'room', room), 'c', c), 'lang', lang);
};

/* Dictations open now (the terminal's, a chat's, Settings' "Try it"): the wake word is not listened for meanwhile. */
let opened = 0;
const dictating = (n) => { opened = Math.max(0, opened + n); wake?.set({ dictating: opened > 0 }); };

/* Opens the microphone; resolves with a function that closes it.
   `on.phrase(text)`, `on.state(word)`: calibrating, listening, hearing,
   transcribing; `on.error(message)`; `on.level(n)`, if given: how loud the
   microphone is, 0 to 1, each block (about 30 times a second), measured on
   the same stream (no second microphone) for a few bars to follow. `to`: where phrases go, if not the
   usual engine (Settings' "Try it" sends them to the one in its form). */
async function listen(on, options = {}) {
    dictating(1);
    outContext();   /* a tap started it, most often: the answer may then be read aloud without another */
    let close;
    try { close = await listenNow(on, options); } catch (error) { dictating(-1); throw error; }
    let closed = false;
    return () => { if (closed) return; closed = true; try { close(); } finally { dictating(-1); } };
}
async function listenNow(on, { to } = {}) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    const context = new (window.AudioContext ?? window.webkitAudioContext)({ sampleRate: RATE });
    /* Opened after the tap's await, a phone may give it suspended: no block at all until resumed. */
    if (context.state === 'suspended') void context.resume().catch(() => {});
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(BLOCK, 1, 1);
    let pending = 0;
    let closed = false;
    const order = inOrder();
    const tell = () => { if (!closed) on.state(pending > 0 ? 'transcribing' : segmenter.speaking ? 'hearing' : detector.ready() ? 'listening' : 'calibrating'); };
    const { detector, segmenter, feed } = hearing({
        onStart: () => { on.speech?.(); tell(); },
        onPhrase: async (blocks) => {
            pending++; tell();
            const place = order();
            try {
                const r = await fetch(withLanguage(to ?? `${api()}/voice`), { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: toWav(blocks) });
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || 'The phrase could not be transcribed.');
                place(j.text ? () => { if (!closed) on.phrase(j.text); } : null);
            } catch (error) { place(null); if (!closed) on.error(error.message); }
            pending--; tell();
        },
    });
    node.onaudioprocess = (event) => {
        const samples = Float32Array.from(event.inputBuffer.getChannelData(0));
        const was = segmenter.speaking; const wasReady = detector.ready();
        const rms = feed(samples);
        if (!closed) { try { on.level?.(levelOf(rms)); } catch { /* a drawing never stops the dictation */ } }
        if (was !== segmenter.speaking || wasReady !== detector.ready()) tell();
    };
    source.connect(node); node.connect(context.destination);
    tell();
    return () => {
        closed = true;
        node.onaudioprocess = null; node.disconnect(); source.disconnect();
        for (const track of stream.getTracks()) track.stop();
        void context.close();
    };
}

/* THE WAKE WORD ("Mésange", Settings > This device): its own microphone, the box's detector in the page
   (wake-core.js), loaded the first time it is turned on -- never before. Paused while a dictation runs and while
   the page is out of sight (a phone's locked screen: it stops there). */
let wake = null;
/* The word chosen (wake-core.js WAKE_WORDS): its model only, fetched when it is turned on or chosen; one detector. */
let mww = null;
async function loadWake(word = wakeWordOf()) {
    const { default: createMww } = await import('./wake/mww.js');
    const [module, model] = await Promise.all([mww ??= createMww().catch((error) => { mww = null; throw error; }), fetch(new URL(`./wake/${word.model}`, import.meta.url)).then((r) => {
        if (!r.ok) throw new Error('The wake word model could not be read.');
        return r.arrayBuffer();
    })]);
    return detector(module, new Uint8Array(model));
}
/* THE "I LISTEN" NOTE (the box's ding, wake-core.js): played by a context of its own, opened with the wake word's
   microphone and woken by the same tap -- a page may not start a sound by itself. Never in the way: no sound, no note. */
let cue = null;
/* The same context reads answers aloud (speak, below): opened by a tap -- the microphone's, the wake word's, a speaker's. */
function outContext() {
    try { if (!cue || cue.state === 'closed') cue = new (window.AudioContext ?? window.webkitAudioContext)(); } catch { cue = null; }
    if (cue?.state === 'suspended') void cue.resume().catch(() => {});
    return cue;
}
function ding() {
    try {
        if (!cue || cue.state === 'closed') return;
        const samples = dingSamples(cue.sampleRate);
        const buffer = cue.createBuffer(1, samples.length, cue.sampleRate);
        buffer.getChannelData(0).set(samples);
        const node = cue.createBufferSource(); node.buffer = buffer; node.connect(cue.destination); node.start();
    } catch { /* no sound here */ }
}
async function openWakeMic(onSamples) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    let context;
    try { context = new (window.AudioContext ?? window.webkitAudioContext)({ sampleRate: RATE }); } catch (error) { for (const track of stream.getTracks()) track.stop(); throw error; }
    outContext();
    /* Opened without a tap (the page loading), it may wait for one before it hears anything. */
    const wakeUp = () => {
        if (context.state === 'suspended') void context.resume().catch(() => {});
        if (cue?.state === 'suspended') void cue.resume().catch(() => {});
    };
    wakeUp();
    for (const e of ['pointerdown', 'keydown']) document.addEventListener(e, wakeUp, true);
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(BLOCK, 1, 1);
    node.onaudioprocess = (event) => onSamples(event.inputBuffer.getChannelData(0));
    source.connect(node); node.connect(context.destination);
    return () => {
        for (const e of ['pointerdown', 'keydown']) document.removeEventListener(e, wakeUp, true);
        node.onaudioprocess = null; node.disconnect(); source.disconnect();
        for (const track of stream.getTracks()) track.stop();
        void context.close();
    };
}
/* THE WORD HEARD AGAIN (16-12): its clip (Int16Array, 16 kHz) to the server, judged by the voice boxes' rule.
   -> { heard, ok, send }. Anything else than an answer -- the network, the engine -- is not a yes: nothing is sent. */
async function checkWake(clip, word) {
    try {
        const block = Float32Array.from(clip, (v) => v / 32768);
        /* The word it woke on (#540): the server reads that one in what it hears. */
        const r = await fetch(withLanguage(`${api()}/voice/wake?word=${encodeURIComponent(word.id)}`), { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: toWav([block]) });
        const j = await r.json().catch(() => ({}));
        return r.ok && typeof j.send === 'boolean' ? j : { heard: '', ok: false, send: false, error: j.error || 'unanswered' };
    } catch (error) { return { heard: '', ok: false, send: false, error: error.message }; }
}
/* `onWake(check)`: start a dictation as its button does (true when one started); `check()`: the promise of the word
   heard again (checkWake), asked at once. `onFail(kind)`: 'mic' or 'load'. `set(on)`, and `choose(id)`: the word
   listened for (WAKE_WORDS), this device's setting. */
function wakeWord({ onWake, onFail }) {
    if (!wake) {
        wake = new WakeListener({ load: loadWake, open: openWakeMic, onWake: (clip) => {
            let verdict = null; const word = wake.word;
            const check = () => (verdict ??= checkWake(clip, word));
            const started = wake.onWakeNow?.(check) === true;
            if (started) { ding(); void check(); }   /* asked at once: the answer is there long before the sentence ends */
            return started;
        }, onFail: (kind, error) => wake.onFailNow?.(kind, error) });
        const seen = () => wake.set({ visible: document.visibilityState === 'visible' });
        document.addEventListener('visibilitychange', seen);
        wake.set({ visible: document.visibilityState === 'visible', dictating: opened > 0 });
    }
    wake.onWakeNow = onWake; wake.onFailNow = onFail;
    return { set: (on) => wake.set({ on }), choose: (id) => wake.set({ word: id }), get word() { return wake.word; }, get listening() { return wake.listening; } };
}

/* READ ALOUD (16-12): an answer in the voice the boxes speak with -- the server makes it fit for the ear and cuts it
   in parts (server/aloud.mjs); each part is asked while the one before plays. The wake word pauses meanwhile: the
   page would hear itself. -> { stop(), done } (Parley's voice.speak). */
let speakingNow = 0;
const speakingBy = (n) => { speakingNow = Math.max(0, speakingNow + n); wake?.set({ speaking: speakingNow > 0 }); };
const SPEAK_TEXT_MAX = 8000;
function speak(text) {
    const control = new AbortController();
    let source = null; let stopped = false;
    /* The words of the part playing now (17-12): where a cut answer stopped, for the AI. */
    let heard = '';
    const part = async (n) => {
        const r = await fetch(withLanguage(`${api()}/voice/speak?part=${n}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: String(text ?? '').slice(0, SPEAK_TEXT_MAX) }), signal: control.signal });
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || 'Not read aloud.');
        let words = ''; try { words = decodeURIComponent(r.headers.get('x-part-text') ?? ''); } catch { /* not given */ }
        return { parts: Number(r.headers.get('x-parts')) || 1, words, audio: await r.arrayBuffer() };
    };
    const play = (ctx, audio) => new Promise((resolve, reject) => {
        ctx.decodeAudioData(audio).then((buffer) => {
            if (stopped) { resolve(); return; }
            source = ctx.createBufferSource(); source.buffer = buffer; source.connect(ctx.destination);
            source.onended = () => { source = null; resolve(); };
            source.start();
        }, reject);
    });
    speakingBy(1);
    const done = (async () => {
        try {
            const ctx = outContext();
            if (!ctx) return;
            let parts = 1; let next = part(0);
            for (let n = 0; n < parts && !stopped; n++) {
                const got = await next; parts = got.parts;
                if (n + 1 < parts) { next = part(n + 1); next.catch(() => {}); }
                heard = got.words || heard;
                await play(ctx, got.audio);
            }
        } catch { /* stopped, or nothing to read: it ends */ } finally { speakingBy(-1); }
    })();
    return { stop: () => { stopped = true; control.abort(); try { source?.stop(); } catch { /* ended */ } }, done, heard: () => heard };
}

window.clavariumVoice = {
    speak,
    available: async () => { try { const r = await fetch(`${api()}/voice`); return r.ok && (await r.json()).available === true; } catch { return false; } },
    listen,
    /* The heights of the bars that show how loud it is (Settings' "Try it" draws them). */
    levelBars,
    wakeWord,
    /* What ends a dictation the wake word started (wake-core.js): the setting read, the phrases, the quiet. */
    wakeEnd: { endWordsOf, endPhrases, END_SILENCE_MS, START_MS, LONGEST_MS },
    /* The words that may start it (#540), and the setting read as one of them. */
    wakeWords: { list: WAKE_WORDS, of: wakeWordOf },
};
window.dispatchEvent(new Event('clavarium-voice-ready'));
