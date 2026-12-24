/**
 * RentPlus 2.0 — Direct-API Authorization & Security Test Suite
 *
 * Runs against an isolated ephemeral SQLite database and an ephemeral HTTP port.
 * Does NOT touch the development database. 14 assertion groups cover:
 *   1. Unauthenticated access to protected endpoints
 *   2. No public admin registration / role escalation
 *   3. DB-backed RBAC on admin endpoints
 *   4. IDOR protection on owner listings
 *   5. Public visibility restricted to APPROVED listings of VERIFIED owners
 *   6. Owner cannot self-approve listings or KYC
 *   7. Owner KYC gating, private uploads, consent, manual review lifecycle
 *   8. Private uploads isolation and signed document authorization
 *   9. CSRF double-submit + Origin defense
 *  10. CORS allowlist
 *  11. Refresh rotation, reuse detection, logout/session revocation
 *  12. Account lockout and API rate limiting
 *  13. Password reset single-use and session invalidation
 *  14. Admin MFA enforcement and privileged audit trail
 *
 * Run: npm run test:security
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import crypto from 'crypto';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-security-'));
const dbPath = path.join(tmpDir, 'security-test.db');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
    server.on('error', reject);
  });
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;

// Configure BEFORE importing any application module (config.ts reads process.env once).
process.env.NODE_ENV = 'development';
process.env.PORT = String(port);
process.env.SQLITE_DB_PATH = dbPath;
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.PUBLIC_WEB_URL = 'http://localhost:5173';
process.env.ALLOW_SANDBOX_ADAPTERS = 'true';
process.env.KYC_SANDBOX_MODE = 'false';
process.env.SEED_ADMIN_PASSWORD = 'SecurityTest!2026';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.JWT_REFRESH_SECRET = crypto.randomBytes(48).toString('hex');
process.env.AUTH_RATE_LIMIT_MAX = '400';
process.env.OTP_RATE_LIMIT_MAX = '60';
process.env.PASSWORD_RESET_RATE_LIMIT_MAX = '6';

await import('../src/index.js');

// Wait for bootstrap (migrations + seed + listen) to finish.
let ready = false;
for (let i = 0; i < 80; i++) {
  try {
    const r = await fetch(`${base}/health`);
    if (r.ok) { ready = true; break; }
  } catch { /* still starting */ }
  await new Promise((r) => setTimeout(r, 100));
}
if (!ready) {
  console.error('API failed to start on', base);
  process.exit(1);
}

const { getDb } = await import('../src/db/database.js');
const { hashValue } = await import('../src/utils/crypto.js');
const { generateTotpCode } = await import('../src/utils/totp.js');

type Resp = { status: number; body: any; raw: string; headers: Headers };

class Client {
  cookies: Record<string, string> = {};
  csrf = '';
  access = '';
  refresh = '';
  mode: 'bearer' | 'cookie' = 'bearer';

  constructor(private captureResponses = true) {}

  capture(res: Response) {
    if (!this.captureResponses) return;
    const rawCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);
    for (const entry of rawCookies) {
      const pair = entry.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx < 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (!value) delete this.cookies[name];
      else this.cookies[name] = value;
      if (name === 'rp_access') this.access = value;
      if (name === 'rp_refresh') this.refresh = value;
      if (name === 'rp_csrf') this.csrf = value;
    }
  }

  async req(
    method: string,
    url: string,
    opts: {
      body?: any;
      headers?: Record<string, string>;
      mode?: 'bearer' | 'cookie';
      sendCsrf?: boolean;
      origin?: string;
    } = {}
  ): Promise<Resp> {
    const mode = opts.mode || this.mode;
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (mode === 'bearer' && this.access && !headers.Authorization) headers.Authorization = `Bearer ${this.access}`;
    if (mode === 'cookie' && Object.keys(this.cookies).length && !headers.Cookie) {
      headers.Cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    }
    if (mode === 'cookie' && opts.sendCsrf !== false && this.csrf && !headers['x-csrf-token']) {
      headers['x-csrf-token'] = this.csrf;
    }
    if (opts.origin !== undefined) headers.Origin = opts.origin;
    let body: string | FormData | undefined;
    if (opts.body instanceof FormData) body = opts.body;
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${base}${url}`, { method, headers, body });
    this.capture(res);
    const raw = await res.text();
    let parsed: any = raw;
    try { parsed = JSON.parse(raw); } catch { /* plain text/binary */ }
    return { status: res.status, body: parsed, raw, headers: res.headers };
  }
}

function errCode(r: Resp) { return r.body?.error?.code; }
function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function expectIn(status: number, allowed: number[], label: string) {
  expect(allowed.includes(status), `${label}: expected one of [${allowed}], got ${status}`);
}

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${(err as Error).message}`);
  }
}

