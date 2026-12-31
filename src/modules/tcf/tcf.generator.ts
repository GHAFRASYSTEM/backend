// Builds a complete TCF mock exam with the AI, in small batches run in
// parallel, then records the listening audio. Every question is checked
// (four options, one valid answer) and its options are shuffled so the
// correct answer is not always A.

import { callGroqForJSON } from '../french-ai/french-ai.service';
import { supabase } from '../../config/supabase';
import {
  EXAM_FORMAT, GRAMMAR_TOPICS, GROUP_SIZES, LISTENING_KINDS, READING_KINDS, THEMES, WRITING_WORDS, levelPlan,
  type Band, type Level, type McqSectionKey,
} from './tcf.constants';
import { speakTurns, transcriptOf, type Gender, type Turn } from './tcf.voices';
import { OFFICIAL_FORMAT, STRUCTURES_ITEM_TYPES, cefrGuide } from './tcf.reference';

export const AUDIO_BUCKET = 'tcf-audio';

export interface McqItem {
  id:          string;
  /** Listening/reading: questions sharing one recording or text have the same group. */
  group?:      string;
  level:       Level;
  /** listening/reading: document type; structures: grammar topic */
  topic:       string;
  /** Short French instruction shown to the candidate (never the transcript). */
  context:     string;
  /** Listening only: what the candidate hears. Never sent before the exam ends. */
  transcript?: string;
  /** Reading only: the document to read. */
  passage?:    string;
  question:    string;
  options:     string[];
  answer:      number;
  /** English explanation shown in the results. */
  explanation: string;
}

export interface WritingTask {
  id:           string;
  task:         1 | 2 | 3;
  title:        string;
  instructions: string;
  documents?:   { title: string; text: string }[];
  min_words:    number;
  max_words:    number;
}

export interface ExamContent {
  /** 2 = grouped documents (see EXAM_FORMAT); missing on older exams. */
  version?:   number;
  band:       Band;
  focus:      string[];
  listening:  McqItem[];
  structures: McqItem[];
  reading:    McqItem[];
  writing:    WritingTask[];
  /** recording key (group id, or item id on older exams) -> storage path */
  audio:      Record<string, string>;
  /** listening group id -> who says what, for the multi-voice recording */
  scripts?:   Record<string, Turn[]>;
}

const BATCH = { listening: 5, structures: 6, reading: 5 } as const;

/** Grammar points only asked from B1 up. */
const ADVANCED_TOPICS = new Set(['subjonctif', 'conditionnel', 'futur et hypothèse', 'pronoms relatifs', 'expressions idiomatiques', 'syntaxe']);

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ── AI calls ───────────────────────────────────────────────────────────────
// Free Groq keys allow ~10 requests a minute each. Every TCF call shares one
// queue (3 in flight at most), and when all keys are rate-limited the call
// waits and tries again instead of failing the exam.
const MAX_IN_FLIGHT = 3;
let inFlight = 0;
const waiting: (() => void)[] = [];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function aiJson<T>(system: string, user: string, opts: { temperature?: number; max_tokens?: number }): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>(r => waiting.push(r));
  inFlight++;
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        return await callGroqForJSON<T>(system, user, opts);
      } catch (err: any) {
        const rateLimited = /exhausted|rate limit|429/i.test(String(err?.message ?? ''));
        if (!rateLimited || attempt >= 6) throw err;
        await sleep(15_000 * attempt);
      }
    }
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

/** Runs tasks with at most `limit` in flight (Groq rate limits). */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); }
  }));
  return out;
}

const COMMON_RULES = `
You write questions for the TCF Tout Public (Test de Connaissance du Français) published by France Éducation international.
- Authentic, natural, grammatically perfect French from France. Vary register (familier, courant, soutenu) with the level.
- EVERYTHING the candidate sees is in FRENCH: context, question and all four options. Only "explanation" is in English.
- Each question has exactly 4 DIFFERENT options (never repeat an option). Exactly one is correct; the three distractors are plausible, similar in length and style, and clearly wrong for a careful reader.
- The difficulty must match the CEFR level given for each item precisely (A1 very simple and concrete … C2 implicit, nuanced, idiomatic, abstract).
- Do not reuse names, places or situations across items. Never copy real exam questions.
- "answer" is the 0-based index of the correct option in "options".
- "explanation" is 1–2 sentences in ENGLISH explaining why the answer is right (for the results page).
${OFFICIAL_FORMAT}`;

