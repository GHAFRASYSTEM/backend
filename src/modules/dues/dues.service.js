import Stripe from 'stripe';
import { supabase } from '../../config/supabase';
import { mailService } from '../mail/mail.service';
import { notificationService } from '../notifications/notifications.service';
import { Errors } from '../../shared/errors';
import { env } from '../../config/env';
import crypto from 'crypto';

const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
  apiVersion: '2026-03-25.dahlia',
});

const DUES_CURRENCY = 'eur';

// ── Occupation-based dues amount ──────────────────────────────────────────
function getDuesAmountCents(occupation) {
  return occupation?.toLowerCase() === 'student' ? 500 : 1000; // €5 or €10
}

const MAX_ADVANCE_MONTHS = 12;

// Dues months follow the association's calendar (Paris), not the server's zone
function currentMonth() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: env.APP_TIMEZONE, year: 'numeric', month: '2-digit',
  }).formatToParts(new Date());
  return {
    year:  Number(parts.find(p => p.type === 'year').value),
    month: Number(parts.find(p => p.type === 'month').value),
  };
}

function nextMonth({ year, month }) {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

const monthKey  = ({ year, month }) => year * 100 + month;
const monthName = (m) => new Date(Date.UTC(m.year, m.month - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
const shortName = (m) => new Date(Date.UTC(m.year, m.month - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });

// "November 2026 Dues" or "Nov 2026 – Jan 2027 Dues (3 months)"
function duesLabel(months) {
  if (months.length === 1) return `${monthName(months[0])} Dues ${months[0].year}`;
  const a = months[0], b = months[months.length - 1];
  return `${shortName(a)} ${a.year} – ${shortName(b)} ${b.year} Dues (${months.length} months)`;
}

// Set of yyyymm keys the member has already paid, from `from` onwards
async function paidMonthKeys(userId, from) {
  const { data } = await supabase
    .from('payments')
    .select('month, year')
    .eq('user_id', userId)
    .eq('type', 'dues')
    .eq('status', 'completed')
    .gte('year', from.year);
  return new Set((data ?? []).map(monthKey).filter(k => k >= monthKey(from)));
}

// The next `count` unpaid months, starting with the current month
async function nextUnpaidMonths(userId, count) {
  let cursor = currentMonth();
  const paid = await paidMonthKeys(userId, cursor);
  const out = [];
  for (let i = 0; i < 36 && out.length < count; i++) {
    if (!paid.has(monthKey(cursor))) out.push(cursor);
    cursor = nextMonth(cursor);
  }
  return out;
}

// Save a succeeded Stripe PaymentIntent as payments rows (one per month for
// dues), then send the receipt. Safe to call from several places at once:
// the app's /dues/confirm, the Stripe webhook and the dues-screen check.
// The unique (intent, month) index stops double rows.
async function recordIntent(intent) {
  const userId = intent.metadata?.user_id || null;
  const type   = intent.metadata?.type;
  // Website donations may come from people without an account
  const guest  = !userId && type === 'donation' && intent.metadata?.source === 'website';
  if (intent.status !== 'succeeded' || (!userId && !guest) || (type !== 'dues' && type !== 'donation')) {
    return { skipped: true };
  }
  // A refund leaves the intent 'succeeded'; never record refunded money
  let charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (!charge && guest && typeof intent.latest_charge === 'string') {
    // Webhook events carry only the charge id; the donor's details live on it
    charge = await stripe.charges.retrieve(intent.latest_charge).catch(() => null);
  }
  if (charge?.refunded) return { skipped: true };
  if (guest) return recordGuestDonation(intent, charge);
  const month = parseInt(intent.metadata.month);
  const year  = parseInt(intent.metadata.year);

  // Months covered (older intents only carry month/year)
  const covered = type === 'dues'
    ? (intent.metadata.months
        ? intent.metadata.months.split(',').map(s => { const [y, m] = s.split('-').map(Number); return { year: y, month: m }; })
        : [{ year, month }])
    : [{ year, month }];

  // Already recorded (retry / webhook race)?
  const { data: intentRows } = await supabase
    .from('payments')
    .select('id, month, year')
    .eq('stripe_payment_intent_id', intent.id);
  const recordedKeys = new Set((intentRows ?? []).map(monthKey));

  // Months paid separately in the meantime are skipped, not double-recorded
  let toInsert = covered.filter(m => !recordedKeys.has(monthKey(m)));
  if (type === 'dues' && toInsert.length) {
    const paid = await paidMonthKeys(userId, toInsert[0]);
    toInsert = toInsert.filter(m => !paid.has(monthKey(m)));
  }
  if (!toInsert.length) return { already_recorded: true };

  const perMonth = Math.round(intent.amount / covered.length) / 100;
  const rows = toInsert.map(m => ({
    user_id:                  userId,
    type,
    month:                    m.month,
    year:                     m.year,
    amount:                   type === 'dues' ? perMonth : intent.amount / 100,
    currency:                 intent.currency.toUpperCase(),
    method:                   'card',
    status:                   'completed',
    stripe_payment_intent_id: intent.id,
    ...(intent.metadata?.source === 'website' ? { source: 'website' } : {}),
    label:                    type === 'dues' && covered.length > 1
      ? `${monthName(m)} Dues ${m.year} (advance)`
      : intent.metadata.label,
  }));

  const { data: inserted, error: insertError } = await supabase
    .from('payments')
    .insert(rows)
    .select();

  if (insertError) {
    // Another path (confirm / webhook / reconcile) recorded it a moment ago
    if (insertError.code === '23505') return { already_recorded: true };
    throw insertError;
  }
  const payment = { ...inserted[0], months_covered: toInsert };

  const { data: profile } = await supabase
    .from('profiles')
    .select('name, email')
    .eq('id', userId)
    .single();

  if (profile) {
    const coveredLabel = toInsert.length === 1
      ? `${monthName(toInsert[0])} ${toInsert[0].year}`
      : `${toInsert.length} months (${shortName(toInsert[0])} ${toInsert[0].year} – ${shortName(toInsert[toInsert.length - 1])} ${toInsert[toInsert.length - 1].year})`;

    const notifBody = type === 'dues'
      ? `Your dues for ${coveredLabel} (€${intent.amount / 100}) have been received. Thank you!`
      : `Your donation of €${intent.amount / 100} has been received. Thank you! `;

    const mailPayload = type === 'dues'
      ? mailService.sendDuesReceipt({
          name:     profile.name,
          email:    profile.email,
          month:    coveredLabel,
          year:     '',
          amount:   intent.amount / 100,
          currency: intent.currency.toUpperCase(),
        })
      : mailService.sendDonationReceipt?.({
          name:     profile.name,
          email:    profile.email,
          amount:   intent.amount / 100,
          currency: intent.currency.toUpperCase(),
        });

    await Promise.allSettled([
      mailPayload,
      notificationService.sendToUser(userId, {
        title: 'Payment confirmed',
        body:  notifBody,
      }, { type: 'dues' }, 'dues'),
    ]);
  }

  return payment;
}

// A website donation from someone without an account: one payments row with
// no user_id, keeping the name/email they gave at Stripe Checkout.
async function recordGuestDonation(intent, charge) {
  const { data: existing } = await supabase
    .from('payments')
    .select('id')
    .eq('stripe_payment_intent_id', intent.id)
    .maybeSingle();
  if (existing) return { already_recorded: true };

  const billing = charge?.billing_details ?? {};
  const email = (billing.email || intent.receipt_email || intent.metadata.donor_email || '').trim() || null;
  const name  = (billing.name || intent.metadata.donor_name || '').trim() || null;
  const anonymous = intent.metadata.anonymous === '1';

  const { data: inserted, error } = await supabase
    .from('payments')
    .insert({
      user_id:                  null,
      type:                     'donation',
      month:                    parseInt(intent.metadata.month),
      year:                     parseInt(intent.metadata.year),
      amount:                   intent.amount / 100,
      currency:                 intent.currency.toUpperCase(),
      method:                   'card',
      status:                   'completed',
      stripe_payment_intent_id: intent.id,
      label:                    intent.metadata.label,
      donor_name:               anonymous ? 'Anonymous' : name,
      donor_email:              email,
      source:                   'website',
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') return { already_recorded: true };
    throw error;
  }

  if (email) {
    await Promise.allSettled([
      mailService.sendDonationReceipt({
        name:     name || 'friend of GHAFRA',
        email,
        amount:   intent.amount / 100,
        currency: intent.currency.toUpperCase(),
      }),
    ]);
  }
  return inserted;
}

const MIN_DONATION_CENTS = 100;        // €1
const MAX_DONATION_CENTS = 1_000_000;  // €10,000

// Stripe Checkout for a website donation. userId is set when the donor is
// signed in, so the gift also shows in their own transactions.
async function createDonationCheckout({ amountCents, userId, name, email, anonymous }) {
  if (!Number.isInteger(amountCents) || amountCents < MIN_DONATION_CENTS) {
    throw Errors.badRequest('Donation amount must be at least €1');
  }
  if (amountCents > MAX_DONATION_CENTS) {
    throw Errors.badRequest('For donations above €10,000 please contact GHAFRA directly');
  }

  let profile = null;
  if (userId) {
    const { data } = await supabase.from('profiles').select('name, email').eq('id', userId).maybeSingle();
    profile = data;
  }
  const donorName  = (profile?.name  || name  || '').trim().slice(0, 120);
  const donorEmail = (profile?.email || email || '').trim().slice(0, 200);
  const { month, year } = currentMonth();
  const label = `Donation — ${monthName({ year, month })} ${year}`;
  const site  = env.WEBSITE_URL.replace(/\/$/, '');

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency:     DUES_CURRENCY,
        unit_amount:  amountCents,
        product_data: { name: 'Donation to GHAFRA', description: 'Ghana–France Association' },
      },
    }],
    ...(donorEmail ? { customer_email: donorEmail } : {}),
    submit_type: 'donate',
    payment_intent_data: {
      description: `GHAFRA Donation — ${anonymous ? 'Anonymous' : donorName || 'website donor'}`,
      metadata: {
        type:        'donation',
        source:      'website',
        month:       String(month),
        year:        String(year),
        label,
        anonymous:   anonymous ? '1' : '0',
        ...(profile ? { user_id: userId, name: profile.name ?? '', email: profile.email ?? '' } : {}),
        ...(donorName  ? { donor_name: donorName } : {}),
        ...(donorEmail ? { donor_email: donorEmail } : {}),
      },
    },
    success_url: `${site}/get-involved/donation?status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:  `${site}/get-involved?donation=cancelled#donate`,
  });

  return { url: session.url, session_id: session.id };
}

