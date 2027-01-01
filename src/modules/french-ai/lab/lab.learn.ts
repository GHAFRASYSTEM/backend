// Learn content generated for the learner's level: grammar lessons,
// sentence-building sets, real-life situations and flashcard decks.
// Same pipeline as the other lab exercises: strict JSON schema → shape
// validation → examiner review of every multiple-choice question → cache.

import { aiJson, rejected } from '../../tcf/tcf.generator';
import { CEFR } from '../../tcf/tcf.reference';
import { AppError } from '../../../shared/errors';
import {
  cached, generate, keyIndex, mcqProblem, shuffled, str, strList, STYLE, type Cefr, type RawMcq,
} from './lab.service';
import { FLASH_THEMES, GRAMMAR_TOPICS, RECONSTRUCT_FOCUS, SITUATION_SETTINGS } from './lab.catalog';

const stage = (l: Cefr) => (l.startsWith('A') ? 'A' : l.startsWith('B') ? 'B' : 'C') as 'A' | 'B' | 'C';

export interface LessonQ { q: string; options: string[]; answer: number; why: string; hint?: string }

const NO_POSITIONS = 'Never refer to options by letter, number or position ("option A", "the first one") in explanations: quote the words instead.';

function questions(list: unknown, n: number, withHint = false): LessonQ[] {
  if (!Array.isArray(list)) return [];
  return (list as (RawMcq & { q?: string; hint?: string })[])
    .map(x => ({ ...x, question: x.q ?? x.question, answer: keyIndex(x.options, x.answer) }))
    .filter(x => !mcqProblem(x) && str(x.why, 10))
    .slice(0, n)
    .map(x => ({
      q: str(x.question, 500), options: (x.options as string[]).map(o => str(o, 200)), answer: Number(x.answer),
      why: str(x.why, 500), ...(withHint && str(x.hint) ? { hint: str(x.hint, 200) } : {}),
    }));
}

/** Runs the examiner over several question lists at once; returns the lists without rejected items. */
async function reviewed(level: Cefr, lists: LessonQ[][], tag: string, context?: string): Promise<LessonQ[][]> {
  const flat = lists.flat();
  const bad = new Set(await rejected(flat.map(q => ({ level, question: q.q, options: q.options, answer: q.answer, ...(context ? { document: context } : {}) })), tag));
  let i = 0;
  return lists.map(l => l.filter(() => !bad.has(i++)));
}

interface LessonText {
  summary: string; when: string[]; formation: string[];
  examples: { fr: string; en: string; note?: string }[];
  mistakes: { wrong: string; right: string; why: string }[];
  compare: [string, string][];
}

const FACT_SYSTEM = `You are a strict reviewer of French grammar teaching material (native French, agrégation level). Check EVERY statement, form, example and correction in the lesson below.
Flag only CLEAR errors: a wrong rule, a wrong or invented conjugated form or stem, an example that is not correct natural French, a "right" correction that is itself wrong or that is not actually required, a misleading comparison, an English translation that is wrong.
A construction that is correct but different from what you would write is NOT an error (e.g. « je préfère ne pas venir » and « je veux ne pas manger » are correct). If there are errors, return the corrected lesson (same JSON shape, same language choices, minimal changes). If a section cannot be fixed, remove the wrong item.
Return {"errors":["…"],"lesson":{"summary","when":[],"formation":[],"examples":[{"fr","en","note"}],"mistakes":[{"wrong","right","why"}],"compare":[["",""]]}} — "lesson" may be omitted when "errors" is empty.`;

