# Hosting Release Preparation — Zero-Budget Profile

**Date:** 18 December 2026  
**Disposition:** Local preparation only; no hosted resource, setting, migration, or deployment was changed.

## H01 — Proposed release snapshot

The exact candidate file set and a classification of each expanded Git-status path are in [HOSTING_RELEASE_FILE_MANIFEST_2026-12-18.json](HOSTING_RELEASE_FILE_MANIFEST_2026-12-18.json). This is a proposal for review; nothing is staged or committed. The prior 183-entry status collapsed untracked directories. The expanded inventory lists each file separately. Local environments, checkpoints, schema exports, generated history, Supabase CLI state, tests, and handoff evidence are categorized separately from runtime source.

The candidate includes all current frontend source/static assets, backend Python source and requirements, the Free Render Blueprint, the 69 active migration files with verified hashes, security manifests, rollback files, and the migration-security gate. Acceptance tests, initialization files and historical data stay separate from the service deployment. Optional/superseded migrations, the legacy seed, local database dumps/checkpoints, and .temp state are excluded. Ignored .env files and credential profiles are explicitly excluded without reading their values.

## H02 — Backend preparation

[render.yaml](../../render.yaml) is prepared with the approved zero-cost settings: Free plan, Singapore, root directory omnispace-operations, build command pip install -r requirements.txt, start command uvicorn backend.main:app --host 0.0.0.0 --port $PORT, health path /health, and auto-deploy disabled. No persistent disk or background worker is declared. Project-specific values use dashboard-only entries and remain unset.

The local environment is Python 3.14.10; FastAPI 0.165.0, Uvicorn 0.54.0, Supabase SDK 2.34.1, Pydantic 2.14.4, and HTTPX 0.28.1 are installed. pip check reported no broken requirements. A clean Render build has not been run; requirements.txt has version ranges rather than a lock, and Free memory usage has not been measured. The Blueprint pins Python 3.14.10; cloud build and low-memory smoke acceptance remain required.

**Render environment names:** PROGEAR_ENV=staging; PROGEAR_ENABLE_PAYMENT_SCHEDULER=false; PYTHON_VERSION=3.14.10; SUPABASE_PROJECT_REF; SUPABASE_URL; SUPABASE_PUBLISHABLE_KEY; SUPABASE_SECRET_KEY; FRONTEND_URL; SUPABASE_STAFF_INVITE_REDIRECT_URL; SUPABASE_STAFF_RECOVERY_REDIRECT_URL; SUPABASE_PASSWORD_RECOVERY_REDIRECT_URL. Set service credentials only in Render’s secret dashboard fields. Do not set PROGEAR_ENV_FILE in the hosted service. Keep the secret key out of Vercel. The staging profile does not start the payment expiration scheduler.

GET /health is process liveness only; it does not prove Supabase connectivity, Auth, database access, or permissions. Hosted readiness must also pass real authenticated API calls and representative transactions.

## H03 — Frontend and identity preparation

Once the project reference exists, replace the old staging reference while preserving strict equality checks in both:

- omnispace-operations/backend/environment.py — the staging mapping in PROJECTS must map the new reference to its matching Supabase host.
- src/lib/supabase.ts — projectByEnvironment.staging must map to that same reference.

Do not remove the allowlist or accept arbitrary hosts. The new project reference and the exact Vercel Preview origin have not been supplied; these edits are intentionally pending.

Set Vercel **Preview only** to NEXT_PUBLIC_PROGEAR_ENV=staging, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and NEXT_PUBLIC_API_URL=https://<Render service host>. Backend FRONTEND_URL must be the exact Preview origin (no wildcard). Supabase Auth Site URL and redirect allow-list must use that origin, with staff invitation at /staff/accept-invitation and password recovery at /auth/reset-password. Do not change Production environment variables or the submitted production URLs.

## Free-tier fit and operational limits

