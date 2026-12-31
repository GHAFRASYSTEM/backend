import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../../src/app';
import { __test } from '../../src/modules/tcf/tcf.service';
import { levelPlan } from '../../src/modules/tcf/tcf.constants';
import type { ExamContent, McqItem } from '../../src/modules/tcf/tcf.generator';
import { auth } from '../helpers/fake-supabase';

const { estimateLevel, gradeMcq, closeExpired, publicItems, cleanAnswers, currentSection } = __test;

const item = (id: string, level: McqItem['level'], answer = 0): McqItem => ({
  id, level, topic: 'subjonctif', context: 'Vous entendez…', transcript: 'secret transcript',
  passage: undefined, question: 'Q?', options: ['a', 'b', 'c', 'd'], answer, explanation: 'why',
});

describe('TCF exam format', () => {
  it('has the official number of questions per section in every band', () => {
    for (const band of ['foundation', 'standard', 'advanced'] as const) {
      expect(levelPlan(band, 'listening')).toHaveLength(29);
      expect(levelPlan(band, 'structures')).toHaveLength(18);
      expect(levelPlan(band, 'reading')).toHaveLength(29);
    }
  });

  it('orders questions from the easiest level to the hardest', () => {
    const plan = levelPlan('standard', 'reading');
    expect(plan[0]).toBe('A1');
    expect(plan.at(-1)).toBe('C2');
    expect([...plan].sort()).toEqual(plan);
  });
});

describe('TCF questions sent to the candidate', () => {
  it('never include the answer, the transcript or the explanation', () => {
    const content = { listening: [item('L1', 'A1', 2)], structures: [], reading: [], writing: [] } as unknown as ExamContent;
    const [q] = publicItems(content, 'listening') as Record<string, unknown>[];
    expect(q).not.toHaveProperty('answer');
    expect(q).not.toHaveProperty('transcript');
    expect(q).not.toHaveProperty('explanation');
    expect(q.options).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps only valid choices for real questions', () => {
    const content = { listening: [item('L1', 'A1')], structures: [], reading: [], writing: [] } as unknown as ExamContent;
    expect(cleanAnswers(content, 'listening', { L1: 3, L2: 1, L3: 'x' as unknown as number })).toEqual({ L1: 3 });
    expect(cleanAnswers(content, 'listening', { L1: 7 })).toEqual({});
  });
});

describe('TCF timing', () => {
  it('closes a section whose time (plus grace) has run out', () => {
    const longAgo = new Date(Date.now() - 30 * 60_000).toISOString();     // listening is 25 min
    const sections: Record<string, any> = { listening: { started_at: longAgo, answers: {} } };
    expect(closeExpired(sections)).toBe(true);
    expect(sections.listening.submitted_at).toBeTruthy();
    expect(currentSection(sections)).toBe('structures');
  });

  it('leaves a section that is still within its time open', () => {
    const sections: Record<string, any> = { listening: { started_at: new Date().toISOString(), answers: {} } };
    expect(closeExpired(sections)).toBe(false);
    expect(currentSection(sections)).toBe('listening');
  });
});

describe('TCF marking', () => {
  const items = [item('1', 'A1'), item('2', 'A1'), item('3', 'A2'), item('4', 'A2'), item('5', 'B1'), item('6', 'B1')];

  it('estimates the highest level held with the levels below it', () => {
    expect(estimateLevel(items, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 1 })).toBe('B1');
    expect(estimateLevel(items, { 1: 0, 2: 0, 3: 1, 4: 1, 5: 0, 6: 0 })).toBe('A1');
    expect(estimateLevel(items, {})).toBe('Below A1');
  });

  it('counts correct, wrong and unanswered questions', () => {
    const r = gradeMcq('structures', items, { 1: 0, 2: 1, 3: 0 });
    expect(r).toMatchObject({ total: 6, correct: 2, incorrect: 1, unanswered: 3, percentage: 33 });
    expect(r.weak_topics[0]).toEqual({ topic: 'subjonctif', missed: 4 });
  });
});

describe('/tcf routes', () => {
  it('require sign-in', async () => {
    expect((await request(app).get('/tcf/attempts')).status).toBe(401);
  });

  it('reject a malformed attempt id', async () => {
    expect((await request(app).get('/tcf/attempts/not-a-uuid').set(auth('member'))).status).toBe(422);
  });
});

describe('TCF access', () => {
  it('asks members without this month’s dues to pay before Exam 2', async () => {
    const res = await request(app).post('/tcf/attempts').set(auth('member')).send({ session: 'targeted' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DUES_REQUIRED');
    expect(res.body.error.message).toBe('Pay your dues for the month to have access to this feature.');
  });

  it('keeps TCF for members only', async () => {
    const res = await request(app).post('/tcf/attempts').set(auth('admin')).send({ session: 'balanced' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MEMBERS_ONLY');
  });
});
