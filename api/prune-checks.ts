import { handleSchedule } from '@vercel/schedules';
import { createAdminClient } from './_lib/supabase.js';

const RAW_RETENTION_DAYS = 14;
const ROLLUP_RETENTION_DAYS = 365;
const INCIDENT_RETENTION_DAYS = 365;

/**
 * Private Vercel Schedule target (no public URL or bearer secret required).
 * Rolls raw checks into exact UTC daily rollups and prunes expired rows nightly.
 */
export const POST = handleSchedule(async (metadata) => {
  const client = createAdminClient();
  const { data, error } = await client.rpc('rollup_and_prune_checks', {
    p_raw_retention_days: RAW_RETENTION_DAYS,
    p_rollup_retention_days: ROLLUP_RETENTION_DAYS,
    p_incident_retention_days: INCIDENT_RETENTION_DAYS,
  });

  if (error) {
    throw new Error(`rollup_and_prune_checks failed: ${error.message}`);
  }

  console.info('prune-checks completed', {
    executionId: metadata.executionId,
    scheduledAt: metadata.scheduledAt.toISOString(),
    result: data,
  });
});
