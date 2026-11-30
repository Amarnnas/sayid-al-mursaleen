# D1, administrator login, and R2 rollout

The site now reads and writes content through Cloudflare D1. The media Worker validates an HttpOnly D1 session before issuing a short-lived R2 upload URL. Firebase email/Google sign-in is optional: Firebase verifies identity, then D1 decides whether that email is an enabled administrator. New media uploads go to R2; the old Internet Archive upload endpoint returns `410`.

## What is stored where

- D1 stores mosque settings, announcements, lectures, categories, admin identities, password hashes, and sessions.
- Passwords are salted PBKDF2-HMAC-SHA256 hashes with 600,000 iterations. Temporary/imported weak passwords require a change before any admin operation.
- R2 stores audio objects and announcement images. The app stores their public URLs/keys in the lecture and announcement records; announcement images support JPG, PNG, and WebP up to 10 MB.
- Firebase is only used when optional login is configured. It is no longer the content database or the source of admin permissions.

## Apply D1 migrations

The `database` D1 binding is configured in `worker/wrangler.jsonc` and `wrangler.jsonc`. After logging in to Wrangler, apply the schema:

```sh
npx wrangler d1 migrations apply database --remote --config worker/wrangler.jsonc
```

This creates the content and auth tables. Do not run an importer until migrations finish successfully.
Applying migrations creates the tables only; it does not copy the existing Firestore records. If the site is switched to D1 before the import, content lists will be empty while the source records remain in Firestore.

## Move existing Firestore records

The project includes a read-only Firestore content exporter. Set the Firebase project ID and web API key from the existing Firebase web config (these are public client config values), then run:

```sh
export NEXT_PUBLIC_FIREBASE_PROJECT_ID='your-project-id'
export NEXT_PUBLIC_FIREBASE_API_KEY='your-web-api-key'
node scripts/export-firestore-content.mjs
```

It writes `/tmp/firestore-content-export.json` with settings, categories, lectures, and announcements only. It does not read the admins collection or export passwords. If Firebase rules deny public reads, export those four collections from an authorized Firebase environment instead, using arrays of `{ id, ...fields }` or maps keyed by document ID.

```sh
node scripts/migrate-firestore-export.mjs /tmp/firestore-content-export.json
```

Review the printed collection counts. The import is idempotent. Admin passwords are hashed before they enter D1, and password fields are removed from the imported admin payload. Imported passwords shorter than 12 characters, or admins without a stored password, must change/set their password on first login. Firestore is not modified by the importer.

After checking D1 counts and confirming the site works, remove the local export securely. Once the D1 cutover is confirmed, separately clear the legacy plaintext password fields from Firestore; do not remove the Firestore records until the D1 copy has been verified.

To import after the dry run:

```sh
CONFIRM_D1_IMPORT=yes node scripts/migrate-firestore-export.mjs /tmp/firestore-content-export.json --apply
```

The importer targets D1 named `database` by default. Set `CLOUDFLARE_D1_DATABASE` only when deliberately using another database.

## Set the initial administrator

Run this from an interactive terminal. It prompts for the temporary password without echoing it or saving it in the source tree or shell history:

```sh
node scripts/bootstrap-d1-admin.mjs
```

Defaults are username `ammar` and email `ammmar@ammar.com`. Override with `D1_ADMIN_USERNAME` or `D1_ADMIN_EMAIL` if needed. The first login requires setting a new password of at least 12 characters.

## Worker secrets and Vercel variables

Set these Worker secrets for the `sayid-al-mursaleen-media` Worker:

- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `FIREBASE_WEB_API_KEY` only if enabling optional Firebase login

The R2 account ID and bucket name are configured in `worker/wrangler.jsonc`. For Vercel, set `NEXT_PUBLIC_MEDIA_WORKER_URL` to the deployed media Worker URL. Set `NEXT_PUBLIC_R2_MEDIA_BASE_URL` to the public R2 domain if one is configured. Firebase `NEXT_PUBLIC_FIREBASE_*` values are only needed for optional email/Google login; omit them to use D1 username/email and password only.

Configure R2 CORS for the site's exact origins with `GET`, `HEAD`, and `PUT`; allow the `Content-Type` request header. The R2 bucket must have a public custom domain (or another enabled public delivery route) for audio playback and announcement images.

## Deploy and verify

Deploy the media Worker after migrations and secrets are ready:

```sh
npx wrangler deploy --config worker/wrangler.jsonc
```

Deploy the Vercel project from the branch containing these changes. Verify the homepage reads D1 data, an admin can sign in and change a temporary password, a non-admin cannot access admin endpoints, and an admin can upload/play one small audio file from R2. The old `/upload/...` endpoint is intentionally disabled.

This rollout does not copy old audio bytes from Firebase Storage or Internet Archive into R2. Existing audio URLs remain in migrated lecture records and continue to work.
