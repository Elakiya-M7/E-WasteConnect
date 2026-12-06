# E-WasteConnect
E-WasteConnect is a multilingual, offline-tolerant platform connecting e-waste collectors with authorised recyclers. It enables transparent price comparison, verified recycler discovery, weight verification, digital transaction records, and safe e-waste disposal, ensuring fair transactions and responsible recycling.

# E-WayLink

E-WayLink is a full-stack recyclable waste marketplace connecting collectors, verified recyclers and platform administrators.

## Folder structure

```text
E-Waylink/
  frontend/                 React, Vite, Tailwind CSS
  backend/                  Express, Socket.IO, scheduled fallback jobs
  database/
    schema.sql              Complete MySQL schema
    seed.sql                Development seed accounts and materials
  file.md                   Original project specification
```

## Prerequisites

- Node.js 20.19+ or 22.12+
- MySQL 8
- npm

## Database setup

```powershell
cmd /c "mysql -u root -p < database\schema.sql"
cmd /c "mysql -u root -p < database\seed.sql"
```

For a MySQL root account without a password, omit `-p`.
For databases created from an earlier E-WayLink version, back up the database and run `cmd /c "mysql -u root -p ewaylink_db < database\migration_audit_fixes.sql"` once. Do not run that migration after the current `schema.sql`; the current schema already includes those changes.

## Environment

Copy the example files and update secrets (run from the project root):

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Set `DB_PASSWORD` and a long random `JWT_SECRET` in `backend\.env`. Cloudinary and Gemini credentials are optional integrations; local authenticated uploads and manual category selection work without them.

## Install and run

```powershell
cd frontend
npm install
npm run dev

# In a second terminal
cd backend
npm install
npm run dev
```

Frontend: `http://localhost:5173`  
Backend: `http://localhost:5000`  
Health check: `http://localhost:5000/api/health`

## Development accounts

Seed accounts use password `Password123!` after running the seed script:

- Collector: `collector@ewaylink.local`
- Recycler: `recycler@ewaylink.local`
- Admin: `admin@ewaylink.local`


## Implemented features

- JWT registration/login and role-protected routes
- Collector waste lots, photos, geolocation and Tamil text/voice parsing
- Material-aware Haversine geo-clustering and recycler matching
- Recycler verification, requirements, offers and pickup scheduling
- Recycler authorisation document upload/review and material acceptance/rates
- QR handover generation/scanning
- Dual-weight recording and discrepancy detection
- Simulated payment lifecycle and final payable calculation
- Collector disputes and admin dispute resolution
- Live Socket.IO notifications and persistent notification history
- Admin dashboards, account suspension and recycler verification
- Group confirmation before alternative-recycler reassignment
- Authenticated local evidence delivery and receipt retrieval

## External configuration

Cloudinary image storage remains disabled until credentials are set in `backend/.env`. In that mode, uploaded lot/dispute files are stored locally under `backend/uploads/` and served through the authenticated `/api/media/:filename` endpoint.

Gemini image classification is available only when `GEMINI_API_KEY` is configured; otherwise users can select the material manually. The text/voice assistant uses browser Web Speech API with a backend Tamil/Tanglish parser and manual confirmation fallback.

## Known limitations

- Payments are explicitly simulated; no real payment gateway or escrow is claimed.
- OSM maps use actual coordinates but do not calculate road routes or live tracking.
- Gemini and Cloudinary integrations are configuration-dependent fallbacks.
- QR scanning requires camera permission and HTTPS or localhost.