interface RawItem {
  context?: string; transcript?: string; passage?: string; question?: string;
  options?: string[]; answer?: number | string; explanation?: string; topic?: string;
}

/** Why an item is unusable, or null if it is fine. */
function itemProblem(raw: RawItem, section: McqSectionKey): string | null {
  if (!raw || typeof raw.question !== 'string' || !raw.question.trim()) return 'no question';
  if (!Array.isArray(raw.options) || raw.options.length !== 4) return `${raw.options?.length ?? 0} options`;
  if (raw.options.some(o => typeof o !== 'string' || !o.trim())) return 'empty option';
  if (new Set(raw.options.map(o => o.trim().toLowerCase())).size !== 4) return 'duplicate options';
  if (typeof raw.answer === 'string' && /^\d$/.test(raw.answer)) raw.answer = Number(raw.answer);
  const answer = raw.answer as number;
  if (!Number.isInteger(answer) || answer < 0 || answer > 3) return `answer ${JSON.stringify(raw.answer)}`;
  if (section === 'listening' && (typeof raw.transcript !== 'string' || raw.transcript.trim().length < 20)) return 'no transcript';
  if (section === 'reading' && (typeof raw.passage !== 'string' || raw.passage.trim().length < 20)) return 'no passage';
  return null;
}

/** Shuffles options and moves the answer index with them. */
function finalize(raw: RawItem, id: string, level: Level, topic: string): McqItem {
  const correct = raw.options![raw.answer as number];
  const options = shuffle(raw.options!.map(o => o.trim()));
  return {
    id, level, topic,
    context: (raw.context ?? '').trim(),
    ...(raw.transcript ? { transcript: raw.transcript.trim() } : {}),
    ...(raw.passage ? { passage: raw.passage.trim() } : {}),
    question: raw.question!.trim(),
    options,
    answer: options.indexOf(correct.trim()),
    explanation: (raw.explanation ?? '').trim(),
  };
}

function batchPrompt(section: McqSectionKey, specs: { level: Level; topic: string; theme: string }[]) {
  const list = specs.map((s, i) => `${i + 1}. level ${s.level} — ${section === 'structures' ? 'point' : 'document'}: ${s.topic} — thème: ${s.theme}`).join('\n');

  if (section === 'listening') return {
    system: `${COMMON_RULES}
SECTION: Compréhension orale. Each item is ONE short recording followed by ONE question.
- "transcript": what is heard, written as natural speech. For dialogues put each turn on its own line, starting with "— ". A1–A2: 25–60 words; B1–B2: 60–120 words; C1–C2: 100–170 words.
- "context": one short French sentence telling the candidate what they will hear (e.g. "Vous entendez un message sur un répondeur."). Do NOT reveal the content.
- Questions test main idea, specific details, speaker intention, opinion, implication or context — vary them.
- The candidate does not see the transcript, so the question and options must make sense without it.
Return {"items":[{"context","transcript","question","options":[4],"answer","explanation"}]} in the same order as requested.`,
    user: `Write these ${specs.length} listening items, in order:\n${list}`,
  };

  if (section === 'reading') return {
    system: `${COMMON_RULES}
SECTION: Compréhension écrite. Each item is ONE written document followed by ONE question.
- "passage": the full document text, formatted like the real thing (email headers, ad layout, article title…). A1–A2: 30–80 words; B1–B2: 90–170 words; C1–C2: 160–260 words.
- "context": short French instruction, e.g. "Lisez ce courriel."
- Questions test main idea, specific information, vocabulary in context, author's intention, implied meaning, argument or logical link — vary them.
Return {"items":[{"context","passage","question","options":[4],"answer","explanation"}]} in the same order as requested.`,
    user: `Write these ${specs.length} reading items, in order:\n${list}`,
  };

  return {
    system: `${COMMON_RULES}
SECTION: Maîtrise des structures de la langue. Each item is a short realistic sentence or mini-dialogue testing the grammar or vocabulary point given.
${STRUCTURES_ITEM_TYPES}
- Calibrate each item to its level using these CEFR descriptors:
${cefrGuide('structures', specs.map(x => x.level))}
- "question": the sentence(s) with the gap, set in a real-life situation, not an isolated rule.
- "context": "Choisissez la bonne réponse."
- "topic": the point tested, copied from the request.
- GAP RULES: the gap "_____" replaces exactly the words each option supplies — no word before or after the gap may duplicate or clash with an option (never "___ le centre" with options ending in "du"). Read the full sentence with EACH option inserted: exactly one must be grammatical AND natural; the others must be clearly wrong, not just less usual. Avoid gaps where several tenses or determiners would be acceptable (e.g. "le"/"un", "a"/"avait") unless the context rules them out explicitly.
- Never print the answer in the sentence (no "(les)" hints); only an infinitive in brackets for a verb to conjugate.
Return {"items":[{"context","question","options":[4],"answer","explanation","topic"}]} in the same order as requested.`,
    user: `Write these ${specs.length} grammar/vocabulary items, in order:\n${list}`,
  };
}

