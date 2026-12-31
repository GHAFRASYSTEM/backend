import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const lt = vi.fn();
const del = vi.fn(() => ({ lt }));
const from = vi.fn(() => ({ delete: del }));
vi.mock('../../src/config/supabase', () => ({ supabase: { from: (...a: unknown[]) => (from as any)(...a) } }));

import { runNotificationCleanup } from '../../src/jobs/notification-cleanup.job';

describe('notification cleanup', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
  afterEach(() => { vi.useRealTimers(); });

  it('deletes only inbox rows older than 7 days', async () => {
    vi.setSystemTime(new Date('2026-12-31T10:00:00Z'));
    lt.mockResolvedValue({ count: 3, error: null });
    await runNotificationCleanup();
    expect(from.mock.calls).toEqual([['user_notifications']]);
    expect(lt.mock.calls).toEqual([['created_at', '2026-12-24T10:00:00.000Z']]);
  });

  it('reports database errors to the job runner', async () => {
    lt.mockResolvedValue({ count: null, error: { message: 'boom' } });
    await expect(runNotificationCleanup()).rejects.toThrow('boom');
  });
});
