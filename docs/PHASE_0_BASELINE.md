# AppsDepot Phase 0 baseline

**Purpose:** Preserve the current working state and record a reproducible baseline before Phase 1. This is a repository inspection, not a production certification.

**Checkpoint:** 2026-12-25. **Git checkpoint:** `main` at `325a05c` (`Add local Ollama wish-to-sample milestone`), matching `origin/main` when inspected. No branch, commit, push, deployment, dependency, or database operation was performed.

## Repository recovery and preserved work

No `AGENTS.md` was present in the repository or checked parent locations. The repository contains `docs/LOCAL_WISH_BUILDER.md` and `docs/MANUAL_TEST_PLAN.md`; this document complements those implementation and manual-test guides with the Phase 0 checkpoint.

Repository review covered `src/App.tsx`, `src/data/mockData.ts`, `src/pages/*.tsx`, `src/contexts/*.tsx`, `src/components/**/*.tsx`, `src/lib/*.ts`, `local/*.mjs`, `netlify/functions/*`, all three `supabase/migrations/*.sql` files, `tests/*`, both existing docs, `package.json`, `netlify.toml`, `vite.config.ts`, TypeScript configs, and `.gitignore`. No populated `.env` file or credential was opened.

At the start, `git status --short --branch` showed these owner changes:

| Path | State at start | Phase 0 handling |
| --- | --- | --- |
| `src/pages/DemoPage.tsx` | Modified; `git diff --ignore-space-at-eol` showed no content change | Preserved |
| `tsconfig.app.tsbuildinfo` | Modified | Preserved byte-for-byte around the build |
| `deno.lock` | Untracked | Preserved |
| `src/workspace_status.txt` | Untracked; contains stale text claiming this sandbox cannot access the Windows checkout | Preserved; not treated as current repository evidence |

The deterministic booking sample had previously been stored under ignored `.local-samples/`. Phase 0 copied that exact HTML into `tests/fixtures/booking/index.html` and added isolated Node tests. No application source file was changed. Generated browser profiles and the ignored local sample remain local data.

## Functional baseline

| Area | Verified repository behavior | State |
| --- | --- | --- |
| Catalog and navigation | React Router exposes home, store, category, app detail, demo, cart, checkout, dashboard, how-it-works, wish, and auth routes in `src/App.tsx`. Catalog content comes from static `src/data/mockData.ts`; card/sample pages are product simulations. | Implemented as a static catalog and simulated samples |
| Search and filters | Store search, category, complexity, featured/new filters, and sorting run in the browser over the static catalog in `src/pages/StorePage.tsx` and `src/components/apps/AppFilters.tsx`. | Implemented; no server catalog search |
| Existing app samples | `/demo/:slug` selects a predefined sample in `src/pages/DemoPage.tsx`. Its customer/operator/admin tabs and workflow are local component state; submit and update actions do not create real records. | Interactive simulation only |
| Authentication | `src/contexts/AuthContext.tsx` uses Supabase Auth, loads a profile, supports sign-in/sign-up, and resends confirmation. No staff workspace or staff authorization flow exists. | Customer auth implemented; staff authorization incomplete |
| Build Tray | `src/contexts/CartContext.tsx` stores selected catalog apps in browser `localStorage`; state is not an account-owned server cart. | Implemented as a browser-local tray |
| Checkout and build requests | `src/pages/CheckoutPage.tsx` calls a Netlify function that saves `build_requests` and `build_request_apps`; a direct Supabase fallback also exists. The success path requests a quote and does not take payment or create an order. | Request intake implemented; payment/order conversion unimplemented |
| Project tracking | `src/pages/DashboardPage.tsx` reads the signed-in user's build requests and displays progress. “Approve Quote” is rendered without an action handler. | Read-only tracking; approval/workflow controls incomplete |
| Wish an App | `src/pages/WishPage.tsx` submits through `send-wish`, displays confirmation, and queries a limited recent-wish list under database policy. It does not offer complete per-wish client tracking, staff management, revisions, or sample acceptance. Votes are local UI state. | Submission and limited list implemented; fulfillment workflow incomplete |
| Local AI generation | Development-only UI calls the loopback worker. The worker calls Ollama, persists local job JSON and HTML, and provides a local preview. A local job is separate from the production `app_wishes` row. | Working local prototype tool; not production fulfillment |
| Model discovery | Worker requests Ollama `/api/tags`, filters embedding and remote/cloud names, and exposes installed local models. | Implemented for Ollama only |
| Cancellation and recovery | Worker uses an `AbortController`, a 10-minute generation/repair timeout, one automatic repair attempt, a retry endpoint, and startup recovery that marks interrupted active jobs failed. | Implemented locally; covered with an injected fake generator |
| Generated preview | Server validates generated markup and JavaScript syntax without executing it, writes a ready HTML file, and serves it only for a ready local job with restrictive response headers and CSP. The page embeds it in a sandboxed iframe. | Implemented as a local demo; not a private production sandbox |
| Notifications | Netlify functions use Resend for staff and client messages after wish/build-request intake. There is no durable notification outbox or delivery-state UI. | Basic email notifications implemented; retry/reliability incomplete |
| Administrative functionality | The public sample’s Admin Dashboard is simulated UI. No real staff queue, role-gated admin screen, sample approval, or publication action is present. | Production staff tooling unimplemented |