/** Fact-checks the lesson text. null = fine as is; a corrected version; or 'unfixable'. */
async function factCheck(title: string, level: Cefr, lesson: LessonText): Promise<LessonText | null | 'unfixable'> {
  try {
    const ask = () => aiJson<{ errors?: string[]; lesson?: Record<string, any> }>(FACT_SYSTEM, `Lesson "${title}" for ${level}:\n${JSON.stringify(lesson)}`, { temperature: 0, max_tokens: 8000 });
    const res = await ask().catch(() => ask());
    const errors = strList(res?.errors, 20, 300);
    if (!errors.length) return null;
    console.warn(`[lab] fact-check ${title} ${level}: ${errors.join(' | ')}`);
    const f = res?.lesson;
    if (!f) return 'unfixable';
    const fixed: LessonText = {
      summary: str(f.summary, 800) || lesson.summary,
      when: strList(f.when, 7), formation: strList(f.formation, 7),
      examples: (Array.isArray(f.examples) ? f.examples : []).map((e: any) => ({ fr: str(e?.fr, 300), en: str(e?.en, 300), note: str(e?.note, 120) || undefined })).filter((e: { fr: string }) => e.fr).slice(0, 8),
      mistakes: (Array.isArray(f.mistakes) ? f.mistakes : []).map((m: any) => ({ wrong: str(m?.wrong, 200), right: str(m?.right, 200), why: str(m?.why, 300) })).filter((m: { wrong: string; right: string }) => m.wrong && m.right).slice(0, 6),
      compare: (Array.isArray(f.compare) ? f.compare : []).filter((r: unknown) => Array.isArray(r) && r.length >= 2).map((r: unknown[]) => [str(r[0], 200), str(r[1], 200)] as [string, string]).filter((r: [string, string]) => r[0]).slice(0, 5),
    };
    if (fixed.when.length < 2 || fixed.examples.length < 3 || fixed.mistakes.length < 2) return 'unfixable';
    return fixed;
  } catch (err: any) {
    console.warn('[lab] fact-check skipped:', err?.message ?? err);
    return null;
  }
}

// ─── Grammar lesson ───────────────────────────────────────────────────────

const LEVEL_DEPTH = (level: Cefr) =>
  `Adapt to ${level}: at A1–A2 only the core forms in simple everyday sentences; at B1–B2 add the usual exceptions and TCF traps; at C1–C2 subtle uses, formal register and contrasts with near-equivalent structures. Nothing far beyond ${level}.`;

const GAP_JUDGE = `You are a native French grammarian (agrégation level). For each numbered item you get several complete French sentences. Judge EACH sentence on its own: is it fully correct, natural standard French (grammar, agreement, word order, required subject, articles)? A sentence missing a subject, with a wrong agreement, a wrong negation order or an impossible mood is false. A sentence that is correct but means something different is still true.
Return {"items":[{"n": item number, "ok": [true/false for each sentence, in order]}]}.`;

/** Fills each option into the gap and has every full sentence judged blind; keeps a
 *  question only when exactly one sentence is correct and it is the keyed one. */
async function verifyGaps(level: Cefr, qs: LessonQ[]): Promise<LessonQ[]> {
  const gap = /_{3,}/;
  const gaps = qs.filter(q => gap.test(q.q));
  if (!gaps.length) return qs;
  const fill = (q: LessonQ, o: string) => {
    const stem = q.q.replace(/\s*\([^)]*\)\s*$/, '');
    const at = stem.search(/_{3,}/);
    let before = stem.slice(0, at);
    const after = stem.slice(at).replace(/^_{3,}(\s*\([^)]*\))?/, '');
    // elide the stem word before the gap (« ne » + « est » → « n'est »), never the option itself
    if (/^[aeiouyéèêàâîôûh]/i.test(o) && !/^h[^aeiouéè]/i.test(o)) {
      before = before.replace(/\b(ne|de|que|je|me|te|se|le|la)\s+$/i, (_m, w: string) => (w.toLowerCase() === 'que' ? w.slice(0, 2) : w[0]) + "'");
    }
    return (before + o + after).replace(/\s+/g, ' ').replace(/(['’])\s+/g, '$1').trim();
  };
  const body = gaps.map((q, n) => `${n + 1}.\n${q.options.map((o, i) => `  ${String.fromCharCode(97 + i)}) ${fill(q, o)}`).join('\n')}`).join('\n');
  let verdicts: { n?: number; ok?: unknown }[] = [];
  try {
    const res = await aiJson<{ items?: { n?: number; ok?: unknown }[] }>(GAP_JUDGE, `Level ${level}.\n${body}`, { temperature: 0, max_tokens: 3000 });
    verdicts = Array.isArray(res?.items) ? res.items : [];
  } catch (err: any) {
    console.warn('[lab] gap check failed:', err?.message ?? err);
    return qs.filter(q => !gap.test(q.q));
  }
  const bad = new Set<LessonQ>();
  gaps.forEach((q, n) => {
    const v = verdicts.find(x => Number(x?.n) === n + 1)?.ok;
    const ok = Array.isArray(v) ? v.map(x => x === true) : [];
    const good = ok.flatMap((x, i) => (x ? [i] : []));
    if (ok.length !== q.options.length || good.length !== 1 || good[0] !== q.answer) {
      bad.add(q);
      console.warn(`[lab] gap rejected (${good.map(i => q.options[i]).join(', ') || 'none'} vs key ${q.options[q.answer]}): ${q.q}`);
    }
  });
  return qs.filter(q => !bad.has(q));
}

