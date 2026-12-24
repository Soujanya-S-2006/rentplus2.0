# RentPlus 2.0 — Security Upgrade & Direct-API Testing Report

**Date:** 2026-12-24
**Stack preserved:** Express + TypeScript + `better-sqlite3` + Vite/React/Tailwind, SQLite file `apps/api/data/rentplus.db`
**Result:** `npm run test:security` -> **14 passed, 0 failed**; `npm run build` -> clean; local `dev:api` (`4000`) and `dev:web` (`5173`) healthy.

---

## 1. Phase 1 Audit — Findings & Remediation

The audit was completed **before** replacing code. Existing data and features (property categories, hostels/PGs/leases, tours, chat, comments, ratings, shortlists, QR, copilot, trust score, availability, admin queues) were preserved.

| # | Original vulnerability | Remediation |
|---|---|---|
| 1 | Single `/auth/register` accepted `role: 'admin'` | Dedicated `/auth/register/tenant` and `/auth/register/owner`; legacy route rejects `admin` with `400 INVALID_ROLE` |
| 2 | "Login as Admin" button + hardcoded `Admin@123` in frontend | Removed; `/admin/login` only; admin password never in source (generated at seed or `SEED_ADMIN_PASSWORD`) |
| 3 | Weak/plaintext-compatible password hashing & token handling | bcrypt cost 12, `isPasswordStrong`, short-lived access + rotating refresh JWTs, HttpOnly cookies |
| 4 | Tokens in `localStorage`, no CSRF protection | Cookie auth with `rp_csrf` double-submit + Origin validation; no tokens in browser storage |
| 5 | Client-trusted roles / missing DB RBAC | `authenticate` reads live `users` row; `requireRole('admin'|'owner'|'tenant')` on all protected routes |
| 6 | Public admin registration / provisioning | CLI `npm run create-admin` and admin-only `/admin/admins`; privileged audit log |
| 7 | Fake eKYC claiming instant verification | `/owners/me/identity-verification` -> `410 ENDPOINT_REPLACED`; canonical manual-review KYC flow |
| 8 | No upload validation; private uploads publicly served | `apps/api/uploads/private` blocked (`404`), MIME+extension+magic-byte checks, signed short-lived download links with live role/owner validation |
| 9 | Owners could self-approve / edit others' listings | `status` server-controlled, ownership checks on PATCH/DELETE/submit/docs, admin-only decisions |
| 10 | Unapproved/unverified listings visible publicly | All public read paths enforce `properties.status='APPROVED'` AND `owner_profiles.kyc_status='VERIFIED'` |
| 11 | No rate limiting, lockout, or CORS allowlist | Express rate limiters + 5-attempt lockout + exact `CORS_ORIGIN` allowlist |
| 12 | No secrets validation or audit trail | Production rejects < 32-char JWT secrets; `audit_logs` + `admin_audit_logs` |
| 13 | No admin MFA, session revocation, or password reset | TOTP MFA setup/enable/disable + login enforcement; session list/revoke; single-use reset tokens revoking all sessions |

---

## 2. Per-File Patch Map & Explanations

### Backend core & persistence
| Path | Change | Why |
|---|---|---|
| `apps/api/src/config.ts` | >= 32-char JWT secret enforcement (throws in production), per-process dev fallback, cookie flags, adapter flags, `KYC_DOCUMENT_RETENTION_DAYS`, private upload dirs | Removes weak/default secrets; makes sandbox modes explicitly non-production |
| `apps/api/src/db/migrations.ts` *(new)* | Non-destructive `user_version = 2` migration: canonical uppercase KYC/property enums, `owner_kyc`, `kyc_documents`, `property_verifications`, `consents`, `refresh_tokens`, `sessions`, `password_reset_tokens`, `email_verification_tokens`, `audit_logs`, `admin_audit_logs` | Upgrades schema in place, preserving all existing rows and legacy values in CHECK constraints |
| `apps/api/src/db/database.ts` | Runs migrations before schema/seed checks | Guarantees existing SQLite DB is upgraded rather than rebuilt |
| `apps/api/src/db/seed.ts` | Canonical status fixtures, generated admin credential (`SEED_ADMIN_PASSWORD` or random one-time print), demo owners/tenants/properties, no fake Aadhaar/PAN | Safe, reproducible local demo data without hardcoded admin secrets |
| `apps/api/src/scripts/create-admin.ts` *(new)* + root/API `create-admin` script | CLI/env admin provisioning with `--reset` session revocation and audit logging | Secure out-of-band admin bootstrap/rotation |
| `apps/api/src/index.ts` | CORS allowlist middleware, `/uploads/public` static only, `/uploads/private` blocked (404), `/health` | Prevents private document exposure and cross-origin abuse |
| `apps/api/package.json` | `better-sqlite3` pinned `^12.11.1`, `test:security`, `create-admin` scripts | Node 24 native module compatibility and reproducible test command |