The current local generation UI is on the public Wish route in development builds (`src/pages/WishPage.tsx` gates it on `import.meta.env.DEV`). It is not staff authentication. The production Vite build excludes that development-only UI, and `vite.config.ts` proxies it only during Vite development.

## Approved architecture and phase boundaries

The approved model is asynchronous staff fulfillment. Production accepts and stores wishes independently of whether the local generation computer is online. Staff retrieve a wish and refined instructions through a manual transfer, explicitly start local generation, inspect and test the candidate, then explicitly approve and publish it. The local worker may generate, repair, validate, and prepare artifacts; it must never authorize publication or publish on its own. The production backend independently verifies staff permission, artifact integrity, and the explicit approval before making a version client-visible.

Published artifacts are planned as immutable, versioned objects in private storage. Server-side access checks associate each sample with its wish and client and enforce expiry or revocation. A client sandbox remains isolated from AppsDepot data and credentials. Client acceptance points to one exact approved sample version and hands off to the existing build-request/commercial process; it does not represent payment or order completion. A configurable, renewable 14-day preview is the proposed business default; other retention periods remain a separate business decision.

Ollama remains the only required and implemented generation provider for the initial release. Phase 3 will add only the small provider-independent request/result and artifact contract needed to preserve the current engine and its future extension point. Wish workflow, QA, versioning, publication, sandbox, acceptance, and commercial handoff remain provider-independent. Provider and model provenance, timestamps, duration, wish and instruction revision, version, outcome, and available usage/cost data belong to staff-side run/version history. External providers are deferred to Phase 6, require deliberate authorized minimal data transfer, and never receive a silent fallback when local generation fails.

## Regression and build evidence

Dependencies were already present; no install command was run. The project has no aggregate `test` script. The results below are from this Phase 0 run.

| Command | Result |
| --- | --- |
| `npm.cmd run test:local` | Pass: 10 tests, 0 failures. Covers brief limits/contact exclusion, syntax and markup checks, local model filtering, local persistence and CSP headers, request rejection, cancellation, retry, repair, rejected output, and interrupted-job recovery. Uses a fake generator; it does not call Ollama. |
| `node --experimental-strip-types --test tests/wish-validation.test.mjs` | Pass: 3 tests, 0 failures. Covers malformed payloads, optional fields, blank feature rows, required fields, and email validation. |
| `node --test tests/booking-sandbox.test.mjs` | Pass: 2 tests, 0 failures. Uses the preserved deterministic booking fixture. Checks required fields; selected Sarah, date/time and haircut service; confirmation and `$35` display; and Book Another reset. This is a Node VM interaction check, not a real browser run. |
| `npm.cmd run build` | Pass on the authorized retry: `tsc -b` and Vite production build completed; Vite transformed 1,539 modules. The initial sandbox run was blocked by esbuild repository access and the build cache files were restored byte-for-byte afterward. Build emitted a warning that `caniuse-lite` data is nine months old; no dependency update was made. |
| `npm.cmd run lint` | Fail before source linting: ESLint 9.39.4 could not find `eslint.config.js`, `.mjs`, or `.cjs`. No lint configuration was created during Phase 0. |
| `node .local-samples/booking-check.mjs` | Could not complete: the current headless Chrome DevTools session timed out on `Page.enable`; Chrome reported its GPU process could not start because Windows denied access (`0x80070005`). Not counted as a pass. |
| `git diff --check` | Pass for tracked diff whitespace. |