/** One batch of gap-fill / choice questions on a topic, reviewed by the examiner. */
async function questionBatch(level: Cefr, topic: { title: string; focus: string }, kind: 'guided' | 'tcf' | 'mastery', n: number): Promise<LessonQ[]> {
  const style = kind === 'guided'
    ? 'easy-to-medium practice questions, each with a "hint" (English, pointing to the rule without giving the answer)'
    : kind === 'tcf'
      ? 'TCF-style questions: the sentence comes from a realistic document (message, notice, news item, work email)'
      : 'harder mastery-test questions covering the whole topic, including its traps';
  const system = `You write French grammar questions for an English-speaking ${level} learner preparing the TCF.${STYLE}
Topic: ${topic.title} — ${topic.focus}. ${LEVEL_DEPTH(level)}
Write ${n} ${style}.
FORMAT: "q" is ONE French sentence with EXACTLY ONE gap written ___ (never two gaps); each of the 4 options is exactly what fills that gap. Or a short question about the topic in French with 4 short options.
AMBIGUITY RULE (most important): put EACH option into the gap and read the full sentence. Exactly one must be correct, natural standard French; every other one must be clearly wrong (typical learner errors). If two could work, change the sentence or the distractors. When several words can fill the same slot (pas / plus / jamais, à / en, qui / que…), add context that forces one (e.g. « Tu fumes encore ? — Non, je ne fume ___. ») or make the distractors grammatically impossible in that slot.
Vary the questions: each one tests a different form or rule of the topic, with different sentence openings. The answer fills ONLY the gap: never repeat words already written next to the gap. Every distractor is a real French word or form (no invented conjugations).
"answer": the EXACT text of the correct option. "why": English, the rule in one or two sentences. ${NO_POSITIONS}
Return {"questions":[{"q","options":[4],"answer","why"${kind === 'guided' ? ',"hint"' : ''}}]}.`;
  const raw = await aiJson<{ questions?: unknown }>(system, `Write the ${n} questions.`, { temperature: 0.8, max_tokens: 3500 });
  const qs = questions(raw?.questions, n + 2, kind === 'guided')
    .filter(q => (q.q.match(/_{3,}/g) ?? []).length <= 1);
  const [kept] = await reviewed(level, [qs], `lesson ${kind} ${topic.title} ${level}`);
  return verifyGaps(level, kept);
}

