# RentPlus Architecture (SQLite Pilot Implementation)

```mermaid
flowchart LR
  subgraph Clients
    O[Owner UI - React/Vite]
    T[Tenant UI - React/Vite]
    A[Admin UI - React/Vite]
  end

  O & T & A -->|REST /api/v1 + JWT| API[Node.js + Express API]
  API --> AUTH[Auth + OTP + RBAC]
  API --> PROP[Properties, Photos & Tours]
  API --> SRCH[Search & Geo Radius]
  API --> SOC[Chat, Comments, Ratings & Copilot]
  API --> TRUST[Trust Score Engine]
  API --> QR[QR Code Module]
  API --> ADM[Admin Verification & Moderation]
  API --> DB[(SQLite Database - better-sqlite3)]
  API --> FS[(Local Storage: public & private uploads)]
  API -.HTTP X-API-Key + Fallback.-> AI[Python FastAPI AI Service]
  API -.Mock Adapter.-> OTP[Sandbox SMS/OTP Provider]
  API -.Mock Adapter.-> EKYC[Sandbox eKYC Provider]
  O & T -.Click-to-open & Embed.-> GMAP[Google Maps + Leaflet/OSM]
```
