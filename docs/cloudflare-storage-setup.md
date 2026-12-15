# Cloudflare D1 setup (R2 currently unavailable)

This branch prepares the D1 schema and application integration plan. The D1 database has been created in the user's Cloudflare account, but its UUID has not yet been provided here. No remote migration has been applied and no Worker binding has been changed yet.

## Confirmed configuration

- D1 database name: `hoon-ai-animation-studio-db`
- Worker D1 binding name: `DB`
- R2: not created; the current Cloudflare plan/account does not permit creating the bucket.
- Application attachment size target: 230 MB (230,000,000 bytes). This is a future application-level limit, not proof that uploads currently work.

Keep the existing Worker name, entry point, assets, AI binding, Durable Object configuration, domain, and deployment structure unchanged.

## D1 identifier required

Open Cloudflare Dashboard → Workers & Pages → D1 SQL Database → `hoon-ai-animation-studio-db` → Overview / Settings and copy the database UUID (`database_id`). The UUID is not a password or API token. It is required to add the binding accurately.

After the UUID is known, add only this block to the existing `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "hoon-ai-animation-studio-db"
database_id = "PASTE_THE_REAL_DATABASE_UUID_HERE"
```

Do not add a guessed UUID. Do not add an R2 binding while the bucket does not exist.

## Apply the schema

After adding the D1 binding, apply the migration to the already-created remote database:

```sh
npx wrangler d1 execute hoon-ai-animation-studio-db --remote --file=worker/migrations/0001_initial.sql
```

The migration is designed to be applied before the app's cloud-sync APIs are enabled.

## Data model

- `users`: stable identity from a verified authentication provider; no password storage.
- `projects`, `chat_threads`, `chat_messages`: user-owned projects and conversation history.
- `attachments`: file metadata only. It supports R2, external, or local-only status. D1 does not store the actual file bytes.
- `deletion_jobs`: retryable account-erasure workflow.

D1 foreign-key cascades remove relational records. They cannot delete file bytes held in a separate storage provider or on a user's device.

## Security requirements before cloud sync

1. Verify a signed identity assertion on every private API request (for example, a configured Cloudflare Access application with its actual team issuer and audience).
2. Derive the user identity from the verified assertion; never accept a client-supplied user ID.
3. Enforce ownership in every query and mutation.
4. Keep account deletion authenticated, confirm the request, and record a retryable deletion job.
5. Do not expose private D1 records until identity verification and ownership tests pass.

## Current limitations

- The app still stores chat threads in browser `localStorage` and projects in IndexedDB.
- The demo profile/login is not a real server-side account.
- R2 is unavailable, so binary attachments cannot yet be uploaded to Cloudflare object storage or synchronized across devices.
- A 230 MB file cannot be sent through a Worker request body as one upload. A future storage provider must support resumable/multipart uploads.
- The database schema is a foundation only. Cloud sync, real authentication, binary file upload, and verified account deletion are not yet active.