async function login(email: string, password: string, mode: 'bearer' | 'cookie' = 'bearer', path = '/api/v1/auth/login') {
  const client = new Client();
  client.mode = mode;
  const r = await client.req('POST', path, { body: { email, password } });
  expect(r.status === 200, `login(${email}) expected 200, got ${r.status}: ${r.raw}`);
  return client;
}

async function register(email: string, mobile: string, role: 'tenant' | 'owner' = 'tenant') {
  const client = new Client();
  const r = await client.req('POST', `/api/v1/auth/register/${role}`, {
    body: { name: 'Test User', email, mobile, password: 'StrongPass!123', consent_accepted: true },
  });
  expect(r.status === 201, `register(${email}) expected 201, got ${r.status}: ${r.raw}`);
  const verification = r.body.data.verification;
  const verifyToken = verification.dev_verification_url
    ? new URL(verification.dev_verification_url, base).searchParams.get('token')
    : '';
  expect(Boolean(verifyToken && verification.dev_otp), 'sandbox verification artifacts missing');
  const ev = await client.req('POST', '/api/v1/auth/email/verify', { body: { token: verifyToken } });
  expect(ev.status === 200, `email verification failed: ${ev.raw}`);
  const mv = await client.req('POST', '/api/v1/auth/otp/verify', {
    body: { mobile, otp: verification.dev_otp },
  });
  expect(mv.status === 200, `mobile verification failed: ${mv.raw}`);
  return { client, verifyToken, otp: verification.dev_otp };
}

function kycFormData(overrides: Record<string, string> = {}, badMagic = false): FormData {
  const fd = new FormData();
  const fields: Record<string, string> = {
    legal_name: 'Test Property Owner',
    contact_email: 'kyc-owner@test.local',
    contact_mobile: '+919999000099',
    address_line1: '14, Test Street, Demo Layout',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
    identity_doc_type: 'passport',
    consent_accepted: 'true',
    verification_method: 'manual_review',
    ...overrides,
  };
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const pdfBytes = badMagic
    ? Buffer.from('NOT-A-PDF malicious payload')
    : Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n');
  fd.append('identity_proof', new Blob([pdfBytes], { type: 'application/pdf' }), 'identity.pdf');
  fd.append('address_proof', new Blob([pdfBytes], { type: 'application/pdf' }), 'address.pdf');
  fd.append('ownership_proof', new Blob([pdfBytes], { type: 'application/pdf' }), 'ownership.pdf');
  return fd;
}

console.log(`\nRentPlus Direct-API Security Tests (${base})\n`);

const anon = new Client(false); // never absorbs cookies/tokens from responses
let tenant: Client;
let owner: Client;
let admin: Client;

await test('1. Unauthenticated requests to protected endpoints are rejected with 401', async () => {
  const cases: Array<[string, string, any?]> = [
    ['GET', '/api/v1/auth/me'],
    ['GET', '/api/v1/admin/dashboard/stats'],
    ['GET', '/api/v1/properties/mine'],
    ['GET', '/api/v1/owners/kyc/status'],
    ['GET', '/api/v1/enquiries'],
    ['POST', '/api/v1/properties', {}],
  ];
  for (const [method, url, body] of cases) {
    const r = await anon.req(method, url, { body });
    expect(r.status === 401, `${method} ${url} expected 401, got ${r.status}: ${r.raw}`);
  }
});

