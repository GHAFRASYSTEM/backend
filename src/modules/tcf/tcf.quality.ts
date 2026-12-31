// Question quality from real answers (classical item analysis).
//
// For every question: how many answered (n), the share who got it right
// (p, its observed difficulty), discrimination (D: share right among the
// strongest 27% of candidates minus the weakest 27%, ranked on the OTHER
// questions of the section) and how often each option was picked.
// Questions that behave badly are flagged; an exam with several seriously
// bad questions stops being handed out.

import { supabase } from '../../config/supabase';
import { LEVELS, type Level, type McqSectionKey } from './tcf.constants';
import type { ExamContent, McqItem } from './tcf.generator';

/** Answers needed before a question is judged. */
export const MIN_RESPONSES = 12;
/** Seriously flawed questions that retire an exam. */
export const RETIRE_AFTER = 4;

export type Flag =
  | 'key_suspect'        // most people, including strong ones, pick another option: wrong or ambiguous key
  | 'negative_discrimination' // weaker candidates do better than stronger ones
  | 'too_easy_for_level' // labelled B2+ but almost everyone gets it
  | 'too_hard_for_level' // labelled A1–A2 but most people miss it
  | 'dead_distractor';   // an option nobody ever picks (weak, not serious)

export const SERIOUS: Flag[] = ['key_suspect', 'negative_discrimination'];

export interface ItemStat {
  section: McqSectionKey;
  item_id: string;
  level: Level;
  topic: string | null;
  n: number;
  p: number;                 // 0–1
  d: number | null;          // −1…1
  options: number[];         // picks per option A–D
  unanswered: number;
  flags: Flag[];
}

export interface Response {
  section: McqSectionKey; item_id: string; level: string; topic: string | null;
  given: number | null; correct: boolean; rest_score: number;
}

const round = (x: number) => Math.round(x * 100) / 100;

/** Rows to store for one completed attempt. */
export function responsesFor(attemptId: string, examId: string, content: ExamContent,
  answers: Record<McqSectionKey, Record<string, unknown>>) {
  const rows: (Response & { attempt_id: string; exam_id: string })[] = [];
  for (const section of ['listening', 'structures', 'reading'] as McqSectionKey[]) {
    const items = content[section] as McqItem[];
    const given = (i: McqItem) => {
      const g = answers[section]?.[i.id];
      return typeof g === 'number' && Number.isInteger(g) && g >= 0 && g <= 3 ? g : null;
    };
    const right = items.map(i => given(i) === i.answer);
    const total = right.filter(Boolean).length;
    items.forEach((item, k) => rows.push({
      attempt_id: attemptId, exam_id: examId, section, item_id: item.id, level: item.level, topic: item.topic ?? null,
      given: given(item), correct: right[k],
      rest_score: items.length > 1 ? round(((total - (right[k] ? 1 : 0)) / (items.length - 1)) * 100) : 0,
    }));
  }
  return rows;
}

/** Statistics and flags for one question. */
export function analyseItem(item: McqItem, section: McqSectionKey, responses: Response[]): ItemStat {
  const n = responses.length;
  const options = [0, 0, 0, 0];
  let unanswered = 0;
  for (const r of responses) r.given === null ? unanswered++ : options[r.given]++;
  const p = n ? responses.filter(r => r.correct).length / n : 0;

  let d: number | null = null;
  if (n >= MIN_RESPONSES) {
    const ranked = [...responses].sort((a, b) => b.rest_score - a.rest_score);
    const k = Math.max(1, Math.round(n * 0.27));
    const share = (rs: Response[]) => rs.filter(r => r.correct).length / rs.length;
    d = share(ranked.slice(0, k)) - share(ranked.slice(-k));
  }

  const flags: Flag[] = [];
  if (n >= MIN_RESPONSES) {
    const li = LEVELS.indexOf(item.level);
    const topDistractor = Math.max(...options.filter((_, i) => i !== item.answer));
    if (p < 0.2 && topDistractor > options[item.answer]) flags.push('key_suspect');
    if (d !== null && d < 0) flags.push('negative_discrimination');
    if (li >= LEVELS.indexOf('B2') && p >= 0.95) flags.push('too_easy_for_level');
    if (li <= LEVELS.indexOf('A2') && p < 0.35) flags.push('too_hard_for_level');
    if (n >= 30 && options.some((c, i) => i !== item.answer && c === 0)) flags.push('dead_distractor');
  }

  return { section, item_id: item.id, level: item.level, topic: item.topic ?? null,
    n, p: round(p), d: d === null ? null : round(d), options, unanswered, flags };
}

