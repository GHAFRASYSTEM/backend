// /tcf — TCF mock exams for signed-in members.
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware';
import { requireRole } from '../../middleware/role.middleware';
import { ok, created } from '../../shared/response';
import { tcfService } from './tcf.service';

const router = Router();
router.use(requireAuth);

const SectionKey = z.enum(['listening', 'structures', 'reading', 'writing']);
const Answers = z.record(z.string().max(8), z.union([z.number().int().min(0).max(3), z.string().max(6000)]));

const StartSchema   = z.object({ session: z.enum(['balanced', 'targeted']).default('balanced') });
const AttemptParams = z.object({ id: z.uuid() });
const SectionParams = z.object({ id: z.uuid(), section: SectionKey });
const AudioParams   = z.object({ id: z.uuid(), item: z.string().regex(/^L\d{1,2}$/) });
const AnswersBody   = z.object({ answers: Answers });
const SubmitBody    = z.object({ answers: Answers.optional() });

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(err => {
    if (err instanceof z.ZodError) {
      return res.status(422).json({ success: false, error: { message: 'Validation failed', code: 'VALIDATION_ERROR' } });
    }
    next(err);
  });
};
const uid = (req: Request) => req.user!.id;
const who = (req: Request) => ({ id: req.user!.id, email: req.user!.email ?? null });

/** GET /tcf/attempts — my exams, today's progress and which session is next */
router.get('/attempts', wrap(async (req, res) => ok(res, await tcfService.history(who(req)))));

/** POST /tcf/attempts — start a new exam (reuses a stored one when possible) */
router.post('/attempts', wrap(async (req, res) => {
  const { session } = StartSchema.parse(req.body ?? {});
  return created(res, await tcfService.start(who(req), session));
}));

/** GET /tcf/attempts/:id — progress, clocks and the open section's questions */
router.get('/attempts/:id', wrap(async (req, res) => {
  const { id } = AttemptParams.parse(req.params);
  return ok(res, await tcfService.get(uid(req), id));
}));

/** POST /tcf/attempts/:id/sections/:section/start — starts that section's clock */
router.post('/attempts/:id/sections/:section/start', wrap(async (req, res) => {
  const { id, section } = SectionParams.parse(req.params);
  return ok(res, await tcfService.startSection(uid(req), id, section));
}));

/** PUT /tcf/attempts/:id/sections/:section/answers — autosave */
router.put('/attempts/:id/sections/:section/answers', wrap(async (req, res) => {
  const { id, section } = SectionParams.parse(req.params);
  const { answers } = AnswersBody.parse(req.body);
  return ok(res, await tcfService.saveAnswers(uid(req), id, section, answers));
}));

/** POST /tcf/attempts/:id/sections/:section/submit — closes the section for good */
router.post('/attempts/:id/sections/:section/submit', wrap(async (req, res) => {
  const { id, section } = SectionParams.parse(req.params);
  const { answers } = SubmitBody.parse(req.body ?? {});
  return ok(res, await tcfService.submitSection(uid(req), id, section, answers));
}));

/** GET /tcf/admin/item-stats — admins: how each question performs on real answers */
router.get('/admin/item-stats', requireRole('admin'), wrap(async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(500).default(100).parse(req.query.limit ?? undefined);
  return ok(res, await tcfService.itemStats(limit));
}));

/** GET /tcf/attempts/:id/audio/:item — signed link to a listening recording */
router.get('/attempts/:id/audio/:item', wrap(async (req, res) => {
  const { id, item } = AudioParams.parse(req.params);
  return ok(res, await tcfService.audioUrl(uid(req), id, item));
}));

/** GET /tcf/attempts/:id/results — the full report, once graded */
router.get('/attempts/:id/results', wrap(async (req, res) => {
  const { id } = AttemptParams.parse(req.params);
  return ok(res, await tcfService.results(uid(req), id));
}));

export default router;
