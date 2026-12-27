# Local generation and private wish samples

AppsDepot wishes are submitted and stored independently of local generation. A signed-in admin reviews a wish in the staff workspace, starts the existing Ollama worker on the staff computer, tests the generated sample, saves a private internal QA version, explicitly approves it, then explicitly publishes it. The local worker cannot approve or publish anything.

## Run staff generation locally

Requirements: Node 24+, the AppsDepot `.env.local` values already configured for local Netlify Functions, and a running Ollama installation with a local text model. Do not copy any service secret into the Vite client environment.

Open two PowerShell terminals in the repository folder:

```powershell
# Terminal 1: Vite plus local Netlify Functions
npm.cmd run dev:netlify

# Terminal 2: loopback-only Ollama worker
npm.cmd run local:worker
```

Open `http://localhost:5187/staff/wishes` and sign in using the internal account with the verified `admin` profile role. The generation controls appear only in the staff workspace after the server-authorized staff queue loads. The public `/wish` page has no generation control. Staff select Ollama, OpenAI, or Mistral for each build. Local models use Ollama; external models are available only when their API key is present in `.env.local-ai`. Before an external run, the staff member must confirm that external processing is authorized for that wish. AppsDepot sends the app title, refined instructions, category, audience, inspiration, and features; it excludes account and contact fields. External requests are billed by the provider. No provider fallback occurs. Saving a candidate creates an `internal_testing` version on the backend; it does not publish it. Open the saved artifact and test it, click **Approve after QA**, then separately click **Publish to linked customer**.

To enable an external provider, create the gitignored `.env.local-ai` file in the repository root and add only the local worker keys you need:

```text
OPENAI_API_KEY=your-openai-api-key
MISTRAL_API_KEY=your-mistral-api-key
```

Keep these keys on the staff computer. Do not add them to Netlify, Supabase, frontend `VITE_` variables, or Git. Restart `npm.cmd run local:worker` after changing the file. OpenAI API usage is separate from a ChatGPT subscription.

The staff defaults are `gpt-6.2-sol` on OpenAI and `mistral-small-2603` on Mistral. Estimated external cost is calculated from token usage using the current standard rates: [OpenAI](https://developers.openai.com/api/docs/pricing) and [Mistral](https://docs.mistral.ai/inference/pricing). Provider prices can change; the recorded amount is an estimate, not an invoice.

The worker is loopback-only on `127.0.0.1:4318`, calls Ollama at `127.0.0.1:11434`, and persists local jobs under ignored `.local-samples/<uuid>/`. Vite proxies local worker requests and Netlify Functions while in development. Use the staff route under `localhost:5187`; a deployed site cannot call a staff member's loopback worker. The deployed staff page can review and publish already-saved versions.

## Customer access

After explicit staff publication, the artifact HTML is stored in the private `wish_sample_versions` table. The customer dashboard lists published versions for wishes whose `customer_user_id` exactly matches the authenticated user. Opening a sample makes a fresh authenticated request; the server checks ownership, publication status, expiry, and SHA-256 integrity before returning it. The browser renders it in a sandboxed iframe with no same-origin access, network access, external resources, storage, or production credentials. Published previews default to 14 days; the customer can renew for another configured period, and staff can revoke access. Revisions become separate immutable artifact versions.

Private preview access requires migration `005_private_wish_samples.sql` in the Supabase project and deployment of the corresponding Netlify Functions and frontend. Migration `006_sample_generation_usage.sql` is additionally required before an external-provider draft can save its token usage and cost estimate. Both migration files are source-only until the owner reviews and applies them; no database migration or production deployment was performed as part of this provider change. Wishes submitted as guests have no trusted account association: staff must establish the correct verified account link before a private sample can be saved or published. Do not claim ownership from a matching email alone.

Ollama, OpenAI, and Mistral produce the same provider-independent HTML artifact. Each saved version records its provider, model, generation times and duration, associated wish, instruction revision, outcome, checksum, staff actions, and version. Usage and cost fields remain nullable in the existing schema. Published artifacts remain runnable after the chosen provider or generation computer is offline.

## Local worker behavior and safety

`local/sample-core.mjs` calls Ollama's documented [generate endpoint](https://docs.ollama.com/api/generate), OpenAI's Chat Completions API, or Mistral's Chat Completions API. All providers receive the same output schema and go through the same validation, repair, preview, staff QA, and publication path. The worker validates output without executing it on the server. If validation fails, it may attempt one repair using the same selected provider. It persists job status, supports cancellation and retry, marks interrupted jobs failed after restart, and serves only ready artifacts. Syntax validation does not establish functional correctness; staff must test the workflow.

Generated code is untrusted. The worker never installs or runs generated code in Node. Production upload and publication handlers independently validate the artifact and checksum. QA approval and publication are different admin-authorized requests. Database lifecycle functions perform status transitions and audit writes atomically. Customer preview endpoints do not accept a wish ID or email as proof of ownership.

This produces static interactive prototypes only; there is no real authentication, payment, database connection, or cloud synchronization inside a generated sample. State resets when the sample reloads. No dependency on EASUP exists.

## Checks

```powershell
npm.cmd run test:local
node --experimental-strip-types --test tests/wish-validation.test.mjs
node --experimental-strip-types --test tests/sample-artifact.test.mjs
npm.cmd run build
```

The local worker tests use an injected fake generator and do not call Ollama. The deterministic booking fixture can be checked with `node --test tests/booking-sandbox.test.mjs`; it covers required fields, service/stylist and appointment selection, confirmation and price, and Book Another reset. A real model generation and browser interaction check are separate manual checks.

Historical Phase 0 evidence: ten local-worker tests and three wish-validation tests passed; two booking fixture checks passed. A real `gemma3:4b` reading-list sample passed validation after a repair during the original implementation work. Headless Chrome previously confirmed a sample workflow and denied storage/network access, but its Phase 0 rerun was blocked by a Windows GPU-process permission error. Those historical checks are not current results for the staff workflow.
