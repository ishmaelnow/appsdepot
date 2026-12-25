import { useEffect, useRef, useState } from 'react'

interface Brief { title: string; description: string; features: string[]; categoryName?: string; targetUsers: string; inspiration: string }
interface Job { id: string; wishNumber: string; status: string; error: string | null; previewUrl: string; brief: Brief }
const storageKey = 'appsdepot.localWishJob'
const active = (job: Job | null) => Boolean(job && ['queued', 'generating', 'repairing', 'validating'].includes(job.status))
async function request(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`/local-builder/api${path}`, {
    method, headers: { 'X-AppsDepot-Local': '1', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(data?.error || 'Local builder is unavailable. Run npm run dev:local in a terminal.')
  return data
}

export default function LocalWishBuilder({ brief }: { brief: Brief }) {
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const previewDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (showPreview) previewDialog.current?.showModal() }, [showPreview])

  async function connect() {
    setBusy(true); setError('')
    try {
      const health = await request('/health')
      setModels(health.models)
      setModel(previous => health.models.includes(previous) ? previous : health.models.find((name: string) => name.startsWith('qwen')) ?? health.models[0] ?? '')
      setConnected(true)
      let saved: string | null = null
      try { saved = localStorage.getItem(storageKey) } catch { /* Storage is optional. */ }
      if (saved) {
        try { setJob(await request(`/jobs/${encodeURIComponent(saved)}`)) }
        catch (err) { setError(err instanceof Error ? err.message : 'Unable to restore the last sample.') }
      }
    } catch (err) {
      setConnected(false)
      setError(err instanceof Error ? err.message : 'Unable to connect to the local builder.')
    } finally { setBusy(false) }
  }

  useEffect(() => { void connect() }, [])
  useEffect(() => {
    if (!job || !active(job)) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await request(`/jobs/${job.id}`)
        if (!disposed) { setJob(next); setError('') }
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : 'Unable to refresh sample status.')
      }
      if (!disposed) timer = setTimeout(poll, 2000)
    }
    timer = setTimeout(poll, 1000)
    return () => { disposed = true; clearTimeout(timer) }
  }, [job?.id, job?.status])

  async function build(retry = false) {
    setBusy(true); setError(''); setShowPreview(false)
    try {
      const next = await request(retry && job ? `/jobs/${job.id}/retry` : '/jobs', 'POST', retry ? undefined : { ...brief, model })
      setJob(next)
      try { localStorage.setItem(storageKey, next.id) } catch { /* Saved on worker even without browser storage. */ }
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to start sample.') }
    finally { setBusy(false) }
  }
  async function cancel() {
    if (!job) return
    setBusy(true)
    try { await request(`/jobs/${job.id}`, 'DELETE') }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to cancel.') }
    finally { setBusy(false) }
  }

  return <section className="bg-orange-50 border border-orange-200 rounded-xl p-5 space-y-4" aria-labelledby="local-builder-title">
    <div>
      <h3 id="local-builder-title" className="text-lg font-bold text-depot-black">Build a local sample</h3>
      <p className="text-sm text-stone-600 mt-2">Fill in your app idea and features, then try a working prototype on this computer. No contact details needed. This saves a local wish and does not submit it to the team.</p>
    </div>
    {connected && models.length > 0 && <label className="block text-sm font-medium">Local model
      <select value={model} disabled={busy || active(job)} onChange={e => setModel(e.target.value)} className="block w-full border rounded-lg p-2 mt-1">
        {models.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>}
    {connected && !models.length && <p className="text-sm">No local text models found. Install a text model in Ollama, then reconnect.</p>}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={busy || active(job) || !model || !brief.title.trim() || !brief.description.trim()} onClick={() => void build()} className="bg-depot-orange text-white rounded-lg px-4 py-2 font-semibold disabled:opacity-50">{busy ? 'Please wait…' : 'Build sample from this wish'}</button>
      <button type="button" disabled={busy} onClick={() => void connect()} className="text-sm underline">Reconnect</button>
    </div>
    <p className="text-xs text-stone-500">Generation may take several minutes. Samples use fictional data and reset when reloaded.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {job && <div className="border-t border-orange-200 pt-4 space-y-3">
      <p className="font-semibold">{job.brief.title} <span className="text-xs font-normal">{job.wishNumber}</span></p>
      <p role="status" className="capitalize">{job.status}</p>
      {job.status === 'repairing' && <p className="text-sm text-stone-600">The first draft needs a correction. The model is fixing it automatically.</p>}
      {job.error && <p role="alert" className="text-sm text-red-700">{job.error}</p>}
      {active(job) && <button type="button" disabled={busy} onClick={() => void cancel()} className="underline">Cancel build</button>}
      {['failed', 'cancelled'].includes(job.status) && <button type="button" disabled={busy} onClick={() => void build(true)} className="underline">Retry saved wish</button>}
      {job.status === 'ready' && <>
        <p className="text-xs text-stone-600">Code passed a syntax check. Try the workflow to check that it behaves as expected.</p>
        <button type="button" onClick={() => setShowPreview(v => !v)} className="bg-depot-black text-white px-4 py-2 rounded-lg">{showPreview ? 'Close sample' : 'Open sample'}</button>
        {showPreview && <dialog ref={previewDialog} className="fixed inset-0 w-screen h-screen max-w-none max-h-none m-0 bg-transparent backdrop:bg-stone-950/70 p-3 sm:p-8 flex flex-col" aria-label="Generated sample preview" onCancel={() => setShowPreview(false)}>
          <div className="bg-white p-3 rounded-t-xl flex justify-between items-center"><span className="font-bold">{job.brief.title} · Sample</span><button type="button" autoFocus onClick={() => setShowPreview(false)} className="border rounded px-3 py-1">Close preview</button></div>
          <iframe title={`${job.brief.title} sample`} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" src={job.previewUrl} className="w-full flex-1 bg-white rounded-b-xl border-0" />
        </dialog>}
      </>}
    </div>}
  </section>
}