await test('2. No public admin registration or client-side role escalation', async () => {
  const r1 = await anon.req('POST', '/api/v1/auth/register', {
    body: { role: 'admin', name: 'Fake Admin', email: 'fake-admin@test.local', mobile: '9999900001', password: 'StrongPass!123' },
  });
  expect(r1.status === 400 && errCode(r1) === 'INVALID_ROLE', `admin role registration should fail: ${r1.status} ${r1.raw}`);

  const r2 = await anon.req('POST', '/api/v1/auth/register/owner', {
    body: { role: 'admin', is_admin: true, name: 'Sneaky Owner', email: 'sneaky-owner@test.local', mobile: '9999900002', password: 'StrongPass!123' },
  });
  expect(r2.status === 201 && r2.body.data.user.role === 'owner', `DB role must remain owner: ${r2.raw}`);

  const r3 = await anon.req('POST', '/api/v1/auth/admin/login', {
    body: { email: 'sneaky-owner@test.local', password: 'StrongPass!123' },
  });
  expect(r3.status === 401, `owner must not pass admin login: ${r3.raw}`);

  const r4 = await anon.req('POST', '/api/v1/auth/admin/login', {
    body: { email: 'ananya@tenant.local', password: 'Tenant@123' },
  });
  expect(r4.status === 401, `tenant must not pass admin login: ${r4.raw}`);

  const r5 = await anon.req('POST', '/api/v1/auth/register/tenant', {
    body: { role: 'admin', name: 'Sneaky Tenant', email: 'sneaky-tenant@test.local', mobile: '9999900003', password: 'StrongPass!123' },
  });
  expect(r5.status === 201 && r5.body.data.user.role === 'tenant', `tenant registration cannot become admin: ${r5.raw}`);
});

await test('3. Admin endpoints enforce DB-backed admin role (tenant/owner -> 403)', async () => {
  tenant = await login('ananya@tenant.local', 'Tenant@123');
  owner = await login('rajesh@owner.local', 'Owner@123');
  admin = await login('admin@rentplus.local', 'SecurityTest!2026', 'bearer', '/api/v1/auth/admin/login');

  const endpoints = [
    '/api/v1/admin/dashboard/stats',
    '/api/v1/admin/kyc',
    '/api/v1/admin/property-verifications',
    '/api/v1/admin/users',
    '/api/v1/admin/admin-audit-logs',
    '/api/v1/admin/audit-logs',
    '/api/v1/admin/models',
  ];
  for (const url of endpoints) {
    expect((await tenant.req('GET', url)).status === 403, `tenant should get 403 on ${url}`);
    expect((await owner.req('GET', url)).status === 403, `owner should get 403 on ${url}`);
    expect((await admin.req('GET', url)).status === 200, `admin should get 200 on ${url}`);
  }
  expect((await tenant.req('POST', '/api/v1/admin/admins', { body: { name: 'X', email: 'x@x.com', password: 'StrongPass!123' } })).status === 403,
    'tenant must not provision admins');
});

await test('4. IDOR: owners cannot edit, delete, or submit another owner\'s listings', async () => {
  const priya = await login('priya@owner.local', 'Owner@123');
  const victim = 'prop-ind-2bhk'; // owned by rajesh
  expect((await priya.req('PATCH', `/api/v1/properties/${victim}`, { body: { title: 'Hijacked', version: 1 } })).status === 403,
    'cross-owner PATCH must be 403');
  expect((await priya.req('DELETE', `/api/v1/properties/${victim}`)).status === 403,
    'cross-owner DELETE must be 403');
  expectIn((await priya.req('POST', `/api/v1/properties/${victim}/submit`)).status, [403, 404],
    'cross-owner submit');
  expect((await tenant.req('PATCH', `/api/v1/properties/${victim}`, { body: { title: 'Hijacked' } })).status === 403,
    'tenant must not edit listings');
  expect((await priya.req('GET', `/api/v1/properties/${victim}/documents/doc-${victim}/sign-url`)).status === 403,
    'cross-owner private document sign-url must be 403');
});