// Called by the website's thank-you page: records the gift straight away
// (the webhook does the same; whichever runs first wins).
async function confirmDonationCheckout(sessionId) {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) throw Errors.badRequest('Invalid session');
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ['payment_intent.latest_charge'],
  });
  const intent = session.payment_intent;
  if (session.payment_status !== 'paid' || !intent || typeof intent !== 'object') {
    return { paid: false, status: session.status };
  }
  if (intent.metadata?.type !== 'donation' || intent.metadata?.source !== 'website') {
    throw Errors.badRequest('Not a website donation');
  }
  await recordIntent(intent);
  return {
    paid:     true,
    amount:   intent.amount / 100,
    currency: intent.currency.toUpperCase(),
    name:     intent.metadata.anonymous === '1' ? null : (session.customer_details?.name || intent.metadata.donor_name || null),
    email:    session.customer_details?.email ?? null,
  };
}

// Look back this far when re-checking Stripe for payments the app never confirmed
const RECONCILE_DAYS = 120;

// Record any succeeded payment of this member that is missing (e.g. the app
// closed or lost network between paying and /dues/confirm).
const lastReconciled = new Map();   // userId -> ms, so the dues screen stays fast
const RECONCILE_EVERY_MS = 10 * 60 * 1000;

async function reconcileUser(userId, { force = false } = {}) {
  const last = lastReconciled.get(userId) ?? 0;
  if (!force && Date.now() - last < RECONCILE_EVERY_MS) return 0;
  lastReconciled.set(userId, Date.now());

  const since = Math.floor(Date.now() / 1000) - RECONCILE_DAYS * 86400;
  const res = await stripe.paymentIntents.search({
    query: `metadata['user_id']:'${userId}' AND status:'succeeded' AND created>${since}`,
    limit: 100,
    expand: ['data.latest_charge'],
  });
  let recorded = 0;
  for (const intent of res.data) {
    const r = await recordIntent(intent);
    if (r && !r.already_recorded && !r.skipped) recorded++;
  }
  return recorded;
}

