# AppsDepot manual test plan

Prepared from repository inspection on 2026-09-28. **Execution status: not run.** This is a runnable test guide, not a browser test report. Record actual results separately; source inspection does not establish a pass.

## Scope and inspected behavior

AppsDepot is a React/Vite catalog for custom app builds. The purchase-shaped flow is **catalog → Build Tray → build request → quote/project tracking**; checkout does not collect payment. Catalog entries and reviews come from `src/data/mockData.ts`. Build requests, wishes, profiles, and sessions use Supabase; Netlify functions save intake data and send Resend notifications.

Inspected: routes in `src/App.tsx`, all main page flows, catalog filters/cards, navigation, auth and tray contexts, intake functions, Supabase migrations, and automated wish-validation test source.

Important boundaries:

- Public `/demo/:slug` pages are simulations: fields are read-only, submission changes local UI state, operator queues are predefined, and refresh resets the simulation. They do not create real appointments or send notifications.
- The Build Tray persists under localStorage key `appsdepot.buildTray`; it is browser-local, not account-specific.
- Wishlist votes are component state only and reset on reload. Recent wishes are queried through the current user's database permissions, not a public community feed.
- Development mode includes an independent local Ollama wish builder. See [local setup and checks](LOCAL_WISH_BUILDER.md). Public catalog samples remain predefined simulations.
- No payment processing, quote approval action, or password reset implementation should be certified by this suite.

## Setup and test data

1. Record commit/worktree version, URL, date, tester, browser/version, viewport, and environment mode. This repository may include uncommitted changes; record those too.
2. Use a test browser profile. Open DevTools Console and Network, enable Preserve log, and record unexpected errors without including tokens in evidence.
3. For frontend-only checks, install dependencies with `npm.cmd ci` if needed, then run:

   ```powershell
   npm.cmd run dev -- --port 5174 --strictPort
   ```

   Open `http://127.0.0.1:5174`. Catalog, tray, and public simulations work without Supabase. Missing integrations mean integration cases are **Blocked**, not Passed.
