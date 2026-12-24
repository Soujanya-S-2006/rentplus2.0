# RentPlus — Trust-First Direct Owner-to-Tenant Rental Platform

A full-stack, SQLite-powered implementation of the RentPlus PRD extended with **Houses, Apartments, Villas, Studios, Hostels, PGs/Co-Living, Lease Availability, Separated Tenant/Owner/Admin Authentication, Manual Owner KYC, Per-Property Admin Approval, Role Dashboards, AI Copilot, Public Comments, Direct Owner–Tenant Chat Box, Multi-Photo Galleries, Virtual House Tours, Clickable Google Maps Integration, and Star Ratings & Reviews**.

> **Sandbox Notice:** Verification codes, email links, and uploaded documents are local demo fixtures. **No government identity verification, Aadhaar/PAN check, or real SMS/email delivery exists.** Never enter real Aadhaar/PAN numbers in this demo. All verification states are produced by explicit manual administrator review.

## Security Model (Summary)

- **Separate registration & sign-in** for tenants and owners; `/api/v1/auth/admin/login` is the only admin entry point. There is **no public admin registration**, no "Login as Admin" button, and no hardcoded admin password in the frontend.
- **Passwords:** bcrypt (cost 12). **Sessions:** 15-minute JWT access tokens + 7-day rotating refresh tokens (reuse detection revokes the whole token family), stored in `HttpOnly`, `SameSite=Lax`, `Secure` (production) cookies with double-submit CSRF (`x-csrf-token`) + Origin validation. Bearer tokens are also accepted for API clients.
- **Authorization:** DB-backed RBAC (`tenant`, `owner`, `admin`) verified on every request from the live user row, plus explicit ownership checks on listings and documents. Admin MFA (TOTP) can be enabled and enforced at admin login.
- **Owner KYC:** Legal/contact/address details, explicit consent, private magic-byte-validated document uploads, canonical statuses (`NOT_SUBMITTED`, `PENDING`, `UNDER_REVIEW`, `VERIFIED`, `REJECTED`, `RESUBMISSION_REQUIRED`), manual admin review with mandatory reasons, resubmission, review history, notifications, and consent withdrawal/deletion.
- **Listing publication:** Only `APPROVED` listings of `VERIFIED` owners are visible in public search/listing detail. Submission only queues for admin review; no self-approval is possible.
- **Defenses:** Zod input validation, rate limiting, account lockout, CORS origin allowlist, private upload isolation, short-lived signed document links with live role/ownership checks, env secrets (>= 32 chars enforced in production), and append-only audit logs.

See [docs/SECURITY.md](./docs/SECURITY.md) and [docs/SECURITY_TESTING_REPORT.md](./docs/SECURITY_TESTING_REPORT.md) for the complete threat model and verified test results.

## Key Features Implemented

- **Property Categories:** Houses, Apartments, Villas, Studios, **Hostels**, **PGs / Co-Living** (sharing type, gender preference, meals included, open beds, curfew), and **Lease Properties** (residential/commercial lease, duration, lock-in period, lump-sum option).
- **Trust & Verification:** Manual owner KYC with private document review, private ownership proof / authorization letter upload, AI duplicate detection (side-by-side admin review), AI fair-rent estimation gauge, explainable 0–100 Trust Score breakdown with history, availability freshness confirmation, tenant reporting, and live QR codes (`/p/:publicToken`).
- **Role Dashboards:** Tenant dashboard (shortlists, enquiries, tours, messages, notifications), Owner dashboard (KYC status & resubmission, own listings & admin-review states, tours/enquiries/chat, availability confirmation), Admin dashboard (stats, KYC & property approval queues with reasons, signed document viewer, duplicates, reports, trust scores, model metrics, users/sessions/revocation, admin provisioning, MFA setup, audit logs).
- **Interactive Social & Discovery:**
  - **Sign In / Register / Mobile OTP** with email + mobile verification, logout, forgot/reset password
  - **RentPlus AI Copilot** floating assistant grounded in live SQLite listings & fair-rent estimation
  - **Direct Chat Box** between Tenants and Owners with unread counts and polling
  - **Public Comments & Threaded Q&A** on every listing
  - **1–5 Star Ratings & Reviews** with owner replies
  - **House Photos & Room-by-Room Virtual Tour + Video Tour** + **Schedule House Tour** (in-person/video call)
  - **Google Maps Click-to-Open, Route Directions & Embedded Google Map Toggle** + Leaflet click-to-pin picker for owners
