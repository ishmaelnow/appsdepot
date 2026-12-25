# Build local samples from wishes

Requires Node 24+ and a running Ollama installation with a local text-generation model.

```powershell
npm.cmd run dev:local
```

Open the Vite URL printed in the terminal and go to **Wish an App** (`/wish`). Fill in the title, description, and optional features. In **Build a local sample**, select an installed model and click **Build sample from this wish**. Contact details are not needed for this action. The normal **Submit App Wish** action still uses the existing Supabase/Netlify/email flow.

The local builder saves the idea and model selection, generates a prototype, checks markup and JavaScript syntax, and enables **Open sample**. If validation fails, it automatically asks the model to correct its output once, with specific feedback. The status becomes **repairing** during that correction. Rejected drafts are saved as local `rejected-<attempt>.json` diagnostics and never served as previews. Try the generated workflow yourself: syntax validation does not prove functional correctness. Generation and repair together time out after ten minutes. Cancel aborts the Ollama request; Retry reuses the saved wish. Only one build runs at a time.

The last job is restored from browser localStorage when you return to the page. Builds continue when the page closes while the worker remains running. Restarting the worker marks interrupted jobs as failed so they can be retried. Saved samples survive restarts; the UI currently restores only the last job, rather than providing a full history browser.

## Local architecture

- `local/server.mjs`: loopback-only worker on port 4318. Persists wishes and previews under `.local-samples/<uuid>/`; this directory is ignored by Git.
- `local/sample-core.mjs`: calls Ollama at `127.0.0.1:11434`, requests structured HTML/CSS/JavaScript, and validates output without executing it on the server. Uses Ollama's documented [generate endpoint](https://docs.ollama.com/api/generate).
- Vite proxies `/local-builder/api` to the worker. `npm run local:worker` also starts the worker independently alongside `npm run dev`.
- The wish page's builder is development-only. Production deployments keep the existing wish submission behavior and have no local generator UI.

Generated previews run in an iframe on the worker origin with a CSP sandbox. Local form validation and JavaScript submit handlers are allowed; `form-action 'none'` still blocks native form navigation and transmission. Previews cannot access the parent app, cookies, localStorage, network APIs, or external assets. State is in memory and resets on reload. Use fictional data. Generated code is never run through a shell, installed, or executed by Node; no project files outside the job folder are supplied to the model. Contact fields from the wish form are not sent to the local worker or model. Text included in the idea itself is sent to local Ollama.

This version generates static interactive prototypes, with no real authentication, payments, databases, hosting, or cloud synchronization. The preview is available only on this computer. No dependency on EASUP exists.

## Checks

```powershell
npm.cmd run test:local
node --experimental-strip-types --test tests/wish-validation.test.mjs
npm.cmd run build
```

Tests cover job persistence, cancel/retry, restart recovery, input validation, model filtering, rejected JavaScript, and preview isolation headers. They use a fake generator and do not call Ollama. A real model generation and browser interaction check are separate checks.

Verified during implementation: eight local-worker tests and three existing wish-validation tests passed. A real `gemma3:4b` reading-list sample passed validation after a retry. Headless Chrome confirmed model discovery, restoration of the saved wish, preview opening, adding a book, toggling read status, removing a book, and denied storage/network access. The first generation failed syntax validation and was withheld from preview as intended. These checks cover that sample; other generated apps still need their workflows tried manually.