Across the three completed automated test commands: **15 passed, 0 failed**. The headless Chrome check is a separate blocked run, not included in that count. No live Ollama generation, Netlify integration, Supabase connection, email delivery, or production browser test was performed in Phase 0. The earlier one-off Chrome/read-list sample results in `LOCAL_WISH_BUILDER.md` are historical implementation evidence and are not a current rerun.

| Regression area | Coverage in this checkpoint | Status / limitation |
| --- | --- | --- |
| Wish input validation | `tests/wish-validation.test.mjs` | Automated: 3 pass; no backend submission |
| Local generation, model list, persistence, repair, retry, cancellation, recovery | `tests/local-builder.test.mjs` | Automated: 10 pass with fake provider; no real Ollama call |
| Generated sample booking | `tests/fixtures/booking/index.html`, `tests/booking-sandbox.test.mjs` | Automated: 2 pass in a DOM shim; actual Chrome rerun blocked |
| Preview headers and local host/request checks | `tests/local-builder.test.mjs` | Automated response/header coverage; no staff identity exists in the local worker |
| Catalog, search/filter, public demo, Build Tray | `docs/MANUAL_TEST_PLAN.md` | Manual cases exist; not run in this checkpoint |
| Authentication, RLS ownership, checkout, project tracking | `docs/MANUAL_TEST_PLAN.md` | Integration cases exist; production/test backend not connected |
| Resend emails and delivery retries | Manual plan plus source review | Not run; provider configuration and inbox delivery unverified |
| Real staff permissions, publication, private artifacts, client sandbox | No implementation exists | Not available to test; Phase 1 onward |
| Production configuration, database grants/policies, storage | Repository review only | Unverified; read-only owner review below |

## Database and security findings from repository files

The migration files are ordered `001_apps_depot_schema.sql`, `002_profiles_signup_fix.sql`, and `003_intake_backend.sql`. They define profiles, catalog tables, orders/order items, deployments, build requests/requested apps, and app wishes. They include the user-profile creation trigger/function, timestamp triggers, and an app-rating update function/trigger. RLS is enabled on the declared tables and row policies are present. The migrations do not create Storage buckets or Storage object policies, and no explicit `GRANT`/`REVOKE` statements appear in these migration files. This does not establish the effective grants or live policy state in Supabase.

Material risks before staff workflows are built:

1. **Role assignment is not safe as a staff authorization basis.** `user_role` contains `customer`, `vendor`, and `admin`. The signup trigger in migration 001 casts `raw_user_meta_data.role`; migration 002 also accepts a `customer`, `vendor`, or `admin` value from that user-controlled metadata. `profiles` has an own-row update policy, with no column restriction in the migration. `AuthContext.tsx` falls back to auth user metadata for role, and `syncOwnProfile` upserts `role: 'customer'`. Together these are unsuitable for staff authorization and may overwrite an existing staff role. Effective privileges and actual live trigger definitions are not verified.
2. **Wish/build-request reads include email-based ownership.** Migration 003 allows a matching auth email as an alternative to matching `customer_user_id` for reads. Guest rows can have no user UUID. A future private-sample path must use an authoritative verified account association and must not use client-provided email as its access check.
3. **Intake insert policies are broad.** The “Anyone can submit” RLS policies use `WITH CHECK (true)` for wish/build-request intake and requested apps. Current functions also use server-side Supabase credentials. These policies do not provide staff authorization and need a deliberate review before adding privileged state transitions.
4. **Internal notes are selected into the customer dashboard.** `DashboardPage.tsx` fetches `internal_notes` and displays it in preference to public requirements. The `build_requests` owner-select policy does not hide individual columns. Staff-only instructions or notes must be moved behind a separate server-authorized path or protected record/field design.
5. **Profile and service-role boundaries needed review.** At the original baseline, `netlify/functions/_supabase.ts` chose the service-role key when present, otherwise the anon key, and forwarded an incoming authorization header to its server client. Invalid-token handling has since been changed to fail closed, and ordinary server requests now use the anon key while a separate client uses the service-role key only for protected staff checks.
6. **Save and notification outcomes can diverge.** At the original baseline, `send-wish` inserted before sending mail and returned HTTP 500 if a send threw, so retrying could create another wish after the first was saved. Build request and child app rows are separate writes; child insertion failure can leave a parent row. Notification outbox/idempotency is not implemented. The email response handling was subsequently hardened in the checkpoint below; the separate-write and outbox limitations remain.
7. **There is no production sample security model yet.** No sample version table, private bucket, staff publication API, client artifact access endpoint, artifact checksum approval, expiry/revocation, or client-specific renderer access is present. Do not expose local worker endpoints or treat its preview URL as production access.
8. **The local header check is not staff identity.** The worker binds to `127.0.0.1:4318` and checks host plus a custom header. That reduces exposure to ordinary remote requests, but it does not authenticate an authorized staff member or protect against another local process. Current local jobs and files do not map to persisted production wishes.
9. **Lifecycle labels differ.** Migration 003 has project and wish enums that do not align with all client UI status labels. Existing legacy rows need an explicit mapping before a new lifecycle is added; accepting or marking a row “built” must not implicitly approve or publish a sample.
10. **Commercial infrastructure is only partially connected.** Orders/order items/deployments exist in migration 001, but the current checkout saves a quote/build request. No payment, order conversion, or implemented quote approval is present in the inspected app flow.

