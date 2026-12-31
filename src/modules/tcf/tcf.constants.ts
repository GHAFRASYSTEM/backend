// TCF Tout Public mock exam: format, timings and how difficulty is spread.

export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type Level = (typeof LEVELS)[number];

export type Band = 'foundation' | 'standard' | 'advanced';
export type Session = 'balanced' | 'targeted';

export type McqSectionKey = 'listening' | 'structures' | 'reading';
export type SectionKey = McqSectionKey | 'writing';

export const SECTIONS: { key: SectionKey; title: string; titleEn: string; minutes: number; count: number }[] = [
  { key: 'listening',  title: 'Compréhension orale',                   titleEn: 'Listening comprehension', minutes: 25, count: 29 },
  { key: 'structures', title: 'Maîtrise des structures de la langue',  titleEn: 'Grammar and vocabulary',  minutes: 15, count: 18 },
  { key: 'reading',    title: 'Compréhension écrite',                  titleEn: 'Reading comprehension',   minutes: 45, count: 29 },
  { key: 'writing',    title: 'Expression écrite',                     titleEn: 'Written expression',      minutes: 60, count: 3 },
];

export const MCQ_SECTIONS: McqSectionKey[] = ['listening', 'structures', 'reading'];

/**
 * Listening and reading use a few longer documents with several questions
 * each (sizes add up to the section's 29 questions), easiest first.
 */
export const GROUP_SIZES: Record<'listening' | 'reading', number[]> = {
  listening: [4, 5, 5, 5, 5, 5],
  reading:   [4, 5, 5, 5, 5, 5],
};

/** Stored in each exam's content. Older exams (one document per question) are no longer handed out. */
export const EXAM_FORMAT = 2;

/** Answers that arrive this long after the clock ran out still count (network lag). */
export const GRACE_MS = 60_000;

/** Official TCF word limits for the three writing tasks. */
export const WRITING_WORDS = [
  { min: 60,  max: 120 },
  { min: 120, max: 150 },
  { min: 120, max: 180 },
] as const;

// How many questions sit at each level, per band. Questions run from the
// easiest to the hardest, as in the real test, with the weight on B1–C1.
type Plan = Record<Level, number>;
const PLANS: Record<Band, { listening: Plan; structures: Plan; reading: Plan }> = {
  foundation: {
    listening:  { A1: 5, A2: 7, B1: 8, B2: 6, C1: 2, C2: 1 },
    structures: { A1: 3, A2: 4, B1: 5, B2: 4, C1: 1, C2: 1 },
    reading:    { A1: 5, A2: 7, B1: 8, B2: 6, C1: 2, C2: 1 },
  },
  standard: {
    listening:  { A1: 3, A2: 4, B1: 7, B2: 7, C1: 5, C2: 3 },
    structures: { A1: 2, A2: 3, B1: 4, B2: 4, C1: 3, C2: 2 },
    reading:    { A1: 3, A2: 4, B1: 7, B2: 7, C1: 5, C2: 3 },
  },
  advanced: {
    listening:  { A1: 1, A2: 3, B1: 6, B2: 8, C1: 7, C2: 4 },
    structures: { A1: 1, A2: 2, B1: 4, B2: 5, C1: 4, C2: 2 },
    reading:    { A1: 1, A2: 3, B1: 6, B2: 8, C1: 7, C2: 4 },
  },
};

/** The level of every question in a section, easiest first. */
export function levelPlan(band: Band, section: McqSectionKey): Level[] {
  const plan = PLANS[band][section];
  return LEVELS.flatMap(l => Array<Level>(plan[l]).fill(l));
}

export const GRAMMAR_TOPICS = [
  'conjugaison', 'temps du passé', 'subjonctif', 'conditionnel', 'futur et hypothèse',
  'pronoms relatifs', 'pronoms personnels', 'prépositions', 'accords', 'articles et déterminants',
  'négation', 'connecteurs logiques', 'syntaxe', 'vocabulaire', 'expressions idiomatiques',
] as const;

export const LISTENING_KINDS = [
  'conversation entre amis', 'annonce publique (gare, aéroport, magasin)', 'message sur répondeur',
  'interview à la radio', 'bulletin d’informations', 'conversation au travail', 'échange avec un service client',
  'débat radiophonique', 'reportage', 'conférence ou exposé', 'conversation à la boulangerie ou au marché',
  'consultation chez le médecin', 'conversation téléphonique administrative', 'chronique culturelle',
] as const;

export const READING_KINDS = [
  'courriel personnel', 'courriel professionnel', 'petite annonce', 'publicité', 'affiche ou panneau',
  'annonce publique', 'article de presse', 'article d’opinion', 'discussion sur un réseau social',
  'document administratif', 'règlement intérieur', 'texte argumentatif long', 'extrait de rapport',
  'critique de film ou de livre', 'notice ou mode d’emploi',
] as const;

export const THEMES = [
  'transports et déplacements', 'logement', 'travail et carrière', 'études et université', 'santé',
  'environnement et climat', 'alimentation', 'culture et loisirs', 'sport', 'technologie et numérique',
  'consommation', 'famille et relations', 'vie de quartier', 'administration et démarches', 'voyage et tourisme',
  'médias et information', 'économie', 'éducation', 'immigration et intégration', 'solidarité et bénévolat',
  'ville et urbanisme', 'histoire et patrimoine', 'arts et spectacles', 'science et recherche', 'télétravail',
] as const;

/** Clear statement shown with every result: these are not official TCF scores. */
export const UNOFFICIAL_NOTICE =
  'Unofficial practice estimate. Official TCF scores come only from France Éducation international ' +
  'and use a calibrated 100–699 scale; raw percentages here do not convert directly to official scores.';
