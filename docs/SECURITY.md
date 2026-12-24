# RentPlus 2.0 — Security Architecture & Operations Guide

## 1. Scope and Threat Model

RentPlus connects tenants directly with property owners and stores sensitive identity/ownership documents. The following threats are explicitly addressed:

| Threat | Control |
|---|---|
| Privilege escalation via client-supplied `role`/`is_admin` | Registration handlers bind only `tenant` or `owner`; role is read from the live DB `users` row on every request (`requireRole`, `authenticate`). Legacy `/auth/register` rejects `role=admin` with `400 INVALID_ROLE`. |
| Public admin signup / hardcoded admin password | No admin registration route. `/auth/admin/login` requires an existing DB admin. `SEED_ADMIN_PASSWORD` is optional; otherwise a random password is generated once at seed time and printed to the console. No admin credentials exist in frontend source. |
| Credential stuffing / brute force | bcrypt cost 12, 5 failed logins -> 15-minute lockout (`423 ACCOUNT_LOCKED`), sliding-window rate limits on auth/OTP/password-reset/upload/report endpoints with `RateLimit-*` headers. |
| Token theft / replay | 15-minute access JWT, 7-day refresh JWT; refresh tokens stored SHA-256-hashed in `refresh_tokens`, rotated on every `/auth/refresh`, entire token family revoked on reuse (`401 REFRESH_REUSE`). Tokens delivered in `HttpOnly`, `SameSite=Lax`, `Secure` (production) cookies. No tokens in `localStorage`. |
| CSRF | Double-submit CSRF cookie (`rp_csrf`) + `x-csrf-token` header on cookie-authenticated mutations, plus Origin allowlist check (`CSRF_INVALID` / `CORS_DENIED`). |
| Cross-Origin data theft | `CORS_ORIGIN` exact-origin allowlist; wildcard `*` is rejected when cookie auth is used. |
| IDOR on listings/documents | Every owner mutation checks `properties.owner_id === req.user.sub`; private document sign-url and download validate ownership and live DB role at read time. |
| Unapproved listings / unverified owners leaking publicly | Public search (`/search/properties`), localities, `/properties/:id`, and `/p/:publicToken` enforce `properties.status = 'APPROVED'` AND `owner_profiles.kyc_status = 'VERIFIED'`. |
| Owner self-approval | `/properties/:id/submit` only creates a `PENDING_VERIFICATION` record; `status` in owner PATCH payload is ignored. Admin decision endpoints are `requireRole('admin')` only and additionally require VERIFIED owner KYC + photo + document before `APPROVED`. |
| Fake KYC / government-identity misuse | Legacy eKYC endpoint returns `410 ENDPOINT_REPLACED`. `EKYC_PROVIDER=manual`, `KYC_SANDBOX_MODE=false` in local config; optional dev-only simulation is explicitly labelled and never available in production. Admin manually reviews private uploads and records canonical decisions with mandatory reasons. |
| Private document exposure | `apps/api/uploads/private` (including `kyc/`) is never statically served (`404` on `/uploads/private/*`). Downloads require short-lived HMAC-signed tokens with purpose (`private_doc` / `kyc_doc`), `Cache-Control: private, no-store`, `Content-Disposition: inline`, and live actor authorization. |
| Malicious uploads | MIME + extension allowlist (PDF/JPEG/PNG <= 8 MB), magic-byte content verification, UUID filenames, sanitized original names, SHA-256 checksums, upload rate limiting. |
| Weak secrets | `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` must each be >= 32 chars; production throws at startup otherwise. Dev uses a per-process random fallback. |
| Lack of accountability | Append-only `audit_logs` and `admin_audit_logs` capture KYC/property decisions, document views, admin provisioning, session revocations, MFA changes, and availability sweeps, with actor, IP, user-agent, and before/after snapshots. |

## 2. Canonical Status Enums

Non-destructive migration (`user_version = 2`) maps legacy lowercase values to canonical uppercase enums while retaining legacy values in SQLite `CHECK` constraints for old rows:

- **Owner KYC:** `NOT_SUBMITTED`, `PENDING`, `UNDER_REVIEW`, `VERIFIED`, `REJECTED`, `RESUBMISSION_REQUIRED`
- **Property:** `DRAFT`, `PENDING_VERIFICATION`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `SUSPENDED` (+ legacy `RENTED`, `UNPUBLISHED`)

## 3. Authentication & Session Flow

