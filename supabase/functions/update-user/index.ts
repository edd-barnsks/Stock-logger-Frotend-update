import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' });
  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return reply(401, { error: 'Please sign in again.' });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) return reply(401, { error: 'Please sign in again.' });
    const { data: caller, error: callerError } = await admin.from('profiles')
      .select('role, active').eq('id', auth.user.id).single();
    if (callerError || caller?.role !== 'admin' || caller.active !== true) {
      return reply(403, { error: 'Only active administrators can edit users.' });
    }

    let input;
    try { input = await request.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(400, { error: 'Invalid request.' });
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const userId = text(input.userId).toLowerCase();
    const email = text(input.email).toLowerCase();
    const username = text(input.username);
    const firstName = text(input.firstName);
    const lastName = text(input.lastName);
    const { role, active } = input;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120 ||
        username.length < 3 || username.length > 40 || !firstName || firstName.length > 60 ||
        !lastName || lastName.length > 60 || !['admin', 'employee'].includes(role) || typeof active !== 'boolean') {
      return reply(400, { error: 'Provide a valid user ID, email, names, username (3–40 characters), role and account status.' });
    }
    if (userId === auth.user.id.toLowerCase() && (!active || role !== 'admin')) {
      return reply(403, { error: 'You cannot deactivate your own account or remove your own admin role.' });
    }
    const { data: target, error: targetError } = await admin.from('profiles').select('id').eq('id', userId).maybeSingle();
    if (targetError) return reply(500, { error: 'Unable to check the user profile.' });
    if (!target) return reply(404, { error: 'The user profile no longer exists.' });
    const { data: matches, error: lookupError } = await admin.from('profiles').select('id')
      .ilike('username', username.replace(/[\\%_]/g, '\\$&')).neq('id', userId).limit(1);
    if (lookupError) return reply(500, { error: 'Unable to check the username.' });
    if (matches?.length) return reply(409, { error: 'That username is already in use.' });
    const { data: current, error: currentError } = await admin.auth.admin.getUserById(userId);
    if (currentError || !current.user) return reply(404, { error: 'Unable to find the matching authentication account.' });

    // Recheck the caller before privileged writes. The service key is never sent to the browser.
    const { data: latestCaller, error: latestError } = await admin.from('profiles')
      .select('role, active').eq('id', auth.user.id).single();
    if (latestError || latestCaller?.role !== 'admin' || latestCaller.active !== true) {
      return reply(403, { error: 'Only active administrators can edit users.' });
    }
    const emailChanged = current.user.email?.toLowerCase() !== email;
    if (emailChanged) {
      // An administrator explicitly assigns a new sign-in email; no password change.
      const { data: changed, error: changeError } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
      if (changeError) return reply(400, { error: changeError.message || 'Unable to update the sign-in email.' });
      if (changed.user?.email?.toLowerCase() !== email) {
        return reply(500, { error: 'The sign-in email change was not confirmed. Check Authentication → Users before retrying.' });
      }
    }
    const { data: profile, error: profileError } = await admin.from('profiles').update({
      email, username, first_name: firstName, last_name: lastName, role, active,
    }).eq('id', userId).select('id, email, username, first_name, last_name, role, active').single();
    if (profileError || !profile || profile.id !== userId || profile.email !== email ||
        profile.username !== username || profile.first_name !== firstName || profile.last_name !== lastName ||
        profile.role !== role || profile.active !== active) {
      console.error('Profile update not confirmed', profileError?.code);
      return reply(500, { error: 'The sign-in email is set to the requested address, but saving the profile was not confirmed. Retry the same changes to synchronize the profile, or check Supabase Authentication and profiles.' });
    }
    // Re-read Auth so a mismatched concurrent edit does not report success.
    const { data: verified, error: verifyError } = await admin.auth.admin.getUserById(userId);
    if (verifyError || verified.user?.email?.toLowerCase() !== email) {
      return reply(409, { error: 'Profile saved, but the sign-in email could not be verified. Check both records before retrying.' });
    }
    return reply(200, { updated: true, user: profile });
  } catch {
    return reply(500, { error: 'Unable to confirm the user update. Check both records before retrying.' });
  }
});