Repository facts above come from migrations and source only. They do not prove the live project's migration history, RLS enablement/force state, role/table grants, Auth settings, trigger definitions, Storage policies/buckets, Netlify environment, Resend configuration, or deployed code version.

## Read-only production verification for the owner

No production database was contacted. If production verification is needed, use the Supabase Dashboard for the correct project, open SQL Editor, and run only these `SELECT` statements. Do not paste credentials or query customer content into the Phase 0 report.

```sql
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'storage') and c.relkind in ('r', 'p')
order by n.nspname, c.relname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public', 'storage')
  and grantee in ('anon', 'authenticated', 'service_role')
order by table_schema, table_name, grantee, privilege_type;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

select role, count(*) as profile_count
from public.profiles
group by role
order by role;
```

Also compare the deployed migration history with the three repository migration files and inspect the current `on_auth_user_created` trigger/function definition in the dashboard. Review Auth signup metadata settings and Netlify environment variable *names and presence* without exposing values. These steps are owner-run read-only checks; they do not change database state.

## Consolidated roadmap and Phase 1 recommendation

| Phase | Scope | Phase 0 boundary |
| --- | --- | --- |
| 0 — Baseline and preservation | Current checkpoint, repository review, reproducible tests/build, architecture continuity | Completed here; no app behavior changed |
| 1 — Ownership and permissions | Secure staff role assignment; verified wish ownership/claiming; separate staff fields; establish lifecycle, audit and server authorization foundations | First implementation phase; fix role and internal-note exposure before staff controls |
| 2 — Client and staff workspaces | Client wish list/details/status; staff queue, clarification, refined instructions and notifications; remove generation controls from client experience | Reuse existing auth/intake and UI patterns where safe |
| 3 — Local generation and provider independence | Manual transfer, staff-only local generation, preserve Ollama worker, minimal provider-neutral contract, versioned artifact/provenance, internal preview and QA handoff | Worker prepares candidates only; staff QA and backend publication authorization are separate |
| 4 — Controlled sandbox publication | Private immutable storage, backend authorization/integrity checks, explicit staff approve/publish, exact-version client access, expiry/renew/revoke | No public bucket or local-worker publication authority |
| 5 — Revisions and commercial handoff | Version-linked revision requests and acceptance; idempotent link to existing build-request fulfillment | Acceptance is not payment/order completion |
| 6 — Future AI providers (deferred) | Add a provider only when separately authorized; same validation, sandbox/security, QA and provenance; intentional minimized data transfer | No remote provider or fallback in initial release |

