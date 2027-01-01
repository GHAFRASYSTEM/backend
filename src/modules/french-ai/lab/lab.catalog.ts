// What the Learn section offers at each CEFR level. Lives on the server so
// the syllabus can change without an app update; the content of each entry
// (lessons, decks, situations, sentences) is generated for the learner's
// level on demand and cached.

import type { Cefr } from './lab.service';

const ALL: Cefr[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const from = (l: Cefr) => ALL.slice(ALL.indexOf(l));
const range = (a: Cefr, b: Cefr) => ALL.slice(ALL.indexOf(a), ALL.indexOf(b) + 1);

export interface GrammarEntry { id: string; title: string; english: string; levels: Cefr[]; focus: string }
export interface ThemeEntry { id: string; title: string; english: string; icon: string; kind: 'vocabulary' | 'grammar'; levels: Cefr[]; focus: string }
export interface SettingEntry { id: string; title: string; english: string; icon: string; levels: Cefr[]; focus: string }

export const GRAMMAR_TOPICS: GrammarEntry[] = [
  { id: 'articles', title: 'Les articles et les partitifs', english: 'Articles and partitives', levels: range('A1', 'A2'), focus: 'le/la/les, un/une/des, du/de la/des, de after negation and quantities' },
  { id: 'present', title: 'Le présent des verbes courants', english: 'Present tense of common verbs', levels: range('A1', 'A2'), focus: 'regular -er/-ir/-re verbs and être, avoir, aller, faire, venir, prendre, pouvoir, vouloir, devoir' },
  { id: 'accord-adjectifs', title: 'Accord et place des adjectifs', english: 'Adjective agreement and position', levels: range('A1', 'B1'), focus: 'masculine/feminine/plural forms, irregular adjectives (beau/bel/belle), adjectives before the noun' },
  { id: 'questions', title: 'Poser des questions', english: 'Asking questions', levels: range('A1', 'B1'), focus: 'intonation, est-ce que, inversion, interrogative words and quel/quelle' },
  { id: 'prepositions', title: 'Les prépositions de lieu et de temps', english: 'Prepositions of place and time', levels: range('A1', 'B2'), focus: 'à/en/au/aux with cities and countries, depuis/pendant/il y a/dans, chez' },
  { id: 'negation', title: 'La négation', english: 'Negation', levels: range('A1', 'B1'), focus: 'ne…pas/plus/jamais/rien/personne/aucun/que/ni…ni, position, de after negation' },
  { id: 'imperatif', title: 'L’impératif', english: 'The imperative', levels: range('A2', 'B1'), focus: 'forms, irregular imperatives, pronouns with the imperative' },
  { id: 'pc-imparfait', title: 'Passé composé ou imparfait ?', english: 'Perfect vs imperfect', levels: range('A2', 'B2'), focus: 'choice between the two past tenses, auxiliary être/avoir' },
  { id: 'futurs', title: 'Futur proche, futur simple, futur antérieur', english: 'Talking about the future', levels: range('A2', 'B2'), focus: 'the three futures, quand + futur, si + présent' },
  { id: 'comparaison', title: 'Comparatifs et superlatifs', english: 'Comparing and the superlative', levels: range('A2', 'B1'), focus: 'plus/moins/aussi/autant, meilleur/mieux/pire, superlative + de' },
  { id: 'relatifs-simples', title: 'Les pronoms relatifs simples', english: 'Relative pronouns qui, que, où, dont', levels: range('A2', 'B2'), focus: 'qui, que, où, dont' },
  { id: 'pronoms', title: 'Les pronoms COD, COI, y et en', english: 'Object pronouns, y and en', levels: range('A2', 'B2'), focus: 'le/la/les, lui/leur, y, en, double pronouns and their order' },
  { id: 'plus-que-parfait', title: 'Le plus-que-parfait', english: 'Pluperfect', levels: range('B1', 'B2'), focus: 'anteriority in the past, si + plus-que-parfait, reported speech' },
  { id: 'conditionnel', title: 'Le conditionnel et les hypothèses', english: 'Conditional and if-clauses', levels: range('B1', 'C1'), focus: 'politeness, advice, unconfirmed information, si-clauses (présent, imparfait, plus-que-parfait)' },
  { id: 'subjonctif', title: 'Le subjonctif', english: 'The subjunctive', levels: range('B1', 'C2'), focus: 'triggers (necessity, will, emotion, doubt, conjunctions), traps (espérer, après que), infinitive when same subject' },
  { id: 'accord-pp', title: 'L’accord du participe passé', english: 'Past participle agreement', levels: range('B1', 'C2'), focus: 'être, avoir with preceding direct object, reflexive verbs, en' },
  { id: 'connecteurs', title: 'Les connecteurs logiques', english: 'Linking words', levels: range('B1', 'C2'), focus: 'cause, consequence, opposition, concession, addition, purpose and what each construction requires' },
  { id: 'relatifs-composes', title: 'Lequel, auquel, duquel, ce qui, ce dont, ce à quoi', english: 'Compound relatives', levels: range('B1', 'C2'), focus: 'preposition + lequel, auquel/duquel, ce qui/ce que/ce dont/ce à quoi' },
  { id: 'gerondif', title: 'Le gérondif et le participe présent', english: 'Gerund and present participle', levels: range('B1', 'C1'), focus: 'en + -ant, participle as formal relative or cause, verbal adjectives' },
  { id: 'discours-indirect', title: 'Le discours indirect', english: 'Reported speech', levels: range('B1', 'C1'), focus: 'tense shifts, questions, orders, time expressions' },
  { id: 'passif', title: 'La voix passive', english: 'The passive voice', levels: range('B1', 'C1'), focus: 'être + participle in all tenses, par/de, on, pronominal passive' },
  { id: 'possessifs-demonstratifs', title: 'Pronoms possessifs et démonstratifs', english: 'Possessive and demonstrative pronouns', levels: range('B1', 'B2'), focus: 'le mien, la tienne…, celui/celle/ceux (-ci, -là, qui, de)' },
  { id: 'concordance', title: 'La concordance des temps', english: 'Sequence of tenses', levels: range('B2', 'C2'), focus: 'tense agreement in subordinate clauses, indicative and subjunctive' },
  { id: 'mise-en-relief', title: 'La mise en relief', english: 'Emphasis structures', levels: range('B2', 'C2'), focus: 'c’est…qui/que, ce qui…c’est, ce dont…c’est, dislocation' },
  { id: 'nominalisation', title: 'La nominalisation', english: 'Nominalisation', levels: range('B2', 'C2'), focus: 'turning verbs and adjectives into nouns for formal writing (décider → la décision)' },
  { id: 'passe-simple', title: 'Le passé simple (reconnaître)', english: 'Recognising the simple past', levels: range('B2', 'C2'), focus: 'recognising passé simple forms in narratives' },
  { id: 'registre-soutenu', title: 'Le registre soutenu', english: 'Formal register', levels: from('C1'), focus: 'inversion, ne explétif, subjonctif imparfait recognition, formal connectors and formulas' },
  { id: 'expressions', title: 'Expressions idiomatiques', english: 'Idioms and set expressions', levels: from('A2'), focus: 'common idioms heard in conversations and media, with meaning and situation' },
];

export const FLASH_THEMES: ThemeEntry[] = [
  { id: 'quotidien', title: 'Vie quotidienne', english: 'Everyday life', icon: 'sunny-outline', kind: 'vocabulary', levels: range('A1', 'B1'), focus: 'home, routine, shopping, transport, time' },
  { id: 'emotions', title: 'Émotions et réactions', english: 'Feelings and reactions', icon: 'happy-outline', kind: 'vocabulary', levels: from('A2'), focus: 'nuanced feelings and reactions used in TCF comprehension questions' },
  { id: 'travail', title: 'Travail', english: 'Work', icon: 'briefcase-outline', kind: 'vocabulary', levels: ALL, focus: 'jobs, contracts, meetings, recruitment, workplace' },
  { id: 'etudes', title: 'Études', english: 'Study', icon: 'school-outline', kind: 'vocabulary', levels: ALL, focus: 'university, exams, enrolment, grants, academic writing' },
  { id: 'admin', title: 'Démarches administratives', english: 'Official paperwork', icon: 'document-text-outline', kind: 'vocabulary', levels: from('A2'), focus: 'préfecture, documents, forms, taxes, health insurance, bank' },
  { id: 'logement', title: 'Logement', english: 'Housing', icon: 'home-outline', kind: 'vocabulary', levels: range('A1', 'B2'), focus: 'renting, lease, deposit, neighbours, repairs' },
  { id: 'sante', title: 'Santé', english: 'Health', icon: 'medkit-outline', kind: 'vocabulary', levels: range('A1', 'B2'), focus: 'doctor, symptoms, pharmacy, health system' },
  { id: 'environnement', title: 'Environnement', english: 'Environment', icon: 'leaf-outline', kind: 'vocabulary', levels: from('A2'), focus: 'climate, ecology, energy, recycling, debate vocabulary' },
  { id: 'medias', title: 'Médias et technologie', english: 'Media and technology', icon: 'phone-portrait-outline', kind: 'vocabulary', levels: from('A2'), focus: 'press, social networks, digital life, information' },
  { id: 'societe', title: 'Société', english: 'Society', icon: 'people-outline', kind: 'vocabulary', levels: from('B1'), focus: 'social issues, politics, equality, immigration, education' },
  { id: 'connecteurs', title: 'Connecteurs', english: 'Linking words', icon: 'git-merge-outline', kind: 'vocabulary', levels: from('A2'), focus: 'connectors for cause, consequence, opposition, concession, addition and purpose' },
  { id: 'argumentation', title: 'Argumenter', english: 'Arguing a point', icon: 'megaphone-outline', kind: 'vocabulary', levels: from('B1'), focus: 'expressing and nuancing opinions, agreeing, refuting, concluding' },
  { id: 'confusions', title: 'Mots souvent confondus', english: 'Commonly confused words', icon: 'swap-horizontal-outline', kind: 'vocabulary', levels: from('A2'), focus: 'false friends and confusable pairs (amener/apporter, actuellement, éventuellement…)' },
  { id: 'idiomes', title: 'Expressions idiomatiques', english: 'Idioms', icon: 'chatbubble-ellipses-outline', kind: 'vocabulary', levels: from('A2'), focus: 'idioms and set phrases of everyday spoken French' },
  { id: 'soutenu', title: 'Vocabulaire soutenu', english: 'Formal vocabulary', icon: 'ribbon-outline', kind: 'vocabulary', levels: from('B2'), focus: 'formal and literary words and their everyday equivalents' },
  { id: 'grammaire', title: 'Cartes de grammaire', english: 'Grammar cards', icon: 'construct-outline', kind: 'grammar', levels: ALL, focus: 'grammar rules and traps as short cards (structure on the front, rule and example on the back)' },
];

export const SITUATION_SETTINGS: SettingEntry[] = [
  { id: 'travail', title: 'Au travail', english: 'At work', icon: 'briefcase-outline', levels: ALL, focus: 'colleagues and a manager in a French company' },
  { id: 'universite', title: 'À l’université', english: 'At university', icon: 'school-outline', levels: ALL, focus: 'professors, the registrar’s office, other students' },
  { id: 'social', title: 'Vie sociale', english: 'Social life', icon: 'people-outline', levels: ALL, focus: 'friends, neighbours, invitations, small talk' },
  { id: 'administratif', title: 'Démarches administratives', english: 'Official procedures', icon: 'document-text-outline', levels: ALL, focus: 'préfecture, bank, CAF, town hall' },
  { id: 'sante', title: 'Chez le médecin', english: 'Health', icon: 'medkit-outline', levels: ALL, focus: 'doctor, pharmacy, emergency, appointments' },
  { id: 'logement', title: 'Logement', english: 'Housing', icon: 'home-outline', levels: ALL, focus: 'landlord, estate agent, neighbours, repairs' },
  { id: 'commerce', title: 'Commerces et services', english: 'Shops and services', icon: 'cart-outline', levels: range('A1', 'B2'), focus: 'shops, restaurant, complaints, after-sales service' },
  { id: 'debat', title: 'Débat et opinion', english: 'Debate and opinion', icon: 'chatbubbles-outline', levels: from('B1'), focus: 'a radio or class debate on a social question' },
];

export const RECONSTRUCT_FOCUS: Record<'A' | 'B' | 'C', string[]> = {
  A: ['negation', 'adjective position', 'object pronoun position', 'questions with est-ce que', 'passé composé with être', 'aller + infinitive with a pronoun'],
  B: ['double object pronouns', 'relative pronouns (qui, que, où, dont)', 'si + imparfait → conditionnel', 'subjunctive after il faut que', 'en / y with negation', 'reported questions', 'imparfait vs passé composé'],
  C: ['concession (bien que + subjonctif)', 'ce dont / ce à quoi with emphasis', 'unreal past (si + plus-que-parfait)', 'futur antérieur', 'formal participle clauses (ayant, étant)', 'passive with agreement', 'sans que / à moins que'],
};

export function catalog(level: Cefr) {
  const at = <T extends { levels: Cefr[]; focus: string }>(list: T[]) => list.filter(x => x.levels.includes(level)).map(({ levels: _l, focus: _f, ...rest }) => rest as Omit<T, 'levels' | 'focus'>);
  return {
    level,
    grammar: at(GRAMMAR_TOPICS),
    decks: at(FLASH_THEMES),
    situations: at(SITUATION_SETTINGS),
  };
}
