import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

interface Brief { title: string; description: string; features: string[]; categoryName?: string; targetUsers: string; inspiration: string }
interface ProviderChoice { id: string; label: string; models: string[]; available: boolean; external: boolean }
interface Job {
  id: string
  wishId: string | null
  wishNumber: string
  provider: string
  model: string
  usage?: { input_tokens: number; output_tokens: number; total_tokens: number } | null
  instructionRevision: number
  generationInstructions: string
  status: string
  outcome: string | null
  durationMs: number | null
  error: string | null
  previewUrl: string
  brief: Brief
}
interface SampleVersion {
  id: string
  wish_id: string
  version_number: number
  provider: string
  model: string
  generation_instructions: string
  generation_started_at: string | null
  generation_completed_at: string
  generation_duration_ms: number | null
  instruction_revision: number
  usage_metadata?: Record<string, unknown> | null
  estimated_cost?: number | string | null
  status: 'internal_testing' | 'approved' | 'published' | 'superseded' | 'revoked'
  created_at: string
  approved_at: string | null
  published_at: string | null
  expires_at: string | null
}

const active = (job: Job | null) => Boolean(job && ['queued', 'generating', 'repairing', 'validating'].includes(job.status))
const localRequest = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`/local-builder/api${path}`, {
    method,
    headers: { 'X-AppsDepot-Local': '1', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(data?.error || 'Local builder is unavailable. Start npm run local:worker and reconnect.')
  return data
}

export default function LocalWishBuilder({ wishId, wishNumber, brief, sampleVersions, onSamplesChanged, allowLocalGeneration }: {
  wishId: string
  wishNumber: string
  brief: Brief
  sampleVersions: SampleVersion[]
  onSamplesChanged: () => void
  allowLocalGeneration: boolean
}) {
  const storageKey = `appsdepot.localWishJob.${wishId}`
  const [providers, setProviders] = useState<ProviderChoice[]>([])
  const [provider, setProvider] = useState('ollama')
  const [model, setModel] = useState('')
  const [externalAuthorized, setExternalAuthorized] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const [generationInstructions, setGenerationInstructions] = useState(brief.description)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [previewSrcDoc, setPreviewSrcDoc] = useState('')
  const [previewTitle, setPreviewTitle] = useState('Sample preview')
  const [editingSample, setEditingSample] = useState<SampleVersion | null>(null)
  const [editedHtml, setEditedHtml] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState('')
  const [actingOn, setActingOn] = useState('')
  const previewDialog = useRef<HTMLDialogElement>(null)
  const editDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (showPreview) previewDialog.current?.showModal() }, [showPreview])
  useEffect(() => { if (editingSample) editDialog.current?.showModal() }, [editingSample])

  async function staffToken() {
    const { data: { session }, error: sessionError } = await supabase?.auth.getSession() ?? { data: { session: null }, error: null }
    if (sessionError || !session?.access_token) throw new Error('Sign in with your AppsDepot staff account before saving or reviewing a sample.')
    return session.access_token
  }

  async function connect() {
    setBusy(true); setError('')
    try {
      const health = await localRequest('/health')
      const choices: ProviderChoice[] = health.providers ?? [{ id: 'ollama', label: 'Ollama (local)', models: health.models ?? [], available: true, external: false }]
      setProviders(choices)
      const available = choices.filter(choice => choice.available)
      const preferred = available.find(choice => choice.id === provider) ?? available.find(choice => choice.id === 'ollama')
      setProvider(preferred?.id ?? '')
      setModel(previous => preferred?.models.includes(previous) ? previous : preferred?.models.find(name => name.startsWith('qwen')) ?? preferred?.models[0] ?? '')
      setConnected(true)
      let saved: string | null = null
      try { saved = localStorage.getItem(storageKey) } catch { /* Storage is optional. */ }
      if (saved) {
        try {
          const restored = await localRequest(`/jobs/${encodeURIComponent(saved)}`)
          if (restored.wishId === wishId) setJob(restored)
          else localStorage.removeItem(storageKey)
        } catch (restoreError) {
          setError(restoreError instanceof Error ? restoreError.message : 'Unable to restore the last local sample.')
        }
      }
    } catch (connectError) {
      setConnected(false)
      setError(connectError instanceof Error ? connectError.message : 'Unable to connect to the local builder.')
    } finally { setBusy(false) }
  }

  useEffect(() => {
    if (!job || !active(job)) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await localRequest(`/jobs/${job.id}`)
        if (!disposed) { setJob(next); setError('') }
      } catch (pollError) {
        if (!disposed) setError(pollError instanceof Error ? pollError.message : 'Unable to refresh sample status.')
      }
      if (!disposed) timer = setTimeout(poll, 2000)
    }
    timer = setTimeout(poll, 1000)
    return () => { disposed = true; clearTimeout(timer) }
  }, [job?.id, job?.status])

  async function build(retry = false) {
    setBusy(true); setError(''); setShowPreview(false); setPreviewSrcDoc('')
    try {
      const instructionRevision = Math.max(0, ...sampleVersions.map(sample => sample.instruction_revision)) + 1
      const next = await localRequest(retry && job ? `/jobs/${job.id}/retry` : '/jobs', 'POST', retry ? undefined : {
        ...brief,
        description: generationInstructions.trim(),
        generationInstructions: generationInstructions.trim(),
        instructionRevision,
        provider,
        model,
        externalTransmissionAuthorized: externalAuthorized,
        wishId,
        wishNumber,
      })
      setJob(next)
      try { localStorage.setItem(storageKey, next.id) } catch { /* The local worker still persists this job. */ }
    } catch (buildError) { setError(buildError instanceof Error ? buildError.message : 'Unable to start sample.') }
    finally { setBusy(false) }
  }

  async function cancel() {
    if (!job) return
    setBusy(true)
    try { await localRequest(`/jobs/${job.id}`, 'DELETE') }
    catch (cancelError) { setError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel.') }
    finally { setBusy(false) }
  }

  async function openSavedSample(sample: SampleVersion) {
    setActingOn(sample.id); setError('')
    try {
      const token = await staffToken()
      const response = await fetch(`/.netlify/functions/staff-sample-preview?versionId=${encodeURIComponent(sample.id)}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error(`Sample preview is unavailable (${response.status}).`)
      setPreviewSrcDoc(await response.text())
      setPreviewTitle(`${wishNumber} · Version ${sample.version_number}`)
      setShowPreview(true)
    } catch (previewError) { setError(previewError instanceof Error ? previewError.message : 'Unable to open the saved sample.') }
    finally { setActingOn('') }
  }

  async function editSavedSample(sample: SampleVersion) {
    setActingOn(sample.id); setError(''); setEditError('')
    try {
      const token = await staffToken()
      const response = await fetch(`/.netlify/functions/staff-sample-preview?versionId=${encodeURIComponent(sample.id)}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error(`Sample source is unavailable (${response.status}).`)
      setEditedHtml(await response.text())
      setEditingSample(sample)
    } catch (editLoadError) { setError(editLoadError instanceof Error ? editLoadError.message : 'Unable to load sample source.') }
    finally { setActingOn('') }
  }

  async function saveEditedSample() {
    if (!editingSample || !editedHtml.trim()) return
    setSavingEdit(true); setEditError('')
    try {
      const token = await staffToken()
      const timestamp = new Date().toISOString()
      const instructionRevision = Math.max(0, ...sampleVersions.map(sample => sample.instruction_revision)) + 1
      const response = await fetch('/.netlify/functions/staff-sample-version', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wishId,
          jobId: crypto.randomUUID(),
          generationInstructions: `Manual HTML edit based on version ${editingSample.version_number}`,
          html: editedHtml,
          provider: 'manual',
          model: 'staff-html-editor',
          durationMs: 0,
          instructionRevision,
          outcome: 'ready',
          startedAt: timestamp,
          completedAt: timestamp,
        }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || `Edited draft could not be saved (${response.status}).`)
      setEditingSample(null); setEditedHtml(''); onSamplesChanged()
    } catch (saveError) {
      setEditError(saveError instanceof Error ? saveError.message : 'Edited draft could not be saved.')
    } finally { setSavingEdit(false) }
  }

  function downloadEditedHtml() {
    if (!editingSample) return
    const blobUrl = URL.createObjectURL(new Blob([editedHtml], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = `${wishNumber.toLowerCase()}-version-${editingSample.version_number}.html`
    link.click()
    URL.revokeObjectURL(blobUrl)
  }

  async function loadEditedHtml(file?: File) {
    if (!file) return
    if (file.size > 250_000) {
      setEditError('That HTML file is too large. Sample artifacts must be no more than 250 KB.')
      return
    }
    setEditError('')
    setEditedHtml(await file.text())
  }

  async function saveDraft() {
    if (!job || job.status !== 'ready') return
    setBusy(true); setError('')
    try {
      const artifact = await localRequest(`/jobs/${job.id}/artifact`)
      if (artifact.wishId !== wishId || artifact.outcome !== 'ready') throw new Error('The local artifact does not match this wish or is not ready.')
      const token = await staffToken()
      const response = await fetch('/.netlify/functions/staff-sample-version', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(artifact),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || `Could not save sample draft (${response.status}).`)
      onSamplesChanged()
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Could not save the sample draft.') }
    finally { setBusy(false) }
  }

  async function sampleAction(sample: SampleVersion, action: 'approve' | 'publish' | 'revoke') {
    setActingOn(sample.id); setError('')
    try {
      const token = await staffToken()
      const response = await fetch('/.netlify/functions/staff-sample-action', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleId: sample.id, action }),
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || `Sample action failed (${response.status}).`)
      onSamplesChanged()
    } catch (actionError) { setError(actionError instanceof Error ? actionError.message : 'Sample action failed.') }
    finally { setActingOn('') }
  }

  return <section className="bg-orange-50 border border-orange-200 rounded-xl p-5 space-y-4" aria-label={`Local sample builder for ${wishNumber}`}>
    {allowLocalGeneration && <>
    <div>
      <h3 className="text-lg font-bold text-depot-black">Build local sample</h3>
      <p className="mt-2 text-sm text-stone-600">Staff-controlled generation for {wishNumber}. The local worker cannot approve or publish a build.</p>
    </div>
    <details className="rounded-lg border border-orange-200 bg-white p-3">
      <summary className="cursor-pointer text-sm font-semibold">Original client description</summary>
      <p className="mt-2 whitespace-pre-wrap text-sm text-stone-600">{brief.description}</p>
    </details>
    <label className="block text-sm font-medium">Staff generation instructions
      <textarea value={generationInstructions} maxLength={4000} onChange={event => setGenerationInstructions(event.target.value)} disabled={busy || active(job)} rows={5} className="mt-1 block w-full rounded-lg border border-stone-300 bg-white p-3 text-sm font-normal" />
      <span className="mt-1 block text-xs font-normal text-stone-500">These instructions are stored with the generated version. The original client submission remains unchanged.</span>
    </label>
    {connected && <label className="block text-sm font-medium">Generation provider
      <select value={provider} disabled={busy || active(job)} onChange={event => {
        const selected = providers.find(choice => choice.id === event.target.value)
        setProvider(event.target.value)
        setModel(selected?.models[0] ?? '')
        setExternalAuthorized(false)
      }} className="mt-1 block w-full rounded-lg border p-2">
        <option value="">Choose a provider</option>
        {providers.filter(choice => choice.available).map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select>
    </label>}
    {connected && (() => {
      const selectedProvider = providers.find(choice => choice.id === provider)
      return selectedProvider && <>
        <label className="block text-sm font-medium">Model
          <select value={model} disabled={busy || active(job)} onChange={event => setModel(event.target.value)} className="mt-1 block w-full rounded-lg border p-2">
            {selectedProvider.models.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        {selectedProvider.external && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          <p>Choosing {selectedProvider.label} sends the app title, staff instructions, category, audience, inspiration, and features to that provider. Account and contact fields are excluded. Keep personal, confidential, and credential data out of the instructions. This is a paid external API and usage is billed by the provider.</p>
          <label className="mt-2 flex items-start gap-2 font-normal">
            <input type="checkbox" checked={externalAuthorized} disabled={busy || active(job)} onChange={event => setExternalAuthorized(event.target.checked)} />
            <span>I confirm external processing is authorized for this wish.</span>
          </label>
        </div>}
      </>
    })()}
    {connected && !providers.some(choice => choice.available) && <p className="text-sm">No generation provider is available. Start Ollama or configure a local API key, then reconnect.</p>}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={busy || active(job) || !model || !brief.title.trim() || !generationInstructions.trim() || (providers.find(choice => choice.id === provider)?.external && !externalAuthorized)} onClick={() => void build()} className="rounded-lg bg-depot-orange px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Please wait…' : 'Build sample from this wish'}</button>
      <button type="button" disabled={busy} onClick={() => void connect()} className="text-sm underline">{connected ? 'Reconnect providers' : 'Connect local builder'}</button>
    </div>
    <p className="text-xs text-stone-500">Generation may take several minutes. Samples use fictional data and reset when reloaded.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {job && <div className="space-y-3 border-t border-orange-200 pt-4">
      <p className="font-semibold">{job.brief.title} <span className="text-xs font-normal">{job.wishNumber}</span></p>
      <p role="status" className="capitalize">{job.status}</p>
      {job.status === 'repairing' && <p className="text-sm text-stone-600">The first draft needs a correction. The model is fixing it automatically.</p>}
      {job.error && <p role="alert" className="text-sm text-red-700">{job.error}</p>}
      {active(job) && <button type="button" disabled={busy} onClick={() => void cancel()} className="underline">Cancel build</button>}
      {['failed', 'cancelled'].includes(job.status) && <button type="button" disabled={busy} onClick={() => void build(true)} className="underline">Retry saved wish</button>}
      {job.status === 'ready' && <>
        <p className="text-xs text-stone-600">Provider: {job.provider} · Model: {job.model} · Build: {job.durationMs === null ? 'unknown duration' : `${Math.ceil(job.durationMs / 1000)}s`} · Instruction revision: {job.instructionRevision}</p>
        <p className="text-xs text-stone-600">Syntax checks passed. Test the workflow before you save it for QA.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { setPreviewSrcDoc(''); setPreviewTitle(`${job.brief.title} · Sample`); setShowPreview(true) }} className="rounded-lg bg-depot-black px-4 py-2 text-white">Open local sample</button>
          <button type="button" disabled={busy} onClick={() => void saveDraft()} className="rounded-lg border border-stone-400 bg-white px-4 py-2 font-semibold disabled:opacity-50">{busy ? 'Saving…' : 'Save draft for internal QA'}</button>
        </div>
      </>}
    </div>}
    </>}
    {!allowLocalGeneration && <h4 className="font-semibold text-sm">Published sample controls · {wishNumber}</h4>}
    {!allowLocalGeneration && error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {sampleVersions.length > 0 && <div className="space-y-2 border-t border-orange-200 pt-4">
      <h4 className="font-semibold text-sm">Saved sample versions</h4>
      {sampleVersions.map(sample => <div key={sample.id} className="rounded-lg border border-orange-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">Version {sample.version_number} · <span className="capitalize">{sample.status.replace(/_/g, ' ')}</span></p>
          <p className="text-xs text-stone-500">{sample.provider} / {sample.model}</p>
        </div>
        {sample.expires_at && <p className="mt-1 text-xs text-stone-500">Preview expires {new Date(sample.expires_at).toLocaleString()}</p>}
        <p className="mt-1 text-xs text-stone-500">Instruction revision {sample.instruction_revision} · Saved {new Date(sample.generation_completed_at).toLocaleString()}</p>
        {sample.usage_metadata && <p className="mt-1 text-xs text-stone-500">External processing confirmed · {Number(sample.usage_metadata.input_tokens ?? 0).toLocaleString()} input / {Number(sample.usage_metadata.output_tokens ?? 0).toLocaleString()} output tokens{sample.estimated_cost !== null && sample.estimated_cost !== undefined ? ` · estimated $${Number(sample.estimated_cost).toFixed(6)}` : ''}</p>}
        <details className="mt-2 text-xs text-stone-600">
          <summary className="cursor-pointer font-semibold">Staff generation instructions</summary>
          <p className="mt-1 whitespace-pre-wrap">{sample.generation_instructions}</p>
        </details>
        <div className="mt-2 flex flex-wrap gap-2">
          {!['revoked', 'superseded'].includes(sample.status) && <button type="button" disabled={actingOn === sample.id} onClick={() => void openSavedSample(sample)} className="text-sm font-medium text-depot-orange underline">Preview saved artifact</button>}
          {!['revoked', 'superseded'].includes(sample.status) && <button type="button" disabled={actingOn === sample.id} onClick={() => void editSavedSample(sample)} className="text-sm font-medium text-depot-orange underline">Edit HTML</button>}
          {sample.status === 'internal_testing' && <button type="button" disabled={actingOn === sample.id} onClick={() => void sampleAction(sample, 'approve')} className="rounded bg-depot-black px-3 py-1.5 text-xs font-semibold text-white">Approve after QA</button>}
          {sample.status === 'approved' && <button type="button" disabled={actingOn === sample.id} onClick={() => void sampleAction(sample, 'publish')} className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Publish to linked customer</button>}
          {sample.status === 'published' && <button type="button" disabled={actingOn === sample.id} onClick={() => void sampleAction(sample, 'revoke')} className="rounded border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700">Revoke access</button>}
        </div>
      </div>)}
    </div>}
    {showPreview && <dialog ref={previewDialog} className="fixed inset-0 m-0 flex h-screen max-h-none w-screen max-w-none flex-col bg-transparent p-3 backdrop:bg-stone-950/70 sm:p-8" aria-label="Generated sample preview" onCancel={() => setShowPreview(false)}>
      <div className="flex items-center justify-between rounded-t-xl bg-white p-3"><span className="font-bold">{previewTitle}</span><button type="button" autoFocus onClick={() => setShowPreview(false)} className="rounded border px-3 py-1">Close preview</button></div>
      <iframe title={previewTitle} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" src={!previewSrcDoc && job?.status === 'ready' ? job.previewUrl : undefined} srcDoc={previewSrcDoc || undefined} className="w-full flex-1 rounded-b-xl border-0 bg-white" />
    </dialog>}
    {editingSample && <dialog ref={editDialog} className="fixed inset-0 m-0 flex h-screen max-h-none w-screen max-w-none flex-col bg-stone-100 p-3 backdrop:bg-stone-950/70 sm:p-8" aria-label={`Edit sample version ${editingSample.version_number}`} onCancel={() => { if (!savingEdit) { setEditingSample(null); setEditError('') } }}>
      <div className="flex items-center justify-between rounded-t-xl bg-white p-3">
        <div><h3 className="font-bold">Edit HTML · Version {editingSample.version_number}</h3><p className="text-xs text-stone-500">Saving creates a new internal QA version; this saved version stays unchanged.</p></div>
        <button type="button" disabled={savingEdit} onClick={() => { setEditingSample(null); setEditError('') }} className="rounded border px-3 py-1">Close editor</button>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 bg-white px-3 py-2">
        <button type="button" onClick={downloadEditedHtml} className="rounded border px-3 py-1.5 text-sm">Download HTML for VS Code</button>
        <label className="cursor-pointer rounded border px-3 py-1.5 text-sm">Load edited HTML file<input type="file" accept=".html,text/html" disabled={savingEdit} onChange={event => { void loadEditedHtml(event.target.files?.[0]); event.target.value = '' }} className="sr-only" /></label>
        <span className="text-xs text-stone-500">You can edit here or download, edit in VS Code, and load the file back.</span>
      </div>
      <textarea aria-label="Sample HTML source" spellCheck={false} value={editedHtml} onChange={event => setEditedHtml(event.target.value)} disabled={savingEdit} className="min-h-0 w-full flex-1 resize-none border-y border-stone-200 bg-white p-4 font-mono text-xs leading-5 text-stone-900 outline-none" />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-xl bg-white p-3">
        <div className="min-w-0 flex-1 text-sm">{editError && <p role="alert" className="text-red-700">{editError}</p>}<p className="text-xs text-stone-500">The same artifact safety checks apply. The draft will need preview, QA approval, and publication.</p></div>
        <button type="button" disabled={savingEdit || !editedHtml.trim()} onClick={() => void saveEditedSample()} className="rounded bg-depot-orange px-4 py-2 font-semibold text-white disabled:opacity-50">{savingEdit ? 'Saving draft…' : 'Save as new QA draft'}</button>
      </div>
    </dialog>}
  </section>
}
