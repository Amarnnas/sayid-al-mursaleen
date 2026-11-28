# Cloudflare rollout and data migration

This repository now includes a Cloudflare Workers deployment path for the existing Next.js application, a dedicated media Worker, D1 schema, and a non-destructive Firestore export importer. The current admin CRUD and authentication still use Firebase; do not switch production traffic or disable Firebase until the D1-backed admin/API migration has been completed and verified.

## Architecture

- **Web:** Next.js 16 stays in place on Vercel while a non-destructive vinext Workers adapter is checked. Cloudflare recommends vinext for Next.js 16; OpenNext currently requires Next.js `<16` or `>=16.4.5`, while this project has 16.2.6.
- **Data:** `migrations/0001_initial.sql`. Typed lookup columns and indexes accompany a complete JSON `payload` to preserve every legacy/unknown Firestore field.
- **Media:** `worker/` serves public R2 objects with Range and HEAD, issues five-minute signed PUT URLs, and retains the existing streaming Internet Archive upload endpoint for compatibility/backup.
- **Current state:** Firebase remains the live application data source. `/api/cloudflare/*` demonstrates D1 reads; it does not yet replace every read/write in `src/lib/firebase/db.ts` or the admin auth model.

## Local setup and preview

1. Install dependencies with `npm install`.
2. D1 `database` and R2 bucket `media` are already created. Their IDs/names are configured in root `wrangler.jsonc` and `worker/wrangler.jsonc`.
3. Apply the schema locally with `npx wrangler d1 migrations apply sayid-al-mursaleen --local`.
4. Set frontend `.env.local` values from `.env.example`. Set local media Worker secrets in `worker/.dev.vars` (copy `.dev.vars.example`); never commit actual keys.
5. Run `npm run cf:preview` for a Workers-runtime preview. `npm run dev` remains available for regular Next.js development.

Production and preview use separate Workers, D1 databases, and R2 buckets. Use Wrangler named environments/resources rather than sharing preview data with production. Run production migrations explicitly only after reviewing a backup and the dry-run import.

## D1 migration

Export Firestore collections to JSON with `settings`, `categories`, `lectures`, `announcements`, and `admins` collections. The script accepts either arrays of `{id,...fields}` or maps keyed by document ID:

```sh
node scripts/migrate-firestore-export.mjs /path/to/firestore-export.json
```

This is a dry run and prints counts. Review source counts and document IDs first. To write to D1, explicitly set `CLOUDFLARE_D1_DATABASE`, review the Wrangler target, and run:

```sh
CONFIRM_D1_IMPORT=yes node scripts/migrate-firestore-export.mjs /path/to/firestore-export.json --apply
```

The import is idempotent by document ID, never deletes Firestore data, and preserves whole source objects in JSON payloads. Verify row counts and samples after import. The script currently imports settings, categories, lectures, announcements, admins and short link mappings; prayer settings/manual offsets live inside settings payloads. It does not copy audio bytes from Internet Archive/Firebase Storage into R2.

## Upload and playback

Configure `NEXT_PUBLIC_MEDIA_WORKER_URL` to the media Worker origin and optionally `NEXT_PUBLIC_R2_MEDIA_BASE_URL` to a public R2 custom domain. Upload requires an authenticated Firebase user whose matching lower-case email exists in Firestore `admins`. Worker secrets: `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`, plus R2 S3 credentials for URL signing. `IA_ACCESS_KEY` and `IA_SECRET_KEY` are only for the optional old archive-upload route.

The admin form uploads audio directly from the browser to R2 with XHR progress and cancellation; the file does not transit the Worker. Current limit is 100 MiB. A future multipart S3 flow is required for larger objects. Persist the returned `mp3Url` with the lecture as today. The shared player owns one audio element, preserves time when moving from R2 to `archiveUrl`, and supports pause/resume, seek, volume and rate. There are currently no existing `r2Url` records, so cards show playback controls only when an audio URL exists.

Internet Archive backup is not yet automatically scheduled after R2 upload. The existing Archive upload path remains available; to implement background mirroring, add a queue/Workflow or Worker `waitUntil` task after upload completion, and persist the archive URL only after IA confirms success.

## Deployment commands

```sh
npx wrangler d1 migrations apply sayid-al-mursaleen --remote
npm run cf:preview
npm run cf:upload
```

`cf:upload` uploads a Worker version without changing DNS; inspect it in Cloudflare before routing traffic. `npm run cf:deploy` deploys directly, so use only after preview and account verification. Keep Vercel available until parity checks pass.

Required Cloudflare dashboard actions: create D1 and R2 resources, set the real D1 database IDs in both Wrangler configs, create scoped R2 Object Read & Write credentials for the media bucket, configure the public media custom domain and CORS (`GET`, `HEAD`, `PUT` for the site origins), and add the Firebase/R2/IA values as Worker secrets. Set frontend public Worker/domain URLs as Cloudflare build variables. Do not expose the S3 access key or secret.

## Rollback

Keep Vercel and the existing Firebase database untouched. If preview or production has a problem, stop routing traffic to the Cloudflare Worker and restore the previous Vercel route. New uploads are stored in R2 and remain available independently. Do not delete D1, R2, or Firebase resources as part of rollback.