### Auth, RBAC, security middleware & crypto
| Path | Change | Why |
|---|---|---|
| `apps/api/src/utils/crypto.ts` | bcrypt 12, password strength check, distinct access/refresh JWT signing, SHA-256 token hashing, HMAC signed document tokens with purpose + TTL | Strong hashing and unforgeable, purpose-bound private links |
| `apps/api/src/utils/cookies.ts` *(new)* | `rp_access`, `rp_refresh`, `rp_csrf` HttpOnly/SameSite/Secure cookie helpers | Cookie auth without browser-readable tokens |
| `apps/api/src/utils/totp.ts` *(new)* | Base32 secret generation, otpauth URI, TOTP verification + `generateTotpCode` helper | Admin MFA support and deterministic tests |
| `apps/api/src/utils/audit.ts` | General + admin audit logging, auth event logging, notifications, session revocation helpers | Accountability and owner KYC notifications |
| `apps/api/src/adapters/email.ts` *(new)* | Explicit mock email adapter with sandbox warning and dev link | Honest sandbox labelling; no fake delivery claims |
| `apps/api/src/middleware/auth.ts` | Live DB `authenticate`, `optionalAuth`, `requireRole`, `requireContactVerified`, `requireVerifiedOwner` | DB-backed RBAC and KYC/contact gating |
| `apps/api/src/middleware/security.ts` *(new)* | `authRateLimiter`, `otpRateLimiter`, `passwordResetLimiter`, `uploadRateLimiter`, `reportLimiter`, `cookieCsrfGuard` (double-submit + Origin), env-tunable limits | Brute-force/CSRF/abuse defense; test harness can raise limits safely |
| `apps/api/src/routes/auth.ts` | Separated register/login, email verify + resend, OTP, forgot/reset password, refresh rotation + reuse detection, logout, `/me`, admin MFA endpoints, lockout after 5 failures | Complete secure auth lifecycle |

### KYC, listings, approvals, public & admin surfaces
| Path | Change | Why |
|---|---|---|
| `apps/api/src/routes/kyc.ts` *(new)* | `POST /owners/kyc/submit` (multipart, magic-byte validation, consent, manual-review only), `/status`, `DELETE /documents/:docId`, `/withdraw-consent` | Real manual KYC lifecycle with privacy controls |
| `apps/api/src/routes/owner.ts` | Fake eKYC returns `410 ENDPOINT_REPLACED`; verification status delegates to canonical KYC state | Removes misleading verification claims while keeping legacy callers informed |
| `apps/api/src/routes/properties.ts` | Ownership checks on all owner mutations; server-controlled `status`; private doc sign-url/download with live auth; `/submit` requires VERIFIED owner + photos + docs; canonical admin-review messaging | Eliminates IDOR and self-approval |
| `apps/api/src/routes/search.ts` | Public search/localities require `APPROVED` + `owner_kyc_status='VERIFIED'` | Backend-enforced visibility gate |
| `apps/api/src/routes/social.ts` | Approved-listing check on public `/p/:publicToken`, owner KYC status on chat, rate-limited reports | No unverified-owner exposure in social surfaces |
| `apps/api/src/routes/admin.ts` | Canonical `/admin/kyc`, `/admin/property-verifications` queues and decisions with mandatory reasons and signed doc links; legacy `/admin/verifications/:id/decision` -> `410 USE_CANONICAL_ENDPOINT`; user/session admin, MFA audit, admin provisioning, availability sweep | Single source of truth for manual approvals and privileged auditing |
| `apps/api/src/modules/trustScore.ts`, `copilot.ts` | Canonical KYC/property status handling; no sandbox-eKYC claims in copilot | Consistency with upgraded status enums |

