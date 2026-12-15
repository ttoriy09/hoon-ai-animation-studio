# Cloudflare D1 + R2 storage setup

This branch adds the initial D1 schema only. It does **not** create Cloudflare resources, change Worker bindings, or switch the live app from browser storage.

## Resource names

- D1 database: `hoon-ai-animation-studio-db`
- R2 bucket: `hoon-ai-animation-studio-files`
- D1 binding name: `DB`
- R2 binding name: `FILES`
- Per-file application limit: 230 MiB (241,172,480 bytes)

## Create resources

Run from the repository root after installing/authenticating Wrangler:

```sh
npx wrangler d1 create hoon-ai-animation-studio-db
npx wrangler r2 bucket create hoon-ai-animation-studio-files
```

Cloudflare returns the D1 database UUID. Record that value; it is not a secret, but it must be copied exactly into the D1 binding configuration.

Apply the schema:

```sh
npx wrangler d1 execute hoon-ai-animation-studio-db --remote --file=worker/migrations/0001_initial.sql
```

## Binding configuration to add after resource creation

Add these entries to the existing `wrangler.toml`; preserve the current Worker name, entry point, assets, AI and Durable Object configuration:

```toml
[[d1_databases]]
binding = "DB"
database_name = "hoon-ai-animation-studio-db"
database_id = "<UUID returned by wrangler d1 create>"

[[r2_buckets]]
binding = "FILES"
bucket_name = "hoon-ai-animation-studio-files"
```

Do not put credentials, API keys, or private tokens in this file or in GitHub.

## Data model

- `users`: stable identity from a verified authentication provider; no password storage.
- `projects`, `chat_threads`, `chat_messages`: user-owned work and conversation history.
- `attachments`: metadata and private R2 object key; file bytes live in R2.
- `deletion_jobs`: durable retryable account-erasure workflow.

D1 foreign keys cascade relational records. They do not delete R2 objects. The Worker must first enumerate and delete all R2 objects for the authenticated user, then remove D1 records, and mark the deletion job complete only after verification. Failed deletions must remain retryable.

## Required security before enabling writes

1. Integrate a real identity provider and verify its signed identity assertion on every private API request. The current browser-only demo login is not authentication.
2. Derive `user_id` from the verified server-side identity; never accept it from request JSON.
3. Keep the R2 bucket private. Issue short-lived, object-scoped upload/download authorization only after ownership checks.
4. Use R2 multipart uploads for 230 MiB files; do not proxy the complete file through a Worker request body.
5. Validate MIME type, actual byte count, object key ownership, and upload completion server-side.
6. Add rate limits, CSRF/origin protections where cookie auth is used, and audit-safe deletion status.
7. Test account deletion, orphaned multipart cleanup, retries, and cross-user access denial before production enablement.

## Important current limitation

The application currently stores chat threads in browser `localStorage` and projects in IndexedDB. The Worker has no verified per-user identity yet. Therefore this migration is a database foundation, not a completed cloud-sync or account-deletion feature. Do not expose D1/R2 endpoints until authentication and ownership checks are implemented.