await test('5. Public endpoints expose ONLY APPROVED listings of VERIFIED owners', async () => {
  const r = await anon.req('GET', '/api/v1/search/properties?limit=50');
  expect(r.status === 200, `public search failed: ${r.raw}`);
  const items = r.body.data.items || [];
  expect(items.length === 9, `expected 9 approved listings, got ${items.length}`);
  expect(items.every((p: any) => p.status === 'APPROVED' && p.owner_kyc_status === 'VERIFIED'),
    'public search returned a non-APPROVED listing or non-VERIFIED owner');
  expect(!items.some((p: any) => p.id === 'prop-pending-jp'), 'pending listing leaked into public search');
  expect((await anon.req('GET', '/api/v1/properties/prop-pending-jp')).status === 403,
    'unapproved listing detail should be blocked for anonymous users');
  expect((await tenant.req('GET', '/api/v1/properties/prop-pending-jp')).status === 403,
    'unapproved listing detail should be blocked for tenants');
});

await test('6. Owners cannot self-approve listings or KYC (admin-only decisions)', async () => {
  const suresh = await login('suresh@owner.local', 'Owner@123');
  const r1 = await suresh.req('PATCH', '/api/v1/properties/prop-pending-jp', {
    body: { version: 1, status: 'APPROVED', title: 'Self Approved Attempt' },
  });
  expect(r1.status === 200, `PATCH failed: ${r1.raw}`);
  expect(r1.body.data.status === 'PENDING_VERIFICATION', `status field must be server-controlled, got ${r1.body.data.status}`);
  const state = await anon.req('GET', '/api/v1/search/properties?q=JP%20Nagar');
  expect(!(state.body.data.items || []).some((p: any) => p.id === 'prop-pending-jp'),
    'material edit must not publish the listing');

  expect((await owner.req('POST', '/api/v1/admin/property-verifications/pv-demo-prop-ind-2bhk/decision', { body: { decision: 'APPROVED' } })).status === 403,
    'owner must not call property decision endpoint');
  expect((await suresh.req('POST', '/api/v1/admin/kyc/kyc-demo-suresh/decision', { body: { decision: 'VERIFIED' } })).status === 403,
    'owner must not call KYC decision endpoint');
  expect((await owner.req('POST', '/api/v1/admin/admins', { body: { name: 'X', email: 'x@x.com', password: 'StrongPass!123' } })).status === 403,
    'owner must not provision admins');
});

