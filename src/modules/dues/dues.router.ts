import { Router }         from 'express';
import { duesController } from './dues.controller';
import { requireAuth }    from '../../middleware/auth.middleware';
import type { Request, Response, NextFunction } from 'express';

// Public donation routes: a few checkouts per minute per IP is plenty
const hits = new Map<string, { n: number; at: number }>();
function limit(max: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip ?? 'unknown'}:${req.path}`;
    const now = Date.now();
    const hit = hits.get(key);
    if (hit && now - hit.at < 60_000) {
      if (++hit.n > max) {
        return res.status(429).json({ success: false, error: { message: 'Too many attempts. Please wait a minute and try again.', code: 'RATE_LIMITED' } });
      }
    } else {
      hits.set(key, { n: 1, at: now });
      if (hits.size > 5000) hits.clear();
    }
    next();
  };
}

const router = Router();

// ── Stripe webhook — raw body, no auth ──────────────────────────────────
router.post('/webhook', duesController.webhook);
router.get('/verify/:code', duesController.verifyCode);

// ── Website donations — anyone can give, signed in or not ────────────────
router.post('/donations/checkout',           limit(10), duesController.donationCheckout);
router.get( '/donations/checkout/:sessionId', limit(30), duesController.donationCheckoutStatus);

// ── Protected routes ─────────────────────────────────────────────────────
router.use(requireAuth);

router.get( '/status',                duesController.getStatus);
router.get( '/history',               duesController.getHistory);
router.get('/my-code', duesController.getVerifyCode); 
router.post('/create-payment-intent', duesController.createPaymentIntent);
router.post('/confirm',               duesController.confirmPayment);

export default router;