/** Keeps asking for batches until `min` verified questions exist (at most 4 batches). */
async function enough(level: Cefr, topic: { title: string; focus: string }, kind: 'guided' | 'tcf' | 'mastery', want: number, min: number, seen: Set<string>) {
  const out: LessonQ[] = [];
  for (let batch = 0; batch < 4 && out.length < want; batch++) {
    try {
      for (const q of await questionBatch(level, topic, kind, Math.max(4, want - out.length + 3))) {
        const k = q.q.toLowerCase().replace(/[^a-zà-ÿ_]+/g, ' ').trim();
        // same gap context + same answer = same question in disguise
        const near = `${k.split('___')[0].trim().split(' ').slice(-2).join(' ')}|${q.options[q.answer].toLowerCase()}`;
        if (!seen.has(k) && !seen.has(near) && out.length < want) { seen.add(k); seen.add(near); out.push(q); }
      }
    } catch (err: any) { console.warn(`[lab] ${kind} batch failed:`, err?.message ?? err); }
    if (out.length >= min && batch >= 1) break;
  }
  if (out.length < min) {
    console.warn(`[lab] ${kind} ${topic.title} ${level}: only ${out.length}/${min}`);
    throw new AppError('Could not prepare enough good questions for this lesson. Please try again.', 502);
  }
  return out;
}

export async function grammarLesson(level: Cefr, topicId: string) {
  const topic = GRAMMAR_TOPICS.find(t => t.id === topicId);
  if (!topic) throw new AppError('Unknown grammar topic', 404);

  const system = `You are an expert teacher of French as a foreign language preparing English speakers for the TCF. Write the explanation part of a lesson.${STYLE}
Topic: ${topic.title} (${topic.english}) — ${topic.focus}.
Learner level: ${level}. The learner can handle: ${CEFR.structures[level]}
${LEVEL_DEPTH(level)}
Explanations in clear English; examples in French with English translations.
Return JSON:
{"summary": 2–4 sentences,
 "when": 3–6 rules of use,
 "formation": 2–6 lines on how it is formed (with correct forms),
 "examples": 5–7 [{"fr","en","note" (short, may be "")}],
 "mistakes": 3–5 typical errors of English speakers [{"wrong","right","why"}] — "wrong" must really be wrong and "right" really correct,
 "compare": {"title","rows":[["French example or structure","meaning/use"],…2–4 rows],"note"} with the structure it is most confused with}
Double-check every rule and form you state: a wrong rule is worse than no lesson.`;

  return cached('grammar-lesson', level, topic.id, async () => {
    const text = await generate(`lesson ${topic.id}`, 3,
      () => aiJson<Record<string, any>>(system, `Write the ${level} lesson on: ${topic.title}.`, { temperature: 0.6, max_tokens: 4500 }),
      async raw => {
        const lesson: LessonText = {
          summary: str(raw?.summary, 800), when: strList(raw?.when, 7), formation: strList(raw?.formation, 7),
          examples: (Array.isArray(raw?.examples) ? raw.examples : []).map((e: any) => ({ fr: str(e?.fr, 300), en: str(e?.en, 300), note: str(e?.note, 120) || undefined })).filter((e: { fr: string }) => e.fr).slice(0, 8),
          mistakes: (Array.isArray(raw?.mistakes) ? raw.mistakes : []).map((m: any) => ({ wrong: str(m?.wrong, 200), right: str(m?.right, 200), why: str(m?.why, 300) })).filter((m: { wrong: string; right: string }) => m.wrong && m.right && m.wrong !== m.right).slice(0, 6),
          compare: Array.isArray(raw?.compare?.rows) ? (raw.compare.rows as unknown[]).filter(r => Array.isArray(r) && r.length >= 2).map(r => [str((r as unknown[])[0], 200), str((r as unknown[])[1], 200)] as [string, string]).filter(r => r[0]).slice(0, 5) : [],
        };
        if (!lesson.summary || lesson.when.length < 2 || lesson.examples.length < 3 || lesson.mistakes.length < 2) return 'lesson incomplete';
        const checked = await factCheck(topic.title, level, lesson);
        if (checked === 'unfixable') return 'lesson text has errors';
        return { lesson: checked ?? lesson, compareTitle: str(raw?.compare?.title, 120) || 'Compare', compareNote: str(raw?.compare?.note, 300) || undefined };
      });

    const seen = new Set<string>();
    const guided = await enough(level, topic, 'guided', 5, 3, seen);
    const tcf = await enough(level, topic, 'tcf', 4, 2, seen);
    const mastery = await enough(level, topic, 'mastery', 8, 5, seen);
    const L = text.lesson;
    return {
      id: topic.id, title: topic.title, english: topic.english, level,
      summary: L.summary, when: L.when, formation: L.formation, examples: L.examples, mistakes: L.mistakes,
      compare: L.compare.length ? { title: text.compareTitle, rows: L.compare, note: text.compareNote } : undefined,
      guided: guided.map(shuffled), tcf: tcf.map(shuffled), mastery: mastery.map(shuffled),
    };
  }, { pool: 3, share: 0.85 });
}