1. Tenant/Owner registers at `/auth/register/tenant` or `/auth/register/owner` with explicit consent. Registration issues a session and triggers email verification token + mobile OTP (sandbox adapters return `dev_verification_url` / `dev_otp` only when `ALLOW_SANDBOX_ADAPTERS=true` and `NODE_ENV !== 'production'`).
2. Password login at `/auth/login` (tenant/owner) or `/auth/admin/login` (admin). Admin MFA, once enabled, requires a valid 6-digit TOTP (`401 MFA_REQUIRED` otherwise).
3. Client stores **no tokens** in browser storage; `rp_access` / `rp_refresh` are HttpOnly cookies, `rp_csrf` is echoed as `x-csrf-token` by `apps/web/src/api/client.ts`.
4. `/auth/refresh` rotates both access and refresh tokens. Reusing an old refresh token revokes the entire family and invalidates associated access sessions.
5. `/auth/logout`, admin session revocation, and password reset all revoke live DB session state (`SESSION_REVOKED`).
6. Password reset tokens are SHA-256-hashed, single-use, 30-minute TTL, and revoke all sessions on success.

## 4. Owner KYC & Data Privacy

- **Required data:** legal name, contact email/mobile, address, identity document type, explicit DPDP-style consent, and private PDF/JPEG/PNG uploads for identity, address, and ownership/authorization proof.
- **Manual review:** Owner submits -> `PENDING`; admin sets `UNDER_REVIEW` / `VERIFIED` / `REJECTED` / `RESUBMISSION_REQUIRED` via `/admin/kyc/:id/decision`. Rejections require a >= 5-char reason, generate an owner notification, and permit resubmission with retained history.
- **Consent & retention:** `/owners/kyc/withdraw-consent` resets KYC to `NOT_SUBMITTED` and deletes private KYC documents. `KYC_DOCUMENT_RETENTION_DAYS` (default 365) governs document retention.
- **No real government checks:** No Aadhaar/PAN data should be used in the demo. Verification notices in API/UI state explicitly that verification is manual admin review only.

## 5. Environment Configuration

Copy `.env.example` to `.env`. Production requirements:

| Variable | Production guidance |
|---|---|
| `NODE_ENV` | `production` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Distinct random >= 32-char values (generate via `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `CORS_ORIGIN`, `PUBLIC_WEB_URL` | Exact HTTPS origins; never `*` |
| `COOKIE_SECURE` | Forced `true` in production |
| `COOKIE_SAMESITE` | `lax` (or `strict` if same-site only) |
| `ALLOW_SANDBOX_ADAPTERS` | `false` (also forced off in production) |
| `KYC_SANDBOX_MODE` | `false` (forced off in production) |
| `OTP_PROVIDER`, `EMAIL_PROVIDER`, `EKYC_PROVIDER` | Real providers or `manual` KYC; mock adapters are dev-only |
| `SEED_ADMIN_PASSWORD` | Strong unique password for first bootstrap, or unset to generate a random one; rotate with `npm run create-admin -- --reset` |
| `KYC_DOCUMENT_RETENTION_DAYS` | Retention policy in days (default `365`) |

## 6. Local Demo Accounts & Safe Testing

| Role | Email | Password |
|---|---|---|
| Tenant | `ananya@tenant.local` | `Tenant@123` |
| Owner (Verified) | `rajesh@owner.local`, `priya@owner.local` | `Owner@123` |
| Owner (Pending KYC) | `suresh@owner.local` | `Owner@123` |
| Admin | `admin@rentplus.local` | Generated at seed time; see API console or run `npm run create-admin -- --email admin@rentplus.local --reset` |

Run `npm run test:security` to execute the 14 direct-API authorization/security assertion groups against an isolated ephemeral SQLite database. See [SECURITY_TESTING_REPORT.md](./SECURITY_TESTING_REPORT.md).

## 7. Production Deployment Checklist

- [ ] Set distinct >= 32-char `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
- [ ] Set `NODE_ENV=production`, `COOKIE_SECURE=true`, exact `CORS_ORIGIN` / `PUBLIC_WEB_URL`, `ALLOW_SANDBOX_ADAPTERS=false`.
- [ ] Serve behind HTTPS/TLS; enable HSTS at the reverse proxy.
- [ ] Provision admin(s) with strong unique credentials via `npm run create-admin`, then enable TOTP MFA in the Admin Dashboard.
- [ ] Replace mock OTP/email adapters with real providers before public launch.
- [ ] Configure filesystem permissions/backups for `apps/api/data/rentplus.db` and `apps/api/uploads/private` (never expose `uploads/private` statically).
- [ ] Run `npm run build` and `npm run test:security` before release; monitor `admin_audit_logs` and `audit_logs`.
