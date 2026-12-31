// What the AI is told about the real exam. Taken from France Éducation
// international's public description of the TCF Tout Public and its
// published sample questions (france-education-international.fr/test/
// tcf-tout-public and /test/exemples-epreuves-tcf), and from the CEFR
// (Council of Europe) level descriptors — paraphrased, never copied items.

import type { Level } from './tcf.constants';

export const OFFICIAL_FORMAT = `
OFFICIAL FORMAT (France Éducation international, TCF Tout Public):
- Three compulsory multiple-choice tests, each "à difficulté progressive": compréhension orale (29 questions, 25 min), maîtrise des structures de la langue (18 questions, 15 min), compréhension écrite (29 questions, 45 min). Four options, one correct answer; a wrong answer scores 0.
- Official instruction style: "Écoutez le document sonore et la question.", "Choisissez la bonne réponse.", "Lisez le document. Choisissez la bonne réponse." Keep instructions that short and neutral.
- Questions test understanding only: never trick questions, never questions answerable from general knowledge, never questions about trivial wording.`;

/** What a candidate can do at each level (CEFR, paraphrased). */
export const CEFR: Record<'listening' | 'reading' | 'structures', Record<Level, string>> = {
  listening: {
    A1: 'familiar everyday words and very basic phrases about oneself, family or immediate surroundings, spoken slowly and clearly (a name, a time, a price, a place).',
    A2: 'phrases and common vocabulary on areas of immediate relevance (shopping, local area, work); the main point of short, clear, simple messages and announcements.',
    B1: 'the main points of clear standard speech on familiar matters (work, school, leisure); the main point of radio or TV items on current affairs when delivered fairly slowly and clearly.',
    B2: 'extended speech and lectures, following complex lines of argument on reasonably familiar topics; most TV news and current affairs programmes; speakers’ attitudes and viewpoints.',
    C1: 'extended speech even when not clearly structured and relationships are only implied; TV programmes and films without too much effort; implicit attitudes and register shifts.',
    C2: 'any kind of spoken language, live or broadcast, delivered at fast native speed; idiomatic, colloquial and implicit meaning, irony, nuance.',
  },
  reading: {
    A1: 'familiar names, words and very simple sentences, e.g. on notices, posters, catalogues, menus.',
    A2: 'very short simple texts; specific predictable information in everyday material (adverts, prospectuses, timetables); short simple personal letters.',
    B1: 'texts in high-frequency everyday or job-related language; descriptions of events, feelings and wishes in personal letters.',
    B2: 'articles and reports on contemporary problems in which writers adopt particular attitudes or viewpoints; contemporary literary prose.',
    C1: 'long and complex factual and literary texts, appreciating distinctions of style; specialised articles and longer technical instructions outside one’s field.',
    C2: 'virtually all forms of written language, including abstract, structurally or linguistically complex texts (manuals, specialised articles, literary works); implicit meaning and irony.',
  },
  structures: {
    A1: 'present tense of common verbs, articles, gender and number agreement, basic negation, simple questions, être/avoir.',
    A2: 'passé composé and imparfait in simple use, near future, possessives and demonstratives, common prepositions of place and time, direct object pronouns.',
    B1: 'passé composé vs imparfait in narration, simple relative pronouns (qui, que, où, dont), comparatives, common connectors, present conditional for politeness, frequent idioms.',
    B2: 'subjunctive after common triggers, conditional and hypotheses (si…), pronouns y/en and their order, passive voice, reported speech, connectors of cause/consequence/opposition, register.',
    C1: 'plus-que-parfait and past conditional, complex relatives (lequel, auquel, duquel), nominalisation, concession (bien que, quoique), precise vocabulary and collocations, register shifts.',
    C2: 'literary tenses in reading (passé simple), subjunctive imperfect recognition, fine lexical nuance, idiomatic and formal expressions, stylistic and register errors.',
  },
};

export const cefrGuide = (section: 'listening' | 'reading' | 'structures', levels: Level[]) =>
  [...new Set(levels)].map(l => `- ${l}: the candidate understands/uses ${CEFR[section][l]}`).join('\n');

/** The kinds of questions the official grammar test uses. */
export const STRUCTURES_ITEM_TYPES = `
The official "maîtrise des structures" test checks knowledge of structures from the most basic to the most complex in three ways — vary between them:
1. complete a sentence or mini-dialogue with the correct form (most items);
2. choose the expression that means the same as an underlined/quoted expression;
3. spot the word or form that is wrong, or the wrong register, in a short sentence.`;