// Run fn but give up waiting after ms (it keeps running in the background)
function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(null), ms))]);
}

export const duesService = {

  // ── Dues status: this month + how far ahead the member has paid ──────────
  async getStatus(userId) {
    // Catch payments the app never confirmed before reading the status.
    // Never let Stripe slowness or errors break the dues screen.
    await withTimeout(
      reconcileUser(userId).catch(err => console.error('[dues] reconcile failed:', err?.message ?? err)),
      4000,
    );

    const now = currentMonth();
    const { month, year } = now;

    const { data: profile } = await supabase
      .from('profiles')
      .select('occupation')
      .eq('id', userId)
      .single();

    const duesAmountCents = getDuesAmountCents(profile?.occupation ?? '');

    const { data } = await supabase
      .from('payments')
      .select('*')
      .eq('user_id', userId)
      .eq('type', 'dues')
      .eq('month', month)
      .eq('year', year)
      .maybeSingle();

    // Walk forward from this month while consecutive months are paid
    const paid = await paidMonthKeys(userId, now);
    let cursor = now, paidThrough = null, monthsAhead = 0;
    while (paid.has(monthKey(cursor)) && monthsAhead < 36) {
      paidThrough = cursor;
      monthsAhead++;
      cursor = nextMonth(cursor);
    }
    const advanceMonths = [...paid].filter(k => k > monthKey(now)).sort()
      .map(k => ({ year: Math.floor(k / 100), month: k % 100 }));

    return {
      paid:               !!data,
      payment:            data ?? null,
      month,
      year,
      label:              `${monthName(now)} Dues ${year}`,
      amount:             duesAmountCents / 100,
      amount_per_month:   duesAmountCents / 100,
      currency:           DUES_CURRENCY.toUpperCase(),
      paid_through:       paidThrough,          // { year, month } | null
      paid_through_label: paidThrough ? `${monthName(paidThrough)} ${paidThrough.year}` : null,
      months_paid_ahead:  Math.max(0, monthsAhead - (data ? 1 : 0)),
      advance_months:     advanceMonths,
      max_advance_months: MAX_ADVANCE_MONTHS,
    };
  },

  // ── Get payment history (dues only) ─────────────────────────────────────
  async getHistory(userId) {
    const { data } = await supabase
      .from('payments')
      .select('*')
      .eq('user_id', userId)
      .eq('type', 'dues')
      .order('year',  { ascending: false })
      .order('month', { ascending: false });

    return data ?? [];
  },

  // ── Create PaymentIntent (dues or donation) ──────────────────────────────
  async createPaymentIntent(
    userId,
    type,
    donationAmountCents,
    monthsCount = 1,
  ) {
    const { month, year } = currentMonth();
    let coveredMonths = [];

    const { data: profile } = await supabase
      .from('profiles')
      .select('name, email, occupation')
      .eq('id', userId)
      .single();

    if (!profile) throw Errors.notFound('Profile');

    const thisMonthName = monthName({ year, month });

    let amountCents;
    let label;
    let description;

    if (type === 'dues') {
      // Next N unpaid months — skips months already paid, so paying ahead
      // after this month is settled simply starts from next month.
      const count = Math.min(Math.max(1, Number(monthsCount) || 1), MAX_ADVANCE_MONTHS);
      coveredMonths = await nextUnpaidMonths(userId, count);
      if (!coveredMonths.length) throw Errors.conflict('Dues are already paid for the coming months');

      amountCents = getDuesAmountCents(profile.occupation ?? '') * coveredMonths.length;
      label       = duesLabel(coveredMonths);
      description = `GHAFRA ${label} — ${profile.name}`;
    } else {
      // Donation
      if (!donationAmountCents || donationAmountCents < 100) {
        throw Errors.badRequest('Donation amount must be at least €1');
      }
      amountCents = donationAmountCents;
      label       = `Donation — ${thisMonthName} ${year}`;
      description = `GHAFRA Donation — ${profile.name}`;
    }

    const intent = await stripe.paymentIntents.create({
      amount:   amountCents,
      currency: DUES_CURRENCY,
      metadata: {
        user_id: userId,
        email:   profile.email,
        name:    profile.name,
        type,
        month:   String(coveredMonths[0]?.month ?? month),
        year:    String(coveredMonths[0]?.year ?? year),
        // "2026-11,2026-12,2027-1" — every month this payment covers
        months:  coveredMonths.map(m => `${m.year}-${m.month}`).join(','),
        label,
      },
      description,
      receipt_email: profile.email,
    });

    return {
      client_secret:     intent.client_secret,
      payment_intent_id: intent.id,
      amount:            amountCents / 100,
      currency:          DUES_CURRENCY.toUpperCase(),
      label,
      type,
      months: coveredMonths,
    };
  },

  // ── Confirm Payment ─────────────────────────────────────────────────────
  async confirmPayment(userId, paymentIntentId, _type) {
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });

    if (intent.status !== 'succeeded') {
      throw Errors.badRequest(`Payment not completed. Status: ${intent.status}`);
    }
    if (intent.metadata.user_id !== userId) {
      throw Errors.forbidden();
    }
    return recordIntent(intent);
  },

  // ── Reconcile: record succeeded Stripe payments missing from the DB ──────
  reconcileUser,

  // ── Website donations (guests welcome) ──────────────────────────────────
  createDonationCheckout,
  confirmDonationCheckout,

  // ── Stripe Webhook ──────────────────────────────────────────────────────
  async handleWebhook(rawBody, signature) {
    let event;

    try {
      event = stripe.webhooks.constructEvent(
        rawBody,
        signature,
        env.STRIPE_WEBHOOK_SECRET,
      );
    } catch (err) {
      throw Errors.badRequest(`Webhook signature failed: ${err.message}`);
    }

    switch (event.type) {
      case 'payment_intent.succeeded': {
        const intent = event.data.object;
        await recordIntent(intent);
        break;
      }

      case 'payment_intent.payment_failed': {
        const intent = event.data.object;
        console.error(`Webhook: payment failed — ${intent.metadata?.email}`);
        break;
      }

      default:
        console.log(`Unhandled webhook event: ${event.type}`);
    }

    return { received: true };
  },

  async verifyCode(code) {
  const now   = new Date();
  const month = now.getMonth() + 1;
  const year  = now.getFullYear();

  // Reconstruct every possible code for this month and compare
  const { data: payments } = await supabase
    .from('payments')
    .select('user_id, month, year')
    .eq('type', 'dues')
    .eq('month', month)
    .eq('year', year)
    .eq('status', 'completed');

  if (!payments?.length) return { valid: false };

  for (const payment of payments) {
    const expected = crypto
      .createHmac('sha256', env.CARD_SECRET)
      .update(`${payment.user_id}-${payment.month}-${payment.year}`)
      .digest('hex')
      .slice(0, 8)
      .toUpperCase();

    if (expected === code.toUpperCase().replace(/\s/g, '')) {
      // Fetch the member's name to show the verifier
      const { data: profile } = await supabase
        .from('profiles')
        .select('name, photo_url, city, member_type')
        .eq('id', payment.user_id)
        .single();

      return {
        valid:  true,
        month,
        year,
        member: profile ?? null,
      };
    }
  }

  return { valid: false };
},


async getVerifyCode(userId ) {
  const now   = new Date();
  const month = now.getMonth() + 1;
  const year  = now.getFullYear();

  // Only generate a code if dues are paid this month
  const { data } = await supabase
    .from('payments')
    .select('id')
    .eq('user_id', userId)
    .eq('type', 'dues')
    .eq('month', month)
    .eq('year', year)
    .eq('status', 'completed')
    .single();

  if (!data) return null;

  const code = crypto
    .createHmac('sha256', env.CARD_SECRET)
    .update(`${userId}-${month}-${year}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();

  // Format as "A3F9 B21C" for readability
  return `${code.slice(0, 4)} ${code.slice(4)}`;
},
};