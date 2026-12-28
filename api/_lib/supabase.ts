import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Creates a server-only Supabase admin client using `SUPABASE_URL` and `SUPABASE_SECRET_KEY`.
 * Never import this module from client (`src/`) code.
 */
export function createAdminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY environment variables.');
  }

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