/** Recomputes an exam's question statistics; retires it if too many questions are bad. */
export async function refreshExamStats(examId: string, content: ExamContent) {
  const { data, error } = await supabase.from('tcf_responses')
    .select('section, item_id, level, topic, given, correct, rest_score')
    .eq('exam_id', examId).limit(20000);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Response[];

  const stats: ItemStat[] = [];
  for (const section of ['listening', 'structures', 'reading'] as McqSectionKey[]) {
    for (const item of content[section] as McqItem[]) {
      stats.push(analyseItem(item, section, rows.filter(r => r.section === section && r.item_id === item.id)
        .map(r => ({ ...r, rest_score: Number(r.rest_score) }))));
    }
  }
  const serious = stats.filter(s => s.flags.some(f => SERIOUS.includes(f)));
  const update: Record<string, unknown> = { item_stats: { updated_at: new Date().toISOString(), items: stats } };
  if (serious.length >= RETIRE_AFTER) {
    update.retired_at = new Date().toISOString();
    update.retired_reason = `${serious.length} flawed questions: ${serious.map(s => s.item_id).join(', ')}`;
    console.warn(`[tcf] exam ${examId} retired — ${update.retired_reason}`);
  }
  await supabase.from('tcf_exams').update(update).eq('id', examId).is('retired_at', null);
  return { stats, retired: serious.length >= RETIRE_AFTER };
}

/** Records one finished attempt's answers and refreshes the exam's statistics. Never throws. */
export async function recordResponses(attemptId: string, examId: string, content: ExamContent,
  answers: Record<McqSectionKey, Record<string, unknown>>) {
  try {
    const rows = responsesFor(attemptId, examId, content, answers);
    const { error } = await supabase.from('tcf_responses').upsert(rows, { onConflict: 'attempt_id,section,item_id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    await refreshExamStats(examId, content);
  } catch (err: any) {
    console.warn('[tcf] response stats failed:', err?.message ?? err);
  }
}

/** For admins: the worst-behaving questions across all exams. */
export async function flaggedItems(limit = 100) {
  const { data, error } = await supabase.from('tcf_exams')
    .select('id, band, created_at, retired_at, retired_reason, item_stats, content')
    .not('item_stats', 'is', null).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);

  const exams = (data ?? []).map(e => ({
    id: e.id, band: e.band, created_at: e.created_at, retired_at: e.retired_at, retired_reason: e.retired_reason,
    measured: (e.item_stats?.items as ItemStat[] ?? []).filter(s => s.n >= MIN_RESPONSES).length,
  }));
  const items = (data ?? []).flatMap(e => ((e.item_stats?.items ?? []) as ItemStat[])
    .filter(s => s.flags.length)
    .map(s => {
      const item = (e.content?.[s.section] as McqItem[] | undefined)?.find(i => i.id === s.item_id);
      return { exam_id: e.id, ...s, question: item?.question, options_text: item?.options, answer: item?.answer };
    }))
    .sort((a, b) => Number(b.flags.some(f => SERIOUS.includes(f))) - Number(a.flags.some(f => SERIOUS.includes(f))) || a.p - b.p)
    .slice(0, limit);
  return { thresholds: { min_responses: MIN_RESPONSES, retire_after: RETIRE_AFTER }, exams, items };
}
