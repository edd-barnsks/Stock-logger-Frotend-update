const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const adminId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const source = readFileSync('supabase/functions/update-user/index.ts', 'utf8');
const { outputText, diagnostics } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, reportDiagnostics: true });
assert.equal(diagnostics.length, 0);
function harness(opts = {}) {
  let handler;
  let authEmail = opts.authEmail ?? 'old@example.com';
  const calls = { auth: [], profiles: [] };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: opts.invalidToken ? null : { id: adminId } }, error: null }),
      admin: {
        getUserById: async (id) => ({ data: { user: opts.missingAuth ? null : { id, email: authEmail } }, error: null }),
        updateUserById: async (id, body) => {
          calls.auth.push({ id, ...body });
          if (opts.duplicateEmail) return { data: { user: null }, error: { message: 'Email already registered' } };
          authEmail = body.email;
          return { data: { user: { id, email: authEmail } }, error: null };
        },
      },
    },
    from: () => ({
      select: () => ({
        eq: (_col, id) => ({
          single: async () => ({ data: opts.caller ?? { role: 'admin', active: true }, error: null }),
          maybeSingle: async () => ({ data: opts.missingProfile ? null : { id }, error: null }),
        }),
        ilike: () => ({ neq: () => ({ limit: async () => ({ data: opts.duplicateUsername ? [{ id: 'other' }] : [], error: null }) }) }),
      }),
      update: (body) => {
        calls.profiles.push(body);
        return { eq: (_col, id) => ({ select: () => ({ single: async () => ({
          data: opts.profileError ? null : { id, ...body, ...(opts.wrongProfile ? { email: 'old@example.com' } : {}) },
          error: opts.profileError ? { code: 'test-error' } : null,
        }) }) }) };
      },
    }),
  };
  vm.runInNewContext(outputText, { exports: {}, Request, Response, console: { error() {} }, require: () => ({ createClient: () => client }), Deno: { env: { get: () => 'test' }, serve: (fn) => { handler = fn; } } });
  const body = { userId, email: 'new@example.com', username: 'cashier1', firstName: 'Test', lastName: 'User', role: 'employee', active: true };
  return { calls, run: (overrides = {}, headers = { Authorization: 'Bearer test-token' }) => handler(new Request('https://example.com/update-user', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ ...body, ...overrides }) })) };
}
test('update-user changes authentication email and profile without changing password', async () => {
  const h = harness(); const r = await h.run({ email: ' NEW@Example.com ' });
  assert.equal(r.status, 200); assert.equal(h.calls.auth[0].email, 'new@example.com');
  assert.equal(h.calls.auth[0].email_confirm, true); assert.equal('password' in h.calls.auth[0], false);
  assert.equal(h.calls.profiles[0].email, 'new@example.com'); assert.equal((await r.json()).updated, true);
});
test('update-user keeps Auth unchanged for ordinary edits or profile repair', async () => {
  const h = harness({ authEmail: 'new@example.com' });
  assert.equal((await h.run({ active: false })).status, 200); assert.equal(h.calls.auth.length, 0); assert.equal(h.calls.profiles[0].active, false);
});
test('update-user rejects missing and invalid tokens', async () => {
  for (const invalidToken of [false, true]) { const h = harness({ invalidToken }); assert.equal((await h.run({}, invalidToken ? undefined : {})).status, 401); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0); }
});
test('update-user rejects cashier and inactive admin', async () => {
  for (const caller of [{ role: 'employee', active: true }, { role: 'admin', active: false }]) { const h = harness({ caller }); assert.equal((await h.run()).status, 403); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0); }
});
test('update-user blocks self demotion and deactivation', async () => {
  for (const input of [{ role: 'employee', active: true }, { role: 'admin', active: false }]) { const h = harness(); assert.equal((await h.run({ userId: adminId, ...input })).status, 403); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0); }
});
test('update-user rejects malformed values and duplicate usernames', async () => {
  for (const input of [{ email: 'invalid' }, { role: 'owner' }, { active: 'false' }, { userId: 'bad' }]) { const h = harness(); assert.equal((await h.run(input)).status, 400); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0); }
  const h = harness({ duplicateUsername: true }); assert.equal((await h.run()).status, 409); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0);
});
test('update-user does not change profile if Auth rejects duplicate email', async () => {
  const h = harness({ duplicateEmail: true }); assert.equal((await h.run()).status, 400); assert.equal(h.calls.profiles.length, 0);
});
test('update-user reports partial failure or mismatched profile rather than success', async () => {
  for (const opts of [{ profileError: true }, { wrongProfile: true }]) { const h = harness(opts); const r = await h.run(); assert.equal(r.status, 500); assert.match((await r.json()).error, /profile was not confirmed/); }
});
test('update-user rejects missing profile or Auth account before writes', async () => {
  for (const opts of [{ missingProfile: true }, { missingAuth: true }]) { const h = harness(opts); assert.equal((await h.run()).status, 404); assert.equal(h.calls.auth.length + h.calls.profiles.length, 0); }
});