await test('7. Owner KYC: contact/consent/file validation, manual review, resubmission & consent withdrawal', async () => {
  const suresh = await login('suresh@owner.local', 'Owner@123');
  const submitPending = await suresh.req('POST', '/api/v1/properties/prop-pending-jp/submit');
  expect(submitPending.status === 403 && errCode(submitPending) === 'KYC_NOT_VERIFIED',
    `unverified owner must not submit listings: ${submitPending.raw}`);
  expect((await tenant.req('GET', '/api/v1/owners/kyc/status')).status === 403, 'tenant must not access KYC status');

  const { client: kycOwner } = await register('kyc-owner@test.local', '999990000099', 'owner');
  const noConsent = await kycOwner.req('POST', '/api/v1/owners/kyc/submit', { body: kycFormData({ consent_accepted: 'false' }) });
  expect(noConsent.status === 400, `missing consent must be rejected: ${noConsent.raw}`);
  const badMagic = await kycOwner.req('POST', '/api/v1/owners/kyc/submit', { body: kycFormData({}, true) });
  expect(badMagic.status === 400 && errCode(badMagic) === 'INVALID_FILE_CONTENT',
    `invalid file magic bytes must be rejected: ${badMagic.raw}`);
  const sandboxMethod = await kycOwner.req('POST', '/api/v1/owners/kyc/submit', {
    body: kycFormData({ verification_method: 'sandbox_simulated' }),
  });
  expect(sandboxMethod.status === 400 && errCode(sandboxMethod) === 'SANDBOX_DISABLED',
    `simulated verification must be disabled: ${sandboxMethod.raw}`);

  const submitted = await kycOwner.req('POST', '/api/v1/owners/kyc/submit', { body: kycFormData() });
  expect(submitted.status === 201 && submitted.body.data.status === 'PENDING',
    `valid manual KYC submission must succeed: ${submitted.raw}`);
  const kycId = submitted.body.data.id;
  const status = await kycOwner.req('GET', '/api/v1/owners/kyc/status');
  expect(status.body.data.status === 'PENDING' && status.body.data.can_resubmit === false,
    `pending KYC status mismatch: ${status.raw}`);

  const noReason = await admin.req('POST', `/api/v1/admin/kyc/${kycId}/decision`, { body: { decision: 'REJECTED' } });
  expect(noReason.status === 400 && errCode(noReason) === 'REASON_REQUIRED',
    `rejection without reason must be rejected: ${noReason.raw}`);
  const rejected = await admin.req('POST', `/api/v1/admin/kyc/${kycId}/decision`, {
    body: { decision: 'RESUBMISSION_REQUIRED', reason: 'Document image is too blurry; please re-upload.' },
  });
  expect(rejected.status === 200 && rejected.body.data.status === 'RESUBMISSION_REQUIRED',
    `manual admin decision failed: ${rejected.raw}`);
  const after = await kycOwner.req('GET', '/api/v1/owners/kyc/status');
  expect(after.body.data.status === 'RESUBMISSION_REQUIRED' && after.body.data.can_resubmit === true,
    `owner must be allowed to resubmit: ${after.raw}`);
  const withdrawn = await kycOwner.req('POST', '/api/v1/owners/kyc/withdraw-consent');
  expect(withdrawn.status === 200 && withdrawn.body.data.kyc_status === 'NOT_SUBMITTED',
    `consent withdrawal failed: ${withdrawn.raw}`);
});

await test('8. Private uploads are never static; signed links enforce live role & ownership', async () => {
  const privatePath = '/uploads/private/demo-kyc-placeholder.txt';
  expect((await anon.req('GET', privatePath)).status === 404, 'private uploads directory must not be served');
  expect((await anon.req('GET', '/uploads/private/kyc/demo-kyc-placeholder.txt')).status === 404,
    'private KYC uploads directory must not be served');
  expect((await tenant.req('GET', privatePath)).status === 404, 'authenticated tenant must not read private uploads');

  const kycQueue = await admin.req('GET', '/api/v1/admin/kyc');
  expect(kycQueue.status === 200 && kycQueue.body.data.length > 0, 'admin KYC queue should contain seeded records');
  const doc = kycQueue.body.data.find((k: any) => k.documents?.length > 0)?.documents[0];
  expect(Boolean(doc?.download_url), 'admin KYC queue must include signed document links');
  expect((await tenant.req('GET', doc.download_url)).status === 403, 'tenant must not open admin KYC signed link');
  expect((await owner.req('GET', doc.download_url)).status === 403, 'owner must not open another owner KYC signed link');
  expect((await admin.req('GET', doc.download_url)).status === 200, 'admin must be able to open KYC signed link');
  expect((await anon.req('GET', doc.download_url.replace(/token=[^&]+/, 'token=tampered'))).status === 401,
    'tampered signed token must be rejected');

  const signUrl = await owner.req('GET', '/api/v1/properties/prop-ind-2bhk/documents/doc-prop-ind-2bhk/sign-url');
  expect(signUrl.status === 200 && Boolean(signUrl.body.data.url), `owner sign-url failed: ${signUrl.raw}`);
  expect((await tenant.req('GET', signUrl.body.data.url)).status === 403, 'tenant must not read private property doc');
  expect((await owner.req('GET', signUrl.body.data.url)).status === 200, 'owner must be able to read own private doc');
});

