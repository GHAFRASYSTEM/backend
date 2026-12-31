/**
 * Deletes inbox notifications (read or unread) once they are 7 days old.
 *
 * Only user_notifications is touched. notification_campaigns must stay: its
 * job_key is what stops automatic reminders from being sent twice, and it is
 * the send history shown in the dashboard.
 */
import { supabase } from '../config/supabase';

export const NOTIFICATION_RETENTION_DAYS = 7;

export async function runNotificationCleanup() {
  const cutoff = new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * 86_400_000).toISOString();
  const { count, error } = await supabase
    .from('user_notifications')
    .delete({ count: 'exact' })
    .lt('created_at', cutoff);
  if (error) throw new Error(`notification cleanup failed: ${error.message}`);
  if (count) console.log(`[notification-cleanup] deleted ${count} notifications older than ${NOTIFICATION_RETENTION_DAYS} days`);
}
