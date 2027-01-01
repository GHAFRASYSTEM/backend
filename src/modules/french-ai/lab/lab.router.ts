// /french-ai/lab — TCF learning lab for the mobile app (see lab.service.ts).
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../../middleware/auth.middleware';
import { ok } from '../../../shared/response';
import * as Lab from './lab.service';
import * as Learn from './lab.learn';
import { catalog } from './lab.catalog';

const router = Router();
router.use(requireAuth);

const Level = z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(err => {
    if (err instanceof z.ZodError) {
      return res.status(422).json({ success: false, error: { message: err.issues[0]?.message ?? 'Validation failed', code: 'VALIDATION_ERROR' } });
    }
    next(err);
  });
};

/** POST /lab/speak — natural French audio for a word, sentence or passage */
router.post('/speak', wrap(async (req, res) => {
  const { text, gender } = z.object({ text: z.string().trim().min(1).max(1500), gender: z.enum(['f', 'm']).default('f') }).parse(req.body);
  const audio = await Lab.speak(text, gender);
  res.set('Content-Type', 'audio/mpeg').set('Content-Length', String(audio.length)).send(audio);
}));

router.post('/dictation', wrap(async (req, res) => {
  const b = z.object({
    level: Level, mode: z.enum(['word', 'sentence', 'paragraph']),
    context: z.string().max(80).optional(), focus: z.string().max(120).optional(),
  }).parse(req.body);
  return ok(res, await Lab.dictationSet(b.level, b.mode, b.context, b.focus));
}));

router.post('/dictation/explain', wrap(async (req, res) => {
  const b = z.object({
    level: Level, original: z.string().max(3000), attempt: z.string().max(3000),
    errors: z.array(z.object({ expected: z.string().max(200), got: z.string().max(200), kind: z.string().max(30) })).max(40),
  }).parse(req.body);
  return ok(res, await Lab.explainDictation(b.level, b.original, b.attempt, b.errors));
}));

router.post('/writing/prompt', wrap(async (req, res) => {
  const b = z.object({
    level: Level, format: z.string().trim().min(2).max(80), topic: z.string().trim().min(2).max(120),
    tcfTask: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable().default(null),
  }).parse(req.body);
  return ok(res, await Lab.writingPrompt(b.level, b.format, b.topic, b.tcfTask));
}));

router.post('/writing/evaluate', wrap(async (req, res) => {
  const b = z.object({
    level: Level, text: z.string().trim().min(1).max(8000),
    prompt: z.object({
      format: z.string().max(120).optional(), register: z.string().max(30).optional(),
      situation: z.string().max(1500).optional(), instructions: z.string().max(2000).optional(),
      minWords: z.number().int().min(0).max(2000).optional(), maxWords: z.number().int().min(1).max(3000).optional(),
      documents: z.array(z.object({ title: z.string().max(200), text: z.string().max(2000) })).max(2).optional(),
    }).default({}),
  }).parse(req.body);
  return ok(res, await Lab.evaluateWriting(b.level, b.prompt, b.text));
}));

router.post('/reading', wrap(async (req, res) => {
  const b = z.object({ level: Level, focus: z.enum(['general', 'reactions']).default('general'), kind: z.string().max(80).optional() }).parse(req.body);
  return ok(res, await Lab.readingExercise(b.level, b.focus, b.kind));
}));

router.post('/vocab-quiz', wrap(async (req, res) => {
  const formats = Object.keys(Lab.VOCAB_FORMATS) as [Lab.VocabFormat, ...Lab.VocabFormat[]];
  const b = z.object({
    level: Level, theme: z.string().trim().min(2).max(80).default('vie quotidienne'),
    formats: z.array(z.enum(formats)).max(12).default([]),
  }).parse(req.body);
  return ok(res, await Lab.vocabQuiz(b.level, b.formats, b.theme));
}));

/** GET /lab/catalog?level=B1 — grammar topics, flashcard decks and situations offered at this level */
router.get('/catalog', wrap(async (req, res) => {
  const level = Level.parse(req.query.level);
  return ok(res, catalog(level));
}));

/** POST /lab/grammar/lesson — a full lesson with exercises, written for the level */
router.post('/grammar/lesson', wrap(async (req, res) => {
  const b = z.object({ level: Level, topic: z.string().trim().min(1).max(60) }).parse(req.body);
  return ok(res, await Learn.grammarLesson(b.level, b.topic));
}));

/** POST /lab/reconstruct — 8 sentences to rebuild */
router.post('/reconstruct', wrap(async (req, res) => {
  const b = z.object({ level: Level, mode: z.enum(['words', 'fragments', 'mixed']).default('mixed') }).parse(req.body);
  return ok(res, await Learn.reconstructSet(b.level, b.mode));
}));

/** POST /lab/situation — an interactive real-life situation */
router.post('/situation', wrap(async (req, res) => {
  const b = z.object({ level: Level, setting: z.string().trim().min(1).max(40) }).parse(req.body);
  return ok(res, await Learn.situation(b.level, b.setting));
}));

/** POST /lab/flashcards/deck — 12 cards for a theme at the level */
router.post('/flashcards/deck', wrap(async (req, res) => {
  const b = z.object({ level: Level, theme: z.string().trim().min(1).max(40) }).parse(req.body);
  return ok(res, await Learn.flashDeck(b.level, b.theme));
}));

/** POST /lab/log — records offline practice (grammar, reconstruction…) so it counts for the streak */
router.post('/log', wrap(async (req, res) => {
  const { skill } = z.object({ skill: z.string().trim().min(1).max(40) }).parse(req.body);
  return ok(res, { logged: skill });
}));

export default router;
