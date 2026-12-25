import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { normalizeBrief, assembleSample, installedModels } from '../local/sample-core.mjs'
import { createWorker } from '../local/server.mjs'

const brief = { title: 'Task board', description: 'Track tasks', features: ['Add tasks'], model: 'test:local' }
const output = { html: '<button id="add">Add task</button><p id="count">0</p>', css: 'body { font-family: system-ui }', javascript: "let n=0; document.querySelector('#add').onclick=()=>document.querySelector('#count').textContent=++n" }
async function fixture(t, generate = async () => output, directory) {
  const owned = !directory
  directory ??= await mkdtemp(join(tmpdir(), 'appsdepot-test-'))
  const worker = await createWorker({ directory, generate, models: async () => ['test:local'] })
  await new Promise(resolve => worker.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${worker.server.address().port}`
  const request = (path, method = 'GET', body) => fetch(base + path, { method, headers: { 'X-AppsDepot-Local': '1' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  t.after(async () => { await worker.close(); if (owned) await rm(directory, { recursive: true, force: true }) })
  return { ...worker, directory, base, request }
}
async function terminal(request, id) {
  for (let i = 0; i < 100; i++) {
    const job = await (await request(`/api/jobs/${id}`)).json()
    if (['ready', 'failed', 'cancelled'].includes(job.status)) return job
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('Job did not finish')
}

test('brief limits and contact-data exclusion', () => {
  const normalized = normalizeBrief({ ...brief, name: 'Private', email: 'private@example.com' })
  assert.equal(normalized.name, undefined)
  assert.equal(normalized.email, undefined)
  assert.throws(() => normalizeBrief({ ...brief, description: 'x'.repeat(4001) }))
  assert.throws(() => normalizeBrief({ ...brief, features: [null] }))
})
test('assembly checks syntax without executing generated code', () => {
  assert.ok(assembleSample(output, '<Task>').includes('&lt;Task&gt;'))
  assert.throws(() => assembleSample({ ...output, javascript: 'const =' }, 'Task'))
  assert.throws(() => assembleSample({ ...output, html: '<script src="http://example.com"></script>' }, 'Task'))
  assert.throws(() => assembleSample({ ...output, html: '<button onclick="alert(1)">Go</button>' }, 'Task'))
  assert.throws(() => assembleSample({ ...output, javascript: '</script>' }, 'Task'))
  assert.ok(assembleSample({ ...output, javascript: 'throw new Error("must not execute")' }, 'Task'))
})
test('model listing excludes embeddings and remote models', async () => {
  const names = await installedModels(async () => Response.json({ models: [{ name: 'test:local' }, { name: 'nomic-embed-text' }, { name: 'big:cloud' }, { name: 'remote', remote_model: 'other' }] }))
  assert.deepEqual(names, ['test:local'])
})
test('local wish persists and preview has isolation headers', async t => {
  const { request, base, directory } = await fixture(t)
  const response = await request('/api/jobs', 'POST', brief)
  assert.equal(response.status, 202)
  const created = await response.json()
  const job = await terminal(request, created.id)
  assert.equal(job.status, 'ready')
  const saved = JSON.parse(await readFile(join(directory, job.id, 'wish.json'), 'utf8'))
  assert.equal(saved.brief.title, brief.title)
  const preview = await fetch(base + `/preview/${job.id}`)
  assert.equal(preview.status, 200)
  assert.match(preview.headers.get('content-security-policy'), /sandbox allow-scripts allow-forms;/)
  assert.match(preview.headers.get('content-security-policy'), /form-action 'none'/)
  assert.match(preview.headers.get('content-security-policy'), /connect-src 'none'/)
  assert.doesNotMatch(preview.headers.get('content-security-policy'), /allow-same-origin/)
  assert.match(await preview.text(), /Add task/)
})
test('API rejects foreign host, missing header, bad payload and uninstalled model', async t => {
  const { request, base } = await fixture(t)
  assert.equal((await fetch(base + '/api/health')).status, 403)
  const foreignStatus = await new Promise((resolve, reject) => {
    http.get(base + '/api/health', { headers: { Host: 'evil.example', 'X-AppsDepot-Local': '1' } }, res => { res.resume(); resolve(res.statusCode) }).on('error', reject)
  })
  assert.equal(foreignStatus, 403)
  assert.equal((await fetch(base + '/api/jobs', { method: 'OPTIONS' })).headers.get('access-control-allow-origin'), null)
  assert.equal((await request('/api/jobs', 'POST', {})).status, 400)
  assert.equal((await request('/api/jobs', 'POST', { ...brief, model: 'missing' })).status, 400)
})
test('cancel releases worker; failed wish can retry without a duplicate record', async t => {
  let calls = 0
  const { request } = await fixture(t, async (_brief, _model, signal) => {
    calls++
    if (calls === 1) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    if (calls === 2) throw new Error('Model unavailable')
    return output
  })
  const created = await (await request('/api/jobs', 'POST', brief)).json()
  for (let i = 0; !calls && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(calls, 1)
  assert.equal((await request('/api/jobs', 'POST', brief)).status, 409)
  await request(`/api/jobs/${created.id}`, 'DELETE')
  assert.equal((await terminal(request, created.id)).status, 'cancelled')
  assert.equal((await request(`/api/jobs/${created.id}/retry`, 'POST')).status, 202)
  assert.equal((await terminal(request, created.id)).status, 'failed')
  assert.equal((await request(`/api/jobs/${created.id}/retry`, 'POST')).status, 202)
  assert.equal((await terminal(request, created.id)).status, 'ready')
})
test('syntax errors never expose a ready preview', async t => {
  let attempts = 0
  const { request, base } = await fixture(t, async () => { attempts++; return { ...output, javascript: 'const =' } })
  const created = await (await request('/api/jobs', 'POST', brief)).json()
  assert.equal((await terminal(request, created.id)).status, 'failed')
  assert.equal(attempts, 2)
  assert.equal((await fetch(base + `/preview/${created.id}`)).status, 404)
})

test('unsupported markup triggers one correction with concrete feedback', async t => {
  const calls = []
  const bad = { ...output, html: '<html><body><button>Book</button></body></html>' }
  const { request, directory } = await fixture(t, async (_brief, _model, _signal, repair) => {
    calls.push(repair)
    return repair ? output : bad
  })
  const created = await (await request('/api/jobs', 'POST', brief)).json()
  const job = await terminal(request, created.id)
  assert.equal(job.status, 'ready')
  assert.equal(job.attempt, 2)
  assert.equal(calls.length, 2)
  assert.match(calls[1].error, /<html>/)
  assert.deepEqual(calls[1].output, bad)
  const diagnostic = JSON.parse(await readFile(join(directory, job.id, 'rejected-1.json'), 'utf8'))
  assert.deepEqual(diagnostic.output, bad)
  assert.equal((await request(`/preview/${job.id}/rejected-1.json`)).status, 404)
})

test('automatic correction can be cancelled', async t => {
  let repairing = false
  const { request } = await fixture(t, async (_brief, _model, signal, repair) => {
    if (!repair) return { ...output, html: '<style>body{}</style>' }
    repairing = true
    signal.throwIfAborted()
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  const created = await (await request('/api/jobs', 'POST', brief)).json()
  for (let i = 0; !repairing && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(repairing)
  await request(`/api/jobs/${created.id}`, 'DELETE')
  assert.equal((await terminal(request, created.id)).status, 'cancelled')
})
test('restart recovers saved wishes and marks interrupted generation failed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'appsdepot-restart-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const first = await fixture(t, undefined, directory)
  const created = await (await first.request('/api/jobs', 'POST', brief)).json()
  const job = await terminal(first.request, created.id)
  await first.close()
  await writeFile(join(directory, job.id, 'wish.json'), JSON.stringify({ ...job, status: 'generating' }))
  const second = await fixture(t, undefined, directory)
  const restored = await (await second.request(`/api/jobs/${job.id}`)).json()
  assert.equal(restored.status, 'failed')
  assert.match(restored.error, /stopped/)
  assert.equal(restored.brief.title, brief.title)
})
