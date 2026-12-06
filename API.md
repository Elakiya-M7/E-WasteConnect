# E-WayLink API

All protected endpoints require `Authorization: Bearer <JWT>`.

## Authentication

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `PUT /api/auth/me`

Logout is handled by removing the JWT from the client. Protected requests also check the account's current database status, so suspended accounts lose access immediately.
- `GET /api/health` reports API and MySQL availability.
- `GET /api/media/:filename` serves a locally stored upload only to an authenticated user with access to that file.

## Lots and clustering

- `GET /api/lots/materials`
- `POST /api/lots/classify`
- `POST /api/lots`
- `GET /api/lots/mine`
- `POST /api/lots/cluster/rebuild`
- `GET /api/lots/clusters/mine`
- `GET /api/lots/offers/mine`
- `GET /api/lots/alternative-offers/mine`
- `POST /api/lots/alternative-offers/:id/confirm`
- `POST /api/lots/voice/parse`
- `GET /api/lots/notifications`

## Recycler

- `GET /api/recycler/profile`
- `PUT /api/recycler/profile`
- `GET /api/recycler/materials`
- `PUT /api/recycler/materials`
- `GET /api/recycler/documents`
- `POST /api/recycler/documents`
- `GET /api/recycler/offers`
- `POST /api/recycler/offers/:id/respond`
- `POST /api/recycler/requirements`
- `GET /api/recycler/requirements`
- `POST /api/recycler/requirements/:id/decision`
- `GET /api/recycler/requirements/:id/history`
- `GET /api/recycler/pickups`

## Pickups, weights, payments and disputes

- `GET /api/pickups/mine`
- `POST /api/handover/scan`
- `POST /api/pickups/:id/weights`
- `GET /api/pickups/:id/weights`
- `POST /api/pickups/:id/confirm`
- `GET /api/payments/mine`
- `POST /api/payments/:id/status`
- `GET /api/transactions/:id/receipt`
- `POST /api/disputes`
- `GET /api/disputes/mine`

## Admin

- `GET /api/admin/dashboard`
- `GET /api/admin/recyclers`
- `GET /api/admin/recyclers/:id/documents`
- `POST /api/admin/recyclers/:id/documents/:documentId/review`
- `POST /api/admin/recyclers/:id/verify`
- `GET /api/admin/users`
- `POST /api/admin/users/:id/status`
- `GET /api/admin/clusters`
- `GET /api/admin/transactions`
- `GET /api/admin/disputes`
- `POST /api/admin/disputes/:id/resolve`
