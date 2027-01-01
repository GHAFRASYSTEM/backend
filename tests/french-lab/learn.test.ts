// Dynamic Learn content: level-filtered catalog, grammar lessons whose questions
// are verified sentence by sentence, reconstruction and flashcard validation.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const ai = vi.hoisted(() => ({ aiJson: vi.fn(), rejected: vi.fn() }));
vi.mock('../../src/modules/tcf/tcf.generator', () => ({ aiJson: ai.aiJson, rejected: ai.rejected }));
vi.mock('../../src/modules/tcf/tcf.voices', () => ({ speakTurns: vi.fn() }));

import app from '../../src/app';
import { auth } from '../helpers/fake-supabase';
import * as Learn from '../../src/modules/french-ai/lab/lab.learn';
import { catalog } from '../../src/modules/french-ai/lab/lab.catalog';

beforeEach(() => {
  ai.aiJson.mockReset();
  ai.rejected.mockReset().mockResolvedValue([]);
});

const LESSON_TEXT = {
  summary: 'Negation wraps the verb.', when: ['To say no.', 'With pas, plus, jamais.'], formation: ['ne + verb + pas'],
  examples: [{ fr: 'Je ne mange pas.', en: "I don't eat." }, { fr: 'Il ne vient plus.', en: 'He no longer comes.' }, { fr: 'Elle ne ment jamais.', en: 'She never lies.' }],
  mistakes: [{ wrong: 'Je pas mange.', right: 'Je ne mange pas.', why: 'ne before the verb' }, { wrong: 'Je ne mange pas du pain.', right: 'Je ne mange pas de pain.', why: 'de after negation' }],
  compare: { title: 'pas vs plus', rows: [['ne…pas', 'not'], ['ne…plus', 'no longer']], note: 'n' },
};

const WORDS = ['zero', ...'un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dixsept dixhuit dixneuf vingt vingtun vingtdeux vingttrois vingtquatre vingtcinq vingtsix vingtsept vingthuit vingtneuf trente'.split(' ')];

/** Routes the mocked model by which prompt is asking. `judge` decides each full sentence. */
function fakeModel(judge: (sentence: string) => boolean) {
  let n = 0;
  ai.aiJson.mockImplementation(async (system: string, user: string) => {
    if (system.includes('Write the explanation part')) return LESSON_TEXT;
    if (system.includes('strict reviewer of French grammar')) return { errors: [] };
    if (system.includes('You write French grammar questions')) {
      return {
        questions: Array.from({ length: 6 }, () => {
          n++;
          return { q: `Phrase ${WORDS[n]} : je ne mange ___ de pain.`, options: [`pas${n}`, `bad${n}a`, `bad${n}b`, `bad${n}c`], answer: `pas${n}`, why: 'Rule.', hint: 'Think.' };
        }),
      };
    }
    if (system.includes('native French grammarian')) {
      const items = user.split(/\n(?=\d+\.\n)/).filter(b => /^\d+\./.test(b.trim()));
      return {
        items: items.map(b => ({
          n: Number(b.trim().split('.')[0]),
          ok: b.split('\n').filter(l => /^\s+[a-d]\) /.test(l)).map(l => judge(l.replace(/^\s+[a-d]\) /, ''))),
        })),
      };
    }
    throw new Error(`unexpected prompt: ${system.slice(0, 60)}`);
  });
}

describe('catalog', () => {
  it('offers only what fits the chosen level', () => {
    const a1 = catalog('A1');
    const c2 = catalog('C2');
    expect(a1.grammar.map(t => t.id)).toContain('negation');
    expect(a1.grammar.map(t => t.id)).not.toContain('passe-simple');
    expect(c2.grammar.map(t => t.id)).toContain('passe-simple');
    expect(a1.decks.length).toBeGreaterThan(0);
    expect(a1.situations.length).toBeGreaterThan(0);
    expect(a1.grammar[0]).not.toHaveProperty('focus');
  });
});

describe('grammar lesson', () => {
  it('keeps only questions whose keyed sentence is the single correct one', async () => {
    // every "bad…a" sentence is judged correct too → those questions are ambiguous
    fakeModel(s => /pas\d+ de pain/.test(s) || (/bad\d+a/.test(s) && /Phrase (un|deux|trois) /.test(s)));
    const lesson = await Learn.grammarLesson('A1', 'negation');
    const all = [...lesson.guided, ...lesson.tcf, ...lesson.mastery];
    expect(lesson.guided.length).toBeGreaterThanOrEqual(3);
    expect(lesson.mastery.length).toBeGreaterThanOrEqual(5);
    for (const q of all) expect(q.options[q.answer]).toMatch(/^pas\d+$/);
    expect(all.some(q => /Phrase (un|deux|trois) /.test(q.q))).toBe(false);
    expect(lesson.guided.every(q => q.hint)).toBe(true);
    expect(lesson.examples).toHaveLength(3);
  });

  it('fails cleanly when no question can be verified', async () => {
    fakeModel(() => false);
    await expect(Learn.grammarLesson('A1', 'negation')).rejects.toThrow(/enough good questions/);
  });

  it('404s on an unknown topic', async () => {
    await expect(Learn.grammarLesson('A1', 'nope')).rejects.toThrow(/Unknown grammar topic/);
  });
});

describe('sentence reconstruction', () => {
  it('drops items whose pieces do not rebuild the sentence', async () => {
    const good = (i: number) => ({ sentence: `Je vais au marché ${i}.`, pieces: ['Je', 'vais', 'au', 'marché', `${i}`], en: 'I go.', point: 'order', rule: 'Subject then verb.' });
    ai.aiJson.mockImplementation(async (system: string) => {
      if (system.includes('sentence-reconstruction exercises')) {
        return { items: [...Array.from({ length: 7 }, (_, i) => good(i)), { sentence: 'Il part demain.', pieces: ['Il', 'demain'], en: 'x', rule: 'y' }] };
      }
      return { reviews: Array.from({ length: 7 }, () => ({ ok: true, alt: [], rule: '' })) };
    });
    const set = await Learn.reconstructSet('A2', 'words');
    expect(set.items).toHaveLength(7);
    expect(set.items.every(it => it.chunks.join(' ').startsWith('Je vais'))).toBe(true);
  });
});

describe('flashcard deck', () => {
  it('dedupes cards and gives stable ids', async () => {
    const card = (fr: string) => ({ fr, en: 'x', example: 'Ex.', context: 'c', synonyms: [], related: [] });
    ai.aiJson.mockResolvedValue({ cards: [...['un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'].map(card), card('un')] });
    const deck = await Learn.flashDeck('A2', 'quotidien');
    expect(deck.cards).toHaveLength(9);
    expect(deck.cards[0].id).toBe('x-un');
  });
});

describe('learn HTTP contract', () => {
  it('serves the catalog for the chosen level', async () => {
    const res = await request(app).get('/french-ai/lab/catalog?level=B2').set(auth('member'));
    expect(res.status).toBe(200);
    expect(res.body.data.level).toBe('B2');
    expect(res.body.data.grammar.length).toBeGreaterThan(0);
  });

  it('rejects a bad reconstruction mode', async () => {
    const res = await request(app).post('/french-ai/lab/reconstruct').set(auth('member')).send({ level: 'B1', mode: 'zzz' });
    expect(res.status).toBe(422);
  });
});
