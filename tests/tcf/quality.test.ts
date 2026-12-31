import { describe, it, expect } from 'vitest';
import { analyseItem, responsesFor, MIN_RESPONSES, type Response } from '../../src/modules/tcf/tcf.quality';
import type { ExamContent, McqItem } from '../../src/modules/tcf/tcf.generator';

const item = (level: McqItem['level'], answer = 0): McqItem => ({
  id: 'R1', level, topic: 'article de presse', context: '', question: 'Q ?', options: ['a', 'b', 'c', 'd'], answer, explanation: '',
});

/** n candidates with rest-of-section scores spread 0..100; `pick(rank)` decides their answer (rank 0 = strongest). */
function responses(n: number, pick: (rank: number) => number | null, answer = 0): Response[] {
  return Array.from({ length: n }, (_, rank) => {
    const given = pick(rank);
    return { section: 'reading', item_id: 'R1', level: 'B1', topic: null, given, correct: given === answer, rest_score: 100 - (rank * 100) / n };
  });
}

describe('TCF question statistics', () => {
  it('does not judge a question before enough people answered', () => {
    const s = analyseItem(item('B1'), 'reading', responses(MIN_RESPONSES - 1, () => 2));
    expect(s.flags).toEqual([]);
    expect(s.d).toBeNull();
  });

  it('a good question: stronger candidates get it right more often', () => {
    const s = analyseItem(item('B1'), 'reading', responses(40, r => (r < 24 ? 0 : 1 + (r % 3))));
    expect(s.p).toBe(0.6);
    expect(s.d).toBeGreaterThan(0.5);
    expect(s.flags).toEqual([]);
    expect(s.options).toEqual([24, 6, 5, 5]);
  });

  it('flags a probably wrong key when almost everyone, strong or weak, picks another option', () => {
    const s = analyseItem(item('B1'), 'reading', responses(30, r => (r % 10 === 0 ? 0 : 2)));
    expect(s.flags).toContain('key_suspect');
  });

  it('flags a question the weaker candidates do better on', () => {
    const s = analyseItem(item('B1'), 'reading', responses(30, r => (r >= 15 ? 0 : 1)));
    expect(s.d).toBeLessThan(0);
    expect(s.flags).toContain('negative_discrimination');
  });

  it('flags levels that do not match how people actually do', () => {
    expect(analyseItem(item('C1'), 'reading', responses(20, () => 0)).flags).toContain('too_easy_for_level');
    expect(analyseItem(item('A1'), 'reading', responses(20, r => (r < 4 ? 0 : 1))).flags).toContain('too_hard_for_level');
  });

  it('counts unanswered questions as wrong', () => {
    const s = analyseItem(item('B1'), 'reading', responses(12, r => (r < 6 ? 0 : null)));
    expect(s.unanswered).toBe(6);
    expect(s.p).toBe(0.5);
  });
});

describe('recording a finished attempt', () => {
  it('stores each question with the score on the other questions of its section', () => {
    const q = (id: string, answer: number): McqItem => ({ ...item('B1', answer), id });
    const content = { listening: [], structures: [], reading: [q('R1', 0), q('R2', 1), q('R3', 2)], writing: [] } as unknown as ExamContent;
    const rows = responsesFor('att', 'exam', content, { listening: {}, structures: {}, reading: { R1: 0, R2: 1, R3: 'x' } });
    expect(rows.map(r => [r.item_id, r.given, r.correct, r.rest_score])).toEqual([
      ['R1', 0, true, 50],      // other two: 1 right of 2
      ['R2', 1, true, 50],
      ['R3', null, false, 100], // invalid answer counts as unanswered
    ]);
  });
});
