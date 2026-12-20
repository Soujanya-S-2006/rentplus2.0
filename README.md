# RentPlus — Trust-First Direct Owner-to-Tenant Rental Platform

A full-stack, SQLite-powered implementation of the RentPlus PRD extended with **Hostels, PGs/Co-Living, Lease Availability, Sign In/OTP, AI Copilot, Public Comments, Direct Owner–Tenant Chat Box, Multi-Photo Galleries, Virtual House Tours, Clickable Google Maps Integration, and Star Ratings & Reviews**.

> **Sandbox Notice:** eKYC and SMS/OTP integrations run behind mock adapter interfaces clearly labeled **Sandbox Mode**. Never enter real Aadhaar/PAN numbers.

## Key Features Implemented
- **Property Categories:** Houses, Apartments, Villas, Studios, **Hostels**, **PGs / Co-Living** (sharing type, gender preference, meals included, open beds, curfew), and **Lease Properties** (residential/commercial lease, duration, lock-in period, lump-sum option).
- **Trust & Verification (PRD):** Owner identity verification (mock eKYC + DPDP Act 2023 consent), private ownership proof upload & admin review via signed URLs, AI duplicate detection (side-by-side admin review), AI fair-rent estimation gauge, explainable 0–100 Trust Score breakdown with history, availability freshness confirmation, tenant reporting, and live QR codes (`/p/:publicToken`).
- **Interactive Social & Discovery:**
  - **Sign In / Register / Mobile OTP** (JWT access + rotating refresh tokens, bcrypt passwords, hashed OTPs)
  - **RentPlus AI Copilot** floating assistant grounded in live SQLite listings & fair-rent estimation
  - **Direct Chat Box** between Tenants and Owners with unread counts and polling
  - **Public Comments & Threaded Q&A** on every listing
  - **1–5 Star Ratings & Reviews** with owner replies
  - **House Photos & Room-by-Room Virtual Tour + Video Tour** + **Schedule House Tour** (in-person/video call)
  - **Google Maps Click-to-Open, Route Directions & Embedded Google Map Toggle** + Leaflet click-to-pin picker for owners
- **Storage:** **SQLite** (`apps/api/data/rentplus.db` via `better-sqlite3`), auto-initialized and auto-seeded on first startup.

## Demo Accounts (Sandbox)
| Role | Email | Password |
|---|---|---|
| Tenant | `ananya@tenant.local` | `Tenant@123` |
| Owner (Verified) | `rajesh@owner.local` | `Owner@123` |
| Owner (Verified) | `priya@owner.local` | `Owner@123` |
| Owner (Pending eKYC) | `suresh@owner.local` | `Owner@123` |
| Admin | `admin@rentplus.local` | `Admin@123` |

## Quick Start
1. **Install dependencies** (already done if cloned via Antigravity):
   ```bash
   npm run install:all
   ```
2. **Start Backend API (SQLite + auto-seed, port 4000):**
   ```bash
   npm run dev:api
   ```
3. **Start Frontend Web App (Vite React, port 5173):**
   ```bash
   npm run dev:web
   ```
4. *(Optional)* **Start Python FastAPI AI Service (port 8000):**
   ```bash
   pip install -r apps/ai-service/requirements.txt
   npm run start:ai
   ```
   If the Python AI service is offline, the Express API automatically uses its built-in fallback estimator and duplicate detector so every flow remains 100% reliable.

## Documentation
- [Architecture Diagram (Mermaid)](./docs/architecture/architecture.md)
- [SQLite ER Diagram (Mermaid)](./docs/er-diagram/er-diagram.md)
- [OpenAPI Spec](./docs/api/openapi.yaml)