The complete accepted local successor database measured 167,335,603 bytes (160 MiB) in PostgreSQL database postgres and contains 36,410 sales. Supabase Free includes a 500 MB database-size allowance per project; this is about 33.5% of the allowance, leaving about 333 MB before the limit. This verifies the current populated dataset fits as a local-to-hosted estimate. Measure the fresh hosted project baseline and final database size before and after import; keep a safety margin and stop if the projected total approaches the quota. The separate local restore-drill database is not part of this import estimate. Supabase Free has 1 GB Storage, 5 GB egress, shared 500 MB RAM, up to two active projects, and may pause after one week of low activity. It has no automatic backups/PITR. Keep the existing verified local checkpoint and make secure manual exports before and after authorized hosted initialization. [Supabase Free quotas](https://supabase.com/pricing), [database size guidance](https://supabase.com/docs/guides/platform/database-size), [Free project pausing](https://supabase.com/kb/faqs/platform/free-postgres-for-side-projects).

Render Free provides 0.1 CPU / 512 MB, 750 instance hours per workspace monthly, idles after 15 minutes, may take about a minute to wake, may restart, and has an ephemeral filesystem. It is intended for prototypes, not production service guarantees. This plan accepts cold starts: for testing, warm the API through /health and wait for HTTP 200 before signing in. Do not use keep-alive traffic to evade limits. Monitor workspace hours, bandwidth and build usage; configure the account so exceeding free allowances cannot bill. [Render Free limits](https://render.com/docs/free), [compute plans](https://render.com/docs/compute-plans).

Product media must not be written to Render’s filesystem. Later media work should use Supabase Storage, optimized WebP/AVIF images, strict upload MIME/size limits, object-level authorization, and usage monitoring within the 1 GB quota. Image transformations are unavailable on Supabase Free; optimize before upload.

**Email limitation:** Supabase’s built-in email service sends only to organization team addresses and is limited to 2 messages/hour. Customer signup, Admin invitation and recovery for other addresses need a verified, zero-cost SMTP provider or Send Email Hook; never disable verification to bypass delivery. Brevo advertises a free 300-email/day plan, but sender/domain verification and no-paid-upgrade settings must be confirmed by the owner. [Supabase SMTP requirements](https://supabase.com/docs/guides/auth/auth-smtp), [Brevo Free limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan).

The current production profile automatically starts the payment scheduler. Keep it disabled for staging. Render Free cannot guarantee scheduler uptime; before any production use, a free database-native Supabase Cron alternative may be considered only after a separately reviewed, idempotent design and acceptance. No scheduler was enabled.

## H04 — Owner execution checklist

1. **Replacement Supabase:** obtain the replacement project reference, verify Free project capacity (two active project limit), confirm Tokyo, and authorize project creation/lifecycle. The reference is currently unavailable.
2. **Database:** review and separately authorize installation of the 69 approved migrations and security checks in the replacement only. Import only authorized master/history data after preflight and capacity measurement; this task did not connect to or modify a hosted project.
3. **Release source:** review the exact JSON manifest, resolve the two pending project-reference allowlist edits, then separately authorize commit/push. Current working tree is not deployment-ready as-is.
4. **Render:** create the service from render.yaml on the Free plan, set the listed environment names and approved staging values in the dashboard, leave scheduler off, and confirm zero-billing guardrails.
5. **Vercel Preview:** set Preview variables only, deploy a preview after a release push, obtain its exact origin, then enter that origin in Render CORS and Supabase Auth Site URL/redirect allow-list. The Preview URL is currently unavailable.
6. **Acceptance:** validate /health, Auth/email, Admin invitation/password/TOTP, Manager MFA, customer ownership, backend connectivity, CORS, and representative operational flows. Do not count any unrun test as passed. Free-tier cold starts and one-week Supabase inactivity pause are expected limitations.
7. **Production:** only after Preview passes, request separate approval for Production environment changes/deployment, production database work, data initialization, and scheduler handling. Preserve the existing URLs; no production changes are authorized now.

**Parallel work:** project creation/capacity confirmation and release-file review can proceed in parallel. Migration installation and allowlist edits can proceed after the project reference is known. Render/Vercel Preview setup follows the approved release push; CORS/Auth redirect settings follow creation of the exact Preview URL.

## H05 — Deferred priorities

After hosted staging acceptance: (1) integrated managerial product content/media management; (2) managerial portal polish; (3) customer portal polish; (4) remaining operational initialization, finance, security and OmniSpace concerns; (5) final acceptance/handoff. Product content management is not changed here.

## Blocking owner inputs and boundaries

Needed before hosted work: replacement project reference, exact Vercel Preview origin after it is created, free-project quota confirmation, zero-cost email sender/domain, dashboard access/configuration, and separate authorizations for project creation, migration/data import, Git commit/push, Render service creation, Vercel Preview deployment and eventual Production redeploy. No hosted access or modification, migration, data import, commit, push, deployment or central synchronization occurred.