- **Storage:** **SQLite** (`apps/api/data/rentplus.db` via `better-sqlite3` 12.x), auto-migrated (non-destructive `user_version = 2`) and auto-seeded on first startup.

## Demo Accounts (Local Sandbox Only)

| Role | Email | Password | Notes |
|---|---|---|---|
| Tenant | `ananya@tenant.local` | `Tenant@123` | Verified email & mobile |
| Owner (Verified) | `rajesh@owner.local` | `Owner@123` | KYC `VERIFIED`; owns approved listings |
| Owner (Verified) | `priya@owner.local` | `Owner@123` | KYC `VERIFIED`; owns PG/hostel listings |
| Owner (Pending KYC) | `suresh@owner.local` | `Owner@123` | KYC `UNDER_REVIEW`; cannot publish listings |
| Admin | `admin@rentplus.local` | *(generated at seed time)* | See below |

**Admin credential is deliberately not hardcoded.** When a fresh database is seeded, a random admin password is printed **once** to the API console:

```
LOCAL DEMO ADMIN CREDENTIAL (generated for this seed only — not stored in source):
  admin@rentplus.local / <generated-password>
```

To choose your own seed password, set `SEED_ADMIN_PASSWORD` in `.env` before first startup. To (re)create or rotate an admin at any time:

```bash
npm run create-admin -- --email admin@rentplus.local --name "Meera Krishnan (Admin)"
# Add --reset to rotate the password and revoke all existing admin sessions.
# Equivalent env form: CREATE_ADMIN_EMAIL=... CREATE_ADMIN_PASSWORD=... npm run create-admin
```

Demo verification codes and email verification links are returned in sandbox API responses (`ALLOW_SANDBOX_ADAPTERS=true`, disabled automatically in production) and logged to the API console.

## Quick Start

### 1. Prerequisites
- Node.js **22+** (Node 24 supported; `better-sqlite3` pinned to `^12.11.1`)
- npm 10+

### 2. Install & Configure
```bash
npm run install:all
copy .env.example .env
```
Generate distinct >= 32-character secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `.env`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Production refuses to start if either secret is missing or shorter than 32 characters.

### 3. Start Backend API (auto-migrates + auto-seeds, port 4000)
```bash
npm run dev:api
```
Check health: `GET http://localhost:4000/health`.

### 4. Start Frontend Web App (Vite React, port 5173)
```bash
npm run dev:web
```
Open `http://localhost:5173`. Tenants and owners register/sign in on the main auth page; admins use `/admin/login` (linked as "Admin sign in" from the auth page / navbar).

### 5. *(Optional)* Start Python FastAPI AI Service (port 8000)
```bash
pip install -r apps/ai-service/requirements.txt
npm run start:ai
```
If the Python AI service is offline, the Express API automatically uses its built-in fallback estimator and duplicate detector so every flow remains reliable.

### 6. Verify Build & Security Tests
```bash
npm run build            # tsc for API + tsc & vite build for Web
npm run test:security    # 14 direct-API authorization/security assertion groups on isolated SQLite DB
```
`npm run test:security` creates a temporary ephemeral SQLite database and port; it never touches `apps/api/data/rentplus.db`.

### 7. Production Start
```bash
npm run build
NODE_ENV=production COOKIE_SECURE=true CORS_ORIGIN=https://app.rentplus.example npm run start:api
```

## Documentation
- [Architecture Diagram (Mermaid)](./docs/architecture/architecture.md)
- [SQLite ER Diagram (Mermaid)](./docs/er-diagram/er-diagram.md)
- [OpenAPI Spec](./docs/api/openapi.yaml)
- [Security Architecture, Configuration & Deployment Guide](./docs/SECURITY.md)
- [Direct-API Security Testing Report](./docs/SECURITY_TESTING_REPORT.md)
