// "Learn French" lab: TCF-oriented exercises for the mobile app.
// Every generated exercise is validated (shape, four distinct options, one
// key) and multiple-choice content gets a second, strict examiner review
// before it is served. Good exercises are cached and reused across members,
// so most requests cost no AI call at all.

import { supabase } from '../../../config/supabase';
import { aiJson, rejected } from '../../tcf/tcf.generator';
import { speakTurns } from '../../tcf/tcf.voices';
import { OFFICIAL_FORMAT, CEFR } from '../../tcf/tcf.reference';
import { AppError } from '../../../shared/errors';
import type { Level } from '../../tcf/tcf.constants';

export type Cefr = Level;
const LEVELS: Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export const STYLE = `
- Authentic, natural, grammatically perfect French from France. Register suits the situation (familier, courant, soutenu).
- Everything the learner reads is in French; explanations for the learner are in clear ENGLISH (the app's learners are English speakers).
- Never invent rules. If a usage is debated or both forms are acceptable, do not build a question on it.`;

/** First recognised category from "agreement|conjugation"-style answers. */
const category = (v: unknown, allowed: readonly string[], fallback: string) =>
  String(v ?? '').toLowerCase().split(/[|,/ ]+/).find(c => allowed.includes(c)) ?? fallback;
const CORRECTION_CATS = ['grammar', 'agreement', 'conjugation', 'spelling', 'accent', 'punctuation', 'vocabulary', 'register', 'syntax', 'missing', 'extra'] as const;
/** "B1", "niveau B2", "B1 non atteint" (= below B1, so A2) → a CEFR label. */
const cefrOf = (v: unknown): string => {
  const t = String(v ?? '');
  const m = t.toUpperCase().match(/[ABC][12]/)?.[0] as Cefr | undefined;
  const below = /non atteint|not reached|below/i.test(t);
  if (!m) return 'A1 non atteint';
  if (!below) return m;
  return m === 'A1' ? 'A1 non atteint' : LEVELS[LEVELS.indexOf(m) - 1];
};
export const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
export const wordsIn = (t: string) => (t.trim().match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;
export const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const strList = (v: unknown, n = 8, max = 400) => (Array.isArray(v) ? v.map(x => str(x, max)).filter(Boolean).slice(0, n) : []);

// ── Cache (table french_lab_cache; works without it, just never reuses) ───

const REUSE_POOL = 12;     // once this many are stored for a key, mostly reuse
const REUSE_SHARE = 0.65;

export async function cached<T>(kind: string, level: Cefr, variant: string, make: () => Promise<T>, reuse: { pool?: number; share?: number } = {}): Promise<T> {
  try {
    const { data } = await supabase.from('french_lab_cache').select('id, payload')
      .eq('kind', kind).eq('level', level).eq('variant', variant)
      .order('created_at', { ascending: false }).limit(60);
    if (data && data.length >= (reuse.pool ?? REUSE_POOL) && Math.random() < (reuse.share ?? REUSE_SHARE)) {
      const row = pick(data);
      supabase.rpc('french_lab_served', { p_id: row.id }).then(() => {}, () => {});
      return row.payload as T;
    }
  } catch { /* no cache table yet */ }

  const fresh = await make();
  supabase.from('french_lab_cache').insert({ kind, level, variant, payload: fresh }).then(() => {}, () => {});
  return fresh;
}

/** Tries a generator up to `tries` times until the validator accepts. */
export async function generate<R, T>(tag: string, tries: number, call: () => Promise<R>, accept: (raw: R, attempt: number) => Promise<T | string>): Promise<T> {
  let last = '';
  for (let attempt = 1; attempt <= tries; attempt++) {
    const raw = await call();
    const out = await accept(raw, attempt);
    if (typeof out !== 'string') return out;
    last = out;
    console.warn(`[lab] ${tag} attempt ${attempt}: ${out}`);
  }
  throw new AppError(`Could not prepare this exercise (${last}). Please try again.`, 502);
}

// ── Multiple-choice validation shared by reading and vocabulary ──────────

export interface RawMcq { question?: string; options?: unknown; answer?: unknown; explanation?: string; why?: unknown }
interface Mcq { question: string; options: string[]; answer: number }

/** The model names the correct option by its text (far more reliable than an index). */
export function keyIndex(options: unknown, answer: unknown): number {
  if (!Array.isArray(options)) return -1;
  const norm = (v: unknown) => String(v ?? '').normalize('NFC').toLowerCase()
    .replace(/[’`´]/g, "'").replace(/…/g, '...').replace(/[«»"“”]/g, '').replace(/\u00a0|\u202f/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/[.!?;,]+$/, '').trim();
  if (typeof answer === 'number' || (typeof answer === 'string' && /^\s*\d\s*$/.test(answer))) {
    const i = Number(answer);
    return Number.isInteger(i) && i >= 0 && i < options.length ? i : -1;
  }
  if (typeof answer === 'string' && /^\s*[A-Da-d]\s*[.)]?\s*$/.test(answer)) {
    const i = 'abcd'.indexOf(answer.trim()[0].toLowerCase());
    return i < options.length ? i : -1;
  }
  const a = norm(typeof answer === 'string' ? answer.replace(/^\s*[A-Da-d][.)]\s+/, '') : answer);
  if (!a) return -1;
  const opts = options.map(norm);
  const exact = opts.indexOf(a);
  if (exact >= 0) return exact;
  // "ne … pas (ne mange pas)" or an answer quoting the option inside a sentence
  const inside = opts.map((o, i) => (o && (a.includes(o) || o.includes(a)) ? i : -1)).filter(i => i >= 0);
  if (inside.length === 1) return inside[0];
  if (inside.length > 1) {
    const longest = inside.sort((x, y) => opts[y].length - opts[x].length);
    if (opts[longest[0]].length > opts[longest[1]].length) return longest[0];
  }
  return -1;
}

export function mcqProblem(q: RawMcq): string | null {
  if (!str(q.question)) return 'no question';
  if (!Array.isArray(q.options) || q.options.length !== 4) return 'need 4 options';
  const opts = q.options.map(o => str(o, 300));
  if (opts.some(o => !o)) return 'empty option';
  if (new Set(opts.map(o => o.toLowerCase())).size !== 4) return 'duplicate options';
  const a = typeof q.answer === 'string' && /^\d$/.test(q.answer) ? Number(q.answer) : q.answer;
  if (!Number.isInteger(a) || (a as number) < 0 || (a as number) > 3) return 'bad answer index';
  return null;
}

/** Shuffles options so the key is not always in the same place. */
export function shuffled<T extends { options: string[]; answer: number; why?: unknown }>(q: T): T {
  const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
  return {
    ...q,
    options: order.map(i => q.options[i]),
    answer: order.indexOf(q.answer),
    ...(Array.isArray(q.why) ? { why: order.map(i => (q.why as unknown[])[i]) } : {}),
  };
}

/** True when the key is the longest option in most questions (a give-away). */
function keyLengthBias(qs: Mcq[]) {
  const longest = qs.filter(q => q.options[q.answer].length >= Math.max(...q.options.map(o => o.length)) && q.options[q.answer].length > 1.3 * (q.options.reduce((s, o) => s + o.length, 0) / 4));
  return qs.length >= 4 && longest.length / qs.length > 0.6;
}

// ═════════════════════════════════════════════════════════════════════════
// Audio
// ═════════════════════════════════════════════════════════════════════════

const audioCache = new Map<string, Buffer>();

/** Natural French speech (Google voices when configured). Cached in memory. */
export async function speak(text: string, gender: 'f' | 'm' = 'f'): Promise<Buffer> {
  const key = `${gender}|${text}`;
  const hit = audioCache.get(key);
  if (hit) return hit;
  const audio = await speakTurns([{ speaker: gender === 'm' ? 'H' : 'F', gender, text }]);
  audioCache.set(key, audio);
  if (audioCache.size > 300) audioCache.delete(audioCache.keys().next().value!);
  return audio;
}

// ═════════════════════════════════════════════════════════════════════════
// Dictation
// ═════════════════════════════════════════════════════════════════════════

export type DictationMode = 'word' | 'sentence' | 'paragraph';
export interface DictationItem { id: string; text: string; gender: 'f' | 'm'; hint: string }
export interface DictationSet { mode: DictationMode; context: string; focus: string; items: DictationItem[] }

const DICTATION_CONTEXTS = [
  'conversation du quotidien', 'situation au travail', 'discussion à l’université', 'démarche administrative',
  'bulletin d’informations', 'interview', 'situation sociale', 'récit de voyage', 'correspondance professionnelle',
];

const DICTATION_FOCUS: Record<'A' | 'B' | 'C', string[]> = {
  A: ['sons proches (é/è/ai, ou/u, on/an/in)', 'lettres muettes en fin de mot', 'accents', 'accord du pluriel', 'présent des verbes courants'],
  B: ['homophones grammaticaux (a/à, et/est, ce/se, ou/où, son/sont)', 'accord du participe passé', 'imparfait et passé composé', 'pronoms relatifs', 'futur et conditionnel (-rai/-rais)'],
  C: ['subjonctif après les conjonctions', 'accord du participe passé avec avoir et COD placé avant', 'phrases complexes à subordonnées', 'conditionnel passé et hypothèses', 'registre soutenu et expressions idiomatiques'],
};
const stage = (l: Cefr) => (l.startsWith('A') ? 'A' : l.startsWith('B') ? 'B' : 'C') as 'A' | 'B' | 'C';

export async function dictationSet(level: Cefr, mode: DictationMode, context?: string, focus?: string): Promise<DictationSet> {
  const ctx = context && DICTATION_CONTEXTS.includes(context) ? context : pick(DICTATION_CONTEXTS);
  const foc = focus?.trim() || pick(DICTATION_FOCUS[stage(level)]);
  const count = mode === 'word' ? 8 : mode === 'sentence' ? 4 : 1;
  const length = mode === 'paragraph'
    ? ({ A1: '30–45', A2: '45–60', B1: '60–80', B2: '80–100', C1: '100–120', C2: '110–140' } as const)[level] + ' words'
    : mode === 'sentence'
      ? ({ A1: '5–8', A2: '7–10', B1: '9–14', B2: '12–18', C1: '15–22', C2: '18–26' } as const)[level] + ' words each'
      : 'single words or very short groups (2–3 words)';

  const system = `You write French dictation material for an English-speaking learner preparing the TCF.${STYLE}
Level ${level}: the learner understands ${CEFR.listening[level]}
Mode: ${mode}. Produce ${count} item(s), ${length}. Situation: ${ctx}. Spelling/grammar focus: ${foc}.
- word mode: words that are genuinely tricky to spell from sound at this level (homophones, silent letters, accents). For a homophone, "hint" disambiguates it in French (e.g. "nom masculin : le contraire de froid") WITHOUT spelling the word; otherwise hint is "".
- sentence/paragraph mode: natural, coherent text on the situation that exercises the focus; full punctuation; "hint" is "".
- "gender": "f" or "m" — who reads it (mix them).
Return {"items":[{"text","hint","gender"}]}.`;

  return cached('dictation', level, [mode, context ?? '', focus ?? ''].join('|').slice(0, 200), () => generate('dictation', 3,
    () => aiJson<{ items?: { text?: string; hint?: string; gender?: string }[] }>(system, `Write the ${count} item(s).`, { temperature: 0.9, max_tokens: 2500 }),
    async raw => {
      const items = (raw?.items ?? []).map((it, i) => ({
        id: `d${i + 1}`, text: str(it.text, 1200), hint: str(it.hint, 200),
        gender: (it.gender === 'm' ? 'm' : 'f') as 'f' | 'm',
      })).filter(it => it.text);
      if (items.length < count) return `${items.length}/${count} items`;
      if (mode === 'paragraph' && wordsIn(items[0].text) < 25) return 'paragraph too short';
      return { mode, context: ctx, focus: foc, items: items.slice(0, count) };
    }));
}

export interface DictationError { expected: string; got: string; kind: string }

export async function explainDictation(level: Cefr, original: string, attempt: string, errors: DictationError[]) {
  const list = errors.slice(0, 12).map((e, i) => `${i + 1}. expected "${e.expected}" — wrote "${e.got || '(nothing)'}" — detected: ${e.kind}`).join('\n');
  const system = `You are a patient French teacher correcting a dictation for an English-speaking ${level} learner.${STYLE}
For each error, give the precise rule (e.g. agreement of the past participle with a preceding direct object; a/à; accent changes meaning) in 1–2 sentences of English. If the error is a simple slip with no rule, say so briefly.
Then write ONE short drill targeting the most important rule: a French sentence with a gap "____", 4 options, exactly one correct.
Return {"explanations":[{"expected","got","category":"spelling|accent|grammar|agreement|conjugation|punctuation|missing|extra","rule","explanation"}],"drill":{"instruction","question","options":[4],"answer" (the EXACT text of the correct option),"explanation"}}.`;
  const user = `Original:\n${original}\n\nLearner wrote:\n${attempt}\n\nErrors:\n${list}`;

  return generate('dictation-explain', 2,
    () => aiJson<{ explanations?: Record<string, unknown>[]; drill?: RawMcq & { instruction?: string } }>(system, user, { temperature: 0.3, max_tokens: 3000 }),
    async raw => {
      const explanations = (raw?.explanations ?? []).slice(0, 12).map(e => ({
        expected: str(e.expected, 200), got: str(e.got, 200), category: category(e.category, CORRECTION_CATS, 'spelling'),
        rule: str(e.rule, 300), explanation: str(e.explanation, 600),
      }));
      const d = raw?.drill;
      let drill = null;
      if (d && !mcqProblem({ ...d, answer: keyIndex(d.options, d.answer) })) {
        const bad = await rejected([{ level, question: str(d.question), options: (d.options as string[]).map(o => str(o, 200)), answer: keyIndex(d.options, d.answer) }], 'dictation drill');
        if (!bad.length) drill = shuffled({ instruction: str(d.instruction, 200) || 'Choisissez la bonne réponse.', question: str(d.question), options: (d.options as string[]).map(o => str(o, 200)), answer: keyIndex(d.options, d.answer), explanation: str(d.explanation, 600) });
      }
      return { explanations, drill };
    });
}

// ═════════════════════════════════════════════════════════════════════════
// Writing
// ═════════════════════════════════════════════════════════════════════════

/** Official TCF expression écrite word ranges (France Éducation international). */
export const TCF_WRITING = {
  1: { min: 60,  max: 120, minutes: 15, label: 'Tâche 1 — message' },
  2: { min: 120, max: 150, minutes: 20, label: 'Tâche 2 — récit / article' },
  3: { min: 120, max: 180, minutes: 25, label: 'Tâche 3 — comparer deux points de vue' },
} as const;

export interface WritingPrompt {
  title: string; format: string; register: string; situation: string; audience: string;
  instructions: string; minWords: number; maxWords: number; minutes: number;
  tcfTask: 1 | 2 | 3 | null; documents: { title: string; text: string }[];
}

export async function writingPrompt(level: Cefr, format: string, topic: string, tcfTask: 1 | 2 | 3 | null): Promise<WritingPrompt> {
  const fixed = tcfTask ? TCF_WRITING[tcfTask] : null;
  const range = fixed ?? ({ A1: [30, 60], A2: [50, 90], B1: [90, 140], B2: [140, 200], C1: [180, 250], C2: [220, 300] } as const)[level];
  const minWords = fixed ? fixed.min : range[0 as 0];
  const maxWords = fixed ? fixed.max : (range as readonly number[])[1];
  const minutes = fixed ? fixed.minutes : Math.max(10, Math.round(maxWords / 8));

  const task = tcfTask === 1 ? 'TCF Tâche 1: a message to a named recipient that describes, narrates or explains.'
    : tcfTask === 2 ? 'TCF Tâche 2: an article, letter or contribution for several readers recounting an experience or event, with comments/opinion.'
    : tcfTask === 3 ? 'TCF Tâche 3: compare two points of view on a social question given in two short documents (write the two documents, 70–100 words each, with titles, defending OPPOSITE views), then the learner gives a structured opinion.'
    : `Format: ${format}.`;
  const system = `You write French writing assignments for an English-speaking ${level} learner preparing the TCF.${STYLE}
${task}
Topic: ${topic}. Word range: ${minWords}–${maxWords}.
- "situation": 1–3 French sentences setting a realistic scene; "audience": who reads it; "register": "informel", "courant" or "soutenu";
- "instructions": what to include, in French, speaking to the learner (vous), ending with the word range;
- "title": a short French title. "documents": [] except for Tâche 3 (exactly 2).
Return {"title","register","situation","audience","instructions","documents":[{"title","text"}]}.`;

  return generate('writing-prompt', 3,
    () => aiJson<Record<string, unknown>>(system, 'Write the assignment.', { temperature: 0.9, max_tokens: 2000 }),
    async raw => {
      const documents = Array.isArray(raw?.documents)
        ? (raw.documents as Record<string, unknown>[]).map(d => ({ title: str(d.title, 120), text: str(d.text, 1200) })).filter(d => d.text).slice(0, 2)
        : [];
      const p: WritingPrompt = {
        title: str(raw?.title, 120), format: tcfTask ? TCF_WRITING[tcfTask].label : format,
        register: str(raw?.register, 20) || 'courant', situation: str(raw?.situation, 800),
        audience: str(raw?.audience, 200),
        instructions: tcfTask === 3
          ? `Lisez les deux documents. Rédigez un texte de ${minWords} à ${maxWords} mots dans lequel vous présentez brièvement les deux points de vue, vous les comparez, puis vous donnez et justifiez votre propre opinion.`
          : str(raw?.instructions, 1200),
        minWords, maxWords, minutes, tcfTask, documents,
      };
      if (!p.title || !p.situation || !p.instructions) return 'missing fields';
      if (tcfTask === 3 && documents.length < 2) return 'task 3 needs two documents';
      return p;
    });
}

export const WRITING_CRITERIA = [
  'instructions', 'grammar', 'vocabulary', 'sentences', 'coherence',
  'cohesion', 'argumentation', 'spelling', 'punctuation', 'register',
] as const;

export async function evaluateWriting(level: Cefr, prompt: Partial<WritingPrompt>, text: string) {
  const words = wordsIn(text);
  const min = prompt.minWords ?? 0, max = prompt.maxWords ?? 9999;
  const system = `You are a demanding but encouraging TCF writing examiner and teacher. The learner is an English speaker aiming at ${level}.${STYLE}
Evaluate the text against the assignment. Be honest: do not inflate. Preserve the learner's meaning in every correction.
Score each criterion 0–20: ${WRITING_CRITERIA.join(', ')} ("instructions" = respect of the task, audience and word range; "argumentation": for texts without argument, judge how well ideas are developed and justified).
"score": overall /20 (not a plain average: task fulfilment and grammar weigh most). "cefr": A1…C2 or "A1 non atteint".
"corrections": every real error, each {"original" (exact excerpt),"correction","category":"grammar|agreement|conjugation|spelling|accent|punctuation|vocabulary|register|syntax","explanation" (English, the rule)}.
"improved": the learner's text improved at the NEXT level up, same ideas and structure.
"vocabulary": 3–6 {"basic","better","why"} upgrades of words the learner used. "connectors": 3–5 {"expression","use"} linking words that would help this text.
"strengths": 2–3, "weaknesses": 2–3 (English, specific). "followUp": {"instruction","task"}: one short targeted exercise on the main weakness.
Return {"score","cefr","criteria":{…},"strengths","weaknesses","corrections","improved","vocabulary","connectors","followUp"}.`;
  const user = `ASSIGNMENT (${prompt.format ?? 'free writing'}, register ${prompt.register ?? 'courant'}, ${min}–${max} words):
${prompt.situation ?? ''}
${prompt.instructions ?? ''}
${(prompt.documents ?? []).map((d, i) => `Document ${i + 1} — ${d.title}: ${d.text}`).join('\n')}

LEARNER'S TEXT (${words} words):
${text}`;

  return generate('writing-eval', 2,
    () => aiJson<Record<string, any>>(system, user, { temperature: 0.2, max_tokens: 6000 }),
    async raw => {
      const n = (v: unknown) => Math.max(0, Math.min(20, Math.round(Number(v) * 2) / 2 || 0));
      const criteria = Object.fromEntries(WRITING_CRITERIA.map(k => [k, n(raw?.criteria?.[k])]));
      if (Object.values(criteria).every(v => v === 0) && words > 5) return 'no criteria';
      let score = n(raw?.score);
      // The word range is part of the task: outside it, the mark is capped
      const outside = words < min || words > max * 1.1;
      if (words < min * 0.5) score = Math.min(score, 5);
      else if (outside) score = Math.min(score, 14);
      return {
        score, cefr: cefrOf(raw?.cefr), criteria, words, minWords: min, maxWords: max, withinLimits: !outside,
        strengths: strList(raw?.strengths, 3), weaknesses: strList(raw?.weaknesses, 3),
        corrections: (Array.isArray(raw?.corrections) ? raw.corrections : []).slice(0, 25).map((c: any) => ({
          original: str(c.original, 300), correction: str(c.correction, 300), category: category(c.category, CORRECTION_CATS, 'grammar'), explanation: str(c.explanation, 500),
        })).filter((c: { original: string }) => c.original),
        improved: str(raw?.improved, 6000),
        vocabulary: (Array.isArray(raw?.vocabulary) ? raw.vocabulary : []).slice(0, 6).map((v: any) => ({ basic: str(v.basic, 80), better: str(v.better, 120), why: str(v.why, 300) })).filter((v: { better: string }) => v.better),
        connectors: (Array.isArray(raw?.connectors) ? raw.connectors : []).slice(0, 5).map((v: any) => ({ expression: str(v.expression, 80), use: str(v.use, 300) })).filter((v: { expression: string }) => v.expression),
        followUp: raw?.followUp ? { instruction: str(raw.followUp.instruction, 300), task: str(raw.followUp.task, 800) } : null,
      };
    });
}

// ═════════════════════════════════════════════════════════════════════════
// Reading
// ═════════════════════════════════════════════════════════════════════════

export const READING_KINDS = [
  'message court', 'courriel', 'publicité', 'article de presse', 'billet de blog', 'article d’opinion',
  'document professionnel', 'avis administratif', 'annonce universitaire', 'information publique', 'interview',
  'discussion sur un forum', 'conversation sur un réseau social', 'critique', 'rapport', 'article de vulgarisation',
  'extrait littéraire', 'texte argumentatif',
];

const QUESTION_TYPES = [
  'idée principale', 'intention de l’auteur', 'information précise', 'sens d’une expression', 'vocabulaire en contexte',
  'opinion de l’auteur', 'réaction émotionnelle d’une personne', 'relation entre les personnes', 'information implicite',
  'ton du texte', 'arguments et contre-arguments', 'conclusion', 'relation logique', 'sens d’une phrase', 'inférence',
];

const EMOTIONS = 'déçu, soulagé, méfiant, enthousiaste, indigné, perplexe, reconnaissant, frustré, rassuré, embarrassé, sceptique, réconforté, vexé, résigné, nostalgique, admiratif';

export interface ReadingQuestion { id: string; type: string; question: string; options: string[]; answer: number; why: string[] }
export interface ReadingExercise {
  title: string; kind: string; register: string; text: string; focus: string;
  vocabulary: { word: string; meaning: string }[]; questions: ReadingQuestion[];
}

export async function readingExercise(level: Cefr, focus: 'general' | 'reactions', kindIn?: string): Promise<ReadingExercise> {
  const kind = kindIn && READING_KINDS.includes(kindIn) ? kindIn
    : pick(level.startsWith('A') ? READING_KINDS.slice(0, 10) : READING_KINDS);
  const length = ({ A1: '50–80', A2: '80–120', B1: '140–200', B2: '200–260', C1: '250–330', C2: '300–380' } as const)[level];
  const types = focus === 'reactions'
    ? 'réaction émotionnelle d’une personne, information implicite, relation entre les personnes, ton, intention'
    : [...QUESTION_TYPES].sort(() => Math.random() - 0.5).slice(0, 5).join(', ');

  const system = `You write TCF-style reading comprehension for an English-speaking learner.${STYLE}
${OFFICIAL_FORMAT}
Level ${level}: the learner understands ${CEFR.reading[level]}
Write ONE ${kind} of ${length} words${focus === 'reactions'
    ? `, centred on a realistic situation where people react to news or to each other (e.g. an unexpected message from an employer). The questions ask how people probably feel and why, what their words imply, and which adjective best describes a reaction (use nuanced vocabulary such as: ${EMOTIONS}).`
    : '.'}
Then 5 questions, in text order, covering these types: ${types}.
- Four options each, one clearly correct for a careful reader; distractors plausible and SIMILAR IN LENGTH to the key (the key must not be the longest option).
- "why": four short English explanations, one per option, saying why it is right or wrong.
- "type": the question type in French. "vocabulary": 4–6 useful words from the text with English meanings.
Return {"title","register","text","vocabulary":[{"word","meaning"}],"questions":[{"type","question","options":[4],"answer" (the EXACT text of the correct option),"why":[4] (same order as the options; quote words, never "option A")}]}.`;

  return cached('reading', level, `${focus}|${kindIn && READING_KINDS.includes(kindIn) ? kindIn : ''}`, () => generate('reading', 4,
    () => aiJson<Record<string, any>>(system, 'Write the document and questions.', { temperature: 0.9, max_tokens: 6000 }),
    async (raw, attempt) => {
      const text = str(raw?.text, 6000);
      if (wordsIn(text) < 35) return 'text too short';
      const qs = (Array.isArray(raw?.questions) ? raw.questions as RawMcq[] : []).map(q => ({ ...q, answer: keyIndex(q.options, q.answer) }));
      if (qs.length < 5) return `${qs.length}/5 questions`;
      for (const q of qs) { const p = mcqProblem(q); if (p) return p; }
      if (qs.some(q => !Array.isArray(q.why) || (q.why as unknown[]).length !== 4)) return 'missing per-option explanations';
      const questions = qs.slice(0, 5).map((q, i) => ({
        id: `q${i + 1}`, type: str((q as any).type, 60) || 'compréhension', question: str(q.question, 500),
        options: (q.options as string[]).map(o => str(o, 300)), answer: Number(q.answer), why: (q.why as string[]).map(w => str(w, 400)),
      }));
      if (attempt < 4 && keyLengthBias(questions)) return 'key is usually the longest option';
      if (attempt < 4) {
        const bad = await rejected(questions.map(q => ({ level, question: q.question, options: q.options, answer: q.answer, document: text })), `reading ${level}`);
        if (bad.length) return `review rejected ${bad.length}`;
      }
      return {
        title: str(raw?.title, 160) || kind, kind, register: str(raw?.register, 20) || 'courant', text, focus,
        vocabulary: (Array.isArray(raw?.vocabulary) ? raw.vocabulary : []).slice(0, 6).map((v: any) => ({ word: str(v.word, 80), meaning: str(v.meaning, 200) })).filter((v: { word: string }) => v.word),
        questions: questions.map(shuffled),
      };
    }));
}

// ═════════════════════════════════════════════════════════════════════════
// Vocabulary quiz
// ═════════════════════════════════════════════════════════════════════════

export const VOCAB_FORMATS = {
  meaning:     'Select the correct meaning of a French word or expression (options in English).',
  completion:  'Complete a French sentence with the right word ("____" gap).',
  synonym:     'Find the synonym of a word used in a short French sentence.',
  antonym:     'Find the antonym of a word used in a short French sentence.',
  expression:  'Identify the expression that fits a described situation.',
  preposition: 'Choose the correct preposition in a sentence (verb + preposition, places, time).',
  connector:   'Choose the connector that expresses the right logical link between two clauses.',
  verb:        'Choose the verb that collocates naturally with the noun in the sentence (e.g. prendre une décision).',
  register:    'Choose the option in the right register for a given situation (formal email, chat with a friend…).',
  idiom:       'Complete a French idiomatic expression.',
  definition:  'Identify a word from its French definition.',
  confused:    'Choose between commonly confused words (e.g. amener/apporter, rentrer/retourner, sensible/sensé).',
} as const;
export type VocabFormat = keyof typeof VOCAB_FORMATS;

export interface VocabQuestion { id: string; format: VocabFormat; prompt: string; options: string[]; answer: number; explanation: string; example: string }

export async function vocabQuiz(level: Cefr, formats: VocabFormat[], theme: string): Promise<{ theme: string; questions: VocabQuestion[] }> {
  const chosen = (formats.length ? formats : (Object.keys(VOCAB_FORMATS) as VocabFormat[]));
  const plan = Array.from({ length: 10 }, (_, i) => chosen[i % chosen.length]).sort(() => Math.random() - 0.5);
  const system = `You write French vocabulary questions for an English-speaking ${level} learner preparing the TCF. Words must be used the way French people actually use them — this is NOT a translation drill.${STYLE}
Level ${level} vocabulary: ${CEFR.structures[level]}
Formats:
${plan.map((f, i) => `${i + 1}. ${f}: ${VOCAB_FORMATS[f]}`).join('\n')}
Theme: ${theme}.
AMBIGUITY RULE (most important): before keeping a question, test EVERY option in the sentence. If two options are acceptable in any common register (e.g. "donc"/"si bien que", "prendre"/"rendre une décision", "le"/"un"), change the distractors until only one works. Distractors must be clearly wrong, not merely less frequent.
For each: "prompt" (the full question in French, including the sentence and the word in «guillemets» where relevant; for "meaning" the options are in English), 4 options, one unambiguously correct, "explanation" (English: why it is right and the trap in the others), "example" (a natural French example sentence using the correct answer).
Return {"questions":[{"format","prompt","options":[4],"answer" (the EXACT text of the correct option),"explanation" (quote words, never "option A"),"example"}]} in the order above.`;

  return cached('vocab', level, `${[...new Set(chosen)].sort().join(',')}|${theme}`, () => generate('vocab', 3,
    () => aiJson<{ questions?: (RawMcq & { prompt?: string; format?: string; example?: string })[] }>(system, 'Write the 10 questions.', { temperature: 0.9, max_tokens: 6000 }),
    async (raw, attempt) => {
      const qs = (raw?.questions ?? []).map(q => ({ ...q, question: q.prompt ?? q.question, answer: keyIndex(q.options, q.answer) }));
      const good = qs.filter(q => !mcqProblem(q)).map((q, i) => ({
        id: `v${i + 1}`, format: (q.format && q.format in VOCAB_FORMATS ? q.format : plan[i] ?? 'completion') as VocabFormat,
        prompt: str(q.question, 600), options: (q.options as string[]).map(o => str(o, 200)), answer: Number(q.answer),
        explanation: str(q.explanation, 600), example: str(q.example, 300),
      }));
      let keep = good;
      if (attempt < 3) {
        const bad = new Set(await rejected(good.map(q => ({ level, question: q.prompt, options: q.options, answer: q.answer })), `vocab ${level}`));
        keep = good.filter((_, i) => !bad.has(i));
      }
      if (keep.length < 7) return `only ${keep.length} good questions`;
      return { theme, questions: keep.map(shuffled) };
    }));
}

export function parseLevel(v: unknown): Cefr {
  return LEVELS.includes(v as Cefr) ? (v as Cefr) : 'B1';
}
