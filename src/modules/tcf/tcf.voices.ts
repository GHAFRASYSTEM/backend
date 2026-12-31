// Natural multi-voice French audio for TCF listening, via Google Cloud
// Text-to-Speech. Each speaker in a recording gets their own voice; turns are
// joined with a short pause. Without GOOGLE_TTS_API_KEY the basic single
// voice is used instead.

import { env } from '../../config/env';
import { basicTTS } from '../french-ai/french-ai.service';

export type Gender = 'f' | 'm';
export interface Turn { speaker: string; gender: Gender; text: string }

const API = 'https://texttospeech.googleapis.com/v1';
const SAMPLE_RATE = 24_000; // every piece uses the same rate so the MP3s join cleanly

interface Voice { name: string; ssmlGender: 'FEMALE' | 'MALE' | string }

let voicesCache: { f: string[]; m: string[] } | null = null;

/** French (France) voices, most natural family first. */
async function frenchVoices(key: string) {
  if (voicesCache) return voicesCache;
  const res = await fetch(`${API}/voices?languageCode=fr-FR&key=${key}`);
  if (!res.ok) throw new Error(`voices list ${res.status}`);
  const { voices = [] } = (await res.json()) as { voices?: Voice[] };
  const fr = voices.filter(v => v.name.startsWith('fr-FR-'));
  const rank = (n: string) => (n.includes('Chirp3-HD') ? 0 : n.includes('Neural2') ? 1 : n.includes('Wavenet') ? 2 : 3);
  const best = Math.min(...fr.map(v => rank(v.name)));
  const family = fr.filter(v => rank(v.name) === best);
  voicesCache = {
    f: family.filter(v => v.ssmlGender === 'FEMALE').map(v => v.name),
    m: family.filter(v => v.ssmlGender === 'MALE').map(v => v.name),
  };
  if (!voicesCache.f.length || !voicesCache.m.length) throw new Error('no French voices');
  return voicesCache;
}

async function synthesize(key: string, body: object): Promise<Buffer> {
  const res = await fetch(`${API}/text:synthesize?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`synthesize ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const { audioContent } = (await res.json()) as { audioContent: string };
  return Buffer.from(audioContent, 'base64');
}

const audioConfig = { audioEncoding: 'MP3', sampleRateHertz: SAMPLE_RATE };

let pauseCache: Buffer | null = null;
/** ~0.6 s of silence, made once with an SSML break. */
async function pause(key: string): Promise<Buffer> {
  if (pauseCache) return pauseCache;
  pauseCache = await synthesize(key, {
    input: { ssml: '<speak><break time="600ms"/></speak>' },
    voice: { languageCode: 'fr-FR', name: 'fr-FR-Standard-A' },
    audioConfig,
  }).catch(() => Buffer.alloc(0));
  return pauseCache;
}

const shuffle = <T,>(list: T[]) => [...list].sort(() => Math.random() - 0.5);

/** One recording: every speaker keeps one distinct voice throughout. */
export async function speakTurns(turns: Turn[]): Promise<Buffer> {
  const clean = turns.map(t => ({ ...t, text: t.text.trim() })).filter(t => t.text);
  const key = env.GOOGLE_TTS_API_KEY;
  if (!key) return basicTTS(clean.map(t => t.text).join(' … '));

  try {
    const voices = await frenchVoices(key);
    const pools = { f: shuffle(voices.f), m: shuffle(voices.m) };
    const assigned = new Map<string, string>();
    const voiceFor = (t: Turn) => {
      if (!assigned.has(t.speaker)) {
        const pool = pools[t.gender === 'm' ? 'm' : 'f'];
        assigned.set(t.speaker, pool[assigned.size % pool.length]);
      }
      return assigned.get(t.speaker)!;
    };

    const gap = await pause(key);
    const parts: Buffer[] = [];
    for (const [i, t] of clean.entries()) {
      if (i > 0) parts.push(gap);
      parts.push(await synthesize(key, {
        input: { text: t.text },
        voice: { languageCode: 'fr-FR', name: voiceFor(t) },
        audioConfig,
      }));
    }
    return Buffer.concat(parts);
  } catch (err: any) {
    console.warn('[tcf] Google TTS failed, using the basic voice:', err?.message ?? err);
    return basicTTS(clean.map(t => t.text).join(' … '));
  }
}

/** Plain-text transcript for the results page: "Name : text" per turn. */
export const transcriptOf = (turns: Turn[]) =>
  turns.length === 1 ? turns[0].text.trim() : turns.map(t => `${t.speaker} : ${t.text.trim()}`).join('\n');
