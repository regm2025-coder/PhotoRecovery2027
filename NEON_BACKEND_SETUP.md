# قضاء الديون — Neon backend foundation

This branch contains the first secure backend layer for the multi-account app.

## Account model
- Anyone can create their own account through Neon Auth (email/password).
- There is no application-wide administrator.
- Every debt, payment, and reminder row belongs to the authenticated Neon Auth user.
- API requests verify a Neon Auth JWT against the branch JWKS and scope every SQL query by the verified token subject. Never accept an owner ID from the browser.

## Neon database
Apply `neon/migrations/20261222170000_qadaa_neon_schema.sql` to the dedicated Qadaa Neon production branch only. It references `neon_auth."user"(id)`, the managed Neon Auth user table. The API uses `NEON_DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL`.

## Vercel environment
Set the three variables above in Vercel for the project. Use the pooled Neon connection string for `NEON_DATABASE_URL`. Do not expose it as a browser variable. Add the final deployed app origin to Neon Auth trusted origins before enabling sign-up from that origin.

## Important
The existing `index.html` remains a localStorage prototype at this stage. This backend is not yet wired into the UI, and no production deployment or end-to-end test is claimed.