### Frontend (all API calls verified against backend routes)
| Path | Change | Why |
|---|---|---|
| `apps/web/src/api/client.ts` | Cookie credentials, `x-csrf-token` header, single-flight `/auth/refresh`, no localStorage tokens | Matches cookie/CSRF backend contract |
| `apps/web/src/context/AuthContext.tsx`, `App.tsx`, `Navbar.tsx` | Auth bootstrap via `/auth/me`, role-scoped `ProtectedRoute`, admin sign-in link | Role-correct navigation without client-authoritative roles |
| `apps/web/src/pages/AuthPage.tsx` | Separate tenant/owner register & sign-in tabs, OTP, email verification, forgot password; removed hardcoded admin button | No admin login bypass in UI |
| `apps/web/src/pages/AdminLoginPage.tsx`, `VerifyEmailPage.tsx`, `ResetPasswordPage.tsx` *(new)* | Dedicated admin sign-in (with TOTP field), email verification landing, password reset form | Complete user flows |
| `apps/web/src/pages/AdminDashboard.tsx` | Canonical queues/stats, KYC & property decisions with reasons, signed doc buttons, duplicates/reports/trust/models/users/sessions/revoke, admin provisioning, admin MFA setup/enable/disable, audit logs | Frontend matches canonical backend endpoints |
| `apps/web/src/pages/OwnerDashboard.tsx`, `PropertyFormPage.tsx` | Canonical KYC submit/status/withdraw/private docs/history, property submit & availability, `authorization_letter` doc type, admin-review messaging | Owners cannot self-approve; clear review lifecycle |
| `apps/web/src/pages/HomePage.tsx`, `MessagesPage.tsx`, `types/index.ts`, `components/StatusBadge.tsx` *(new)* | Removed fake eKYC claims, `owner_kyc_status === 'VERIFIED'` gating in chat, canonical status types/badges | UI truthfully reflects backend state |

### Configuration & documentation
| Path | Change | Why |
|---|---|---|
| `.env.example`, `.env` | >= 32-char secrets, `ALLOW_SANDBOX_ADAPTERS=true` (dev), `OTP_PROVIDER=mock`, `EMAIL_PROVIDER=mock`, `EKYC_PROVIDER=manual`, `KYC_SANDBOX_MODE=false`, `COOKIE_SECURE=false`, `SEED_ADMIN_PASSWORD` docs, retention days | Safe, explicit local configuration (.env not committed) |
| `README.md`, `docs/api/openapi.yaml`, `docs/SECURITY.md`, this report | Install/run/test instructions, demo creds, full endpoint spec, threat model & deployment checklist | Operable, verifiable deliverable |

---

## 3. Direct-API Security Test Harness

`apps/api/tests/security.test.ts` (run via `npm run test:security`) boots the real Express app on an ephemeral localhost port against an ephemeral temporary SQLite DB (`os.tmpdir()/rentplus-security-*`), seeded via the real seed routine with `SEED_ADMIN_PASSWORD=SecurityTest!2026`. It never modifies `apps/api/data/rentplus.db`. Tests issue raw `fetch` requests with bearer and cookie/CSRF clients.