// ── Second opinion: a strict examiner checks every question before it is kept ─

const REVIEW_SYSTEM = `You are a strict TCF examiner from France Éducation international reviewing draft multiple-choice questions written by a colleague. Native-level French. Be severe: a flawed question is worse than no question.
Method: for every question, silently rebuild the full sentence with EACH of the four options inserted in the gap and read it as a native speaker would.
A question FAILS if ANY of these is true:
- the keyed answer is not correct, or is not the ONLY correct/acceptable option (two options both acceptable = FAIL, e.g. "le"/"un" or "a"/"avait" both fitting);
- inserting an option produces broken French around the gap (e.g. "du le", doubled articles);
- the sentence gives the answer away (e.g. the expected pronoun in brackets);
- an option is not real, correctly spelled French (garbled forms, repeated words, invented words) — except deliberate errors in a "spot the mistake" question;
- the question is ambiguous, answerable without the document, or depends on trivia;
- it is grossly off its stated CEFR level.
Return {"reviews":[{"ok":true|false,"problem":"short reason in English, empty if ok"}]} — one review per question, same order.`;

interface Reviewable { level: Level; question: string; options: string[]; answer: number; document?: string }

/** Indexes of the questions the examiner rejects (none if the review itself fails). */
export async function rejected(questions: Reviewable[], tag: string): Promise<number[]> {
  const doc = questions[0]?.document;
  const body = (doc ? `DOCUMENT:\n${doc}\n\n` : '') + questions.map((q, i) =>
    `${i + 1}. [${q.level}] ${q.question}\n${q.options.map((o, k) => `   ${'ABCD'[k]}. ${o}`).join('\n')}\n   KEY: ${'ABCD'[q.answer]}`).join('\n\n');
  try {
    const res = await aiJson<{ reviews?: { ok?: boolean; problem?: string }[] }>(REVIEW_SYSTEM, body, { temperature: 0, max_tokens: 3000 });
    const bad = (res?.reviews ?? []).map((r, i) => (r?.ok === false ? i : -1)).filter(i => i >= 0 && i < questions.length);
    if (bad.length) console.warn(`[tcf] review ${tag}: rejected ${bad.map(i => `#${i + 1} (${res!.reviews![i].problem ?? ''})`).join('; ')}`);
    return bad;
  } catch (err: any) {
    console.warn(`[tcf] review ${tag} skipped:`, err?.message ?? err);
    return [];
  }
}

// ── Listening and reading: a few documents, several questions each ──────────

interface RawGroup {
  context?: string;
  passage?: string;
  speakers?: { name?: string; gender?: string }[];
  turns?: { speaker?: string; text?: string }[];
  items?: RawItem[];
}

type GroupSection = 'listening' | 'reading';
interface GroupSpec { levels: Level[]; kind: string; theme: string; names: { f: string[]; m: string[] } }

const FIRST_NAMES = {
  f: ['Camille', 'Léa', 'Manon', 'Chloé', 'Inès', 'Sarah', 'Julie', 'Nathalie', 'Sophie', 'Amina', 'Élodie', 'Margaux',
      'Isabelle', 'Lucie', 'Pauline', 'Fatou', 'Hélène', 'Agathe', 'Yasmine', 'Céline', 'Anaïs', 'Mathilde', 'Nadia', 'Valérie'],
  m: ['Thomas', 'Hugo', 'Antoine', 'Karim', 'Julien', 'Mathieu', 'Nicolas', 'Olivier', 'Baptiste', 'Mehdi', 'Louis', 'Théo',
      'Romain', 'Pierre', 'Yanis', 'Kofi', 'Laurent', 'Vincent', 'Sébastien', 'Adrien', 'Rémi', 'Bruno', 'Samuel', 'François'],
};

/** Longest recording (words) accepted at each stage: two listens must fit the 25 minutes. */
const MAX_WORDS = [140, 230, 290];

const top = (levels: Level[]) => levels[levels.length - 1];
const band3 = (l: Level) => (l === 'A1' || l === 'A2' ? 0 : l === 'B1' || l === 'B2' ? 1 : 2);

function groupPrompt(section: GroupSection, spec: GroupSpec) {
  const n = spec.levels.length;
  const level = top(spec.levels);
  const q = `"items": exactly ${n} questions about this document, in the order the information appears, easiest first, at these CEFR levels: ${spec.levels.join(', ')}.
- Calibrate each question to its level using these CEFR descriptors:
${cefrGuide(section, spec.levels)}
- Each question targets a DIFFERENT part or idea of the document (main idea, a detail, an intention, an opinion, an implication, a word in context…). Never two questions on the same point.
- A question must be impossible to answer without the document.
- Each item: {"question","options":[4],"answer","explanation"}.`;

  if (section === 'listening') {
    const words = ['70–110', '130–190', '170–240'][band3(level)];
    return {
      system: `${COMMON_RULES}
SECTION: Compréhension orale. ONE recording followed by ${n} questions.
- "context": one short French sentence telling the candidate what they will hear (e.g. "Vous allez entendre une conversation entre deux collègues."). Never reveal the content.
- "speakers": 1 to 3 people, each {"name","gender"} with gender "f" or "m". Announcements, news, lectures and voicemails have ONE speaker; conversations and interviews have 2–3, of mixed genders when natural. Use ONLY these first names (or a role such as "Journaliste", "Agent SNCF"): women ${spec.names.f.join(', ')}; men ${spec.names.m.join(', ')}.
- "turns": the recording as spoken, in order: [{"speaker": name from "speakers", "text"}]. Natural spoken French from France (at B1+ include hesitations, reformulations, interruptions). STRICTLY ${words} words in total — never longer.
${q}
Return {"context","speakers":[…],"turns":[…],"items":[…]}.`,
      user: `Recording type: ${spec.kind}. Theme: ${spec.theme}. Recording level: ${level}.`,
    };
  }

  const words = ['100–160', '170–250', '230–320'][band3(level)];
  return {
    system: `${COMMON_RULES}
SECTION: Compréhension écrite. ONE written document followed by ${n} questions.
- "passage": the full document, formatted like the real thing (email headers, ad layout, article title…). ${words} words.
- "context": short French instruction, e.g. "Lisez cet article puis répondez aux questions."
${q}
Return {"context","passage","items":[…]}.`,
    user: `Document type: ${spec.kind}. Theme: ${spec.theme}. Document level: ${level}.`,
  };
}

/** The recording's turns, or null if unusable. */
function cleanTurns(raw: RawGroup): Turn[] | null {
  const genders = new Map<string, Gender>();
  for (const sp of raw.speakers ?? []) {
    if (sp?.name?.trim()) genders.set(sp.name.trim(), sp.gender?.toLowerCase().startsWith('m') ? 'm' : 'f');
  }
  const turns = (raw.turns ?? [])
    .filter(t => typeof t?.text === 'string' && t.text.trim())
    .map(t => {
      const speaker = (t.speaker ?? '').trim() || [...genders.keys()][0] || 'Voix';
      return { speaker, gender: genders.get(speaker) ?? 'f', text: t.text!.trim() };
    });
  const words = turns.reduce((n, t) => n + t.text.split(/\s+/).length, 0);
  return turns.length && words >= 40 ? turns : null;
}

function groupProblem(raw: RawGroup, section: GroupSection, n: number, maxWords = Infinity): string | null {
  if (!raw || typeof raw.context !== 'string') return 'no context';
  if (section === 'listening') {
    const turns = cleanTurns(raw);
    if (!turns) return 'no recording';
    const words = turns.reduce((k, t) => k + t.text.split(/\s+/).length, 0);
    if (words > maxWords) return `recording too long (${words} words)`;
  }
  if (section === 'reading' && (typeof raw.passage !== 'string' || raw.passage.trim().length < 200)) return 'no passage';
  if (!Array.isArray(raw.items) || raw.items.length !== n) return `${raw.items?.length ?? 0}/${n} questions`;
  for (const item of raw.items) {
    const p = itemProblem(item, 'structures');
    if (p) return p;
  }
  return null;
}

export interface GroupedSection { items: McqItem[]; scripts: Record<string, Turn[]> }

async function generateGrouped(section: GroupSection, band: Band): Promise<GroupedSection> {
  const levels = levelPlan(band, section);
  const kinds = shuffle([...(section === 'listening' ? LISTENING_KINDS : READING_KINDS)]);
  const themes = shuffle([...THEMES]);
  const prefix = section === 'listening' ? 'L' : 'R';

  // Different people in every recording
  const women = shuffle(FIRST_NAMES.f), men = shuffle(FIRST_NAMES.m);
  let from = 0;
  const specs: (GroupSpec & { first: number })[] = GROUP_SIZES[section].map((size, g) => {
    const spec = {
      levels: levels.slice(from, from + size), kind: kinds[g % kinds.length], theme: themes[g % themes.length], first: from,
      names: { f: women.slice(g * 3, g * 3 + 3), m: men.slice(g * 3, g * 3 + 3) },
    };
    from += size;
    return spec;
  });

  const groups = await pool(specs.map((spec, g) => async () => {
    const groupId = `${prefix}G${g + 1}`;
    for (let attempt = 1; attempt <= 4; attempt++) {
      const { system, user } = groupPrompt(section, spec);
      const raw = await aiJson<RawGroup>(system, user, { temperature: 0.9, max_tokens: 7000 });
      // Accept a slightly long recording on the last try rather than fail the exam
      const maxWords = attempt < 4 ? MAX_WORDS[band3(top(spec.levels))] : Infinity;
      const problem = groupProblem(raw, section, spec.levels.length, maxWords);
      if (problem) {
        console.warn(`[tcf] ${section} ${groupId} attempt ${attempt}: ${problem}`);
        continue;
      }
      const turns = section === 'listening' ? cleanTurns(raw)! : null;
      // The last try is kept as is rather than failing the whole exam
      if (attempt < 4) {
        const document = turns ? transcriptOf(turns) : raw.passage!;
        const bad = await rejected(raw.items!.map((it, k) => ({
          level: spec.levels[k], question: it.question!, options: it.options!, answer: it.answer as number, document,
        })), `${section} ${groupId}`);
        if (bad.length) continue;
      }
      const items = raw.items!.map((item, k) => ({
        ...finalize(
          { ...item, context: raw.context, ...(turns ? { transcript: transcriptOf(turns) } : { passage: raw.passage }) },
          `${prefix}${spec.first + k + 1}`, spec.levels[k], spec.kind,
        ),
        group: groupId,
      }));
      return { groupId, items, turns };
    }
    throw new Error(`Could not generate ${section} ${groupId}`);
  }), 3);

  return {
    items: groups.flatMap(g => g.items),
    scripts: Object.fromEntries(groups.filter(g => g.turns).map(g => [g.groupId, g.turns!])),
  };
}

export async function generateSection(section: McqSectionKey, band: Band, focus: string[]): Promise<McqItem[]> {
  const levels = levelPlan(band, section);
  const themes = shuffle([...THEMES]);
  const kinds = section === 'listening' ? LISTENING_KINDS : section === 'reading' ? READING_KINDS : GRAMMAR_TOPICS;

  // Grammar points that make sense at each level (no subjunctive at A1)
  const fits = (topic: string, level: Level) =>
    section !== 'structures' || !ADVANCED_TOPICS.has(topic) || ['B1', 'B2', 'C1', 'C2'].includes(level);

  // Targeted exams: about half the grammar items drill the member's weak points
  let f = 0;
  const specs = levels.map((level, i) => {
    const focusTopic = section === 'structures' && focus.length && i % 2 === 0 ? focus[f++ % focus.length] : null;
    const options = kinds.filter(k => fits(k, level));
    return {
      level,
      theme: themes[i % themes.length],
      topic: focusTopic && fits(focusTopic, level) ? focusTopic : pick(options.length ? options : kinds),
    };
  });

  const size = BATCH[section];
  const batches: typeof specs[] = [];
  for (let i = 0; i < specs.length; i += size) batches.push(specs.slice(i, i + size));

  const results = await pool(batches.map((batch, b) => async () => {
    // Keep every good item; ask again only for the broken ones
    const done: (McqItem | null)[] = batch.map(() => null);
    for (let attempt = 1; attempt <= 4; attempt++) {
      const missing = batch.map((spec, k) => ({ spec, k })).filter(x => !done[x.k]);
      if (!missing.length) break;
      const { system, user } = batchPrompt(section, missing.map(x => x.spec));
      const res = await aiJson<{ items?: RawItem[] }>(system, user, { temperature: 0.9, max_tokens: 7000 });
      const items = res?.items ?? [];
      const problems: string[] = [];
      const fresh: number[] = [];
      missing.forEach(({ spec, k }, j) => {
        const problem = items[j] ? itemProblem(items[j], section) : 'missing';
        if (problem) { problems.push(problem); return; }
        done[k] = finalize(items[j], `${section[0].toUpperCase()}${b * size + k + 1}`, spec.level, spec.topic);
        fresh.push(k);
      });
      if (attempt < 4 && fresh.length) {
        const bad = await rejected(fresh.map(k => ({ ...done[k]!, document: done[k]!.passage ?? done[k]!.transcript })), `${section} batch ${b + 1}`);
        for (const i of bad) { done[fresh[i]] = null; problems.push('rejected by review'); }
      }
      if (problems.length) console.warn(`[tcf] ${section} batch ${b + 1} attempt ${attempt}: ${problems.length} redo (${problems.join(', ')})`);
    }
    if (done.some(d => !d)) throw new Error(`Could not generate ${section} batch ${b + 1}`);
    return done as McqItem[];
  }), 3);

  return results.flat();
}

export async function generateWriting(band: Band): Promise<WritingTask[]> {
  const themes = shuffle([...THEMES]).slice(0, 3);
  const system = `You write the "Expression écrite" part of the TCF Tout Public, in French, following the official format exactly.
Task 1: a message (email, note, invitation reply…) to a named recipient: describe, narrate or explain. ${WRITING_WORDS[0].min}–${WRITING_WORDS[0].max} words.
Task 2: an article, letter, blog post or contribution for a given audience: recount an experience and give your opinion. ${WRITING_WORDS[1].min}–${WRITING_WORDS[1].max} words.
Task 3: a debate question on a social topic, and two short documents (80–110 words each, written by you, each with a title) defending OPPOSING answers to it. For task 3, put the debate question alone in "question" (one French sentence ending with "?"), and "instructions" may be empty.
For tasks 1 and 2, "instructions" speak to the candidate (vous): situation, audience, what to include, and the word range.
"title": a short French title for the task, without "Task"/"Tâche" or a number.
No vocabulary help, no model answers.
Difficulty: ${band === 'advanced' ? 'demanding (B2–C1 topics)' : band === 'foundation' ? 'accessible (A2–B1 topics)' : 'B1–B2 topics'}.
Return {"tasks":[{"title","instructions","question","documents":[{"title","text"}]}]} — exactly 3 tasks in order; "question" and "documents" only for task 3 (exactly 2 documents).`;
  const user = `Themes to use, one per task: ${themes.join(' ; ')}.`;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await aiJson<{ tasks?: { title?: string; instructions?: string; question?: string; documents?: { title?: string; text?: string }[] }[] }>(
      system, user, { temperature: 0.9, max_tokens: 5000 });
    const tasks = res?.tasks ?? [];
    const debate = tasks.length === 3 ? debateQuestion(tasks[2]) : null;
    const ok = tasks.length === 3 && tasks.slice(0, 2).every(t => t.title?.trim() && t.instructions?.trim())
      && !!tasks[2].title?.trim() && !!debate
      && (tasks[2].documents?.filter(d => d.text?.trim()).length ?? 0) >= 2;
    if (ok) {
      return tasks.map((t, i) => ({
        id: `W${i + 1}`, task: (i + 1) as 1 | 2 | 3,
        title: t.title!.trim(),
        instructions: i === 2 ? task3Instructions(debate!) : t.instructions!.trim(),
        ...(i === 2 ? { documents: t.documents!.filter(d => d.text?.trim()).slice(0, 2).map(d => ({ title: (d.title ?? '').trim(), text: d.text!.trim() })) } : {}),
        min_words: WRITING_WORDS[i].min, max_words: WRITING_WORDS[i].max,
      }));
    }
    console.warn(`[tcf] writing tasks invalid (attempt ${attempt})`);
  }
  throw new Error('Could not generate writing tasks');
}

