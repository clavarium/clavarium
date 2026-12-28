import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Speech, elevenRefusal } from '../server/speech.mjs';

test('why ElevenLabs refused is read from its answer: credits used up, key refused, permission missing', () => {
    assert.equal(elevenRefusal(401, { detail: { status: 'quota_exceeded', message: 'This request exceeds your quota of 10000.' } }), 'credits used up');
    assert.equal(elevenRefusal(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } }), 'key refused');
    assert.equal(elevenRefusal(401, { detail: { code: 'unauthorized', status: 'missing_permissions', message: 'missing the permission text_to_speech' } }), 'key lacks the text-to-speech permission');
    assert.equal(elevenRefusal(401, undefined), 'key refused');
    assert.equal(elevenRefusal(500, undefined), 'answered 500');
});

test('credits used up: said once in the log, and ElevenLabs is not asked again for each sentence', async () => {
    const lines = []; let asked = 0;
    const fetcher = async (url) => {
        if (String(url).startsWith('https://api.elevenlabs.io/')) { asked++; return new Response(JSON.stringify({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota.' } }), { status: 401 }); }
        return new Response('', { status: 404 });   /* this server's voice is not fetched in a test: speak() then fails, which is fine here */
    };
    const speech = new Speech({ dir: mkdtempSync(join(tmpdir(), 'speech-')), fetcher, log: (l) => lines.push(l), secret: () => 'the-key' });
    for (let i = 0; i < 3; i++) await speech.speak('Bonjour.').catch(() => {});
    assert.equal(asked, 1, 'asked once, then left alone');
    assert.deepEqual(lines.filter((l) => /ElevenLabs/.test(l)), ["speech: ElevenLabs: credits used up, this server's voice instead"]);
});


test('a box\'s voice and pace reach the engines: Pocket (tempo), ElevenLabs (voice, speed); a man is not asked of the default Pocket voice', async () => {
    const { Speech, voiceSpec, ELEVEN_VOICE } = await import('../server/speech.mjs');
    const pocketed = []; const asked = [];
    const pocket = { speak: async (text, o) => { pocketed.push(o); return Buffer.alloc(64, 1); } };
    const fetcher = async (url, init) => { if (!/elevenlabs/.test(String(url))) return new Response('', { status: 404 }); asked.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(Buffer.alloc(64, 2), { status: 200 }); };
    const speech = new Speech({ dir: '/var/tmp/clav-speech-test-none', pocket, fetcher, secret: (n) => (n === 'ELEVENLABS_API_KEY' ? 'k' : undefined) });
    await speech.speak('Bonjour.');
    assert.equal(pocketed.at(-1).tempo, voiceSpec('calm-f', 'normal').tempo);
    await speech.speak('Bonjour.', { voice: 'calm-f', pace: 'slow' });
    assert.equal(pocketed.at(-1).tempo, voiceSpec('calm-f', 'slow').tempo);
    assert.ok(pocketed.at(-1).tempo < 0.9);
    pocketed.length = 0;
    await speech.speak('Bonjour.', { voice: 'calm-m', pace: 'slow' });
    assert.equal(pocketed.length, 0, 'Pocket (a woman) is not asked');
    assert.match(asked.at(-1).url, new RegExp(`text-to-speech/${ELEVEN_VOICE}`));
    assert.equal(asked.at(-1).body.voice_settings.speed, voiceSpec('calm-m', 'slow').eleven);
    asked.length = 0;
    await speech.speak('Bonjour.', { voice: 'clear-f' }).catch(() => {});   /* (Piper itself is not fetched in a test) */
    assert.equal(asked.length, 0, 'a woman of Piper: nobody online is asked for her');
});