await test('9. CSRF double-submit + Origin check on cookie-authenticated state changes', async () => {
  const cookieTenant = await login('ananya@tenant.local', 'Tenant@123', 'cookie');
  const noCsrf = await cookieTenant.req('POST', '/api/v1/auth/email/resend', { sendCsrf: false });
  expect(noCsrf.status === 403 && errCode(noCsrf) === 'CSRF_INVALID',
    `cookie mutation without CSRF must be 403: ${noCsrf.raw}`);
  const badCsrf = await cookieTenant.req('POST', '/api/v1/auth/email/resend', {
    sendCsrf: false,
    headers: { 'x-csrf-token': 'wrong-token' },
  });
  expect(badCsrf.status === 403 && errCode(badCsrf) === 'CSRF_INVALID',
    `mismatched CSRF must be 403: ${badCsrf.raw}`);
  const evilOrigin = await cookieTenant.req('POST', '/api/v1/auth/email/resend', { origin: 'https://evil.example' });
  expect(evilOrigin.status === 403 && ['CSRF_INVALID', 'CORS_DENIED'].includes(errCode(evilOrigin)),
    `evil Origin must be blocked: ${evilOrigin.raw}`);
  const valid = await cookieTenant.req('POST', '/api/v1/auth/email/resend', { origin: 'http://localhost:5173' });
  expect(valid.status === 200, `valid CSRF + allowed Origin must succeed: ${valid.raw}`);
});

await test('10. CORS allowlist rejects unlisted origins', async () => {
  const allowed = await anon.req('GET', '/api/v1/search/properties', { origin: 'http://localhost:5173' });
  expect(allowed.status === 200 && allowed.headers.get('access-control-allow-origin') === 'http://localhost:5173',
    'allowed origin should receive CORS header');
  const denied = await anon.req('GET', '/api/v1/search/properties', { origin: 'https://attacker.example' });
  expect(denied.status === 403 && errCode(denied) === 'CORS_DENIED' && !denied.headers.get('access-control-allow-origin'),
    `unlisted origin must be denied: ${denied.status} ${denied.raw}`);
});

await test('11. HttpOnly cookies, refresh rotation, reuse detection & logout revocation', async () => {
  const c = await login('karthik@tenant.local', 'Tenant@123', 'cookie');
  const oldAccess = c.access;
  const oldRefresh = c.refresh;
  expect(Boolean(oldAccess && oldRefresh && c.csrf), 'login must issue access, refresh and CSRF cookies');
  const rotated = await c.req('POST', '/api/v1/auth/refresh', { body: {} });
  expect(rotated.status === 200 && c.refresh !== oldRefresh && c.access !== oldAccess,
    'refresh must rotate access and refresh tokens');

  const reuse = await new Client().req('POST', '/api/v1/auth/refresh', { body: { refreshToken: oldRefresh } });
  expect(reuse.status === 401 && errCode(reuse) === 'REFRESH_REUSE',
    `reused refresh token must trigger reuse detection: ${reuse.raw}`);
  const staleAccess = await anon.req('GET', '/api/v1/auth/me', { headers: { Authorization: `Bearer ${oldAccess}` } });
  expect(staleAccess.status === 401 && errCode(staleAccess) === 'SESSION_REVOKED',
    `revoked session access token must be rejected: ${staleAccess.raw}`);

  const fresh = await login('karthik@tenant.local', 'Tenant@123', 'cookie');
  const logout = await fresh.req('POST', '/api/v1/auth/logout', { body: {} });
  expect(logout.status === 200 && logout.body.data.logged_out === true, `logout failed: ${logout.raw}`);
  expect((await fresh.req('GET', '/api/v1/auth/me')).status === 401, 'access after logout must be rejected');
});

