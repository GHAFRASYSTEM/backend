import { describe, it, expect, vi, beforeEach } from 'vitest';

const ai = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../src/modules/french-ai/french-ai.service', () => ({
  callGroqForJSON: ai.call,
  basicTTS: vi.fn(),
}));

import { __test } from '../../src/modules/tcf/tcf.generator';
import { GROUP_SIZES, levelPlan } from '../../src/modules/tcf/tcf.constants';
import { transcriptOf } from '../../src/modules/tcf/tcf.voices';

const { generateGrouped, cleanTurns, groupProblem, turnsFromTranscript } = __test;

const words = (n: number) => Array.from({ length: n }, (_, i) => `mot${i}`).join(' ');
/** Questions the prompt asks for (the test runner also pokes the mock with no arguments). */
const asked = (system: unknown) => Number(String(system ?? '').match(/exactly (\d+) questions/)?.[1] ?? 0);
/** The examiner's second-opinion pass (approves everything in these tests). */
const isReview = (system: unknown) => String(system ?? '').startsWith('You are a strict TCF examiner');
const generationCalls = () => ai.call.mock.calls.filter(([system]) => !isReview(system)).length;
const question = (i: number) => ({
  question: `Question ${i} ?`, options: [`a${i}`, `b${i}`, `c${i}`, `d${i}`], answer: 1, explanation: 'why',
});

/** A fake AI that writes a valid document with as many questions as the prompt asks for. */
function fakeAi(section: 'listening' | 'reading') {
  ai.call.mockImplementation(async (system: unknown) => {
    if (isReview(system)) return { reviews: [] };
    const n = asked(system);
    const items = Array.from({ length: n }, (_, i) => question(i));
    return section === 'listening'
      ? {
          context: 'Vous allez entendre une conversation.',
          speakers: [{ name: 'Léa', gender: 'f' }, { name: 'Marc', gender: 'm' }],
          turns: [{ speaker: 'Léa', text: words(30) }, { speaker: 'Marc', text: words(30) }],
          items,
        }
      : { context: 'Lisez ce document.', passage: words(80), items };
  });
}

beforeEach(() => ai.call.mockReset());

describe('grouped TCF sections', () => {
  it('adds up to the official 29 questions', () => {
    expect(GROUP_SIZES.listening.reduce((a, b) => a + b, 0)).toBe(29);
    expect(GROUP_SIZES.reading.reduce((a, b) => a + b, 0)).toBe(29);
  });

  it('builds listening as a few recordings with several questions each', async () => {
    fakeAi('listening');
    const { items, scripts } = await generateGrouped('listening', 'standard');

    expect(items).toHaveLength(29);
    expect(Object.keys(scripts)).toHaveLength(GROUP_SIZES.listening.length);
    expect(generationCalls()).toBe(GROUP_SIZES.listening.length);
    // ids stay L1..L29 in order, levels follow the plan (easiest first)
    expect(items.map(i => i.id)).toEqual(Array.from({ length: 29 }, (_, i) => `L${i + 1}`));
    expect(items.map(i => i.level)).toEqual(levelPlan('standard', 'listening'));
    // questions of one recording share its group and transcript
    const g1 = items.filter(i => i.group === 'LG1');
    expect(g1).toHaveLength(GROUP_SIZES.listening[0]);
    expect(new Set(g1.map(i => i.transcript)).size).toBe(1);
    expect(g1[0].transcript).toContain('Léa : ');
    expect(scripts.LG1.map(t => t.gender)).toEqual(['f', 'm']);
    // the answer still points at the right option after shuffling
    for (const i of items) expect(i.options[i.answer]).toMatch(/^b/);
  });

  it('builds reading as a few texts shared by several questions', async () => {
    fakeAi('reading');
    const { items, scripts } = await generateGrouped('reading', 'advanced');
    expect(items).toHaveLength(29);
    expect(scripts).toEqual({});
    expect(new Set(items.map(i => i.group)).size).toBe(GROUP_SIZES.reading.length);
    expect(items.every(i => i.passage && !i.transcript)).toBe(true);
  });

  it('asks again when a document comes back with the wrong number of questions', async () => {
    let calls = 0;
    ai.call.mockImplementation(async (system: unknown) => {
      if (isReview(system)) return { reviews: [] };
      const n = asked(system);
      calls++;
      return { context: 'Lisez.', passage: words(80), items: Array.from({ length: calls === 1 ? n - 1 : n }, (_, i) => question(i)) };
    });
    const { items } = await generateGrouped('reading', 'standard');
    expect(items).toHaveLength(29);
    expect(calls).toBe(GROUP_SIZES.reading.length + 1);
  });
});

describe('recording scripts', () => {
  it('keeps each speaker with their gender and drops empty turns', () => {
    const turns = cleanTurns({
      speakers: [{ name: 'Paul', gender: 'm' }, { name: 'Inès', gender: 'f' }],
      turns: [{ speaker: 'Paul', text: words(25) }, { speaker: 'Inès', text: '  ' }, { speaker: 'Inès', text: words(25) }],
    });
    expect(turns).toEqual([
      { speaker: 'Paul', gender: 'm', text: words(25) },
      { speaker: 'Inès', gender: 'f', text: words(25) },
    ]);
  });

  it('rejects recordings that are too short or missing', () => {
    expect(cleanTurns({ turns: [{ speaker: 'A', text: 'Bonjour.' }] })).toBeNull();
    expect(groupProblem({ context: 'x', items: [] }, 'listening', 4)).toBe('no recording');
  });

  it('reads older dash dialogues as two alternating voices', () => {
    const turns = turnsFromTranscript('— Bonjour.\n— Salut !\n— Ça va ?');
    expect(turns.map(t => [t.speaker, t.gender])).toEqual([['A', 'f'], ['B', 'm'], ['A', 'f']]);
    expect(transcriptOf(turns)).toBe('A : Bonjour.\nB : Salut !\nA : Ça va ?');
  });
});