Recommended Phase 1 scope: establish a trusted staff permission source independent of user-editable metadata; stop customer profile updates from setting staff roles; separate `internal_notes` and refined instructions from customer-readable records; replace email-only authorization for private wish/sample access with verified ownership; and define server-side authorization helpers and audit events. Keep guest intake if desired, but require an explicit verified account-claim step before private fulfillment access. Inventory effective production grants and policies first using the owner-only read-only checks above. No new staff UI, AI provider, Storage bucket, or publication behavior is needed in Phase 1 until these boundaries are in place.

## Security remediation prepared after the Phase 0 checkpoint

The follow-up code changes now prevent the client from using auth metadata or profile reads to obtain an application staff role. The signup trigger in migration `004_security_hardening.sql` assigns new profiles `customer`; profile client privileges exclude role reads/updates and client inserts. The migration also removes email-based wish/build-request reads, limits customer insert fields and owner UUIDs, and removes table-wide client reads so `internal_notes` is not selectable. `DashboardPage.tsx` now requests and displays requirements only. Netlify intake rejects malformed or invalid bearer tokens with HTTP 401 instead of treating them as guest submissions.

At the Phase 0 checkpoint, no production database was contacted. The owner later reported applying migrations 001 through 004 to the new Supabase project; that remains owner-reported and has not been independently verified. Existing production profile roles have not been audited. Treat staff checks as unavailable until the owner confirms migration 004 is active and explicitly assigns an internal account. Existing guest wish/request rows that are not linked to an authenticated user remain unclaimed and must not grant private sample access based on email alone.

## Phase 1 implementation checkpoint — ownership and permissions

The authenticated wish intake path derives `customer_user_id` from the verified Supabase bearer token. Guest submissions remain supported and are stored without an account owner; they do not qualify for private client sample access until a separate verified claim flow is implemented. The security-hardening migration limits client ownership and protects staff-managed fields, but its live production effect remains unverified.

`netlify/functions/_staff-auth.ts` provides a server-side `requireStaffUser` guard. It verifies the Supabase token, then reads the protected profile role through a dedicated privileged client. Only the `admin` role is treated as staff. Missing identity returns 401, a non-staff role returns 403, and missing privileged-key configuration or a failed role lookup returns 503. The privileged client never falls back to an anon key. The owner reports that the confirmed internal account was explicitly assigned `admin` in the new Supabase project; this was not done by application code.

No database migration was added or run in Phase 1. No production database, Netlify environment, or deployment was accessed. Tests cover valid and invalid tokens, customer denial, admin acceptance, and authorization lookup failure. The next phase can build staff/client workspaces on this permission boundary, but before any staff endpoint is deployed the owner should configure a server-only Supabase secret key (`SUPABASE_SECRET_KEY`) for the production Netlify Functions environment. The legacy `SUPABASE_SERVICE_ROLE_KEY` remains supported as a fallback.

The wish and build-request handlers now check Resend's returned `error` and require an accepted email ID. A notification failure is logged and returned as `notificationWarning` while the saved intake remains successful; the client confirmation screens tell the user not to submit again. This prevents a mail failure from making a persisted request appear unsaved and avoids a duplicate-producing client retry. It is not a durable outbox and does not retry delivery. The ordinary intake Supabase client now always uses the anon key, even when a privileged key is configured; only the dedicated staff client uses the secret key. A regression test verifies this separation.

## Phase 2 first slice — read-only staff wish queue

`netlify/functions/staff-wishes.ts` adds `GET /.netlify/functions/staff-wishes`, guarded by `requireStaffUser`. It returns a bounded, newest-first page of wish fields to admins, omits `internal_notes`, caps page size at 100 and offset at 1,000,000, and marks responses `Cache-Control: no-store`. It does not change wish state, start generation, publish samples, or add a staff UI. Four tests cover unauthenticated denial, customer denial, admin access, pagination caps, and the selected response fields. The owner reports adding `SUPABASE_SECRET_KEY` to Netlify; this environment setting and endpoint have not been independently checked or deployed.

The latest Node regression run passed **32/32 tests** across wish validation, authentication/staff authorization, client/privileged key separation, the staff wish endpoint, local generation, booking fixture, and email handling. `npm.cmd run test:local` separately passed **10/10** (overlapping local-generation tests). The production build passed (`tsc -b` plus Vite, 1,539 modules). `npm.cmd run lint` remains unavailable because the repository has no ESLint 9 flat config. `git diff --check` passed, with only existing line-ending notices.