/** The bare debate question: the first sentence ending in "?" wherever the model put it. */
function debateQuestion(t: { title?: string; instructions?: string; question?: string }): string | null {
  for (const text of [t.question, t.title, t.instructions]) {
    const m = (text ?? '').match(/[^.!?:«»"\n]*\?/);
    if (m && m[0].trim().length > 15) return m[0].trim();
  }
  return null;
}

/** Task 3 wording is fixed so the candidate is never asked to write the documents. */
function task3Instructions(question: string) {
  const q = question.replace(/^[«"\s]+|[»"\s]+$/g, '');
  return `Vous participez à un forum en ligne sur la question suivante : « ${q} »\n` +
    `Lisez les deux documents ci-dessous. Rédigez un texte de ${WRITING_WORDS[2].min} à ${WRITING_WORDS[2].max} mots dans lequel ` +
    `vous présentez brièvement les deux points de vue, vous les comparez, puis vous donnez et justifiez votre propre opinion.`;
}

/** Older exams: a plain transcript, dialogue turns starting with "— ". */
function turnsFromTranscript(transcript: string): Turn[] {
  const lines = transcript.split('\n').map(l => l.trim()).filter(Boolean);
  const dialogue = lines.length > 1 && lines.every(l => /^[—–-]/.test(l));
  return lines.map((l, i) => ({
    speaker: dialogue ? (i % 2 ? 'B' : 'A') : 'A',
    gender: (dialogue && i % 2 ? 'm' : 'f') as Gender,
    text: l.replace(/^\s*[—–-]\s*/, ''),
  }));
}

/** Records one listening document and stores it; returns the storage path. */
export async function recordListening(examId: string, key: string, script: Turn[] | string): Promise<string> {
  const path = `${examId}/${key}.mp3`;
  const audio = await speakTurns(typeof script === 'string' ? turnsFromTranscript(script) : script);
  const { error } = await supabase.storage.from(AUDIO_BUCKET).upload(path, audio, { contentType: 'audio/mpeg', upsert: true });
  if (error) throw new Error(`audio upload failed: ${error.message}`);
  return path;
}

/** Generates the whole exam and saves it; marks it failed on error. */
export async function generateExam(examId: string, band: Band, focus: string[]): Promise<void> {
  const started = Date.now();
  try {
    const [listening, structures, reading, writing] = await Promise.all([
      generateGrouped('listening', band),
      generateSection('structures', band, focus),
      generateGrouped('reading', band),
      generateWriting(band),
    ]);
    const content: ExamContent = {
      version: EXAM_FORMAT, band, focus,
      listening: listening.items, structures, reading: reading.items, writing,
      audio: {}, scripts: listening.scripts,
    };

    // Members can start as soon as the questions exist; any recording that
    // is not ready yet is made on demand when its document is reached.
    await supabase.from('tcf_exams')
      .update({ status: 'ready', content, ready_at: new Date().toISOString(), error: null })
      .eq('id', examId);
    console.log(`[tcf] exam ${examId} ready in ${Math.round((Date.now() - started) / 1000)}s`);

    for (const [key, turns] of Object.entries(listening.scripts)) {
      try { content.audio[key] = await recordListening(examId, key, turns); }
      catch (err: any) { console.warn(`[tcf] audio ${key} failed:`, err?.message ?? err); }
    }
    await saveAudioPaths(examId, content.audio);
  } catch (err: any) {
    console.error(`[tcf] exam ${examId} failed:`, err?.message ?? err);
    await supabase.from('tcf_exams').update({ status: 'failed', error: String(err?.message ?? err).slice(0, 500) }).eq('id', examId);
  }
}

/** Merges recorded paths into the stored exam without overwriting newer ones. */
export async function saveAudioPaths(examId: string, paths: Record<string, string>) {
  const { data } = await supabase.from('tcf_exams').select('content').eq('id', examId).maybeSingle();
  if (!data?.content) return;
  const content = data.content as ExamContent;
  content.audio = { ...(content.audio ?? {}), ...paths };
  await supabase.from('tcf_exams').update({ content }).eq('id', examId);
}

export const __test = { generateGrouped, cleanTurns, groupProblem, turnsFromTranscript };
