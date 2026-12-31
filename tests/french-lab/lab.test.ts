// Learn-French lab: validation of AI output (bad questions never reach the
// app), honest writing scores, and the HTTP contract the mobile app uses.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const ai = vi.hoisted(() => ({ aiJson: vi.fn(), rejected: vi.fn() }));
vi.mock('../../src/modules/tcf/tcf.generator', () => ({ aiJson: ai.aiJson, rejected: ai.rejected }));
vi.mock('../../src/modules/tcf/tcf.voices', () => ({ speakTurns: vi.fn().mockResolvedValue(Buffer.from('mp3')) }));

import app from '../../src/app';
import { auth } from '../helpers/fake-supabase';
import * as Lab from '../../src/modules/french-ai/lab/lab.service';

const mcq = (n: number, over: Record<string, unknown> = {}) => ({
  format: 'synonym', prompt: `Question ${n} ?`, options: [`bon${n}`, `faux${n}a`, `faux${n}b`, `faux${n}c`],
  answer: 0, explanation: 'Because.', example: 'Exemple.', ...over,
});

beforeEach(() => {
  ai.aiJson.mockReset();
  ai.rejected.mockReset().mockResolvedValue([]);
});

describe('vocabulary quiz', () => {
  it('drops malformed and examiner-rejected questions, keeps the key after shuffling', async () => {
    ai.aiJson.mockResolvedValueOnce({
      questions: [
        ...Array.from({ length: 8 }, (_, i) => mcq(i)),
        mcq(8, { options: ['a', 'a', 'b', 'c'] }),     // duplicate options
        mcq(9, { answer: 7 }),                          // bad key
      ],
    });
    ai.rejected.mockResolvedValueOnce([0]);              // examiner rejects the first
    const quiz = await Lab.vocabQuiz('B1', ['synonym'], 'travail');
    expect(quiz.questions).toHaveLength(7);
    for (const q of quiz.questions) {
      expect(q.options[q.answer]).toMatch(/^bon\d$/);
      expect(new Set(q.options).size).toBe(4);
    }
    expect(quiz.questions.some(q => q.options.includes('bon0'))).toBe(false);
  });

  it('asks again when too few questions survive, then fails cleanly', async () => {
    ai.aiJson.mockResolvedValue({ questions: [mcq(1), mcq(2)] });
    await expect(Lab.vocabQuiz('A2', [], 'santé')).rejects.toThrow(/Could not prepare/);
    expect(ai.aiJson).toHaveBeenCalledTimes(3);
  });
});

describe('writing evaluation', () => {
  const prompt = { format: 'TCF tâche 1', minWords: 60, maxWords: 120, situation: 's', instructions: 'i', register: 'courant', documents: [] };
  const raw = (over: Record<string, unknown> = {}) => ({
    score: 17, cefr: 'B2',
    criteria: Object.fromEntries(Lab.WRITING_CRITERIA.map(k => [k, 15])),
    strengths: ['a'], weaknesses: ['b'],
    corrections: [{ original: 'ils a', correction: 'ils ont', category: 'agreement|conjugation', explanation: 'x' }],
    improved: 'Texte.', vocabulary: [], connectors: [], followUp: { instruction: 'Do', task: 'Task' }, ...over,
  });

  it('caps the score of a text far below the word count', async () => {
    ai.aiJson.mockResolvedValueOnce(raw());
    const r = await Lab.evaluateWriting('B1', prompt, 'Bonjour, je suis content de te voir.');
    expect(r.score).toBeLessThanOrEqual(5);
    expect(r.withinLimits).toBe(false);
  });

  it('normalises the CEFR label and the correction category', async () => {
    ai.aiJson.mockResolvedValueOnce(raw({ cefr: 'B1 non atteint' }));
    const text = Array.from({ length: 80 }, () => 'mot').join(' ');
    const r = await Lab.evaluateWriting('B1', prompt, text);
    expect(r.cefr).toBe('A2');
    expect(r.corrections[0].category).toBe('agreement');
    expect(r.score).toBe(17);
    expect(r.withinLimits).toBe(true);
  });
});

describe('writing prompt', () => {
  it('Tâche 3 needs two documents and uses the official instructions and word range', async () => {
    ai.aiJson
      .mockResolvedValueOnce({ title: 'T', register: 'courant', situation: 'S', audience: 'A', instructions: 'I', documents: [{ title: 'Pour', text: 'x' }] })
      .mockResolvedValueOnce({ title: 'T', register: 'courant', situation: 'S', audience: 'A', instructions: 'I', documents: [{ title: 'Pour', text: 'x' }, { title: 'Contre', text: 'y' }] });
    const p = await Lab.writingPrompt('B2', 'x', 'télétravail', 3);
    expect(ai.aiJson).toHaveBeenCalledTimes(2);
    expect(p.documents).toHaveLength(2);
    expect([p.minWords, p.maxWords, p.minutes]).toEqual([120, 180, 25]);
    expect(p.instructions).toMatch(/deux documents/);
  });
});

describe('reading exercise', () => {
  const text = Array.from({ length: 60 }, (_, i) => `mot${i}`).join(' ');
  const q = (i: number) => ({ type: 'inférence', question: `Q${i} ?`, options: ['clé', 'non un', 'non deux', 'non trois'], answer: 0, why: ['oui', 'a', 'b', 'c'] });

  it('rejects questions without an explanation for each option', async () => {
    ai.aiJson
      .mockResolvedValueOnce({ title: 'T', text, questions: [q(1), q(2), q(3), q(4), { ...q(5), why: ['oui'] }] })
      .mockResolvedValueOnce({ title: 'T', text, questions: [1, 2, 3, 4, 5].map(q) });
    const ex = await Lab.readingExercise('B1', 'reactions', 'courriel');
    expect(ex.kind).toBe('courriel');
    expect(ex.questions).toHaveLength(5);
    for (const x of ex.questions) {
      expect(x.options[x.answer]).toBe('clé');
      expect(x.why[x.answer]).toBe('oui');          // explanations move with their options
    }
  });
});

describe('lab HTTP contract', () => {
  it('requires a signed-in member', async () => {
    const res = await request(app).post('/french-ai/lab/reading').send({ level: 'B1' });
    expect(res.status).toBe(401);
  });

  it('rejects an unknown level with 422', async () => {
    const res = await request(app).post('/french-ai/lab/vocab-quiz').set(auth('member')).send({ level: 'Z9' });
    expect(res.status).toBe(422);
  });

  it('serves speech as audio/mpeg', async () => {
    const res = await request(app).post('/french-ai/lab/speak').set(auth('member')).send({ text: 'Bonjour', gender: 'm' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/audio\/mpeg/);
  });

  it('logs offline practice', async () => {
    const res = await request(app).post('/french-ai/lab/log').set(auth('member')).send({ skill: 'grammar' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ logged: 'grammar' });
  });
});
