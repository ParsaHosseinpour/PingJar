import { z } from 'zod';
import { readJsonBody, requireAuthenticatedUser, type GetUserFn } from './_lib/auth.js';
import { createAdminClient } from './_lib/supabase.js';

const deleteAccountSchema = z.object({
  confirm: z.literal('DELETE'),
});

export interface DeleteAccountDeps {
  getUser?: GetUserFn;
  deleteUserById?: (userId: string) => Promise<{ error: string | null }>;
}

async function defaultDeleteUserById(userId: string): Promise<{ error: string | null }> {
  const client = createAdminClient();
  const { error } = await client.auth.admin.deleteUser(userId);
  return { error: error ? error.message : null };
}

export async function handleDeleteAccount(
  request: Request,
  deps: DeleteAccountDeps = {},
): Promise<Response> {
  const auth = await requireAuthenticatedUser(request, deps.getUser);
  if (!auth.ok) return auth.response;

  const rawBody = await readJsonBody(request);
  const parsed = deleteAccountSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: 'Please send { "confirm": "DELETE" } to permanently delete your account.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const deleteUser = deps.deleteUserById ?? defaultDeleteUserById;
  const result = await deleteUser(auth.user.id);
  if (result.error) {
    console.error('account deletion failed:', result.error);
    return Response.json(
      { error: 'Could not delete account. Please try again.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return Response.json(
    { deleted: true },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: Request): Promise<Response> {
  return handleDeleteAccount(request);
}