// ─── Sentence reconstruction ──────────────────────────────────────────────

const joinText = (parts: string[]) => parts.join(' ').replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const bag = (parts: string[]) => joinText(parts).split(' ').sort().join(' ');

const REBUILD_REVIEW = `You are a strict native French grammar reviewer. For each sentence-reconstruction item: (1) is the sentence correct, natural French? (2) considering the pieces, list EVERY other order of the same pieces that is also correct French (e.g. moving a time adverb, swapping a si-clause and main clause); (3) is the English "rule" accurate? If not, rewrite it (English, 1–2 sentences).
Return {"reviews":[{"ok":true|false (false only if the sentence itself is wrong or unnatural),"alt":[[pieces…]],"rule":"corrected rule or empty if fine"}]} — one per item, same order.`;

async function reviewRebuilds(level: Cefr, items: { chunks: string[]; end: string; rule: string; en: string }[]) {
  try {
    const body = items.map((it, i) => `${i + 1}. pieces: ${JSON.stringify(it.chunks)} → "${it.chunks.join(' ')}${it.end}" (${it.en}). Rule: ${it.rule}`).join('\n');
    const res = await aiJson<{ reviews?: { ok?: boolean; alt?: unknown; rule?: string }[] }>(REBUILD_REVIEW, `Level ${level}.\n${body}`, { temperature: 0, max_tokens: 4000 });
    return (res?.reviews ?? []).map(r => ({
      ok: r?.ok !== false,
      alt: (Array.isArray(r?.alt) ? r.alt : []).filter((a: unknown) => Array.isArray(a)).map((a: unknown[]) => a.map(p => str(p, 80)).filter(Boolean)),
      rule: str(r?.rule, 400),
    }));
  } catch (err: any) {
    console.warn('[lab] rebuild review skipped:', err?.message ?? err);
    return [];
  }
}

