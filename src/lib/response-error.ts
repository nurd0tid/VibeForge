/**
 * The error for a failed request, with the server's own reason when it gave one ({ error } or { message }), so a
 * refused save or delete tells the user why instead of repeating that it failed.
 */
export async function responseError(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  const reason = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
  return new Error(reason.trim() || `${fallback} (the server answered ${res.status}).`);
}