| # | Assertion group | Expected / observed | Status |
|---|---|---|---|
| 1 | Unauthenticated access to `/auth/me`, `/admin/dashboard/stats`, `/properties/mine`, `/owners/kyc/status`, `/enquiries`, `POST /properties` | `401` on every endpoint | PASS |
| 2 | No public admin registration / role escalation (`role=admin`, `is_admin=true` on register/login) | `400 INVALID_ROLE` on `/auth/register`; DB role remains `owner`/`tenant`; `/auth/admin/login` rejects both with `401` | PASS |
| 3 | DB-backed RBAC on 7 admin endpoints + `/admin/admins` | tenant/owner `403`, admin `200`; provisioning `403` for non-admin | PASS |
| 4 | IDOR: Priya (owner) PATCH/DELETE/submit/doc-sign-url on Rajesh's `prop-ind-2bhk`; tenant PATCH | `403` (submit `403/404`) | PASS |
| 5 | Public visibility: 9 approved listings of VERIFIED owners only; `prop-pending-jp` absent and detail blocked | 9 items, all `APPROVED` + `VERIFIED`; `403` on unapproved detail for anon & tenant | PASS |
| 6 | Owner self-approval attempts (status in PATCH, admin decision endpoints) | PATCH succeeded but `status` remained `PENDING_VERIFICATION`; admin-only decision endpoints `403` | PASS |
| 7 | KYC gating, consent, magic-byte validation, manual review, resubmission, withdrawal | Unverified owner submit `403 KYC_NOT_VERIFIED`; no-consent `400`; bad magic `400 INVALID_FILE_CONTENT`; sandbox method `400 SANDBOX_DISABLED`; valid submit `201 PENDING`; rejection without reason `400 REASON_REQUIRED`; `RESUBMISSION_REQUIRED` + `can_resubmit=true`; withdraw -> `NOT_SUBMITTED` | PASS |
| 8 | Private uploads & signed docs | `/uploads/private/*` -> `404` for anon/tenant; tenant/other-owner denied signed KYC link `403`; admin allowed `200`; tampered token `401`; tenant denied property doc `403`; owner allowed own `200` | PASS |
| 9 | CSRF double-submit + Origin | Missing/mismatched `x-csrf-token` -> `403 CSRF_INVALID`; evil Origin blocked; valid CSRF + allowed Origin `200` | PASS |
| 10 | CORS allowlist | `http://localhost:5173` gets ACAO header; `https://attacker.example` -> `403 CORS_DENIED` with no ACAO | PASS |
| 11 | Cookie flags, refresh rotation, reuse detection, logout | `rp_access`/`rp_refresh`/`rp_csrf` issued; refresh rotates tokens; old refresh -> `401 REFRESH_REUSE`; old access -> `401 SESSION_REVOKED`; logout invalidates session | PASS |
| 12 | Single-use password reset + session revocation | Valid reset `200 sessions_revoked=true`; reuse `400 TOKEN_INVALID`; old session `401`; old password `401`, new password `200` | PASS |
| 13 | Account lockout & rate limiting | 5 failures then correct password -> `423 ACCOUNT_LOCKED` + `RateLimit-*` headers; `/password/forgot` -> `429 RATE_LIMITED` | PASS |
| 14 | Admin MFA & privileged audit trail | Provision admin -> `201`; setup secret -> TOTP enable -> `200`; login without TOTP `401 MFA_REQUIRED`, with TOTP `200`; `ADMIN_MFA_ENABLED` and `ADMIN_CREATED` present in `/admin/admin-audit-logs` | PASS |

**Final run output:** `Results: 14 passed, 0 failed`

---

## 4. Install, Run & Verify (Windows / VS Code)

```bash
npm run install:all
copy .env.example .env
# generate two distinct >=32-char secrets and set JWT_ACCESS_SECRET / JWT_REFRESH_SECRET
npm run dev:api       # http://localhost:4000 (auto-migrates & seeds)
npm run dev:web       # http://localhost:5173
npm run build         # API tsc + Web tsc/vite build
npm run test:security # 14 direct-API assertion groups on isolated temp DB
npm run create-admin -- --email admin@rentplus.local --name "Meera Krishnan (Admin)" --reset
```

### Local demo credentials
- Tenant: `ananya@tenant.local` / `Tenant@123`
- Verified owners: `rajesh@owner.local`, `priya@owner.local` / `Owner@123`
- Pending-KYC owner: `suresh@owner.local` / `Owner@123`
- Admin: `admin@rentplus.local` / **generated once at seed time in API console** (or choose with `SEED_ADMIN_PASSWORD` / rotate with `npm run create-admin -- --reset`). Never commit an admin password.

### Migration check on an existing database
`user_version = 2` preserves all pre-existing rows; canonical uppercase statuses are applied during migration while legacy values remain in CHECK constraints. Contact/email/mobile verification flags were backfilled for seeded demo users so existing listings continue to render.

---

## 5. Known Boundaries / Production Follow-Up

- Sandbox OTP/email adapters intentionally expose verification artifacts in local development only (`ALLOW_SANDBOX_ADAPTERS=true`, forced off in production).
- Owner KYC is **manual admin review**; there is no government identity/Aadhaar/PAN verification and none should be attempted in this demo.
- Before public deployment, replace mock OTP/email adapters with real providers, set production secrets/origins, enable admin TOTP MFA, and configure HTTPS/HSTS plus private file-system permissions.