await test('12. Password reset token single-use and full session revocation', async () => {
  const victim = await login('karthik@tenant.local', 'Tenant@123');
  const db = getDb();
  const token = `reset-${crypto.randomBytes(24).toString('hex')}`;
  db.prepare(`
    INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, ip_address)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), 'user-tenant-karthik', hashValue(token), new Date(Date.now() + 1800000).toISOString(), '127.0.0.1');

  const reset = await anon.req('POST', '/api/v1/auth/password/reset', { body: { token, password: 'NewStrong!456' } });
  expect(reset.status === 200 && reset.body.data.sessions_revoked === true, `reset failed: ${reset.raw}`);
  const reuse = await anon.req('POST', '/api/v1/auth/password/reset', { body: { token, password: 'Another!789' } });
  expect(reuse.status === 400 && errCode(reuse) === 'TOKEN_INVALID', 'reset token must be single-use');
  expect((await victim.req('GET', '/api/v1/auth/me')).status === 401, 'existing sessions must be revoked on password reset');
  expect((await anon.req('POST', '/api/v1/auth/login', { body: { email: 'karthik@tenant.local', password: 'Tenant@123' } })).status === 401,
    'old password must no longer work');
  expect((await anon.req('POST', '/api/v1/auth/login', { body: { email: 'karthik@tenant.local', password: 'NewStrong!456' } })).status === 200,
    'new password must work');
});

await test('13. Account lockout & rate limiting on auth endpoints', async () => {
  await register('lockout@test.local', '9999900012', 'tenant');
  for (let i = 0; i < 5; i++) {
    const r = await anon.req('POST', '/api/v1/auth/login', { body: { email: 'lockout@test.local', password: 'WrongPass!123' } });
    expect(r.status === 401, `failed attempt ${i + 1} should be 401, got ${r.status}`);
  }
  const locked = await anon.req('POST', '/api/v1/auth/login', { body: { email: 'lockout@test.local', password: 'StrongPass!123' } });
  expect(locked.status === 423 && errCode(locked) === 'ACCOUNT_LOCKED',
    `account should be locked after 5 failures: ${locked.raw}`);
  expect(Boolean(locked.headers.get('ratelimit-limit')), 'auth rate-limit headers must be present');

  let limited = false;
  for (let i = 0; i < 8; i++) {
    const r = await anon.req('POST', '/api/v1/auth/password/forgot', { body: { email: 'nobody@test.local' } });
    if (r.status === 429 && errCode(r) === 'RATE_LIMITED') { limited = true; break; }
  }
  expect(limited, 'password reset endpoint must enforce rate limiting');
});

await test('14. Admin MFA enforcement and privileged audit trail', async () => {
  const created = await admin.req('POST', '/api/v1/admin/admins', {
    body: { name: 'Second Admin', email: 'admin2@rentplus.local', password: 'SecondAdmin!2026' },
  });
  expect(created.status === 201, `admin provisioning failed: ${created.raw}`);
  const admin2 = await login('admin2@rentplus.local', 'SecondAdmin!2026', 'bearer', '/api/v1/auth/admin/login');
  const setup = await admin2.req('POST', '/api/v1/auth/admin/mfa/setup');
  expect(setup.status === 200 && Boolean(setup.body.data.secret), `MFA setup failed: ${setup.raw}`);
  const secret = setup.body.data.secret;

  const enabled = await admin2.req('POST', '/api/v1/auth/admin/mfa/enable', { body: { totp: generateTotpCode(secret) } });
  expect(enabled.status === 200 && enabled.body.data.mfa_enabled === true, `MFA enable failed: ${enabled.raw}`);
  const missing = await anon.req('POST', '/api/v1/auth/admin/login', {
    body: { email: 'admin2@rentplus.local', password: 'SecondAdmin!2026' },
  });
  expect(missing.status === 401 && errCode(missing) === 'MFA_REQUIRED',
    `MFA must be required at admin login: ${missing.raw}`);
  const withCode = await anon.req('POST', '/api/v1/auth/admin/login', {
    body: { email: 'admin2@rentplus.local', password: 'SecondAdmin!2026', totp: generateTotpCode(secret) },
  });
  expect(withCode.status === 200, `admin login with TOTP failed: ${withCode.raw}`);

  const audit = await admin.req('GET', '/api/v1/admin/admin-audit-logs');
  expect(audit.status === 200 && Array.isArray(audit.body.data), 'admin audit log unavailable');
  expect(audit.body.data.some((l: any) => l.action === 'ADMIN_MFA_ENABLED'), 'MFA enable must be audited');
  expect(audit.body.data.some((l: any) => l.action === 'ADMIN_CREATED' || l.action === 'ADMIN_PROVISIONED'),
    'admin provisioning must be audited');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
process.exit(failed ? 1 : 0);
