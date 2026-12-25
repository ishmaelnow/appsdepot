import http from 'node:http'
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { normalizeBrief, assembleSample, previewPolicy, installedModels, generateWithOllama } from './sample-core.mjs'

const activeStatuses = ['queued', 'generating', 'repairing', 'validating']
export async function createWorker({ directory, generate = generateWithOllama, models = installedModels } = {}) {
  directory ??= fileURLToPath(new URL('../.local-samples/', import.meta.url))
  await mkdir(directory, { recursive: true })
  const jobs = new Map()
  const controllers = new Map()
  const tasks = new Set()
  let busy = false
  const persist = async job => {
    await mkdir(join(directory, job.id), { recursive: true })
    const path = join(directory, job.id, 'wish.json')
    await writeFile(path + '.tmp', JSON.stringify(job, null, 2))
    await rename(path + '.tmp', path)
  }
  for (const entry of await readdir(directory)) {
    if (!/^[a-f0-9-]{36}$/.test(entry)) continue
    try {
      const job = JSON.parse(await readFile(join(directory, entry, 'wish.json'), 'utf8'))
      if (job.id !== entry) continue
      if (activeStatuses.includes(job.status)) {
        job.status = 'failed'; job.error = 'The worker stopped during generation. Retry this wish.'
        await persist(job)
      }
      jobs.set(job.id, job)
    } catch { /* Ignore incomplete local records. */ }
  }
  const run = async job => {
    let finalStatus = 'failed'
    let finalError = null
    const controller = new AbortController()
    controllers.set(job.id, controller)
    const timeout = setTimeout(() => controller.abort(new Error('Generation exceeded 10 minutes. Try a smaller wish.')), 600000)
    try {
      job.status = 'generating'; await persist(job)
      controller.signal.throwIfAborted()
      let html
      let repair
      for (let attempt = 1; attempt <= 2; attempt++) {
        job.attempt = attempt
        job.status = attempt === 1 ? 'generating' : 'repairing'
        await persist(job)
        controller.signal.throwIfAborted()
        const output = await generate(job.brief, job.model, controller.signal, repair)
        controller.signal.throwIfAborted()
        job.status = 'validating'; await persist(job)
        try {
          html = assembleSample(output, job.brief.title)
          break
        } catch (error) {
          // Keep diagnostics locally; rejected code is never served as a preview.
          await writeFile(join(directory, job.id, `rejected-${attempt}.json`), JSON.stringify({ error: error.message, output }, null, 2))
          if (attempt === 2) throw new Error(`The model could not correct the sample after two attempts. ${error.message}`)
          repair = { error: error.message, output }
        }
      }
      controller.signal.throwIfAborted()
      await writeFile(join(directory, job.id, 'index.html'), html)
      controller.signal.throwIfAborted()
      finalStatus = 'ready'
    } catch (error) {
      finalStatus = controller.signal.aborted && controller.signal.reason?.message === 'Cancelled' ? 'cancelled' : 'failed'
      finalError = finalStatus === 'cancelled' ? null : (error instanceof Error ? error.message : 'Sample generation failed.')
    } finally {
      clearTimeout(timeout)
      const result = { ...job, status: finalStatus, error: finalError }
      try { await persist(result); Object.assign(job, result) }
      catch (error) { job.status = 'failed'; job.error = 'Unable to save the sample. Check available disk space.'; throw error }
      finally { controllers.delete(job.id); busy = false }
    }
  }
  const launch = job => {
    const task = run(job).catch(error => console.error('Unable to save local sample status:', error.message))
    tasks.add(task); void task.finally(() => tasks.delete(task))
  }
  const send = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    res.end(JSON.stringify(data))
  }
  const server = http.createServer(async (req, res) => {
    try {
      const address = server.address()
      if (req.headers.host !== `127.0.0.1:${address.port}`) return send(res, 403, { error: 'Local access only.' })
      const path = new URL(req.url, 'http://127.0.0.1').pathname
      const preview = path.match(/^\/preview\/([a-f0-9-]{36})$/)
      if (preview && req.method === 'GET') {
        if (jobs.get(preview[1])?.status !== 'ready') return send(res, 404, { error: 'Sample is not ready.' })
        const html = await readFile(join(directory, preview[1], 'index.html'))
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': previewPolicy, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
        return res.end(html)
      }
      // No CORS: arbitrary websites cannot send this custom header without a preflight.
      if (req.headers['x-appsdepot-local'] !== '1') return send(res, 403, { error: 'Use the AppsDepot local builder.' })
      if (req.method === 'GET' && path === '/api/health') {
        try { return send(res, 200, { models: await models(), busy }) }
        catch { return send(res, 503, { error: 'Ollama is unavailable. Start Ollama and try again.' }) }
      }
      const match = path.match(/^\/api\/jobs\/([a-f0-9-]{36})(\/retry)?$/)
      if (match) {
        const job = jobs.get(match[1])
        if (!job) return send(res, 404, { error: 'Local wish not found.' })
        if (req.method === 'GET' && !match[2]) return send(res, 200, job)
        if (req.method === 'DELETE' && !match[2]) {
          controllers.get(job.id)?.abort(new Error('Cancelled'))
          return send(res, 202, job)
        }
        if (req.method === 'POST' && match[2]) {
          if (busy || !['failed', 'cancelled'].includes(job.status)) return send(res, 409, { error: 'Wait for the active sample to finish, or cancel it.' })
          busy = true; job.status = 'queued'; job.error = null
          try { await persist(job) } catch (error) { busy = false; throw error }
          send(res, 202, job); launch(job); return
        }
      }
      if (req.method === 'POST' && path === '/api/jobs') {
        if (busy) return send(res, 409, { error: 'A sample is already building. Wait for it to finish.' })
        let raw = ''
        for await (const chunk of req) {
          raw += chunk
          if (Buffer.byteLength(raw) > 16000) return send(res, 413, { error: 'Wish is too large.' })
        }
        let body, brief
        try { body = JSON.parse(raw); brief = normalizeBrief(body) }
        catch (error) { return send(res, 400, { error: error.message }) }
        let available
        try { available = await models() } catch { return send(res, 503, { error: 'Start Ollama before building a sample.' }) }
        if (!available.includes(body.model)) return send(res, 400, { error: 'Select an installed local model.' })
        if (busy) return send(res, 409, { error: 'A sample is already building.' })
        busy = true
        const id = randomUUID()
        const job = { id, wishNumber: `LOCAL-${id.slice(0, 8).toUpperCase()}`, brief, model: body.model, status: 'queued', error: null, createdAt: new Date().toISOString(), previewUrl: `http://127.0.0.1:${address.port}/preview/${id}` }
        try { await persist(job) } catch (error) { busy = false; throw error }
        jobs.set(id, job); send(res, 202, job); launch(job); return
      }
      send(res, 404, { error: 'Not found.' })
    } catch (error) {
      console.error('Local worker:', error.message)
      if (!res.headersSent) send(res, 500, { error: 'Local worker could not complete the request. Check its terminal.' })
      else res.end()
    }
  })
  return { server, async close() {
    for (const controller of controllers.values()) controller.abort(new Error('Worker stopping'))
    await Promise.allSettled([...tasks])
    await new Promise(resolve => server.close(resolve))
  } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const worker = await createWorker()
  worker.server.listen(4318, '127.0.0.1', () => console.log('AppsDepot local builder: http://127.0.0.1:4318'))
  worker.server.on('error', error => { console.error(error.message); process.exitCode = 1 })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void worker.close())
}
