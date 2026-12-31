import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const basic = vi.hoisted(() => vi.fn(async () => Buffer.from('basic')));
vi.mock('../../src/modules/french-ai/french-ai.service', () => ({ basicTTS: basic, callGroqForJSON: vi.fn() }));

const VOICES = [
  { name: 'fr-FR-Chirp3-HD-Aoede', ssmlGender: 'FEMALE' },
  { name: 'fr-FR-Chirp3-HD-Kore', ssmlGender: 'FEMALE' },
  { name: 'fr-FR-Chirp3-HD-Charon', ssmlGender: 'MALE' },
  { name: 'fr-FR-Chirp3-HD-Puck', ssmlGender: 'MALE' },
  { name: 'fr-FR-Wavenet-A', ssmlGender: 'FEMALE' },
];

const turns = [
  { speaker: 'Léa', gender: 'f' as const, text: 'Bonjour Marc.' },
  { speaker: 'Marc', gender: 'm' as const, text: 'Salut Léa !' },
  { speaker: 'Léa', gender: 'f' as const, text: 'Tu viens ce soir ?' },
];

let fetchMock: ReturnType<typeof vi.fn>;
async function load(key?: string) {
  vi.resetModules();
  vi.doMock('../../src/config/env', async (orig) => ({ env: { ...(await orig<any>()).env, GOOGLE_TTS_API_KEY: key } }));
  return import('../../src/modules/tcf/tcf.voices');
}

beforeEach(() => {
  basic.mockClear();
  fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
    if (url.includes('/voices')) return new Response(JSON.stringify({ voices: VOICES }));
    const body = JSON.parse(init!.body!);
    const tag = body.input.ssml ? 'pause' : body.voice.name;
    return new Response(JSON.stringify({ audioContent: Buffer.from(`[${tag}]`).toString('base64') }));
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('TCF voices', () => {
  it('gives each speaker one natural voice of the right gender, with pauses between turns', async () => {
    const { speakTurns } = await load('key');
    const audio = (await speakTurns(turns)).toString();
    const parts = audio.match(/\[[^\]]+\]/g)!;
    expect(parts.filter(p => p === '[pause]')).toHaveLength(2);
    const spoken = parts.filter(p => p !== '[pause]');
    expect(spoken[0]).toBe(spoken[2]);                 // Léa keeps her voice
    expect(spoken[0]).toMatch(/Aoede|Kore/);           // female, best family only
    expect(spoken[1]).toMatch(/Charon|Puck/);          // Marc is male
    expect(basic).not.toHaveBeenCalled();
  });

  it('uses the basic voice when no Google key is set', async () => {
    const { speakTurns } = await load(undefined);
    expect((await speakTurns(turns)).toString()).toBe('basic');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to the basic voice if Google fails', async () => {
    fetchMock.mockImplementation(async () => new Response('nope', { status: 403 }));
    const { speakTurns } = await load('key');
    expect((await speakTurns(turns)).toString()).toBe('basic');
  });
});
