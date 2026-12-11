export async function verifyAdministrator(request: Request): Promise<boolean> {
  const authorization = request.headers.get("authorization") || "";
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!/^Bearer [^\s]+$/i.test(authorization) || !url || !key) return false;
  try {
    const response = await fetch(new URL("/auth/v1/user", url), {
      headers: { authorization, apikey: key },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const user = await response.json();
    return Boolean(user.id && !user.is_anonymous && user.app_metadata?.portal_role === "admin");
  } catch {
    return false;
  }
}