export async function reconstructSet(level: Cefr, mode: 'words' | 'fragments' | 'mixed') {
  const points = [...RECONSTRUCT_FOCUS[stage(level)]].sort(() => Math.random() - 0.5).slice(0, 4);
  const system = `You write French sentence-reconstruction exercises for an English-speaking ${level} learner preparing the TCF.${STYLE}
Level ${level}: ${CEFR.structures[level]}
Write 9 natural sentences (realistic daily, work or study situations), each training one of: ${points.join('; ')}.
Split each sentence into pieces: ${mode === 'words' ? 'single words (a comma may be its own piece)' : mode === 'fragments' ? 'meaningful fragments of 1–4 words' : 'single words for half of them, fragments of 1–4 words for the rest'}; 3–9 pieces.
CRUCIAL: choose sentences whose word order is unique. If another order is also correct French (a time adverb at the start or end, a si-clause or parce que-clause before or after the main clause), list EVERY such order in "alt" (same pieces, other order). The rule must be true: never claim an order is fixed when it is not. Pieces joined with spaces must reproduce the sentence exactly (without the final punctuation). Elisions stay inside a piece (j’ai, l’homme, qu’il).
Return {"items":[{"sentence" (with final . ? or !),"pieces":[…],"alt":[[…]],"mode":"words|fragments","en" (English meaning),"point" (grammar point, short, English),"rule" (1–2 English sentences explaining why the order is this)}]}.`;

  return cached('reconstruct', level, mode, () => generate('reconstruct', 3,
    () => aiJson<{ items?: Record<string, any>[] }>(system, 'Write the 9 sentences.', { temperature: 0.9, max_tokens: 5000 }),
    async (raw, attempt) => {
      const items = (raw?.items ?? []).map((it, i) => {
        const sentence = str(it.sentence, 300);
        const end = (sentence.match(/[.?!]$/)?.[0] ?? '.') as '.' | '?' | '!';
        const chunks = (Array.isArray(it.pieces) ? it.pieces : []).map((p: unknown) => str(p, 80)).filter(Boolean);
        const body = sentence.replace(/\s*[.?!]$/, '');
        if (chunks.length < 3 || chunks.length > 10 || joinText(chunks) !== joinText([body])) return null;
        const alt = (Array.isArray(it.alt) ? it.alt : [])
          .filter((a: unknown) => Array.isArray(a))
          .map((a: unknown[]) => a.map(p => str(p, 80)).filter(Boolean))
          .filter((a: string[]) => bag(a) === bag(chunks) && joinText(a) !== joinText(chunks))
          .slice(0, 3);
        return {
          id: `r${i + 1}`, level, mode: (it.mode === 'words' ? 'words' : 'fragments') as 'words' | 'fragments',
          chunks, ...(alt.length ? { alt } : {}), end, en: str(it.en, 300), point: str(it.point, 80) || 'Word order', rule: str(it.rule, 400),
        };
      }).filter((x): x is NonNullable<typeof x> => !!x && !!x.en && !!x.rule);
      if (items.length < 6) return `only ${items.length} valid sentences`;
      if (attempt < 3) {
        const verdicts = await reviewRebuilds(level, items);
        const kept = items.flatMap((it, i) => {
          const v = verdicts[i];
          if (!v) return [it];
          if (!v.ok) return [];
          const extra = v.alt.filter(a => bag(a) === bag(it.chunks) && joinText(a) !== joinText(it.chunks));
          return [{ ...it, rule: v.rule || it.rule, ...(extra.length || it.alt ? { alt: [...(it.alt ?? []), ...extra].slice(0, 4) } : {}) }];
        });
        if (kept.length < 6) return `review kept ${kept.length}`;
        return { items: kept };
      }
      return { items };
    }));
}

// ─── Situations ───────────────────────────────────────────────────────────