4. For integrated checks, use a test Netlify deployment or `npm.cmd run dev:netlify` with Netlify CLI available; open the URL it prints. Plain Vite does not serve Netlify functions. Configure a test Supabase project with migrations `001`, `002`, and `003` applied in order. Configure frontend `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; configure server `SUPABASE_URL` and appropriate server key per `.env.example`. Keep service-role keys server-side. Restart after environment changes.
5. Configure auth redirect URLs for the test origin and `/auth`. If using `VITE_APP_URL`, ensure it points to that origin. Have two confirmed customer accounts A and B, plus a new email for signup testing.
6. Configure Resend with a valid sender and tester-controlled `RESEND_TO_EMAIL` and customer inbox. Submitting forms sends actual emails; use test recipients rather than the repository's default business address.
7. Use a unique marker such as `QA-20260928-01`: name `QA Tester`, company `QA-20260928-01`, requirements `QA-20260928-01: booking with staff selection and reminders.`, and wish title `QA-20260928-01 Appointment Reminder`. Use an inbox you control, and select any displayed budget/timeline values. Use `/app/barber-booking-app` and `/app/custom-app-blueprint` as catalog fixtures.
8. Start with an empty tray by removing entries in `/cart`. For storage recovery cases, change only `appsdepot.buildTray` in this test profile.

Priority: **P0** core flow/data protection; **P1** regression; **P2** extended checks. Unless stated otherwise, begin signed out with network access enabled. Each case is independently repeatable with a fresh QA marker where it saves data.

## Quick smoke test (about 15 minutes, configured environment)

- [ ] Open `/`, navigate to `/store`, search `barber`, and open Barber Booking App.
- [ ] Open its sample, submit the simulated request, and switch to Operator View.
- [ ] Add the app to the tray; refresh and confirm it remains exactly once.
- [ ] Sign in as A, submit a build request, and record its request number.
- [ ] Confirm the tray cleared and the request appears in `/dashboard` after reload.
- [ ] Submit a wish and record its wish number; check both test inboxes and saved records.
- [ ] Sign out; dashboard must show the sign-in prompt.
- [ ] Repeat navigation and tray checks at a 390-pixel viewport; inspect Console for errors.

Use the detailed cases below for acceptance and failures; smoke completion alone is not full release sign-off.

## Catalog, routing, and public demos

| ID / priority | Steps | Expected result |
| --- | --- | --- |
| CAT-01 / P1 | Open `/`. Use logo, All Apps, New Arrivals, aisle menu, How It Works, Wish an App, tray, and sign-in links. Follow home/category/footer catalog links. | Each opens the relevant page; browser Back/Forward works; menus close appropriately after selection. No dead primary CTA or unexpected Console error. |
| CAT-02 / P1 | Open `/store`; search `barber`, then `BARBER`, then `qa-no-match-98765`; clear search. | Case-insensitive name search finds Barber Booking App; unmatched search shows an empty state and zero count; clearing restores results. |
| CAT-03 / P1 | Combine a category with each size filter; clear each selection. Open `/category/booking-scheduling`. | Every result matches all selected filters; count matches cards. Category page shows the correct aisle and only its apps. Empty combinations do not crash. |
| CAT-04 / P1 | Select Featured, Top Rated, Most Delivered, Newest, and Price: Low to High. Compare visible card data with `mockData.ts` where needed. | Featured/new entries group first for their sorts; rating and delivered count descend; numeric prices ascend. Current implementation treats null price as zero, so Get a Quote may appear first; it must not display as free or $0. Ties need no special ordering. |
| CAT-05 / P1 | Direct-open `/store?q=barber`, `/store?filter=featured`, `/store?filter=new`, and `/store?sort=rating`. Navigate back to plain `/store` using in-app links and Back/Forward. | Query-driven filters/sort apply; cards reflect the URL. Flag stale search/sort that survives removal of its query parameter. |
| CAT-06 / P1 | Open Barber Booking App detail; inspect features, pricing, stack, build time, vendor, reviews toggle, breadcrumbs, related apps, and sample links. Open Custom App Blueprint detail. | Values agree with catalog data; reviews expand/collapse; related links open their own details; null pricing renders Get a Quote consistently. |
| CAT-07 / P1 | Open `/app/qa-missing`, `/demo/qa-missing`, and `/category/qa-missing`. Follow recovery links. Also open `/qa-missing`. | Known parameterized routes show App/Demo/Aisle not found with working catalog recovery. An arbitrary unknown route should provide usable recovery; current router has no catch-all, so record the resulting gap. |
| DEMO-01 / P1 | Open `/demo/barber-booking-app`. Inspect customer fields; select its request button; switch among Customer, Operator, and Admin views; select workflow steps and operator Update buttons. Reload. | Read-only sample fields remain read-only. Submission shows Sample request created and step 2. Update changes the selected workflow step; admin shows sample metrics/features. Reload resets the simulation. No intake request or payment occurs. |
| DEMO-02 / P1 | Open a second catalog demo via its detail page. Add it using Customize This App, repeat the click, then open the tray. Visit public demos and navigation looking for internal generation controls. | Demo content corresponds to the selected app; repeated add does not duplicate it. Public pages do not expose generation controls, workspace paths, approvals, or logs. |

## Build Tray and request submission

| ID / priority | Steps | Expected result |
| --- | --- | --- |
| TRAY-01 / P0 | Empty the tray; open `/cart`, then `/checkout`. Follow Browse Apps. Add Barber Booking App from its catalog card. | Empty states appear without errors. Card action adds the app and opens `/cart`; navbar count is 1. |
| TRAY-02 / P0 | Add a second app. Revisit the first card and use its tray action; add the first again from its demo. Reload and reopen the browser on the same origin. | Exactly two distinct apps remain with correct names/prices/build times. Card action for an existing item opens the tray; demo re-add is idempotent. Data persists across reload/browser restart. |
| TRAY-03 / P1 | On app detail, activate the tray action twice starting absent. Then add two apps and remove one using the cart trash control; remove the last. | Detail action toggles add/remove. Cart removal affects only the chosen app, updates count, and eventually shows the empty state. |
| TRAY-04 / P2 | Set `appsdepot.buildTray` to invalid JSON, reload; repeat with `{}`. Then try `[{}]` in the isolated test profile; remove the key to recover. | Invalid JSON/non-array data falls back to empty. Malformed array entries should not crash the app; current code only validates the outer array, so record any crash as a defect. |
| REQ-01 / P0 | Add two apps and open checkout. Leave budget/timeline unselected; then select both and submit with missing name, invalid email, or missing requirements. | Submit is disabled until budget and timeline are selected. Native validation blocks missing required fields and invalid email; no request is saved. Optional contact/company/stack can be blank. |
| REQ-02 / P0 | Sign in as A before opening checkout. Fill all fields with a fresh QA marker and submit once on the integrated environment. Inspect Network, success screen, database, and inboxes. | Loading prevents repeated clicks. Success shows an `AD-` request number and both submitted apps; tray clears and stays empty after reload. Exactly one `build_requests` row and two linked `build_request_apps` rows exist with correct values and owner; normal function path has source `website`. Both team and customer test inboxes receive the same reference. No payment is requested. |
| REQ-03 / P0 | Repeat a valid request signed out with a controlled email. Later sign in with that email and open dashboard. | Guest request saves on a correctly configured server; signed-in matching email can view it under the migration's ownership policy. A different customer cannot view it. Record separately if guest saving fails because the server lacks the necessary database permissions. |
| REQ-04 / P1 | As A, block only `/.netlify/functions/send-build-request` in DevTools and submit a fresh valid request with Supabase reachable. | Direct Supabase fallback attempts the save. On success it shows a reference, clears tray, and stores source `website-direct`; no Resend notification is expected from this fallback. If database policy prevents the save, an error appears and tray remains. Check for partial records before retrying. |
| REQ-05 / P0 | Prepare a valid request, block both the function and Supabase requests, and submit. Restore network and retry once. | Failure keeps form values and tray, displays an error, and re-enables submission. Successful retry saves once and clears tray. Record duplicate/partial rows rather than accepting a success message alone. |
| REQ-06 / P0 | In a disposable backend fixture, force requested-app insertion to fail after the parent request saves, or use a test proxy to lose the response after a save. Submit once, then inspect all rows with the marker before retrying. | Acceptance target: no silent duplicate/partial request. Current function and fallback perform separate writes with no idempotency key, so this is a risk test likely to expose orphan or duplicate parents. Mark Blocked if fault injection is unavailable. |

## Authentication and dashboard

| ID / priority | Steps | Expected result |
| --- | --- | --- |
| AUTH-01 / P0 | Open `/auth`, toggle Sign Up/Sign In; try blank fields, malformed email, password shorter than six characters, then wrong credentials. | Signup adds required Full Name; validation prevents invalid forms. Wrong credentials show an error without signing in; controls recover for retry. |
| AUTH-02 / P0 | Sign up with a fresh controlled email. If confirmation is required, follow the newest email link. Sign out and sign back in; reload `/dashboard`. | Confirmation-required signup explains the next step and does not falsely authenticate. Valid confirmation/sign-in reaches dashboard; profile name/email match; session survives reload. If confirmation is disabled, immediate sign-in is expected; record that configuration. |
| AUTH-03 / P1 | Sign up with an existing account; test an expired confirmation link. Use Resend Confirmation Email first without email, then with the signup address, and follow the new message. | Existing-account response does not create a duplicate. Expired callback shows recovery guidance; resend requires an email and reports acceptance/error. Successful callback removes sensitive callback parameters from the URL. |
| AUTH-04 / P0 | Sign out through the account menu; reload dashboard. In an unconfigured frontend environment attempt sign-in. | Signed-out dashboard shows Sign in to view your projects; no prior customer's cards remain. Missing backend configuration reports a connection error without a fake session. |
| DASH-01 / P0 | As A, open dashboard after REQ-02; reload. Compare request number, app details, status, quote, and counts with the database. Repeat using an account with no requests. | Only accessible requests appear, newest first. New request is Submitted. Empty account gets an empty state. Dashboard totals agree with returned data. |
| DASH-02 / P0 | With test-admin access, prepare A-owned rows in submitted, reviewing, quoted, approved, building, testing, delivered, and cancelled states; include a quote and a controlled delivered URL. Reload as A. | Status labels and progress match each state; delivered reaches 100%, cancelled 0%. Delivered link opens the configured test destination. This UI displays backend state; it does not itself approve quotes or advance projects. |
| DASH-03 / P0 | Sign in as B in a separate profile. Open dashboard and inspect its Supabase response; attempt a read for A's known request ID using B's session. Repeat signed out. | A's rows and linked app data are absent/denied for B and anonymous reads. Check response data as well as visible cards because the dashboard query depends on row-level security. |
| DASH-04 / P1 | While signed in, block the build_requests read and reload dashboard; restore access and reload. | Read error appears rather than fabricated project data; recovery displays real requests. Check direct authenticated reload for prolonged sign-in flicker or missing checkout name/email prefill. |

## Wishlist and notification behavior

| ID / priority | Steps | Expected result |
| --- | --- | --- |
| WISH-01 / P1 | Open `/wish`. Try missing title/description/name and invalid email. Add feature rows to eight; remove back to one; fill surviving rows and leave one blank. | Required validation blocks submission. Feature list starts with three rows, allows at most eight and at least one, and retains correct values when removing a middle row. |
| WISH-02 / P0 | As A, submit a fresh wish with all fields on the integrated environment; record request/response, database row, and email results. Select View All Wishes. | Success includes a `WISH-` number, correct title/description, and one matching row. Empty feature strings are omitted. Both test inboxes receive the reference. Returning to wishes reloads accessible recent wishes; the form currently retains its values. |
| WISH-03 / P1 | Repeat with only required fields and blank feature entries, then repeat signed out using a new marker. | Optional fields do not block saving; feature array may be empty. Guest save works with configured server permissions. Do not require guests to see the saved wish in the list: current SELECT policies restrict visibility. |
| WISH-04 / P1 | With accessible wishes, toggle a vote twice, then vote and reload. Inspect recent wish ordering with more than six accessible rows. | Toggle changes local appearance; reload resets it and sends no persistent vote update. List shows at most six newest accessible wishes. Cross-user community visibility is not implemented. |
| WISH-05 / P1 | Block `/.netlify/functions/send-wish`; submit valid values. Restore and retry after verifying no row saved. | Failure shows an error and preserves form/features; no success screen. Unlike checkout, wish submission has no direct Supabase fallback. |
| WISH-06 / P1 | On disposable test rows, set each database wish status: new, reviewing, accepted, planned, built, declined. Reload the list as its owner. | Acceptance target: meaningful labels matching saved statuses without a crash. Current UI recognizes new, under_review, in_progress, delivered and otherwise falls back to New Wish; record incorrect labels as defects. |
| MAIL-01 / P1 | In a test environment simulate provider failure, then submit one build request and one wish with separate markers. Inspect database and API responses before retrying. | Saved data must be accounted for even when mail fails. A thrown send error returns success plus warning for build requests, but 500 for wishes after saving. UI currently ignores build warnings; wish retry can duplicate the saved row. Log these behaviors and verify actual delivery separately: HTTP 200 alone is not email evidence. |

## Layout, accessibility, and deployment

| ID / priority | Steps | Expected result |
| --- | --- | --- |
| UX-01 / P1 | Repeat home → store → detail → demo → tray → checkout and wish/auth/dashboard at widths 390, 768, and 1440 pixels, plus desktop 200% zoom. | No horizontal overflow, clipped primary actions, overlapping sticky content, or unreadable fields. Mobile menu opens/closes and reaches all primary routes. |
| UX-02 / P1 | Use only Tab/Shift+Tab/Enter/Space for navigation, filters, menus, tray removal, forms, and demo tabs. Inspect input and icon-button accessible names with browser accessibility tools. | Visible focus, logical order, operable controls, associated field labels, and meaningful button names. Errors/success are discoverable without relying solely on color. Record inaccessible controls rather than assuming visible text creates a programmatic label. |
| UX-03 / P2 | Enter punctuation, accented characters, long text, and literal `<b>QA</b>` in intake text fields. Inspect success pages, dashboard, and test emails. | Text remains readable, layouts remain usable, and HTML-like input displays as text rather than markup. No unintended script execution or malformed notification layout. |
| DEPLOY-01 / P1 | On the Netlify test deployment, direct-open and hard-refresh `/store`, `/app/barber-booking-app`, `/demo/barber-booking-app`, `/cart`, `/wish`, and `/dashboard`. | SPA fallback loads the intended route. Assets load; function paths return function responses rather than SPA HTML. |

## Findings from inspection to track during execution

These are source observations or risks, not claims that browser tests have already failed:

- `AuthPage.tsx` Forgot your password and footer Privacy Policy/Terms links use `href="#"` placeholders.
- `WishPage.tsx` status names disagree with migration `003`; most saved lifecycle states display the fallback New Wish label.
- Checkout retries any function failure through a direct Supabase save. Parent/app writes are not transactional, and submissions have no idempotency token. Test partial writes and duplicates explicitly.
- Direct anonymous Supabase insert-and-return can fail under SELECT ownership policies; it is not a reliable substitute for the server-backed guest path.
- Wish email exceptions return failure after the wish is stored. Both mail functions await Resend calls without inspecting returned provider error objects; verify inbox/provider evidence.
- Dashboard fetches and displays `internal_notes` in preference to requirements. Seed a synthetic note and review whether that exposure is intended before treating it as client-safe content.
- Store query removal may leave stale filters; tray loading validates only that stored data is an array; the router has no general not-found route.
- Shared-browser tray state survives account changes. Check and document this behavior; do not mistake it for server-side customer-data isolation.

## Results and completion

Copy one row per case into a test run record. Use **Not run / Pass / Fail / Blocked / Not applicable**; explain every Blocked or Not applicable result.

| Case ID | Status | Actual result | Evidence / issue | Browser / environment |
| --- | --- | --- | --- | --- |
| Example: REQ-02 | Not run | | | |

For failures, capture exact route, prerequisites, reproducible steps, expected/actual behavior, Console/Network evidence, and QA reference number. Redact passwords, session tokens, keys, and unrelated customer data.

Completion criteria: all applicable P0 cases pass, remaining failures are documented with an owner, and blocked integrations remain explicitly unverified. Do not certify mail from a success screen, persistence from a simulated demo, or authorization from hidden UI alone.

Cleanup: restore request blocking/network and test environment settings; sign out; remove the test tray key if needed. Remove only records identified by this run's QA markers using the test backend's normal admin process.
