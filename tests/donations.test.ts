import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const stripe = vi.hoisted(() => ({
  sessionsCreate:   vi.fn(),
  sessionsRetrieve: vi.fn(),
  chargesRetrieve:  vi.fn(),
  constructEvent:   vi.fn(),
}));

vi.mock('stripe', () => ({
  default: class {
    checkout = { sessions: { create: stripe.sessionsCreate, retrieve: stripe.sessionsRetrieve } };
    charges = { retrieve: stripe.chargesRetrieve };
    webhooks = { constructEvent: stripe.constructEvent };
    paymentIntents = { search: vi.fn(), create: vi.fn(), retrieve: vi.fn() };
  },
}));
vi.mock('../src/modules/mail/mail.service', () => ({
  mailService: { sendDonationReceipt: vi.fn().mockResolvedValue(undefined), sendDuesReceipt: vi.fn() },
}));

import app from '../src/app';
import { db, auth, MEMBER_ID } from './helpers/fake-supabase';

const insertedRow = (): Record<string, unknown> | undefined => {
  for (const q of db.queries('payments')) {
    const call = q.calls.find(c => c.method === 'insert');
    if (call) return call.args[0] as Record<string, unknown>;
  }
  return undefined;
};

const guestIntent = (over: Record<string, unknown> = {}) => ({
  id: 'pi_guest_1',
  status: 'succeeded',
  amount: 2500,
  currency: 'eur',
  receipt_email: null,
  latest_charge: { refunded: false, billing_details: { name: 'Ama Mensah', email: 'ama@example.com' } },
  metadata: { type: 'donation', source: 'website', month: '12', year: '2026', label: 'Donation — December 2026', anonymous: '0' },
  ...over,
});

beforeEach(() => {
  Object.values(stripe).forEach(fn => fn.mockReset());
  stripe.sessionsCreate.mockResolvedValue({ id: 'cs_test_abc', url: 'https://checkout.stripe.com/c/pay/cs_test_abc' });
});

describe('POST /dues/donations/checkout', () => {
  it('lets a guest start a donation without signing in', async () => {
    const res = await request(app).post('/dues/donations/checkout')
      .send({ amount: 25, name: 'Ama Mensah', email: 'ama@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.data.url).toContain('checkout.stripe.com');
    const args = stripe.sessionsCreate.mock.calls[0][0];
    expect(args.line_items[0].price_data.unit_amount).toBe(2500);
    expect(args.customer_email).toBe('ama@example.com');
    expect(args.payment_intent_data.metadata).toMatchObject({ type: 'donation', source: 'website', donor_name: 'Ama Mensah' });
    expect(args.payment_intent_data.metadata.user_id).toBeUndefined();
    expect(args.success_url).toContain('{CHECKOUT_SESSION_ID}');
  });

  it('links the gift to a signed-in member', async () => {
    db.queue('profiles', { data: { name: 'Member One', email: 'member@ghafra.test' } });
    const res = await request(app).post('/dues/donations/checkout').set(auth('member')).send({ amount: 10 });

    expect(res.status).toBe(201);
    expect(stripe.sessionsCreate.mock.calls[0][0].payment_intent_data.metadata.user_id).toBe(MEMBER_ID);
  });

  it('rejects amounts under €1 or a bad email', async () => {
    expect((await request(app).post('/dues/donations/checkout').send({ amount: 0.5 })).status).toBe(422);
    expect((await request(app).post('/dues/donations/checkout').send({ amount: 5, email: 'nope' })).status).toBe(422);
    expect(stripe.sessionsCreate).not.toHaveBeenCalled();
  });
});

describe('GET /dues/donations/checkout/:sessionId', () => {
  it('records a paid guest donation with the donor details', async () => {
    stripe.sessionsRetrieve.mockResolvedValue({
      payment_status: 'paid', status: 'complete',
      customer_details: { name: 'Ama Mensah', email: 'ama@example.com' },
      payment_intent: guestIntent(),
    });
    db.queue('payments', { data: null }, { data: { id: 'row1' } });

    const res = await request(app).get('/dues/donations/checkout/cs_test_abc');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ paid: true, amount: 25, currency: 'EUR', name: 'Ama Mensah' });
    expect(insertedRow()).toMatchObject({
      user_id: null, type: 'donation', amount: 25, donor_name: 'Ama Mensah',
      donor_email: 'ama@example.com', source: 'website', stripe_payment_intent_id: 'pi_guest_1',
    });
  });

  it('does not record twice', async () => {
    stripe.sessionsRetrieve.mockResolvedValue({ payment_status: 'paid', status: 'complete', customer_details: {}, payment_intent: guestIntent() });
    db.queue('payments', { data: { id: 'already' } });

    const res = await request(app).get('/dues/donations/checkout/cs_test_abc');
    expect(res.status).toBe(200);
    expect(insertedRow()).toBeUndefined();
  });

  it('keeps anonymous donors anonymous', async () => {
    stripe.sessionsRetrieve.mockResolvedValue({
      payment_status: 'paid', status: 'complete', customer_details: { name: 'Ama Mensah' },
      payment_intent: guestIntent({ metadata: { ...guestIntent().metadata, anonymous: '1' } }),
    });
    db.queue('payments', { data: null }, { data: { id: 'row1' } });

    const res = await request(app).get('/dues/donations/checkout/cs_test_abc');
    expect(res.body.data.name).toBeNull();
    expect(insertedRow()?.donor_name).toBe('Anonymous');
  });

  it('records nothing for an unpaid session', async () => {
    stripe.sessionsRetrieve.mockResolvedValue({ payment_status: 'unpaid', status: 'open', payment_intent: null });
    const res = await request(app).get('/dues/donations/checkout/cs_test_abc');
    expect(res.body.data).toEqual({ paid: false, status: 'open' });
    expect(insertedRow()).toBeUndefined();
  });

  it('rejects ids that are not checkout sessions', async () => {
    const res = await request(app).get('/dues/donations/checkout/pi_123');
    expect(res.status).toBe(400);
    expect(stripe.sessionsRetrieve).not.toHaveBeenCalled();
  });
});

describe('Stripe webhook', () => {
  it('records a guest donation, fetching the donor from the charge', async () => {
    stripe.constructEvent.mockReturnValue({
      type: 'payment_intent.succeeded',
      data: { object: guestIntent({ latest_charge: 'ch_1' }) },
    });
    stripe.chargesRetrieve.mockResolvedValue({ refunded: false, billing_details: { name: 'Kofi', email: 'kofi@example.com' } });
    db.queue('payments', { data: null }, { data: { id: 'row1' } });

    const res = await request(app).post('/dues/webhook')
      .set('stripe-signature', 'sig').set('Content-Type', 'application/json').send('{}');

    expect(res.status).toBe(200);
    expect(stripe.chargesRetrieve).toHaveBeenCalledWith('ch_1');
    expect(insertedRow()).toMatchObject({ user_id: null, donor_name: 'Kofi', donor_email: 'kofi@example.com' });
  });

  it('still ignores app payments without a user', async () => {
    stripe.constructEvent.mockReturnValue({
      type: 'payment_intent.succeeded',
      data: { object: guestIntent({ metadata: { type: 'donation', month: '12', year: '2026' } }) },
    });
    const res = await request(app).post('/dues/webhook')
      .set('stripe-signature', 'sig').set('Content-Type', 'application/json').send('{}');
    expect(res.status).toBe(200);
    expect(insertedRow()).toBeUndefined();
  });
});