export async function situation(level: Cefr, settingId: string) {
  const setting = SITUATION_SETTINGS.find(s => s.id === settingId);
  if (!setting) throw new AppError('Unknown situation', 404);
  const system = `You write an interactive real-life French situation for an English-speaking ${level} learner preparing to live and work in France and to pass the TCF.${STYLE}
Setting: ${setting.title} — ${setting.focus}. Level ${level}: the learner understands ${CEFR.listening[level]}
Invent a concrete scene. Then 5 exchanges: someone speaks to the learner ("line", natural spoken French at ${level}, the register that person would really use), then a question in French ("Que répondez-vous ?", "Que veut dire… ?", "Quelle est la réaction la plus adaptée ?"…) with 4 options. Exactly ONE option is the most appropriate in content AND register (tu/vous, politeness, formality); the others are wrong for a clear reason (wrong register, rude, off-topic, misunderstanding). "why" explains in English.
Also 4–6 useful phrases for this setting.
Return {"title" (French),"scene" (French, 1–3 sentences, addressing the learner as vous),"phrases":[{"fr","en"}],"steps":[{"speaker" (role or first name),"gender":"f|m","line","q","options":[4],"answer" (the EXACT text of the best option),"why"}]}.
${NO_POSITIONS}`;

  return cached('situation', level, setting.id, () => generate(`situation ${setting.id}`, 3,
    () => aiJson<Record<string, any>>(system, 'Write the situation.', { temperature: 0.9, max_tokens: 5000 }),
    async (raw, attempt) => {
      const steps = (Array.isArray(raw?.steps) ? raw.steps : []).map((st: any) => ({
        speaker: str(st?.speaker, 60) || 'Votre interlocuteur', gender: (st?.gender === 'm' ? 'm' : 'f') as 'f' | 'm', line: str(st?.line, 500),
        q: str(st?.q, 300), options: Array.isArray(st?.options) ? st.options.map((o: unknown) => str(o, 300)) : [], answer: keyIndex(st?.options, st?.answer), why: str(st?.why, 500),
      })).filter((st: any) => st.line && st.q && st.why && !mcqProblem({ question: st.q, options: st.options, answer: st.answer }));
      const scene = str(raw?.scene, 600);
      if (!scene || steps.length < 4) return `incomplete (${steps.length} steps)`;
      let keep = steps;
      if (attempt < 3) {
        const bad = new Set(await rejected(steps.map((st: any) => ({ level, question: `${st.speaker} : « ${st.line} » — ${st.q}`, options: st.options, answer: st.answer })), `situation ${setting.id} ${level}`));
        keep = steps.filter((_: unknown, i: number) => !bad.has(i));
      }
      if (keep.length < 4) return 'review rejected too many exchanges';
      return {
        id: setting.id, title: str(raw?.title, 120) || setting.title, english: setting.english, icon: setting.icon, level, scene,
        phrases: (Array.isArray(raw?.phrases) ? raw.phrases : []).map((p: any) => ({ fr: str(p?.fr, 200), en: str(p?.en, 200) })).filter((p: { fr: string }) => p.fr).slice(0, 6),
        steps: keep.slice(0, 5).map(shuffled),
      };
    }));
}

// ─── Flashcard decks ──────────────────────────────────────────────────────

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

export async function flashDeck(level: Cefr, themeId: string) {
  const theme = FLASH_THEMES.find(t => t.id === themeId);
  if (!theme) throw new AppError('Unknown deck', 404);
  const grammar = theme.kind === 'grammar';
  const system = `You make French flashcards for an English-speaking ${level} learner preparing the TCF.${STYLE}
Deck: ${theme.title} — ${theme.focus}. Level ${level}: ${CEFR.structures[level]}
Choose 12 ${grammar ? 'grammar rules or traps' : 'words or expressions'} that are genuinely useful at ${level} (not too easy, not beyond the level), varied, no duplicates.
Each card: "fr" (${grammar ? 'the structure, e.g. "bien que + subjonctif"' : 'the word with its article (l’ nouns: add (m.) or (f.)), or the expression; for adjectives give both forms, e.g. « déçu(e) »'}), "en" (short English meaning), "example" (a natural French sentence), "context" (English: when and how it is used, register, common trap), "synonyms" (0–3 French), "related" (0–3 related French words or expressions).
Return {"cards":[{"fr","en","example","context","synonyms":[],"related":[]}]}.`;

  return cached('flashdeck', level, theme.id, () => generate(`deck ${theme.id}`, 3,
    () => aiJson<{ cards?: Record<string, unknown>[] }>(system, 'Write the 12 cards.', { temperature: 0.8, max_tokens: 4500 }),
    async raw => {
      const seen = new Set<string>();
      const cards = (raw?.cards ?? []).map(c => ({
        id: `x-${slug(str(c.fr, 120))}`, fr: str(c.fr, 120), en: str(c.en, 160), example: str(c.example, 300),
        context: str(c.context, 400), synonyms: strList(c.synonyms, 3, 80), related: strList(c.related, 3, 80),
      })).filter(c => c.fr && c.en && c.example && c.id !== 'x-' && !seen.has(c.id) && (seen.add(c.id), true));
      if (cards.length < 8) return `only ${cards.length} cards`;
      return { id: theme.id, title: theme.title, english: theme.english, icon: theme.icon, kind: theme.kind, level, cards };
    }), { pool: 6, share: 0.6 });
}

